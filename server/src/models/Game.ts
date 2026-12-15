import { model, Schema, type HydratedDocument, type InferSchemaType, type Types } from 'mongoose'
import { CHECK_STATUSES } from '../game/compare.ts'

// Collections of the game layer: learning points, worksheets and reviews, quizzes, watch progress,
// the diagnosis, business reports, AI coaches, referrals, prizes, AI usage and site settings.
//
// Two metrics, kept apart:
//   learning  = XpEvent, WorksheetResponse, QuizAttempt, WatchProgress
//   business  = BusinessReport (leads, calls, deals, revenue, expenses)

// ---------- Learning points ----------
// One document per earned item. refKey makes awards idempotent: the same action never pays twice.

const xpEventSchema = new Schema(
  {
    customerId: { type: Schema.Types.ObjectId, ref: 'Customer', required: true },
    refKey: { type: String, required: true, maxlength: 200 },
    skill: { type: String, required: true },
    points: { type: Number, required: true },
    label: { type: String, default: '', maxlength: 200 },
    day: { type: String, required: true },
  },
  { timestamps: true },
)
xpEventSchema.index({ customerId: 1, refKey: 1 }, { unique: true })
xpEventSchema.index({ customerId: 1, createdAt: -1 })

export type XpEventDoc = HydratedDocument<InferSchemaType<typeof xpEventSchema>>
export const XpEvent = model('XpEvent', xpEventSchema)

// ---------- Lesson videos: how far the customer watched ----------

const watchProgressSchema = new Schema(
  {
    customerId: { type: Schema.Types.ObjectId, ref: 'Customer', required: true },
    assetId: { type: Schema.Types.ObjectId, ref: 'Asset', required: true },
    taskId: { type: Schema.Types.ObjectId, default: null },
    /** Where to resume. */
    position: { type: Number, default: 0 },
    duration: { type: Number, default: 0 },
    /** Ten-second slices the customer really played (indexes), so skipping to the end does not count. */
    slices: { type: [Number], default: [] },
    doneAt: { type: Date, default: null },
  },
  { timestamps: true },
)
watchProgressSchema.index({ customerId: 1, assetId: 1 }, { unique: true })
watchProgressSchema.index({ customerId: 1, taskId: 1 })

export const WatchProgress = model('WatchProgress', watchProgressSchema)

// ---------- Worksheets, attempts and reviews ----------

const chatTurnSchema = new Schema(
  {
    role: { type: String, enum: ['user', 'assistant'], required: true },
    text: { type: String, required: true, maxlength: 8000 },
    at: { type: Date, default: () => new Date() },
  },
  { _id: false },
)

/**
 * One point of the examiner's feedback (since 2026-12-15): what is missing, what to do now and how, with a ready
 * proposed answer or one focused question. `status` says what the customer did with it (see game/verdict.ts).
 */
const reviewPointSchema = new Schema(
  {
    id: { type: String, required: true, maxlength: 20 },
    level: { type: String, enum: ['must', 'nice'], default: 'nice' },
    fieldId: { type: String, default: '', maxlength: 80 },
    label: { type: String, default: '', maxlength: 300 },
    missing: { type: String, default: '', maxlength: 1200 },
    now: { type: String, default: '', maxlength: 1200 },
    how: { type: String, default: '', maxlength: 1600 },
    why: { type: String, default: '', maxlength: 2000 },
    proposal: { type: String, default: '', maxlength: 8000 },
    reason: { type: String, default: '', maxlength: 800 },
    question: { type: String, default: '', maxlength: 800 },
    status: { type: String, enum: ['open', 'accepted', 'edited', 'answered', 'dismissed', 'fixed'], default: 'open' },
    answer: { type: String, default: '', maxlength: 4000 },
    resolvedAt: { type: Date, default: null },
    /**
     * The second way (Yarin, 15 Dec), after two rounds that did not pass: how the system unblocks this point before
     * any hand-over. '' = none yet. proposal / question / minor / coach (see game/verdict.ts).
     */
    way: { type: String, enum: ['', 'proposal', 'question', 'minor', 'coach'], default: '' },
  },
  { _id: false },
)

