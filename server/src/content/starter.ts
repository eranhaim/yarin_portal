import type { Types } from 'mongoose'
import { businessFile } from '../ai/businessFile.ts'
import { AiError, aiWorks, useAiQuota, withAiUsage } from '../ai/claude.ts'
import { isViewOnly } from '../auth/viewOnly.ts'
import { finalScoreOf } from '../game/flow.ts'
import { ContentItem, ideaKey, MAX_CONTENT_ITEMS, type ContentGoal } from '../models/Content.ts'
import { Customer, type CustomerDoc } from '../models/Customer.ts'
import { WorksheetResponse } from '../models/Game.ts'
import { IdeaBank, type BankTrigger, type BankWay, type IdeaBankDoc } from '../models/IdeaBank.ts'
import { MethodItem } from '../models/MethodItem.ts'
import { DEFAULT_PASS_SCORE, docSlotOf, learnerTasks, Plan, type PlanDoc } from '../models/Plan.ts'
import { privacySettings } from '../privacy.ts'
import { starterIdeas } from './ai.ts'
import { estimateCost } from './modelingUsage.ts'
import { categoryLabel, contentSources, GROUP_LABEL, offerEntries, type SourceGroup } from './sources.ts'

// The first idea bank (Yarin's 12/10 list, item 9). When the avatar is approved, the system puts 30-40 ideas into the
// customer's idea bank, each with its source (the customer's own words), a main message, a video type and a goal.
// Later the customer can ask for a refresh, which only adds ideas (from "who am I", the offer and new avatar material).
//
// Nothing is invented: every idea stands on one piece of the customer's material. With the AI off (or when it fails),
// the bank is built from fixed patterns around the customer's own words, so it is never empty.

const MINUTE = 60_000
/** A run that did not end by then died (a restart): a new one may start. */
const STUCK = 6 * MINUTE
export const STARTER = { min: 30, target: 36, max: 40, refresh: 12 } as const
/** A customer who already has this many ideas gets the first bank only when they ask for it. */
const BUSY_BANK = 10
/** The most pieces of material that one run reads. */
const PER_RUN = 70

type Kind = SourceGroup | 'offer'
type Material = { kind: Kind; category: string; label: string; text: string; field: string }
type Built = { title: string; message: string; goal: ContentGoal; videoTypeId: Types.ObjectId | null; from: Material }

// ---------- Is the avatar approved? ----------

export type AvatarState = {
  /** The team approved the avatar work, or the examiner passed it. */
  approved: boolean
  /** How many avatar answers the customer wrote. */
  filled: number
  lesson: { taskId: string; chapterId: string; title: string } | null
}

export async function avatarState(customer: CustomerDoc, plan: PlanDoc | null, filled = 0): Promise<AvatarState> {
  if (!plan) return { approved: false, filled, lesson: null }
  const tasks = learnerTasks(plan, customer).filter((task) => docSlotOf(task) === 'avatar')
  const first = tasks[0]
  const lesson = first ? { taskId: first._id.toString(), chapterId: plan.chapters.find((c) => c.tasks.some((t) => t._id.toString() === first._id.toString()))?._id.toString() ?? '', title: first.title } : null
  if (!tasks.length) return { approved: false, filled, lesson }
  const responses = await WorksheetResponse.find({ customerId: customer._id, taskId: { $in: tasks.map((t) => t._id) } }).select('taskId human review attempts')
  const approved = responses.some((r) => {
    if (r.human?.status === 'approved') return true
    const task = tasks.find((t) => t._id.toString() === r.taskId.toString())
    const review = r.review
    // The examiner's pass counts when it is about the newest version.
    return Boolean(review?.finishedAt && (review.attempt ?? 1) >= r.attempts.length && (finalScoreOf(r) ?? 0) >= (task?.passScore ?? DEFAULT_PASS_SCORE))
  })
  return { approved, filled, lesson }
}

// ---------- The material ----------

async function materialOf(customer: CustomerDoc, plan: PlanDoc | null): Promise<Material[]> {
  const [sources, offer] = await Promise.all([contentSources(customer, plan), offerEntries(customer, plan)])
  return [
    ...sources.entries.map((e) => ({ kind: e.group as Kind, category: e.category, label: `${GROUP_LABEL[e.group]} · ${categoryLabel(e.group, e.category)}`, text: e.text, field: e.id.split('.')[1] ?? '' })),
    ...offer.map((o) => ({ kind: 'offer' as const, category: '', label: `הצעה · ${o.label}`.slice(0, 120), text: o.text, field: '' })),
  ]
}

