import type { Types } from 'mongoose'
import { CrmLead, FinanceSheet, OtherIncome, SalesPlan } from '../models/Business.ts'
import type { CustomerDoc } from '../models/Customer.ts'
import { WorksheetResponse } from '../models/Game.ts'
import { learnerTasks, type PlanDoc } from '../models/Plan.ts'
import { currentMonth, monthBefore } from './business.ts'
import type { Worksheet, WorksheetAnswers, WorksheetField } from './content.ts'
import { israelDay } from './crm.ts'
import { ProfitPlan, profitInputOf } from '../models/ProfitPlan.ts'
import { firstAmount, profitOf } from './profit.ts'

// What the customer already entered that the profit calculator can use (Yarin, item 6: "if the customer already
// entered the product, the price and the expenses, the system pulls the data"): their lesson answers, the deals and
// payments of the CRM, the sales goal and the finance table. Nothing here is guessed: every value names its source,
// and the customer chooses what to use.

export type ProfitSources = {
  /** What they wrote about the product and its price, in their own words. */
  products: { text: string; amount: number | null; from: string }[]
  /** Expense lines they wrote in a lesson. 'deal': for one order. 'month': a monthly expense. */
  costs: { name: string; amount: number; per: 'deal' | 'month'; from: string }[]
  /** What they wrote about their average deal. */
  aov: { text: string; from: string } | null
  /** The deals closed in the CRM in the last 90 days, and the average deal of the saved sales goal. */
  crm: { deals: number; value: number; average: number | null; goalDeal: number | null }
  /** The last month that ended: the money that came in and the number of payments (CRM and other income). */
  lastMonth: { month: string; income: number; payments: number; deals: number; dealsValue: number }
  /** The same month in the finance table. null: the table has no numbers for it. */
  finance: { month: string; income: number | null; fixed: number | null; variable: number | null; lines: { name: string; amount: number; kind: 'fixed' | 'expense' }[] } | null
}

const PRODUCT_IDS = new Set(['best_product', 'prices_charged', 'what_you_sell'])
const COST_TABLE_IDS: Record<string, 'deal' | 'month'> = { unit_costs: 'deal', business_expenses: 'month' }
const AOV_IDS = new Set(['current_aov'])

const textOf = (value: WorksheetAnswers[string] | undefined) => (typeof value === 'string' ? value.trim() : '')
const clip = (text: string, max = 240) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text)

