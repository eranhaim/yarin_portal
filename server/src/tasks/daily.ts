import type { Types } from 'mongoose'
import { clock } from '../content/routine.ts'
import { israelDay } from '../game/crm.ts'
import { ContentRoutine } from '../models/ContentRoutine.ts'
import type { CustomerDoc } from '../models/Customer.ts'
import { Diagnosis } from '../models/Game.ts'
import type { PlanDoc } from '../models/Plan.ts'
import { DAY_PLAN_KEEP_DAYS, DayPlan, WorkPlan, type DayPlanDoc, type WorkPlanDoc } from '../models/WorkPlan.ts'
import { salesWorkOn, type WeeklyGoal } from './goal.ts'
import { tasksOverview, type MyTask, type TasksOverview } from './overview.ts'
import { pickDay, type Level, type Track } from './priority.ts'

// The plan of the day (Yarin, 15 Dec): the customer opens the portal and sees at most three main tasks for today, by
// importance, each with its time, its track and the reason it matters. The rest of the list stays in the week.
//
// The day is chosen once, the first time it is read, from the same list as "המשימות שלי", and then it stays: a task
// that is done is ticked, it is not replaced by a new one. A task that was not done moves to the next day and comes
// first inside its level: the day keeps its three places, so a missed day never adds load. When a task waits three
// days it is marked as stuck, so the customer (and the service centre) can see that something holds it.
//
// Nothing is sent to the customer from here: the plan shows in the portal only.

export const DAY_MAX = 3
/** The customer may ask for more tasks after the day's tasks are done, up to this many in a day. */
export const DAY_MAX_WITH_EXTRA = 6
export const STUCK_DAYS = 3

export type DayPick = {
  key: string
  title: string
  level: Level
  levelLabel: string
  track: Track
  trackLabel: string
  minutes: number
  why: string
  /** The result that is expected. */
  output: string
  where: { label: string; path: string }
  /** done: finished today (or handed in and waits for the team). */
  done: boolean
  stateLabel: string
  /** The days in a row it was planned before today and not done. */
  carried: number
  stuck: boolean
  extra: boolean
}

export type DayClose = {
  /** The day that was closed (the last day with a plan before today). */
  day: string
  done: string[]
  missed: string[]
}

export type Today = {
  day: string
  picks: DayPick[]
  done: number
  total: number
  /** The planned minutes of the day, and the minutes a day the customer said they have (null: not known). */
  minutes: number
  budget: number | null
  /** The fixed work windows of today from the content routine, as text ("18:00–19:00"). */
  windows: string[]
  /** Open tasks that are not in today's plan: they wait in the week. */
  later: number
  /** One more task can be added (the day's tasks are done and the list has more). */
  canAddMore: boolean
  /** The last day before today: what was done and what moved on. null: no earlier plan. */
  last: DayClose | null
  /** What comes first tomorrow, as the list stands now. null: nothing is open. */
  tomorrow: { title: string; levelLabel: string } | null
  /** After 18:00 the home screen shows the summary of the day. */
  evening: boolean
  goal: WeeklyGoal
  nextMeeting: TasksOverview['nextMeeting']
  counts: TasksOverview['counts']
}

const israelClock = (now = new Date()) => {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Jerusalem', hour: '2-digit', minute: '2-digit', weekday: 'short', hour12: false }).formatToParts(now)
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? ''
  return { hour: Number(get('hour')), weekday: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(get('weekday')) }
}

/** The minutes a work day that the customer has, from the diagnosis ("how many hours a week"), spread over five days. */
async function dayBudget(customerId: Types.ObjectId): Promise<number | null> {
  const diagnosis = await Diagnosis.findOne({ customerId }).sort({ createdAt: -1 }).select('answers').lean()
  const answers = (diagnosis as { answers?: Record<string, unknown> } | null)?.answers
  const hours = Number(answers?.hours)
  return Number.isFinite(hours) && hours > 0 ? Math.round((hours * 60) / 5) : null
}

const isOpen = (t: MyTask) => t.state === 'todo' || t.state === 'fix'
/** Still to do today. A line of the whole week (the sales goal) is done for today once the customer worked on it. */
const openToday = (t: MyTask | undefined): boolean => !!t && isOpen(t) && !t.doneToday

