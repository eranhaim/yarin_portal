import { createHash } from 'node:crypto'
import type { Types } from 'mongoose'
import { businessFile } from '../ai/businessFile.ts'
import { AiError, aiWorks, useAiQuota } from '../ai/claude.ts'
import { ContentItem, ideaKey, MAX_CONTENT_ITEMS } from '../models/Content.ts'
import type { CustomerDoc } from '../models/Customer.ts'
import { IdeaSuggestion, MAX_SUGGESTIONS, type IdeaSuggestionDoc, type SuggestionSource } from '../models/IdeaSuggestion.ts'
import type { PlanDoc } from '../models/Plan.ts'
import { privacySettings } from '../privacy.ts'
import { ideaHelp } from './ai.ts'
import { categoryLabel, contentSources, GROUP_LABEL, offerEntries, paragraphsOf } from './sources.ts'

// Ideas that are ready before the customer asks (Yarin, item 7). When the content page opens, the server checks the
// customer's material (avatar, customer research, "who am I", the offer); when there are no ideas yet, when the
// material changed, or when the ideas were used up, it prepares new ones in the background, and the page shows them
// as they arrive. Each idea keeps the customer's own fact that it came from. Every run is one AI request on the
// customer's daily quota, and the rules below keep runs rare.

const MINUTE = 60_000
const HOUR = 60 * MINUTE
/** A run that did not end by then died (a restart): a new one may start. */
const STUCK = 4 * MINUTE
/** New material brings new ideas, at most once in this time. */
const MATERIAL_WAIT = 3 * HOUR
/** When fewer ideas than this are left, new ones are made (at most once an hour). */
const FEW = 3
const REFILL_WAIT = HOUR
/** Old ideas are refreshed after this time, even with the same material. */
const MAX_AGE = 21 * 24 * HOUR
/** The most pieces of material that one run reads. */
const PER_RUN = 30

const AUTO_METHOD = [
  '### Ready ideas (automatic)',
  'Ideas that wait for the participant when they open their content tools. Take each idea from a different source and, where possible, a different category: mix the avatar and the customer research, "who am I", and the offer.',
  'An idea is a specific video that the participant can film this week: a real pain, a real situation, a belief, a moment from their story, a question about their offer. Not a general topic.',
].join('\n')

type Material = { kind: SuggestionSource; label: string; text: string }

export type SuggestionView = {
  ideas: { key: string; title: string; why: string; fit: { trust: string; connect: string; share: string }; source: { kind: SuggestionSource; label: string; text: string } }[]
  working: boolean
  error: string
  /** yes: ideas can be made · off: no AI · private: the AI may not read the worksheets · empty: no material yet. */
  can: 'yes' | 'off' | 'private' | 'empty'
  /** The worksheet to fill when there is no material. */
  lesson: { taskId: string; chapterId: string; title: string } | null
  at: string | null
}

/** The customer's material for ideas, each piece with a label that the customer knows ("אווטאר · כאבים"). */
async function materialOf(customer: CustomerDoc, plan: PlanDoc | null): Promise<{ list: Material[]; lesson: SuggestionView['lesson'] }> {
  const [sources, offer] = await Promise.all([contentSources(customer, plan), offerEntries(customer, plan)])
  const list: Material[] = sources.entries.map((e) => ({ kind: e.group, label: `${GROUP_LABEL[e.group]} · ${categoryLabel(e.group, e.category)}`, text: e.text }))
  for (const file of sources.files) paragraphsOf(file.text).forEach((text) => list.push({ kind: file.group, label: `${GROUP_LABEL[file.group]} · ${file.from.slice(0, 40)}`, text }))
  offer.forEach((o) => list.push({ kind: 'offer', label: `הצעה · ${o.label}`.slice(0, 120), text: o.text }))
  const first = sources.lessons.find((l) => l.group === 'avatar') ?? sources.lessons[0]
  const chapterId = first ? (plan?.chapters.find((c) => c.tasks.some((t) => t._id.toString() === first.taskId))?._id.toString() ?? '') : ''
  return { list, lesson: first ? { taskId: first.taskId, chapterId, title: first.title } : null }
}

const fingerprint = (list: Material[]) =>
  createHash('sha1')
    .update(
      list
        .map((m) => m.text)
        .sort()
        .join('\n'),
    )
    .digest('hex')

/** Up to `max` pieces, a few from every label in turn, in a new order each run (so that runs bring different ideas). */
function mix(list: Material[], max: number): Material[] {
  const groups = new Map<string, Material[]>()
  for (const m of list) groups.set(m.label, [...(groups.get(m.label) ?? []), m])
  const queues = [...groups.values()].map((g) => g.sort(() => Math.random() - 0.5)).sort(() => Math.random() - 0.5)
  const out: Material[] = []
  while (out.length < max && queues.some((q) => q.length)) for (const q of queues) if (q.length && out.length < max) out.push(q.shift()!)
  return out
}

async function ensureDoc(customerId: Types.ObjectId): Promise<IdeaSuggestionDoc> {
  try {
    return await IdeaSuggestion.findOneAndUpdate({ customerId }, { $setOnInsert: { customerId } }, { upsert: true, returnDocument: 'after' })
  } catch {
    // Two first visits at the same moment: the other one created it.
    const doc = await IdeaSuggestion.findOne({ customerId })
    if (!doc) throw new Error('idea suggestions: no document')
    return doc
  }
}

