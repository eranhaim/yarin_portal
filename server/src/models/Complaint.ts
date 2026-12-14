import { model, Schema, type HydratedDocument, type InferSchemaType } from 'mongoose'

// "דיווח על תקלה": a report from a customer or a team member about something in the portal that does not work.
// The side button ("תקלה", next to "עזרה") sends it with the screen path and the window size. The team sees all
// reports on /admin/complaints. Once a day a cloud agent reads the open reports (with its own token, without names),
// fixes what it can, and marks each one: fixed (with the commit), needs_human (a question for the team) or wont_fix.
//
// Since Dec 2026 (Yarin's list of 12/10, item 18) the button is the customers' feedback button: a report has a kind
// (a problem, a question that is not clear, a confusing task, an idea), carries the lesson and the field the person
// was on, and can hold a screenshot. A customer's report reaches the agent only after the team approved it as part of
// a development task (models/FeedbackTask.ts). A report of the team itself is approved from the start.

export const COMPLAINT_SIDES = ['customer', 'admin'] as const
export type ComplaintSide = (typeof COMPLAINT_SIDES)[number]

export const COMPLAINT_STATUSES = ['open', 'in_progress', 'fixed', 'needs_human', 'wont_fix'] as const
export type ComplaintStatus = (typeof COMPLAINT_STATUSES)[number]

export const COMPLAINT_KINDS = ['bug', 'question', 'task', 'idea'] as const
export type ComplaintKind = (typeof COMPLAINT_KINDS)[number]

/** pending: the team has not decided yet, so the agent does not see it. A report from before this field counts as approved. */
export const COMPLAINT_APPROVALS = ['pending', 'approved'] as const
export type ComplaintApproval = (typeof COMPLAINT_APPROVALS)[number]

export const SHOT_MAX_BYTES = 4 * 1024 * 1024

const shotSchema = new Schema(
  {
    /** The object in the private bucket, under "feedback/". Only the team and the reporter can read it. */
    key: { type: String, required: true },
    mime: { type: String, required: true },
    size: { type: Number, default: 0 },
  },
  { _id: false },
)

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
    /** No default on purpose: a report from before the kinds reads as a problem ("bug"). */
    kind: { type: String, enum: COMPLAINT_KINDS },
    /** The heading of the screen and its open tab, as the person saw them. */
    pageTitle: { type: String, default: '', maxlength: 160 },
    section: { type: String, default: '', maxlength: 80 },
    /** The question or the field that the person touched last on the screen. */
    field: { type: String, default: '', maxlength: 200 },
    /** The lesson of the screen (the server finds it from the path, in the plan), and the follow-up task. */
    lessonTaskId: { type: Schema.Types.ObjectId, default: null },
    lessonTitle: { type: String, default: '', maxlength: 300 },
    lessonChapter: { type: String, default: '', maxlength: 200 },
    followTitle: { type: String, default: '', maxlength: 200 },
    /** Reports with the same key are one repeated problem (feedback/groups.ts). */
    groupKey: { type: String, default: '', maxlength: 400 },
    shot: { type: shotSchema, default: null },
    /** No default on purpose: a report from before the approvals has none, and counts as approved. */
    approval: { type: String, enum: COMPLAINT_APPROVALS },
    devTaskId: { type: Schema.Types.ObjectId, ref: 'FeedbackTask', default: null },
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
complaintSchema.index({ devTaskId: 1 })

export const kindOf = (c: { kind?: string | null }): ComplaintKind => (COMPLAINT_KINDS as readonly string[]).includes(c.kind ?? '') ? (c.kind as ComplaintKind) : 'bug'
export const approvalOf = (c: { approval?: string | null }): ComplaintApproval => (c.approval === 'pending' ? 'pending' : 'approved')
/** What the agent may read: approved reports, and the reports from before the approvals. */
export const APPROVED = { approval: { $ne: 'pending' } } as const

export type ComplaintDoc = HydratedDocument<InferSchemaType<typeof complaintSchema>>
export const Complaint = model('Complaint', complaintSchema)

// What the person who reported sees.
export const ownComplaint = (c: ComplaintDoc) => ({
  id: c.id as string,
  kind: kindOf(c),
  text: c.text,
  path: c.path ?? '',
  lesson: c.lessonTitle ?? '',
  hasShot: Boolean(c.shot?.key),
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
  pageTitle: c.pageTitle ?? '',
  section: c.section ?? '',
  field: c.field ?? '',
  chapter: c.lessonChapter ?? '',
  followTitle: c.followTitle ?? '',
  groupKey: c.groupKey ?? '',
  approval: approvalOf(c),
  devTaskId: c.devTaskId ? String(c.devTaskId) : null,
})

// What the cloud agent sees: no name, no customer id and no screenshot (a screenshot can show a customer's data).
export const agentComplaint = (c: ComplaintDoc) => ({
  id: c.id as string,
  side: c.side as ComplaintSide,
  kind: kindOf(c),
  lesson: c.lessonTitle ?? '',
  pageTitle: c.pageTitle ?? '',
  section: c.section ?? '',
  field: c.field ?? '',
  hasScreenshot: Boolean(c.shot?.key),
  text: c.text,
  path: c.path ?? '',
  screen: c.screen ?? '',
  device: c.device ?? '',
  version: c.version ?? '',
  status: c.status as ComplaintStatus,
  note: c.note ?? '',
  createdAt: c.createdAt,
})
