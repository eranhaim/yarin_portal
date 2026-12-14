import type { Types } from 'mongoose'
import { israelAt } from '../adi/engine.ts'
import type { IcsEvent } from '../calendar.ts'
import { addDays, WINDOW_HE } from '../content/routine.ts'
import { israelDay } from '../game/crm.ts'
import { AdiThread } from '../models/Adi.ts'
import { ContentItem } from '../models/Content.ts'
import { ContentRoutine, type WindowKind } from '../models/ContentRoutine.ts'
import type { CalendarKind } from '../models/CustomerCalendar.ts'
import { FollowTask } from '../models/FollowTask.ts'
import { israelTime } from '../whatsapp/notify.ts'

// What a customer has in the portal that belongs in a calendar (Yarin's 12/10 list, item 16): the next meeting, the
// follow-up tasks with a due date, the shooting and publishing days of content management, and the fixed content work
// windows. One list, read from the portal's own data, for the customer's Google calendar (gcal/customerSync.ts).

const DAY_MS = 86_400_000
/** How far back an item still counts (a meeting of last week stays in the calendar as it was). */
const BACK_DAYS = 7
const WITH_HE: Record<string, string> = { yarin: 'ירין', oren: 'אורן', both: 'ירין ואורן' }

export type CalItem = {
  kind: CalendarKind
  /** The same for the whole life of the item: the event in the calendar is found again by it. */
  key: string
  title: string
  description: string
  url: string
  /** A moment with a length, a whole day (Israel date), or the same time every week. */
  when: { at: Date; minutes: number } | { day: string } | { weekly: { weekday: number; start: number; minutes: number } }
  /** Reminders, in minutes before the start. */
  reminders: number[]
}

type ContentDay = { id: string; title: string; day: string; what: 'shoot' | 'publish'; published: boolean }

/** The shooting days and the publishing days that are set in content management. */
async function contentDays(customerId: Types.ObjectId, now: Date): Promise<ContentDay[]> {
  const from = addDays(israelDay(now), -BACK_DAYS)
  const items = await ContentItem.find({ customerId, $or: [{ shootOn: { $gte: from } }, { publishOn: { $gte: from } }] }, { title: 1, shootOn: 1, publishOn: 1, stage: 1 })
    .sort({ publishOn: 1 })
    .limit(300)
  const out: ContentDay[] = []
  for (const item of items) {
    const id = item.id as string
    const published = item.stage === 'published'
    if (item.shootOn && item.shootOn >= from) out.push({ id, title: item.title, day: item.shootOn, what: 'shoot', published })
    if (item.publishOn && item.publishOn >= from) out.push({ id, title: item.title, day: item.publishOn, what: 'publish', published })
  }
  return out
}

const dayTitle = (d: ContentDay) => (d.what === 'shoot' ? `יום צילום: ${d.title}` : `${d.published ? 'פורסם' : 'יום פרסום'}: ${d.title}`)

/** The same days for the personal calendar link (the .ics that any calendar reads). */
export async function contentDayEvents(customerId: Types.ObjectId, site: string, now = new Date()): Promise<IcsEvent[]> {
  return (await contentDays(customerId, now)).map((d) => ({
    uid: `content-${d.what}-${d.id}@skillogani`,
    // Noon of that Israel day: the event is the whole day.
    start: israelAt(d.day, 12 * 60),
    allDay: true,
    title: dayTitle(d),
    description: `מניהול התוכן שלכם (סקיל אורגני).\n${site}/business/content`,
    url: `${site}/business/content`,
  }))
}

/** Everything of this customer that can go into a calendar, of the chosen kinds. */
export async function customerItems(customerId: Types.ObjectId, site: string, kinds: readonly CalendarKind[], now = new Date()): Promise<CalItem[]> {
  const has = (kind: CalendarKind) => kinds.includes(kind)
  const [thread, tasks, days, routine] = await Promise.all([
    has('meetings') ? AdiThread.findOne({ customerId }, { nextMeetingAt: 1, nextMeetingWith: 1, meetUrl: 1, meetFor: 1 }) : null,
    has('tasks') ? FollowTask.find({ customerId, status: { $in: ['open', 'returned'] }, dueAt: { $gte: new Date(now.getTime() - BACK_DAYS * DAY_MS) } }, { title: 1, dueAt: 1 }).limit(100) : [],
    has('shoot') || has('publish') ? contentDays(customerId, now) : [],
    has('windows') ? ContentRoutine.findOne({ customerId }, { windows: 1 }) : null,
  ])
  const items: CalItem[] = []

  const at = thread?.nextMeetingAt
  if (at && at.getTime() > now.getTime() - BACK_DAYS * DAY_MS) {
    const meet = thread.meetUrl && thread.meetFor && thread.meetFor.getTime() === at.getTime() ? thread.meetUrl : ''
    items.push({
      kind: 'meetings',
      key: `meeting-${at.getTime()}`,
      title: `פגישת ליווי עם ${WITH_HE[thread.nextMeetingWith || 'both'] ?? WITH_HE.both} (סקיל אורגני)`,
      description: [meet && `הקישור לפגישה: ${meet}`, `מה כדאי להכין: ${site}/focus`, `הסיכומים של הפגישות הקודמות: ${site}/coaching`].filter(Boolean).join('\n'),
      url: `${site}/coaching`,
      when: { at, minutes: 60 },
      reminders: [24 * 60, 60],
    })
  }

  for (const t of tasks) {
    if (!t.dueAt) continue
    const id = t.id as string
    items.push({
      kind: 'tasks',
      key: `task-${id}`,
      title: `להגשה היום: ${t.title}`,
      description: `משימת המשך מירין ואורן.\n${site}/focus/${id}`,
      url: `${site}/focus/${id}`,
      when: { day: israelTime(t.dueAt).date },
      reminders: [],
    })
  }

  for (const d of days) {
    if (!has(d.what)) continue
    items.push({
      kind: d.what,
      key: `${d.what}-${d.id}`,
      title: dayTitle(d),
      description: `מניהול התוכן שלכם (סקיל אורגני).\n${site}/business/content`,
      url: `${site}/business/content`,
      when: { day: d.day },
      reminders: [],
    })
  }

  for (const w of routine?.windows ?? []) {
    items.push({
      kind: 'windows',
      key: `window-${String(w._id)}`,
      title: `חלון תוכן: ${WINDOW_HE[w.kind as WindowKind]}`,
      description: `חלון העבודה הקבוע שלכם על תוכן (סקיל אורגני).\n${site}/business/content/routine`,
      url: `${site}/business/content/routine`,
      when: { weekly: { weekday: w.weekday, start: w.start, minutes: w.minutes ?? 60 } },
      reminders: [15],
    })
  }
  return items
}
