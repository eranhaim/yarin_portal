import { model, Schema, type HydratedDocument, type InferSchemaType, type Types } from 'mongoose'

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

/** The numbers of a post that the customer copies from the app (no connection to Instagram yet: task 16). */
export const CONTENT_STATS = ['views', 'likes', 'comments', 'saves', 'shares', 'leads'] as const
export type ContentStat = (typeof CONTENT_STATS)[number]

export const MAX_CONTENT_ITEMS = 2000
export const MAX_CONTENT_HOOKS = 500
export const MAX_STAT = 1_000_000_000

const statField = { type: Number, min: 0, max: MAX_STAT, default: null }
const statsSchema = new Schema(
  { views: statField, likes: statField, comments: statField, saves: statField, shares: statField, leads: statField },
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
    /** Israel days ("YYYY-MM-DD"). `publishOn` is the plan; once published, it is the day it went out. */
    shootOn: { type: String, match: DAY, default: null },
    publishOn: { type: String, match: DAY, default: null },
    /** The link to the post, once it is out. */
    link: { type: String, trim: true, maxlength: 500, default: '' },
    stats: { type: statsSchema, default: () => ({}) },
    /** The day the numbers were written last. */
    statsOn: { type: String, match: DAY, default: null },
    notes: { type: String, trim: true, maxlength: 2000, default: '' },
    /** The order inside a board column (lower comes first). */
    rank: { type: Number, default: 0 },
  },
  { timestamps: true },
)
contentItemSchema.index({ customerId: 1, publishOn: 1 })

export type ContentItemDoc = HydratedDocument<InferSchemaType<typeof contentItemSchema>>
export const ContentItem = model('ContentItem', contentItemSchema)

/** The hook bank: strong first lines, kept for the days without ideas. */
const contentHookSchema = new Schema(
  {
    customerId: { type: Schema.Types.ObjectId, ref: 'Customer', required: true, index: true },
    text: { type: String, trim: true, required: true, maxlength: 200 },
  },
  { timestamps: true },
)

export type ContentHookDoc = HydratedDocument<InferSchemaType<typeof contentHookSchema>>
export const ContentHook = model('ContentHook', contentHookSchema)

export function toContentItemView(item: ContentItemDoc) {
  const stats = Object.fromEntries(CONTENT_STATS.map((key) => [key, item.stats?.[key] ?? null])) as Record<ContentStat, number | null>
  return {
    id: item.id as string,
    title: item.title,
    stage: item.stage as ContentStage,
    format: item.format as ContentFormat,
    platform: item.platform as ContentPlatform,
    hook: item.hook,
    script: item.script,
    cta: item.cta,
    shootOn: item.shootOn ?? null,
    publishOn: item.publishOn ?? null,
    link: item.link,
    stats,
    statsOn: item.statsOn ?? null,
    notes: item.notes,
    rank: item.rank,
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
  }
}

export const toContentHookView = (hook: ContentHookDoc) => ({ id: hook.id as string, text: hook.text, createdAt: hook.createdAt })

/** Removes a deleted customer's content board. */
export async function deleteContent(customerId: Types.ObjectId): Promise<void> {
  await Promise.all([ContentItem.deleteMany({ customerId }), ContentHook.deleteMany({ customerId })])
}
