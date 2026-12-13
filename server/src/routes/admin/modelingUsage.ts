import { Router } from 'express'
import { isValidObjectId, type Types } from 'mongoose'
import { z } from 'zod'
import { modelingLimits, MODELING_MONTHLY, monthKey, setCustomerLimit, setMonthlyLimit } from '../../content/modelingUsage.ts'
import { env } from '../../env.ts'
import { parseBody } from '../../http.ts'
import { Customer } from '../../models/Customer.ts'
import { ModelingCall, ModelingMonth } from '../../models/ModelingUsage.ts'

// The cost of "דוגמנות סרטון" for the team (Stage 3): what the customers used in a month, the estimated price of
// the requests to the model, and the monthly limit. Only names of customers are sent: no phone, email or chat id.
// The prices are an estimate from list prices, never a bill.
export const modelingUsageRouter = Router()

const MONTHS_BACK = 12

const monthSchema = z.object({ month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).optional() })

/** The last `count` months, the newest first (YYYY-MM). */
function lastMonths(count: number): string[] {
  const [y, m] = monthKey().split('-').map(Number) as [number, number]
  return Array.from({ length: count }, (_, i) => {
    const index = y * 12 + (m - 1) - i
    return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}`
  })
}

type CallSum = { calls: number; inputTokens: number; outputTokens: number; cacheTokens: number; costUsd: number; unpriced: number }
const SUMS = {
  calls: { $sum: 1 },
  inputTokens: { $sum: '$inputTokens' },
  outputTokens: { $sum: '$outputTokens' },
  cacheTokens: { $sum: { $add: ['$cacheReadTokens', '$cacheWriteTokens'] } },
  costUsd: { $sum: '$costUsd' },
  unpriced: { $sum: { $cond: ['$priced', 0, 1] } },
}
const NONE: CallSum = { calls: 0, inputTokens: 0, outputTokens: 0, cacheTokens: 0, costUsd: 0, unpriced: 0 }
const money = (usd: number) => Math.round(usd * 10_000) / 10_000
const sumOf = (s: CallSum | undefined) => {
  const v = s ?? NONE
  return { calls: v.calls, inputTokens: v.inputTokens, outputTokens: v.outputTokens, cacheTokens: v.cacheTokens, costUsd: money(v.costUsd), unpriced: v.unpriced }
}

modelingUsageRouter.get('/modeling-usage', async (req, res) => {
  const parsed = monthSchema.safeParse(req.query)
  if (!parsed.success) {
    res.status(400).json({ error: 'חודש לא תקין' })
    return
  }
  const months = lastMonths(MONTHS_BACK)
  const month = parsed.data.month ?? months[0]!
  const [limits, customers, perCustomer, counts, perMonth, monthCounts] = await Promise.all([
    modelingLimits(),
    Customer.find({}, { name: 1, active: 1 }).sort({ name: 1 }).lean(),
    ModelingCall.aggregate<CallSum & { _id: Types.ObjectId; lastAt: Date }>([{ $match: { month } }, { $group: { _id: '$customerId', ...SUMS, lastAt: { $max: '$at' } } }]),
    ModelingMonth.find({ month }, { customerId: 1, count: 1 }).lean(),
    ModelingCall.aggregate<CallSum & { _id: string }>([{ $match: { month: { $in: months } } }, { $group: { _id: '$month', ...SUMS } }]),
    ModelingMonth.aggregate<{ _id: string; analyses: number; customers: number }>([
      { $match: { month: { $in: months }, count: { $gt: 0 } } },
      { $group: { _id: '$month', analyses: { $sum: '$count' }, customers: { $sum: 1 } } },
    ]),
  ])

  const callsBy = new Map(perCustomer.map((c) => [c._id.toString(), c]))
  const countBy = new Map(counts.map((c) => [c.customerId.toString(), c.count]))
  const known = new Set(customers.map((c) => c._id.toString()))
  const rowOf = (id: string, name: string, active: boolean, deleted: boolean) => ({
    customerId: id,
    name,
    active,
    deleted,
    analyses: countBy.get(id) ?? 0,
    ...sumOf(callsBy.get(id)),
    lastAt: callsBy.get(id)?.lastAt ?? null,
    limit: limits.overrides[id] ?? limits.monthly,
    /** The customer's own limit; null = the limit of everyone. */
    override: limits.overrides[id] ?? null,
  })
  const rows = customers.map((c) => rowOf(c._id.toString(), c.name, c.active !== false, false))
  // Cost lines of a customer who was deleted stay in the month's total, without a name.
  for (const id of callsBy.keys()) if (!known.has(id)) rows.push(rowOf(id, 'לקוח שנמחק', false, true))

  const total = rows.reduce(
    (t, r) => ({
      analyses: t.analyses + r.analyses,
      calls: t.calls + r.calls,
      inputTokens: t.inputTokens + r.inputTokens,
      outputTokens: t.outputTokens + r.outputTokens,
      cacheTokens: t.cacheTokens + r.cacheTokens,
      costUsd: t.costUsd + r.costUsd,
      unpriced: t.unpriced + r.unpriced,
      customers: t.customers + (r.analyses > 0 || r.calls > 0 ? 1 : 0),
    }),
    { analyses: 0, calls: 0, inputTokens: 0, outputTokens: 0, cacheTokens: 0, costUsd: 0, unpriced: 0, customers: 0 },
  )

  const sumByMonth = new Map(perMonth.map((m) => [m._id, m]))
  const countByMonth = new Map(monthCounts.map((m) => [m._id, m]))
  res.json({
    month,
    months: months.map((key) => ({ month: key, analyses: countByMonth.get(key)?.analyses ?? 0, customers: countByMonth.get(key)?.customers ?? 0, ...sumOf(sumByMonth.get(key)) })),
    totals: { ...total, costUsd: money(total.costUsd) },
    rows,
    limit: { monthly: limits.monthly, ...MODELING_MONTHLY },
    model: env.AI_MODEL,
  })
})

const limitSchema = z.object({
  monthly: z.number({ error: 'כתבו מספר' }).int('מספר שלם בלבד').min(MODELING_MONTHLY.min, `לפחות ${MODELING_MONTHLY.min}`).max(MODELING_MONTHLY.max, `עד ${MODELING_MONTHLY.max}`),
})

/** The monthly limit of everyone. */
modelingUsageRouter.put('/modeling-usage/limit', async (req, res) => {
  const body = parseBody(limitSchema, req, res)
  if (!body) return
  await setMonthlyLimit(body.monthly)
  res.json({ ok: true, monthly: body.monthly })
})

const customerLimitSchema = z.object({ monthly: limitSchema.shape.monthly.nullable() })

/** A limit for one customer; null takes the customer back to the limit of everyone. */
modelingUsageRouter.put('/modeling-usage/limit/:customerId', async (req, res) => {
  const body = parseBody(customerLimitSchema, req, res)
  if (!body) return
  const id = req.params.customerId
  if (!isValidObjectId(id) || !(await Customer.exists({ _id: id }))) {
    res.status(404).json({ error: 'הלקוח לא נמצא' })
    return
  }
  await setCustomerLimit(id, body.monthly)
  res.json({ ok: true, override: body.monthly })
})
