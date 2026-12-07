import { Router } from 'express'
import { Types } from 'mongoose'
import { z } from 'zod'
import { currentMonth } from '../../game/business.ts'
import { crmMonths, israelDay } from '../../game/crm.ts'
import { earliestMonth, monthsFrom, sheetOf, sheetTotals, syncReports } from '../../game/finance.ts'
import { gameSummary } from '../../game/xp.ts'
import { parseBody } from '../../http.ts'
import {
  CRM_SOURCES,
  CrmLead,
  FINANCE_KINDS,
  FinanceSheet,
  MAX_OTHER_INCOMES,
  OtherIncome,
  MAX_DEBT_LEFT,
  MAX_DEBTS,
  MAX_FINANCE_LINES,
  MAX_FINANCE_MONTHS,
  MAX_MONTH_MONEY,
} from '../../models/Business.ts'
import { customerOf, planOf } from './shared.ts'

// The customer's finance table: lines of income and expenses, a column per month.
// The month totals go into the monthly business numbers (see game/finance.ts), so every screen reads one source.
export const financeRouter = Router()

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/
const TOO_MUCH_INCOME = 'יותר מ־5 מיליון ₪? בדקו שאין אפס מיותר'

const DAY = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/
/** The most sales the page lists: the newest ones. */
const MAX_SALES = 1500

type Sale = { id: string; kind: 'crm' | 'other'; leadId: string | null; on: string; amount: number; name: string; note: string; source: string }

/**
 * Every payment from the first month of the table on, newest first, with where it came from (Yarin, 7 Dec: "next to
 * every payment, where the lead came from"): the payments recorded on leads in the CRM, and the income from another
 * source.
 */
async function salesOf(customerId: Types.ObjectId, from: string): Promise<Sale[]> {
  const fromDay = `${from}-01`
  const [paid, other] = await Promise.all([
    CrmLead.aggregate<{ id: string; leadId: string; on: string; amount: number; name: string; note: string; source: string }>([
      { $match: { customerId, 'payments.on': { $gte: fromDay } } },
      { $unwind: '$payments' },
      { $match: { 'payments.on': { $gte: fromDay } } },
      { $sort: { 'payments.on': -1 } },
      { $limit: MAX_SALES },
      {
        $project: {
          _id: 0,
          id: { $toString: '$payments._id' },
          leadId: { $toString: '$_id' },
          on: '$payments.on',
          amount: '$payments.amount',
          name: '$name',
          note: '$want',
          source: '$source',
        },
      },
    ]),
    OtherIncome.find({ customerId, on: { $gte: fromDay } })
      .sort({ on: -1 })
      .limit(MAX_SALES)
      .lean(),
  ])
  const sales: Sale[] = [
    ...paid.map((p) => ({ ...p, kind: 'crm' as const })),
    ...other.map((o) => ({ id: String(o._id), kind: 'other' as const, leadId: null, on: o.on, amount: o.amount, name: '', note: o.note ?? '', source: o.source ?? 'other' })),
  ]
  return sales.sort((a, b) => b.on.localeCompare(a.on)).slice(0, MAX_SALES)
}

/**
 * The table, its months, and the money of each month from the CRM: the turnover of the deals closed in it and the
 * payments collected in it. Those stay apart from the income in the table (a deal can be paid over months).
 */
async function view(customerId: Types.ObjectId, withSales = true) {
  const [sheet, crm] = await Promise.all([sheetOf(customerId), crmMonths(customerId)])
  const months = monthsFrom(sheet.from)
  const crmByMonth = Object.fromEntries(
    months.flatMap((m) => {
      const c = crm.get(m)
      return c && (c.deals > 0 || c.collected > 0) ? [[m, { deals: c.deals, value: c.value, collected: c.collected }]] : []
    }),
  )
  // A save of the table does not need the list of sales: the page keeps the one it loaded.
  const sales = withSales ? await salesOf(customerId, sheet.from) : undefined
  return { sheet, months, current: currentMonth(), earliest: earliestMonth(), crm: crmByMonth, sales }
}

// ---------- Income from another source ----------

const incomeSchema = z.object({
  on: z.string().regex(DAY, 'תאריך לא תקין'),
  amount: z.number().min(1, 'סכום של שקל לפחות').max(MAX_MONTH_MONEY, TOO_MUCH_INCOME),
  note: z.string().trim().max(120, 'עד 120 תווים').default(''),
  source: z.enum(CRM_SOURCES).default('other'),
})

financeRouter.post('/finance/incomes', async (req, res) => {
  const body = parseBody(incomeSchema, req, res)
  if (!body) return
  const customer = customerOf(res)
  if (body.on > israelDay()) {
    res.status(400).json({ error: 'אפשר לרשום רק כסף שכבר נכנס', fields: { on: 'אפשר לרשום רק כסף שכבר נכנס' } })
    return
  }
  if (body.on < `${earliestMonth()}-01`) {
    res.status(400).json({ error: 'אפשר לרשום עד שלוש שנים אחורה', fields: { on: 'אפשר לרשום עד שלוש שנים אחורה' } })
    return
  }
  if ((await OtherIncome.countDocuments({ customerId: customer._id })) >= MAX_OTHER_INCOMES) {
    res.status(400).json({ error: `אפשר לרשום עד ${MAX_OTHER_INCOMES} הכנסות כאלה` })
    return
  }
  const income = await OtherIncome.create({ customerId: customer._id, ...body, amount: Math.round(body.amount * 100) / 100 })
  const sale: Sale = { id: String(income._id), kind: 'other', leadId: null, on: income.on, amount: income.amount, name: '', note: income.note ?? '', source: income.source ?? 'other' }
  res.status(201).json({ sale })
})

