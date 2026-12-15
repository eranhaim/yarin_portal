import type { IconName } from '../components/Icon'
import type { CrmHeat, CrmLead, CrmLogKind, CrmLostReason, CrmSource, CrmStatus, FinanceLine, FinanceSale, SalesPlanInput } from './types'

// Helpers of the customer's business tools: the finance table and the CRM.

export const monthAfter = (key: string) => {
  const [year, month] = key.split('-').map(Number) as [number, number]
  return month === 12 ? `${year + 1}-01` : `${year}-${String(month + 1).padStart(2, '0')}`
}

export const monthBefore = (key: string) => {
  const [year, month] = key.split('-').map(Number) as [number, number]
  return month === 1 ? `${year - 1}-12` : `${year}-${String(month - 1).padStart(2, '0')}`
}

export function monthsBetween(from: string, to: string): string[] {
  const months: string[] = []
  for (let m = from; m <= to && months.length < 60; m = monthAfter(m)) months.push(m)
  return months
}

/** An id that the server keeps as the line's ObjectId (24 hex characters). */
export function newId(): string {
  const time = Math.floor(Date.now() / 1000).toString(16).padStart(8, '0')
  const random = Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, '0')).join('')
  return time + random
}

/** "1,234.5" with no currency sign. Whole numbers show no decimals. */
export function formatAmount(value: number): string {
  return value.toLocaleString('he-IL', { maximumFractionDigits: Number.isInteger(value) ? 0 : 2 })
}

/** "₪12,500", and "−₪300" for a loss. */
export const signedShekels = (value: number) => `${value < 0 ? '−' : ''}₪${formatAmount(Math.round(Math.abs(value)))}`

/** The sum of the numbers; null when there is none (unknown is not zero). */
export const sumOf = (values: (number | null | undefined)[]) =>
  values.reduce<number | null>((sum, v) => (typeof v === 'number' ? (sum ?? 0) + v : sum), null)

/**
 * Reads a typed or pasted amount: "₪1,234", "1 234.50", "(300)" (negative), "-300", "1200+350*2".
 * Returns undefined when the text is not a number; null when it is empty.
 */
export function parseAmount(raw: string): number | null | undefined {
  let text = raw.replace(/[₪$€\s ‏‎]/g, '').replace(/,(?=\d{3}(\D|$))/g, '')
  if (text === '') return null
  if (/^\(.*\)$/.test(text)) text = `-${text.slice(1, -1)}`
  if (text.startsWith('=')) text = text.slice(1)
  text = text.replace(/,/g, '.')
  if (!/^[\d.+\-*/()]+$/.test(text)) return undefined
  const value = calculate(text)
  // A sum this long is not a sum. Smaller ones that are still too big get their own message where they are used.
  return value === undefined || !Number.isFinite(value) || Math.abs(value) >= 1e12 ? undefined : Math.round(value * 100) / 100
}

/**
 * The most one month can hold in one line or one monthly number: 5 million ₪. Above it is a typo (an extra zero, as
 * in the 10 million ₪ December that opened levels and prizes). The server refuses it too.
 */
export const MAX_MONTH_MONEY = 5_000_000
export const TOO_MUCH_TEXT = 'יותר מ־5 מיליון ₪ בחודש? בדקו שאין אפס מיותר.'

/**
 * A sum that looks like an extra zero: far above the usual sums next to it (`usual`, null when there are none).
 * It is allowed, but the customer confirms it first.
 */
export function looksTooBig(value: number, usual: number | null): boolean {
  const v = Math.abs(value)
  const u = usual === null ? 0 : Math.abs(usual)
  if (v >= 1_000_000) return u === 0 || v >= u * 5
  if (v >= 100_000) return u > 0 && v >= u * 10
  return false
}

/** A small, safe calculator: numbers, + - * / and brackets (no eval). */
function calculate(text: string): number | undefined {
  let i = 0
  const peek = () => text[i]
  const number = (): number | undefined => {
    if (peek() === '(') {
      i++
      const v = sum()
      if (peek() !== ')') return undefined
      i++
      return v
    }
    if (peek() === '-') {
      i++
      const v = number()
      return v === undefined ? undefined : -v
    }
    if (peek() === '+') {
      i++
      return number()
    }
    const start = i
    while (i < text.length && /[\d.]/.test(text[i]!)) i++
    const part = text.slice(start, i)
    return part && /^\d*\.?\d*$/.test(part) && part !== '.' ? Number(part) : undefined
  }
  const product = (): number | undefined => {
    let v = number()
    while (v !== undefined && (peek() === '*' || peek() === '/')) {
      const op = text[i++]
      const next = number()
      if (next === undefined) return undefined
      v = op === '*' ? v * next : next === 0 ? undefined : v / next
    }
    return v
  }
  const sum = (): number | undefined => {
    let v = product()
    while (v !== undefined && (peek() === '+' || peek() === '-')) {
      const op = text[i++]
      const next = product()
      if (next === undefined) return undefined
      v = op === '+' ? v + next : v - next
    }
    return v
  }
  const result = sum()
  return i === text.length ? result : undefined
}

