import type { Worksheet, WorksheetAnswers, WorksheetField } from './content.ts'

// The rules that bring the "money map" lesson (lesson 02, "מפת הכסף שלי") into the money area of the business
// (Yarin, 14 Dec: "everything the customer enters in the lesson moves by itself into their money management").
// This file has no database in it, so the rules are checked by a script (server/scripts/money-lesson-check.ts).
//
// ONE SOURCE FOR EACH NUMBER
// - A row of the lesson becomes a line of the money area, and the line remembers what the lesson wrote in it.
// - While a cell (or a name) still holds what the lesson wrote, it follows the lesson: a fix in the lesson fixes it.
// - A cell that the customer changed in the money area is theirs. The lesson never writes over it.
// - A line that the customer removed in the money area does not come back.
// - A month of the business table that already has the customer's own income (or expenses) does not get the
//   lesson's numbers on top: they wait for the customer's choice, so no shekel is counted twice.
// - Nothing is guessed. A cell that is not a clear amount ("חסר נתון", a range) stays empty and is listed.

export const MAX_MONEY = 5_000_000
export const MAX_DEBT = 50_000_000

// ---------- Reading amounts and months ----------

/** A cell as a ₪ amount. null: empty, words, a range or a sum that is too big. Zero is a real answer. */
export function amountOf(cell: unknown, max = MAX_MONEY): number | null {
  const text = String(cell ?? '')
    .replace(/[‎‏‪-‮]/g, '')
    .trim()
  if (!text) return null
  // "2,000-3,000" and "2000 עד 3000" are not one number.
  if (/\d\s*(?:[-–—]|עד)\s*\d/.test(text)) return null
  const clean = text.replace(/[₪\s]|ש["״']?ח|שקל(?:ים)?|ש״ח|nis/gi, '').replace(/^כ-?/, '')
  let value: number | null = null
  const plain = /^(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?$/.exec(clean)
  // "12.500" is twelve thousand five hundred (a dot between thousands), not twelve and a half.
  const dotted = /^\d{1,3}(?:\.\d{3})+$/.exec(clean)
  const thousands = /^(\d+(?:\.\d+)?)(k|אלף)$/i.exec(clean)
  if (dotted) value = Number(clean.replace(/\./g, ''))
  else if (plain) value = Number(clean.replace(/,/g, ''))
  else if (thousands) value = Number(thousands[1]) * 1000
  if (value === null || !Number.isFinite(value) || value < 0 || value > max) return null
  return Math.round(value * 100) / 100
}

const HEBREW_MONTHS: [RegExp, number][] = [
  [/ינו/, 1],
  [/פבר/, 2],
  [/מר[ץסצ]/, 3],
  [/אפר/, 4],
  [/מאי/, 5],
  [/יונ/, 6],
  [/יול/, 7],
  [/אוג/, 8],
  [/ספט/, 9],
  [/אוק/, 10],
  [/נוב/, 11],
  [/דצמ/, 12],
]
const ENGLISH_MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']

const key = (year: number, month: number) => `${year}-${String(month).padStart(2, '0')}`
export const monthBefore = (m: string) => {
  const [year, month] = m.split('-').map(Number) as [number, number]
  return month === 1 ? key(year - 1, 12) : key(year, month - 1)
}
export const monthAfter = (m: string) => {
  const [year, month] = m.split('-').map(Number) as [number, number]
  return month === 12 ? key(year + 1, 1) : key(year, month + 1)
}

/**
 * The month that a cell names ("אוקטובר", "10/26", "2026-10", "oct"). Without a year it is the newest such month
 * that is not after `limit` (the month the lesson was filled in). null when the cell names no month.
 */
export function monthOf(cell: unknown, limit: string): string | null {
  const text = String(cell ?? '')
    .replace(/[‎‏]/g, '')
    .trim()
    .toLowerCase()
  if (!text) return null
  const [limitYear, limitMonth] = limit.split('-').map(Number) as [number, number]
  let month: number | null = null
  let year: number | null = null

  const iso = /\b(20\d{2})[-/.](0?[1-9]|1[0-2])\b/.exec(text)
  const slashed = /\b(0?[1-9]|1[0-2])[/.-](20\d{2}|\d{2})\b/.exec(text)
  if (iso) {
    year = Number(iso[1])
    month = Number(iso[2])
  } else if (slashed) {
    month = Number(slashed[1])
    year = Number(slashed[2]) < 100 ? 2000 + Number(slashed[2]) : Number(slashed[2])
  } else {
    for (const [pattern, n] of HEBREW_MONTHS) if (pattern.test(text)) month = month ?? n
    if (month === null) {
      const i = ENGLISH_MONTHS.findIndex((name) => new RegExp(`\\b${name}`).test(text))
      if (i >= 0) month = i + 1
    }
    // A bare month number ("10", "חודש 10") names a month. 1 to 3 do not: they are "month 1" to "month 3" of the
    // lesson, and those go by their place.
    if (month === null) {
      const bare = /^(?:חודש\s*)?(0?[4-9]|1[0-2])$/.exec(text)
      if (bare) month = Number(bare[1])
    }
    const withYear = /\b(20\d{2})\b/.exec(text)
    if (withYear) year = Number(withYear[1])
  }
  if (month === null) return null
  if (year === null) year = month <= limitMonth ? limitYear : limitYear - 1
  return key(year, month)
}

// ---------- The fields of the lesson ----------

export type Role = 'personalIncome' | 'businessIncome' | 'personalExpenses' | 'businessExpenses' | 'unclear' | 'balance' | 'savings' | 'liabilities'

const BY_ID: Record<string, Role> = {
  personal_income: 'personalIncome',
  business_income: 'businessIncome',
  personal_expenses: 'personalExpenses',
  business_expenses: 'businessExpenses',
  unclear_expenses: 'unclear',
  available_balance: 'balance',
  liquid_savings: 'savings',
  liabilities: 'liabilities',
}
const TABLE_ROLES: Role[] = ['personalIncome', 'businessIncome', 'personalExpenses', 'businessExpenses', 'liabilities']

/** What a field of a worksheet holds: by its id (the plan of 2026-12), and otherwise by its label and columns. */
export function roleOf(field: WorksheetField): Role | null {
  const byId = BY_ID[field.id]
  if (byId) return (field.type === 'table') === TABLE_ROLES.includes(byId) ? byId : null
  const columns = field.columns.join(' | ')
  if (field.type === 'table') {
    if (/שווי עסקאות|עסקאות שנסגרו/.test(columns) && /התקבל/.test(columns)) return 'businessIncome'
    if (/יתרת/.test(columns) && /החזר/.test(columns)) return 'liabilities'
    if (/סכום/.test(columns) && /קבוע/.test(columns)) return /אישי/.test(field.label) ? 'personalExpenses' : /עסק/.test(field.label) ? 'businessExpenses' : null
    if (/הכנס/.test(field.label) && /אישי/.test(field.label) && field.columns.filter((c) => /חודש/.test(c)).length >= 2) return 'personalIncome'
    return null
  }
  if (field.type === 'list') return /הוצא/.test(field.label) && /לא ברור/.test(field.label) ? 'unclear' : null
  if (/יתרה זמינה/.test(field.label)) return 'balance'
  if (/חסכונות/.test(field.label)) return 'savings'
  return null
}

export type MoneyFields = Partial<Record<Role, WorksheetField>>

/** The money fields of a worksheet. null: this is not the money map (it has no income or expenses table). */
export function moneyFields(ws: Worksheet | null | undefined): MoneyFields | null {
  if (!ws?.sections) return null
  const fields: MoneyFields = {}
  for (const section of ws.sections) for (const field of section.fields) {
    const role = roleOf(field)
    if (role && !fields[role]) fields[role] = field
  }
  const tables = TABLE_ROLES.filter((r) => fields[r]).length
  return tables >= 2 && (fields.businessIncome || fields.businessExpenses) ? fields : null
}

// ---------- The lesson as money ----------

export type Unread = { where: string; text: string }
export type LessonMoney = {
  /** The lesson's three months, oldest first. */
  months: string[]
  /** How the months were found: the customer set them, the months they wrote, or the day the lesson was started. */
  monthsFrom: 'customer' | 'answers' | 'date'
  personalIncome: { name: string; values: Record<string, number> }[]
  /** The business in a month: the value of the deals closed, and the money that really came in. */
  business: Record<string, { deals: number | null; received: number | null; note: string }>
  personalExpenses: { name: string; amount: number | null; kind: 'fixed' | 'expense' }[]
  businessExpenses: { name: string; amount: number | null; kind: 'fixed' | 'expense' }[]
  liabilities: { name: string; scope: 'personal' | 'business' | 'unknown'; left: number | null; monthly: number | null }[]
  /** Expenses that the customer could not place as personal or business. They are in no total. */
  unclear: string[]
  balance: { text: string; savings: number | null }
  /** Cells that should hold an amount or a month and do not: they are in no total. */
  unread: Unread[]
}

const cell = (row: string[], i: number) => (i >= 0 ? (row[i] ?? '').trim() : '')
const rowsOf = (value: WorksheetAnswers[string] | undefined): string[][] =>
  Array.isArray(value) ? value.map((row) => (Array.isArray(row) ? row.map((c) => String(c ?? '').trim()) : [String(row ?? '').trim()])) : []
const columnOf = (field: WorksheetField, pattern: RegExp, fallback: number) => {
  const i = field.columns.findIndex((c) => pattern.test(c))
  return i >= 0 ? i : fallback
}

/** The three months that end with `last`, oldest first. */
export const threeMonths = (last: string) => [monthBefore(monthBefore(last)), monthBefore(last), last]

/**
 * Reads the lesson. `started` is the month the customer first saved the lesson: "the last three months" end with the
 * month before it, unless the customer wrote the months themselves (the business income table has a month column) or
 * set them in the money area (`anchor`, the last of the three).
 */
export function readLesson(fields: MoneyFields, answers: WorksheetAnswers, options: { started: string; anchor?: string | null }): LessonMoney {
  const unread: Unread[] = []
  const note = (where: string, text: string) => {
    if (text && unread.length < 20) unread.push({ where, text: text.slice(0, 80) })
  }
  const amount = (where: string, text: string, max = MAX_MONEY) => {
    const value = amountOf(text, max)
    if (value === null) note(where, text)
    return value
  }

  // The business income rows first: the months that the customer wrote there name the lesson's three months.
  const incomeField = fields.businessIncome
  const incomeRows = incomeField ? rowsOf(answers[incomeField.id]).filter((r) => r.some(Boolean)) : []
  const monthAt = incomeField ? columnOf(incomeField, /^חודש/, 0) : 0
  const written = incomeRows.map((r) => monthOf(cell(r, monthAt), options.started))
  const named = written.filter((m): m is string => m !== null)
  const anchor = options.anchor || (named.length ? named.reduce((a, b) => (a > b ? a : b)) : monthBefore(options.started))
  const months = threeMonths(anchor)
  const monthsFrom: LessonMoney['monthsFrom'] = options.anchor ? 'customer' : named.length ? 'answers' : 'date'
  // Rows that go from the newest month down: then "month 1" is the newest too.
  const down = named.length >= 2 && named.every((m, i) => i === 0 || m < named[i - 1]!)
  const byPlace = (i: number) => (i < 3 ? (down ? months[2 - i]! : months[i]!) : null)

  const business: LessonMoney['business'] = {}
  if (incomeField) {
    const dealsAt = columnOf(incomeField, /שווי|נסגר/, 1)
    const receivedAt = columnOf(incomeField, /התקבל|בפועל/, 2)
    const noteAt = columnOf(incomeField, /הער/, 3)
    incomeRows.forEach((row, i) => {
      const dealsText = cell(row, dealsAt)
      const receivedText = cell(row, receivedAt)
      if (!dealsText && !receivedText) return
      // A row with no clear month goes by its place, but only when no row names a month: beside named months a
      // place could put the money in the wrong month, so the row waits and is listed.
      const month = written[i] ?? (named.length ? null : byPlace(i))
      if (!month) {
        note(`${incomeField.label} · חודש לא ברור`, cell(row, monthAt) || `שורה ${i + 1}`)
        return
      }
      const deals = dealsText ? amount(`${incomeField.label} · שווי עסקאות`, dealsText) : null
      const received = receivedText ? amount(`${incomeField.label} · כסף שהתקבל`, receivedText) : null
      const had = business[month]
      // Two rows of one month are added together.
      business[month] = {
        deals: deals === null ? (had?.deals ?? null) : (had?.deals ?? 0) + deals,
        received: received === null ? (had?.received ?? null) : (had?.received ?? 0) + received,
        note: [had?.note, cell(row, noteAt)].filter(Boolean).join(' · ').slice(0, 200),
      }
    })
  }

  const personalIncome: LessonMoney['personalIncome'] = []
  const personalField = fields.personalIncome
  if (personalField) {
    rowsOf(answers[personalField.id]).forEach((row) => {
      const name = cell(row, 0)
      const values: Record<string, number> = {}
      // The columns after the name are the months, in the order of the lesson.
      row.slice(1, 4).forEach((text, j) => {
        const month = byPlace(j)
        if (!text || !month) return
        const value = amount(`${personalField.label} · ${name || 'בלי שם'}`, text)
        if (value !== null) values[month] = value
      })
      if (name || Object.keys(values).length) personalIncome.push({ name: name || 'הכנסה אישית', values })
    })
  }

  const expenses = (field: WorksheetField | undefined) => {
    if (!field) return []
    const amountAt = columnOf(field, /סכום/, 1)
    const kindAt = columnOf(field, /קבוע|משתנ/, 2)
    return rowsOf(answers[field.id]).flatMap((row) => {
      const name = cell(row, 0)
      const text = cell(row, amountAt)
      if (!name && !text) return []
      const kind = /קבוע/.test(cell(row, kindAt)) && !/משתנ/.test(cell(row, kindAt)) ? ('fixed' as const) : ('expense' as const)
      return [{ name: name || 'הוצאה בלי שם', amount: text ? amount(`${field.label} · ${name || 'בלי שם'}`, text) : null, kind }]
    })
  }

  const liabilities: LessonMoney['liabilities'] = []
  const debtField = fields.liabilities
  if (debtField) {
    const scopeAt = columnOf(debtField, /אישי|עסקי/, 1)
    const leftAt = columnOf(debtField, /יתרת/, 2)
    const monthlyAt = columnOf(debtField, /החזר/, 3)
    for (const row of rowsOf(answers[debtField.id])) {
      const name = cell(row, 0)
      const [scopeText, leftText, monthlyText] = [cell(row, scopeAt), cell(row, leftAt), cell(row, monthlyAt)]
      if (!name && !leftText && !monthlyText) continue
      const personal = /איש/.test(scopeText)
      const ofBusiness = /עסק/.test(scopeText)
      liabilities.push({
        name: name || 'התחייבות בלי שם',
        scope: personal === ofBusiness ? 'unknown' : personal ? 'personal' : 'business',
        left: leftText ? amount(`${debtField.label} · ${name || 'בלי שם'}`, leftText, MAX_DEBT) : null,
        monthly: monthlyText ? amount(`${debtField.label} · ${name || 'בלי שם'}`, monthlyText) : null,
      })
    }
  }

  const unclearValue = fields.unclear ? answers[fields.unclear.id] : undefined
  const unclear = (Array.isArray(unclearValue) ? unclearValue.map((v) => (Array.isArray(v) ? v.join(' ') : String(v ?? '')).trim()) : typeof unclearValue === 'string' ? unclearValue.split(/\n+/).map((l) => l.trim()) : [])
    .filter(Boolean)
    .map((l) => l.slice(0, 120))
    .slice(0, 12)

  const savingsValue = fields.savings ? answers[fields.savings.id] : undefined
  const savings = typeof savingsValue === 'number' ? (savingsValue >= 0 && savingsValue <= MAX_DEBT ? savingsValue : null) : savingsValue ? amountOf(savingsValue, MAX_DEBT) : null
  const balanceValue = fields.balance ? answers[fields.balance.id] : undefined

  return {
    months,
    monthsFrom,
    personalIncome,
    business,
    personalExpenses: expenses(fields.personalExpenses),
    businessExpenses: expenses(fields.businessExpenses),
    liabilities,
    unclear,
    balance: { text: typeof balanceValue === 'string' || typeof balanceValue === 'number' ? String(balanceValue).trim().slice(0, 200) : '', savings },
    unread,
  }
}

/** True when the lesson has nothing that the money area can use. */
export const isEmptyLesson = (m: LessonMoney) =>
  m.personalIncome.length + m.personalExpenses.length + m.businessExpenses.length + m.liabilities.length + Object.keys(m.business).length === 0 && !m.balance.text && m.balance.savings === null && m.unclear.length === 0

// ---------- From the lesson to lines ----------

export type Kind = 'income' | 'fixed' | 'expense' | 'debt'
/** What the lesson last wrote in a line: its name, its kind and its cells. */
export type Synced = { name: string; kind: string; values: Record<string, number> }
export type Line = { id: string; kind: Kind; name: string; values: Record<string, number>; origin: string; synced: Synced | null; cells?: Cells | null }
export type Want = { origin: string; kind: Kind; name: string; values: Record<string, number> }
export type DebtSynced = { name: string; left: number; monthly: number | null }
export type Debt = { id: string; name: string; left: number; monthly: number | null; origin: string; synced: DebtSynced | null }
export type DebtWant = { origin: string; name: string; left: number; monthly: number | null }

/** Every line and debt that a lesson wrote starts with this. */
export const ORIGIN = 'l02:'
/** A line whose row left the lesson, but which the customer changed here: it stays, as theirs. */
export const GONE = 'l02:gone:'
export const fromLesson = (origin: string | null | undefined) => Boolean(origin && origin.startsWith(ORIGIN) && !origin.startsWith(GONE))
export const BUSINESS_INCOME_NAME = 'הכנסות מהעסק (מפת הכסף)'

const slug = (name: string) =>
  name
    .normalize('NFKC')
    .toLowerCase()
    .replace(/["'׳״`.,:;()[\]\-–—_/\\|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 50)

/** A stable key per row: its name; rows with one name get a number. */
function keys(prefix: string, names: string[]): string[] {
  const seen = new Map<string, number>()
  return names.map((name, i) => {
    const base = slug(name) || `#${i + 1}`
    const n = (seen.get(base) ?? 0) + 1
    seen.set(base, n)
    return `${ORIGIN}${prefix}:${base}${n > 1 ? `~${n}` : ''}`
  })
}

const everyMonth = (months: string[], amount: number | null) => (amount === null ? {} : Object.fromEntries(months.map((m) => [m, amount])))
const clipName = (name: string) => name.slice(0, 60)

export type Wanted = {
  business: Want[]
  personal: Want[]
  businessDebts: DebtWant[]
  personalDebts: DebtWant[]
  /** Liabilities with no "personal or business": they are in no table until the customer says which. */
  unplaced: string[]
}

/**
 * The lines that the lesson asks for.
 * - The money that came into the business is one income line; the value of the deals stays apart (turnover).
 * - An expense is the monthly average of the lesson's three months, so it stands in each of the three.
 * - A liability is a debt (what is left) and a repayment line (it comes off the cash flow, not the profit).
 */
export function wantedOf(m: LessonMoney): Wanted {
  const received = Object.fromEntries(Object.entries(m.business).flatMap(([month, b]) => (b.received === null ? [] : [[month, b.received]])))
  const business: Want[] = Object.keys(received).length ? [{ origin: `${ORIGIN}bi`, kind: 'income', name: BUSINESS_INCOME_NAME, values: received }] : []
  const be = keys('be', m.businessExpenses.map((e) => e.name))
  m.businessExpenses.forEach((e, i) => business.push({ origin: be[i]!, kind: e.kind, name: clipName(e.name), values: everyMonth(m.months, e.amount) }))

  const personal: Want[] = []
  const pi = keys('pi', m.personalIncome.map((r) => r.name))
  m.personalIncome.forEach((r, i) => personal.push({ origin: pi[i]!, kind: 'income', name: clipName(r.name), values: r.values }))
  const pe = keys('pe', m.personalExpenses.map((e) => e.name))
  m.personalExpenses.forEach((e, i) => personal.push({ origin: pe[i]!, kind: e.kind, name: clipName(e.name), values: everyMonth(m.months, e.amount) }))

  const businessDebts: DebtWant[] = []
  const personalDebts: DebtWant[] = []
  const unplaced: string[] = []
  const placed = m.liabilities.filter((l) => l.scope !== 'unknown')
  const dk = keys('d', placed.map((l) => l.name))
  placed.forEach((l, i) => {
    const base = dk[i]!.slice(`${ORIGIN}d:`.length)
    const lines = l.scope === 'business' ? business : personal
    if (l.left !== null) (l.scope === 'business' ? businessDebts : personalDebts).push({ origin: `${ORIGIN}${l.scope === 'business' ? 'bd' : 'pd'}:${base}`, name: clipName(l.name), left: Math.round(l.left), monthly: l.monthly === null ? null : Math.round(l.monthly) })
    if (l.monthly !== null) lines.push({ origin: `${ORIGIN}${l.scope === 'business' ? 'br' : 'pr'}:${base}`, kind: 'debt', name: clipName(l.name), values: everyMonth(m.months, l.monthly) })
  })
  for (const l of m.liabilities) if (l.scope === 'unknown') unplaced.push(l.name)
  return { business, personal, businessDebts, personalDebts, unplaced }
}

// ---------- The merge ----------

export type Group = 'income' | 'expenses' | 'debt'
export const groupOf = (kind: string): Group => (kind === 'income' ? 'income' : kind === 'debt' ? 'debt' : 'expenses')
/** Numbers of the lesson that wait for the customer: the month already has their own numbers in the table. */
export type Held = { key: string; group: Group; month: string; lesson: number; table: number }

export type MergeOptions = {
  /** Origins that the customer removed in the money area. */
  removed: ReadonlySet<string>
  /** The customer's answers for held numbers, by `group:month`: 'add' or 'skip'. */
  choices: Readonly<Record<string, string>>
  /** Hold the lesson's numbers back in a month that has the customer's own (the business table). */
  hold: boolean
  max: number
  newId: () => string
}

const sameCells = (a: Record<string, number>, b: Record<string, number>) => {
  const months = new Set([...Object.keys(a), ...Object.keys(b)])
  for (const m of months) if (a[m] !== b[m]) return false
  return true
}

/**
 * Brings the lesson's lines into a table. It returns new objects; the lines it was given are not changed.
 * `full`: how many lines of the lesson did not fit (the table has a line limit).
 */
export function mergeLines(lines: Line[], want: Want[], o: MergeOptions): { lines: Line[]; held: Held[]; full: number } {
  const out: Line[] = lines.map((l) => ({ ...l, values: { ...l.values }, synced: l.synced ? { ...l.synced, values: { ...l.synced.values } } : null }))
  const own = out.filter((l) => !fromLesson(l.origin))
  const ownSum = (group: Group, month: string) => own.reduce((sum, l) => (groupOf(l.kind) === group && typeof l.values[month] === 'number' ? sum + Math.abs(l.values[month]!) : sum), 0)
  const held = new Map<string, Held>()
  let full = 0

  /** Writes the lesson's cells into a line. Returns true when the line holds a value afterwards. */
  const write = (line: Line, w: Want, fresh: boolean) => {
    const synced: Synced = line.synced ?? { name: w.name, kind: w.kind, values: {} }
    const group = groupOf(w.kind)
    for (const month of new Set([...Object.keys(synced.values), ...Object.keys(w.values)])) {
      const [current, last, next] = [line.values[month], synced.values[month], w.values[month]]
      if (!fresh && current !== last) {
        // The customer changed this cell here: it stays as they set it.
        if (next === undefined) delete synced.values[month]
        else synced.values[month] = next
        continue
      }
      if (next === undefined) {
        delete line.values[month]
        delete synced.values[month]
        continue
      }
      const choice = o.choices[`${group}:${month}`]
      const theirs = o.hold && last === undefined ? ownSum(group, month) : 0
      if (theirs > 0 && choice !== 'add') {
        if (choice !== 'skip') {
          const key = `${group}:${month}`
          const h = held.get(key) ?? { key, group, month, lesson: 0, table: theirs }
          h.lesson += next
          held.set(key, h)
        }
        continue
      }
      line.values[month] = next
      synced.values[month] = next
    }
    if (fresh || line.name === synced.name) line.name = w.name
    if (fresh || line.kind === synced.kind) line.kind = w.kind
    synced.name = w.name
    synced.kind = w.kind
    line.synced = synced
  }

  const wanted = new Map(want.map((w) => [w.origin, w]))
  for (const line of out) {
    if (!fromLesson(line.origin)) continue
    const w = wanted.get(line.origin)
    if (w) {
      write(line, w, false)
      wanted.delete(line.origin)
      continue
    }
    // The row left the lesson. A line that the customer never touched here leaves with it; a changed one stays.
    const s = line.synced
    const untouched = !s || (line.name === s.name && line.kind === s.kind && sameCells(line.values, s.values))
    if (untouched) line.origin = '\u0000drop'
    else {
      line.origin = `${GONE}${line.origin.slice(ORIGIN.length)}`.slice(0, 160)
      line.synced = null
    }
  }
  let kept = out.filter((l) => l.origin !== '\u0000drop')

  for (const w of wanted.values()) {
    if (o.removed.has(w.origin)) continue
    const line: Line = { id: o.newId(), kind: w.kind, name: w.name, values: {}, origin: w.origin, synced: null }
    write(line, w, true)
    // A line whose every number waits for the customer's choice comes in when they choose.
    if (Object.keys(w.values).length > 0 && Object.keys(line.values).length === 0) continue
    if (kept.length >= o.max) {
      full += 1
      continue
    }
    kept = [...kept, line]
  }
  return { lines: kept, held: [...held.values()].sort((a, b) => a.month.localeCompare(b.month) || a.group.localeCompare(b.group)), full }
}

/** The same rule for the list of debts: a field that still holds what the lesson wrote follows the lesson. */
export function mergeDebts(debts: Debt[], want: DebtWant[], o: Pick<MergeOptions, 'removed' | 'max' | 'newId'>): { debts: Debt[]; full: number } {
  const wanted = new Map(want.map((w) => [w.origin, w]))
  const out: Debt[] = []
  let full = 0
  for (const debt of debts) {
    if (!fromLesson(debt.origin)) {
      out.push({ ...debt })
      continue
    }
    const w = wanted.get(debt.origin)
    const s = debt.synced
    if (!w) {
      if (s && (debt.name !== s.name || debt.left !== s.left || debt.monthly !== s.monthly)) out.push({ ...debt, origin: `${GONE}${debt.origin.slice(ORIGIN.length)}`.slice(0, 160), synced: null })
      continue
    }
    wanted.delete(debt.origin)
    out.push({
      ...debt,
      name: !s || debt.name === s.name ? w.name : debt.name,
      left: !s || debt.left === s.left ? w.left : debt.left,
      monthly: !s || debt.monthly === s.monthly ? w.monthly : debt.monthly,
      synced: { name: w.name, left: w.left, monthly: w.monthly },
    })
  }
  for (const w of wanted.values()) {
    if (o.removed.has(w.origin)) continue
    if (out.length >= o.max) {
      full += 1
      continue
    }
    out.push({ id: o.newId(), name: w.name, left: w.left, monthly: w.monthly, origin: w.origin, synced: { name: w.name, left: w.left, monthly: w.monthly } })
  }
  return { debts: out, full }
}

/**
 * The starting table of a customer who never saved the money table holds rough numbers from the monthly update (one
 * income line, one expenses line). Where the lesson has the month's real numbers, the rough number steps aside, so
 * the month is not counted twice. Lines that end with no number are left out.
 */
export function withoutSeeds(lines: Line[], seeds: { income: string; expenses: string }, want: Want[]): Line[] {
  const covered = (group: Group) => new Set(want.filter((w) => groupOf(w.kind) === group).flatMap((w) => Object.keys(w.values)))
  const income = covered('income')
  const expenses = covered('expenses')
  return lines.flatMap((line) => {
    const drop = line.name === seeds.income && line.kind === 'income' ? income : line.name === seeds.expenses && line.kind !== 'income' ? expenses : null
    const values = drop ? Object.fromEntries(Object.entries(line.values).filter(([m]) => !drop.has(m))) : line.values
    return Object.keys(values).length ? [{ ...line, values }] : []
  })
}

/** What is left in a month: income less expenses less repayments. null when the income of the month is not known. */
export function leftOf(lines: Pick<Line, 'kind' | 'values'>[], month: string): number | null {
  let income: number | null = null
  let out = 0
  for (const line of lines) {
    const value = line.values[month]
    if (typeof value !== 'number') continue
    if (line.kind === 'income') income = (income ?? 0) + value
    else out += value
  }
  return income === null ? null : income - out
}

// ---------- Each cell: its source, its date, its history; gaps between the lesson and the money area ----------
// Yarin (15 Dec): lesson 02 is the first input; after it, the money area is the source of truth. When the two differ
// for the same month and line, the customer sees the gap and picks the right number. Nothing is added twice: a pick
// only sets the one cell.

/** Who wrote a cell's number: the money-map lesson, or the customer in the money area. '' = not known (older data). */
export type CellSource = 'lesson' | 'customer' | ''
export type CellMeta = {
  s: CellSource
  /** When the number changed (ISO date). */
  at: string
  /** The earlier numbers of the cell, newest first (null = the cell was empty). */
  h?: { v: number | null; s: CellSource; at: string }[]
  /** The customer kept their number against this number of the lesson: the gap shows again only if the lesson changes. */
  kept?: number
}
/** By month ("YYYY-MM"). */
export type Cells = Record<string, CellMeta>
export const CELL_HISTORY = 4

/**
 * The cells' meta after a change from `before` to `after`: a cell whose number changed gets the source and the date,
 * and its old number goes into the history. A cell that did not change keeps its meta. It returns a new object.
 */
export function stampCells(before: Record<string, number>, after: Record<string, number>, cells: Cells | null | undefined, source: Exclude<CellSource, ''>, at: string): Cells | null {
  const out: Cells = { ...(cells ?? {}) }
  let changed = false
  for (const month of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (before[month] === after[month]) continue
    changed = true
    const old = out[month]
    const history = before[month] === undefined && !old ? [] : [{ v: before[month] ?? null, s: old?.s ?? '', at: old?.at ?? '' }, ...(old?.h ?? [])].slice(0, CELL_HISTORY)
    out[month] = { s: source, at, ...(history.length ? { h: history } : {}), ...(old?.kept !== undefined ? { kept: old.kept } : {}) }
  }
  // Nothing changed: the same meta (so a run that changes no number writes nothing).
  if (!changed) return cells ?? null
  return out
}

export type Table = 'business' | 'personal'
/** A month where a line of the lesson has one number in the lesson and another in the money area. */
export type Gap = { key: string; table: Table; lineId: string; name: string; month: string; lesson: number; finance: number; at: string | null }

/** The gaps of a table: a line that follows the lesson, a month with a number on both sides, and the numbers differ. */
export function gapsOf(lines: Line[], table: Table): Gap[] {
  const gaps: Gap[] = []
  for (const line of lines) {
    if (!fromLesson(line.origin) || !line.synced) continue
    for (const [month, lesson] of Object.entries(line.synced.values)) {
      const finance = line.values[month]
      if (typeof finance !== 'number' || finance === lesson || line.cells?.[month]?.kept === lesson) continue
      gaps.push({ key: `${table}:${line.id}:${month}`, table, lineId: line.id, name: line.name, month, lesson, finance, at: line.cells?.[month]?.at || null })
    }
  }
  return gaps.sort((a, b) => b.month.localeCompare(a.month) || a.name.localeCompare(b.name))
}

/** The customer's pick for a gap: the lesson's number, or the number of the money area. */
export type GapPick = { table: Table; line: string; month: string; value: 'lesson' | 'finance' }

/**
 * Applies a pick to the lines (new objects of the merge: it changes them in place). 'lesson' puts the lesson's number
 * in the cell, which then follows the lesson again; 'finance' keeps the number and remembers the lesson's number it was
 * kept against. Returns false when there is no such gap.
 */
export function applyPick(lines: Line[], pick: GapPick, at: string): boolean {
  const line = lines.find((l) => l.id === pick.line)
  const lesson = line?.synced?.values[pick.month]
  if (!line || !fromLesson(line.origin) || lesson === undefined || typeof line.values[pick.month] !== 'number') return false
  if (pick.value === 'lesson') {
    const before = line.values
    line.values = { ...line.values, [pick.month]: lesson }
    const cells = stampCells(before, line.values, line.cells, 'lesson', at) ?? {}
    const { kept: _kept, ...meta } = cells[pick.month] ?? { s: 'lesson' as const, at }
    line.cells = { ...cells, [pick.month]: meta }
    return true
  }
  const meta = line.cells?.[pick.month] ?? { s: '' as const, at: '' }
  line.cells = { ...(line.cells ?? {}), [pick.month]: { ...meta, kept: lesson } }
  return true
}

/** Stamps the lesson's changes: each line of `after` against the line with the same id in `before`. */
export function stampLesson(before: Line[], after: Line[], at: string): void {
  const old = new Map(before.map((l) => [l.id, l]))
  for (const line of after) {
    const prev = old.get(line.id)
    line.cells = stampCells(prev?.values ?? {}, line.values, prev?.cells ?? line.cells, 'lesson', at)
  }
}
