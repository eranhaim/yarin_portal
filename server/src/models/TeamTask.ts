import { model, Schema, type HydratedDocument, type InferSchemaType } from 'mongoose'

// An internal team task on a customer (PDF task 36): something that Yarin or Oran must do for a customer, for
// example "לשלוח לאביאל דוגמה של דף נחיתה" or "לבדוק את הקמפיין לפני הפגישה". The customer never sees these.
// Each task has an owner, a due date and a status; an open task that reaches its date shows in the control center.

export const TEAM_TASK_OWNERS = ['yarin', 'oren', 'both'] as const
export type TeamTaskOwner = (typeof TEAM_TASK_OWNERS)[number]
export const TEAM_TASK_STATUSES = ['open', 'doing', 'done'] as const
export type TeamTaskStatus = (typeof TEAM_TASK_STATUSES)[number]

const teamTaskSchema = new Schema(
  {
    customerId: { type: Schema.Types.ObjectId, ref: 'Customer', required: true },
    title: { type: String, required: true, trim: true, maxlength: 200 },
    note: { type: String, trim: true, default: '', maxlength: 1000 },
    owner: { type: String, enum: TEAM_TASK_OWNERS, default: 'both' },
    dueAt: { type: Date, default: null },
    status: { type: String, enum: TEAM_TASK_STATUSES, default: 'open' },
    createdBy: { type: String, default: '', maxlength: 120 },
    createdById: { type: String, default: '', maxlength: 60 },
    doneAt: { type: Date, default: null },
    doneBy: { type: String, default: '', maxlength: 120 },
  },
  { timestamps: true },
)
teamTaskSchema.index({ customerId: 1, createdAt: -1 })
teamTaskSchema.index({ status: 1, dueAt: 1 })

export type TeamTaskDoc = HydratedDocument<InferSchemaType<typeof teamTaskSchema>>
export const TeamTask = model('TeamTask', teamTaskSchema)

export const publicTeamTask = (t: TeamTaskDoc) => ({
  id: t.id as string,
  customerId: String(t.customerId),
  title: t.title,
  note: t.note ?? '',
  owner: t.owner as TeamTaskOwner,
  dueAt: t.dueAt ?? null,
  status: t.status as TeamTaskStatus,
  createdBy: t.createdBy ?? '',
  createdAt: t.createdAt,
  doneAt: t.doneAt ?? null,
  doneBy: t.doneBy ?? '',
})
