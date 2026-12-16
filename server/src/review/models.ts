import { model, Schema, type HydratedDocument, type InferSchemaType } from 'mongoose'

// The coach review centre (Yarin, 15 Dec: the top priority; the flow is Dor's document of the same day).
//
//   ReviewInstruction  how Yarin or Oran checks the work of one lesson: 8 fields, a draft and an approved version.
//                      Only the approved version reaches the examiner (review/rules.ts).
//   ApprovedExample    a feedback of the examiner that a coach corrected and saved as the right feedback for the lesson.
//   CoachReview        one review of one version of one work: the coach's choices, the areas that the customer gets,
//                      the WhatsApp draft, what was published, and every action with who did it and when.
//
// The lesson content lives in the database only (the repository is public).

/** The 8 fields of a lesson's review instructions, in Yarin's order (his answers of 15 Dec). */
export const INSTRUCTION_KEYS = ['goal', 'understand', 'minimum', 'substantive', 'recommendOnly', 'imperfect', 'earlier', 'examples'] as const
export type InstructionKey = (typeof INSTRUCTION_KEYS)[number]
export type InstructionFields = Record<InstructionKey, string>
export const MAX_INSTRUCTION_FIELD = 4000

const fieldsShape = Object.fromEntries(INSTRUCTION_KEYS.map((k) => [k, { type: String, default: '', maxlength: MAX_INSTRUCTION_FIELD }]))
const instructionFieldsSchema = new Schema(fieldsShape, { _id: false })

const reviewInstructionSchema = new Schema(
  {
    /** The lesson (a task of a plan). Copies of a plan find the instructions by the title (review/rules.ts). */
    taskId: { type: Schema.Types.ObjectId, required: true, unique: true },
    planId: { type: Schema.Types.ObjectId, required: true },
    title: { type: String, default: '', maxlength: 300 },
    draft: { type: instructionFieldsSchema, default: () => ({}) },
    /** Who wrote the draft last: the draft script (AI) or a person. */
    draftBy: { type: String, default: '', maxlength: 120 },
    draftSource: { type: String, enum: ['ai', 'team'], default: 'team' },
    draftAt: { type: Date, default: null },
    /** The version that the examiner reads. null = nothing approved yet. */
    approved: {
      type: new Schema({ fields: { type: instructionFieldsSchema, default: () => ({}) }, version: Number, by: { type: String, maxlength: 120 }, at: Date }, { _id: false }),
      default: null,
    },
    /** The approved versions before the current one, newest last (to go back). */
    history: {
      type: [new Schema({ fields: { type: instructionFieldsSchema, default: () => ({}) }, version: Number, by: { type: String, maxlength: 120 }, at: Date }, { _id: false })],
      default: [],
    },
  },
  { timestamps: true },
)
reviewInstructionSchema.index({ title: 1 })

export type ReviewInstructionDoc = HydratedDocument<InferSchemaType<typeof reviewInstructionSchema>>
export const ReviewInstruction = model('ReviewInstruction', reviewInstructionSchema)
export const MAX_INSTRUCTION_HISTORY = 10

const approvedExampleSchema = new Schema(
  {
    taskId: { type: Schema.Types.ObjectId, required: true },
    title: { type: String, default: '', maxlength: 300 },
    /** The question of the worksheet it is about ('' = the work as a whole). */
    fieldLabel: { type: String, default: '', maxlength: 300 },
    /** A part of the customer's answer, as context. */
    answer: { type: String, default: '', maxlength: 1500 },
    /** What the examiner wrote. */
    examiner: { type: String, default: '', maxlength: 2000 },
    /** The coach's corrected feedback: the right one. */
    corrected: { type: String, required: true, maxlength: 2000 },
    by: { type: String, default: '', maxlength: 120 },
    workId: { type: Schema.Types.ObjectId, default: null },
    /** A coach can switch an example off without losing it. */
    enabled: { type: Boolean, default: true },
  },
  { timestamps: true },
)
approvedExampleSchema.index({ taskId: 1, createdAt: -1 })
approvedExampleSchema.index({ title: 1, createdAt: -1 })

export type ApprovedExampleDoc = HydratedDocument<InferSchemaType<typeof approvedExampleSchema>>
export const ApprovedExample = model('ApprovedExample', approvedExampleSchema)

// ---------- One review ----------