const reviewSchema = new Schema(
  {
    attempt: { type: Number, default: 1 },
    /** Practical work: approved / recommend / fix, and no number for the customer. null = a review from before 2026-12-15. */
    result: { type: String, enum: ['approved', 'recommend', 'fix', null], default: null },
    headline: { type: String, default: '', maxlength: 300 },
    /** The one next action. */
    next: { type: String, default: '', maxlength: 800 },
    /** At most three points. */
    points: { type: [reviewPointSchema], default: [] },
    /** What the check found about the points of the check before it. */
    followUp: { type: [new Schema({ item: { type: String, maxlength: 600 }, status: { type: String, enum: ['fixed', 'partly', 'open'] }, note: { type: String, maxlength: 400 } }, { _id: false })], default: [] },
    /** After two rounds that did not pass: what stops the customer, and a different kind of help. */
    block: { type: new Schema({ what: { type: String, default: '', maxlength: 800 }, help: { type: String, default: '', maxlength: 2000 } }, { _id: false }), default: null },
    /** How many checked versions in a row did not pass, with this one. */
    failed: { type: Number, default: 0 },
    /**
     * The second way, after two rounds that did not pass: the system tried to unblock the customer itself. why = why
     * the customer is stuck; recommend = the solution it recommends to the coach when a point needs a professional decision.
     */
    second: { type: new Schema({ at: Date, why: { type: String, default: '', maxlength: 1200 }, recommend: { type: String, default: '', maxlength: 2000 } }, { _id: false }), default: null },
    /** The number that stands for the result where points are counted (XP, the league, the team's lists). */
    score: Number,
    verdict: String,
    summary: String,
    strengths: [String],
    improvements: [String],
    questions: [String],
    /** One line per review criterion, with a quote from the work as evidence. */
    criteria: {
      type: [new Schema({ criterion: String, status: String, evidence: String, fix: String }, { _id: false })],
      default: [],
    },
    /** What got better since the previous version. */
    progress: { type: String, default: '' },
    /** Files the examiner opened, and the ones it could not read. */
    filesRead: { type: [String], default: [] },
    filesSkipped: { type: [String], default: [] },
    finalScore: { type: Number, default: null },
    finalNote: { type: String, default: '' },
    reviewedAt: Date,
    finishedAt: { type: Date, default: null },
  },
  { _id: false },
)

/**
 * One comment of a person's check, next to one answer (like a comment in a shared document): what the customer
 * wrote, what is missing, why it matters to the business, how to fix it and what the fixed answer must contain.
 * "must" blocks approval; "nice" is a recommendation.
 */
export const COMMENT_LEVELS = ['must', 'nice'] as const
const humanCommentSchema = new Schema(
  {
    /** The worksheet field it is about ('' = the work as a whole, or its files). */
    fieldId: { type: String, default: '', maxlength: 80 },
    label: { type: String, default: '', maxlength: 300 },
    quote: { type: String, default: '', maxlength: 600 },
    problem: { type: String, default: '', maxlength: 1200 },
    why: { type: String, default: '', maxlength: 1200 },
    fix: { type: String, default: '', maxlength: 1200 },
    output: { type: String, default: '', maxlength: 1200 },
    level: { type: String, enum: COMMENT_LEVELS, default: 'must' },
  },
  { _id: false },
)

/** The AI's draft of Yarin's check, for him to edit and send. It belongs to one version of the work. */
const reviewDraftSchema = new Schema(
  {
    attempt: { type: Number, required: true },
    /** For Yarin: where this version stands, in 1-2 sentences. */
    snapshot: { type: String, default: '', maxlength: 600 },
    verdict: { type: String, enum: ['approve', 'return'], required: true },
    note: { type: String, default: '', maxlength: 4000 },
    comments: { type: [humanCommentSchema], default: [] },
    /** What the previous check asked, and whether this version fixed it. */
    fixes: {
      type: [new Schema({ item: { type: String, maxlength: 600 }, status: { type: String, enum: ['fixed', 'partly', 'open'] }, note: { type: String, maxlength: 600 } }, { _id: false })],
      default: [],
    },
    tasks: {
      type: [
        new Schema(
          { title: { type: String, maxlength: 200 }, description: { type: String, maxlength: 4000 }, priority: { type: String, enum: ['high', 'normal'] }, dueInDays: Number },
          { _id: false },
        ),
      ],
      default: [],
    },
    /** What Yarin asked the draft to focus on. */
    points: { type: String, default: '', maxlength: 6000 },
    createdAt: { type: Date, default: () => new Date() },
  },
  { _id: false },
)

/**
 * How the customer does a task that has its own Word file (PDF tasks 29 and 37): "portal" = fills in the document
 * right here (it saves by itself), "file" = downloads the Word file, fills it in and uploads it. null = not chosen:
 * the default of the setting "work-way" holds.
 */
