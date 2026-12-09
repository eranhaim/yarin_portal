import { model, Schema, type HydratedDocument, type InferSchemaType } from 'mongoose'

// Content ideas that the system prepared for one customer from their own material (Yarin, item 7: "the system pulls
// from the avatar and 'who am I' and gives examples by itself; I don't want him to open anything"). One document per
// customer: the ideas wait here until the customer adds them to the bank or says "not for me". The `basis` is a
// fingerprint of the material, so new material brings new ideas without a button.

export const SUGGESTION_SOURCES = ['avatar', 'me', 'offer'] as const
export type SuggestionSource = (typeof SUGGESTION_SOURCES)[number]

/** The most ideas that wait at one time; the oldest go first. */
export const MAX_SUGGESTIONS = 24

const ideaSchema = new Schema(
  {
    title: { type: String, trim: true, maxlength: 120, required: true },
    why: { type: String, trim: true, maxlength: 300, default: '' },
    /** The AI's answers to the three relevance questions ('' = the idea does not do it). */
    fit: {
      trust: { type: String, trim: true, maxlength: 160, default: '' },
      connect: { type: String, trim: true, maxlength: 160, default: '' },
      share: { type: String, trim: true, maxlength: 160, default: '' },
    },
    /** The customer's own fact that the idea came from. */
    source: {
      kind: { type: String, enum: SUGGESTION_SOURCES, required: true },
      label: { type: String, trim: true, maxlength: 120, default: '' },
      text: { type: String, trim: true, maxlength: 600, default: '' },
    },
  },
  { _id: false, timestamps: { createdAt: true, updatedAt: false } },
)

const ideaSuggestionSchema = new Schema(
  {
    customerId: { type: Schema.Types.ObjectId, ref: 'Customer', required: true, unique: true },
    ideas: { type: [ideaSchema], default: [] },
    /** The fingerprint of the material that the last run read. */
    basis: { type: String, default: '' },
    status: { type: String, enum: ['idle', 'working', 'failed'], default: 'idle' },
    error: { type: String, default: '' },
    startedAt: { type: Date, default: null },
    readyAt: { type: Date, default: null },
    /** The idea keys that the customer said "not for me" to: they do not come back. */
    dismissed: { type: [String], default: [] },
  },
  { timestamps: true },
)

export type IdeaSuggestionDoc = HydratedDocument<InferSchemaType<typeof ideaSuggestionSchema>>
export const IdeaSuggestion = model('IdeaSuggestion', ideaSuggestionSchema)
