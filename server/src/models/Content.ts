import { model, Schema, type HydratedDocument, type InferSchemaType, type Types } from 'mongoose'
import { deleteContentLearning } from './ContentLearning.ts'
import { deleteContentRoutine } from './ContentRoutine.ts'
import { deleteHookPractice } from './HookPractice.ts'
import { deleteIdeaBank } from './IdeaBank.ts'

// The customer's content board (PDF task 15): ideas, hooks, scripts, shoot days, editing, publishing and the numbers
// of each post. All of it belongs to the customer; the admins see a summary (counts, dates, titles and numbers).

const DAY = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/

/** The road of a piece of content, in order: an idea, a script, a shoot, the editing, and published. */
export const CONTENT_STAGES = ['idea', 'script', 'shoot', 'edit', 'published'] as const
export type ContentStage = (typeof CONTENT_STAGES)[number]

export const CONTENT_FORMATS = ['reel', 'story', 'post', 'carousel', 'video', 'live', 'other'] as const
export type ContentFormat = (typeof CONTENT_FORMATS)[number]

export const CONTENT_PLATFORMS = ['instagram', 'tiktok', 'facebook', 'youtube', 'linkedin', 'other'] as const
export type ContentPlatform = (typeof CONTENT_PLATFORMS)[number]

/** The numbers of a post. The customer copies them from the app; a connection to the platform can fill the same fields. */
export const CONTENT_STATS = ['views', 'likes', 'comments', 'saves', 'shares', 'follows', 'leads'] as const
export type ContentStat = (typeof CONTENT_STATS)[number]

/** Where a number came from: typed by the customer, or read from the platform by a connection (Instagram, later). */
export const STAT_ORIGINS = ['manual', 'auto'] as const
export type StatOrigin = (typeof STAT_ORIGINS)[number]

/** The connections that can fill the numbers by themselves ('' = none; none is built yet). */
export const STAT_PROVIDERS = ['', 'instagram'] as const
export type StatProvider = (typeof STAT_PROVIDERS)[number]

/** What the piece of content is for (Yarin, item 5). '' = not chosen yet. */
export const CONTENT_GOALS = ['', 'reach', 'trust', 'connect', 'leads', 'sale'] as const
export type ContentGoal = (typeof CONTENT_GOALS)[number]

/** Where the idea came from: the avatar, the "who am I" story, an idea method, a lesson, the AI, a model video, or them. */
export const IDEA_SOURCES = ['', 'avatar', 'me', 'method', 'lesson', 'ai', 'model', 'own'] as const
export type IdeaSource = (typeof IDEA_SOURCES)[number]

/** The strategic concept of lesson 13. */
export const CONTENT_CONCEPTS = ['', 'avatar', 'viral'] as const
export type ContentConcept = (typeof CONTENT_CONCEPTS)[number]

/** Before the shoot: general points, or the script word for word. */
export const SCRIPT_MODES = ['', 'points', 'verbatim'] as const
export type ScriptMode = (typeof SCRIPT_MODES)[number]

/** The checklist before a shoot. */
export const PREP_KEYS = ['script', 'hook', 'light', 'sound', 'phone', 'look', 'place', 'takes'] as const
export type PrepKey = (typeof PREP_KEYS)[number]

/** The three relevance questions of lesson 08: trust, connection, and would they share or save it. */
export const FIT_KEYS = ['trust', 'connect', 'share'] as const
export type FitKey = (typeof FIT_KEYS)[number]

export const PICK_GROUPS = ['avatar', 'me'] as const
export const MAX_PICKS = 8
export const MAX_PARTS = 12
/** The answers of the other templates that the customer tried on a card: switching template never loses them. */
export const MAX_SAVED_TEMPLATES = 8

/** How an item was made in bulk by the system ('' = one by one, by the customer). */
export const ITEM_BATCHES = ['', 'starter', 'lesson'] as const
export type ItemBatch = (typeof ITEM_BATCHES)[number]

/** The stages after the idea, in order: an item that jumps ahead passed the ones before it too. */
export const LOGGED_STAGES = ['script', 'shoot', 'edit', 'published'] as const

/** Writes when the item first reached `stage` (and the stages before it). A step back changes nothing. */
export function logStage(item: { stageLog?: Partial<Record<(typeof LOGGED_STAGES)[number], Date | null>> | null; set: (path: string, value: unknown) => unknown }, stage: ContentStage, at = new Date()): void {
  const upTo = LOGGED_STAGES.indexOf(stage as (typeof LOGGED_STAGES)[number])
  for (let i = 0; i <= upTo; i++) if (!item.stageLog?.[LOGGED_STAGES[i]!]) item.set(`stageLog.${LOGGED_STAGES[i]!}`, at)
}

