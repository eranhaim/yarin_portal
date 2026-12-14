import { createHash, randomBytes } from 'node:crypto'
import type { Request } from 'express'
import type { Types } from 'mongoose'
import { env } from './env.ts'
import { routineEvents } from './content/routine.ts'
import { contentDayEvents } from './gcal/items.ts'
import { israelAt } from './adi/engine.ts'
import { AdiMeeting, AdiThread } from './models/Adi.ts'
import type { FeedWho } from './models/CalendarFeed.ts'
import { Customer } from './models/Customer.ts'
import { FollowTask } from './models/FollowTask.ts'
import { MeetingPrep } from './models/MeetingPrep.ts'
import { TeamTask } from './models/TeamTask.ts'
import { israelTime } from './whatsapp/notify.ts'

// Meetings and calendars (PDF task 49): the team calendar in the admin, the .ics links that Google, Apple and
// Outlook calendars subscribe to, and the "add to my calendar" file of a customer. A meeting is one hour.

const DAY = 86_400_000
export const MEETING_MINUTES = 60
type With = 'yarin' | 'oren' | 'both'
const WITH_HE: Record<With, string> = { yarin: 'ירין', oren: 'אורן', both: 'ירין ואורן' }
const withOf = (value: string | null | undefined): With => (value === 'yarin' || value === 'oren' ? value : 'both')
/** A team link for Yarin shows his meetings and the meetings of both; "all" shows everything. */
const forWho = (who: FeedWho, w: With) => who === 'all' || w === who || w === 'both'

// ---------- Links ----------

/** 24 random bytes as base64url (32 characters). Only its SHA-256 is kept. */
export const newFeedToken = () => randomBytes(24).toString('base64url')
export const feedTokenHash = (token: string) => createHash('sha256').update(token).digest('hex')

/** The site's address for links: APP_URL in production, else the address of the request (local dev). */
export function siteOf(req: Request): string {
  const fromEnv = env.APP_URL?.replace(/\/+$/, '')
  return fromEnv || `${req.protocol}://${req.get('host') ?? 'localhost'}`
}
export const feedUrl = (site: string, token: string) => `${site}/api/calendar/${token}.ics`

// ---------- The .ics text (RFC 5545) ----------

export type IcsEvent = {
  uid: string
  start: Date
  /** An all-day event on the Israel date of `start` (a due date). */
  allDay?: boolean
  minutes?: number
  title: string
  description?: string
  url?: string
  /** Reminders, in minutes before the start (Apple and Outlook show them; Google uses its own). */
  alarms?: number[]
}

const text = (s: string) => s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n')
const utc = (d: Date) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')
const dayOf = (d: Date) => israelTime(d).date.replace(/-/g, '')
function dayAfter(yyyymmdd: string): string {
  const next = new Date(Date.UTC(Number(yyyymmdd.slice(0, 4)), Number(yyyymmdd.slice(4, 6)) - 1, Number(yyyymmdd.slice(6, 8)) + 1))
  return next.toISOString().slice(0, 10).replace(/-/g, '')
}

/** At most 75 octets a line; a next line starts with a space. Hebrew letters are 2 octets: never split one. */
function fold(line: string): string {
  const parts: string[] = []
  let part = ''
  let octets = 0
  for (const ch of line) {
    const size = Buffer.byteLength(ch)
    if (octets + size > (parts.length > 0 ? 74 : 75)) {
      parts.push(part)
      part = ''
      octets = 0
    }
    part += ch
    octets += size
  }
  parts.push(part)
  return parts.join('\r\n ')
}

