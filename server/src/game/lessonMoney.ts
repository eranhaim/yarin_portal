import { Types } from 'mongoose'
import { FinanceSheet, MAX_DEBTS, MAX_FINANCE_LINES, PersonalMoney, type FinanceKind } from '../models/Business.ts'
import { Customer, type CustomerDoc } from '../models/Customer.ts'
import { WorksheetResponse } from '../models/Game.ts'
import { learnerTasks, Plan, type PlanDoc, type TaskDoc } from '../models/Plan.ts'
import { currentMonth } from './business.ts'
import type { Worksheet, WorksheetAnswers } from './content.ts'
import { earliestMonth, lessonCells, type CellsView, SEED_EXPENSES, SEED_INCOME, sheetOf, sheetTotals, syncReports } from './finance.ts'
import {
  applyPick,
  fromLesson,
  gapsOf,
  GONE,
  isEmptyLesson,
  mergeDebts,
  mergeLines,
  moneyFields,
  readLesson,
  stampLesson,
  wantedOf,
  withoutSeeds,
  type Debt,
  type DebtSynced,
  type DebtWant,
  type Cells,
  type Gap,
  type GapPick,
  type Held,
  type Line,
  type MoneyFields,
  type Synced,
  type Unread,
  type Want,
} from './lessonMoneyRules.ts'

// The "money map" lesson (lesson 02) builds the customer's money area: its rows become lines of the business table,
// of the personal table and of the debts. The rules are in lessonMoneyRules.ts; this file reads and writes.
//
// It runs when the customer saves the lesson (routes/me/game.ts) and when they open the money page, so a customer who
// filled the lesson before this existed gets it on their next visit.

export const MAX_PERSONAL_LINES = 60

export type MoneyLesson = { task: TaskDoc; taskId: string; chapterId: string; title: string; fields: MoneyFields }

/** The customer's money-map lesson: the first of their lessons whose worksheet has the income and expenses tables. */
export function findMoneyLesson(plan: PlanDoc | null, customer: CustomerDoc): MoneyLesson | null {
  if (!plan) return null
  for (const task of learnerTasks(plan, customer)) {
    const fields = moneyFields(task.worksheet as Worksheet | null)
    if (!fields) continue
    const taskId = task._id.toString()
    const chapterId = plan.chapters.find((c) => c.tasks.some((t) => t._id.toString() === taskId))?._id.toString() ?? ''
    return { task, taskId, chapterId, title: task.title, fields }
  }
  return null
}

export type LessonView = {
  task: { id: string; chapterId: string; title: string }
  /** The lesson's three months, oldest first, and how they were found. */
  months: string[]
  monthsFrom: 'customer' | 'answers' | 'date'
  /** The lesson has something that the money area uses. */
  filled: boolean
  /** Lines of the business table that follow the lesson, and lines whose row left the lesson but that stayed. */
  linked: number
  gone: number
  /** Lines of the lesson that did not fit (the tables have a line limit). */
  full: number
  /** Lines and debts of the lesson that the customer removed here, and months where they chose to leave its numbers out. */
  removed: number
  /** The business in each month, as the lesson has it: the value of the deals closed and the money that came in. */
  deals: Record<string, { value: number | null; collected: number | null; note: string }>
  held: Held[]
  /** Months where a line has one number in the lesson and another here: the customer picks the right one. */
  gaps: Gap[]
  balance: { text: string; savings: number | null }
  unclear: string[]
  unread: Unread[]
  at: string | null
}

export type PersonalLineView = { id: string; kind: FinanceKind; name: string; values: Record<string, number>; origin: string; lesson?: Record<string, number>; cells?: CellsView }
export type PersonalView = { rev: number; lines: PersonalLineView[]; debts: { id: string; name: string; left: number; monthly: number | null; origin: string }[] }

export async function personalOf(customerId: Types.ObjectId): Promise<PersonalView> {
  const doc = await PersonalMoney.findOne({ customerId })
  return {
    rev: doc?.rev ?? 0,
    lines: (doc?.lines ?? []).map((l) => ({ id: l._id.toString(), kind: l.kind as FinanceKind, name: l.name, values: Object.fromEntries(l.values ?? new Map()), origin: l.origin ?? '', ...lessonCells(l) })),
    debts: (doc?.debts ?? []).map((d) => ({ id: d._id.toString(), name: d.name, left: d.left, monthly: d.monthly ?? null, origin: d.origin ?? '' })),
  }
}