export const FINDING_ACTIONS = ['approve', 'edit', 'task', 'internal', 'skip'] as const
export type FindingAction = (typeof FINDING_ACTIONS)[number]
export const DECISIONS = ['approve', 'return', 'section'] as const
export type Decision = (typeof DECISIONS)[number]
export const SOURCE_KEYS = ['answers', 'previous', 'examiner', 'checks', 'instructions', 'business', 'files'] as const
export type SourceKey = (typeof SOURCE_KEYS)[number]

const findingSchema = new Schema(
  {
    /** The examiner's point ('' = a finding of the coach's draft). */
    pointId: { type: String, default: '', maxlength: 20 },
    level: { type: String, enum: ['must', 'nice'], default: 'nice' },
    fieldId: { type: String, default: '', maxlength: 80 },
    label: { type: String, default: '', maxlength: 300 },
    /** What the examiner (or the draft) wrote. */
    text: { type: String, default: '', maxlength: 2400 },
    action: { type: String, enum: [...FINDING_ACTIONS, null], default: null },
    /** The coach's version ("edit"), the title of the task ("task") or the internal note ("internal"). */
    edited: { type: String, default: '', maxlength: 2400 },
    /** Saved as an approved example of the lesson. */
    example: { type: Boolean, default: false },
  },
  { _id: false },
)

const answerEditSchema = new Schema(
  {
    fieldId: { type: String, required: true, maxlength: 80 },
    label: { type: String, default: '', maxlength: 300 },
    /** The customer's answer when the coach edited it. */
    before: { type: String, default: '', maxlength: 8000 },
    /** The coach's version. It never replaces the customer's answer: the customer adopts it or not. */
    text: { type: String, required: true, maxlength: 8000 },
    by: { type: String, default: '', maxlength: 120 },
    at: { type: Date, default: () => new Date() },
  },
  { _id: false },
)

const reviewTaskSchema = new Schema(
  {
    key: { type: String, required: true, maxlength: 40 },
    title: { type: String, required: true, maxlength: 300 },
    description: { type: String, default: '', maxlength: 8000 },
    fieldId: { type: String, default: '', maxlength: 80 },
    /** A missing date stays empty until the coach sets it (Dor's document, 4.4). */
    dueAt: { type: Date, default: null },
    /** The follow-up task that the publish created: a retry never creates it again. */
    followTaskId: { type: Schema.Types.ObjectId, default: null },
  },
  { _id: false },
)

const eventSchema = new Schema(
  {
    at: { type: Date, default: () => new Date() },
    by: { type: String, default: '', maxlength: 120 },
    action: { type: String, required: true, maxlength: 40 },
    detail: { type: String, default: '', maxlength: 600 },
  },
  { _id: false },
)

const feedbackSchema = new Schema(
  {
    fieldId: { type: String, default: '', maxlength: 80 },
    label: { type: String, default: '', maxlength: 300 },
    section: { type: String, default: '', maxlength: 300 },
    text: { type: String, default: '', maxlength: 8000 },
    level: { type: String, enum: ['must', 'nice'], default: 'nice' },
    /** coach = written or edited by the coach; examiner = the examiner's point that the coach approved; answer = the coach's version of the answer. */
    from: { type: String, enum: ['coach', 'examiner', 'answer'], default: 'coach' },
  },
  { _id: false },
)

/** "שיפור עבודה באמצעות AI" (Yarin, 17 Dec): what the AI proposes for one field, and what the coach did with it. */
export const IMPROVE_ACTIONS = ['keep', 'add', 'replace', 'ask'] as const
export type ImproveAction = (typeof IMPROVE_ACTIONS)[number]
const improveFieldSchema = new Schema(
  {
    fieldId: { type: String, required: true, maxlength: 80 },
    label: { type: String, default: '', maxlength: 300 },
    action: { type: String, enum: IMPROVE_ACTIONS, required: true },
    /** The customer's answer when the AI read it. */
    before: { type: String, default: '', maxlength: 12000 },
    /** The new answer as the field holds it: a text, or the rows of a list or a table. */
    value: { type: Schema.Types.Mixed, default: null },
    /** The field's value before the coach applied the change (undo puts it back); undefined = it was empty. */
    beforeValue: { type: Schema.Types.Mixed, default: undefined },
    /** The new answer as text, to show and to compare. */
    text: { type: String, default: '', maxlength: 12000 },
    /** To the customer: what changed and why (with "ask": why the fact is needed). */
    note: { type: String, default: '', maxlength: 1500 },
    question: { type: String, default: '', maxlength: 800 },
    sources: { type: [{ type: String, maxlength: 200 }], default: [] },
    /** open = waits for the coach; applied = in the customer's field (or the question goes to the customer); rejected. */
    state: { type: String, enum: ['open', 'applied', 'rejected'], default: 'open' },
    by: { type: String, default: '', maxlength: 120 },
    at: { type: Date, default: null },
  },
  { _id: false },
)