export const WORK_WAYS = ['portal', 'file'] as const
export type WorkWay = (typeof WORK_WAYS)[number]

const worksheetResponseSchema = new Schema(
  {
    customerId: { type: Schema.Types.ObjectId, ref: 'Customer', required: true },
    planId: { type: Schema.Types.ObjectId, ref: 'Plan', required: true },
    taskId: { type: Schema.Types.ObjectId, required: true },
    answers: { type: Schema.Types.Mixed, default: {} },
    way: { type: String, enum: WORK_WAYS, default: null },
    submittedAt: { type: Date, default: null },
    // The AI reviewer ("הבוחן"): the review of the latest version, then a short defense and a final score.
    review: { type: reviewSchema, default: null },
    // The check runs in the background: when it started (null = not running), and why the last one failed.
    reviewingSince: { type: Date, default: null },
    reviewError: { type: String, default: '' },
    chat: { type: [chatTurnSchema], default: [] },
    // Every version the customer handed in for review, so they see how the work improves.
    attempts: {
      type: [
        new Schema(
          {
            number: Number,
            answers: { type: Schema.Types.Mixed, default: {} },
            files: { type: [String], default: [] },
            submittedAt: Date,
            score: { type: Number, default: null },
            summary: { type: String, default: '' },
          },
          { _id: false },
        ),
      ],
      default: [],
    },
    // The customer moved on with an imperfect version (after several tries), to improve it later.
    acceptedAt: { type: Date, default: null },
    // Yarin or Oren's own check. It always wins over the AI.
    human: {
      type: new Schema(
        {
          status: { type: String, enum: ['none', 'requested', 'approved', 'returned'], default: 'none' },
          request: { type: String, default: '', maxlength: 1000 },
          note: { type: String, default: '', maxlength: 4000 },
          comments: { type: [humanCommentSchema], default: [] },
          by: { type: String, default: '', maxlength: 120 },
          at: { type: Date, default: null },
        },
        { _id: false },
      ),
      default: () => ({}),
    },
    /** Every check that Yarin and Oran sent, oldest first (PDF task 39): `human` holds only the newest one. */
    checks: {
      type: [
        new Schema(
          {
            /** The version it checked. */
            attempt: { type: Number, default: 1 },
            status: { type: String, enum: CHECK_STATUSES, required: true },
            note: { type: String, default: '', maxlength: 4000 },
            comments: { type: [humanCommentSchema], default: [] },
            by: { type: String, default: '', maxlength: 120 },
            at: { type: Date, required: true },
          },
          { _id: false },
        ),
      ],
      default: [],
    },
    draft: { type: reviewDraftSchema, default: null },
    /**
     * The answers that passed a check and did not change since (by a mark of their text): they stay approved, and the
     * next check does not open them again. `by` = 'examiner', or the name of the person who approved.
     */
    approvedFields: {
      type: [new Schema({ fieldId: { type: String, maxlength: 80 }, hash: { type: String, maxlength: 40 }, attempt: Number, by: { type: String, maxlength: 120 }, at: Date }, { _id: false })],
      default: [],
    },
    /** Every check of the examiner, oldest first, in short: so the next check knows what was asked and what was done. */
    rounds: {
      type: [
        new Schema(
          {
            attempt: Number,
            result: { type: String, enum: ['approved', 'recommend', 'fix'] },
            points: {
              type: [new Schema({ fieldId: { type: String, maxlength: 80 }, level: String, missing: { type: String, maxlength: 600 }, now: { type: String, maxlength: 600 }, status: String }, { _id: false })],
              default: [],
            },
            at: Date,
          },
          { _id: false },
        ),
      ],
      default: [],
    },
    /** The customer stayed stuck after the rounds and the second way, and the work went to the responsible coach: when, why, the package. */
    stuck: {
      type: new Schema(
        {
          at: Date,
          rounds: Number,
          reason: { type: String, maxlength: 2000 },
          /** The responsible coach at the hand-over (null = every admin). */
          coachId: { type: Schema.Types.ObjectId, ref: 'Admin', default: null },
          /**
           * The package for the coach (Yarin, 15 Dec): the latest answer of each open point, the fix history, why the
           * customer is stuck and the recommended solution. The coach decides without reading the whole history.
           */
          package: {
            type: new Schema(
              {
                answers: { type: [new Schema({ fieldId: { type: String, maxlength: 80 }, label: { type: String, maxlength: 300 }, answer: { type: String, maxlength: 4000 }, point: { type: String, maxlength: 1200 } }, { _id: false })], default: [] },
                history: { type: [new Schema({ attempt: Number, result: String, points: { type: [String], default: [] }, at: Date }, { _id: false })], default: [] },
                why: { type: String, default: '', maxlength: 1200 },
                recommend: { type: String, default: '', maxlength: 2000 },
                message: { type: String, default: '', maxlength: 1500 },
              },
              { _id: false },
            ),
            default: null,
          },
        },
        { _id: false },
      ),
      default: null,
    },
    /**
     * Answers found in a document that the customer handed in as a file, before all work moved into the portal.
     * They wait here for the customer's approval; nothing is written into the answers without it.
     */
    imported: { type: new Schema({ answers: { type: Schema.Types.Mixed, default: {} }, files: { type: [String], default: [] }, at: Date }, { _id: false }), default: null },
    /** The text of the handed-in files, as the examiner read it (for the business file). */
    fileText: { type: String, default: '', maxlength: 10_000 },
    /** When an admin last opened this work (for the review queue). */
    seenAt: { type: Date, default: null },
    /** When the customer last opened the work after a check of Yarin or Oran (did they see the feedback?). */
    customerSeenAt: { type: Date, default: null },
  },
  { timestamps: true },
)
worksheetResponseSchema.index({ customerId: 1, taskId: 1 }, { unique: true })
worksheetResponseSchema.index({ submittedAt: -1 })

