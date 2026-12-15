import { model, Schema, type HydratedDocument, type InferSchemaType } from 'mongoose'

// The customer's work plan (Yarin, 15 Dec): the weekly business goal, the levels of importance that Yarin and Oran set
// by hand, and the plan of each day.
//
// WorkPlan: one document per customer. Without it everything still works: the goal comes from the customer's own
// sales plan, and every task has the level that the rules give it.
// DayPlan: one document per customer per day, written the first time the customer (or the team) reads the day. It
// keeps the day steady (the three tasks do not shuffle while the customer works) and it is the record of what was
// planned and what was done, for the end of the day and for the service centre.

export const READINESS = ['auto', 'research', 'outreach', 'selling'] as const
export type Readiness = (typeof READINESS)[number]

export const GOAL_KEYS = ['income', 'leads', 'followUps', 'calls', 'deals'] as const
export type GoalKey = (typeof GOAL_KEYS)[number]

const target = { type: Number, min: 0, max: 100_000_000, default: null }

/** The five checks of sales readiness (Yarin, 15 Dec, answer 4). See tasks/readiness.ts. */
export const CHECK_KEYS = ['service', 'audience', 'problem', 'offer', 'deliver'] as const
export type CheckKey = (typeof CHECK_KEYS)[number]

/**
 * How the weekly targets are set (Yarin, 15 Dec, answer 3).
 * auto: the system proposes them from the customer's data every week. manual: the targets the team typed win, the
 * system proposes the rest. locked: the targets stay as they were saved, until the team opens them again.
 */
export const GOAL_MODES = ['auto', 'manual', 'locked'] as const
export type GoalMode = (typeof GOAL_MODES)[number]

const targetsSchema = () => new Schema({ income: target, leads: target, followUps: target, calls: target, deals: target }, { _id: false })

const workPlanSchema = new Schema(
  {
    customerId: { type: Schema.Types.ObjectId, ref: 'Customer', required: true, unique: true },
    /** How ready the customer is to sell. "auto": worked out from their CRM and their sales plan. */
    readiness: { type: String, enum: READINESS, default: 'auto' },
    /** "המטרה שלנו השבוע", in Yarin and Oran's words ('' = the line that fits the readiness). */
    headline: { type: String, trim: true, default: '', maxlength: 200 },
    /** The weekly targets that Yarin and Oran set. null = not set (the customer's sales plan is used when there is one). */
    targets: { type: targetsSchema(), default: () => ({}) },
    /** null: older plans. Then "manual" when the team typed a target, else "auto". */
    goalMode: { type: String, enum: [...GOAL_MODES, null], default: null },
    /** The targets kept when the team locked the goal. */
    locked: { type: targetsSchema(), default: null },
    /** The checks of sales readiness that the team set by hand (the rest are worked out from the data). */
    checks: {
      type: [new Schema({ key: { type: String, enum: CHECK_KEYS, required: true }, value: { type: String, enum: ['yes', 'no'], required: true }, by: { type: String, default: '' }, at: { type: Date, default: Date.now } }, { _id: false })],
      default: [],
    },
    goalBy: { type: String, default: '', maxlength: 120 },
    goalAt: { type: Date, default: null },
    /** Levels set by hand for lines that are not a document of their own (a lesson, the running work of the business). */
    levels: {
      type: [new Schema({ key: { type: String, required: true, maxlength: 120 }, level: { type: Number, enum: [1, 2, 3, 4], required: true }, by: { type: String, default: '' }, at: { type: Date, default: Date.now } }, { _id: false })],
      default: [],
    },
  },
  { timestamps: true },
)

export type WorkPlanDoc = HydratedDocument<InferSchemaType<typeof workPlanSchema>>
export const WorkPlan = model('WorkPlan', workPlanSchema)

/** At most this many levels set by hand per customer (old lines are dropped first). */
export const MAX_LEVELS = 300

const pickSchema = new Schema(
  {
    /** The id of the line in "המשימות שלי" (lesson:…, follow:…, meeting:…, business:…). */
    key: { type: String, required: true, maxlength: 160 },
    title: { type: String, required: true, maxlength: 400 },
    level: { type: Number, enum: [1, 2, 3, 4], required: true },
    track: { type: String, enum: ['income', 'build'], required: true },
    minutes: { type: Number, default: 30 },
    path: { type: String, default: '', maxlength: 300 },
    /** How many days in a row the task was planned and not done before this day. */
    carried: { type: Number, default: 0 },
    /** The customer asked for one more task after the plan was made. */
    extra: { type: Boolean, default: false },
    doneAt: { type: Date, default: null },
  },
  { _id: false },
)

const dayPlanSchema = new Schema(
  {
    customerId: { type: Schema.Types.ObjectId, ref: 'Customer', required: true },
    /** The Israel day (YYYY-MM-DD). */
    day: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    picks: { type: [pickSchema], default: [] },
    /** The minutes a day that the customer said they have (null: not known). */
    budget: { type: Number, default: null },
  },
  { timestamps: true },
)
dayPlanSchema.index({ customerId: 1, day: -1 }, { unique: true })

export type DayPlanDoc = HydratedDocument<InferSchemaType<typeof dayPlanSchema>>
export const DayPlan = model('DayPlan', dayPlanSchema)

/** The plans of the days are a short record: this many days back are kept. */
export const DAY_PLAN_KEEP_DAYS = 120
