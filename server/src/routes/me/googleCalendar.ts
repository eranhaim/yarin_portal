import { createHmac, timingSafeEqual } from 'node:crypto'
import type { Request, Response } from 'express'
import { Router } from 'express'
import { isValidObjectId } from 'mongoose'
import { z } from 'zod'
import { readSession } from '../../auth/session.ts'
import { siteOf } from '../../calendar.ts'
import { env } from '../../env.ts'
import { calendarClient, customerCalendarOn } from '../../gcal/client.ts'
import { clockOf, dropCustomerCalendar, requestCustomerSync, syncLink } from '../../gcal/customerSync.ts'
import { inviteSender } from '../../gcal/invites.ts'
import { sealToken } from '../../googleCalendar.ts'
import { parseBody } from '../../http.ts'
import { logAction } from '../../models/ActionLog.ts'
import { AdiThread } from '../../models/Adi.ts'
import { CalendarFeed } from '../../models/CalendarFeed.ts'
import { ContentRoutine } from '../../models/ContentRoutine.ts'
import { Customer, type CustomerDoc } from '../../models/Customer.ts'
import { CALENDAR_KINDS, CustomerCalendar, type CalendarKind, type CustomerCalendarDoc } from '../../models/CustomerCalendar.ts'
import { customerOf } from './shared.ts'

// The customer's own Google Calendar (Yarin's 12/10 list, item 16): connect with consent, choose what goes in, sync
// now, disconnect. The permission that stays (the refresh token) is kept encrypted, is never in an answer of these
// routes and is never logged. Without a link, the personal calendar link (routes/me/calendar.ts) works as before.
export const myGoogleCalendarRouter = Router()

async function statusOf(customer: CustomerDoc, link: CustomerCalendarDoc | null) {
  const [feed, sender, meeting, routine] = await Promise.all([
    CalendarFeed.exists({ kind: 'customer', customerId: customer._id }),
    inviteSender(),
    AdiThread.exists({ customerId: customer._id, nextMeetingAt: { $gt: new Date(Date.now() - 7 * 86_400_000) } }),
    ContentRoutine.exists({ customerId: customer._id, 'windows.0': { $exists: true } }),
  ])
  const kinds = (link?.kinds ?? [...CALENDAR_KINDS]).filter((k): k is CalendarKind => (CALENDAR_KINDS as readonly string[]).includes(k))
  const waitUntil = link?.nextTryAt && link.nextTryAt.getTime() > Date.now() ? link.nextTryAt : null
  return {
    /** The Google app is set on this server. */
    available: customerCalendarOn,
    connected: Boolean(link),
    email: link?.email ?? '',
    kinds,
    events: link?.events ?? 0,
    lastSyncAt: link?.lastSyncAt ?? null,
    error: link?.errorKind ? { kind: link.errorKind as 'auth' | 'rate' | 'other', text: link.lastError ?? '', retryAt: waitUntil ? clockOf(waitUntil) : null } : null,
    /** The team sends an invitation for each meeting to the customer's own address: the meeting is then not written twice. */
    invited: Boolean(sender && link?.email && link.email.toLowerCase() === customer.email.toLowerCase()),
    /** The customer also has a personal calendar link (the way without a Google account). */
    feed: Boolean(feed),
    /** Which calendar files there is something to download for (the way without any link). */
    files: { meeting: Boolean(meeting), windows: Boolean(routine) },
  }
}

const linkOf = (customer: CustomerDoc) => CustomerCalendar.findOne({ customerId: customer._id })

myGoogleCalendarRouter.get('/google-calendar', async (_req, res) => {
  const customer = customerOf(res)
  res.json(await statusOf(customer, await linkOf(customer)))
})

// ---------- The sign-in ----------

const STATE_MAX_AGE_MS = 15 * 60_000
const sign = (value: string) => createHmac('sha256', env.SESSION_SECRET).update(`gcal-customer:${value}`).digest('base64url').slice(0, 32)

/** Who asked and when, signed, so Google's answer links the calendar of the customer who asked. */
export function makeCustomerState(customerId: string, now = Date.now()): string {
  const value = `cust.${customerId}.${now.toString(36)}`
  return `${value}.${sign(value)}`
}

/** The customer id of a state, or null when it is not ours or older than 15 minutes. */
export function readCustomerState(state: string, now = Date.now()): string | null {
  const [mark, customerId, ts, mac] = state.split('.')
  if (mark !== 'cust' || !customerId || !ts || !mac || !isValidObjectId(customerId)) return null
  const expected = Buffer.from(sign(`cust.${customerId}.${ts}`))
  const given = Buffer.from(mac)
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null
  const at = parseInt(ts, 36)
  return Number.isFinite(at) && now - at >= -60_000 && now - at <= STATE_MAX_AGE_MS ? customerId : null
}

myGoogleCalendarRouter.post('/google-calendar/connect', (req, res) => {
  if (!customerCalendarOn) {
    res.status(503).json({ error: 'החיבור ל-Google Calendar עוד לא פעיל. בינתיים אפשר להשתמש בקישור האישי ליומן.' })
    return
  }
  res.json({ url: calendarClient().consentUrl(makeCustomerState(customerOf(res).id as string), siteOf(req)) })
})

