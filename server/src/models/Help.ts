import { model, Schema, type HydratedDocument, type InferSchemaType } from 'mongoose'

// The help assistant (the "עזרה" button on both sides). Two collections:
//   HelpQuestion: each question and the answer it got, with 👍/👎 from the person. Questions the manual did not
//     answer, or answers marked as not helpful, show to the team as "שאלות בלי תשובה", so the manual grows from
//     the real questions. Kept for about half a year.
//   HelpNote: an answer the team wrote for such a question. It joins the manual's index right away, next to the
//     sections of server/manual/manual.md, so the next person who asks gets it.

export const HELP_SIDES = ['customer', 'admin'] as const
export type HelpSide = (typeof HELP_SIDES)[number]

const helpQuestionSchema = new Schema(
  {
    side: { type: String, enum: HELP_SIDES, required: true },
    customerId: { type: Schema.Types.ObjectId, ref: 'Customer', default: null },
    adminName: { type: String, default: '', maxlength: 120 },
    question: { type: String, required: true, maxlength: 1000 },
    answer: { type: String, default: '', maxlength: 6000 },
    path: { type: String, default: '', maxlength: 200 },
    sources: { type: [String], default: [] },
    found: { type: Boolean, default: true },
    ai: { type: Boolean, default: true },
    helpful: { type: Boolean, default: null },
    handled: { type: Boolean, default: false },
  },
  { timestamps: true },
)
helpQuestionSchema.index({ createdAt: -1 })
helpQuestionSchema.index({ createdAt: 1 }, { expireAfterSeconds: 180 * 24 * 3600 })

export type HelpQuestionDoc = HydratedDocument<InferSchemaType<typeof helpQuestionSchema>>
export const HelpQuestion = model('HelpQuestion', helpQuestionSchema)

export const publicHelpQuestion = (q: HelpQuestionDoc) => ({
  id: q.id as string,
  side: q.side as HelpSide,
  who: q.side === 'admin' ? q.adminName || 'צוות' : 'לקוח',
  question: q.question,
  answer: q.answer ?? '',
  path: q.path ?? '',
  found: q.found !== false,
  ai: q.ai !== false,
  helpful: q.helpful ?? null,
  handled: q.handled === true,
  createdAt: q.createdAt,
})

const helpNoteSchema = new Schema(
  {
    side: { type: String, enum: HELP_SIDES, required: true },
    title: { type: String, required: true, trim: true, maxlength: 160 },
    body: { type: String, required: true, trim: true, maxlength: 6000 },
    route: { type: String, trim: true, default: '', maxlength: 200 },
    keywords: { type: String, trim: true, default: '', maxlength: 500 },
    createdBy: { type: String, default: '', maxlength: 120 },
  },
  { timestamps: true },
)
helpNoteSchema.index({ updatedAt: -1 })

export type HelpNoteDoc = HydratedDocument<InferSchemaType<typeof helpNoteSchema>>
export const HelpNote = model('HelpNote', helpNoteSchema)