financeRouter.delete('/finance/incomes/:id', async (req, res) => {
  const id = String(req.params.id)
  if (!Types.ObjectId.isValid(id)) {
    res.status(404).json({ error: 'ההכנסה לא נמצאה' })
    return
  }
  const gone = await OtherIncome.findOneAndDelete({ _id: id, customerId: customerOf(res)._id })
  if (!gone) {
    res.status(404).json({ error: 'ההכנסה לא נמצאה' })
    return
  }
  res.json({ ok: true })
})

financeRouter.get('/finance', async (_req, res) => {
  res.json(await view(customerOf(res)._id))
})

const TOO_MUCH = 'יותר מ־5 מיליון ₪ בחודש? בדקו שאין אפס מיותר'
const value = z.number().min(-MAX_MONTH_MONEY, TOO_MUCH).max(MAX_MONTH_MONEY, TOO_MUCH).nullable()
const sheetUrl = z
  .string()
  .trim()
  .max(500, 'הקישור ארוך מדי')
  .refine((u) => u === '' || (/^https?:\/\/\S+$/i.test(u) && URL.canParse(u)), 'קישור שמתחיל ב־https://')

const sheetSchema = z
  .object({
    rev: z.number().int().min(0),
    from: z.string().regex(MONTH, 'חודש לא תקין'),
    lines: z
      .array(
        z.object({
          id: z.string().regex(/^[a-f\d]{24}$/i).optional(),
          kind: z.enum(FINANCE_KINDS),
          name: z.string().trim().max(60, 'השם ארוך מדי'),
          values: z.record(z.string().regex(MONTH), value).refine((v) => Object.keys(v).length <= MAX_FINANCE_MONTHS + 12, 'יותר מדי חודשים'),
        }),
      )
      .max(MAX_FINANCE_LINES, `עד ${MAX_FINANCE_LINES} שורות`),
    // The next three are optional: a page that does not send them (an older open tab) leaves them as they are.
    goals: z
      .record(z.string().regex(MONTH), z.number().min(0, 'יעד לא יכול להיות שלילי').max(MAX_MONTH_MONEY, TOO_MUCH))
      .refine((g) => Object.keys(g).length <= MAX_FINANCE_MONTHS + 12, 'יותר מדי יעדים')
      .optional(),
    sheetUrl: sheetUrl.optional(),
    debts: z
      .array(
        z.object({
          id: z.string().regex(/^[a-f\d]{24}$/i).optional(),
          name: z.string().trim().max(60, 'השם ארוך מדי'),
          left: z.number().min(0, 'סכום לא יכול להיות שלילי').max(MAX_DEBT_LEFT, 'הסכום גבוה מדי'),
          monthly: z.number().min(0, 'סכום לא יכול להיות שלילי').max(MAX_MONTH_MONEY, TOO_MUCH).nullable(),
        }),
      )
      .max(MAX_DEBTS, `עד ${MAX_DEBTS} חובות`)
      .optional(),
  })
  .refine((b) => b.from <= currentMonth() && b.from >= earliestMonth(), { message: 'הטבלה מתחילה עד שלוש שנים אחורה', path: ['from'] })

financeRouter.put('/finance', async (req, res) => {
  const body = parseBody(sheetSchema, req, res)
  if (!body) return
  const customer = customerOf(res)
  const months = new Set(monthsFrom(body.from))
  // Only the table's own months are kept; an empty cell has no key (empty is not zero).
  const lines = body.lines.map((line) => ({
    _id: line.id ? new Types.ObjectId(line.id) : new Types.ObjectId(),
    kind: line.kind,
    name: line.name,
    values: new Map(Object.entries(line.values).flatMap(([m, v]) => (v === null || !months.has(m) ? [] : [[m, Math.round(v * 100) / 100] as const]))),
  }))

  // Two open tabs cannot overwrite each other: the save names the version it started from.
  const set: Record<string, unknown> = { from: body.from, lines }
  if (body.goals) set.goals = new Map(Object.entries(body.goals).map(([m, v]) => [m, Math.round(v)]))
  if (body.sheetUrl !== undefined) set.sheetUrl = body.sheetUrl
  if (body.debts) {
    set.debts = body.debts.map((d) => ({
      _id: d.id ? new Types.ObjectId(d.id) : new Types.ObjectId(),
      name: d.name,
      left: Math.round(d.left),
      monthly: d.monthly === null ? null : Math.round(d.monthly),
    }))
  }
  const filter = { customerId: customer._id, rev: body.rev }
  const update = { $set: set, $inc: { rev: 1 } }
  let saved
  try {
    saved = await FinanceSheet.findOneAndUpdate(filter, update, { returnDocument: 'after', upsert: body.rev === 0, runValidators: true })
  } catch (err) {
    // A first save from two tabs at once: the second one finds the sheet already made.
    if ((err as { code?: number }).code !== 11000) throw err
  }
  if (!saved) {
    res.status(409).json({ error: 'הטבלה השתנתה בחלון אחר. טענו את הגרסה החדשה.', ...(await view(customer._id)) })
    return
  }

  const changed = await syncReports(customer._id, sheetTotals(saved.lines))
  res.json({ ...(await view(customer._id, false)), ...(changed ? { game: await gameSummary(customer, await planOf(customer)) } : {}) })
})
