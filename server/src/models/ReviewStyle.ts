import { model, Schema, type HydratedDocument, type InferSchemaType } from 'mongoose'
import { getSetting, putSetting } from './Game.ts'

// How Yarin writes a check: the examples that teach the AI his voice. Not a trained model: the newest and most
// relevant examples go into the prompt of each draft, so the drafts follow him as the bank grows.
//   "pasted" — a review that Yarin wrote in the past and pasted here (with the work it was about, when he has it).
//   "sent"   — a check he sent in the app. When it started from an AI draft, the draft is kept too: the difference
//              between the draft and what he sent is the best lesson.

export const EXAMPLE_SOURCES = ['pasted', 'sent'] as const

const reviewExampleSchema = new Schema(
  {
    source: { type: String, enum: EXAMPLE_SOURCES, required: true },
    taskTitle: { type: String, trim: true, default: '', maxlength: 200 },
    /** What the customer wrote (a part of it). */
    work: { type: String, default: '', maxlength: 4000 },
    /** The AI draft that Yarin started from ('' = he wrote it himself). */
    draft: { type: String, default: '', maxlength: 8000 },
    /** What Yarin sent (or pasted). */
    final: { type: String, required: true, maxlength: 8000 },
    /** He changed the draft before he sent it. */
    edited: { type: Boolean, default: true },
    by: { type: String, default: '', maxlength: 120 },
    workId: { type: Schema.Types.ObjectId, default: null },
  },
  { timestamps: true },
)
reviewExampleSchema.index({ createdAt: -1 })

export type ReviewExampleDoc = HydratedDocument<InferSchemaType<typeof reviewExampleSchema>>
export const ReviewExample = model('ReviewExample', reviewExampleSchema)

/** The bank keeps the newest examples that came from the app; pasted ones stay until Yarin removes them. */
export const MAX_SENT_EXAMPLES = 300
export const MAX_PASTED_EXAMPLES = 200

export function toReviewExampleView(e: ReviewExampleDoc) {
  return {
    id: e.id as string,
    source: e.source,
    taskTitle: e.taskTitle,
    work: e.work,
    draft: e.draft,
    final: e.final,
    edited: e.edited,
    by: e.by,
    createdAt: e.get('createdAt') as Date,
  }
}

// Yarin's own words about how he checks (free text he edits). Kept in the site settings.
const GUIDE_KEY = 'reviewStyle.guide'
export const getStyleGuide = () => getSetting<string>(GUIDE_KEY, '')
export const putStyleGuide = (text: string) => putSetting(GUIDE_KEY, text)

/** Keeps the bank small: the oldest examples from the app go first. */
export async function trimExamples(): Promise<void> {
  const extra = await ReviewExample.find({ source: 'sent' }).sort({ createdAt: -1 }).skip(MAX_SENT_EXAMPLES).select('_id')
  if (extra.length) await ReviewExample.deleteMany({ _id: { $in: extra.map((e) => e._id) } })
}
