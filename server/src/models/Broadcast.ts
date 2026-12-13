import { model, Schema, type HydratedDocument, type InferSchemaType } from 'mongoose'
import { storedFileSchema } from './StoredFile.ts'

// One message from Yarin or Oran to all the course participants, sent by Adi on WhatsApp (one at a time, a few
// seconds apart). Each participant has their own status, so a restart of the server never sends to someone twice:
// "sending" is set before the call to WhatsApp, and a participant left in "sending" after a crash is not sent again.

export const BROADCAST_STATUSES = ['sending', 'paused', 'done', 'stopped', 'failed'] as const
export type BroadcastStatus = (typeof BROADCAST_STATUSES)[number]
export const RECIPIENT_STATUSES = ['queued', 'sending', 'sent', 'skipped', 'failed'] as const
export type RecipientStatus = (typeof RECIPIENT_STATUSES)[number]
export const BROADCAST_MAX = 2000

const recipientSchema = new Schema(
  {
    customerId: { type: Schema.Types.ObjectId, ref: 'Customer', required: true },
    /** The name when the message was written (never a phone number). */
    name: { type: String, default: '', maxlength: 120 },
    status: { type: String, enum: RECIPIENT_STATUSES, default: 'queued' },
    reason: { type: String, default: '', maxlength: 300 },
    at: { type: Date, default: null },
  },
  { _id: false },
)

const broadcastSchema = new Schema(
  {
    /** Made by the admin's browser for each message: the same request twice makes one broadcast. */
    requestId: { type: String, required: true, unique: true, maxlength: 80 },
    /** May be empty when a file goes out alone (a voice message, for example). */
    text: { type: String, default: '', maxlength: BROADCAST_MAX },
    /** A video, a voice recording, a picture or a PDF that goes with the text (Yarin, 2026-12). */
    attachment: { type: storedFileSchema, default: null },
    /** The hash of the text and the file: the test send to the team and the "same message in the last day" check use it. */
    textHash: { type: String, required: true, index: true },
    by: { type: String, default: '', maxlength: 120 },
    byId: { type: String, default: '', maxlength: 60 },
    status: { type: String, enum: BROADCAST_STATUSES, default: 'sending' },
    /** true while it sends or waits: a unique index lets only one broadcast be open at a time. */
    open: { type: Boolean, default: true },
    /** Paused for the quiet hours: it goes on at this time. */
    holdUntil: { type: Date, default: null },
    recipients: { type: [recipientSchema], default: [] },
    /** Why it stopped (the plan's limit, the WhatsApp account, an admin). */
    note: { type: String, default: '', maxlength: 300 },
    finishedAt: { type: Date, default: null },
  },
  { timestamps: true },
)
broadcastSchema.index({ createdAt: -1 })
broadcastSchema.index({ status: 1 })
broadcastSchema.index({ open: 1 }, { unique: true, partialFilterExpression: { open: true } })

export type BroadcastDoc = HydratedDocument<InferSchemaType<typeof broadcastSchema>>
export const Broadcast = model('Broadcast', broadcastSchema)
