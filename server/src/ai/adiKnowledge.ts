import { createHash } from 'node:crypto'
import { cleanContent } from '../knowledge/cardText.ts'
import { getSetting, KnowledgeItem, putSetting, type KnowledgeCategory } from '../models/Game.ts'
import { LessonCard } from '../models/LessonCard.ts'
import { Plan } from '../models/Plan.ts'
import { CATEGORY_EN, personalDetails } from './knowledge.ts'

// Adi's approved knowledge and service rules (PDF tasks 56–59). The team adds and corrects items in the brain (for
// Adi, or for Adi and the coaches). Customers meet Adi only with a release: a frozen copy of the items that an admin
// published after trying it in Adi's test chat. Every release is kept, and an earlier one can come back in one click.

export type AdiKnowledgeItem = { id: string; title: string; category: KnowledgeCategory; text: string }
export type AdiRelease = { number: number; at: string; by: string; note: string; hash: string; items: AdiKnowledgeItem[] }
type Tested = { hash: string; at: string; by: string }

/** Adi reads all of it in every prompt, so it must stay short: about 10 thousand tokens. */
export const MAX_ADI_KNOWLEDGE = 40_000
const KEEP = 12
const FRESH_MS = 30_000
const LIVE = 'adi-knowledge'
const HISTORY = 'adi-knowledge-history'
const TESTED = 'adi-knowledge-tested'

const hashOf = (items: AdiKnowledgeItem[]) =>
  createHash('sha256')
    .update(JSON.stringify(items.map((i) => [i.id, i.title, i.category, i.text])))
    .digest('hex')
    .slice(0, 12)
const sizeOf = (items: AdiKnowledgeItem[]) => items.reduce((n, i) => n + i.title.length + i.text.length, 0)

/** The word to Adi of each published lesson card (knowledge/cards.ts), one item per lesson. */
async function lessonItems(): Promise<AdiKnowledgeItem[]> {
  const cards = await LessonCard.find({ 'published.content.forAdi': { $nin: ['', null] } }, { taskId: 1, published: 1 })
  if (cards.length === 0) return []
  const plans = await Plan.find({}, { chapters: 1 })
  const titles = new Map(plans.flatMap((p) => p.chapters.flatMap((c) => c.tasks.map((t) => [t._id.toString(), t.title] as const))))
  const seen = new Set<string>()
  const items: AdiKnowledgeItem[] = []
  for (const card of cards) {
    const title = titles.get(card.taskId.toString())
    const text = card.published ? cleanContent(card.published.content).forAdi : ''
    // Copies of a plan hold the same lesson: one item per lesson title.
    if (!title || !text || seen.has(title)) continue
    seen.add(title)
    items.push({ id: `lesson:${card.taskId.toString()}`, title: `שיעור: ${title}`, category: 'knowledge', text })
  }
  return items.sort((a, b) => a.title.localeCompare(b.title, 'he'))
}

/** What Adi would know with the brain as it is now (not yet for customers). */
export async function draftKnowledge(): Promise<{ items: AdiKnowledgeItem[]; hash: string; size: number }> {
  const [docs, lessons] = await Promise.all([
    KnowledgeItem.find({ enabled: true, status: 'ready', method: { $ne: '' }, audience: { $in: ['adi', 'both'] } }, { title: 1, category: 1, method: 1 }).sort({ createdAt: 1 }),
    lessonItems(),
  ])
  const items = [...docs.map((d) => ({ id: d.id as string, title: d.title, category: d.category, text: d.method.trim() })), ...lessons]
  return { items, hash: hashOf(items), size: sizeOf(items) }
}

let cache: { at: number; release: AdiRelease | null } | null = null

/** The release that customers meet, or null before the first one. */
export async function liveKnowledge(): Promise<AdiRelease | null> {
  if (cache && Date.now() - cache.at < FRESH_MS) return cache.release
  const release = await getSetting<AdiRelease | null>(LIVE, null)
  cache = { at: Date.now(), release }
  return release
}

/** The items for one of Adi's prompts: customers always get the release; the test chat may try the draft. */
export async function adiKnowledge(which: 'live' | 'draft'): Promise<{ items: AdiKnowledgeItem[]; hash: string }> {
  if (which === 'draft') return draftKnowledge()
  const live = await liveKnowledge()
  return { items: live?.items ?? [], hash: live?.hash ?? '' }
}

/** The part of Adi's prompt with the knowledge. The numbers [K1]… are how she names what an answer relied on. */
export function knowledgeText(items: AdiKnowledgeItem[]): string {
  if (items.length === 0) return ''
  const list = items.map((item, i) => `[K${i + 1}] ${item.title} (${CATEGORY_EN[item.category]})\n${item.text}`).join('\n\n')
  return `# Approved knowledge and service rules from Yarin and Oran\n${list}`
}

/** The items that an answer relied on, from the numbers that Adi gave. */
export function usedItems(items: AdiKnowledgeItem[], numbers: number[]): Pick<AdiKnowledgeItem, 'id' | 'title' | 'category'>[] {
  const seen = new Set<number>()
  const out: Pick<AdiKnowledgeItem, 'id' | 'title' | 'category'>[] = []
  for (const n of numbers) {
    const item = Number.isInteger(n) && !seen.has(n) ? items[n - 1] : undefined
    seen.add(n)
    if (item) out.push({ id: item.id, title: item.title, category: item.category })
  }
  return out.slice(0, 6)
}