/** A cell of a table as a ₪ amount: "1,200 ₪" gives 1200, "0" gives 0, words give null. */
function cellAmount(cell: unknown): number | null {
  const text = String(cell ?? '').replace(/[₪\s,]|ש["״']?ח/g, '')
  if (!/^\d+(\.\d+)?$/.test(text)) return firstAmount(String(cell ?? ''))
  return Number(text)
}

/** The rows of a costs table: the first column is the name; the amount is in the column whose title says "סכום". */
function costRows(field: WorksheetField, value: WorksheetAnswers[string] | undefined, per: 'deal' | 'month', from: string): ProfitSources['costs'] {
  if (!Array.isArray(value)) return []
  const amountAt = Math.max(1, field.columns.findIndex((c) => /סכום|עלות|מחיר/.test(c)))
  return value.flatMap((row) => {
    if (!Array.isArray(row)) return []
    const name = String(row[0] ?? '').trim()
    const amount = cellAmount(row[amountAt])
    return name && amount !== null && amount > 0 ? [{ name: name.slice(0, 60), amount, per, from }] : []
  })
}

async function lessonFacts(customer: CustomerDoc, plan: PlanDoc | null): Promise<Pick<ProfitSources, 'products' | 'costs' | 'aov'>> {
  const out: Pick<ProfitSources, 'products' | 'costs' | 'aov'> = { products: [], costs: [], aov: null }
  if (!plan) return out
  const tasks = learnerTasks(plan, customer).filter((t) => (t.worksheet as Worksheet | null)?.sections?.length)
  if (tasks.length === 0) return out
  const responses = await WorksheetResponse.find({ customerId: customer._id, taskId: { $in: tasks.map((t) => t._id as Types.ObjectId) } }).select('taskId answers')
  const byTask = new Map(responses.map((r) => [r.taskId.toString(), (r.answers ?? {}) as WorksheetAnswers]))
  for (const task of tasks) {
    const answers = byTask.get(task._id.toString())
    if (!answers) continue
    for (const section of (task.worksheet as Worksheet).sections) {
      for (const field of section.fields) {
        const value = answers[field.id]
        if (PRODUCT_IDS.has(field.id)) {
          const text = textOf(value)
          if (text) out.products.push({ text: clip(text), amount: firstAmount(text), from: task.title })
        } else if (AOV_IDS.has(field.id)) {
          const text = textOf(value)
          if (text) out.aov = { text: clip(text), from: task.title }
        } else if (field.type === 'table' && field.id in COST_TABLE_IDS) {
          out.costs.push(...costRows(field, value, COST_TABLE_IDS[field.id]!, task.title))
        }
      }
    }
  }
  out.products = out.products.slice(0, 4)
  out.costs = out.costs.slice(0, 24)
  return out
}

export async function profitSources(customer: CustomerDoc, plan: PlanDoc | null): Promise<ProfitSources> {
  const customerId = customer._id
  const month = monthBefore(currentMonth())
  const from90 = israelDay(new Date(Date.now() - 90 * 86_400_000))
  const inMonth = { $gte: `${month}-01`, $lte: `${month}-31` }
  const [lesson, won, monthWon, paid, other, goal, sheet] = await Promise.all([
    lessonFacts(customer, plan),
    CrmLead.aggregate<{ n: number; value: number }>([
      { $match: { customerId, status: 'won', wonOn: { $gte: from90 }, value: { $gt: 0 } } },
      { $group: { _id: null, n: { $sum: 1 }, value: { $sum: '$value' } } },
    ]),
    CrmLead.aggregate<{ n: number; value: number }>([
      { $match: { customerId, status: 'won', wonOn: inMonth } },
      { $group: { _id: null, n: { $sum: 1 }, value: { $sum: { $ifNull: ['$value', 0] } } } },
    ]),
    CrmLead.aggregate<{ n: number; value: number }>([
      { $match: { customerId, 'payments.on': inMonth } },
      { $unwind: '$payments' },
      { $match: { 'payments.on': inMonth } },
      { $group: { _id: null, n: { $sum: 1 }, value: { $sum: '$payments.amount' } } },
    ]),
    OtherIncome.aggregate<{ n: number; value: number }>([{ $match: { customerId, on: inMonth } }, { $group: { _id: null, n: { $sum: 1 }, value: { $sum: '$amount' } } }]),
    SalesPlan.findOne({ customerId }).select('deal').lean(),
    FinanceSheet.findOne({ customerId }).select('lines'),
  ])

  let finance: ProfitSources['finance'] = null
  if (sheet) {
    const sum = (kind: string) => {
      const values = sheet.lines.filter((l) => l.kind === kind).flatMap((l) => (l.values?.get(month) === undefined ? [] : [l.values.get(month)!]))
      return values.length ? values.reduce((a, b) => a + b, 0) : null
    }
    const lines = sheet.lines.flatMap((l) => {
      const amount = l.values?.get(month)
      return (l.kind === 'fixed' || l.kind === 'expense') && amount && amount > 0 ? [{ name: l.name || 'הוצאה', amount, kind: l.kind as 'fixed' | 'expense' }] : []
    })
    const facts = { month, income: sum('income'), fixed: sum('fixed'), variable: sum('expense'), lines: lines.slice(0, 30) }
    if (facts.income !== null || facts.fixed !== null || facts.variable !== null) finance = facts
  }

  const deals = won[0]?.n ?? 0
  const value = won[0]?.value ?? 0
  return {
    ...lesson,
    crm: { deals, value, average: deals > 0 ? Math.round(value / deals) : null, goalDeal: goal?.deal ?? null },
    lastMonth: { month, income: (paid[0]?.value ?? 0) + (other[0]?.value ?? 0), payments: (paid[0]?.n ?? 0) + (other[0]?.n ?? 0), deals: monthWon[0]?.n ?? 0, dealsValue: monthWon[0]?.value ?? 0 },
    finance,
  }
}

/**
 * The saved calculator in a few lines, for the AI coaches and Adi (the business file): the customer's own numbers,
 * computed by the rules. null when nothing is saved.
 */
export async function profitFacts(customerId: Types.ObjectId): Promise<string | null> {
  const saved = await ProfitPlan.findOne({ customerId })
  if (!saved || !saved.price) return null
  const input = profitInputOf(saved)
  const r = profitOf(input)
  const money = (n: number) => `₪${Math.round(n).toLocaleString('en-US')}`
  const KIND: Record<string, string> = { service: 'a service', digital: 'a digital product', physical: 'a physical product' }
  const lines = [
    `One deal of "${input.name || 'their main offer'}" (${KIND[input.kind]}; ${input.vat === 'exempt' ? 'VAT-exempt dealer' : 'charges VAT'}): the customer pays ${money(r.paid)}, the business keeps ${money(r.revenue)} before costs, direct costs ${money(r.costTotal)}, direct profit ${money(r.profit)}${r.margin === null ? '' : ` (${r.margin}% of the price without VAT)`}.`,
    r.biggest ? `The biggest direct cost: ${r.biggest.name || 'no name'} (${money(r.biggest.net)}).` : '',
    r.perHour === null ? '' : `Profit per hour of work on a deal: ${money(r.perHour)}.`,
    r.avgDeal === null ? '' : `Average deal: ${money(r.avgDeal)} (${money(input.monthIncome!)} in ${input.monthDeals} deals).`,
    r.addon ? `Complementary service "${input.addon.name || 'no name'}": ${input.addon.take}% of buyers add it, the average deal goes to ${money(r.addon.newAvg)}, it adds ${money(r.addon.addedPerDeal)} of profit to an average deal${r.addon.addedPerMonth === null ? '' : ` (${money(r.addon.addedPerMonth)} a month)`}.` : '',
    r.breakEven === null ? '' : `Deals a month that cover the fixed expenses: ${r.breakEven}.`,
    saved.decision ? `Their decision: "${saved.decision.slice(0, 400)}".` : 'They have not written a business decision yet.',
    saved.nextStep ? `Their next step: "${saved.nextStep.slice(0, 200)}"${saved.nextOn ? ` by ${saved.nextOn}` : ''}${saved.nextDone ? ' (done)' : ''}.` : '',
    'These numbers are computed from what they typed: never change them, and never state a profit that is not here.',
  ]
  return `## Their profit calculator (profit of one deal, average deal, complementary service)\n${lines.filter(Boolean).join('\n')}`
}
