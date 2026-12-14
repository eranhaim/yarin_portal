import type { Types } from 'mongoose'
import { israelAt } from '../adi/engine.ts'
import { isViewOnly } from '../auth/viewOnly.ts'
import type { IcsEvent } from '../calendar.ts'
import { israelDay } from '../game/crm.ts'
import { CalendarFeed } from '../models/CalendarFeed.ts'
import { ContentItem } from '../models/Content.ts'
import { ContentRoutine, GOAL_KEYS, type ContentRoutineDoc, type GoalKey, type WindowKind } from '../models/ContentRoutine.ts'
import type { CustomerDoc } from '../models/Customer.ts'
import type { PlanDoc } from '../models/Plan.ts'
import { israelTime } from '../whatsapp/notify.ts'
import { findTable, syncTable, type SheetField } from './lessonSheets.ts'

// The weekly content routine (Yarin's 12/10 list, item 7): the goal of the week, the work windows, and "planned
// against done". What was done is counted from content management itself (new ideas, scripts that were written, videos
// that were shot, posts that went out), so the customer never reports it again.

export type Goal = Record<GoalKey, number>
export type RoutineWindow = { id: string; kind: WindowKind; weekday: number; start: number; minutes: number }
type Lesson = { taskId: string; chapterId: string; title: string }
export type RoutineWeek = {
  /** The Sunday and the Saturday of the week. */
  start: string
  end: string
  current: boolean
  /** The goal that held in that week (null = the routine did not exist yet). */
  planned: Goal | null
  done: Goal
  note: string
}
export type RoutineView = {
  /** The customer saved a goal or a window. */
  set: boolean
  goal: Goal
  windows: RoutineWindow[]
  today: string
  weeks: RoutineWeek[]
  /** The next work window from now (null = no windows). */
  next: { kind: WindowKind; day: string; start: number; minutes: number; now: boolean } | null
  lesson: Lesson | null
  sheet: { linked: boolean; own: string[]; closed: boolean }
  /** The customer has a personal calendar link (the windows are in it). */
  feed: boolean
}

export const WINDOW_HE: Record<WindowKind, string> = { ideas: 'מציאת רעיונות', scripts: 'כתיבת תסריטים', shoot: 'צילום', edit: 'עריכה' }
const DAY_HE = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת']
const GOAL_HE: Record<GoalKey, [string, string]> = { ideas: ['רעיון חדש אחד', 'רעיונות חדשים'], scripts: ['תסריט אחד', 'תסריטים'], shoots: ['סרטון אחד שצולם', 'סרטונים שצולמו'], published: ['סרטון אחד שפורסם', 'סרטונים שפורסמו'] }
const WEEKS_SHOWN = 6

const emptyGoal = (): Goal => ({ ideas: 0, scripts: 0, shoots: 0, published: 0 })
const goalOf = (g: Partial<Record<GoalKey, number | null>> | null | undefined): Goal => Object.fromEntries(GOAL_KEYS.map((k) => [k, g?.[k] ?? 0])) as Goal

export function addDays(day: string, n: number): string {
  const [y = 2000, m = 1, d = 1] = day.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10)
}
const weekdayOf = (day: string) => {
  const [y = 2000, m = 1, d = 1] = day.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay()
}
/** The Sunday of the week of `day`. */
export const weekStart = (day: string) => addDays(day, -weekdayOf(day))
export const clock = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`
const duration = (minutes: number) => (minutes % 60 === 0 ? (minutes === 60 ? 'שעה' : minutes === 120 ? 'שעתיים' : `${minutes / 60} שעות`) : minutes < 60 ? `${minutes} דקות` : `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')} שעות`)
const countHe = (key: GoalKey, n: number) => (n === 1 ? GOAL_HE[key][0] : `${n} ${GOAL_HE[key][1]}`)

const windowsOf = (doc: Pick<ContentRoutineDoc, 'windows'> | null): RoutineWindow[] =>
  (doc?.windows ?? [])
    .map((w) => ({ id: String(w._id), kind: w.kind as WindowKind, weekday: w.weekday, start: w.start, minutes: w.minutes ?? 60 }))
    .sort((a, b) => a.weekday - b.weekday || a.start - b.start)

