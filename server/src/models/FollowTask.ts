import { model, Schema, type HydratedDocument, type InferSchemaType, type Types } from 'mongoose'
import { deleteObjects, signedUrl } from '../storage.ts'
import { isLevel, levelOf } from '../tasks/priority.ts'
import { Customer } from './Customer.ts'

// A follow-up task ("משימת המשך"): after Yarin or Oren check a customer's work (or in a meeting), they give the
// customer a personal next step: a title, a description and sometimes files. The customer hands in the finished
// files; Yarin approves the hand-in or returns it with a note. Open tasks show on the customer's home screen.
//
// Files live in the bucket under follow/<customerId>/<taskId>/…; these documents hold the details.

/**
 * An action task that closes by itself when the work is recorded in the system (Yarin, 15 Dec): new leads in the CRM,
 * follow-ups or messages logged in the CRM, sales calls or meetings logged, money that came in, or the finance table
 * updated. See tasks/autoClose.ts.
 */
export const CLOSE_ON = ['lead', 'followup', 'call', 'payment', 'finance'] as const
export type CloseOn = (typeof CLOSE_ON)[number]

/** The title is short on purpose; the details carry the content. The cap on the details is only technical. */
export const MAX_TASK_TITLE = 300
export const MAX_TASK_TEXT = 60_000

const fileSchema = new Schema(
  {
    key: { type: String, required: true },
    fileName: { type: String, required: true, maxlength: 255 },
    contentType: { type: String, required: true, maxlength: 200 },
    size: { type: Number, required: true },
    // "pending" until the browser finishes the upload to the bucket.
    status: { type: String, enum: ['pending', 'ready'], default: 'pending' },
    at: { type: Date, default: Date.now },
  },
  { _id: true },
)

const handInSchema = new Schema(
  {
    number: { type: Number, required: true },
    note: { type: String, trim: true, default: '', maxlength: MAX_TASK_TEXT },
    files: { type: [fileSchema], default: [] },
    at: { type: Date, default: Date.now },
    // Yarin's answer to this hand-in ("replaced": the customer handed in a newer version before he answered).
    verdict: { type: String, enum: ['approved', 'returned', 'replaced', null], default: null },
    feedback: { type: String, trim: true, default: '', maxlength: MAX_TASK_TEXT },
    feedbackBy: { type: String, default: '' },
    feedbackAt: { type: Date, default: null },
  },
  { _id: true },
)

export const FOLLOW_STATUSES = ['open', 'submitted', 'returned', 'done'] as const
export type FollowStatus = (typeof FOLLOW_STATUSES)[number]

const followTaskSchema = new Schema(
  {
    customerId: { type: Schema.Types.ObjectId, ref: 'Customer', required: true },
    /** The short line the customer sees in the list. */
    title: { type: String, required: true, trim: true, maxlength: MAX_TASK_TITLE },
    /** The full guidance, opened on a click: line breaks, numbered points and links (Yarin, 15 Dec: no short limit). */
    description: { type: String, trim: true, default: '', maxlength: MAX_TASK_TEXT },
    /** The old "urgent" mark. */
    priority: { type: String, enum: ['high', 'normal'], default: 'normal' },
    /** The level of importance P1–P4 that Yarin and Oran set by hand. null: the rules decide (tasks/priority.ts). */
    level: { type: Number, enum: [1, 2, 3, 4, null], default: null },
    /** The time the task takes, in minutes. null: the usual time of such a task. */
    minutes: { type: Number, min: 1, max: 600, default: null },
    /** The result that is expected, in one or two lines ('' = taken from the details). */
    result: { type: String, trim: true, default: '', maxlength: 1000 },
    /** The page of the portal where the task is done ('' = the task's own page, with its hand-in). */
    link: { type: String, trim: true, default: '', maxlength: 300 },
    dueAt: { type: Date, default: null },
    // Where the task came from: the check of a work (with the lesson's title), a meeting, by hand, or a practice
    // task that an AI coach suggested (PDF task 20: the customer marks it done; it never goes to Yarin's review).
    source: { type: String, enum: ['review', 'meeting', 'manual', 'coach'], default: 'manual' },
    // A practice task from a coach: the coach session.
    coachSessionId: { type: Schema.Types.ObjectId, default: null },
    workId: { type: Schema.Types.ObjectId, default: null },
    planTaskId: { type: Schema.Types.ObjectId, default: null },
    sourceTitle: { type: String, default: '', maxlength: 200 },
    // A task from a meeting summary: the summary (its task points back with followTaskId).
    meetingId: { type: Schema.Types.ObjectId, default: null },
    // Files from Yarin (examples, templates, his corrections).
    files: { type: [fileSchema], default: [] },
    // The customer's files that are uploaded and not handed in yet.
    draft: { type: [fileSchema], default: [] },
    handIns: { type: [handInSchema], default: [] },
    status: { type: String, enum: FOLLOW_STATUSES, default: 'open' },
    submittedAt: { type: Date, default: null },
    doneAt: { type: Date, default: null },
    by: { type: String, default: '' },
    byId: { type: String, default: '' },
    // null = the customer has not opened it since it was given (or since Yarin answered).
    customerSeenAt: { type: Date, default: null },
    // A required task (PDF task 46): the level of the plan where the customer was when it was given stays the
    // current level until Yarin or Oran approve the task. The customer keeps the copy in Customer.holds.
    required: { type: Boolean, default: false },
    holdChapterId: { type: Schema.Types.ObjectId, default: null },
    /**
     * The hand-in waits for Yarin and Oran's approval (Yarin, 15 Dec: "needs our approval" on every task).
     * null: the usual way (a task from the team needs approval, a practice task of a coach does not).
     */
    needsApproval: { type: Boolean, default: null },
    /** An action task: what in the system closes it, and how many of it (null: it closes by a hand-in). */
    closeOn: { type: String, enum: [...CLOSE_ON, null], default: null },
    closeCount: { type: Number, min: 1, max: 500, default: 1 },
    /** Who closed the task: the team's approval, the customer (no approval needed), or the system (the work was recorded). */
    closedBy: { type: String, enum: ['', 'team', 'customer', 'system'], default: '' },
  },
  { timestamps: true },
)

