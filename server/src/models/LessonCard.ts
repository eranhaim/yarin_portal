import { model, Schema, type HydratedDocument, type InferSchemaType } from 'mongoose'

// The professional side of one lesson, for the team and the AI (Yarin's message of Dec 2026, items 3 and 18):
// - source: the last check of the lesson's Google Docs source document: is it open, is it the right document, and its
//   text (the base of the comparison and of the knowledge card). The text stays in the database, never in the repo.
// - compare: the last comparison of the source document with what the portal shows, item by item, so nothing that
//   Yarin wrote (questions, templates, examples, explanations) is lost on the way to the portal.
// - the knowledge card (item 18): what the lesson teaches, in parts that the team edits (principles, methods,
//   templates, examples, mistakes, questions, approval criteria, and a word to each AI). The team works on a draft;
//   the AI reads only the published card, and a card is published only after a test as a sample participant.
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

/** The parts of a knowledge card, in the order that the team sees them. */
export const CARD_LISTS = ['principles', 'methods', 'templates', 'mistakes', 'applyTasks', 'questions', 'approval', 'needs'] as const
export const CARD_TEXTS = ['goal', 'forTeacher', 'forExaminer', 'forAdi'] as const
export const CARD_EXAMPLES = ['goodExamples', 'badExamples'] as const

const exampleSchema = new Schema({ text: { type: String, default: '' }, why: { type: String, default: '' } }, { _id: false })

const cardContentSchema = new Schema(
  {
    /** What the lesson must give the business. */
    goal: { type: String, default: '' },
    principles: { type: [String], default: [] },
    methods: { type: [String], default: [] },
    templates: { type: [String], default: [] },
    /** Sample answers to the lesson's task: they teach the AI the bar, and they are the samples of the test. */
    goodExamples: { type: [exampleSchema], default: [] },
    badExamples: { type: [exampleSchema], default: [] },
    mistakes: { type: [String], default: [] },
    applyTasks: { type: [String], default: [] },
    questions: { type: [String], default: [] },
    approval: { type: [String], default: [] },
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

export const CARD_TEST_KINDS = ['review', 'coach'] as const
export const CARD_SAMPLES = ['good', 'bad', 'own'] as const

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
  },
  { timestamps: true },
)

export type LessonCardDoc = HydratedDocument<InferSchemaType<typeof lessonCardSchema>>
export const LessonCard = model('LessonCard', lessonCardSchema)
