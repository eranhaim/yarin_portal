import { Types } from 'mongoose'
import { FinanceSheet, MAX_FINANCE_MONTHS, type FinanceKind } from '../models/Business.ts'
import { BusinessReport } from '../models/Game.ts'
import { currentMonth, monthBefore } from './business.ts'

// The finance table and the monthly business numbers have ONE source for each number:
// - Income and expenses of a month: the finance table, when it has a value in that month. It writes the totals into
//   the month's report (BusinessReport), so the charts, the rank, the business file and Adi all keep reading one place.
//   The monthly form shows these two numbers but cannot change them; the customer changes them in the table.
// - When the table has no value in a month, the monthly form keeps them, as before.

export const monthAfter = (key: string) => {
  const [year, month] = key.split('-').map(Number) as [number, number]
  return month === 12 ? `${year + 1}-01` : `${year}-${String(month + 1).padStart(2, '0')}`
}

/** The month columns: from the first one to the current month. */
export function monthsFrom(from: string, to = currentMonth()): string[] {
  const months: string[] = []
  for (let m = from; m <= to && months.length < MAX_FINANCE_MONTHS; m = monthAfter(m)) months.push(m)
  return months
}

/** The earliest first column: three years back (36 columns with the current month). */
export function earliestMonth(now = currentMonth()): string {
  let m = now
  for (let i = 1; i < MAX_FINANCE_MONTHS; i++) m = monthBefore(m)
  return m
}

type Line = { kind: FinanceKind | string; values: Map<string, number> | Record<string, number> }

/** Expenses are fixed and variable together (they come off the profit). Debt repayments are apart (cash flow only). */
export type MonthTotals = { income: number | null; expenses: number | null; debt: number | null }

const entries = (values: Line['values']) => (values instanceof Map ? [...values.entries()] : Object.entries(values))

/** Income, expenses and debt repayments per month. A month that has no value in a kind stays null (unknown), not zero. */
export function sheetTotals(lines: Line[]): Map<string, MonthTotals> {
  const totals = new Map<string, MonthTotals>()
  for (const line of lines) {
    const field = line.kind === 'income' ? 'income' : line.kind === 'debt' ? 'debt' : 'expenses'
    for (const [month, value] of entries(line.values)) {
      if (typeof value !== 'number' || !Number.isFinite(value)) continue
      const t = totals.get(month) ?? { income: null, expenses: null, debt: null }
      t[field] = (t[field] ?? 0) + value
      totals.set(month, t)
    }
  }
  return totals
}

/** The goal of a month: the newest goal set in it or before it. Null when there is none (or it was set to zero). */
export function goalFor(goals: Map<string, number> | Record<string, number>, month: string): number | null {
  let key = ''
  for (const [m] of entries(goals)) if (m <= month && m > key) key = m
  const goal = key ? (goals instanceof Map ? goals.get(key) : goals[key]) : undefined
  return typeof goal === 'number' && goal > 0 ? goal : null
}

const money = (value: number) => Math.round(Math.max(0, value))

/**
 * Writes the table's totals into the monthly reports. Returns true when a report changed.
 * - A month with income in the table gets a report (made by the table when there is none).
 * - A month with expenses only changes the report that is there; it does not make one (the income is unknown).
 * - When the table lets go of a number, the last value stays in the report and the monthly form can change it again.
 *   A report that only the table made, with nothing else in it, goes away.
 */
export async function syncReports(customerId: Types.ObjectId, totals: Map<string, MonthTotals>): Promise<boolean> {
  const now = currentMonth()
  const reports = await BusinessReport.find({ customerId })
  const byMonth = new Map(reports.map((r) => [r.month, r]))
  const months = new Set([...totals.keys(), ...reports.filter((r) => r.sheet.length > 0).map((r) => r.month)])
  let changed = false

  for (const month of months) {
    if (month > now) continue
    const t = totals.get(month) ?? { income: null, expenses: null, debt: null }
    const report = byMonth.get(month)

    if (!report) {
      if (t.income === null) continue
      await BusinessReport.create({
        customerId,
        month,
        amount: money(t.income),
        expenses: t.expenses === null ? null : money(t.expenses),
        sheet: t.expenses === null ? ['revenue'] : ['revenue', 'expenses'],
        sheetOnly: true,
      })
      changed = true
      continue
    }

    const owned = new Set(report.sheet)
    const before = JSON.stringify([report.amount, report.expenses, [...owned].sort()])
    if (t.income !== null) {
      report.amount = money(t.income)
      owned.add('revenue')
    } else owned.delete('revenue')
    if (t.expenses !== null) {
      report.expenses = money(t.expenses)
      owned.add('expenses')
    } else owned.delete('expenses')

    const empty = report.leads == null && report.calls == null && report.deals == null && !report.note && !report.baseline
    if (owned.size === 0 && report.sheetOnly && empty) {
      await report.deleteOne()
      changed = true
      continue
    }
    if (owned.size === 0) report.sheetOnly = false
    report.sheet = [...owned].sort()
    if (JSON.stringify([report.amount, report.expenses, report.sheet]) !== before) {
      // Changed numbers are not checked anymore (PDF task 62).
      report.verifiedAt = null
      report.verifiedBy = ''
      await report.save()
      changed = true
    }
  }
  return changed
}