export const MAX_CONTENT_ITEMS = 2000
export const MAX_CONTENT_HOOKS = 500
export const MAX_STAT = 1_000_000_000

const statField = { type: Number, min: 0, max: MAX_STAT, default: null }
const statsSchema = new Schema(
  { views: statField, likes: statField, comments: statField, saves: statField, shares: statField, follows: statField, leads: statField },
  { _id: false },
)

/** The origin of each number. Null with a number = typed by the customer before origins were kept (reads as manual). */
const originField = { type: String, enum: [...STAT_ORIGINS, null], default: null }
const statsFromSchema = new Schema(
  { views: originField, likes: originField, comments: originField, saves: originField, shares: originField, follows: originField, leads: originField },
  { _id: false },
)

/** The post on the platform that a connection reads the numbers from, and when it last did. */
const statsSyncSchema = new Schema(
  {
    provider: { type: String, enum: STAT_PROVIDERS, default: '' },
    /** The platform's id of the post (never shown; the customer's link stays in `link`). */
    mediaId: { type: String, trim: true, maxlength: 120, default: '' },
    at: { type: Date, default: null },
  },
  { _id: false },
)

const fitSchema = new Schema({ trust: { type: Boolean, default: null }, connect: { type: Boolean, default: null }, share: { type: Boolean, default: null } }, { _id: false })

/** A fact from the avatar or the "who am I" document that the script is built on: a copy, so it stays as it was. */
const pickSchema = new Schema(
  {
    group: { type: String, enum: PICK_GROUPS, required: true },
    category: { type: String, trim: true, maxlength: 40, default: '' },
    text: { type: String, trim: true, maxlength: 600, required: true },
  },
  { _id: false },
)

/** One part of a writing template, with what the customer wrote in it. */
const partSchema = new Schema(
  {
    title: { type: String, trim: true, maxlength: 120, default: '' },
    question: { type: String, trim: true, maxlength: 1500, default: '' },
    text: { type: String, trim: true, maxlength: 2000, default: '' },
  },
  { _id: false },
)

/** The answers of a template that the card does not show now: they come back when the customer picks it again. */
const savedPartsSchema = new Schema(
  {
    templateId: { type: Schema.Types.ObjectId, required: true },
    parts: { type: [partSchema], default: [] },
  },
  { _id: false },
)

/** The most script versions a card keeps (the oldest goes first). */
export const MAX_SCRIPT_VERSIONS = 20

/** A snapshot of the card's script work (the template answers, the script and the hook), taken before the assistant's
 *  text goes in, before a restore, or when the customer saves a version. Restoring one never loses the current text. */
const scriptVersionSchema = new Schema(
  {
    label: { type: String, trim: true, maxlength: 60, default: '' },
    templateId: { type: Schema.Types.ObjectId, default: null },
    parts: { type: [partSchema], default: [] },
    script: { type: String, trim: true, maxlength: 6000, default: '' },
    hook: { type: String, trim: true, maxlength: 300, default: '' },
    createdAt: { type: Date, default: () => new Date() },
  },
  { _id: true },
)

/** One point of a script check ("בדקו את התסריט שלי"): a must or a recommendation, with what became of it. */
const reviewPointSchema = new Schema(
  {
    id: { type: String, trim: true, maxlength: 16, required: true },
    level: { type: String, enum: ['must', 'better'], required: true },
    criterion: { type: String, trim: true, maxlength: 20, default: '' },
    target: { type: String, enum: ['hook', 'part', 'script', 'cta'], required: true },
    part: { type: Number, min: 0, max: MAX_PARTS, default: 0 },
    text: { type: String, trim: true, maxlength: 300, default: '' },
    todo: { type: String, trim: true, maxlength: 300, default: '' },
    state: { type: String, enum: ['open', 'done', 'dropped'], default: 'open' },
    round: { type: Number, min: 0, default: 0 },
    fix: {
      type: new Schema({ title: { type: String, trim: true, maxlength: 80, default: '' }, text: { type: String, trim: true, maxlength: 6000, default: '' }, why: { type: String, trim: true, maxlength: 200, default: '' } }, { _id: false }),
      default: null,
    },
  },
  { _id: false },
)