/** Copies the open required tasks of a customer to Customer.holds (the level rules read them from there). */
export async function syncHolds(customerId: Types.ObjectId | string): Promise<void> {
  const open = await FollowTask.find({ customerId, required: true, status: { $ne: 'done' }, holdChapterId: { $ne: null } })
    .sort({ createdAt: 1 })
    .select('title holdChapterId')
  await Customer.updateOne({ _id: customerId }, { $set: { holds: open.map((t) => ({ followTaskId: t._id, chapterId: t.holdChapterId, title: t.title })) } })
}

// Every save of a required task (or of a task that stopped being required) updates the copy.
followTaskSchema.pre('save', function () {
  this.$locals.syncHolds = this.required || this.isModified('required')
})
followTaskSchema.post('save', async function () {
  if (this.$locals.syncHolds) await syncHolds(this.customerId)
})

followTaskSchema.index({ customerId: 1, status: 1, createdAt: -1 })
followTaskSchema.index({ status: 1, submittedAt: -1 })
followTaskSchema.index({ workId: 1 })
followTaskSchema.index({ meetingId: 1 }, { partialFilterExpression: { meetingId: { $type: 'objectId' } } })
followTaskSchema.index({ coachSessionId: 1 }, { partialFilterExpression: { coachSessionId: { $type: 'objectId' } } })

export type FollowTaskDoc = HydratedDocument<InferSchemaType<typeof followTaskSchema>>
type FileDoc = FollowTaskDoc['files'][number]

export const FollowTask = model('FollowTask', followTaskSchema)

/** At most this many files in each list (Yarin's files, the customer's files of one hand-in). */
export const MAX_FOLLOW_FILES = 20
export const MAX_HAND_INS = 50
/** At most this many follow-up tasks per customer. */
export const MAX_FOLLOW_TASKS = 200

export const followKey = (customerId: Types.ObjectId | string, taskId: Types.ObjectId | string, safeName: string, id: string) =>
  `follow/${customerId.toString()}/${taskId.toString()}/${id}-${safeName}`

async function fileView(f: FileDoc) {
  const [url, downloadUrl] = await Promise.all([signedUrl(f.key).catch(() => null), signedUrl(f.key, { downloadName: f.fileName }).catch(() => null)])
  return { id: f._id.toString(), fileName: f.fileName, contentType: f.contentType, size: f.size, at: f.at, url, downloadUrl }
}

const readyFiles = (files: FileDoc[]) => Promise.all(files.filter((f) => f.status === 'ready').map(fileView))

/** Open first: sent back, then waiting, then handed in, then done. Yarin and Oran's tasks before the practice tasks of
 * the coaches, then high priority and the nearest due date first. */
const STATUS_ORDER: Record<string, number> = { returned: 0, open: 1, submitted: 2, done: 3 }
export function sortFollowTasks<T extends { status: string; priority: string; dueAt?: Date | null; createdAt: Date; source?: string | null }>(tasks: T[]): T[] {
  const due = (t: T) => (t.dueAt ? new Date(t.dueAt).getTime() : Number.MAX_SAFE_INTEGER)
  return [...tasks].sort(
    (a, b) =>
      (STATUS_ORDER[a.status] ?? 9) - (STATUS_ORDER[b.status] ?? 9) ||
      Number(a.source === 'coach') - Number(b.source === 'coach') ||
      Number(b.priority === 'high') - Number(a.priority === 'high') ||
      due(a) - due(b) ||
      new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
  )
}

