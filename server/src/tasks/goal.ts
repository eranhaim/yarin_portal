import type { Types } from 'mongoose'
import { weekStart } from '../content/routine.ts'
import { israelDay } from '../game/crm.ts'
import { CrmLead, FinanceSheet, OtherIncome, SalesPlan, salesPlanNumbers } from '../models/Business.ts'
import { GOAL_KEYS, WorkPlan, type GoalKey, type Readiness, type WorkPlanDoc } from '../models/WorkPlan.ts'

// The weekly business goal of a customer (Yarin, 15 Dec): leads, follow-ups, sales calls, deals and income, by how
// ready the customer is to sell. Yarin and Oran can set it; without them it comes from the customer's own sales plan
// and finance goal. The progress is read from the CRM and from the money that was collected. A number that the system
// does not have is null ("אין נתון"): nothing here is guessed.
//
// The week is Sunday to Saturday, Israel time.

export type GoalMetric = {
  key: GoalKey
  label: string
  /** The target of the week. null: no target was set. */
  target: number | null
  /** Where the target came from. */
  targetFrom: 'team' | 'plan' | 'rule' | null
  /** What was done this week so far. null: the system has no data for it yet. */
  value: number | null
  /** Where the number is read from, and where it is updated. */
  from: string
  path: string
}

export type WeeklyGoal = {
  week: { from: string; to: string }
  readiness: Exclude<Readiness, 'auto'>
  readinessBy: 'team' | 'auto'
  readinessLabel: string
  headline: string
  headlineBy: 'team' | 'auto'
  metrics: GoalMetric[]
  /** Which targets were reached, of the ones that were set. */
  met: { done: number; total: number }
  setBy: string
  setAt: Date | null
}

export const READINESS_LABEL: Record<Exclude<Readiness, 'auto'>, string> = {
  research: 'בודקים את הכיוון: מחקר ושיחות עם הקהל',
  outreach: 'מתחילים לפנות: פניות ושיחות ראשונות',
  selling: 'מוכנים למכור: פניות, שיחות וסגירות',
}

const HEADLINE: Record<Exclude<Readiness, 'auto'>, string> = {
  research: 'להבין את הקהל: שיחות מחקר ואווטאר ברור',
  outreach: 'לפתוח שיחות עם לקוחות פוטנציאליים',
  selling: 'לסגור לקוח חדש',
}

const LABEL: Record<GoalKey, string> = { income: 'הכנסות', leads: 'פניות', followUps: 'פולואפים', calls: 'שיחות מכירה', deals: 'עסקאות' }