export type WorksheetResponseDoc = HydratedDocument<InferSchemaType<typeof worksheetResponseSchema>>
export const WorksheetResponse = model('WorksheetResponse', worksheetResponseSchema)

// ---------- Quizzes ----------

const quizAttemptSchema = new Schema(
  {
    customerId: { type: Schema.Types.ObjectId, ref: 'Customer', required: true },
    taskId: { type: Schema.Types.ObjectId, required: true },
    answers: { type: [Number], default: [] },
    correct: { type: Number, required: true },
    total: { type: Number, required: true },
  },
  { timestamps: true },
)
quizAttemptSchema.index({ customerId: 1, taskId: 1, createdAt: -1 })

export const QuizAttempt = model('QuizAttempt', quizAttemptSchema)

// ---------- The diagnosis (it opens the personal route) ----------

const diagnosisSchema = new Schema(
  {
    customerId: { type: Schema.Types.ObjectId, ref: 'Customer', required: true, index: true },
    answers: { type: Schema.Types.Mixed, default: {} },
    /** null while the customer is still answering (a draft). */
    submittedAt: { type: Date, default: null },
    result: {
      type: new Schema(
        {
          track: String,
          stage: String,
          bottleneck: String,
          reasons: [String],
          summary: { type: String, default: '' },
          strengths: { type: [String], default: [] },
          risks: { type: [String], default: [] },
          priorities: { type: [new Schema({ title: String, why: String }, { _id: false })], default: [] },
        },
        { _id: false },
      ),
      default: null,
    },
  },
  { timestamps: true },
)

export type DiagnosisDoc = HydratedDocument<InferSchemaType<typeof diagnosisSchema>>
export const Diagnosis = model('Diagnosis', diagnosisSchema)

// ---------- "Why this matters for your business": a short personal briefing per task ----------

const taskBriefSchema = new Schema(
  {
    customerId: { type: Schema.Types.ObjectId, ref: 'Customer', required: true },
    taskId: { type: Schema.Types.ObjectId, required: true },
    /** Changes when the task or the diagnosis changes; an old briefing is written again. */
    version: { type: String, required: true },
    why: { type: String, default: '' },
    focus: { type: [String], default: [] },
    example: { type: String, default: '' },
  },
  { timestamps: true },
)
taskBriefSchema.index({ customerId: 1, taskId: 1 }, { unique: true })

export const TaskBrief = model('TaskBrief', taskBriefSchema)

// ---------- What each lesson teaches (from the recording and the slides) ----------