/** What content management knows about one week: new ideas, scripts written, videos shot and posts that went out. */
async function doneIn(customerId: Types.ObjectId, start: string): Promise<Goal> {
  const from = israelAt(start, 0)
  const to = israelAt(addDays(start, 7), 0)
  const range = { $gte: from, $lt: to }
  const [ideas, scripts, shoots, published] = await Promise.all([
    // The ideas that the system put in the bank, and the scripts that came from a lesson, are not new ideas of the week.
    ContentItem.countDocuments({ customerId, createdAt: range, batch: { $nin: ['starter', 'lesson'] } }),
    ContentItem.countDocuments({ customerId, 'stageLog.script': range }),
    // A video that was shot moves on to the editing.
    ContentItem.countDocuments({ customerId, 'stageLog.edit': range }),
    ContentItem.countDocuments({ customerId, stage: 'published', publishOn: { $gte: start, $lte: addDays(start, 6) } }),
  ])
  return { ideas, scripts, shoots, published }
}

function nextWindow(windows: RoutineWindow[], now: Date): RoutineView['next'] {
  const t = israelTime(now)
  for (let i = 0; i < 8; i++) {
    const day = addDays(t.date, i)
    const weekday = (t.weekday + i) % 7
    const today = windows.filter((w) => w.weekday === weekday && (i > 0 || w.start + w.minutes > t.minutes)).sort((a, b) => a.start - b.start)[0]
    if (today) return { kind: today.kind, day, start: today.start, minutes: today.minutes, now: i === 0 && today.start <= t.minutes }
  }
  return null
}

const sheetsOf = (plan: PlanDoc | null, customer: CustomerDoc) => ({
  windows: findTable(plan, customer, ['content_windows']),
  done: findTable(plan, customer, ['actual_done']),
})

/** Writes the windows and this week's "planned against done" into the tables of lesson 07. */
async function syncSheet(customer: CustomerDoc, plan: PlanDoc | null, doc: ContentRoutineDoc | null, windows: RoutineWindow[], week: RoutineWeek | undefined): Promise<RoutineView['sheet']> {
  const s = sheetsOf(plan, customer)
  const linked = Boolean(s.windows || s.done)
  if (!plan || !linked || !doc || isViewOnly()) return { linked, own: [], closed: false }
  const last = (doc.synced ?? {}) as Record<string, string>
  const jobs: [SheetField | null, string[][], number[]][] = [[s.windows, windows.map((w) => [`יום ${DAY_HE[w.weekday]}`, clock(w.start), duration(w.minutes), WINDOW_HE[w.kind]]), []]]
  // The last column (what got in the way, what helped) is the customer's own: it stays, row by row.
  if (week?.planned) jobs.push([s.done, GOAL_KEYS.map((k) => [GOAL_HE[k][1], countHe(k, week.planned![k]), countHe(k, week.done[k])]), [3]])
  const own: string[] = []
  let closed = false
  const set: Record<string, string> = {}
  for (const [target, rows, keep] of jobs) {
    if (!target || !rows.length) continue
    const result = await syncTable(customer._id, plan._id as Types.ObjectId, target, rows, { keep, last: last[target.field.id] })
    if (result.state === 'own') own.push(target.field.label)
    if (result.state === 'closed') closed = true
    if (result.state === 'written' || (result.state === 'same' && last[target.field.id] !== result.snapshot)) set[`synced.${target.field.id}`] = result.snapshot
  }
  if (Object.keys(set).length) await ContentRoutine.updateOne({ customerId: customer._id }, { $set: set })
  return { linked, own, closed }
}

