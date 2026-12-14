import { model, Schema, type HydratedDocument, type InferSchemaType } from 'mongoose'
import { COMPLAINT_KINDS, type ComplaintKind } from './Complaint.ts'

// A development task that the team approved from the customers' feedback (Yarin's list of 12/10, item 18): reports of
// the same problem become one ordered task. Only the reports of an approved task reach the daily fix agent, with the
// task's title and what to do. The task closes by itself when all its reports are closed.

export const FEEDBACK_TASK_STATUSES = ['queued', 'done', 'cancelled'] as const
export type FeedbackTaskStatus = (typeof FEEDBACK_TASK_STATUSES)[number]

const feedbackTaskSchema = new Schema(
  {
    /** A running number that the team sees ("#4"). */
    number: { type: Number, required: true, unique: true },
    /** The place in the queue: the agent takes the lowest first. */
    order: { type: Number, required: true },
    kind: { type: String, enum: COMPLAINT_KINDS, required: true },
    groupKey: { type: String, default: '', maxlength: 400 },
    /** Where it happens, in words ("שיעור: ..." or the screen's name). */
    place: { type: String, default: '', maxlength: 300 },
    title: { type: String, required: true, trim: true, maxlength: 200 },
    /** What to do, as the team approved it. No names of customers. */
    description: { type: String, default: '', trim: true, maxlength: 3000 },
    status: { type: String, enum: FEEDBACK_TASK_STATUSES, default: 'queued' },
    approvedBy: { type: String, default: '', maxlength: 120 },
    closedAt: { type: Date, default: null },
  },
  { timestamps: true },
)
feedbackTaskSchema.index({ status: 1, order: 1 })

export type FeedbackTaskDoc = HydratedDocument<InferSchemaType<typeof feedbackTaskSchema>>
export const FeedbackTask = model('FeedbackTask', feedbackTaskSchema)

export const taskView = (t: FeedbackTaskDoc, reports: { total: number; open: number }) => ({
  id: t.id as string,
  number: t.number,
  order: t.order,
  kind: t.kind as ComplaintKind,
  groupKey: t.groupKey ?? '',
  place: t.place ?? '',
  title: t.title,
  description: t.description ?? '',
  status: t.status as FeedbackTaskStatus,
  approvedBy: t.approvedBy ?? '',
  createdAt: t.createdAt,
  closedAt: t.closedAt ?? null,
  reports,
})
export type FeedbackTaskView = ReturnType<typeof taskView>

/** What the agent gets with each report of the task. */
export const agentTask = (t: FeedbackTaskDoc) => ({ number: t.number, order: t.order, title: t.title, description: t.description ?? '' })

// The AI's summary of one group of reports: what repeats, and a proposed fix. The team reads it before the approval.
const feedbackInsightSchema = new Schema(
  {
    groupKey: { type: String, required: true, unique: true, maxlength: 400 },
    title: { type: String, default: '', maxlength: 200 },
    problem: { type: String, default: '', maxlength: 1500 },
    proposal: { type: String, default: '', maxlength: 2000 },
    /** How many reports it read. */
    reports: { type: Number, default: 0 },
    by: { type: String, default: '', maxlength: 120 },
    at: { type: Date, required: true },
  },
  { timestamps: false },
)

export type FeedbackInsightDoc = HydratedDocument<InferSchemaType<typeof feedbackInsightSchema>>
export const FeedbackInsight = model('FeedbackInsight', feedbackInsightSchema)

export const insightView = (i: FeedbackInsightDoc) => ({ title: i.title ?? '', problem: i.problem ?? '', proposal: i.proposal ?? '', reports: i.reports ?? 0, by: i.by ?? '', at: i.at })
export type FeedbackInsightView = ReturnType<typeof insightView>