const lessonNoteSchema = new Schema(
  {
    planId: { type: Schema.Types.ObjectId, ref: 'Plan', required: true },
    taskId: { type: Schema.Types.ObjectId, required: true, unique: true },
    /** For the customer: the lesson in short, and moments to jump to. */
    summary: { type: String, default: '', maxlength: 4000 },
    keyPoints: { type: [String], default: [] },
    moments: { type: [new Schema({ at: Number, title: String }, { _id: false })], default: [] },
    /** For the AI coaches and the examiner: Yarin and Oren's method, as they teach it. */
    method: { type: String, default: '', maxlength: 20_000 },
    /** Text of the slides and the worksheet, as material for the note. */
    slides: { type: String, default: '', maxlength: 60_000 },
    /** The material changed after the note was written; the caretaker writes it again. */
    stale: { type: Boolean, default: false },
    /** How Yarin checks the work of this lesson (see ai/reviewStandard.ts), for the examiner and the draft of his check. */
    review: { type: String, default: '', maxlength: 12_000 },
    /** The note changed after the standard was written; the caretaker writes it again (unless an admin wrote it). */
    reviewStale: { type: Boolean, default: false },
    /** An admin edited the standard: the caretaker never writes over it. */
    reviewByHand: { type: Boolean, default: false },
    /** The full transcript with times: [{ start, end, text }]. */
    transcript: {
      type: [new Schema({ start: Number, end: Number, text: String }, { _id: false })],
      default: [],
    },
    /** The transcript before the team replaced it on the lesson's knowledge page: one step back, so nothing is lost. */
    transcriptBefore: {
      type: new Schema(
        { lines: { type: [new Schema({ start: Number, end: Number, text: String }, { _id: false })], default: [] }, at: Date, by: { type: String, default: '' } },
        { _id: false },
      ),
      default: null,
    },
  },
  { timestamps: true },
)
lessonNoteSchema.index({ planId: 1 })

export type LessonNoteDoc = HydratedDocument<InferSchemaType<typeof lessonNoteSchema>>
export const LessonNote = model('LessonNote', lessonNoteSchema)

// ---------- AI coaches and simulators ----------

export const COACH_PERSONAS = ['sales', 'scripts', 'mental'] as const
export type CoachPersona = (typeof COACH_PERSONAS)[number]

const attachmentSchema = new Schema(
  // text: what is said in a recording, so the coach can come back to it later in the session.
  { id: String, name: String, contentType: String, size: Number, key: String, text: { type: String, default: '', maxlength: 80_000 } },
  { _id: false },
)

const coachMessageSchema = new Schema(
  {
    role: { type: String, enum: ['user', 'assistant'], required: true },
    text: { type: String, required: true, maxlength: 12_000 },
    attachments: { type: [attachmentSchema], default: [] },
    at: { type: Date, default: () => new Date() },
    /** The DM coach: the structured analysis behind the text (see dmSchema in ai/coaches.ts). */
    dm: { type: Schema.Types.Mixed, default: undefined },
    /** The DM coach: the lead in the CRM that this analysis was saved to. */
    crm: {
      type: new Schema({ leadId: { type: Schema.Types.ObjectId }, name: { type: String, maxlength: 120 }, at: Date }, { _id: false }),
      default: undefined,
    },
  },
  { _id: false },
)

const coachSessionSchema = new Schema(
  {
    customerId: { type: Schema.Types.ObjectId, ref: 'Customer', required: true },
    persona: { type: String, enum: COACH_PERSONAS, required: true },
    /** What kind of session: a simulation, a check of real work, writing together, a talk. */
    mode: { type: String, default: '' },
    title: { type: String, default: '', maxlength: 200 },
    /** Simulations: the scenario, the difficulty and the hidden details of the simulated client. */
    scenario: { type: Schema.Types.Mixed, default: null },
    messages: { type: [coachMessageSchema], default: [] },
    /** The coach listens to a recording in the background: since when, how far, and about how long it takes. */
    pending: {
      type: new Schema({ since: Date, progress: { type: Number, default: 0 }, eta: { type: Number, default: 0 } }, { _id: false }),
      default: null,
    },
    /** Why the last answer did not come. */
    failed: { type: String, default: '' },
    evaluation: {
      type: new Schema(
        {
          score: { type: Number, default: null },
          summary: String,
          strengths: [String],
          improvements: [String],
          nextStep: String,
          dimensions: {
            type: [new Schema({ key: String, label: String, score: Number, evidence: String, better: String }, { _id: false })],
            default: [],
          },
          /** The mental coach: what blocks the customer most in this talk (a key of BLOCKERS, or "none"). */
          blocker: { type: String, default: '' },
          at: Date,
        },
        { _id: false },
      ),
      default: null,
    },
    /** PDF task 20: the practice task that came from this session (a FollowTask with source "coach"). */
    practiceTaskId: { type: Schema.Types.ObjectId, default: null },
    /** PDF task 20: the question that the customer sent from this session to Yarin and Oran (an AdiTicket). */
    handoff: { type: new Schema({ ticketId: Schema.Types.ObjectId, at: Date }, { _id: false }), default: null },
  },
  { timestamps: true },
)
coachSessionSchema.index({ customerId: 1, updatedAt: -1 })

