import { model, Schema, type HydratedDocument, type InferSchemaType, type Types } from 'mongoose'

// "What works for me" (learning from content performance): the comparison itself is counted on every read from the
// customer's own posts (content/performance.ts) and is never stored. This document holds only the optional AI
// summary of that comparison, the state of the numbers it was written from, and what each run cost.

const stepSchema = new Schema(
  {
    title: { type: String, trim: true, maxlength: 160, default: '' },
    why: { type: String, trim: true, maxlength: 400, default: '' },
  },
  { _id: false },
)

const runSchema = new Schema(
  {
    at: { type: Date, default: () => new Date() },
    /** The requests to the model that the run made (no words of the customer: only tokens and an estimated price). */
    model: { type: String, default: '' },
    inputTokens: { type: Number, default: 0 },
    outputTokens: { type: Number, default: 0 },
    costUsd: { type: Number, default: 0 },
  },
  { _id: false },
)

const contentLearningSchema = new Schema(
  {
    customerId: { type: Schema.Types.ObjectId, ref: 'Customer', required: true, unique: true },
    summary: {
      type: new Schema(
        {
          headline: { type: String, trim: true, maxlength: 300, default: '' },
          working: { type: [{ type: String, trim: true, maxlength: 400 }], default: [] },
          next: { type: [stepSchema], default: [] },
          watch: { type: String, trim: true, maxlength: 400, default: '' },
        },
        { _id: false },
      ),
      default: null,
    },
    /** When the summary was written, and the state of the numbers then (a new state = the summary is old). */
    summaryAt: { type: Date, default: null },
    basis: { type: String, default: '' },
    /** How many posts with numbers the summary read. */
    measured: { type: Number, default: 0 },
    runs: { type: [runSchema], default: [] },
  },
  { timestamps: true },
)

export type ContentLearningDoc = HydratedDocument<InferSchemaType<typeof contentLearningSchema>>
export const ContentLearning = model('ContentLearning', contentLearningSchema)

/** Removes a deleted customer's summary. */
export async function deleteContentLearning(customerId: Types.ObjectId): Promise<void> {
  await ContentLearning.deleteMany({ customerId })
}