/** What the customer decides in the money area about the lesson's numbers. */
export type LinkPatch = { anchor?: string | null; choice?: { key: string; value: 'add' | 'skip' }; restore?: boolean; pick?: GapPick }

type StoredLine = { _id: Types.ObjectId; kind: string; name: string; values?: Map<string, number> | null; origin?: string | null; synced?: unknown; cells?: unknown }
type StoredDebt = { _id: Types.ObjectId; name: string; left: number; monthly?: number | null; origin?: string | null; synced?: unknown }

// The database drops an empty object, so a stored `synced` can come back with no `values`: it is put back here.
const toLine = (l: StoredLine): Line => {
  const synced = l.synced as Partial<Synced> | null | undefined
  return {
    id: l._id.toString(),
    kind: l.kind as FinanceKind,
    name: l.name,
    values: Object.fromEntries(l.values ?? new Map()),
    origin: l.origin ?? '',
    synced: synced ? { name: synced.name ?? l.name, kind: synced.kind ?? l.kind, values: { ...(synced.values ?? {}) } } : null,
    cells: (l.cells as Cells | null | undefined) ?? null,
  }
}
const toDebt = (d: StoredDebt): Debt => ({ id: d._id.toString(), name: d.name, left: d.left, monthly: d.monthly ?? null, origin: d.origin ?? '', synced: (d.synced as DebtSynced | null) ?? null })
const storeLine = (l: Line) => ({ _id: new Types.ObjectId(l.id), kind: l.kind, name: l.name, values: new Map(Object.entries(l.values)), origin: l.origin, synced: l.synced, cells: l.cells ?? null })
const storeDebt = (d: Debt) => ({ _id: new Types.ObjectId(d.id), name: d.name, left: d.left, monthly: d.monthly, origin: d.origin, synced: d.synced })
const newId = () => new Types.ObjectId().toString()
/** One text for a value, whatever the order of its keys: two tables with the same content give the same text. */
const print = (value: unknown): string =>
  JSON.stringify(value, (_key, v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : 1))) : v))
const monthOfDate = (date: Date) => currentMonth(date)

/** `differs`: the tables are not what the lesson asks for (with `dryRun`: what a real run would write). */
export type SyncResult = { view: LessonView; differs: { business: boolean; personal: boolean }; wrote: { business: boolean; personal: boolean }; reports: boolean }

/**
 * Brings the lesson into the money area and returns what the page shows about it. null: the customer's plan has no
 * money-map lesson. With `dryRun` nothing is written (the result says what would be).
 */