/** What a card keeps of its script checks: the status, and the memory that lets a repeat check stay focused (content/reviewState.ts). */
const reviewSchema = new Schema(
  {
    status: { type: String, enum: ['', 'fix', 'improve', 'ready'], default: '' },
    round: { type: Number, min: 0, default: 0 },
    at: { type: Date, default: null },
    ai: { type: Boolean, default: false },
    final: { type: String, trim: true, maxlength: 400, default: '' },
    hash: { type: String, trim: true, maxlength: 8, default: '' },
    seen: { type: new Schema({ hook: { type: String, maxlength: 8 }, cta: { type: String, maxlength: 8 }, body: { type: [String], default: [] } }, { _id: false }), default: null },
    points: { type: [reviewPointSchema], default: [] },
    wordings: { type: [String], default: [] },
    skipped: { type: [String], default: [] },
  },
  { _id: false },
)

const contentItemSchema = new Schema(
  {
    customerId: { type: Schema.Types.ObjectId, ref: 'Customer', required: true, index: true },
    /** The idea, in one line. */
    title: { type: String, trim: true, required: true, maxlength: 120 },
    stage: { type: String, enum: CONTENT_STAGES, default: 'idea' },
    format: { type: String, enum: CONTENT_FORMATS, default: 'reel' },
    platform: { type: String, enum: CONTENT_PLATFORMS, default: 'instagram' },
    /** The first line of the video: what stops the scroll. */
    hook: { type: String, trim: true, maxlength: 300, default: '' },
    script: { type: String, trim: true, maxlength: 6000, default: '' },
    /** What the viewer should do at the end: send a message, comment a word, click the link. */
    cta: { type: String, trim: true, maxlength: 300, default: '' },
    /** The customer chose a video that ends without a call to action (a choice, not a missing field). */
    noCta: { type: Boolean, default: false },
    /** The last script check and its memory. Null = never checked (all the cards from before 2026-12-15). */
    review: { type: reviewSchema, default: null },
    /** Israel days ("YYYY-MM-DD"). `publishOn` is the plan; once published, it is the day it went out. */
    shootOn: { type: String, match: DAY, default: null },
    publishOn: { type: String, match: DAY, default: null },
    /** The link to the post, once it is out. */
    link: { type: String, trim: true, maxlength: 500, default: '' },
    stats: { type: statsSchema, default: () => ({}) },
    /** Who wrote each number: the customer, or a connection to the platform. */
    statsFrom: { type: statsFromSchema, default: () => ({}) },
    statsSync: { type: statsSyncSchema, default: () => ({}) },
    /** The day the numbers were written last. */
    statsOn: { type: String, match: DAY, default: null },
    notes: { type: String, trim: true, maxlength: 2000, default: '' },
    // ---------- The studio card (Yarin, items 5-12; 2026-12-09). All optional, so the older items stay as they are. ----------
    goal: { type: String, enum: CONTENT_GOALS, default: '' },
    source: {
      type: new Schema(
        {
          kind: { type: String, enum: IDEA_SOURCES, default: '' },
          label: { type: String, trim: true, maxlength: 200, default: '' },
        },
        { _id: false },
      ),
      default: () => ({}),
    },
    fit: { type: fitSchema, default: () => ({}) },
    concept: { type: String, enum: CONTENT_CONCEPTS, default: '' },
    /** Items of the method library (models/MethodItem.ts). */
    videoTypeId: { type: Schema.Types.ObjectId, default: null },
    templateId: { type: Schema.Types.ObjectId, default: null },
    hookTemplateId: { type: Schema.Types.ObjectId, default: null },
    visualId: { type: Schema.Types.ObjectId, default: null },
    parts: { type: [partSchema], default: [] },
    savedParts: { type: [savedPartsSchema], default: [] },
    /** The script versions (newest last). Not part of the card's view: they load on demand. */
    scriptVersions: { type: [scriptVersionSchema], default: [] },
    picks: { type: [pickSchema], default: [] },
    scriptMode: { type: String, enum: SCRIPT_MODES, default: '' },
    prep: { type: [{ type: String, enum: PREP_KEYS }], default: [] },
    editNotes: { type: String, trim: true, maxlength: 2000, default: '' },
    /** The main message of the video, in one sentence (Yarin's 12/10 list, item 9). */
    message: { type: String, trim: true, maxlength: 300, default: '' },
    /** 'starter' = an idea of the first bank (made after the avatar was approved); 'lesson' = a script that the hook practice brought from lesson 10; '' = any other item. */
    batch: { type: String, enum: ITEM_BATCHES, default: '' },
    /** When the item first reached each stage (the weekly "planned against done" reads it; item 7). */
    stageLog: {
      type: new Schema({ script: { type: Date, default: null }, shoot: { type: Date, default: null }, edit: { type: Date, default: null }, published: { type: Date, default: null } }, { _id: false }),
      default: () => ({}),
    },
    /** The order inside a board column (lower comes first). */
    rank: { type: Number, default: 0 },
  },
  { timestamps: true },
)
contentItemSchema.index({ customerId: 1, publishOn: 1 })

