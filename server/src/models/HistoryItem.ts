import { model, Schema, type HydratedDocument, type InferSchemaType } from 'mongoose'

// "ייבוא היסטוריית לקוחות קיימים" (PDF task 70): what Yarin and Oran wrote about a customer before the portal —
// meeting summaries, feedback, decisions, progress and notes — brought into the customer's file. The team pastes
// the text, uploads files (Word, PDF, text) or gives a Google Docs link, checks the items, and saves them.
// Files that should stay files (a logo, a price list) go to "מסמכי העסק" (models/BusinessDoc.ts).
//
// shared: the customer sees the item in the notebook ("מהתיק הקודם"). aiUse: the coaches, Adi and the work check
// may read it (ai/businessFile.ts). One import keeps one importId, so the team can take a whole import back.

export const HISTORY_KINDS = ['meeting', 'feedback', 'decision', 'progress', 'note'] as const
export type HistoryKind = (typeof HISTORY_KINDS)[number]
export const HISTORY_SOURCES = ['paste', 'file', 'link', 'mixed'] as const

export const MAX_HISTORY_TEXT = 20_000
/** How many history items one customer can keep. */
export const MAX_HISTORY_ITEMS = 1000

const historyItemSchema = new Schema(
  {
    customerId: { type: Schema.Types.ObjectId, ref: 'Customer', required: true },
    importId: { type: Schema.Types.ObjectId, required: true },
    kind: { type: String, enum: HISTORY_KINDS, required: true },
    /** The day it happened (noon UTC), or null when the old text does not say. */
    at: { type: Date, default: null },
    title: { type: String, required: true, trim: true, maxlength: 200 },
    text: { type: String, required: true, trim: true, maxlength: MAX_HISTORY_TEXT },
    /** Where the import came from: pasted text, files, a Google Docs link, or more than one of these. */
    source: { type: String, enum: HISTORY_SOURCES, default: 'paste' },
    /** The file names and documents of the import (for the team). */
    sourceName: { type: String, default: '', maxlength: 300 },
    shared: { type: Boolean, default: false },
    aiUse: { type: Boolean, default: true },
    by: { type: String, default: '', maxlength: 120 },
  },
  { timestamps: true },
)
historyItemSchema.index({ customerId: 1, at: -1 })
historyItemSchema.index({ customerId: 1, importId: 1 })

export type HistoryItemDoc = HydratedDocument<InferSchemaType<typeof historyItemSchema>>
export const HistoryItem = model('HistoryItem', historyItemSchema)
