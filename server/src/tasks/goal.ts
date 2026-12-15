import type { Types } from 'mongoose'
import { weekStart } from '../content/routine.ts'
import { israelDay } from '../game/crm.ts'
import { CRM_OPEN_STATUSES, CrmLead, FinanceSheet, OtherIncome, SalesPlan } from '../models/Business.ts'
import { GOAL_KEYS, WorkPlan, type GoalKey, type GoalMode, type Readiness, type WorkPlanDoc } from '../models/WorkPlan.ts'
import { readinessFacts, readinessText, salesReadinessOf, type ReadinessFacts, type SalesReadiness } from './readiness.ts'

// The weekly business goal of a customer (Yarin, 15 Dec): leads, follow-ups, sales calls, deals and income, by how
// ready the customer is to sell (tasks/readiness.ts). The system proposes the targets from the customer's own data;
// Yarin and Oran can change them by hand or lock them (WorkPlan.goalMode). The progress is read from the CRM and from the money that was collected. A number that the system
// does not have is null ("אין נתון"): nothing here is guessed.
//
// The week is Sunday to Saturday, Israel time.

export type GoalMetric = {
  key: GoalKey
  label: string
  /** The target of the week. null: no target was set. */
  target: number | null
  /** Where the target came from: typed by the team, proposed by the system, or locked by the team. */
  targetFrom: 'team' | 'auto' | 'locked' | null
  /** How the target was worked out, in one Hebrew line. */
  how: string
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
  mode: GoalMode
  /** A line for the customer when part of the target comes from the starting point ('' when not). */
  note: string
  /** What the system proposes, for the team's form. */
  proposal: Record<GoalKey, number | null>
  /** The five checks of sales readiness (tasks/readiness.ts). */
  sales: SalesReadiness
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

const LABEL: Record<GoalKey, string> = { income: 'הכנסות', leads: 'פניות', followUps: 'פולואפים', calls: 'שיחות ופגישות מכירה', deals: 'עסקאות' }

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

// ---------- The proposal of the weekly goal (Yarin, 15 Dec, answer 3) ----------
//
// The system proposes the targets of the week from the customer's own data: the income they aim for, the price of a
// deal, and their real conversion rates (leads → sales calls → deals). When a rate is missing, it uses the next
// source (their sales plan, then the opening diagnosis) and, only when there is nothing, Yarin's starting point
// (50 leads → 5 calls → 1 deal), and it says so. A customer who is ready to sell aims for at least one sale a week.
// `proposeGoal` is pure, so the rules have a check of their own (scripts/tasks-check.ts).

/** Yarin's starting point: 50 leads → 5 calls → 1 deal. */
export const DEFAULT_CALL_RATE = 0.1
export const DEFAULT_CLOSE_RATE = 0.2
/** At most this many deals a week, by the hours a week the customer said they have (a decision for Yarin). */
export const HOURS_CAP: Record<string, number> = { '2': 1, '4': 2, '8': 3 }
const HOURS_LABEL: Record<string, string> = { '2': 'עד שעתיים', '4': '3–5 שעות', '8': '6 שעות ומעלה' }

/** A rate as a fraction (0–1), and where it came from. */
export type Rate = { value: number; from: string; isDefault: boolean }

export type GoalFacts = {
  readiness: Exclude<Readiness, 'auto'>
  /** The price of one deal. */
  price: { value: number; from: string } | null
  /** The income of one week that they aim for. */
  income: { value: number; from: string } | null
  /** Leads → sales calls. */
  callRate: Rate
  /** Sales calls → deals. */
  closeRate: Rate
  hours: string | null
  /** The open leads with a follow-up this week. null: no CRM. */
  followUpsDue: number | null
}

export type GoalProposal = {
  targets: Record<GoalKey, number | null>
  /** How each target was worked out, in one Hebrew line. */
  how: Record<GoalKey, string>
  /** A rate came from the starting point, not from their data. */
  defaults: boolean
  /** A line for the customer when the defaults were used ('' when not). */
  note: string
}

const pct = (r: number) => `${Math.round(r * 100)}%`
const shekel = (v: number) => `${Math.round(v).toLocaleString('he-IL')} ₪`

export function proposeGoal(f: GoalFacts, teamIncome: number | null = null): GoalProposal {
  const targets: Record<GoalKey, number | null> = { income: null, leads: null, followUps: null, calls: null, deals: null }
  const how: Record<GoalKey, string> = { income: '', leads: '', followUps: '', calls: '', deals: '' }

  if (f.followUpsDue !== null && f.followUpsDue > 0) {
    targets.followUps = f.followUpsDue
    how.followUps = `${f.followUpsDue === 1 ? 'פנייה אחת' : `${f.followUpsDue} פניות`} ב־CRM עם פולואפ עד סוף השבוע`
  } else {
    how.followUps = f.followUpsDue === null ? 'אין נתון: עוד אין פניות ב־CRM' : 'אין השבוע פולואפים מתוכננים ב־CRM'
  }

  if (f.readiness === 'research') {
    const line = 'בשלב בדיקת הכיוון אין יעד מכירות: קודם שיחות מחקר והצעה ראשונה'
    how.income = how.leads = how.calls = how.deals = line
    return { targets, how, defaults: false, note: '' }
  }

  const income = teamIncome !== null && teamIncome > 0 ? { value: teamIncome, from: 'היעד שקבעו ירין ואורן' } : f.income
  const cap = f.hours ? (HOURS_CAP[f.hours] ?? null) : null
  const forIncome = income && f.price ? Math.ceil(income.value / f.price.value) : null
  let deals = Math.max(1, forIncome ?? 1)
  const capped = cap !== null && deals > cap
  if (capped) deals = cap
  const selling = f.readiness === 'selling'
  const funnelDeals = selling ? deals : 1
  const calls = Math.max(1, Math.ceil(funnelDeals / f.closeRate.value))
  const leads = Math.max(calls, Math.ceil(calls / f.callRate.value))
  targets.calls = calls
  targets.leads = leads
  how.calls = `${funnelDeals} ${funnelDeals === 1 ? 'עסקה' : 'עסקאות'} ÷ ${pct(f.closeRate.value)} סגירה משיחה (${f.closeRate.from})`
  how.leads = `${calls === 1 ? 'שיחה אחת' : `${calls} שיחות`} ÷ ${pct(f.callRate.value)} מהפניות מגיעות לשיחה (${f.callRate.from})`

  if (selling) {
    targets.deals = deals
    how.deals = forIncome && income && f.price ? `יעד ההכנסה (${income.from}) ÷ ${shekel(f.price.value)} לעסקה (${f.price.from})` : 'לפחות עסקה אחת בשבוע: הכלל של ירין למי שמוכן למכור'
    if (capped) how.deals += `. מוגבל ל־${cap} לפי הזמן שיש לכם (${HOURS_LABEL[f.hours!] ?? f.hours} בשבוע)`
    if (f.price && (capped || !income)) {
      targets.income = deals * f.price.value
      how.income = `${deals} ${deals === 1 ? 'עסקה' : 'עסקאות'} × ${shekel(f.price.value)} (${f.price.from})`
    } else if (income) {
      targets.income = income.value
      how.income = income.from
    } else {
      how.income = 'אין נתון: אין מחיר לעסקה ואין יעד הכנסה'
    }
  } else {
    how.deals = 'בשלב הפנייה הראשונה היעד הוא פניות ושיחות. עסקה תבוא מהן'
    if (income) {
      targets.income = income.value
      how.income = income.from
    } else how.income = 'אין עדיין יעד הכנסה'
  }

  const defaults = f.callRate.isDefault || f.closeRate.isDefault
  return {
    targets,
    how,
    defaults,
    note: defaults ? 'חלק מהיעד מחושב לפי נקודת ההתחלה (50 פניות → 5 שיחות → עסקה אחת), כי עוד אין מספיק נתונים שלכם. כשיצטברו פניות ושיחות ב־CRM, היעד יתעדכן לפי המספרים שלכם.' : '',
  }
}

/** Enough of their own data to trust a rate. */
export const RATE_MIN = { leads: 10, calls: 3 }

/** The facts of the proposal, from the database. */
async function goalFacts(customerId: Types.ObjectId, readiness: Exclude<Readiness, 'auto'>, rf: ReadinessFacts, week: { from: string; to: string }, today: string): Promise<GoalFacts> {
  const since = israelDay(new Date(Date.now() - 90 * 86_400_000))
  const [sales, sheet, cohort, wonValue, due, anyLead] = await Promise.all([
    SalesPlan.findOne({ customerId }).lean(),
    FinanceSheet.findOne({ customerId }).select('goals').lean(),
    // The leads of the last 90 days: how many reached a sales call, and how many of those were won.
    CrmLead.aggregate<{ leads: number; calls: number; won: number }>([
      { $match: { customerId, receivedOn: { $gte: since } } },
      {
        $group: {
          _id: null,
          leads: { $sum: 1 },
          calls: { $sum: { $cond: [{ $or: [{ $gt: ['$meetingOn', null] }, { $in: ['$status', ['meeting', 'followup', 'won']] }] }, 1, 0] } },
          won: { $sum: { $cond: [{ $eq: ['$status', 'won'] }, 1, 0] } },
        },
      },
    ]),
    CrmLead.aggregate<{ n: number; avg: number }>([{ $match: { customerId, status: 'won', value: { $gt: 0 } } }, { $group: { _id: null, n: { $sum: 1 }, avg: { $avg: '$value' } } }]),
    CrmLead.countDocuments({ customerId, followUpOn: { $ne: null, $lte: week.to }, optOut: { $ne: true }, status: { $in: CRM_OPEN_STATUSES } }),
    CrmLead.exists({ customerId }),
  ])
  const d = rf.diagnosis
  const c = cohort[0]

  const callRate: Rate =
    c && c.leads >= RATE_MIN.leads && c.calls > 0
      ? { value: c.calls / c.leads, from: `${c.calls} מתוך ${c.leads} פניות ב־90 הימים האחרונים`, isDefault: false }
      : sales
        ? { value: sales.callRate / 100, from: 'תוכנית המכירות שלכם', isDefault: false }
        : d && (d.leads ?? 0) > 0 && (d.calls ?? 0) > 0
          ? { value: Math.min(1, d.calls! / d.leads!), from: 'המספרים שכתבתם באבחון', isDefault: false }
          : { value: DEFAULT_CALL_RATE, from: 'נקודת ההתחלה: 50 פניות → 5 שיחות', isDefault: true }
  const closeRate: Rate =
    c && c.calls >= RATE_MIN.calls && c.won > 0
      ? { value: c.won / c.calls, from: `${c.won} עסקאות מתוך ${c.calls} שיחות ב־90 הימים האחרונים`, isDefault: false }
      : sales
        ? { value: sales.closeRate / 100, from: 'תוכנית המכירות שלכם', isDefault: false }
        : d && (d.calls ?? 0) > 0 && (d.deals ?? 0) > 0
          ? { value: Math.min(1, d.deals! / d.calls!), from: 'המספרים שכתבתם באבחון', isDefault: false }
          : { value: DEFAULT_CLOSE_RATE, from: 'נקודת ההתחלה: 5 שיחות → עסקה אחת', isDefault: true }

  const w = wonValue[0]
  const price =
    w && w.n >= 2
      ? { value: Math.round(w.avg), from: `הממוצע של ${w.n} עסקאות ב־CRM` }
      : sales?.deal
        ? { value: sales.deal, from: 'תוכנית המכירות' }
        : d?.price
          ? { value: d.price, from: 'המחיר מהאבחון' }
          : w && w.n === 1
            ? { value: Math.round(w.avg), from: 'העסקה שנסגרה ב־CRM' }
            : null

  const month = today.slice(0, 7)
  const goals = sheet?.goals as unknown as Record<string, number> | Map<string, number> | undefined
  const monthGoal = goals instanceof Map ? goals.get(month) : goals?.[month]
  const perWeek = (monthly: number) => Math.round((monthly * 7) / daysInMonth(month))
  const income =
    sales && sales.income > 0
      ? { value: Math.round(sales.income / Math.max(1, sales.weeks)), from: 'יעד ההכנסה בתוכנית המכירות' }
      : typeof monthGoal === 'number' && monthGoal > 0
        ? { value: perWeek(monthGoal), from: 'יעד החודש בכספים' }
        : d?.goalRevenue
          ? { value: perWeek(d.goalRevenue), from: 'היעד החודשי שכתבתם באבחון' }
          : null

  return { readiness, price, income, callRate, closeRate, hours: d?.hours ?? null, followUpsDue: anyLead ? due : null }
}

/** The mode of the goal: older plans have none, then the team's typed targets mean "manual". */
export function goalModeOf(plan: WorkPlanDoc | null | undefined): GoalMode {
  if (plan?.goalMode) return plan.goalMode as GoalMode
  return GOAL_KEYS.some((k) => typeof plan?.targets?.[k] === 'number') ? 'manual' : 'auto'
}

export async function weeklyGoal(customerId: Types.ObjectId, doc?: WorkPlanDoc | null, today = israelDay()): Promise<WeeklyGoal> {
  const plan = doc === undefined ? await WorkPlan.findOne({ customerId }) : doc
  const week = weekOf(today)
  const facts = await readinessFacts(customerId)
  const sales = salesReadinessOf(facts, plan)
  const readiness = sales.readiness
  const mode = goalModeOf(plan)
  const [numbers, gf] = await Promise.all([weekNumbers(customerId, week), goalFacts(customerId, readiness, facts, week, today)])
  const teamIncome = mode === 'manual' && typeof plan?.targets?.income === 'number' ? plan.targets.income : null
  const proposal = proposeGoal(gf, teamIncome)

  const metrics: GoalMetric[] = GOAL_KEYS.map((key) => {
    const team = plan?.targets?.[key]
    let target: number | null = proposal.targets[key]
    let targetFrom: GoalMetric['targetFrom'] = target === null ? null : 'auto'
    let how = proposal.how[key]
    if (mode === 'locked' && plan?.locked) {
      const kept = plan.locked[key]
      target = typeof kept === 'number' ? kept : null
      targetFrom = target === null ? null : 'locked'
      how = 'נעול על ידי ירין ואורן'
    } else if (mode === 'manual' && typeof team === 'number') {
      target = team
      targetFrom = 'team'
      how = 'קבעו ירין ואורן'
    }
    return {
      key,
      label: LABEL[key],
      target,
      targetFrom,
      how,
      value: numbers[key],
      from: key === 'income' ? 'מה שנגבה בפועל ב־CRM ובהכנסות' : 'ה־CRM שלכם',
      path: key === 'income' ? '/business/money' : '/business/crm',
    }
  })
  const withTarget = metrics.filter((m) => m.target !== null && m.target > 0)
  const usesProposal = metrics.some((m) => m.targetFrom === 'auto')
  return {
    week,
    readiness,
    readinessBy: sales.by,
    readinessLabel: READINESS_LABEL[readiness],
    headline: plan?.headline?.trim() || HEADLINE[readiness],
    headlineBy: plan?.headline?.trim() ? 'team' : 'auto',
    metrics,
    met: { done: withTarget.filter((m) => (m.value ?? 0) >= m.target!).length, total: withTarget.length },
    setBy: plan?.goalBy ?? '',
    setAt: plan?.goalAt ?? null,
    mode,
    note: usesProposal ? proposal.note : '',
    proposal: proposal.targets,
    sales,
  }
}

/** The goal in one English paragraph, for the AI helpers that read the customer's state (Adi, the service centre). */
export function weeklyGoalText(g: WeeklyGoal): string {
  const lines = g.metrics
    .filter((m) => m.target !== null || m.value !== null)
    .map((m) => `${m.label}: ${m.value === null ? 'no data' : m.value}${m.target !== null ? ` of ${m.target}` : ' (no target)'}`)
  const mode = g.mode === 'locked' ? 'locked by Yarin and Oran' : g.mode === 'manual' ? 'set in part by Yarin and Oran' : 'proposed by the system from their data'
  return [
    `## Their weekly business goal (${g.week.from} to ${g.week.to}; readiness: ${g.readiness}, set by ${g.readinessBy === 'team' ? 'Yarin and Oran' : 'the system from their data'}; targets ${mode})`,
    `Goal of the week: "${g.headline}".`,
    ...lines,
    g.note ? 'Some targets use the starting point (50 leads → 5 calls → 1 deal) because their own conversion data is missing.' : '',
    readinessText(g.sales),
  ]
    .filter(Boolean)
    .join('\n')
}
