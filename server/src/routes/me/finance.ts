import { Router } from 'express'
import { Types } from 'mongoose'
import { z } from 'zod'
import { currentMonth } from '../../game/business.ts'
import { earliestMonth, monthsFrom, sheetOf, sheetTotals, syncReports } from '../../game/finance.ts'
import { gameSummary } from '../../game/xp.ts'
import { parseBody } from '../../http.ts'
import { FINANCE_KINDS, FinanceSheet, MAX_FINANCE_LINES, MAX_FINANCE_MONTHS } from '../../models/Business.ts'
import { customerOf, planOf } from './shared.ts'

// The customer's finance table: lines of income and expenses, a column per month.
// The month totals go into the monthly business numbers (see game/finance.ts), so every screen reads one source.
export const financeRouter = Router()

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/

async function view(customerId: Types.ObjectId) {
  const sheet = await sheetOf(customerId)
  return { sheet, months: monthsFrom(sheet.from), current: currentMonth(), earliest: earliestMonth() }
}

financeRouter.get('/finance', async (_req, res) => {
  res.json(await view(customerOf(res)._id))
})

const value = z.number().min(-100_000_000, 'הסכום גבוה מדי').max(100_000_000, 'הסכום גבוה מדי').nullable()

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
  const filter = { customerId: customer._id, rev: body.rev }
  const update = { $set: { from: body.from, lines }, $inc: { rev: 1 } }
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
  res.json({ ...(await view(customer._id)), ...(changed ? { game: await gameSummary(customer, await planOf(customer)) } : {}) })
})
