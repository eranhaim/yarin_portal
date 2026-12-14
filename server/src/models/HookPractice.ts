import { model, Schema, type HydratedDocument, type InferSchemaType, type Types } from 'mongoose'

// The hook-warehouse practice of lesson 12 (Yarin's 12/10 list, item 14). The customer's scripts (lesson 10) and hooks
// (lesson 11) come by themselves; for each script the customer picks three templates of the warehouse, writes three
// openings and chooses the final hook. This document keeps that work, script by script.

export const PRACTICE_OPTIONS = 3
export const PRACTICE_SCRIPTS = 10

const optionSchema = new Schema(
  {
    /** The hook template of the method library that the opening is built on (null = not picked yet). */
    templateId: { type: Schema.Types.ObjectId, default: null },
    /** The names as they were when it was picked, so the practice reads the same after the library changes. */
    family: { type: String, trim: true, maxlength: 120, default: '' },
    template: { type: String, trim: true, maxlength: 400, default: '' },
    /** The customer's own opening. */
    text: { type: String, trim: true, maxlength: 300, default: '' },
    /** What the viewer expects to get after this opening. */
    expect: { type: String, trim: true, maxlength: 300, default: '' },
  },
  { _id: false },
)

const entrySchema = new Schema(
  {
    /** The script it belongs to: "row:<n>" (a row of the scripts table of lesson 10) or "item:<id>" (a content card). */
    key: { type: String, required: true, maxlength: 40 },
    options: { type: [optionSchema], default: [] },
    /** The index of the chosen opening (null = not chosen yet). */
    chosen: { type: Number, min: 0, max: PRACTICE_OPTIONS - 1, default: null },
    why: { type: String, trim: true, maxlength: 400, default: '' },
    /** When the chosen hook went into the script in content management, and what it was. */
    appliedAt: { type: Date, default: null },
    appliedHook: { type: String, trim: true, maxlength: 300, default: '' },
    /** The content card that the practice created or updated for this script. */
    itemId: { type: Schema.Types.ObjectId, default: null },
  },
  { _id: false },
)

const hookPracticeSchema = new Schema(
  {
    customerId: { type: Schema.Types.ObjectId, ref: 'Customer', required: true, unique: true },
    entries: { type: [entrySchema], default: [] },
    /** What the tool wrote last into each table of the lesson (content/lessonSheets.ts), by field id. */
    synced: { type: Schema.Types.Mixed, default: {} },
  },
  { timestamps: true, minimize: false },
)

export type HookPracticeDoc = HydratedDocument<InferSchemaType<typeof hookPracticeSchema>>
export const HookPractice = model('HookPractice', hookPracticeSchema)

export async function deleteHookPractice(customerId: Types.ObjectId): Promise<void> {
  await HookPractice.deleteMany({ customerId })
}
