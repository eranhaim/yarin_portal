import type { BusinessReportDoc } from '../models/Game.ts'
import type { CrmMonth } from './crm.ts'
import { rankFor } from './rules.ts'

// The second metric: how the business really performs. It is separate from learning on purpose.
// A customer can learn well before the income changes, and the screen must say so honestly.

export type BusinessNumbers = {
  month: string
  revenue: number
  expenses: number | null
  leads: number | null
  calls: number | null
  deals: number | null
  baseline: boolean
  note: string
  // Derived. null when there is not enough data.
  profit: number | null
  margin: number | null
  leadToCall: number | null
  callToDeal: number | null
  averageDeal: number | null
  /** The numbers that the finance table writes ('revenue', 'expenses'). The monthly form cannot change them. */
  sheet: string[]
  /** The funnel numbers that come from the CRM because the customer did not type them ('leads', 'calls', 'deals'). */
  fromCrm: string[]
  /** What the CRM counted in this month, when it was in use. */
  crm: CrmMonth | null
}

type Funnel = 'leads' | 'calls' | 'deals'
const FUNNEL: Funnel[] = ['leads', 'calls', 'deals']

const ratio = (part: number | null, whole: number | null) => (part !== null && whole !== null && whole > 0 ? part / whole : null)

/**
 * The numbers of one month. The funnel has one source per number: a number the customer typed in the monthly form
 * always wins; when they left it empty and the CRM was in use that month, the CRM's count fills it.
 * The two are never added together, so a lead that is in the CRM and also in a typed number counts once.
 */
export function numbersOf(report: BusinessReportDoc, crm: CrmMonth | null = null): BusinessNumbers {
  const revenue = report.amount
  const expenses = report.expenses ?? null
  const typed = { leads: report.leads ?? null, calls: report.calls ?? null, deals: report.deals ?? null }
  const fromCrm = crm ? FUNNEL.filter((key) => typed[key] === null) : []
  const pick = (key: Funnel) => (crm && typed[key] === null ? crm[key] : typed[key])
  const [leads, calls, deals] = [pick('leads'), pick('calls'), pick('deals')]
  const profit = expenses === null ? null : revenue - expenses
  return {
    month: report.month,
    revenue,
    expenses,
    leads,
    calls,
    deals,
    baseline: report.baseline,
    note: report.note,
    profit,
    margin: profit === null || revenue <= 0 ? null : profit / revenue,
    leadToCall: ratio(calls, leads),
    callToDeal: ratio(deals, calls),
    averageDeal: deals !== null && deals > 0 ? revenue / deals : null,
    sheet: [...(report.sheet ?? [])],
    fromCrm,
    crm,
  }
}

/** The month now, in Israel time (YYYY-MM). */
export const currentMonth = (now = new Date()) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem', year: 'numeric', month: '2-digit' }).format(now).slice(0, 7)

export function monthBefore(key: string): string {
  const [year, month] = key.split('-').map(Number) as [number, number]
  return month === 1 ? `${year - 1}-12` : `${year}-${String(month - 1).padStart(2, '0')}`
}

/** The month that still needs a report: the one that just ended. null when it is filled in. */
export function dueMonth(reports: { month: string; baseline?: boolean }[], now = new Date()): string | null {
  if (reports.length === 0) return null
  const last = monthBefore(currentMonth(now))
  const newest = reports.reduce((max, r) => (r.month > max ? r.month : max), '')
  return newest >= last ? null : last
}

export type Insight = { tone: 'good' | 'warn' | 'info'; text: string }

const percent = (value: number) => `${Math.round(value * 100)}%`

/** Plain observations about the funnel. Rules, not AI, so the same numbers always say the same thing. */
export function insightsFrom(history: BusinessNumbers[]): Insight[] {
  const insights: Insight[] = []
  const latest = history.at(-1)
  if (!latest) return insights
  const base = history.find((h) => h.baseline) ?? (history.length > 1 ? history[0]! : null)

  if (base && base.month !== latest.month && base.revenue > 0) {
    const change = latest.revenue / base.revenue - 1
    if (change >= 0.1) insights.push({ tone: 'good', text: `ההכנסה עלתה ב-${percent(change)} מאז נקודת ההתחלה.` })
    else if (change <= -0.1) insights.push({ tone: 'warn', text: `ההכנסה ירדה ב-${percent(-change)} מאז נקודת ההתחלה. שווה לעבור על זה במפגש הבא.` })
  }
  if (latest.leadToCall !== null && (latest.leads ?? 0) >= 5 && latest.leadToCall < 0.4) {
    insights.push({ tone: 'warn', text: `רק ${percent(latest.leadToCall)} מהפניות הגיעו לשיחה. מהירות התגובה וההודעה הראשונה הן המקום לשפר.` })
  }
  if (latest.callToDeal !== null && (latest.calls ?? 0) >= 4) {
    if (latest.callToDeal < 0.25) insights.push({ tone: 'warn', text: `${percent(latest.callToDeal)} מהשיחות נסגרו. שווה להתאמן בסימולטור המכירות.` })
    else if (latest.callToDeal >= 0.4) insights.push({ tone: 'good', text: `${percent(latest.callToDeal)} מהשיחות נסגרו. שיחות המכירה חזקות; עכשיו צריך יותר מהן.` })
  }
  if (latest.margin !== null) {
    if (latest.margin < 0.25) insights.push({ tone: 'warn', text: `נשארו ${percent(Math.max(0, latest.margin))} רווח. לפני שמגדילים הכנסות, בודקים מחיר והוצאות.` })
    else if (latest.margin >= 0.5) insights.push({ tone: 'good', text: `${percent(latest.margin)} מההכנסה נשארים רווח.` })
  }
  if (latest.leads === null || latest.calls === null || latest.deals === null) {
    insights.push({ tone: 'info', text: 'הוסיפו פניות, שיחות ולקוחות חדשים, כדי לראות איפה המשפך נחלש.' })
  }
  return insights.slice(0, 4)
}

export function businessSummary(reports: BusinessReportDoc[], crm: Map<string, CrmMonth> = new Map()) {
  const history = [...reports].sort((a, b) => a.month.localeCompare(b.month)).map((r) => numbersOf(r, crm.get(r.month) ?? null))
  // The CRM's last months, also those without a report, so the monthly form can offer them.
  const recent: Record<string, CrmMonth> = {}
  for (let m = currentMonth(), i = 0; i < 13; m = monthBefore(m), i++) {
    const counts = crm.get(m)
    if (counts) recent[m] = counts
  }
  const latest = history.at(-1) ?? null
  const best = history.reduce((max, h) => Math.max(max, h.revenue), 0)
  const rank = rankFor(latest?.revenue ?? 0)
  return {
    latest,
    baseline: history.find((h) => h.baseline) ?? null,
    best,
    rank: { ...rank.rank, index: rank.index },
    next: rank.next,
    history,
    due: dueMonth(history),
    insights: insightsFrom(history),
    crm: recent,
  }
}