export type ContentItemDoc = HydratedDocument<InferSchemaType<typeof contentItemSchema>>
export const ContentItem = model('ContentItem', contentItemSchema)

export const CONTENT_HOOK_ORIGINS = ['own', 'library'] as const
export type ContentHookOrigin = (typeof CONTENT_HOOK_ORIGINS)[number]

/** The hook bank: strong first lines, kept for the days without ideas. */
const contentHookSchema = new Schema(
  {
    customerId: { type: Schema.Types.ObjectId, ref: 'Customer', required: true, index: true },
    text: { type: String, trim: true, required: true, maxlength: 200 },
    /** Where the hook came from: the customer's own words, or a template of the method library as it is. Old hooks are 'own'. */
    origin: { type: String, enum: CONTENT_HOOK_ORIGINS, default: 'own' },
    /** The hook template that it came from (also kept when the customer rewrote it). */
    templateId: { type: Schema.Types.ObjectId, default: null },
  },
  { timestamps: true },
)

export type ContentHookDoc = HydratedDocument<InferSchemaType<typeof contentHookSchema>>
export const ContentHook = model('ContentHook', contentHookSchema)

/** The origin of a number as the screens show it: null without a number; a number from before origins were kept is manual. */
export const statOrigin = (item: Pick<ContentItemDoc, 'stats' | 'statsFrom'>, key: ContentStat): StatOrigin | null =>
  (item.stats?.[key] ?? null) === null ? null : ((item.statsFrom?.[key] ?? 'manual') as StatOrigin)

type StatTarget = Pick<ContentItemDoc, 'stats' | 'statsFrom'> & { set: (path: string, value: unknown) => unknown }

/** Writes one number with its origin (null clears both). True when something changed. */
export function setStat(item: StatTarget, key: ContentStat, value: number | null, origin: StatOrigin): boolean {
  const from = value === null ? null : origin
  if ((item.stats?.[key] ?? null) === value && (item.statsFrom?.[key] ?? null) === from) return false
  item.set(`stats.${key}`, value)
  item.set(`statsFrom.${key}`, from)
  return true
}

/**
 * The numbers that a connection read from the platform (the Instagram connection will call this; nothing calls it
 * yet). A number that the platform gave is marked 'auto'. A number that the customer typed stays as it is unless
 * `replaceManual` is set, and a number that the platform does not give (inquiries) is never touched. Returns the
 * numbers that changed.
 */
export function applyAutoStats(
  item: StatTarget,
  numbers: Partial<Record<ContentStat, number | null>>,
  sync: { provider: Exclude<StatProvider, ''>; mediaId?: string; at?: Date; replaceManual?: boolean },
): ContentStat[] {
  const changed: ContentStat[] = []
  for (const key of CONTENT_STATS) {
    const value = numbers[key]
    if (value === undefined || value === null || !Number.isFinite(value) || value < 0) continue
    if (statOrigin(item, key) === 'manual' && !sync.replaceManual) continue
    if (setStat(item, key, Math.min(Math.round(value), MAX_STAT), 'auto')) changed.push(key)
  }
  item.set('statsSync.provider', sync.provider)
  if (sync.mediaId) item.set('statsSync.mediaId', sync.mediaId)
  item.set('statsSync.at', sync.at ?? new Date())
  return changed
}

