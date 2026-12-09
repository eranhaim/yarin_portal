import { model, Schema, type HydratedDocument, type InferSchemaType } from 'mongoose'

// The professional side of one lesson, for the team and the AI (Yarin's message of Dec 2026, items 3 and 18):
// - source: the last check of the lesson's Google Docs source document: is it open, is it the right document, and its
//   text (the base of the comparison and of the knowledge card). The text stays in the database, never in the repo.
// - compare: the last comparison of the source document with what the portal shows, item by item, so nothing that
//   Yarin wrote (questions, templates, examples, explanations) is lost on the way to the portal.
// - the knowledge card (item 18): what the lesson teaches, in parts that the team edits (principles, methods,
//   templates, examples, mistakes, questions, approval criteria, and a word to each AI). The team works on a draft;
//   the AI reads only the published card, and a card is published only after a test as a sample participant.
// - the checking bar (Yarin, Dec 2026, on item 18): per task, the criteria that the examiner must check and sample
//   answers at three levels (excellent, partial, weak), each with why it got that level and the feedback that the
//   participant gets. The AI writes drafts; only a version that the team approved reaches the examiner, the draft of
//   the team's check and the coaches.
// One document per lesson (task). A new collection: nothing that exists changes.

export const SOURCE_STATES = ['ok', 'private', 'mismatch', 'error'] as const
export type SourceState = (typeof SOURCE_STATES)[number]

/** What a gap is, and where it goes: a question or a template to the work screen, the rest to the knowledge card. */
export const GAP_KINDS = ['question', 'template', 'example', 'explanation', 'method', 'mistake', 'task', 'criterion'] as const
export type GapKind = (typeof GAP_KINDS)[number]
export const GAP_STATUSES = ['open', 'added', 'ignored'] as const

const sourceSchema = new Schema(
  {
    docId: { type: String, default: '' },
    /** The document's own title (its file name in Google Drive). */
    title: { type: String, default: '' },
    state: { type: String, enum: SOURCE_STATES, required: true },
    error: { type: String, default: '' },
    text: { type: String, default: '', maxlength: 120_000 },
    words: { type: Number, default: 0 },
    /** How well the document's title fits the lesson's title, 0–100. */
    match: { type: Number, default: 0 },
    checkedAt: { type: Date, required: true },
  },
  { _id: false },
)

const gapSchema = new Schema(
  {
    id: { type: String, required: true },
    kind: { type: String, enum: GAP_KINDS, required: true },
    title: { type: String, default: '' },
    /** The words in the source document, so the team can find the place. */
    quote: { type: String, default: '' },
    suggestion: { type: String, default: '' },
    /** A ready field for the work screen (questions and templates), or null. */
    field: { type: Schema.Types.Mixed, default: null },
    status: { type: String, enum: GAP_STATUSES, default: 'open' },
  },
  { _id: false },
)

const compareSchema = new Schema(
  {
    at: { type: Date, required: true },
    by: { type: String, default: '' },
    /** How much of the source document the portal already holds, 0–100. */
    coverage: { type: Number, default: 0 },
    summary: { type: String, default: '' },
    gaps: { type: [gapSchema], default: [] },
  },
  { _id: false },
)

/** The parts of a knowledge card, in the order that the team sees them. The sample answers and the approval criteria
 * are in the checking bar (below). */
export const CARD_LISTS = ['principles', 'methods', 'templates', 'mistakes', 'applyTasks', 'questions', 'needs'] as const
export const CARD_TEXTS = ['goal', 'forTeacher', 'forExaminer', 'forAdi'] as const

const cardContentSchema = new Schema(
  {
    /** What the lesson must give the business. */
    goal: { type: String, default: '' },
    principles: { type: [String], default: [] },
    methods: { type: [String], default: [] },
    templates: { type: [String], default: [] },
    mistakes: { type: [String], default: [] },
    applyTasks: { type: [String], default: [] },
    questions: { type: [String], default: [] },
    /** What the participant brings from earlier lessons (the avatar, the offer...). */
    needs: { type: [String], default: [] },
    /** Keys of the business facts that the lesson uses (see knowledge/facts.ts). */
    facts: { type: [String], default: [] },
    forTeacher: { type: String, default: '' },
    forExaminer: { type: String, default: '' },
    /** Adi reads it in every message, so it stays short. */
    forAdi: { type: String, default: '' },
  },
  { _id: false },
)

const publishedSchema = new Schema(
  {
    content: { type: cardContentSchema, required: true },
    version: { type: Number, required: true },
    hash: { type: String, required: true },
    at: { type: Date, required: true },
    by: { type: String, default: '' },
    note: { type: String, default: '' },
    /** Published while the AI was off, so no test could run. */
    untested: { type: Boolean, default: false },
  },
  { _id: false },
)