/**
 * The hand-in of the task waits for Yarin and Oran. When the team did not say: a task from the team needs approval,
 * except an action task that closes by itself (closeOn); a practice task of a coach never does.
 */
export const needsApprovalOf = (t: { needsApproval?: boolean | null; source?: string | null; closeOn?: string | null }) =>
  typeof t.needsApproval === 'boolean' ? t.needsApproval : t.source !== 'coach' && !t.closeOn

/** The level of importance of a task: set by hand, or by the rules. */
export const followLevel = (t: Pick<FollowTaskDoc, 'source' | 'title' | 'description' | 'level' | 'priority' | 'required'>) =>
  levelOf({ kind: t.source === 'coach' ? 'practice' : 'team', title: t.title, text: t.description, manual: isLevel(t.level) ? t.level : null, urgent: t.priority === 'high', required: Boolean(t.required) })

export async function toFollowTaskView(t: FollowTaskDoc) {
  const [files, draft, handIns] = await Promise.all([
    readyFiles(t.files),
    readyFiles(t.draft),
    Promise.all(
      t.handIns.map(async (h) => ({
        id: h._id.toString(),
        number: h.number,
        note: h.note,
        at: h.at,
        files: await readyFiles(h.files),
        verdict: (h.verdict ?? null) as 'approved' | 'returned' | 'replaced' | null,
        feedback: h.feedback,
        feedbackBy: h.feedbackBy,
        feedbackAt: h.feedbackAt,
      })),
    ),
  ])
  const importance = followLevel(t)
  return {
    id: t.id as string,
    customerId: t.customerId.toString(),
    title: t.title,
    description: t.description,
    priority: t.priority as 'high' | 'normal',
    // The level of importance: the one in force, the one the rules give, and whether it was set by hand.
    level: importance.level,
    levelAuto: importance.auto,
    levelManual: importance.manual,
    minutes: t.minutes ?? null,
    result: t.result ?? '',
    link: t.link ?? '',
    dueAt: t.dueAt,
    source: t.source as 'review' | 'meeting' | 'manual' | 'coach',
    coachSessionId: t.coachSessionId?.toString() ?? null,
    workId: t.workId?.toString() ?? null,
    planTaskId: t.planTaskId?.toString() ?? null,
    meetingId: t.meetingId?.toString() ?? null,
    sourceTitle: t.sourceTitle,
    required: Boolean(t.required),
    needsApproval: needsApprovalOf(t),
    needsApprovalSet: typeof t.needsApproval === 'boolean',
    closeOn: (t.closeOn ?? null) as CloseOn | null,
    closeCount: t.closeCount ?? 1,
    closedBy: (t.closedBy || '') as '' | 'team' | 'customer' | 'system',
    files,
    draft,
    handIns,
    status: t.status as FollowStatus,
    submittedAt: t.submittedAt,
    doneAt: t.doneAt,
    by: t.by,
    seen: Boolean(t.customerSeenAt),
    createdAt: t.createdAt,
    updatedAt: t.updatedAt,
  }
}

export type FollowTaskView = Awaited<ReturnType<typeof toFollowTaskView>>

/** All the object keys of a task: Yarin's files, the draft and every hand-in. */
export function followKeys(t: FollowTaskDoc): string[] {
  return [...t.files, ...t.draft, ...t.handIns.flatMap((h) => h.files)].map((f) => f.key)
}

/** Deletes the tasks and their files in the bucket. */
export async function deleteFollowTasks(tasks: FollowTaskDoc[]): Promise<void> {
  if (tasks.length === 0) return
  const keys = tasks.flatMap(followKeys)
  if (keys.length) await deleteObjects(keys).catch((err) => console.warn('Could not delete follow-up task files', err))
  await FollowTask.deleteMany({ _id: { $in: tasks.map((t) => t._id) } })
  const held = new Set(tasks.filter((t) => t.required).map((t) => t.customerId.toString()))
  for (const customerId of held) await syncHolds(customerId)
}

const DAY = 86_400_000

/** Removes uploads that never finished (a closed tab, a lost connection) after a day. Returns the keys to delete. */
export function dropStaleUploads(t: FollowTaskDoc): string[] {
  const limit = Date.now() - DAY
  const keys: string[] = []
  for (const list of [t.files, t.draft]) {
    const stale = list.filter((f) => f.status === 'pending' && new Date(f.at).getTime() < limit)
    for (const f of stale) {
      keys.push(f.key)
      list.pull(f._id)
    }
  }
  return keys
}