/**
 * `origin`: the row of the "money map" lesson that wrote the line or the debt ('' = the customer's own).
 * `lesson`: what the lesson holds in each month of the line, so the page can show which cells are the lesson's and
 * which the customer changed.
 */
export type SheetLineView = { id: string; kind: FinanceKind; name: string; values: Record<string, number>; origin: string; lesson?: Record<string, number>; cells?: CellsView }
/** Per month: who wrote the number ('lesson', 'customer', '' = not known) and when (ISO date). */
export type CellsView = Record<string, { s: string; at: string }>
/** The cells that the lesson wrote in a stored line, and who wrote each number and when. */
export const lessonCells = (line: { origin?: string | null; synced?: unknown; cells?: unknown }): { lesson?: Record<string, number>; cells?: CellsView } => {
  const values = (line.synced as { values?: Record<string, number> } | null | undefined)?.values
  const meta = Object.entries((line.cells as Record<string, { s?: string; at?: string }> | null | undefined) ?? {}).flatMap(([m, c]) => (c?.at ? [[m, { s: c.s ?? '', at: c.at }] as const] : []))
  return {
    ...(line.origin && values && Object.keys(values).length ? { lesson: { ...values } } : {}),
    ...(meta.length ? { cells: Object.fromEntries(meta) } : {}),
  }
}
export type DebtView = { id: string; name: string; left: number; monthly: number | null; origin: string }

/** The two lines of the starting table that hold the rough numbers of the monthly update. */
export const SEED_INCOME = 'הכנסות (מהעדכון החודשי)'
export const SEED_EXPENSES = 'הוצאות (מהעדכון החודשי)'
export type SheetView = {
  from: string
  rev: number
  lines: SheetLineView[]
  goals: Record<string, number>
  sheetUrl: string
  debts: DebtView[]
  saved: boolean
}

/**
 * The customer's table. Before the first save it is a starting table: their monthly reports are already in it
 * (one income line and one expense line), so nothing they reported is lost.
 */
export async function sheetOf(customerId: Types.ObjectId): Promise<SheetView> {
  const sheet = await FinanceSheet.findOne({ customerId })
  if (sheet) {
    return {
      from: sheet.from,
      rev: sheet.rev,
      saved: true,
      lines: sheet.lines.map((l) => ({ id: l._id.toString(), kind: l.kind as FinanceKind, name: l.name, values: Object.fromEntries(l.values ?? new Map()), origin: l.origin ?? '', ...lessonCells(l) })),
      goals: Object.fromEntries(sheet.goals ?? new Map()),
      sheetUrl: sheet.sheetUrl ?? '',
      debts: sheet.debts.map((d) => ({ id: d._id.toString(), name: d.name, left: d.left, monthly: d.monthly ?? null, origin: d.origin ?? '' })),
    }
  }

  const now = currentMonth()
  const reports = await BusinessReport.find({ customerId }).sort({ month: 1 })
  // Six columns at least; a year back at most, so the table opens readable.
  let from = now
  for (let i = 0; i < 5; i++) from = monthBefore(from)
  let yearBack = now
  for (let i = 0; i < 11; i++) yearBack = monthBefore(yearBack)
  const oldest = reports[0]?.month
  if (oldest && oldest < from) from = oldest < yearBack ? yearBack : oldest

  const income: Record<string, number> = {}
  const expenses: Record<string, number> = {}
  for (const r of reports) {
    if (r.month < from || r.month > now) continue
    income[r.month] = r.amount
    if (r.expenses != null) expenses[r.month] = r.expenses
  }
  const line = (kind: FinanceKind, name: string, values: Record<string, number> = {}): SheetLineView => ({ id: new Types.ObjectId().toString(), kind, name, values, origin: '' })
  const lines: SheetLineView[] = Object.keys(income).length
    ? [line('income', SEED_INCOME, income), line('income', 'מכירות'), line('fixed', 'שכירות'), line('fixed', 'כלים ותוכנות'), line('expense', SEED_EXPENSES, expenses), line('expense', 'פרסום ושיווק')]
    : [line('income', 'מכירות'), line('income', 'שירותים'), line('fixed', 'שכירות'), line('fixed', 'כלים ותוכנות'), line('expense', 'פרסום ושיווק'), line('expense', 'ספקים וחומרים')]
  return { from, rev: 0, saved: false, lines, goals: {}, sheetUrl: '', debts: [] }
}
