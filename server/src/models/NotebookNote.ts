import { model, Schema, type HydratedDocument, type InferSchemaType } from 'mongoose'

// "מחברת למידה אישית" (PDF task 14): what the customer writes in the notebook. An insight (about a lesson or in
// general) or the summary of a lesson (one per lesson). The feedback, the practice points and the meeting summaries
// of the notebook are not stored here: they come from the checks, the coaches and the meetings (notebook/notebook.ts).
// "coach": an answer of an AI coach that the customer kept (a script, a plan, a practice), PDF task 20.

export const NOTE_KINDS = ['insight', 'summary', 'coach'] as const
export type NoteKind = (typeof NOTE_KINDS)[number]
/** The kinds that the customer writes by hand. */
export const WRITTEN_KINDS = ['insight', 'summary'] as const

/** How many notes one customer can keep. */
export const MAX_NOTES = 500
export const MAX_NOTE_LENGTH = 6000
/** A kept answer of a coach can be longer than a note that the customer writes. */
export const MAX_COACH_NOTE_LENGTH = 12_000

const notebookNoteSchema = new Schema(
  {
    customerId: { type: Schema.Types.ObjectId, ref: 'Customer', required: true },
    kind: { type: String, enum: NOTE_KINDS, required: true },
    /** The plan lesson it is about. A summary always has one; an insight may have none. */
    taskId: { type: Schema.Types.ObjectId, default: null },
    text: { type: String, required: true, trim: true, maxlength: MAX_COACH_NOTE_LENGTH },
    /** A kept answer of a coach: its title, the session and the place of the answer in it. */
    title: { type: String, default: '', maxlength: 200 },
    coachSessionId: { type: Schema.Types.ObjectId, default: null },
    coachIndex: { type: Number, default: null },
  },
  { timestamps: true },
)
notebookNoteSchema.index({ customerId: 1, createdAt: -1 })
notebookNoteSchema.index({ coachSessionId: 1, coachIndex: 1 }, { partialFilterExpression: { coachSessionId: { $type: 'objectId' } } })

export type NotebookNoteDoc = HydratedDocument<InferSchemaType<typeof notebookNoteSchema>>
export const NotebookNote = model('NotebookNote', notebookNoteSchema)
