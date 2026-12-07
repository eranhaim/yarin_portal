import { model, Schema, type HydratedDocument, type InferSchemaType } from 'mongoose'

// What Yarin and Oran did with an alert of the control center (PDF tasks 34, 36 and 61). The alerts themselves are
// computed from the data (routes/admin/control.ts); this keeps only the handling: who owns it, whether it is snoozed
// or closed, until when, and which admins already saw it (read or unread, per admin).

export const ALERT_OWNERS = ['yarin', 'oren', 'adi'] as const
export type AlertOwner = (typeof ALERT_OWNERS)[number]
export const ALERT_STATES = ['open', 'snoozed', 'closed'] as const
export type AlertState = (typeof ALERT_STATES)[number]

const adminAlertSchema = new Schema(
  {
    /** The alert's key in the control center, for example "check:<work id>" or "risk:<customer id>". */
    key: { type: String, required: true, unique: true, maxlength: 300 },
    customerId: { type: Schema.Types.ObjectId, ref: 'Customer', default: null },
    /** Who handles it now; empty = the default owner of the alert. */
    owner: { type: String, enum: ['', ...ALERT_OWNERS], default: '' },
    state: { type: String, enum: ALERT_STATES, default: 'open' },
    /** A snoozed (or closed) alert comes back after this time; null = it does not come back. */
    until: { type: Date, default: null },
    /** The due date that the team set (null = the alert's own due date). */
    dueAt: { type: Date, default: null },
    /** The admin who changed it last. */
    by: { type: String, default: '', maxlength: 120 },
    /** The admins (by id; "owner" for the main login) who saw it in the bell. */
    seen: { type: [{ admin: { type: String, maxlength: 60 }, at: { type: Date, default: () => new Date() } }], default: [], _id: false },
    /** The last actions, newest last. */
    log: {
      type: [{ at: { type: Date, default: () => new Date() }, by: { type: String, maxlength: 120 }, action: { type: String, maxlength: 40 } }],
      default: [],
      _id: false,
    },
  },
  { timestamps: true },
)
// The alerts change every day: a handling record that nobody touched for half a year is not needed.
adminAlertSchema.index({ updatedAt: 1 }, { expireAfterSeconds: 180 * 86_400 })

export type AdminAlertDoc = HydratedDocument<InferSchemaType<typeof adminAlertSchema>>
export const AdminAlert = model('AdminAlert', adminAlertSchema)