export type CoachSessionDoc = HydratedDocument<InferSchemaType<typeof coachSessionSchema>>
export const CoachSession = model('CoachSession', coachSessionSchema)

// What a coach remembers about a customer between sessions (the customer sees it and can delete lines).
const coachMemorySchema = new Schema(
  {
    customerId: { type: Schema.Types.ObjectId, ref: 'Customer', required: true },
    persona: { type: String, enum: COACH_PERSONAS, required: true },
    notes: { type: [new Schema({ text: String, at: Date })], default: [] },
    commitments: { type: [new Schema({ text: String, at: Date, doneAt: { type: Date, default: null } })], default: [] },
  },
  { timestamps: true },
)
coachMemorySchema.index({ customerId: 1, persona: 1 }, { unique: true })

export const CoachMemory = model('CoachMemory', coachMemorySchema)

// ---------- The brain: material from Yarin and Oren that the coaches learn ----------

/** feedback: a correction or professional feedback of Yarin or Oran, written as a general rule (PDF task 58). */
export const KNOWLEDGE_SOURCES = ['text', 'file', 'voice', 'feedback'] as const
/** PDF task 57: knowledge, work methods, procedures (service rules), and criteria (how to know it is good). */
export const KNOWLEDGE_CATEGORIES = ['knowledge', 'method', 'procedure', 'criteria'] as const
export type KnowledgeCategory = (typeof KNOWLEDGE_CATEGORIES)[number]
/** Who learns it: the coaches, Adi (only after a release, see ai/adiKnowledge.ts), or both. */
export const KNOWLEDGE_AUDIENCES = ['coaches', 'adi', 'both'] as const
export type KnowledgeAudience = (typeof KNOWLEDGE_AUDIENCES)[number]

/** An earlier state of an item, kept on each change so that the team can go back to it (PDF task 58). */
const knowledgeVersionSchema = new Schema(
  {
    title: { type: String, default: '', maxlength: 200 },
    method: { type: String, default: '', maxlength: 30_000 },
    category: { type: String, enum: KNOWLEDGE_CATEGORIES, default: 'knowledge' },
    audience: { type: String, enum: KNOWLEDGE_AUDIENCES, default: 'coaches' },
    personas: { type: [{ type: String, enum: COACH_PERSONAS }], default: [] },
    at: { type: Date, default: () => new Date() },
    /** Who made the change that replaced this state, and what it was. */
    by: { type: String, default: '', maxlength: 120 },
    why: { type: String, default: '', maxlength: 120 },
  },
  { _id: false },
)

const knowledgeItemSchema = new Schema(
  {
    title: { type: String, required: true, maxlength: 200 },
    category: { type: String, enum: KNOWLEDGE_CATEGORIES, default: 'knowledge' },
    audience: { type: String, enum: KNOWLEDGE_AUDIENCES, default: 'coaches' },
    /** The coaches that learn it; empty = all of them. */
    personas: { type: [{ type: String, enum: COACH_PERSONAS }], default: [] },
    source: { type: String, enum: KNOWLEDGE_SOURCES, required: true },
    fileName: { type: String, default: '' },
    contentType: { type: String, default: '' },
    size: { type: Number, default: 0 },
    key: { type: String, default: '' },
    /** The text it came from: what was written, or what is said in a recording. */
    raw: { type: String, default: '', maxlength: 400_000 },
    /** What the coaches learn: short teaching notes. */
    method: { type: String, default: '', maxlength: 30_000 },
    status: { type: String, enum: ['uploading', 'processing', 'ready', 'failed'], default: 'processing' },
    progress: { type: Number, default: 0 },
    error: { type: String, default: '' },
    enabled: { type: Boolean, default: true },
    by: { type: String, default: '', maxlength: 120 },
    /** The earlier states, oldest first (at most MAX_KNOWLEDGE_VERSIONS). */
    versions: { type: [knowledgeVersionSchema], default: [] },
  },
  { timestamps: true },
)
knowledgeItemSchema.index({ createdAt: -1 })
export const MAX_KNOWLEDGE_VERSIONS = 15