/** A pasted block from Sheets or Excel: rows of tab-separated cells. */
export function parseBlock(text: string): string[][] {
  const rows = text.replace(/\r\n?/g, '\n').split('\n')
  while (rows.length && rows.at(-1)!.trim() === '') rows.pop()
  return rows.map((row) => row.split('\t'))
}

/** A month's sums by kind. `expenses` is fixed and variable together (they come off the profit); `debt` is apart. */
export type MonthTotal = { income: number | null; fixed: number | null; expense: number | null; debt: number | null; expenses: number | null }

/** The sums of each month. A month with no value in a kind stays null (unknown), not zero. */
export function totalsOf(lines: FinanceLine[], months: string[]): Record<string, MonthTotal> {
  const totals: Record<string, MonthTotal> = {}
  for (const month of months) totals[month] = { income: null, fixed: null, expense: null, debt: null, expenses: null }
  for (const line of lines) {
    for (const month of months) {
      const value = line.values[month]
      if (typeof value !== 'number') continue
      const t = totals[month]!
      t[line.kind] = (t[line.kind] ?? 0) + value
      if (line.kind === 'fixed' || line.kind === 'expense') t.expenses = (t.expenses ?? 0) + value
    }
  }
  return totals
}

/** The goal of a month: the newest one set in it or before it. Null when there is none (or it was set to zero). */
export function goalFor(goals: Record<string, number>, month: string): number | null {
  let key = ''
  for (const m of Object.keys(goals)) if (m <= month && m > key) key = m
  const goal = key ? goals[key] : undefined
  return typeof goal === 'number' && goal > 0 ? goal : null
}