export async function routineFor(customer: CustomerDoc, plan: PlanDoc | null, now = new Date()): Promise<RoutineView> {
  const [doc, feed] = await Promise.all([ContentRoutine.findOne({ customerId: customer._id }), CalendarFeed.exists({ kind: 'customer', customerId: customer._id })])
  const today = israelDay(now)
  const thisWeek = weekStart(today)
  const windows = windowsOf(doc)
  const goals = [...(doc?.goals ?? [])].sort((a, b) => a.from.localeCompare(b.from))
  const plannedIn = (week: string): Goal | null => {
    const line = goals.filter((g) => g.from <= week).at(-1)
    return line ? goalOf(line.goal) : null
  }
  const notes = new Map((doc?.notes ?? []).map((n) => [n.week, n.note]))
  const starts = Array.from({ length: WEEKS_SHOWN }, (_, i) => addDays(thisWeek, -7 * i))
  const done = await Promise.all(starts.map((start) => doneIn(customer._id, start)))
  const weeks: RoutineWeek[] = starts.map((start, i) => ({ start, end: addDays(start, 6), current: i === 0, planned: plannedIn(start), done: done[i]!, note: notes.get(start) ?? '' }))
  const s = sheetsOf(plan, customer)
  const target = s.windows ?? s.done
  const sheet = await syncSheet(customer, plan, doc, windows, weeks[0])
  return {
    set: Boolean(doc && (goals.length || windows.length)),
    goal: doc ? goalOf(doc.goal) : emptyGoal(),
    windows,
    today,
    weeks,
    next: nextWindow(windows, now),
    lesson: target ? { taskId: target.taskId, chapterId: target.chapterId, title: target.title } : null,
    sheet,
    feed: Boolean(feed),
  }
}

export type RoutineInput = { goal: Goal; windows: { kind: WindowKind; weekday: number; start: number; minutes: number }[] }

export async function saveRoutine(customer: CustomerDoc, plan: PlanDoc | null, input: RoutineInput): Promise<RoutineView> {
  const week = weekStart(israelDay())
  const doc = (await ContentRoutine.findOne({ customerId: customer._id })) ?? new ContentRoutine({ customerId: customer._id })
  doc.set('goal', input.goal)
  doc.set('windows', [...input.windows].sort((a, b) => a.weekday - b.weekday || a.start - b.start))
  // The goal of this week is the new one; the weeks before keep the goal that they had.
  const goals = (doc.goals ?? []).filter((g) => g.from !== week).map((g) => ({ from: g.from, goal: goalOf(g.goal) }))
  doc.set('goals', [...goals, { from: week, goal: input.goal }].slice(-104))
  await doc.save()
  return routineFor(customer, plan)
}

export async function saveWeekNote(customer: CustomerDoc, plan: PlanDoc | null, week: string, note: string): Promise<RoutineView | null> {
  if (weekStart(week) !== week || week > israelDay()) return null
  const doc = (await ContentRoutine.findOne({ customerId: customer._id })) ?? new ContentRoutine({ customerId: customer._id })
  const notes = (doc.notes ?? []).filter((n) => n.week !== week).map((n) => ({ week: n.week, note: n.note }))
  doc.set('notes', note ? [...notes, { week, note }].slice(-104) : notes)
  await doc.save()
  return routineFor(customer, plan)
}

/** The work windows of the coming weeks as calendar events (each one on its real day, in Israel time). */
export async function routineEvents(customerId: Types.ObjectId, site: string, weeks: number, now = new Date()): Promise<IcsEvent[]> {
  const doc = await ContentRoutine.findOne({ customerId }, { windows: 1 })
  const windows = windowsOf(doc)
  if (!windows.length) return []
  const t = israelTime(now)
  const events: IcsEvent[] = []
  for (let i = 0; i < weeks * 7; i++) {
    const day = addDays(t.date, i)
    const weekday = (t.weekday + i) % 7
    for (const w of windows) {
      if (w.weekday !== weekday) continue
      events.push({
        uid: `content-window-${w.id}-${day}@skillogani`,
        start: israelAt(day, w.start),
        minutes: w.minutes,
        title: `חלון תוכן: ${WINDOW_HE[w.kind]}`,
        description: `חלון העבודה הקבוע שלכם על תוכן (סקיל אורגני).\nניהול התוכן: ${site}/business/content`,
        url: `${site}/business/content/routine`,
        alarms: [15],
      })
    }
  }
  return events
}