function toPick(stored: DayPlanDoc['picks'][number], live: MyTask | undefined): DayPick {
  const level = (live?.level ?? stored.level) as Level
  const track = (live?.track ?? stored.track) as Track
  const done = !openToday(live)
  return {
    key: stored.key,
    title: live?.title ?? stored.title,
    level,
    levelLabel: live?.levelLabel ?? '',
    track,
    trackLabel: live?.trackLabel ?? '',
    minutes: live?.minutes ?? stored.minutes ?? 30,
    why: live?.why ?? '',
    output: live?.output ?? '',
    where: live?.where ?? { label: 'לצפייה', path: stored.path || '/tasks' },
    done,
    stateLabel: done ? (live?.state === 'waiting' ? 'הוגש · מחכה לירין ואורן' : live?.doneToday && isOpen(live) ? 'עבדתם על זה היום' : 'בוצע') : (live?.stateLabel ?? ''),
    carried: stored.carried ?? 0,
    stuck: !done && (stored.carried ?? 0) >= STUCK_DAYS,
    extra: Boolean(stored.extra),
  }
}

const storedPick = (t: MyTask, carried: number, extra = false) => ({ key: t.id, title: t.title.slice(0, 400), level: t.level, track: t.track, minutes: t.minutes, path: t.where.path.slice(0, 300), carried, extra, doneAt: null })

/** The plan of today for a customer: read (and made on the first read of the day). */
export async function todayPlan(customer: CustomerDoc, plan: PlanDoc | null, opts: { overview?: TasksOverview; workPlan?: WorkPlanDoc | null; now?: Date; addOne?: boolean; readOnly?: boolean } = {}): Promise<Today> {
  const customerId = customer._id
  const now = opts.now ?? new Date()
  const day = israelDay(now)
  const workPlan = opts.workPlan !== undefined ? opts.workPlan : await WorkPlan.findOne({ customerId })
  const overview = opts.overview ?? (await tasksOverview(customer, plan, { workPlan }))
  const byKey = new Map(overview.tasks.map((t) => [t.id, t]))
  const open = overview.tasks.filter(isOpen)

  let [doc, last] = await Promise.all([DayPlan.findOne({ customerId, day }), DayPlan.findOne({ customerId, day: { $lt: day } }).sort({ day: -1 })])

  const made = !doc
  if (!doc) {
    // What was planned on the last day and is still open moves to today, first inside its level.
    const carriedDays = new Map<string, number>()
    for (const p of last?.picks ?? []) {
      const live = byKey.get(p.key)
      if (!live || !isOpen(live) || p.doneAt) continue
      // The sales line of the week: work that was written in the CRM after the last look at the home screen counts.
      if (live.doneToday !== undefined && last && (await salesWorkOn(customerId, last.day))) continue
      carriedDays.set(p.key, (p.carried ?? 0) + 1)
    }
    const budget = await dayBudget(customerId)
    const picks = pickDay(open, { max: DAY_MAX, budget, carried: new Set(carriedDays.keys()) })
    const fresh = { customerId, day, budget, picks: picks.map((t) => storedPick(t, carriedDays.get(t.id) ?? 0)) }
    if (opts.readOnly) {
      // The team looks at the day of a customer who did not open the portal today: shown, not written.
      doc = new DayPlan(fresh)
    } else {
      try {
        doc = await DayPlan.create(fresh)
      } catch (err) {
        // Two reads at the same moment: the other one made the day.
        doc = await DayPlan.findOne({ customerId, day })
        if (!doc) throw err
      }
      // The record is short: plans older than the keep window go.
      const cutoff = new Date(now.getTime() - DAY_PLAN_KEEP_DAYS * 86_400_000).toISOString().slice(0, 10)
      void DayPlan.deleteMany({ customerId, day: { $lt: cutoff } }).catch(() => undefined)
    }
  }

  // A day that started with fewer than three tasks takes a task that came during the day (Yarin and Oran gave it,
  // a work came back for a fix), while there is a free place and time. A full day stays as it was planned.
  if (!made) {
    const planned = new Set(doc.picks.map((p) => p.key))
    const places = DAY_MAX - doc.picks.filter((p) => !p.extra).length
    const left = doc.budget ? doc.budget * 1.25 - doc.picks.reduce((sum, p) => sum + (p.minutes ?? 0), 0) : null
    if (places > 0 && (left === null || left > 0)) {
      const more = pickDay(open.filter((t) => !planned.has(t.id) && t.group !== 'practice' && !t.doneToday), { max: places }).filter((t) => left === null || t.minutes <= left)
      for (const t of more) doc.picks.push(storedPick(t, 0))
    }
  }

  // One more task, when the customer asks for it after the day's tasks are done.
  if (opts.addOne && !opts.readOnly && doc.picks.length < DAY_MAX_WITH_EXTRA) {
    const planned = new Set(doc.picks.map((p) => p.key))
    const allDone = doc.picks.every((p) => !openToday(byKey.get(p.key)))
    const next = allDone ? pickDay(open.filter((t) => !planned.has(t.id)), { max: 1 })[0] : undefined
    if (next) doc.picks.push(storedPick(next, 0, true))
  }

  // The ticks follow the list: a task that left the open list is done; a task that came back for a fix is open again.
  for (const p of doc.picks) {
    const done = !openToday(byKey.get(p.key))
    if (done && !p.doneAt) p.doneAt = now
    if (!done && p.doneAt) p.doneAt = null
  }
  if (!opts.readOnly && doc.isModified()) await doc.save()

  // In the order of importance (a task that joined during the day takes its place by its level).
  const picks = doc.picks.map((p) => toPick(p, byKey.get(p.key))).sort((a, b) => Number(a.extra) - Number(b.extra) || a.level - b.level)
  const planned = new Set(picks.map((p) => p.key))
  const rest = open.filter((t) => !planned.has(t.id) && t.group !== 'practice')
  const { hour, weekday } = israelClock(now)
  const routine = await ContentRoutine.findOne({ customerId }).select('windows').lean()
  const windows = (routine?.windows ?? [])
    .filter((w) => w.weekday === weekday)
    .sort((a, b) => a.start - b.start)
    .map((w) => `${clock(w.start)}–${clock(w.start + (w.minutes ?? 60))}`)

  const lastClose: DayClose | null = last
    ? {
        day: last.day,
        done: last.picks.filter((p) => p.doneAt).map((p) => p.title),
        // Not done on that day. A task that was finished since then is not "missed" any more.
        missed: last.picks.filter((p) => !p.doneAt && byKey.has(p.key) && isOpen(byKey.get(p.key)!)).map((p) => p.title),
      }
    : null

  // Tomorrow: what is still open of today, then the next task of the list.
  const tomorrowTask = picks.find((p) => !p.done) ?? (rest[0] ? { title: rest[0].title, levelLabel: rest[0].levelLabel } : null)

  return {
    day,
    picks,
    done: picks.filter((p) => p.done).length,
    total: picks.length,
    minutes: picks.filter((p) => !p.done).reduce((sum, p) => sum + p.minutes, 0),
    budget: doc.budget ?? null,
    windows,
    later: rest.length,
    canAddMore: picks.length > 0 && picks.every((p) => p.done) && rest.length > 0 && picks.length < DAY_MAX_WITH_EXTRA,
    last: lastClose,
    tomorrow: tomorrowTask ? { title: tomorrowTask.title, levelLabel: tomorrowTask.levelLabel } : null,
    evening: hour >= 18,
    goal: overview.goal,
    nextMeeting: overview.nextMeeting,
    counts: overview.counts,
  }
}