const coachReviewSchema = new Schema(
  {
    workId: { type: Schema.Types.ObjectId, required: true },
    customerId: { type: Schema.Types.ObjectId, required: true },
    planId: { type: Schema.Types.ObjectId, required: true },
    taskId: { type: Schema.Types.ObjectId, required: true },
    /** The version of the work that this review is about. */
    version: { type: Number, required: true },
    status: { type: String, enum: ['draft', 'publishing', 'published'], default: 'draft' },
    coach: { type: String, default: '', maxlength: 120 },
    coachId: { type: String, default: '', maxlength: 60 },
    /** The sources that the coach took out of the draft. */
    sourcesOff: { type: [{ type: String, enum: SOURCE_KEYS }], default: [] },
    /** The version of the lesson's review instructions when the review started (null = none approved). */
    instructionVersion: { type: Number, default: null },
    findings: { type: [findingSchema], default: [] },
    answerEdits: { type: [answerEditSchema], default: [] },
    improve: {
      type: new Schema(
        {
          at: Date,
          by: { type: String, default: '', maxlength: 120 },
          /** For the coach: the business stage and where the work stands. */
          stage: { type: String, default: '', maxlength: 1000 },
          summary: { type: String, default: '', maxlength: 2000 },
          fields: { type: [improveFieldSchema], default: [] },
        },
        { _id: false },
      ),
      default: null,
    },
    /** One instruction for the whole review, spoken or typed (Dor's document, 03). */
    instruction: { type: String, default: '', maxlength: 6000 },
    /** The areas of the publish (Dor's document, part 4). `internal` is for the team only. */
    worked: { type: String, default: '', maxlength: 4000 },
    decided: { type: String, default: '', maxlength: 4000 },
    internal: { type: String, default: '', maxlength: 4000 },
    goal: { type: String, default: '', maxlength: 2000 },
    tasks: { type: [reviewTaskSchema], default: [] },
    decision: { type: String, enum: [...DECISIONS, null], default: null },
    /** With decision "section": the title of the one section that goes back. */
    section: { type: String, default: '', maxlength: 300 },
    /** The AI draft was made (once per review; it never writes over the coach's text). */
    draftedAt: { type: Date, default: null },
    /** WhatsApp is a draft only. "sent" needs a real send confirmation, which this screen never has. */
    whatsapp: {
      type: new Schema({ text: { type: String, default: '', maxlength: 2000 }, status: { type: String, enum: ['draft', 'copied', 'sent'], default: 'draft' }, at: Date }, { _id: false }),
      default: null,
    },
    published: {
      type: new Schema(
        {
          at: Date,
          by: { type: String, maxlength: 120 },
          decision: String,
          section: { type: String, default: '' },
          /** What the customer got, as it was published. */
          note: { type: String, default: '', maxlength: 8000 },
          comments: { type: Number, default: 0 },
          tasks: { type: Number, default: 0 },
        },
        { _id: false },
      ),
      default: null,
    },
    /** What the customer got, frozen at the publish (the customer's review page reads it; never internal notes). */
    feedback: { type: [feedbackSchema], default: [] },
    events: { type: [eventSchema], default: [] },
  },
  { timestamps: true },
)
coachReviewSchema.index({ workId: 1, version: 1 }, { unique: true })
coachReviewSchema.index({ customerId: 1, createdAt: -1 })

export type CoachReviewDoc = HydratedDocument<InferSchemaType<typeof coachReviewSchema>>
export const CoachReview = model('CoachReview', coachReviewSchema)
export const MAX_REVIEW_EVENTS = 120
export const MAX_REVIEW_TASKS = 10

export function logEvent(review: CoachReviewDoc, by: string, action: string, detail = ''): void {
  review.events.push({ at: new Date(), by, action, detail: detail.slice(0, 600) })
  if (review.events.length > MAX_REVIEW_EVENTS) review.events.splice(0, review.events.length - MAX_REVIEW_EVENTS)
}
