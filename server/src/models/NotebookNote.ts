import { model, Schema, type HydratedDocument, type InferSchemaType } from 'mongoose'

// "מחברת למידה אישית" (PDF task 14): what the customer writes in the notebook. An insight (about a lesson or in
// general) or the summary of a lesson (one per lesson). The feedback, the practice points and the meeting summaries
// of the notebook are not stored here: they come from the checks, the coaches and the meetings (notebook/notebook.ts).

export const NOTE_KINDS = ['insight', 'summary'] as const
export type NoteKind = (typeof NOTE_KINDS)[number]

/** How many notes one customer can keep. */
export const MAX_NOTES = 500
export const MAX_NOTE_LENGTH = 6000

const notebookNoteSchema = new Schema(
  {
    customerId: { type: Schema.Types.ObjectId, ref: 'Customer', required: true },
    kind: { type: String, enum: NOTE_KINDS, required: true },
    /** The plan lesson it is about. A summary always has one; an insight may have none. */
    taskId: { type: Schema.Types.ObjectId, default: null },
    text: { type: String, required: true, trim: true, maxlength: MAX_NOTE_LENGTH },
  },
  { timestamps: true },
)
notebookNoteSchema.index({ customerId: 1, createdAt: -1 })

export type NotebookNoteDoc = HydratedDocument<InferSchemaType<typeof notebookNoteSchema>>
export const NotebookNote = model('NotebookNote', notebookNoteSchema)
