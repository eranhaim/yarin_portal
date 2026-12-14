import { createHash } from 'node:crypto'
import type { Types } from 'mongoose'
import { addDays } from '../content/routine.ts'
import { env } from '../env.ts'
import { israelDay } from '../game/crm.ts'
import { openToken } from '../googleCalendar.ts'
import { Customer } from '../models/Customer.ts'
import { CALENDAR_KINDS, CustomerCalendar, type CalendarKind, type CustomerCalendarDoc } from '../models/CustomerCalendar.ts'
import { israelTime } from '../whatsapp/notify.ts'
import { calendarClient, customerCalendarOn } from './client.ts'
import { inviteSender } from './invites.ts'
import { customerItems, type CalItem } from './items.ts'
import { CalError, type CalendarClient, type CalEvent } from './types.ts'

// A customer's Google calendar, kept equal to the portal (Yarin's 12/10 list, item 16).
//
// One way: the portal is the source. Each sync reads the portal's events in the customer's calendar and makes them
// match what the portal knows now:
// - one event per item, found again by an id that is made from the item (so a second sync never adds a copy);
// - an item that changed is written over its own event; a meeting that moved keeps its event and only changes time;
// - an item that is gone (a task that was done, a day that was taken off, a window that was removed) is deleted,
//   but an event that already happened stays, so the calendar keeps its history;
// - a kind that the customer stops syncing is removed completely.

export const CALENDAR_NAME = 'סקיל אורגני'
const CALENDAR_ABOUT = 'הפגישות, המשימות וימי התוכן שלכם מהפורטל של סקיל אורגני. הפורטל מעדכן את היומן הזה לבד: שינויים עושים בפורטל.'
const ZONE = 'Asia/Jerusalem'
const MINUTE = 60_000

/** The site's address in the events' links. One fixed value: a different address would rewrite every event. */
export const calendarSite = () => env.APP_URL?.replace(/\/+$/, '') ?? ''

/** Google's ids take only a-v and 0-9: "sk" and 30 hex digits made from the customer and the item. */
export const eventIdOf = (customerId: string, key: string) => `sk${createHash('sha256').update(`${customerId}:${key}`).digest('hex').slice(0, 30)}`

