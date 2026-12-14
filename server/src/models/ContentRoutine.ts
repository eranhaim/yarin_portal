import { model, Schema, type HydratedDocument, type InferSchemaType, type Types } from 'mongoose'

// The weekly content routine of lesson 07 (Yarin's 12/10 list, item 7): a weekly content goal and fixed work windows
// (ideas, scripts, shooting, editing). The windows go into the customer's calendar, and at the end of the week the
// portal shows what was planned against what was done, from the data of content management.

export const WINDOW_KINDS = ['ideas', 'scripts', 'shoot', 'edit'] as const
export type WindowKind = (typeof WINDOW_KINDS)[number]

/** What the customer wants to get done in a week. */
export const GOAL_KEYS = ['ideas', 'scripts', 'shoots', 'published'] as const
export type GoalKey = (typeof GOAL_KEYS)[number]
export const GOAL_MAX = 50
export const MAX_WINDOWS = 14
export const WINDOW_MINUTES = { min: 15, max: 480 } as const

const windowSchema = new Schema({
  kind: { type: String, enum: WINDOW_KINDS, required: true },
  /** 0 = Sunday ... 6 = Saturday (Israel). */
  weekday: { type: Number, min: 0, max: 6, required: true },
  /** Minutes after midnight, Israel time. */
  start: { type: Number, min: 0, max: 1439, required: true },
  minutes: { type: Number, min: WINDOW_MINUTES.min, max: WINDOW_MINUTES.max, default: 60 },
})

const goalField = { type: Number, min: 0, max: GOAL_MAX, default: 0 }

const weekNoteSchema = new Schema(
  {
    /** The Sunday of the week (YYYY-MM-DD). */
    week: { type: String, required: true },
    /** What got in the way, what helped, and what changes next week: the customer's own words. */
    note: { type: String, trim: true, maxlength: 1000, default: '' },
  },
  { _id: false },
)

const contentRoutineSchema = new Schema(
  {
    customerId: { type: Schema.Types.ObjectId, ref: 'Customer', required: true, unique: true },
    goal: { type: new Schema({ ideas: goalField, scripts: goalField, shoots: goalField, published: goalField }, { _id: false }), default: () => ({}) },
    windows: { type: [windowSchema], default: [] },
    /** The goal of every week since the routine began: a line for each week in which the goal changed (the Sunday). */
    goals: { type: [new Schema({ from: { type: String, required: true }, goal: { type: new Schema({ ideas: goalField, scripts: goalField, shoots: goalField, published: goalField }, { _id: false }), default: () => ({}) } }, { _id: false })], default: [] },
    notes: { type: [weekNoteSchema], default: [] },
    /** What the tool wrote last into each table of the lesson (content/lessonSheets.ts), by field id. */
    synced: { type: Schema.Types.Mixed, default: {} },
  },
  { timestamps: true, minimize: false },
)

export type ContentRoutineDoc = HydratedDocument<InferSchemaType<typeof contentRoutineSchema>>
export const ContentRoutine = model('ContentRoutine', contentRoutineSchema)

export async function deleteContentRoutine(customerId: Types.ObjectId): Promise<void> {
  await ContentRoutine.deleteMany({ customerId })
}