/**
 * Google's answer for a customer (the shared address /api/google-calendar/callback; routes/admin/googleCalendar.ts
 * calls this first). Returns false when the state is not a customer's, so the admin flow goes on.
 */
export async function customerGoogleCallback(req: Request, res: Response): Promise<boolean> {
  const q = req.query as Record<string, unknown>
  if (typeof q.state !== 'string' || !q.state.startsWith('cust.')) return false
  const site = siteOf(req)
  const back = (result: 'connected' | 'failed' | 'cancelled'): true => {
    res.redirect(303, `${site}/my-calendar?google=${result}`)
    return true
  }
  const customerId = readCustomerState(q.state)
  if (!customerCalendarOn || !customerId) return back('failed')
  // The same browser that asked: the customer's own session must be the one in the state.
  if ((await readSession(req, 'customer')) !== customerId) return back('failed')
  if (typeof q.error === 'string') return back(q.error === 'access_denied' ? 'cancelled' : 'failed')
  if (typeof q.code !== 'string' || q.code.length > 2000) return back('failed')
  const customer = await Customer.findById(customerId)
  if (!customer || !customer.active) return back('failed')
  try {
    const client = calendarClient()
    const { refreshToken, email } = await client.exchange(q.code, site)
    const before = await CustomerCalendar.findOne({ customerId: customer._id }).select('+refreshToken')
    // Another Google account than before: the old account gets its permission back, and a new calendar is made.
    const sameAccount = Boolean(before && before.email === email)
    if (before && !sameAccount) await dropCustomerCalendar(customer._id)
    await CustomerCalendar.findOneAndUpdate(
      { customerId: customer._id },
      {
        $set: { email: email.slice(0, 200), refreshToken: sealToken(refreshToken), calendarId: sameAccount ? (before?.calendarId ?? '') : '', errorKind: '', lastError: '', fails: 0, nextTryAt: null },
        $setOnInsert: { kinds: [...CALENDAR_KINDS] },
      },
      { upsert: true },
    )
    await logAction({ kind: 'googleCalendar', actor: customer.name, actorId: customerId, customerId: customer._id, to: customer.name, result: 'done', detail: 'הלקוח חיבר את יומן גוגל שלו' })
    // The first sync makes the calendar and fills it. A slow one goes on after the page opens.
    await Promise.race([syncLink(customer._id), new Promise((resolve) => setTimeout(resolve, 8_000))])
    back('connected')
  } catch (err) {
    console.error('Customer calendar sign-in failed', customerId, err instanceof Error ? err.message : 'unknown error')
    back('failed')
  }
  return true
}

// ---------- What goes in, sync now, disconnect ----------

const kindsBody = z.object({ kinds: z.array(z.enum(CALENDAR_KINDS)).max(CALENDAR_KINDS.length) })

myGoogleCalendarRouter.put('/google-calendar', async (req, res) => {
  const body = parseBody(kindsBody, req, res)
  if (!body) return
  const customer = customerOf(res)
  const kinds = CALENDAR_KINDS.filter((k) => body.kinds.includes(k))
  const link = await CustomerCalendar.findOneAndUpdate({ customerId: customer._id }, { $set: { kinds } }, { returnDocument: 'after' })
  if (!link) {
    res.status(404).json({ error: 'יומן גוגל לא מחובר' })
    return
  }
  if (link.errorKind !== 'auth') await syncLink(customer._id)
  res.json(await statusOf(customer, await linkOf(customer)))
})

myGoogleCalendarRouter.post('/google-calendar/sync', async (_req, res) => {
  const customer = customerOf(res)
  const link = await linkOf(customer)
  if (!link) {
    res.status(404).json({ error: 'יומן גוגל לא מחובר' })
    return
  }
  // Without the permission there is nothing to try, and while Google asks to wait the portal waits.
  const waiting = link.errorKind === 'rate' && link.nextTryAt && link.nextTryAt.getTime() > Date.now()
  if (link.errorKind !== 'auth' && !waiting) await syncLink(customer._id)
  res.json(await statusOf(customer, await linkOf(customer)))
})

myGoogleCalendarRouter.delete('/google-calendar', async (_req, res) => {
  const customer = customerOf(res)
  if (await dropCustomerCalendar(customer._id)) {
    await logAction({ kind: 'googleCalendar', actor: customer.name, actorId: customer.id as string, customerId: customer._id, to: customer.name, result: 'done', detail: 'הלקוח ניתק את יומן גוגל שלו' })
  }
  res.json(await statusOf(customer, null))
})

// ---------- A change of the customer's data: the calendar follows in a few seconds ----------

const READS = new Set(['GET', 'HEAD', 'OPTIONS'])
/** The parts of the customer's area whose changes show in a calendar: tasks, content management, the weekly routine. */
const CALENDAR_PATHS = /^\/(follow-tasks|tasks|content)(\/|$)/

/** Mounted before the customer's routes: after a change that worked, the customer's Google calendar is synced. */
export function calendarFollows(req: Request, res: Response, next: () => void): void {
  if (customerCalendarOn && !READS.has(req.method) && CALENDAR_PATHS.test(req.path)) {
    res.on('finish', () => {
      const customer = res.locals.customer as CustomerDoc | undefined
      if (customer && res.statusCode < 400) requestCustomerSync(customer._id)
    })
  }
  next()
}