/** A CSV file that Excel opens in Hebrew (a BOM, CRLF lines). */
export function downloadCsv(name: string, rows: (string | number | null)[][]): void {
  const cell = (v: string | number | null) => {
    const text = v === null ? '' : String(v)
    return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
  }
  const csv = '﻿' + rows.map((row) => row.map(cell).join(',')).join('\r\n')
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = name
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

// ---------- CRM ----------

/** The sales funnel of the DM method, then the two ways out (did not close, not a fit). */
export const CRM_STATUSES: CrmStatus[] = ['new', 'talking', 'fit', 'meeting', 'followup', 'won', 'lost', 'unfit']
export const CRM_OPEN: CrmStatus[] = ['new', 'talking', 'fit', 'meeting', 'followup']

export const CRM_STATUS_LABEL: Record<CrmStatus, string> = {
  new: 'מתעניין חדש',
  talking: 'בשיחה ב־DM',
  fit: 'מתאים',
  meeting: 'נקבעה שיחה',
  followup: 'פולואפ אחרי מחיר',
  won: 'נסגר כלקוח',
  lost: 'לא נסגר',
  unfit: 'לא מתאים',
}

/** What each stage means, for the stage picker. */
export const CRM_STATUS_HINT: Record<CrmStatus, string> = {
  new: 'פנה או הגיב, ועוד לא ענינו לו',
  talking: 'אנחנו בשיחה, מבררים צרכים',
  fit: 'הצרכים ברורים והוא מתאים. עוד לא נקבעה שיחה',
  meeting: 'נקבעה שיחת התאמה או מכירה',
  followup: 'שמע מחיר ועוד לא החליט',
  won: 'הפך ללקוח',
  lost: 'לא נסגר הפעם',
  unfit: 'לא מתאים לשירות',
}

export const CRM_SOURCES: CrmSource[] = ['instagram', 'whatsapp', 'facebook', 'referral', 'website', 'paid', 'other']

export const CRM_SOURCE_LABEL: Record<CrmSource, string> = {
  instagram: 'אינסטגרם',
  whatsapp: 'וואטסאפ',
  facebook: 'פייסבוק',
  referral: 'המלצה',
  website: 'אתר',
  paid: 'ממומן',
  other: 'אחר',
}

/** The name of the money table's income line for the payments from a source. */
export const salesLineName = (source: CrmSource) => `מכירות · ${CRM_SOURCE_LABEL[source]}`

/** The total and the count of payments of each source, biggest first. */
export function bySourceOf(sales: FinanceSale[]) {
  const sums = new Map<CrmSource, { total: number; count: number }>()
  for (const sale of sales) {
    const s = sums.get(sale.source) ?? { total: 0, count: 0 }
    s.total += sale.amount
    s.count += 1
    sums.set(sale.source, s)
  }
  return [...sums.entries()].map(([source, s]) => ({ source, ...s })).sort((a, b) => b.total - a.total)
}

/** The heat of a lead, apart from its stage (the order of Yarin's method). */
export const CRM_HEATS: CrmHeat[] = [1, 2, 3, 4]

export const CRM_HEAT_LABEL: Record<CrmHeat, string> = {
  1: 'פנו אלינו מיוזמתם',
  2: 'הגיבו לקריאה לפעולה',
  3: 'פנייה חמה אחרי אינטראקציה',
  4: 'פנייה קרה',
}

export const CRM_HEAT_SHORT: Record<CrmHeat, string> = {
  1: 'פנו אלינו',
  2: 'הגיבו לקריאה',
  3: 'חמה',
  4: 'קרה',
}

/** The order of work: a lead without heat comes after the warm ones and before the cold ones. */
export const heatRank = (heat: CrmHeat | null) => (heat === null ? 3.5 : heat)

/** Today as an Israel day ("YYYY-MM-DD"), and a day some days from it. */
export function israelDay(offset = 0): string {
  const date = new Date(Date.now() + offset * 86_400_000)
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem', year: 'numeric', month: '2-digit', day: '2-digit' }).format(date)
}

/** "2026-12-06" -> "6.12" (this year) or "6.12.25". */
export function dayLabel(day: string): string {
  const [year, month, d] = day.split('-').map(Number) as [number, number, number]
  const thisYear = Number(israelDay().slice(0, 4))
  return year === thisYear ? `${d}.${month}` : `${d}.${month}.${String(year).slice(2)}`
}

/** A link that opens WhatsApp with an Israeli number (a leading 0 becomes the 972 country code). */
export function whatsappLink(phone: string): string | null {
  let digits = phone.replace(/\D/g, '')
  if (digits.startsWith('0')) digits = `972${digits.slice(1)}`
  return digits.length >= 9 ? `https://wa.me/${digits}` : null
}

/** The icon of each stage: a stage never shows by its color alone. */
export const CRM_STATUS_ICON: Record<CrmStatus, IconName> = {
  new: 'inbox',
  talking: 'chat',
  fit: 'target',
  meeting: 'calendar',
  followup: 'clock',
  won: 'check',
  lost: 'x',
  unfit: 'eyeOff',
}

export const CRM_LOST_REASONS: CrmLostReason[] = ['price', 'timing', 'no-answer', 'not-fit', 'competitor', 'other']

/** Why a lead did not close. */
export const CRM_LOST_REASON_LABEL: Record<CrmLostReason, string> = {
  price: 'המחיר',
  timing: 'לא הזמן המתאים',
  'no-answer': 'הפסיקו לענות',
  'not-fit': 'לא מתאים להם',
  competitor: 'הלכו למישהו אחר',
  other: 'סיבה אחרת',
}

/** A content item on the content board that a lead can point at ("came from this post"). The CRM page gets the list. */
export type CrmContentChoice = { id: string; title: string; publishOn: string | null; platform: string; published: boolean }

/** The content item that brought the lead. The field is newer than the shared lead type, so it is read here. */
export const contentIdOf = (lead: CrmLead): string | null => (lead as CrmLead & { contentId?: string | null }).contentId ?? null

/** The title and the publish day of a content item, for a menu. */
export const contentChoiceLabel = (c: CrmContentChoice) => (c.publishOn ? `${c.title} · ${dayLabel(c.publishOn)}` : c.title)

export const CRM_LOG_KINDS: CrmLogKind[] = ['call', 'meeting', 'message', 'followup']

export const CRM_LOG_LABEL: Record<CrmLogKind, string> = {
  call: 'שיחה',
  meeting: 'פגישה',
  message: 'הודעה',
  followup: 'פולואפ',
}

export const CRM_LOG_ICON: Record<CrmLogKind, IconName> = {
  call: 'phone',
  meeting: 'briefcase',
  message: 'chat',
  followup: 'refresh',
}

/** Whole days from one "YYYY-MM-DD" to another (negative when `to` is earlier). */
export function daysBetween(from: string, to: string): number {
  const utc = (day: string) => {
    const [y, m, d] = day.split('-').map(Number) as [number, number, number]
    return Date.UTC(y, m - 1, d)
  }
  return Math.round((utc(to) - utc(from)) / 86_400_000)
}

/** A follow-up day that has come (today or earlier). */
export const isDue = (lead: CrmLead, today: string) => !lead.optOut && lead.followUpOn !== null && lead.followUpOn <= today

/** A new lead that nobody answered yet, with no later day set (Yarin: "פניות שמחכות למענה"). */
export const isWaiting = (lead: CrmLead, today: string) => lead.status === 'new' && !lead.optOut && !(lead.followUpOn !== null && lead.followUpOn > today)

/** Does the lead match the search text? Name, phone (digits only), what they want and the notes. */
export function matchesSearch(lead: CrmLead, query: string): boolean {
  const q = query.trim().toLowerCase()
  if (!q) return true
  const digits = q.replace(/\D/g, '')
  if (digits.length >= 3 && lead.phone.replace(/\D/g, '').includes(digits)) return true
  return [lead.name, lead.want, lead.notes, lead.stuck].some((text) => text.toLowerCase().includes(q))
}

// ---------- The conversion calculator ----------

/** The assumptions before the CRM has enough real numbers (the ones of Yarin's original calculator). */
export const PLAN_DEFAULTS = { closeRate: 25, callRate: 40, weeks: 4 }
/** How much the CRM needs before its rates mean something. */
export const PLAN_MIN_LEADS = 20
export const PLAN_MIN_CALLS = 8
export const PLAN_MIN_DEALS = 3

/** What a plan asks for in a month and in a week. Every count goes up to a whole number; the server does the same for Adi. */
export function planNumbers(p: SalesPlanInput) {
  const clients = Math.ceil(p.income / p.deal)
  const calls = Math.ceil((clients * 100) / p.closeRate)
  const leads = Math.ceil((calls * 100) / p.callRate)
  const week = (n: number) => Math.ceil(n / p.weeks)
  return { month: { clients, calls, leads }, week: { clients: week(clients), calls: week(calls), leads: week(leads) } }
}

/**
 * The real rates of the CRM, from the leads of the last 3 months: the leads that got to a sales call, and the calls
 * that became clients (only calls whose lead is no longer open). Null when there is not enough data yet.
 */
export function measuredPlan(leads: CrmLead[], today: string) {
  const from = `${monthBefore(monthBefore(today.slice(0, 7)))}-01`
  const cohort = leads.filter((l) => l.receivedOn >= from)
  const calls = cohort.filter((l) => l.meetingOn !== null)
  const decided = calls.filter((l) => !CRM_OPEN.includes(l.status))
  const won = decided.filter((l) => l.status === 'won').length
  const priced = leads.filter((l) => l.status === 'won' && l.value !== null && l.value > 0 && (l.wonOn ?? l.receivedOn) >= from)
  return {
    leads: cohort.length,
    calls: calls.length,
    decided: decided.length,
    deals: priced.length,
    callRate: cohort.length >= PLAN_MIN_LEADS ? Math.round((calls.length / cohort.length) * 100) : null,
    closeRate: decided.length >= PLAN_MIN_CALLS ? Math.round((won / decided.length) * 100) : null,
    deal: priced.length >= PLAN_MIN_DEALS ? Math.round(priced.reduce((sum, l) => sum + l.value!, 0) / priced.length) : null,
  }
}

/**
 * The work of the last 7 days (today too), to hold next to the weekly goal: new leads, sales calls booked, new
 * clients. And the money of this month, kept apart: the value of the deals that closed and the money that came in.
 */
export function planProgress(leads: CrmLead[], today: string) {
  const inWeek = (day: string | null) => day !== null && day <= today && daysBetween(day, today) < 7
  const month = today.slice(0, 7)
  let dealValue = 0
  let received = 0
  for (const l of leads) {
    if (l.status === 'won' && l.wonOn?.startsWith(month)) dealValue += l.value ?? 0
    for (const p of l.payments) if (p.on.startsWith(month)) received += p.amount
  }
  return {
    week: {
      leads: leads.filter((l) => inWeek(l.receivedOn)).length,
      calls: leads.filter((l) => inWeek(l.meetingOn)).length,
      clients: leads.filter((l) => l.status === 'won' && inWeek(l.wonOn)).length,
    },
    dealValue,
    received,
  }
}

// ---------- The "money map" lesson in the money tables ----------

/** A line that a row of the lesson wrote, and that still follows it. */
export const isLessonLine = (origin: string | undefined) => Boolean(origin && origin.startsWith('l02:') && !origin.startsWith('l02:gone:'))

/** Where a cell's number comes from: the lesson wrote it, or the customer changed it here. */
export function cellOrigin(line: FinanceLine, month: string): { mark: 'lesson' | 'own'; title: string } | null {
  if (!isLessonLine(line.origin)) return null
  const fromLesson = line.lesson?.[month]
  if (fromLesson === undefined) return null
  const at = line.cells?.[month]?.at
  const when = at ? ` עודכן ב־${new Date(at).toLocaleDateString('he-IL', { day: 'numeric', month: 'numeric', year: '2-digit' })}.` : ''
  if (line.values[month] === fromLesson) return { mark: 'lesson', title: `מהשיעור ״מפת הכסף״. תיקון בשיעור מעדכן את המספר הזה.${when}` }
  return { mark: 'own', title: `שיניתם כאן, ולכן המספר נשאר שלכם. בשיעור כתוב ${signedShekels(fromLesson)}.${when}` }
}