/** Up to `max` pieces, a few from every label in turn: the avatar first, then "who am I", then the offer. */
function spread(list: Material[], max: number): Material[] {
  const groups = new Map<string, Material[]>()
  for (const m of list) groups.set(m.label, [...(groups.get(m.label) ?? []), m])
  const queues = [...groups.values()]
  const out: Material[] = []
  while (out.length < max && queues.some((q) => q.length)) for (const q of queues) if (q.length && out.length < max) out.push(q.shift()!)
  return out
}

// ---------- Ideas from fixed patterns (no AI) ----------

type Pattern = { title: (t: string) => string; message: string; goal: ContentGoal }
const p = (title: (t: string) => string, message: string, goal: ContentGoal): Pattern => ({ title, message, goal })

/** The patterns of every category: the customer's own words go into the quotes, as they are. */
const PATTERNS: Record<string, Pattern[]> = {
  'avatar:pains': [
    p((t) => `״${t}״? ככה מתחילים לפתור את זה`, 'הכאב הזה מוכר לקהל שלכם. הסרטון מראה שאתם מבינים אותו, ונותן צעד ראשון אחד.', 'trust'),
    p((t) => `למה ״${t}״ קורה לכל כך הרבה אנשים`, 'הבעיה לא מקרית ולא אשמת הצופה. יש לה סיבה, ואפשר לטפל בה.', 'reach'),
    p((t) => `המחיר האמיתי של ״${t}״`, 'מה הבעיה הזאת עולה לצופה בפועל, ולמה לא כדאי לחכות איתה.', 'connect'),
  ],
  'avatar:situations': [
    p((t) => `מכירים את הרגע הזה? ״${t}״`, 'הצופה מזהה את עצמו ברגע מהחיים שלו, ומבין שאתם מכירים אותו מקרוב.', 'connect'),
    p((t) => `״${t}״: מה הייתי עושה ברגע הזה`, 'לרגע שהצופה מכיר יש תגובה אחרת, פשוטה, שאפשר לנסות כבר היום.', 'trust'),
  ],
  'avatar:limiting': [
    p((t) => `״${t}״: האמונה שעוצרת אתכם, ומה האמת`, 'האמונה הזאת עוצרת את הצופה. הסרטון מראה נקודת מבט אחרת.', 'trust'),
    p((t) => `חושבים ״${t}״? בואו נבדוק את זה רגע`, 'אפשר לבדוק את המחשבה הזאת במקום להאמין לה אוטומטית.', 'connect'),
  ],
  'avatar:mistakes': [
    p((t) => `הטעות הנפוצה: ״${t}״, ומה עושים במקום`, 'יש טעות שחוזרת אצל הרבה אנשים, ויש דרך אחרת לעשות את זה.', 'trust'),
    p((t) => `ניסיתם ״${t}״ וזה לא עבד? זו הסיבה`, 'מה שהצופה ניסה לא נכשל בגללו. הסרטון מסביר מה היה חסר.', 'connect'),
  ],
  'avatar:bridges': [p((t) => `חושבים ש״${t}״? זה מה שבאמת עוזר`, 'מה שהצופה חושב שיפתור את הבעיה, מול מה שעוזר בפועל.', 'trust')],
  'avatar:advancing': [p((t) => `״${t}״: ההבנה שמשנה את התמונה`, 'הבנה אחת שעוזרת לצופה לראות שאפשר לפעול.', 'trust')],
  'avatar:desires': [
    p((t) => `רוצים ״${t}״? זה הצעד הראשון`, 'לרצון של הצופה יש צעד ראשון ברור, ואפשר להתחיל בו עכשיו.', 'leads'),
    p((t) => `מה באמת צריך כדי להגיע ל״${t}״`, 'מה עומד בין הצופה לבין מה שהוא רוצה, בלי הבטחות.', 'trust'),
  ],
  'avatar:goals': [
    p((t) => `״${t}״: איך נראית הדרך לשם`, 'המטרה של הצופה אפשרית, וזה הסדר שבו מתקדמים אליה.', 'trust'),
    p((t) => `מה מפריד ביניכם לבין ״${t}״`, 'הדבר האחד שמעכב את הצופה בדרך למטרה שלו.', 'connect'),
  ],
  'me:past': [p((t) => `מאיפה התחלתי: ״${t}״`, 'הסיפור האישי שלכם: מאיפה באתם, ולמה אתם מבינים את הקהל.', 'connect')],
  'me:hardships': [p((t) => `הקושי שכמעט עצר אותי: ״${t}״`, 'גם לכם היה קשה. מה עזר לכם להמשיך.', 'connect')],
  'me:failures': [p((t) => `הכישלון שלימד אותי הכי הרבה: ״${t}״`, 'כישלון אמיתי שלכם, והלקח שיצא ממנו.', 'connect')],
  'me:wins': [p((t) => `״${t}״: מה למדתי בדרך לשם`, 'הישג אמיתי שלכם, ומה הצופה יכול לקחת ממנו.', 'trust')],
  'me:turning': [p((t) => `הרגע ששינה לי את הכיוון: ״${t}״`, 'נקודת המפנה שלכם, ומה היא שינתה בדרך שבה אתם עובדים.', 'connect')],
  'me:values': [p((t) => `למה חשוב לי ״${t}״`, 'במה אתם מאמינים, ואיך זה נראה בעבודה שלכם.', 'connect')],
  'me:blockers': [p((t) => `מה שעצר אותי: ״${t}״, ואיך יצאתי מזה`, 'החסם שלכם, ומה שחרר אותו.', 'connect')],
  'me:wants': [p((t) => `לאן אני הולך: ״${t}״`, 'החזון שלכם, ולמה הוא נוגע גם לקהל.', 'connect')],
  'me:goals': [p((t) => `הפרק הבא שלי: ״${t}״`, 'מה אתם בונים עכשיו, ולמה.', 'connect')],
}
/** The order in which the categories give ideas (the audience's pains and beliefs first). */
const ORDER = ['avatar:pains', 'avatar:limiting', 'avatar:mistakes', 'avatar:desires', 'avatar:situations', 'avatar:goals', 'avatar:bridges', 'avatar:advancing', 'me:turning', 'me:failures', 'me:hardships', 'me:wins', 'me:past', 'me:values', 'me:blockers', 'me:wants', 'me:goals']