export type KnowledgeItemDoc = HydratedDocument<InferSchemaType<typeof knowledgeItemSchema>>
export const KnowledgeItem = model('KnowledgeItem', knowledgeItemSchema)

// ---------- The coach lab: the fixed tests a bot must pass before customers meet it ----------

export const BOT_KEYS = ['reviewer', ...COACH_PERSONAS] as const
export type BotKey = (typeof BOT_KEYS)[number]

const botTestRunSchema = new Schema(
  {
    bot: { type: String, enum: BOT_KEYS, required: true, index: true },
    /** Identifies the exact prompts, knowledge, model and tests of this run. */
    version: { type: String, required: true },
    status: { type: String, enum: ['running', 'done', 'failed'], default: 'running' },
    total: { type: Number, default: 0 },
    passed: { type: Number, default: 0 },
    score: { type: Number, default: 0 },
    criticalFailed: { type: Number, default: 0 },
    error: { type: String, default: '' },
    cases: {
      type: [
        new Schema(
          {
            id: String,
            title: String,
            critical: Boolean,
            passed: Boolean,
            checks: { type: [new Schema({ text: String, passed: Boolean, why: String }, { _id: false })], default: [] },
            output: { type: String, default: '' },
          },
          { _id: false },
        ),
      ],
      default: [],
    },
    finishedAt: { type: Date, default: null },
  },
  { timestamps: true },
)

export type BotTestRunDoc = HydratedDocument<InferSchemaType<typeof botTestRunSchema>>
export const BotTestRun = model('BotTestRun', botTestRunSchema)

// ---------- Referrals ("חבר מביא חבר") ----------

// The funnel (PDF task 65): new → contacted → meeting → joined (and paid). "lost" ends it at any step.
export const LEAD_STATUSES = ['new', 'contacted', 'meeting', 'joined', 'lost'] as const
export type LeadStatus = (typeof LEAD_STATUSES)[number]
/** Who in the team handles the friend. "" is not assigned yet. */
export const LEAD_OWNERS = ['', 'yarin', 'oren'] as const
export type LeadOwner = (typeof LEAD_OWNERS)[number]

const leadSchema = new Schema(
  {
    referrerId: { type: Schema.Types.ObjectId, ref: 'Customer', required: true, index: true },
    name: { type: String, required: true, trim: true, maxlength: 120 },
    phone: { type: String, trim: true, maxlength: 40, default: '' },
    email: { type: String, trim: true, lowercase: true, maxlength: 254, default: '' },
    note: { type: String, trim: true, maxlength: 1000, default: '' },
    status: { type: String, enum: LEAD_STATUSES, default: 'new' },
    seenAt: { type: Date, default: null },
    owner: { type: String, enum: LEAD_OWNERS, default: '' },
    /** The team's own note (the friend's note stays in "note"). */
    adminNote: { type: String, trim: true, maxlength: 2000, default: '' },
    // When the friend reached each step. Older leads have no dates: their status tells the step.
    contactedAt: { type: Date, default: null },
    meetingAt: { type: Date, default: null },
    joinedAt: { type: Date, default: null },
    lostAt: { type: Date, default: null },
  },
  { timestamps: true },
)

export type LeadDoc = HydratedDocument<InferSchemaType<typeof leadSchema>>
export const Lead = model('Lead', leadSchema)

// ---------- Business results: one report per month (the second metric) ----------
// The collection keeps its first name ("revenuereports") and "amount" is the revenue.

const businessReportSchema = new Schema(
  {
    customerId: { type: Schema.Types.ObjectId, ref: 'Customer', required: true },
    month: { type: String, required: true, match: /^\d{4}-\d{2}$/ },
    amount: { type: Number, required: true, min: 0 },
    expenses: { type: Number, default: null, min: 0 },
    leads: { type: Number, default: null, min: 0 },
    calls: { type: Number, default: null, min: 0 },
    deals: { type: Number, default: null, min: 0 },
    note: { type: String, default: '', maxlength: 1000 },
    /** The starting point, from the diagnosis. */
    baseline: { type: Boolean, default: false },
    /**
     * The numbers that come from the finance table ('revenue', 'expenses'). The table is their one source:
     * the monthly form shows them but does not change them.
     */
    sheet: { type: [String], enum: ['revenue', 'expenses'], default: [] },
    /** The finance table made this month, and the customer did not save the monthly form for it yet. */
    sheetOnly: { type: Boolean, default: false },
    /**
     * Yarin or Oran checked these numbers (PDF task 62: reported numbers stay apart from checked ones). A change by
     * the customer or by the finance table clears it.
     */
    verifiedAt: { type: Date, default: null },
    verifiedBy: { type: String, default: '', maxlength: 120 },
  },
  { timestamps: true, collection: 'revenuereports' },
)
businessReportSchema.index({ customerId: 1, month: 1 }, { unique: true })