// ---------- For the service centre and the other helpers ----------

export type DayRecord = { day: string; planned: number; done: number; stuck: { title: string; days: number }[] }

/**
 * The record of the last days of a customer: how many tasks were planned and done on each day, and what is stuck.
 * It reads what is stored; it does not make a plan for a customer who did not open the portal.
 */
export async function dayRecords(customerId: Types.ObjectId, days = 7): Promise<DayRecord[]> {
  const docs = await DayPlan.find({ customerId }).sort({ day: -1 }).limit(days).lean()
  return docs.map((d) => ({
    day: d.day,
    planned: d.picks.length,
    done: d.picks.filter((p) => p.doneAt).length,
    stuck: d.picks.filter((p) => !p.doneAt && (p.carried ?? 0) >= STUCK_DAYS).map((p) => ({ title: p.title, days: p.carried ?? 0 })),
  }))
}

/** The plan of the day in English, for the AI helpers (the same picks the customer sees). */
export function todayText(t: Today): string {
  if (t.picks.length === 0) return "## Today's plan in the portal\nNo open task was planned for today."
  return [
    `## Today's plan in the portal (at most ${DAY_MAX} main tasks; ${t.done} of ${t.total} done)`,
    ...t.picks.map((p, i) => `${i + 1}. [P${p.level}] "${p.title}" (${p.minutes} min): ${p.done ? 'done' : p.stuck ? `open, waiting ${p.carried} days (stuck)` : 'open'}. Place: ${p.where.path.split('?')[0]}.`),
    t.later > 0 ? `${t.later} more open tasks wait in the week; do not push them today.` : '',
  ]
    .filter(Boolean)
    .join('\n')
}