const addDays = (day: string, n: number) => {
  const d = new Date(`${day}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}

/** The Sunday and the Saturday of the week of `day`. */
export const weekOf = (day = israelDay()) => {
  const from = weekStart(day)
  return { from, to: addDays(from, 6) }
}

export type WeekNumbers = Record<GoalKey, number | null>

/** What the customer did in the week, from the CRM and the collected money. null: there is no data to read. */
export async function weekNumbers(customerId: Types.ObjectId, week: { from: string; to: string }): Promise<WeekNumbers> {
  const inWeek = { $gte: week.from, $lte: week.to }
  const [anyLead, leads, calls, deals, log, paid, other, anyOther] = await Promise.all([
    CrmLead.exists({ customerId }),
    CrmLead.countDocuments({ customerId, receivedOn: inWeek }),
    CrmLead.countDocuments({ customerId, meetingOn: inWeek }),
    CrmLead.countDocuments({ customerId, status: 'won', wonOn: inWeek }),
    CrmLead.aggregate<{ n: number }>([{ $match: { customerId } }, { $unwind: '$log' }, { $match: { 'log.kind': { $in: ['followup', 'message'] }, 'log.on': inWeek } }, { $count: 'n' }]),
    CrmLead.aggregate<{ sum: number }>([{ $match: { customerId } }, { $unwind: '$payments' }, { $match: { 'payments.on': inWeek } }, { $group: { _id: null, sum: { $sum: '$payments.amount' } } }]),
    OtherIncome.aggregate<{ sum: number }>([{ $match: { customerId, on: inWeek } }, { $group: { _id: null, sum: { $sum: '$amount' } } }]),
    OtherIncome.exists({ customerId }),
  ])
  // A customer who never used the CRM has no numbers: an empty CRM is not "zero leads this week".
  const crm = Boolean(anyLead)
  return {
    leads: crm ? leads : null,
    followUps: crm ? (log[0]?.n ?? 0) : null,
    calls: crm ? calls : null,
    deals: crm ? deals : null,
    income: crm || anyOther ? (paid[0]?.sum ?? 0) + (other[0]?.sum ?? 0) : null,
  }
}

/** The customer worked on sales on that day: a new lead, a note of a contact, or money that came in. */
export async function salesWorkOn(customerId: Types.ObjectId, day: string): Promise<boolean> {
  return Boolean(await CrmLead.exists({ customerId, $or: [{ receivedOn: day }, { 'log.on': day }, { 'payments.on': day }] }))
}

const daysInMonth = (month: string) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate()

/** The targets that the customer's own plans give: the sales plan (income, leads, calls, clients) and the month's finance goal. */
async function planTargets(customerId: Types.ObjectId, today: string): Promise<Partial<Record<GoalKey, number>>> {
  const [sales, sheet] = await Promise.all([SalesPlan.findOne({ customerId }).lean(), FinanceSheet.findOne({ customerId }).select('goals').lean()])
  const out: Partial<Record<GoalKey, number>> = {}
  if (sales) {
    const week = salesPlanNumbers(sales).week
    out.leads = week.leads
    out.calls = week.calls
    out.deals = week.clients
    out.income = Math.round(sales.income / Math.max(1, sales.weeks))
  }
  const month = today.slice(0, 7)
  const goals = sheet?.goals as unknown as Record<string, number> | Map<string, number> | undefined
  const monthGoal = goals instanceof Map ? goals.get(month) : goals?.[month]
  if (out.income === undefined && typeof monthGoal === 'number' && monthGoal > 0) out.income = Math.round((monthGoal * 7) / daysInMonth(month))
  return out
}

/** How ready the customer is to sell, from their own data: a closed deal or a sales plan, then leads, then nothing. */
async function readinessOf(customerId: Types.ObjectId): Promise<Exclude<Readiness, 'auto'>> {
  const [won, plan, lead] = await Promise.all([CrmLead.exists({ customerId, status: 'won' }), SalesPlan.exists({ customerId }), CrmLead.exists({ customerId })])
  return won || plan ? 'selling' : lead ? 'outreach' : 'research'
}

export async function weeklyGoal(customerId: Types.ObjectId, doc?: WorkPlanDoc | null, today = israelDay()): Promise<WeeklyGoal> {
  const plan = doc === undefined ? await WorkPlan.findOne({ customerId }) : doc
  const week = weekOf(today)
  const [numbers, fromPlans, autoReadiness] = await Promise.all([weekNumbers(customerId, week), planTargets(customerId, today), readinessOf(customerId)])
  const byTeam = plan && plan.readiness !== 'auto' ? (plan.readiness as Exclude<Readiness, 'auto'>) : null
  const readiness = byTeam ?? autoReadiness

  const metrics: GoalMetric[] = GOAL_KEYS.map((key) => {
    const team = plan?.targets?.[key]
    let target: number | null = null
    let targetFrom: GoalMetric['targetFrom'] = null
    if (typeof team === 'number') {
      target = team
      targetFrom = 'team'
    } else if (typeof fromPlans[key] === 'number') {
      target = fromPlans[key]!
      targetFrom = 'plan'
    } else if (key === 'deals' && readiness === 'selling') {
      // Yarin's rule: a customer who is ready to sell aims for at least one paid deal a week.
      target = 1
      targetFrom = 'rule'
    }
    return {
      key,
      label: LABEL[key],
      target,
      targetFrom,
      value: numbers[key],
      from: key === 'income' ? 'מה שנגבה בפועל ב־CRM ובהכנסות' : 'ה־CRM שלכם',
      path: key === 'income' ? '/business/money' : '/business/crm',
    }
  })
  const withTarget = metrics.filter((m) => m.target !== null && m.target > 0)
  return {
    week,
    readiness,
    readinessBy: byTeam ? 'team' : 'auto',
    readinessLabel: READINESS_LABEL[readiness],
    headline: plan?.headline?.trim() || HEADLINE[readiness],
    headlineBy: plan?.headline?.trim() ? 'team' : 'auto',
    metrics,
    met: { done: withTarget.filter((m) => (m.value ?? 0) >= m.target!).length, total: withTarget.length },
    setBy: plan?.goalBy ?? '',
    setAt: plan?.goalAt ?? null,
  }
}

/** The goal in one English paragraph, for the AI helpers that read the customer's state (Adi, the service centre). */
export function weeklyGoalText(g: WeeklyGoal): string {
  const lines = g.metrics
    .filter((m) => m.target !== null || m.value !== null)
    .map((m) => `${m.label}: ${m.value === null ? 'no data' : m.value}${m.target !== null ? ` of ${m.target}` : ' (no target)'}`)
  return [`## Their weekly business goal (${g.week.from} to ${g.week.to}; readiness: ${g.readiness}, set by ${g.readinessBy === 'team' ? 'Yarin and Oran' : 'the system from their data'})`, `Goal of the week: "${g.headline}".`, ...lines].join('\n')
}
