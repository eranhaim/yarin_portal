import { model, Schema, type HydratedDocument, type InferSchemaType } from 'mongoose'

// "דיווח על תקלה": a report from a customer or a team member about something in the portal that does not work.
// The side button ("תקלה", next to "עזרה") sends it with the screen path and the window size. The team sees all
// reports on /admin/complaints. Once a day a cloud agent reads the open reports (with its own token, without names),
// fixes what it can, and marks each one: fixed (with the commit), needs_human (a question for the team) or wont_fix.

export const COMPLAINT_SIDES = ['customer', 'admin'] as const
export type ComplaintSide = (typeof COMPLAINT_SIDES)[number]

export const COMPLAINT_STATUSES = ['open', 'in_progress', 'fixed', 'needs_human', 'wont_fix'] as const
export type ComplaintStatus = (typeof COMPLAINT_STATUSES)[number]

const complaintSchema = new Schema(
  {
    side: { type: String, enum: COMPLAINT_SIDES, required: true },
    customerId: { type: Schema.Types.ObjectId, ref: 'Customer', default: null },
    // The name at the time of the report, for the team only. The agent never gets it.
    name: { type: String, default: '', maxlength: 120 },
    text: { type: String, required: true, trim: true, maxlength: 2000 },
    path: { type: String, default: '', maxlength: 300 },
    screen: { type: String, default: '', maxlength: 40 },
    device: { type: String, default: '', maxlength: 200 },
    version: { type: String, default: '', maxlength: 80 },
    status: { type: String, enum: COMPLAINT_STATUSES, default: 'open' },
    // What the agent or the team did, in short Hebrew for the team.
    note: { type: String, default: '', maxlength: 3000 },
    commit: { type: String, default: '', maxlength: 64 },
    handledBy: { type: String, default: '', maxlength: 120 },
    handledAt: { type: Date, default: null },
  },
  { timestamps: true },
)
complaintSchema.index({ status: 1, createdAt: 1 })
complaintSchema.index({ customerId: 1, createdAt: -1 })

export type ComplaintDoc = HydratedDocument<InferSchemaType<typeof complaintSchema>>
export const Complaint = model('Complaint', complaintSchema)

// What the person who reported sees.
export const ownComplaint = (c: ComplaintDoc) => ({
  id: c.id as string,
  text: c.text,
  path: c.path ?? '',
  status: c.status as ComplaintStatus,
  // Only a closed report shows its note: on "needs_human" the note is for the team (the fix agent's findings).
  note: c.status === 'fixed' || c.status === 'wont_fix' ? (c.note ?? '') : '',
  createdAt: c.createdAt,
  handledAt: c.handledAt ?? null,
})

// What the team sees.
export const teamComplaint = (c: ComplaintDoc) => ({
  ...ownComplaint(c),
  note: c.note ?? '',
  side: c.side as ComplaintSide,
  customerId: c.customerId ? String(c.customerId) : null,
  name: c.name || (c.side === 'admin' ? 'צוות' : 'לקוח'),
  screen: c.screen ?? '',
  device: c.device ?? '',
  version: c.version ?? '',
  commit: c.commit ?? '',
  handledBy: c.handledBy ?? '',
  updatedAt: c.updatedAt,
})

// What the cloud agent sees: no name and no customer id.
export const agentComplaint = (c: ComplaintDoc) => ({
  id: c.id as string,
  side: c.side as ComplaintSide,
  text: c.text,
  path: c.path ?? '',
  screen: c.screen ?? '',
  device: c.device ?? '',
  version: c.version ?? '',
  status: c.status as ComplaintStatus,
  note: c.note ?? '',
  createdAt: c.createdAt,
})
