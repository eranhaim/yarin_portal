import { model, Schema, type Types } from 'mongoose'

// The use of "דוגמנות סרטון" (Stage 3 of the plan): how many analyses a customer started in a month (for the monthly
// limit), and what every request to the model cost (for the team's cost view). No words of the customer are kept
// here: only counts, tokens and an estimated price.

/** One line per customer per month (Israel time, YYYY-MM): the analyses that started in it. */
const modelingMonthSchema = new Schema({
  customerId: { type: Schema.Types.ObjectId, ref: 'Customer', required: true },
  month: { type: String, required: true },
  count: { type: Number, default: 0 },
})
modelingMonthSchema.index({ customerId: 1, month: 1 }, { unique: true })
modelingMonthSchema.index({ month: 1 })

export const ModelingMonth = model('ModelingMonth', modelingMonthSchema)

export const MODELING_CALL_KINDS = ['analysis', 'retry', 'other'] as const
export type ModelingCallKind = (typeof MODELING_CALL_KINDS)[number]

/** One request to the model that a modeling made. */
const modelingCallSchema = new Schema({
  customerId: { type: Schema.Types.ObjectId, ref: 'Customer', required: true },
  month: { type: String, required: true },
  at: { type: Date, default: () => new Date() },
  /** What started it: a new analysis, a second try of a failed one, or another step of the modeling. */
  kind: { type: String, enum: MODELING_CALL_KINDS, default: 'analysis' },
  model: { type: String, default: '' },
  inputTokens: { type: Number, default: 0 },
  outputTokens: { type: Number, default: 0 },
  cacheReadTokens: { type: Number, default: 0 },
  cacheWriteTokens: { type: Number, default: 0 },
  /** An estimate from the list prices (USD), never a bill. */
  costUsd: { type: Number, default: 0 },
  /** False when the model had no known price and the default model's price was used. */
  priced: { type: Boolean, default: true },
})
modelingCallSchema.index({ month: 1, customerId: 1 })
modelingCallSchema.index({ customerId: 1, at: -1 })

export const ModelingCall = model('ModelingCall', modelingCallSchema)

/** Removes a deleted customer's monthly counts. The cost lines stay (they hold no personal data, and the totals of a month must not change). */
export async function deleteModelingMonths(customerId: Types.ObjectId): Promise<void> {
  await ModelingMonth.deleteMany({ customerId })
}