/** Starts a run unless one is running; true when this call started it. The run goes on after the response. */
async function start(customer: CustomerDoc, plan: PlanDoc | null, material: Material[], basis: string): Promise<boolean> {
  const now = Date.now()
  const doc = await IdeaSuggestion.findOneAndUpdate(
    { customerId: customer._id, $or: [{ status: { $ne: 'working' } }, { startedAt: { $lt: new Date(now - STUCK) } }] },
    { $set: { status: 'working', startedAt: new Date(now), error: '' } },
    { returnDocument: 'after' },
  )
  if (!doc) return false
  void run(customer, plan, material, basis, doc)
  return true
}

async function run(customer: CustomerDoc, plan: PlanDoc | null, material: Material[], basis: string, doc: IdeaSuggestionDoc): Promise<void> {
  const customerId = customer._id
  try {
    await useAiQuota(customerId)
    const [business, bank] = await Promise.all([businessFile(customer, { plan }), ContentItem.find({ customerId }).select('title').limit(MAX_CONTENT_ITEMS)])
    const list = mix(material, PER_RUN).map((m, i) => ({ id: `S${i + 1}`, label: m.label, text: m.text, m }))
    const taken = [...doc.ideas.map((i) => i.title), ...bank.map((i) => i.title)]
    const out = await ideaHelp({ business }, { method: AUTO_METHOD, note: '', sources: list, taken })
    const seen = new Set([...taken.map(ideaKey), ...doc.dismissed])
    const fresh = out.ideas.flatMap((idea) => {
      const key = ideaKey(idea.title)
      const from = list.find((s) => s.id === idea.source.trim().toUpperCase())
      // An idea without a real fact of the customer behind it is left out.
      if (!key || !from || seen.has(key)) return []
      seen.add(key)
      return [{ title: idea.title, why: idea.why, fit: { trust: idea.trust, connect: idea.connect, share: idea.share }, source: { kind: from.m.kind, label: from.label.slice(0, 120), text: from.text } }]
    })
    await IdeaSuggestion.updateOne(
      { customerId },
      { $push: { ideas: { $each: fresh, $slice: -MAX_SUGGESTIONS } }, $set: { status: 'idle', basis, readyAt: new Date(), error: fresh.length ? '' : 'לא מצאנו רעיונות חדשים בחומר שלכם כרגע.' } },
    )
  } catch (err) {
    const message = err instanceof AiError ? err.message : 'לא הצלחנו להכין רעיונות כרגע. נסו שוב מאוחר יותר.'
    if (!(err instanceof AiError)) console.error('idea suggestions:', err)
    await IdeaSuggestion.updateOne({ customerId }, { $set: { status: 'failed', error: message, basis, readyAt: new Date() } }).catch(() => {})
  }
}

/** The ideas that wait for the customer (newest first): not in the bank, not turned down. */
function visible(doc: IdeaSuggestionDoc, bank: Set<string>): SuggestionView['ideas'] {
  const dismissed = new Set(doc.dismissed)
  return doc.ideas
    .map((i) => ({ key: ideaKey(i.title), title: i.title, why: i.why, fit: { trust: i.fit?.trust ?? '', connect: i.fit?.connect ?? '', share: i.fit?.share ?? '' }, source: { kind: i.source!.kind as SuggestionSource, label: i.source!.label, text: i.source!.text } }))
    .filter((i) => i.key && !bank.has(i.key) && !dismissed.has(i.key))
    .reverse()
}

/** Whether a run should start by itself now. */
function due(doc: IdeaSuggestionDoc, basis: string, left: number): boolean {
  if (doc.status === 'working' && doc.startedAt && Date.now() - doc.startedAt.getTime() < STUCK) return false
  if (!doc.readyAt) return true
  const age = Date.now() - doc.readyAt.getTime()
  if (doc.status === 'failed') return age > MATERIAL_WAIT
  if (doc.basis !== basis && age > MATERIAL_WAIT) return true
  if (left < FEW && age > REFILL_WAIT) return true
  return age > MAX_AGE
}

/**
 * The ideas of one customer, and whether new ones are on the way. `auto` starts a run when one is due (the page
 * opened); `more` starts one now (the customer asked for more).
 */
export async function suggestionsFor(customer: CustomerDoc, plan: PlanDoc | null, mode: 'look' | 'auto' | 'more'): Promise<SuggestionView> {
  const [doc, { ai }, { list, lesson }, bankItems] = await Promise.all([
    ensureDoc(customer._id),
    privacySettings(),
    materialOf(customer, plan),
    ContentItem.find({ customerId: customer._id }).select('title').limit(MAX_CONTENT_ITEMS),
  ])
  const ideas = visible(doc, new Set(bankItems.map((i) => ideaKey(i.title))))
  const can: SuggestionView['can'] = !aiWorks() ? 'off' : !ai.works ? 'private' : list.length ? 'yes' : 'empty'
  const basis = list.length ? fingerprint(list) : ''
  let working = doc.status === 'working' && Boolean(doc.startedAt && Date.now() - doc.startedAt.getTime() < STUCK)
  if (can === 'yes' && !working && (mode === 'more' || (mode === 'auto' && due(doc, basis, ideas.length)))) {
    // When the start finds a run already on (another tab started it this moment), it is working all the same.
    await start(customer, plan, list, basis)
    working = true
  }
  return { ideas, working, error: working ? '' : doc.error, can, lesson, at: doc.readyAt?.toISOString() ?? null }
}

/** "Not for me": the idea goes away and does not come back. */
export async function dismissSuggestion(customerId: Types.ObjectId, key: string): Promise<void> {
  await IdeaSuggestion.updateOne({ customerId }, { $push: { dismissed: { $each: [key], $slice: -500 } } })
}