export function buildIcs(name: string, events: IcsEvent[]): string {
  const now = utc(new Date())
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Skillogani//Yarin Portal//HE',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${text(name)}`,
    'X-WR-TIMEZONE:Asia/Jerusalem',
    'REFRESH-INTERVAL;VALUE=DURATION:PT1H',
    'X-PUBLISHED-TTL:PT1H',
  ]
  for (const e of events) {
    lines.push('BEGIN:VEVENT', `UID:${e.uid}`, `DTSTAMP:${now}`)
    if (e.allDay) {
      const day = dayOf(e.start)
      lines.push(`DTSTART;VALUE=DATE:${day}`, `DTEND;VALUE=DATE:${dayAfter(day)}`, 'TRANSP:TRANSPARENT')
    } else {
      lines.push(`DTSTART:${utc(e.start)}`, `DTEND:${utc(new Date(e.start.getTime() + (e.minutes ?? MEETING_MINUTES) * 60_000))}`)
    }
    lines.push(`SUMMARY:${text(e.title)}`)
    if (e.description) lines.push(`DESCRIPTION:${text(e.description)}`)
    if (e.url) lines.push(`URL:${e.url}`)
    for (const m of e.alarms ?? []) lines.push('BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${text(e.title)}`, `TRIGGER:-PT${m}M`, 'END:VALARM')
    lines.push('END:VEVENT')
  }
  lines.push('END:VCALENDAR')
  return `${lines.map(fold).join('\r\n')}\r\n`
}

// ---------- The team calendar ----------

export type TeamMeeting = { customerId: string; customerName: string; at: Date; with: With; prepReady: boolean }
export type TeamDue = { id: string; customerId: string; customerName: string; title: string; dueAt: Date; owner: With; status: string }
export type MissingSummary = { customerId: string; customerName: string; at: Date; with: With }

/**
 * The meetings set from `fromMs` to `toMs`, the open team tasks due then, and the meetings of the last 30 days that
 * have no summary yet (a summary on that day or later counts). Only active customers.
 */
export async function teamCalendar(fromMs: number, toMs: number, now = Date.now()) {
  const pastFrom = Math.min(fromMs, now - 30 * DAY)
  const [threads, tasks] = await Promise.all([
    AdiThread.find({ nextMeetingAt: { $gte: new Date(pastFrom), $lt: new Date(toMs) } }, { customerId: 1, nextMeetingAt: 1, nextMeetingWith: 1 }).limit(1000),
    TeamTask.find({ status: { $ne: 'done' }, dueAt: { $gte: new Date(fromMs), $lt: new Date(toMs) } }, { customerId: 1, title: 1, owner: 1, dueAt: 1, status: 1 }).limit(1000),
  ])
  const ids = [...new Set([...threads.map((t) => String(t.customerId)), ...tasks.map((t) => String(t.customerId))])]
  const [customers, preps, summaries] = await Promise.all([
    Customer.find({ _id: { $in: ids }, active: true }, { name: 1 }),
    MeetingPrep.find({ customerId: { $in: threads.map((t) => t.customerId) }, createdAt: { $gte: new Date(fromMs - 5 * DAY) } }, { customerId: 1, meetingAt: 1, createdAt: 1 }),
    AdiMeeting.find({ customerId: { $in: threads.map((t) => t.customerId) }, at: { $gte: new Date(now - 32 * DAY) } }, { customerId: 1, at: 1 }),
  ])
  const nameOf = new Map(customers.map((c) => [c.id as string, c.name]))

  const meetings: TeamMeeting[] = []
  const missing: MissingSummary[] = []
  for (const t of threads) {
    const customerId = String(t.customerId)
    const customerName = nameOf.get(customerId)
    const at = t.nextMeetingAt
    if (!customerName || !at) continue
    const w = withOf(t.nextMeetingWith)
    const ms = at.getTime()
    if (ms >= fromMs) {
      // The prep is ready when the AI part was made for this meeting, or in the 4 days before it.
      const prepReady = preps.some((p) => String(p.customerId) === customerId && (p.meetingAt?.getTime() === ms || (p.createdAt.getTime() <= ms && p.createdAt.getTime() > ms - 4 * DAY)))
      meetings.push({ customerId, customerName, at, with: w, prepReady })
    }
    if (ms < now - 2 * 3_600_000 && ms >= now - 30 * DAY) {
      const dayStart = israelAt(israelTime(at).date, 0).getTime()
      if (!summaries.some((s) => String(s.customerId) === customerId && s.at.getTime() >= dayStart)) missing.push({ customerId, customerName, at, with: w })
    }
  }
  const due: TeamDue[] = tasks.flatMap((t) => {
    const customerName = nameOf.get(String(t.customerId))
    return customerName && t.dueAt
      ? [{ id: t.id as string, customerId: String(t.customerId), customerName, title: t.title, dueAt: t.dueAt, owner: withOf(t.owner), status: t.status }]
      : []
  })
  meetings.sort((a, b) => a.at.getTime() - b.at.getTime())
  due.sort((a, b) => a.dueAt.getTime() - b.dueAt.getTime())
  missing.sort((a, b) => b.at.getTime() - a.at.getTime())
  return { meetings, due, missing }
}

