import { model, Schema, type HydratedDocument, type InferSchemaType, type Types } from 'mongoose'

// A log of actions that the other records do not keep (PDF task 68): team alerts (sent, or only written here in
// rehearsal), the "view as the customer" sessions of the admins (task 31), and the automatic messages that Adi held
// back so that a participant does not get two messages too close or the same message twice (task 55), and the
// calendar links that were made or cancelled (task 49: a link shows meetings without a login), the prize decisions
// (task 65), the imports of old customer history (task 70), and the permissions (task 67): automatic messages kept
// as a rehearsal or waiting for approval, the team's decisions on them, and changes of the permission settings,
// and the approved knowledge (tasks 56–59): rules saved from feedback, items brought back to an earlier version,
// and Adi's knowledge releases; Adi's brief to the team before a customer meeting and the links to Google Calendar
// (Yarin, 7 Dec). Adi's messages and the WhatsApp queue keep their own records; the log reads them too.

export const ACTION_KINDS = ['teamAlert', 'viewAsCustomer', 'adiHeld', 'calendarFeed', 'rewardDecision', 'historyImport', 'autoDraft', 'privacy', 'knowledge', 'meetingBrief', 'googleCalendar', 'broadcast', 'serviceAlert'] as const
export type ActionKind = (typeof ACTION_KINDS)[number]
export const ACTION_RESULTS = ['done', 'queued', 'rehearsal', 'skipped', 'failed'] as const
export type ActionResult = (typeof ACTION_RESULTS)[number]

const actionLogSchema = new Schema(
  {
    at: { type: Date, default: () => new Date() },
    kind: { type: String, enum: ACTION_KINDS, required: true },
    /** Who did it: an admin's name, or "המערכת". */
    actor: { type: String, default: '', maxlength: 120 },
    actorId: { type: String, default: '', maxlength: 60 },
    customerId: { type: Schema.Types.ObjectId, ref: 'Customer', default: null },
    /** Who it was for, as the admins see it (a name; never a phone number). */
    to: { type: String, default: '', maxlength: 120 },
    text: { type: String, default: '', maxlength: 2000 },
    result: { type: String, enum: ACTION_RESULTS, required: true },
    detail: { type: String, default: '', maxlength: 300 },
  },
  { timestamps: false },
)
actionLogSchema.index({ customerId: 1, at: -1 })
// A year of history is enough (the same index sorts the log by time).
actionLogSchema.index({ at: 1 }, { expireAfterSeconds: 365 * 86_400 })

export type ActionLogDoc = HydratedDocument<InferSchemaType<typeof actionLogSchema>>
export const ActionLog = model('ActionLog', actionLogSchema)

export async function logAction(entry: {
  kind: ActionKind
  actor: string
  actorId?: string
  customerId?: Types.ObjectId | string | null
  to?: string
  text?: string
  result: ActionResult
  detail?: string
}): Promise<void> {
  await ActionLog.create({ ...entry, text: (entry.text ?? '').slice(0, 2000), detail: (entry.detail ?? '').slice(0, 300) }).catch(() => undefined)
}
