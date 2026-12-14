import { model, Schema, type HydratedDocument, type InferSchemaType } from 'mongoose'

// What Yarin and Oran add to the questions of a lesson's work screen (Yarin's list of 12/10, items 1 and 5):
//   - the explanation from the lesson next to a question: what to enter, why we ask, how to reach the answer, and
//     an example of a good answer. It is their text; an empty part is not shown.
//   - the smallest number of rows that the task asks for in a list or a table (the progress counter).
//   - where the customer's earlier answers that fit the question come from (see content/fieldSources.ts).
// One document per lesson. It lives apart from the worksheet itself, so writing the worksheet again (by AI or from
// the source document) keeps it for every question that keeps its id.

export const SETUP_LIMITS = { guide: 1500, sources: 12, columns: 8, fields: 400 } as const

const columnSchema = new Schema(
  {
    index: { type: Number, required: true, min: 0 },
    sources: { type: [String], default: [] },
  },
  { _id: false },
)

const fieldSchema = new Schema(
  {
    fieldId: { type: String, required: true, maxlength: 60 },
    /** null = the rows of the worksheet; 0 = no minimum. */
    min: { type: Number, default: null },
    what: { type: String, trim: true, default: '', maxlength: SETUP_LIMITS.guide },
    why: { type: String, trim: true, default: '', maxlength: SETUP_LIMITS.guide },
    how: { type: String, trim: true, default: '', maxlength: SETUP_LIMITS.guide },
    example: { type: String, trim: true, default: '', maxlength: SETUP_LIMITS.guide },
    /** The source keys of the question. Empty = the automatic choice (when `auto`). */
    sources: { type: [String], default: [] },
    /** For a table: the source keys of a column. */
    columns: { type: [columnSchema], default: [] },
    /** false = show no earlier answers under this question. */
    auto: { type: Boolean, default: true },
  },
  { _id: false },
)

const worksheetSetupSchema = new Schema(
  {
    planId: { type: Schema.Types.ObjectId, ref: 'Plan', required: true },
    taskId: { type: Schema.Types.ObjectId, required: true, unique: true },
    fields: { type: [fieldSchema], default: [] },
    updatedBy: { type: String, default: '', maxlength: 120 },
  },
  { timestamps: true },
)
worksheetSetupSchema.index({ planId: 1 })

export type WorksheetSetupDoc = HydratedDocument<InferSchemaType<typeof worksheetSetupSchema>>
export type FieldSetup = WorksheetSetupDoc['fields'][number]
export const WorksheetSetup = model('WorksheetSetup', worksheetSetupSchema)

export type GuideView = { what: string; why: string; how: string; example: string }

/** The explanation of one question, or null when every part is empty. */
export function guideOf(field: Pick<FieldSetup, 'what' | 'why' | 'how' | 'example'> | null | undefined): GuideView | null {
  if (!field) return null
  const guide = { what: field.what ?? '', why: field.why ?? '', how: field.how ?? '', example: field.example ?? '' }
  return guide.what || guide.why || guide.how || guide.example ? guide : null
}