/** The card's script check as the screens read it (plain data; null when the card was never checked). */
function reviewView(item: ContentItemDoc) {
  const r = item.review
  if (!r || !r.status) return null
  return {
    status: r.status as 'fix' | 'improve' | 'ready',
    round: r.round ?? 0,
    at: r.at ?? null,
    ai: Boolean(r.ai),
    final: r.final ?? '',
    hash: r.hash ?? '',
    seen: r.seen ? { hook: r.seen.hook ?? '', cta: r.seen.cta ?? '', body: [...(r.seen.body ?? [])] } : null,
    points: (r.points ?? []).map((p) => ({
      id: p.id,
      level: p.level as 'must' | 'better',
      criterion: p.criterion ?? '',
      target: p.target as 'hook' | 'part' | 'script' | 'cta',
      part: p.part ?? 0,
      text: p.text ?? '',
      todo: p.todo ?? '',
      state: (p.state ?? 'open') as 'open' | 'done' | 'dropped',
      round: p.round ?? 0,
      fix: p.fix ? { title: p.fix.title ?? '', text: p.fix.text ?? '', why: p.fix.why ?? '' } : null,
    })),
    wordings: [...(r.wordings ?? [])],
    skipped: [...(r.skipped ?? [])],
  }
}

export function toContentItemView(item: ContentItemDoc) {
  const stats = Object.fromEntries(CONTENT_STATS.map((key) => [key, item.stats?.[key] ?? null])) as Record<ContentStat, number | null>
  const statsFrom = Object.fromEntries(CONTENT_STATS.map((key) => [key, statOrigin(item, key)])) as Record<ContentStat, StatOrigin | null>
  return {
    id: item.id as string,
    title: item.title,
    stage: item.stage as ContentStage,
    format: item.format as ContentFormat,
    platform: item.platform as ContentPlatform,
    hook: item.hook,
    script: item.script,
    cta: item.cta,
    noCta: Boolean(item.noCta),
    review: reviewView(item),
    shootOn: item.shootOn ?? null,
    publishOn: item.publishOn ?? null,
    link: item.link,
    stats,
    statsFrom,
    statsAuto: { provider: (item.statsSync?.provider ?? '') as StatProvider, at: item.statsSync?.at ?? null },
    statsOn: item.statsOn ?? null,
    notes: item.notes,
    goal: (item.goal ?? '') as ContentGoal,
    source: { kind: (item.source?.kind ?? '') as IdeaSource, label: item.source?.label ?? '' },
    fit: Object.fromEntries(FIT_KEYS.map((key) => [key, item.fit?.[key] ?? null])) as Record<FitKey, boolean | null>,
    concept: (item.concept ?? '') as ContentConcept,
    videoTypeId: item.videoTypeId?.toString() ?? null,
    templateId: item.templateId?.toString() ?? null,
    hookTemplateId: item.hookTemplateId?.toString() ?? null,
    visualId: item.visualId?.toString() ?? null,
    parts: (item.parts ?? []).map((p) => ({ title: p.title, question: p.question, text: p.text })),
    savedParts: (item.savedParts ?? []).map((s) => ({ templateId: s.templateId.toString(), parts: s.parts.map((p) => ({ title: p.title, question: p.question, text: p.text })) })),
    picks: (item.picks ?? []).map((p) => ({ group: p.group as (typeof PICK_GROUPS)[number], category: p.category, text: p.text })),
    scriptMode: (item.scriptMode ?? '') as ScriptMode,
    prep: [...(item.prep ?? [])] as PrepKey[],
    editNotes: item.editNotes ?? '',
    message: item.message ?? '',
    batch: (item.batch ?? '') as ItemBatch,
    rank: item.rank,
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
  }
}

/** The same idea, written a little differently, is the same idea: no marks, case, punctuation or extra spaces. */
export const ideaKey = (title: string) =>
  title
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\u0591-\u05C7]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()

export const toContentHookView = (hook: ContentHookDoc) => ({
  id: hook.id as string,
  text: hook.text,
  origin: (hook.origin ?? 'own') as ContentHookOrigin,
  templateId: hook.templateId?.toString() ?? null,
  createdAt: hook.createdAt,
})

/** Removes a deleted customer's content board. */
export async function deleteContent(customerId: Types.ObjectId): Promise<void> {
  await Promise.all([ContentItem.deleteMany({ customerId }), ContentHook.deleteMany({ customerId }), deleteIdeaBank(customerId), deleteHookPractice(customerId), deleteContentRoutine(customerId), deleteContentLearning(customerId)])
}

export type ScriptVersionDoc = NonNullable<ContentItemDoc['scriptVersions']>[number]

export const toScriptVersionView = (v: ScriptVersionDoc) => ({
  id: String(v._id),
  label: v.label,
  templateId: v.templateId?.toString() ?? null,
  parts: (v.parts ?? []).map((p) => ({ title: p.title, question: p.question, text: p.text })),
  script: v.script,
  hook: v.hook,
  createdAt: v.createdAt,
})