export type BusinessReportDoc = HydratedDocument<InferSchemaType<typeof businessReportSchema>>
export const BusinessReport = model('BusinessReport', businessReportSchema)

// ---------- Prizes the admin handed over ----------

// The team's decision on one customer's prize (PDF task 65). No record: the prize is locked, or it waits for approval.
// Records from before the decisions have no status: they were deliveries.
export const CLAIM_STATUSES = ['approved', 'rejected', 'delivered'] as const
export type ClaimStatus = (typeof CLAIM_STATUSES)[number]

const rewardDeliverySchema = new Schema(
  {
    customerId: { type: Schema.Types.ObjectId, ref: 'Customer', required: true },
    rewardKey: { type: String, required: true },
    status: { type: String, enum: CLAIM_STATUSES, default: 'delivered' },
    /** The prize's name when the decision was made, in case the catalog changes later. */
    title: { type: String, trim: true, maxlength: 120, default: '' },
    approvedAt: { type: Date, default: null },
    approvedBy: { type: String, default: '' },
    deliveredAt: { type: Date, default: null },
    deliveredBy: { type: String, default: '' },
    rejectedAt: { type: Date, default: null },
    rejectedBy: { type: String, default: '' },
    /** Why the prize was refused. The customer sees it. */
    reason: { type: String, trim: true, maxlength: 400, default: '' },
    /** When the customer saw the last decision (null: a new decision to show them in the app). */
    customerSeenAt: { type: Date, default: null },
  },
  { timestamps: true },
)
rewardDeliverySchema.index({ customerId: 1, rewardKey: 1 }, { unique: true })

export type RewardDeliveryDoc = HydratedDocument<InferSchemaType<typeof rewardDeliverySchema>>
export const RewardDelivery = model('RewardDelivery', rewardDeliverySchema)

// ---------- AI usage per customer per day (cost cap) ----------

const aiUsageSchema = new Schema({
  customerId: { type: Schema.Types.ObjectId, ref: 'Customer', required: true },
  day: { type: String, required: true },
  count: { type: Number, default: 0 },
})
aiUsageSchema.index({ customerId: 1, day: 1 }, { unique: true })

export const AiUsage = model('AiUsage', aiUsageSchema)

/**
 * Removes a deleted customer's game data. The friends they invited (leads) stay:
 * they are possible customers for the business.
 */
export async function deleteGameData(customerId: Types.ObjectId): Promise<string[]> {
  const filter = { customerId }
  // Files that the customer gave to a coach (call recordings, screenshots) live in the storage.
  const sessions = await CoachSession.find(filter).select('messages')
  const keys = sessions.flatMap((s) => s.messages.flatMap((m) => m.attachments.flatMap((a) => (a.key?.startsWith('coach/') ? [a.key] : []))))
  await Promise.all([
    XpEvent.deleteMany(filter),
    WatchProgress.deleteMany(filter),
    WorksheetResponse.deleteMany(filter),
    QuizAttempt.deleteMany(filter),
    Diagnosis.deleteMany(filter),
    TaskBrief.deleteMany(filter),
    CoachSession.deleteMany(filter),
    CoachMemory.deleteMany(filter),
    BusinessReport.deleteMany(filter),
    RewardDelivery.deleteMany(filter),
    AiUsage.deleteMany(filter),
  ])
  return keys
}

// ---------- Site settings (key/value) ----------

const settingSchema = new Schema(
  {
    key: { type: String, required: true, unique: true },
    value: { type: Schema.Types.Mixed, default: null },
  },
  { timestamps: true },
)

export const Setting = model('Setting', settingSchema)

export async function getSetting<T>(key: string, fallback: T): Promise<T> {
  const doc = await Setting.findOne({ key })
  return (doc?.value as T | undefined) ?? fallback
}

export async function putSetting(key: string, value: unknown): Promise<void> {
  await Setting.updateOne({ key }, { $set: { value } }, { upsert: true })
}