/** The test chat tried this draft: only a draft that was tried can be published. */
export async function markTested(hash: string, by: string): Promise<void> {
  await putSetting(TESTED, { hash, at: new Date().toISOString(), by } satisfies Tested)
}

const meta = (r: AdiRelease) => ({ number: r.number, at: r.at, by: r.by, note: r.note, count: r.items.length, size: sizeOf(r.items) })

/** Everything the brain page shows about Adi's knowledge. */
export async function knowledgeStatus() {
  const [draft, live, tested, history] = await Promise.all([draftKnowledge(), getSetting<AdiRelease | null>(LIVE, null), getSetting<Tested | null>(TESTED, null), getSetting<AdiRelease[]>(HISTORY, [])])
  const before = new Map((live?.items ?? []).map((i) => [i.id, i]))
  const now = new Set(draft.items.map((i) => i.id))
  const same = (a: AdiKnowledgeItem, b: AdiKnowledgeItem) => a.title === b.title && a.category === b.category && a.text === b.text
  return {
    max: MAX_ADI_KNOWLEDGE,
    live: live ? { ...meta(live), items: live.items.map(({ id, title, category }) => ({ id, title, category })) } : null,
    draft: {
      count: draft.items.length,
      size: draft.size,
      added: draft.items.filter((i) => !before.has(i.id)).map((i) => i.title),
      changed: draft.items.filter((i) => before.has(i.id) && !same(i, before.get(i.id)!)).map((i) => i.title),
      removed: (live?.items ?? []).filter((i) => !now.has(i.id)).map((i) => i.title),
      /** Nothing to publish: customers already meet this knowledge. */
      published: (live?.hash ?? hashOf([])) === draft.hash,
      tested: tested?.hash === draft.hash,
      testedAt: tested?.hash === draft.hash ? tested.at : null,
    },
    history: history.map(meta),
  }
}

type Outcome = { release: AdiRelease } | { status: number; error: string }

async function save(release: AdiRelease): Promise<void> {
  const history = await getSetting<AdiRelease[]>(HISTORY, [])
  await putSetting(LIVE, release)
  await putSetting(HISTORY, [release, ...history].slice(0, KEEP))
  cache = null
}

async function nextNumber(): Promise<number> {
  const [live, history] = await Promise.all([getSetting<AdiRelease | null>(LIVE, null), getSetting<AdiRelease[]>(HISTORY, [])])
  return Math.max(live?.number ?? 0, ...history.map((r) => r.number)) + 1
}

/** Customers meet the draft from now on: only after it was tried in the test chat, and with no personal details. */
export async function publishKnowledge(by: string, note: string): Promise<Outcome> {
  const [draft, live, tested] = await Promise.all([draftKnowledge(), getSetting<AdiRelease | null>(LIVE, null), getSetting<Tested | null>(TESTED, null)])
  if ((live?.hash ?? hashOf([])) === draft.hash) return { status: 409, error: 'אין שינוי לפרסם: עדי כבר עובדת עם הידע הזה.' }
  if (tested?.hash !== draft.hash) return { status: 409, error: 'נסו קודם את הידע החדש בשיחת הניסיון של עדי (עם „הידע החדש”), ואז פרסמו.' }
  if (draft.size > MAX_ADI_KNOWLEDGE) return { status: 422, error: `הידע של עדי ארוך מדי (${draft.size.toLocaleString('he-IL')} תווים מתוך ${MAX_ADI_KNOWLEDGE.toLocaleString('he-IL')}). קצרו פריטים או השאירו ארוכים רק למאמנים.` }
  for (const item of draft.items) {
    const found = personalDetails(`${item.title}\n${item.text}`)
    if (found.length) return { status: 422, error: `ב„${item.title}” יש פרטים אישיים (${found.join(', ')}). ידע כללי לא כולל פרטים של לקוחות. מחקו אותם ונסו שוב.` }
  }
  const release: AdiRelease = { number: await nextNumber(), at: new Date().toISOString(), by, note: note.trim().slice(0, 200), hash: draft.hash, items: draft.items }
  await save(release)
  return { release }
}

/** An earlier release comes back as a new one (the history keeps what happened). */
export async function restoreKnowledge(number: number, by: string): Promise<Outcome> {
  const [live, history] = await Promise.all([getSetting<AdiRelease | null>(LIVE, null), getSetting<AdiRelease[]>(HISTORY, [])])
  const old = history.find((r) => r.number === number)
  if (!old) return { status: 404, error: 'הגרסה לא נמצאה.' }
  if (live?.hash === old.hash) return { status: 409, error: 'זו כבר הגרסה שעדי עובדת איתה.' }
  const release: AdiRelease = { ...old, number: await nextNumber(), at: new Date().toISOString(), by, note: `חזרה לגרסה ${old.number}` }
  await save(release)
  return { release }
}
