import { model, Schema, type HydratedDocument, type InferSchemaType } from 'mongoose'

// The professional side of one lesson, for the team and the AI (Yarin's message of Dec 2026, items 3 and 18):
// - source: the last check of the lesson's Google Docs source document: is it open, is it the right document, and its
//   text (the base of the comparison and of the knowledge card). The text stays in the database, never in the repo.
// - compare: the last comparison of the source document with what the portal shows, item by item, so nothing that
//   Yarin wrote (questions, templates, examples, explanations) is lost on the way to the portal.
// One document per lesson (task). A new collection: nothing that exists changes.

export const SOURCE_STATES = ['ok', 'private', 'mismatch', 'error'] as const
export type SourceState = (typeof SOURCE_STATES)[number]

/** What a gap is, and where it goes: a question or a template to the work screen, the rest to the knowledge card. */
export const GAP_KINDS = ['question', 'template', 'example', 'explanation', 'method', 'mistake', 'task', 'criterion'] as const
export type GapKind = (typeof GAP_KINDS)[number]
export const GAP_STATUSES = ['open', 'added', 'ignored'] as const

const sourceSchema = new Schema(
  {
    docId: { type: String, default: '' },
    /** The document's own title (its file name in Google Drive). */
    title: { type: String, default: '' },
    state: { type: String, enum: SOURCE_STATES, required: true },
    error: { type: String, default: '' },
    text: { type: String, default: '', maxlength: 120_000 },
    words: { type: Number, default: 0 },
    /** How well the document's title fits the lesson's title, 0–100. */
    match: { type: Number, default: 0 },
    checkedAt: { type: Date, required: true },
  },
  { _id: false },
)

const gapSchema = new Schema(
  {
    id: { type: String, required: true },
    kind: { type: String, enum: GAP_KINDS, required: true },
    title: { type: String, default: '' },
    /** The words in the source document, so the team can find the place. */
    quote: { type: String, default: '' },
    suggestion: { type: String, default: '' },
    /** A ready field for the work screen (questions and templates), or null. */
    field: { type: Schema.Types.Mixed, default: null },
    status: { type: String, enum: GAP_STATUSES, default: 'open' },
  },
  { _id: false },
)

const compareSchema = new Schema(
  {
    at: { type: Date, required: true },
    by: { type: String, default: '' },
    /** How much of the source document the portal already holds, 0–100. */
    coverage: { type: Number, default: 0 },
    summary: { type: String, default: '' },
    gaps: { type: [gapSchema], default: [] },
  },
  { _id: false },
)

const lessonCardSchema = new Schema(
  {
    planId: { type: Schema.Types.ObjectId, ref: 'Plan', required: true, index: true },
    taskId: { type: Schema.Types.ObjectId, required: true, unique: true },
    source: { type: sourceSchema, default: null },
    compare: { type: compareSchema, default: null },
  },
  { timestamps: true },
)

export type LessonCardDoc = HydratedDocument<InferSchemaType<typeof lessonCardSchema>>
export const LessonCard = model('LessonCard', lessonCardSchema)