const QUOTE = 58

/** The customer's words, short enough for a title: the first sentence, cut at a word. */
export function shortQuote(text: string): string {
  let t = text.replace(/\s+/g, ' ').trim()
  // A table row ("column: value · column: value"): the first value.
  const cell = /^[^:]{2,40}:\s*(.+?)(?:\s·\s|$)/.exec(t)
  if (cell?.[1] && t.includes(' · ')) t = cell[1]
  const sentence = /^(.{12,}?)[.!?…](\s|$)/.exec(t)
  if (sentence?.[1]) t = sentence[1]
  t = t.replace(/^[״"'׳\s]+|[״"'׳\s.,;:!?…-]+$/g, '')
  if (t.length <= QUOTE) return t
  const cut = t.slice(0, QUOTE)
  const space = cut.lastIndexOf(' ')
  return `${(space > 25 ? cut.slice(0, space) : cut).replace(/[\s.,;:-]+$/, '')}…`
}

/** Answers that describe who the audience is: they are not a pain or a wish to build a title around. */
const NOT_A_QUOTE = new Set(['who_audience', 'not_fit'])

function ruleIdeas(material: Material[], taken: Set<string>, max: number): Built[] {
  const byKey = new Map<string, Material[]>()
  for (const m of material) {
    if (m.kind === 'offer' || NOT_A_QUOTE.has(m.field)) continue
    const key = `${m.kind}:${m.category}`
    if (PATTERNS[key]) byKey.set(key, [...(byKey.get(key) ?? []), m])
  }
  const out: Built[] = []
  const most = Math.max(0, ...ORDER.map((k) => PATTERNS[k]?.length ?? 0))
  // Round by round: every piece gets one idea before any piece gets a second one. In a round the categories take
  // turns and the pieces of one category use different patterns, so the bank does not open with ten titles alike.
  for (let round = 0; round < most && out.length < max; round++) {
    const queues = ORDER.flatMap((key) => {
      const patterns = PATTERNS[key] ?? []
      if (round >= patterns.length) return []
      return [(byKey.get(key) ?? []).slice(0, 8).map((m, i) => ({ m, pattern: patterns[(i + round) % patterns.length]! }))]
    })
    while (out.length < max && queues.some((q) => q.length)) {
      for (const queue of queues) {
        const next = queue.shift()
        if (!next || out.length >= max) continue
        const quote = shortQuote(next.m.text)
        if (quote.length < 4) continue
        const title = next.pattern.title(quote).slice(0, 120)
        const k = ideaKey(title)
        if (!k || taken.has(k)) continue
        taken.add(k)
        out.push({ title, message: next.pattern.message, goal: next.pattern.goal, videoTypeId: null, from: next.m })
      }
    }
  }
  return out
}

// ---------- The run ----------

async function ensureDoc(customerId: Types.ObjectId): Promise<IdeaBankDoc> {
  const found = await IdeaBank.findOne({ customerId })
  // An admin who looks as the customer changes nothing: they see the state of a bank that was not started.
  if (found || isViewOnly()) return found ?? new IdeaBank({ customerId })
  try {
    return await IdeaBank.findOneAndUpdate({ customerId }, { $setOnInsert: { customerId } }, { upsert: true, returnDocument: 'after' })
  } catch {
    const doc = await IdeaBank.findOne({ customerId })
    if (!doc) throw new Error('idea bank: no document')
    return doc
  }
}

const isWorking = (doc: IdeaBankDoc) => doc.status === 'working' && Boolean(doc.startedAt && Date.now() - doc.startedAt.getTime() < STUCK)

/** Starts a run unless one is on; true when this call started it. The run goes on after the response. */
async function start(customer: CustomerDoc, plan: PlanDoc | null, doing: 'build' | 'refresh', trigger: BankTrigger): Promise<boolean> {
  const now = Date.now()
  const doc = await IdeaBank.findOneAndUpdate(
    { customerId: customer._id, ...(doing === 'build' ? { builtAt: null } : {}), $or: [{ status: { $ne: 'working' } }, { startedAt: { $lt: new Date(now - STUCK) } }] },
    { $set: { status: 'working', doing, startedAt: new Date(now), error: '' } },
    { returnDocument: 'after' },
  )
  if (!doc) return false
  void run(customer, plan, doing, trigger, doc)
  return true
}

async function aiIdeas(customer: CustomerDoc, plan: PlanDoc | null, material: Material[], takenTitles: string[], taken: Set<string>, count: number): Promise<Built[]> {
  const [business, types] = await Promise.all([businessFile(customer, { plan }), MethodItem.find({ kind: 'videoType', published: true }).sort({ order: 1 }).limit(40).select('title summary')])
  const sources = spread(material, PER_RUN).map((m, i) => ({ id: `S${i + 1}`, label: m.label, text: m.text, m }))
  const videoTypes = types.map((t, i) => ({ id: `V${i + 1}`, title: t.title, summary: t.summary.slice(0, 160), doc: t }))
  const ideas = await starterIdeas({ business }, { count, sources, videoTypes, taken: takenTitles })
  const perSource = new Map<string, number>()
  return ideas.flatMap((idea) => {
    const key = ideaKey(idea.title)
    const from = sources.find((s) => s.id === idea.source.trim().toUpperCase())
    // An idea without a real piece of the customer's material behind it is left out.
    if (!key || !from || taken.has(key) || (perSource.get(from.id) ?? 0) >= 4) return []
    taken.add(key)
    perSource.set(from.id, (perSource.get(from.id) ?? 0) + 1)
    const type = videoTypes.find((v) => v.id === idea.videoType.trim().toUpperCase())
    return [{ title: idea.title, message: idea.message, goal: idea.goal, videoTypeId: (type?.doc._id as Types.ObjectId | undefined) ?? null, from: from.m }]
  })
}

async function run(customer: CustomerDoc, plan: PlanDoc | null, doing: 'build' | 'refresh', trigger: BankTrigger, doc: IdeaBankDoc): Promise<void> {
  const customerId = customer._id
  const cost = { inputTokens: 0, outputTokens: 0, costUsd: 0 }
  try {
    const [material, bank, { ai }] = await Promise.all([materialOf(customer, plan), ContentItem.find({ customerId }).select('title stage rank').limit(MAX_CONTENT_ITEMS), privacySettings()])
    const takenTitles = bank.map((i) => i.title)
    const taken = new Set([...takenTitles.map(ideaKey), ...doc.removed])
    const want = doing === 'build' ? STARTER.target : STARTER.refresh
    let ideas: Built[] = []
    let way: BankWay = 'rules'
    if (material.length && aiWorks() && ai.works) {
      try {
        await useAiQuota(customerId)
        ideas = await withAiUsage(
          (u) => {
            cost.inputTokens += u.inputTokens + u.cacheReadTokens + u.cacheWriteTokens
            cost.outputTokens += u.outputTokens
            cost.costUsd += estimateCost(u).costUsd
          },
          () => aiIdeas(customer, plan, material, takenTitles, taken, want),
        )
        if (ideas.length) way = 'ai'
      } catch (err) {
        // The bank is still built, from the patterns.
        if (!(err instanceof AiError)) console.error('idea bank (AI):', err)
      }
    }
    ideas = ideas.slice(0, doing === 'build' ? STARTER.max : STARTER.refresh)
    // Too few from the AI (or no AI): the patterns fill the bank up.
    const floor = doing === 'build' ? STARTER.min : way === 'ai' ? 0 : STARTER.refresh
    if (ideas.length < floor) ideas = [...ideas, ...ruleIdeas(material, taken, (doing === 'build' ? STARTER.target : STARTER.refresh) - ideas.length)]

    const room = Math.max(0, MAX_CONTENT_ITEMS - bank.length)
    const adding = ideas.slice(0, room)
    const ranks = bank.filter((i) => i.stage === 'idea').map((i) => i.rank)
    // The first bank goes under the customer's own ideas; a refresh goes on top, where it is seen.
    const base = doing === 'build' ? Math.max(0, ...ranks) + 1 : Math.min(0, ...ranks) - adding.length
    if (adding.length) {
      await ContentItem.insertMany(
        adding.map((idea, i) => ({
          customerId,
          title: idea.title,
          stage: 'idea',
          goal: idea.goal,
          message: idea.message,
          videoTypeId: idea.videoTypeId,
          source: { kind: idea.from.kind === 'offer' ? 'ai' : idea.from.kind, label: `${idea.from.label}: ${idea.from.text}`.slice(0, 200) },
          picks: idea.from.kind === 'offer' ? [] : [{ group: idea.from.kind, category: idea.from.category, text: idea.from.text.slice(0, 600) }],
          batch: 'starter',
          rank: base + i,
        })),
      )
    }
    const at = new Date()
    const empty = !adding.length
    const error = empty ? (material.length ? (doing === 'build' ? 'לא הצלחנו לבנות רעיונות מהחומר שלכם כרגע. נסו שוב מאוחר יותר.' : 'לא מצאנו רעיונות חדשים בחומר שלכם כרגע.') : 'עוד אין לנו חומר מהאווטאר או ממי אני.') : ''
    await IdeaBank.updateOne(
      { customerId },
      {
        $set: {
          status: empty && doing === 'build' ? 'failed' : 'idle',
          error,
          ...(doing === 'build' && !empty ? { builtAt: at, way, trigger, added: adding.length, seenAt: null } : {}),
          ...(doing === 'refresh' ? { refreshedAt: at, refreshAdded: adding.length } : {}),
        },
        $push: { runs: { $each: [{ at, kind: doing, way, added: adding.length, ...cost, costUsd: Math.round(cost.costUsd * 1_000_000) / 1_000_000 }], $slice: -30 } },
      },
    )
  } catch (err) {
    console.error('idea bank:', err)
    await IdeaBank.updateOne({ customerId }, { $set: { status: 'failed', error: 'לא הצלחנו לבנות את בנק הרעיונות כרגע. נסו שוב מאוחר יותר.' } }).catch(() => {})
  }
}

// ---------- What the customer sees ----------

export type StarterView = {
  /** waiting: the avatar is not approved yet · offer: the bank can be built on request · working · ready · failed */
  state: 'waiting' | 'offer' | 'working' | 'ready' | 'failed'
  doing: 'build' | 'refresh'
  avatar: AvatarState
  /** Whether the AI writes the ideas (else the fixed patterns do). */
  ai: boolean
  builtAt: string | null
  way: BankWay | ''
  added: number
  refreshedAt: string | null
  refreshAdded: number
  error: string
  /** The customer saw the "your bank is ready" note. */
  seen: boolean
  /** The names of the video types that the bank's ideas use. */
  videoTypes: Record<string, string>
  target: { min: number; max: number }
}

/**
 * The state of the first bank. `auto` (the content page opened) builds it when the avatar is approved and the bank
 * was never built; `ask` builds it now (the customer pressed the button).
 */
export async function starterFor(customer: CustomerDoc, plan: PlanDoc | null, mode: 'look' | 'auto' | 'ask'): Promise<StarterView> {
  const [doc, sources, { ai }, ideaCount] = await Promise.all([ensureDoc(customer._id), contentSources(customer, plan), privacySettings(), ContentItem.countDocuments({ customerId: customer._id, stage: 'idea' })])
  const filled = sources.entries.filter((e) => e.group === 'avatar').length
  const avatar = await avatarState(customer, plan, filled)
  let working = isWorking(doc)
  let doing = doc.doing as 'build' | 'refresh'
  const canBuild = !doc.builtAt && !working && sources.entries.length > 0
  if (canBuild && ((mode === 'auto' && avatar.approved && ideaCount < BUSY_BANK) || (mode === 'ask' && avatar.approved))) {
    await start(customer, plan, 'build', mode === 'ask' ? 'ask' : 'visit')
    working = true
    doing = 'build'
  }
  const used = doc.builtAt ? await ContentItem.find({ customerId: customer._id, batch: 'starter', videoTypeId: { $ne: null } }).distinct('videoTypeId') : []
  const types = used.length ? await MethodItem.find({ _id: { $in: used } }).select('title') : []
  const state: StarterView['state'] = working ? 'working' : doc.builtAt ? 'ready' : doc.status === 'failed' ? 'failed' : avatar.approved && sources.entries.length > 0 ? 'offer' : 'waiting'
  return {
    state,
    doing,
    avatar,
    ai: aiWorks() && ai.works,
    builtAt: doc.builtAt?.toISOString() ?? null,
    way: (doc.way ?? '') as BankWay | '',
    added: doc.added ?? 0,
    refreshedAt: doc.refreshedAt?.toISOString() ?? null,
    refreshAdded: doc.refreshAdded ?? 0,
    error: working ? '' : doc.error,
    seen: Boolean(doc.seenAt),
    videoTypes: Object.fromEntries(types.map((t) => [t.id as string, t.title])),
    target: { min: STARTER.min, max: STARTER.max },
  }
}

/** "רענון רעיונות": a run that only adds ideas. Returns false when a run is already on or the bank was never built. */
export async function refreshStarter(customer: CustomerDoc, plan: PlanDoc | null): Promise<boolean> {
  const doc = await ensureDoc(customer._id)
  if (!doc.builtAt || isWorking(doc)) return false
  return start(customer, plan, 'refresh', 'ask')
}

export async function starterSeen(customerId: Types.ObjectId): Promise<void> {
  await IdeaBank.updateOne({ customerId, seenAt: null }, { $set: { seenAt: new Date() } })
}

/** An idea of the bank that the customer deleted does not come back in a refresh. */
export async function starterRemoved(customerId: Types.ObjectId, title: string): Promise<void> {
  const key = ideaKey(title)
  if (key) await IdeaBank.updateOne({ customerId }, { $push: { removed: { $each: [key], $slice: -300 } } }).catch(() => {})
}

/**
 * The hook of the avatar approval (routes/admin/works.ts): when the team approves the work of an avatar lesson, the
 * first bank is built in the background. It never throws and never holds the approval.
 */
export async function starterOnApproval(customerId: Types.ObjectId, taskId: Types.ObjectId | string): Promise<void> {
  try {
    const customer = await Customer.findById(customerId)
    const plan = customer?.planId ? await Plan.findById(customer.planId) : null
    if (!customer || !plan) return
    const task = learnerTasks(plan, customer).find((t) => t._id.toString() === String(taskId))
    if (!task || docSlotOf(task) !== 'avatar') return
    const doc = await ensureDoc(customer._id)
    if (doc.builtAt || isWorking(doc)) return
    await start(customer, plan, 'build', 'approval')
  } catch (err) {
    console.error('idea bank (approval):', err)
  }
}
