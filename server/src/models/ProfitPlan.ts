import { model, Schema, type HydratedDocument, type InferSchemaType } from 'mongoose'
import type { ProfitInput } from '../game/profit.ts'

// The customer's profit calculator (Yarin, 10 Dec, item 6): the product or service, its price, the direct costs of
// one deal, the average deal, a complementary service, and the business decision they wrote at the end.
// One per customer. It holds what the customer typed; the results are computed (game/profit.ts), never stored.

const DAY = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/

export const PROFIT_KINDS = ['service', 'digital', 'physical'] as const
export const VAT_STATUSES = ['licensed', 'exempt'] as const
export const MAX_PROFIT_COSTS = 20
/** The largest price or cost of one deal. */
export const MAX_DEAL_MONEY = 5_000_000

const costSchema = new Schema(
  {
    name: { type: String, trim: true, maxlength: 60, default: '' },
    amount: { type: Number, min: 0, max: MAX_DEAL_MONEY, default: 0 },
    unit: { type: String, enum: ['ils', 'percent'], default: 'ils' },
    withVat: { type: Boolean, default: true },
  },
  { _id: false },
)

const addonSchema = new Schema(
  {
    on: { type: Boolean, default: false },
    name: { type: String, trim: true, maxlength: 120, default: '' },
    price: { type: Number, min: 0, max: MAX_DEAL_MONEY, default: null },
    cost: { type: Number, min: 0, max: MAX_DEAL_MONEY, default: null },
    costWithVat: { type: Boolean, default: true },
    take: { type: Number, min: 0, max: 100, default: 30 },
  },
  { _id: false },
)

const profitPlanSchema = new Schema(
  {
    customerId: { type: Schema.Types.ObjectId, ref: 'Customer', required: true, unique: true },
    kind: { type: String, enum: PROFIT_KINDS, default: 'service' },
    vat: { type: String, enum: VAT_STATUSES, default: 'licensed' },
    name: { type: String, trim: true, maxlength: 120, default: '' },
    price: { type: Number, min: 0, max: MAX_DEAL_MONEY, default: null },
    priceWithVat: { type: Boolean, default: true },
    costs: { type: [costSchema], default: [] },
    hours: { type: Number, min: 0, max: 10_000, default: null },
    monthIncome: { type: Number, min: 0, max: MAX_DEAL_MONEY, default: null },
    monthDeals: { type: Number, min: 0, max: 100_000, default: null },
    fixedMonthly: { type: Number, min: 0, max: MAX_DEAL_MONEY, default: null },
    addon: { type: addonSchema, default: () => ({}) },
    /** The business decision the customer wrote at the end of the lesson, the next step and its day. */
    decision: { type: String, trim: true, maxlength: 1000, default: '' },
    nextStep: { type: String, trim: true, maxlength: 300, default: '' },
    nextOn: { type: String, match: DAY, default: null },
    /** The customer marked the next step as done: it leaves their task list. */
    nextDone: { type: Boolean, default: false },
  },
  { timestamps: true },
)

export type ProfitPlanDoc = HydratedDocument<InferSchemaType<typeof profitPlanSchema>>
export const ProfitPlan = model('ProfitPlan', profitPlanSchema)

/** What the customer typed, as the calculator reads it. */
export function profitInputOf(p: ProfitPlanDoc): ProfitInput {
  return {
    kind: p.kind as ProfitInput['kind'],
    vat: p.vat as ProfitInput['vat'],
    name: p.name,
    price: p.price ?? null,
    priceWithVat: p.priceWithVat,
    costs: p.costs.map((c) => ({ name: c.name, amount: c.amount, unit: c.unit as 'ils' | 'percent', withVat: c.withVat })),
    hours: p.hours ?? null,
    monthIncome: p.monthIncome ?? null,
    monthDeals: p.monthDeals ?? null,
    fixedMonthly: p.fixedMonthly ?? null,
    addon: {
      on: Boolean(p.addon?.on),
      name: p.addon?.name ?? '',
      price: p.addon?.price ?? null,
      cost: p.addon?.cost ?? null,
      costWithVat: p.addon?.costWithVat ?? true,
      take: p.addon?.take ?? 30,
    },
  }
}

export function toProfitPlanView(p: ProfitPlanDoc) {
  return { ...profitInputOf(p), decision: p.decision, nextStep: p.nextStep, nextOn: p.nextOn ?? null, nextDone: Boolean(p.nextDone), savedAt: p.updatedAt }
}
