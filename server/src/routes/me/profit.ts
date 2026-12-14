import { Router } from 'express'
import { z } from 'zod'
import { profitOf, VAT_RATE } from '../../game/profit.ts'
import { profitSources } from '../../game/profitSources.ts'
import { parseBody } from '../../http.ts'
import { MAX_DEAL_MONEY, MAX_PROFIT_COSTS, PROFIT_KINDS, ProfitPlan, profitInputOf, toProfitPlanView, VAT_STATUSES } from '../../models/ProfitPlan.ts'
import { customerOf, planOf } from './shared.ts'

// The profit calculator (Yarin, 10 Dec, item 6): the customer's saved numbers, what they already entered elsewhere
// in the portal (lessons, CRM, finance table), and the save. The math runs on the page as they type; the server
// keeps what they typed and sends the same results back.
export const profitRouter = Router()

const DAY = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/
const TOO_MUCH = 'יותר מ־5 מיליון ₪? בדקו שאין אפס מיותר'
const money = z.number().min(0, 'סכום לא יכול להיות שלילי').max(MAX_DEAL_MONEY, TOO_MUCH).nullable()

const profitSchema = z
  .object({
    kind: z.enum(PROFIT_KINDS),
    vat: z.enum(VAT_STATUSES),
    name: z.string().trim().max(120, 'עד 120 תווים'),
    price: money,
    priceWithVat: z.boolean(),
    costs: z
      .array(
        z.object({
          name: z.string().trim().max(60, 'עד 60 תווים'),
          amount: z.number().min(0, 'סכום לא יכול להיות שלילי').max(MAX_DEAL_MONEY, TOO_MUCH),
          unit: z.enum(['ils', 'percent']),
          withVat: z.boolean(),
        }),
      )
      .max(MAX_PROFIT_COSTS, `עד ${MAX_PROFIT_COSTS} שורות הוצאה`),
    hours: z.number().min(0).max(10_000, 'מספר השעות גבוה מדי').nullable(),
    monthIncome: money,
    monthDeals: z.number().int('מספר שלם').min(0).max(100_000, 'המספר גבוה מדי').nullable(),
    fixedMonthly: money,
    addon: z.object({
      on: z.boolean(),
      name: z.string().trim().max(120, 'עד 120 תווים'),
      price: money,
      cost: money,
      costWithVat: z.boolean(),
      take: z.number().min(0).max(100),
    }),
    decision: z.string().trim().max(1000, 'עד 1,000 תווים'),
    nextStep: z.string().trim().max(300, 'עד 300 תווים'),
    nextOn: z.string().regex(DAY, 'תאריך לא תקין').nullable(),
    nextDone: z.boolean().default(false),
  })
  .refine((b) => b.costs.every((c) => c.unit !== 'percent' || c.amount <= 100), { message: 'אחוז עד 100', path: ['costs'] })

profitRouter.get('/profit', async (_req, res) => {
  const customer = customerOf(res)
  const [saved, sources] = await Promise.all([ProfitPlan.findOne({ customerId: customer._id }), planOf(customer).then((plan) => profitSources(customer, plan))])
  res.json({ plan: saved ? toProfitPlanView(saved) : null, result: saved ? profitOf(profitInputOf(saved)) : null, sources, vatRate: VAT_RATE })
})

profitRouter.put('/profit', async (req, res) => {
  const body = parseBody(profitSchema, req, res)
  if (!body) return
  const customer = customerOf(res)
  const saved = await ProfitPlan.findOneAndUpdate({ customerId: customer._id }, { $set: body }, { returnDocument: 'after', upsert: true, runValidators: true, setDefaultsOnInsert: true })
  res.json({ plan: toProfitPlanView(saved), result: profitOf(profitInputOf(saved)) })
})

/** Starts the calculator over. The lessons, the CRM and the finance table stay as they are. */
profitRouter.delete('/profit', async (_req, res) => {
  await ProfitPlan.deleteOne({ customerId: customerOf(res)._id })
  res.status(204).end()
})