export async function syncLessonMoney(customer: CustomerDoc, plan: PlanDoc | null, options: { dryRun?: boolean; patch?: LinkPatch } = {}, attempt = 0): Promise<SyncResult | null> {
  const lesson = findMoneyLesson(plan, customer)
  if (!lesson) return null
  const customerId = customer._id as Types.ObjectId
  const [response, sheetDoc, personalDoc] = await Promise.all([
    WorksheetResponse.findOne({ customerId, taskId: lesson.task._id }).select('answers createdAt'),
    FinanceSheet.findOne({ customerId }),
    PersonalMoney.findOne({ customerId }),
  ])

  const now = currentMonth()
  const stamp = new Date().toISOString()
  const earliest = earliestMonth()
  const inRange = (month: string) => month >= earliest && month <= now
  const link = {
    taskId: lesson.taskId,
    anchor: sheetDoc?.lesson?.anchor ?? '',
    removed: [...(sheetDoc?.lesson?.removed ?? [])],
    choices: Object.fromEntries(sheetDoc?.lesson?.choices ?? new Map<string, string>()) as Record<string, string>,
    at: sheetDoc?.lesson?.at ?? null,
  }
  let personalRemoved = [...(personalDoc?.removed ?? [])]
  const patch = options.patch
  if (patch?.anchor !== undefined) link.anchor = patch.anchor ?? ''
  if (patch?.choice) link.choices[patch.choice.key] = patch.choice.value
  if (patch?.restore) {
    link.removed = []
    link.choices = {}
    personalRemoved = []
  }

  const answers = (response?.answers ?? {}) as WorksheetAnswers
  const money = readLesson(lesson.fields, answers, { started: response?.createdAt ? monthOfDate(response.createdAt) : now, anchor: link.anchor || null })
  const wanted = wantedOf(money)
  // Only months that a table can hold: three years back, up to this month.
  const clip = (want: Want[]) => want.map((w) => ({ ...w, values: Object.fromEntries(Object.entries(w.values).filter(([m]) => inRange(m))) }))
  const business = clip(wanted.business)
  const personal = clip(wanted.personal)
  const businessDebts: DebtWant[] = wanted.businessDebts

  // ---------- The business table ----------
  let wroteBusiness = false
  let businessDiffers = false
  let reports = false
  let held: Held[] = []
  let gaps: Gap[] = []
  let linked = 0
  let gone = 0
  let full = 0
  const touchBusiness = Boolean(sheetDoc) || business.length > 0 || businessDebts.length > 0
  if (touchBusiness) {
    let from = sheetDoc?.from ?? now
    let base: Line[]
    if (sheetDoc) base = sheetDoc.lines.map((l) => toLine(l as unknown as StoredLine))
    else {
      // No saved table yet: the starting table, with its rough numbers stepping aside where the lesson has real ones.
      const start = await sheetOf(customerId)
      from = start.from
      base = withoutSeeds(
        start.lines.map((l) => ({ ...l, origin: '', synced: null, cells: null })),
        { income: SEED_INCOME, expenses: SEED_EXPENSES },
        business,
      )
    }
    const baseDebts = (sheetDoc?.debts ?? []).map((d) => toDebt(d as unknown as StoredDebt))
    const removed = new Set(link.removed)
    const merged = mergeLines(base, business, { removed, choices: link.choices, hold: true, max: MAX_FINANCE_LINES, newId })
    const debts = mergeDebts(baseDebts, businessDebts, { removed, max: MAX_DEBTS, newId })
    stampLesson(base, merged.lines, stamp)
    if (patch?.pick?.table === 'business') applyPick(merged.lines, patch.pick, stamp)
    gaps = gapsOf(merged.lines, 'business')
    held = merged.held
    full += merged.full + debts.full
    linked = merged.lines.filter((l) => fromLesson(l.origin)).length
    gone = merged.lines.filter((l) => l.origin.startsWith(GONE)).length
    // The table starts early enough to show the lesson's months.
    const first = merged.lines.flatMap((l) => (fromLesson(l.origin) ? Object.keys(l.values) : [])).reduce((a, b) => (a < b ? a : b), from)
    if (first < from) from = first < earliest ? earliest : first

    const linkBefore = print([sheetDoc?.lesson?.anchor ?? '', [...(sheetDoc?.lesson?.removed ?? [])], Object.fromEntries(sheetDoc?.lesson?.choices ?? new Map())])
    const dataChanged = !sheetDoc || print(merged.lines) !== print(base) || print(debts.debts) !== print(baseDebts) || from !== sheetDoc.from
    const linkChanged = print([link.anchor, link.removed, link.choices]) !== linkBefore || (sheetDoc && sheetDoc.lesson?.taskId !== link.taskId && linked > 0)
    businessDiffers = Boolean(dataChanged || linkChanged)
    if (businessDiffers && !options.dryRun) {
      const set = {
        from,
        lines: merged.lines.map(storeLine),
        debts: debts.debts.map(storeDebt),
        lesson: { taskId: link.taskId, anchor: link.anchor, removed: link.removed, choices: new Map(Object.entries(link.choices)), at: dataChanged ? new Date() : link.at },
      }
      let saved
      try {
        saved = sheetDoc
          ? await FinanceSheet.findOneAndUpdate({ customerId, rev: sheetDoc.rev }, { $set: set, $inc: { rev: 1 } }, { returnDocument: 'after', runValidators: true })
          : await FinanceSheet.create({ customerId, ...set, rev: 1 })
      } catch (err) {
        if ((err as { code?: number }).code !== 11000) throw err
      }
      // The customer saved the table at the same moment: read it again and merge into what they saved.
      if (!saved) return attempt < 2 ? syncLessonMoney(customer, plan, options, attempt + 1) : null
      wroteBusiness = true
      if (dataChanged) {
        link.at = set.lesson.at
        reports = await syncReports(customerId, sheetTotals(saved.lines))
      }
    }
  }

  // ---------- The personal table ----------
  let wrotePersonal = false
  const personalBase = (personalDoc?.lines ?? []).map((l) => toLine(l as unknown as StoredLine))
  const personalDebtsBase = (personalDoc?.debts ?? []).map((d) => toDebt(d as unknown as StoredDebt))
  const removedPersonal = new Set(personalRemoved)
  const mergedPersonal = mergeLines(personalBase, personal, { removed: removedPersonal, choices: {}, hold: false, max: MAX_PERSONAL_LINES, newId })
  stampLesson(personalBase, mergedPersonal.lines, stamp)
  if (patch?.pick?.table === 'personal') applyPick(mergedPersonal.lines, patch.pick, stamp)
  gaps = [...gaps, ...gapsOf(mergedPersonal.lines, 'personal')]
  const mergedPersonalDebts = mergeDebts(personalDebtsBase, wanted.personalDebts, { removed: removedPersonal, max: MAX_DEBTS, newId })
  full += mergedPersonal.full + mergedPersonalDebts.full
  const personalChanged =
    print(mergedPersonal.lines) !== print(personalBase) || print(mergedPersonalDebts.debts) !== print(personalDebtsBase) || print(personalRemoved) !== print([...(personalDoc?.removed ?? [])])
  if (personalChanged && !options.dryRun) {
    const set = { lines: mergedPersonal.lines.map(storeLine), debts: mergedPersonalDebts.debts.map(storeDebt), removed: personalRemoved }
    let saved
    try {
      saved = personalDoc
        ? await PersonalMoney.findOneAndUpdate({ customerId, rev: personalDoc.rev }, { $set: set, $inc: { rev: 1 } }, { returnDocument: 'after', runValidators: true })
        : await PersonalMoney.create({ customerId, ...set, rev: 1 })
    } catch (err) {
      if ((err as { code?: number }).code !== 11000) throw err
    }
    if (!saved) return attempt < 2 ? syncLessonMoney(customer, plan, options, attempt + 1) : null
    wrotePersonal = true
  }

  const view: LessonView = {
    task: { id: lesson.taskId, chapterId: lesson.chapterId, title: lesson.title },
    months: money.months,
    monthsFrom: money.monthsFrom,
    filled: !isEmptyLesson(money),
    linked,
    gone,
    full,
    removed: link.removed.length + personalRemoved.length + Object.values(link.choices).filter((c) => c === 'skip').length,
    deals: Object.fromEntries(Object.entries(money.business).flatMap(([month, b]) => (inRange(month) ? [[month, { value: b.deals, collected: b.received, note: b.note }]] : []))),
    held,
    gaps,
    balance: money.balance,
    unclear: [...money.unclear, ...wanted.unplaced.map((name) => `${name} (לא צוין אם זו התחייבות אישית או עסקית)`)],
    unread: money.unread,
    at: link.at ? new Date(link.at).toISOString() : null,
  }
  return { view, differs: { business: businessDiffers, personal: personalChanged }, wrote: { business: wroteBusiness, personal: wrotePersonal }, reports }
}

// ---------- When the lesson is saved ----------

/** Which tasks are the money map, remembered for a few minutes so that a save of another lesson costs nothing. */
const known = new Map<string, { yes: boolean; at: number }>()
const KNOWN_FOR = 5 * 60_000

/**
 * Called after the customer's answers of a lesson were saved. When the lesson is the money map, its numbers go into
 * the money area. It never throws: a fault here must not fail the save of the lesson.
 */
export async function moneyLessonSaved(customerId: Types.ObjectId, planId: unknown, taskId: string): Promise<void> {
  try {
    const cached = known.get(taskId)
    if (cached && !cached.yes && Date.now() - cached.at < KNOWN_FOR) return
    const plan = await Plan.findById(planId as Types.ObjectId)
    const task = plan?.chapters.flatMap((c) => [...c.tasks]).find((t) => t._id.toString() === taskId)
    const yes = Boolean(task && moneyFields(task.worksheet as Worksheet | null))
    known.set(taskId, { yes, at: Date.now() })
    if (known.size > 2000) known.clear()
    if (!yes || !plan) return
    const customer = await Customer.findById(customerId)
    if (customer) await syncLessonMoney(customer, plan)
  } catch (err) {
    console.warn('The money-map lesson could not reach the money area', err)
  }
}
