import { model, Schema, type HydratedDocument, type InferSchemaType } from 'mongoose'

// The AI part of the report before a cut meeting ("הכנה לפגישת חתך", PDF tasks 32 and 60). The facts are counted
// again each time the report opens; only the AI's reading of them is kept, with the facts it read, so Yarin sees
// what it was based on and when.
const meetingPrepSchema = new Schema(
  {
    customerId: { type: Schema.Types.ObjectId, ref: 'Customer', required: true },
    /** The meeting it prepares for (null = no meeting was set). */
    meetingAt: { type: Date, default: null },
    /** The cycle it covers. */
    from: { type: Date, required: true },
    to: { type: Date, required: true },
    headline: { type: String, default: '' },
    improved: { type: [String], default: [] },
    blocking: { type: [String], default: [] },
    /** The main gaps in the business itself (the brief before a meeting sends them to the team). */
    gaps: { type: [String], default: [] },
    decisions: { type: [String], default: [] },
    agenda: { type: [new Schema({ minutes: Number, topic: String }, { _id: false })], default: [] },
    ask: { type: [String], default: [] },
    focus: { type: String, default: '' },
    /** The facts the AI read, as text (for "על מה זה מבוסס"). */
    facts: { type: String, default: '' },
    /** Who asked for it ('' = the caretaker, before a meeting). */
    by: { type: String, default: '' },
  },
  { timestamps: true },
)
meetingPrepSchema.index({ customerId: 1, createdAt: -1 })

export type MeetingPrepDoc = HydratedDocument<InferSchemaType<typeof meetingPrepSchema>>
export const MeetingPrep = model('MeetingPrep', meetingPrepSchema)