// ---------- The checking bar ----------

/** The three levels of a sample answer: passes, needs improvement, does not allow moving on. */
export const BAR_LEVELS = ['excellent', 'partial', 'weak'] as const
export type BarLevelKey = (typeof BAR_LEVELS)[number]

const barLevelSchema = new Schema(
  {
    text: { type: String, default: '' },
    /** Why it got this level. */
    why: { type: String, default: '' },
    /** The feedback that the participant gets on such an answer. */
    feedback: { type: String, default: '' },
  },
  { _id: false },
)

const barSetSchema = new Schema(
  {
    id: { type: String, required: true },
    /** The question of the work screen (or the part of the task) that the three answers answer. */
    question: { type: String, default: '' },
    /** The kind of business in the answers (invented: never a real participant). */
    business: { type: String, default: '' },
    excellent: { type: barLevelSchema, default: () => ({}) },
    partial: { type: barLevelSchema, default: () => ({}) },
    weak: { type: barLevelSchema, default: () => ({}) },
  },
  { _id: false },
)

const barContentSchema = new Schema(
  {
    /** What the examiner must check in every work of the task. */
    criteria: { type: [String], default: [] },
    sets: { type: [barSetSchema], default: [] },
  },
  { _id: false },
)

const barApprovedSchema = new Schema(
  {
    content: { type: barContentSchema, required: true },
    version: { type: Number, required: true },
    hash: { type: String, required: true },
    at: { type: Date, required: true },
    by: { type: String, default: '' },
  },
  { _id: false },
)

export const CARD_TEST_KINDS = ['review', 'coach'] as const
/** A sample answer of the bar at one level, or the team's own answer. */
export const CARD_SAMPLES = [...BAR_LEVELS, 'own'] as const

const cardTestSchema = new Schema(
  {
    id: { type: String, required: true },
    at: { type: Date, required: true },
    by: { type: String, default: '' },
    /** The draft that was tested. */
    hash: { type: String, required: true },
    kind: { type: String, enum: CARD_TEST_KINDS, required: true },
    /** review: which sample answer; coach: the persona. */
    sample: { type: String, default: '' },
    input: { type: String, default: '' },
    /** review: should the sample pass? null for the team's own answer. */
    expectPass: { type: Boolean, default: null },
    score: { type: Number, default: null },
    passScore: { type: Number, default: null },
    verdict: { type: String, default: '' },
    summary: { type: String, default: '' },
    improvements: { type: [String], default: [] },
    reply: { type: String, default: '' },
    /** review: the checking bar that the examiner read (its draft or approved hash), and the set of the sample. */
    barHash: { type: String, default: '' },
    set: { type: Number, default: null },
  },
  { _id: false },
)

const lessonCardSchema = new Schema(
  {
    planId: { type: Schema.Types.ObjectId, ref: 'Plan', required: true, index: true },
    taskId: { type: Schema.Types.ObjectId, required: true, unique: true },
    source: { type: sourceSchema, default: null },
    compare: { type: compareSchema, default: null },
    /** The knowledge card that the team works on, and its hash (the tests and the publish name it). */
    draft: { type: cardContentSchema, default: null },
    draftHash: { type: String, default: '' },
    draftAt: { type: Date, default: null },
    draftBy: { type: String, default: '' },
    /** When the bot last wrote the draft from the lesson's material. */
    aiAt: { type: Date, default: null },
    /** What the AI reads. */
    published: { type: publishedSchema, default: null },
    /** Earlier published cards, newest first (12 at most). */
    versions: { type: [publishedSchema], default: [] },
    /** The last test runs, newest first (20 at most). */
    tests: { type: [cardTestSchema], default: [] },
    /** The checking bar that the team works on, its hash, and who saved it last. */
    barDraft: { type: barContentSchema, default: null },
    barHash: { type: String, default: '' },
    barAt: { type: Date, default: null },
    barBy: { type: String, default: '' },
    /** When the bot wrote the bar, and the hash of what it wrote: the same hash now means no person changed it. */
    barAiAt: { type: Date, default: null },
    barAiHash: { type: String, default: '' },
    /** What the examiner, the draft of the team's check and the coaches read. */
    barApproved: { type: barApprovedSchema, default: null },
    /** Earlier approved bars, newest first (6 at most). */
    barVersions: { type: [barApprovedSchema], default: [] },
  },
  { timestamps: true },
)

export type LessonCardDoc = HydratedDocument<InferSchemaType<typeof lessonCardSchema>>
export const LessonCard = model('LessonCard', lessonCardSchema)