const clock = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}:00`

type Wanted = {
  id: string
  kind: CalendarKind
  /** Changes when anything the customer sees changes (title, text, time). */
  hash: string
  body: Record<string, unknown>
  /** A moment (ms), a whole day, or neither (the same time every week). */
  start: number | null
  day: string | null
}

export function wantedOf(customerId: string, item: CalItem, today: string, site: string): Wanted {
  const id = eventIdOf(customerId, item.key)
  const hash = createHash('sha256')
    .update(JSON.stringify([item.title, item.description, 'at' in item.when ? [item.when.at.getTime(), item.when.minutes] : 'day' in item.when ? item.when.day : item.when.weekly, item.reminders]))
    .digest('hex')
    .slice(0, 16)
  let time: Record<string, unknown>
  let start: number | null = null
  let day: string | null = null
  if ('at' in item.when) {
    start = item.when.at.getTime()
    time = {
      start: { dateTime: item.when.at.toISOString(), timeZone: ZONE },
      end: { dateTime: new Date(start + item.when.minutes * MINUTE).toISOString(), timeZone: ZONE },
    }
  } else if ('day' in item.when) {
    day = item.when.day
    // A whole day does not block the customer's time.
    time = { start: { date: day }, end: { date: addDays(day, 1) }, transparency: 'transparent' }
  } else {
    // The same hour every week, by the clock in Israel (so summer time moves nothing). The first one is the next such day.
    const { weekday, start: from, minutes } = item.when.weekly
    const first = addDays(today, (weekday - weekdayOf(today) + 7) % 7)
    const until = from + minutes
    time = {
      start: { dateTime: `${first}T${clock(from)}`, timeZone: ZONE },
      end: { dateTime: `${addDays(first, Math.floor(until / 1440))}T${clock(until % 1440)}`, timeZone: ZONE },
      recurrence: ['RRULE:FREQ=WEEKLY'],
    }
  }
  return {
    id,
    kind: item.kind,
    hash,
    start,
    day,
    body: {
      id,
      summary: item.title,
      description: item.description,
      ...time,
      status: 'confirmed',
      reminders: { useDefault: false, overrides: item.reminders.map((minutes) => ({ method: 'popup', minutes })) },
      extendedProperties: { private: { skillogani: '1', kind: item.kind, h: hash } },
      ...(site ? { source: { title: 'סקיל אורגני', url: item.url } } : {}),
    },
  }
}

function weekdayOf(day: string): number {
  const [y = 2000, m = 1, d = 1] = day.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay()
}

const kindOf = (e: CalEvent) => e.extendedProperties?.private?.kind ?? ''

/** The event shows the item as it is now (the customer may also have moved it in Google: the portal puts it back). */
const same = (have: CalEvent, want: Wanted) =>
  have.status !== 'cancelled' &&
  have.extendedProperties?.private?.h === want.hash &&
  (want.start === null || new Date(have.start?.dateTime ?? 0).getTime() === want.start) &&
  (want.day === null || have.start?.date === want.day)

/** An event that already happened (a weekly one never did: it goes on). */
function isPast(e: CalEvent, now: Date, today: string): boolean {
  if (e.recurrence?.length) return false
  if (e.start?.date) return e.start.date < today
  return new Date(e.start?.dateTime ?? 0).getTime() <= now.getTime()
}

export type SyncResult = { events: number; made: number; changed: number; removed: number }

/**
 * Makes one customer's Google calendar match the portal. Throws CalError.
 * `link` must carry its refresh token (`.select('+refreshToken')`).
 */
export async function syncCustomerCalendar(link: CustomerCalendarDoc, client: CalendarClient, site: string, now = new Date()): Promise<SyncResult> {
  let token: string
  try {
    token = openToken(link.refreshToken)
  } catch {
    throw new CalError('auth', 'ההרשאה השמורה לא תקינה. חברו את היומן מחדש.')
  }
  const customerId = String(link.customerId)
  const today = israelDay(now)
  const chosen = (link.kinds ?? []).filter((k): k is CalendarKind => (CALENDAR_KINDS as readonly string[]).includes(k))

  const makeCalendar = async () => {
    const id = await client.createCalendar(token, CALENDAR_NAME, CALENDAR_ABOUT)
    link.calendarId = id
    await CustomerCalendar.updateOne({ _id: link._id }, { $set: { calendarId: id } })
    return id
  }
  let calendarId = link.calendarId || (await makeCalendar())
  let have: CalEvent[]
  try {
    have = await client.listEvents(token, calendarId)
  } catch (err) {
    // The customer deleted the calendar in Google: a new one, once.
    if (!(err instanceof CalError && err.kind === 'gone')) throw err
    calendarId = await makeCalendar()
    have = []
  }

  // When the team's calendar sends this customer an invitation to each meeting (gcal/invites.ts) and it reaches this
  // same Google account, the meeting is already in their calendar: the portal does not write it a second time.
  let kinds = chosen
  if (chosen.includes('meetings') && (await inviteSender())) {
    const customer = await Customer.findById(link.customerId, { email: 1 })
    if (customer && link.email && customer.email.toLowerCase() === link.email.toLowerCase()) kinds = chosen.filter((k) => k !== 'meetings')
  }

  const want = (await customerItems(link.customerId as Types.ObjectId, site, kinds, now)).map((item) => wantedOf(customerId, item, today, site))
  const wantedIds = new Set(want.map((w) => w.id))
  const byId = new Map(have.map((e) => [e.id, e]))
  // A meeting that moved: its event (made for the old time) is free, and has not started. It takes the new time.
  const free = have.filter((e) => kindOf(e) === 'meetings' && !wantedIds.has(e.id) && e.status !== 'cancelled' && !isPast(e, now, today))
  const kept = new Set<string>()
  const result: SyncResult = { events: want.length, made: 0, changed: 0, removed: 0 }

  for (const w of want) {
    const own = byId.get(w.id)
    const moved = !own && w.kind === 'meetings' ? free.shift() : undefined
    const e = own ?? moved
    if (e) kept.add(e.id)
    if (e && same(e, w)) continue
    if (e) {
      await client.updateEvent(token, calendarId, e.id, { ...w.body, id: e.id })
      result.changed += 1
      continue
    }
    // Google remembers the id of an event that was deleted there: then the same event is written again.
    if ((await client.insertEvent(token, calendarId, w.body)) === 'exists') await client.updateEvent(token, calendarId, w.id, w.body)
    result.made += 1
  }

  for (const e of have) {
    if (wantedIds.has(e.id) || kept.has(e.id) || e.status === 'cancelled') continue
    const kind = kindOf(e) as CalendarKind
    // A kind the customer still syncs: what already happened stays. A kind they turned off: all of it goes.
    if (chosen.includes(kind) && isPast(e, now, today)) continue
    await client.deleteEvent(token, calendarId, e.id)
    result.removed += 1
  }
  return result
}

// ---------- One link: sync, and keep the result on it ----------

const RATE_WAIT = 5 * MINUTE
const FAIL_WAIT = 10 * MINUTE
const MAX_WAIT = 120 * MINUTE

/** How long to wait after the n-th failure in a row. */
export const waitAfter = (kind: 'rate' | 'other', fails: number) => Math.min(MAX_WAIT, (kind === 'rate' ? RATE_WAIT : FAIL_WAIT) * 2 ** Math.max(0, fails - 1))

const running = new Map<string, Promise<void>>()

/** Syncs one customer's link and keeps the result on it. Never throws. Two calls at once make one sync. */
export function syncLink(customerId: Types.ObjectId | string, now = new Date()): Promise<void> {
  const key = String(customerId)
  const active = running.get(key)
  if (active) return active
  const run = (async () => {
    const link = await CustomerCalendar.findOne({ customerId }).select('+refreshToken')
    if (!link) return
    try {
      const result = await syncCustomerCalendar(link, calendarClient(), calendarSite(), now)
      await CustomerCalendar.updateOne({ _id: link._id }, { $set: { lastSyncAt: now, events: result.events, errorKind: '', lastError: '', fails: 0, nextTryAt: null } })
    } catch (err) {
      const kind = err instanceof CalError ? (err.kind === 'gone' ? 'other' : err.kind) : 'other'
      const message = err instanceof CalError ? err.message : 'שגיאה זמנית בחיבור לגוגל. ננסה שוב בעוד כמה דקות.'
      // Never the token, and nothing of the customer's: only what went wrong.
      if (!(err instanceof CalError)) console.error('Customer calendar sync failed', key, err instanceof Error ? err.message : 'unknown error')
      const fails = (link.fails ?? 0) + 1
      await CustomerCalendar.updateOne(
        { _id: link._id },
        // Without the permission there is nothing to try again: the customer connects again.
        { $set: { errorKind: kind, lastError: message.slice(0, 300), fails, nextTryAt: kind === 'auth' ? null : new Date(now.getTime() + waitAfter(kind, fails)) } },
      )
    }
  })().finally(() => running.delete(key))
  running.set(key, run)
  return run
}

/** Ends a customer's link: the portal's calendar is deleted in Google, the permission is given back, the row goes. */
export async function dropCustomerCalendar(customerId: Types.ObjectId | string): Promise<boolean> {
  await running.get(String(customerId))?.catch(() => undefined)
  const link = await CustomerCalendar.findOne({ customerId }).select('+refreshToken')
  if (!link) return false
  let token = ''
  try {
    token = openToken(link.refreshToken)
  } catch {
    token = ''
  }
  if (token) {
    const client = calendarClient()
    if (link.calendarId) await client.deleteCalendar(token, link.calendarId)
    await client.revoke(token)
  }
  await link.deleteOne()
  return true
}

// ---------- When to sync ----------

const soon = new Map<string, NodeJS.Timeout>()

/** Something of this customer changed (a task, a content day, a window, a meeting): sync in a few seconds. */
export function requestCustomerSync(customerId: Types.ObjectId | string): void {
  if (!customerCalendarOn) return
  const key = String(customerId)
  const waiting = soon.get(key)
  if (waiting) clearTimeout(waiting)
  const timer = setTimeout(() => {
    soon.delete(key)
    void (async () => {
      const link = await CustomerCalendar.findOne({ customerId: key }, { errorKind: 1, nextTryAt: 1 })
      // No link, no permission, or Google asked to wait: the timed round picks it up when it may.
      if (!link || link.errorKind === 'auth' || (link.nextTryAt && link.nextTryAt.getTime() > Date.now())) return
      await syncLink(key)
    })().catch((err) => console.error('Customer calendar sync failed', key, err instanceof Error ? err.message : 'unknown error'))
  }, 5_000)
  timer.unref()
  soon.set(key, timer)
}

let round: Promise<void> | null = null

/** Every link that may be tried now, one after the other. A customer who left the program loses the link. */
export function syncAllCustomers(now = new Date()): Promise<void> {
  if (round) return round
  round = (async () => {
    const links = await CustomerCalendar.find({ errorKind: { $ne: 'auth' }, $or: [{ nextTryAt: null }, { nextTryAt: { $lte: now } }] }, { customerId: 1 }).limit(2000)
    for (const link of links) {
      if (await Customer.exists({ _id: link.customerId, active: true })) await syncLink(link.customerId as Types.ObjectId, now)
      else await dropCustomerCalendar(link.customerId as Types.ObjectId)
    }
  })().finally(() => {
    round = null
  })
  return round
}

/** Every 15 minutes as well: a change that came another way (the team, Adi, a meeting summary) and a link that waited. */
export function startCustomerCalendarSync(): void {
  if (!customerCalendarOn) return
  setTimeout(() => void syncAllCustomers().catch(() => undefined), 90_000).unref()
  setInterval(() => void syncAllCustomers().catch(() => undefined), 15 * MINUTE).unref()
}

/** The Israel hour and minute of a moment, for "we try again at 14:35". */
export const clockOf = (at: Date) => {
  const { minutes } = israelTime(at)
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`
}
