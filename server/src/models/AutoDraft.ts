import { model, Schema, type HydratedDocument, type InferSchemaType } from 'mongoose'

// An automatic message to a customer that did not go out by itself (PDF task 67). In the trial level it is only kept
// here, so that the team sees what would have gone out; in the approval level it waits for Yarin or Oran, who send it
// (as it is or edited) or drop it. Adi's conversation (AdiMessage) gets the message only when it really goes out, so
// that her counts and her rules against crowded messages see only what the customer got.

export const DRAFT_STATES = ['rehearsal', 'pending', 'sent', 'rejected', 'replaced'] as const
export type DraftState = (typeof DRAFT_STATES)[number]
/** Adi's messages, and the two fixed messages of the system: the reminder after quiet days and the monthly numbers. */
export const DRAFT_CHANNELS = ['adi', 'reminder', 'monthly'] as const
export type DraftChannel = (typeof DRAFT_CHANNELS)[number]

const autoDraftSchema = new Schema(
  {
    customerId: { type: Schema.Types.ObjectId, ref: 'Customer', required: true },
    /** The key that the WhatsApp queue would have used: one draft per message, never two. */
    key: { type: String, required: true, unique: true, maxlength: 200 },
    channel: { type: String, enum: DRAFT_CHANNELS, required: true },
    /** For Adi: the kind of her message (reply, weekStart, prep ...). */
    kind: { type: String, default: '', maxlength: 40 },
    text: { type: String, default: '', maxlength: 8000 },
    /** An answer to the customer's own message (other quiet hours apply). */
    reply: { type: Boolean, default: false },
    /** The level that held it back. */
    level: { type: String, enum: ['trial', 'approval'], required: true },
    state: { type: String, enum: DRAFT_STATES, required: true },
    at: { type: Date, default: () => new Date() },
    decidedBy: { type: String, default: '', maxlength: 120 },
    decidedAt: { type: Date, default: null },
    /** The team changed the words before it went out. */
    edited: { type: Boolean, default: false },
  },
  { timestamps: false },
)
autoDraftSchema.index({ state: 1, at: -1 })
autoDraftSchema.index({ customerId: 1, at: -1 })
// Three months are enough; the action log keeps a line for each draft and each decision for a year.
autoDraftSchema.index({ at: 1 }, { expireAfterSeconds: 90 * 86_400 })

export type AutoDraftDoc = HydratedDocument<InferSchemaType<typeof autoDraftSchema>>
export const AutoDraft = model('AutoDraft', autoDraftSchema)