/** The team link: the meetings from 30 days ago to 6 months ahead, and the open team tasks with a due date. */
export async function teamIcs(who: FeedWho, site: string): Promise<string> {
  const now = Date.now()
  const { meetings, due } = await teamCalendar(now - 30 * DAY, now + 183 * DAY, now)
  const card = (id: string) => `${site}/admin/customers/${id}`
  const events: IcsEvent[] = [
    ...meetings
      .filter((m) => forWho(who, m.with))
      .map((m) => ({
        uid: `meeting-${m.customerId}-${m.at.getTime()}@skillogani`,
        start: m.at,
        title: `פגישת ליווי: ${m.customerName}`,
        description: [`עם ${WITH_HE[m.with]}.`, `כרטיס הלקוח: ${card(m.customerId)}`, `הכנה לפגישה: ${card(m.customerId)}/prep`].join('\n'),
        url: card(m.customerId),
        alarms: [30],
      })),
    ...due
      .filter((t) => forWho(who, t.owner))
      .map((t) => ({
        uid: `team-task-${t.id}@skillogani`,
        start: t.dueAt,
        allDay: true,
        title: `משימת צוות: ${t.title} (${t.customerName})`,
        description: [`באחריות ${WITH_HE[t.owner]}.`, `כרטיס הלקוח: ${card(t.customerId)}`].join('\n'),
        url: card(t.customerId),
      })),
  ]
  const name = who === 'all' ? 'סקיל אורגני: פגישות הצוות' : `סקיל אורגני: הפגישות של ${WITH_HE[who]}`
  return buildIcs(name, events)
}

// ---------- A customer's calendar ----------

export async function customerEvents(customerId: Types.ObjectId, site: string, withTasks: boolean): Promise<IcsEvent[]> {
  const now = Date.now()
  const [thread, tasks] = await Promise.all([
    AdiThread.findOne({ customerId }, { nextMeetingAt: 1, nextMeetingWith: 1 }),
    withTasks
      ? FollowTask.find({ customerId, status: { $in: ['open', 'returned'] }, dueAt: { $gte: new Date(now - 7 * DAY) } }, { title: 1, dueAt: 1 }).limit(50)
      : Promise.resolve([]),
  ])
  const events: IcsEvent[] = []
  const at = thread?.nextMeetingAt
  if (at && at.getTime() > now - 7 * DAY) {
    events.push({
      uid: `meeting-${String(customerId)}-${at.getTime()}@skillogani`,
      start: at,
      title: `פגישת ליווי עם ${WITH_HE[withOf(thread.nextMeetingWith)]} (סקיל אורגני)`,
      description: `הפגישה הבאה שלכם בתוכנית.\nמה כדאי להכין: ${site}/focus\nהסיכומים של הפגישות הקודמות: ${site}/coaching`,
      url: `${site}/coaching`,
      alarms: [24 * 60, 60],
    })
  }
  for (const t of tasks) {
    if (!t.dueAt) continue
    events.push({
      uid: `follow-task-${t.id as string}@skillogani`,
      start: t.dueAt,
      allDay: true,
      title: `להגשה היום: ${t.title}`,
      description: `משימת ההמשך מירין ואורן.\n${site}/focus/${t.id as string}`,
      url: `${site}/focus/${t.id as string}`,
      alarms: [9 * 60],
    })
  }
  // The work windows of the weekly content routine (content/routine.ts), for the next 8 weeks.
  if (withTasks) events.push(...(await routineEvents(customerId, site, 8)))
  // The shooting and publishing days of content management (gcal/items.ts).
  if (withTasks) events.push(...(await contentDayEvents(customerId, site)))
  return events
}

export const customerIcs = async (customerId: Types.ObjectId, site: string) => buildIcs('סקיל אורגני: הפגישות והמשימות שלי', await customerEvents(customerId, site, true))
