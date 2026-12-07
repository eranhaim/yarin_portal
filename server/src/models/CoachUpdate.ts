import { model, Schema, type HydratedDocument, type InferSchemaType } from 'mongoose'
import { ADI_LEVELS } from './Adi.ts'

// A quick update from the mentor (Yarin, 2026-12-07: "עדכון מהיר מהמלווה"). After a phone call or a WhatsApp talk
// with the customer, Yarin or Oran write (or say) freely what happened. The AI turns it into a draft: the customer's
// state now, what they did outside the portal, new tasks with dates, the focus until the next meeting, what needs the
// team, a guideline for Adi, a status and a WhatsApp summary. The mentor checks the draft and approves it once; then
// it goes everywhere it belongs (the customer card, Adi, the tasks, the alerts). Nothing reaches the customer
// unless the mentor chooses to send the summary.

export const UPDATE_STATUSES = ['writing', 'ready', 'approved', 'failed', 'discarded'] as const
export type UpdateStatus = (typeof UPDATE_STATUSES)[number]

const draftSchema = new Schema(
  {
    headline: { type: String, default: '', maxlength: 200 },
    snapshot: { type: String, default: '', maxlength: 1500 },
    outside: { type: [{ type: String, maxlength: 300 }], default: [] },
    /** Plan tasks (by id) that the mentor says are done, or in progress, outside the portal. */
    planDone: { type: [String], default: [] },
    planStarted: { type: [String], default: [] },
    followDone: { type: [String], default: [] },
    tasks: { type: [new Schema({ text: { type: String, maxlength: 300 }, due: { type: String, default: '' } }, { _id: false })], default: [] },
    focus: { type: String, default: '', maxlength: 600 },
    needsUs: { type: [new Schema({ text: { type: String, maxlength: 300 }, owner: { type: String, enum: ['yarin', 'oren', 'both'], default: 'both' } }, { _id: false })], default: [] },
    adiGuidance: { type: String, default: '', maxlength: 1000 },
    status: { type: String, enum: [...ADI_LEVELS, ''], default: '' },
    statusReason: { type: String, default: '', maxlength: 400 },
    /** Adi's open alerts (by id) and stuck tasks (by id) that this update answers. */
    closeTickets: { type: [String], default: [] },
    closeBlocks: { type: [String], default: [] },
    whatsapp: { type: String, default: '', maxlength: 2000 },
    /** Notes for the mentor: what the text did not make clear. */
    check: { type: [{ type: String, maxlength: 300 }], default: [] },
  },
  { _id: false },
)

const coachUpdateSchema = new Schema(
  {
    customerId: { type: Schema.Types.ObjectId, ref: 'Customer', required: true },
    /** The admin who wrote it, and who of the two mentors that is. */
    by: { type: String, default: '', maxlength: 120 },
    owner: { type: String, enum: ['yarin', 'oren', 'both'], default: 'both' },
    source: { type: String, enum: ['text', 'voice'], default: 'text' },
    input: { type: String, default: '', maxlength: 8000 },
    status: { type: String, enum: UPDATE_STATUSES, default: 'writing' },
    error: { type: String, default: '' },
    draft: { type: draftSchema, default: null },
    /** What was approved (the mentor's edit of the draft), and what was done with it. */
    approved: { type: draftSchema, default: null },
    approvedAt: { type: Date, default: null },
    approvedBy: { type: String, default: '' },
    sent: { type: Boolean, default: false },
    done: { type: [{ type: String, maxlength: 200 }], default: [] },
  },
  { timestamps: true },
)
coachUpdateSchema.index({ customerId: 1, createdAt: -1 })

export type CoachUpdateDoc = HydratedDocument<InferSchemaType<typeof coachUpdateSchema>>
export const CoachUpdate = model('CoachUpdate', coachUpdateSchema)
