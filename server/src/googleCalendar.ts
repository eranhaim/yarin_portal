import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { env } from './env.ts'
import { inviteSender } from './gcal/invites.ts'
import { AdiThread } from './models/Adi.ts'
import { Customer } from './models/Customer.ts'
import { GoogleCalendar, type GoogleCalendarDoc, type GoogleWho } from './models/GoogleCalendar.ts'
import { MeetingPrep } from './models/MeetingPrep.ts'

// The customer meetings in Google Calendar (Yarin, 7 Dec). The same Google sign-in as the SOON project (the same
// Google Cloud app, GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET), with the smallest calendar permission:
// "calendar.app.created" lets the portal make a calendar of its own in the admin's account and change only that
// calendar. It cannot read or change the admin's other calendars.
//
// One way: the portal is the source. Each sync makes the calendar match the meetings that are set in the portal
// (the next meeting of each active customer): new meetings are added, changed ones move, cancelled ones are removed.
// A meeting that already started is never touched, so the calendar keeps the history.

export const googleConfigured = Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET)

const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth'
const TOKEN_URL = 'https://oauth2.googleapis.com/token'
const REVOKE_URL = 'https://oauth2.googleapis.com/revoke'
const API = 'https://www.googleapis.com/calendar/v3'
const SCOPE = 'https://www.googleapis.com/auth/calendar.app.created openid email'
const ZONE = 'Asia/Jerusalem'
const CALENDAR_NAME = 'סקיל אורגני · פגישות'
const MEETING_MS = 60 * 60_000
/** A meeting that started up to this long ago still counts as the next meeting (it may run now). */
const PAST_MS = 2 * 3_600_000
const AHEAD_MS = 120 * 86_400_000
const STATE_MAX_AGE_MS = 15 * 60_000
const WITH_HE: Record<string, string> = { yarin: 'ירין', oren: 'אורן', both: 'ירין ואורן' }
/** Google's event colors: blueberry for Yarin, basil for Oran, banana for both. */
const COLOR: Record<string, string> = { yarin: '9', oren: '10', both: '5' }

export const callbackPath = '/api/google-calendar/callback'
export const redirectUri = (site: string) => `${site}${callbackPath}`

// ---------- The refresh token, encrypted at rest ----------

const key = createHash('sha256').update(`gcal:${env.SESSION_SECRET}`).digest()

export function sealToken(token: string): string {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  const data = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()])
  return ['v1', iv.toString('base64url'), cipher.getAuthTag().toString('base64url'), data.toString('base64url')].join('.')
}

export function openToken(sealed: string): string {
  const [v, iv, tag, data] = sealed.split('.')
  if (v !== 'v1' || !iv || !tag || !data) throw new GoogleError('auth', 'הקישור לגוגל לא תקין. התחברו מחדש.')
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'))
  decipher.setAuthTag(Buffer.from(tag, 'base64url'))
  return Buffer.concat([decipher.update(Buffer.from(data, 'base64url')), decipher.final()]).toString('utf8')
}

// ---------- The sign-in ----------

const sign = (value: string) => createHmac('sha256', env.GOOGLE_CLIENT_SECRET ?? '').update(`gcal:${value}`).digest('base64url').slice(0, 32)

/** The state of the sign-in: who asked and when, signed, so the answer from Google goes to the right admin. */
export function makeState(adminId: string, now = Date.now()): string {
  const value = `${adminId}.${now.toString(36)}`
  return `${value}.${sign(value)}`
}

/** The admin id of a state, or null when it is not ours or older than 15 minutes. */
export function readState(state: string, now = Date.now()): string | null {
  const [adminId, ts, mac] = state.split('.')
  if (!adminId || !ts || !mac || !/^[A-Za-z0-9]{1,60}$/.test(adminId)) return null
  const expected = Buffer.from(sign(`${adminId}.${ts}`))
  const given = Buffer.from(mac)
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null
  const at = parseInt(ts, 36)
  return Number.isFinite(at) && now - at >= -60_000 && now - at <= STATE_MAX_AGE_MS ? adminId : null
}

export function consentUrl(adminId: string, site: string): string {
  const q = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID ?? '',
    redirect_uri: redirectUri(site),
    response_type: 'code',
    scope: SCOPE,
    access_type: 'offline',
    // Consent every time: Google gives a refresh token only then.
    prompt: 'consent',
    include_granted_scopes: 'true',
    state: makeState(adminId),
  })
  return `${AUTH_URL}?${q}`
}

export class GoogleError extends Error {
  /** auth = the link does not work any more (sign in again); gone = the calendar was deleted; other. */
  readonly kind: 'auth' | 'gone' | 'other'
  constructor(kind: 'auth' | 'gone' | 'other', message: string) {
    super(message)
    this.kind = kind
  }
}

async function tokenRequest(form: Record<string, string>): Promise<{ access_token: string; expires_in?: number; refresh_token?: string; id_token?: string }> {
  const res = await fetch(TOKEN_URL, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(form), signal: AbortSignal.timeout(15_000) })
  const json = (await res.json().catch(() => ({}))) as { access_token?: string; error?: string; error_description?: string }
  if (!res.ok || !json.access_token) {
    if (json.error === 'invalid_grant') throw new GoogleError('auth', 'גוגל ביטלה את ההרשאה (או שעברו 7 ימים במצב בדיקה). התחברו מחדש.')
    throw new GoogleError('other', `גוגל לא נתנה גישה (${json.error ?? res.status}).`)
  }
  return json as { access_token: string }
}

/** The answer of the sign-in: the refresh token and the account's email. */
export async function exchangeCode(code: string, site: string): Promise<{ refreshToken: string; email: string; accessToken: string }> {
  const out = await tokenRequest({ code, client_id: env.GOOGLE_CLIENT_ID ?? '', client_secret: env.GOOGLE_CLIENT_SECRET ?? '', redirect_uri: redirectUri(site), grant_type: 'authorization_code' })
  if (!out.refresh_token) throw new GoogleError('other', 'גוגל לא נתנה הרשאה קבועה. נסו שוב.')
  // The id token comes straight from Google over TLS: its email is read without checking the signature.
  let email = ''
  try {
    const payload = JSON.parse(Buffer.from((out.id_token ?? '').split('.')[1] ?? '', 'base64url').toString('utf8')) as { email?: string }
    email = String(payload.email ?? '').slice(0, 200)
  } catch {
    email = ''
  }
  tokens.set(out.refresh_token, { token: out.access_token, until: Date.now() + (out.expires_in ?? 3600) * 1000 - 60_000 })
  return { refreshToken: out.refresh_token, email, accessToken: out.access_token }
}

/** Access tokens live an hour; they are kept in memory only. */
const tokens = new Map<string, { token: string; until: number }>()

export async function accessToken(refreshToken: string): Promise<string> {
  const known = tokens.get(refreshToken)
  if (known && known.until > Date.now()) return known.token
  const out = await tokenRequest({ refresh_token: refreshToken, client_id: env.GOOGLE_CLIENT_ID ?? '', client_secret: env.GOOGLE_CLIENT_SECRET ?? '', grant_type: 'refresh_token' })
  tokens.set(refreshToken, { token: out.access_token, until: Date.now() + (out.expires_in ?? 3600) * 1000 - 60_000 })
  return out.access_token
}

export async function revoke(refreshToken: string): Promise<void> {
  tokens.delete(refreshToken)
  await fetch(REVOKE_URL, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token: refreshToken }), signal: AbortSignal.timeout(10_000) }).catch(() => undefined)
}

// ---------- The Calendar API ----------

type Call = { status: number; json: Record<string, unknown> }

export async function gapi(token: string, method: string, path: string, body?: unknown): Promise<Call> {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: { authorization: `Bearer ${token}`, ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(20_000),
  })
  const json = res.status === 204 ? {} : ((await res.json().catch(() => ({}))) as Record<string, unknown>)
  if (res.status === 401) throw new GoogleError('auth', 'גוגל לא מקבלת את ההרשאה. התחברו מחדש.')
  return { status: res.status, json }
}

const failure = (call: Call, what: string) => {
  const err = call.json.error as { message?: string } | undefined
  return new GoogleError('other', `${what}: ${call.status}${err?.message ? ` ${err.message.slice(0, 120)}` : ''}`)
}

async function makeCalendar(token: string): Promise<string> {
  const call = await gapi(token, 'POST', '/calendars', {
    summary: CALENDAR_NAME,
    timeZone: ZONE,
    description: 'הפגישות עם הלקוחות מהפורטל של סקיל אורגני. הפורטל מעדכן את היומן הזה לבד: שינוי מועד עושים בפורטל.',
  })
  if (call.status >= 300 || typeof call.json.id !== 'string') throw failure(call, 'לא הצלחנו ליצור יומן בגוגל')
  return call.json.id
}

// ---------- The meetings ----------

/** Google event ids use only a-v and 0-9: "sk", the customer id (hex) and the minute of the meeting (base 32). */
export const eventIdOf = (customerId: string, at: Date) => `sk${customerId}${Math.round(at.getTime() / 60_000).toString(32)}`

type Wanted = {
  id: string
  customerId: string
  /** The customer's address in the portal: the invitation goes there, when the team turned invitations on. */
  email: string
  body: Record<string, unknown>
  /**
   * What the event says when the customer is a guest of it: the customer reads the same event, so it carries nothing
   * of the team's own (no preparation notes, no links to the admin pages).
   */
  shared: Record<string, unknown>
  start: number
  /** The meeting's Google Meet, if a calendar already made one: its link and Google's conference data. */
  meetUrl: string
  meet: Record<string, unknown> | null
}

const forWho = (who: GoogleWho, withKey: string) => who === 'all' || withKey === 'both' || withKey === '' || withKey === who

/** The events the calendar should hold now, for one admin's choice of meetings. */
export async function wantedEvents(who: GoogleWho, site: string, now = Date.now()): Promise<Wanted[]> {
  const threads = await AdiThread.find(
    { nextMeetingAt: { $gte: new Date(now - PAST_MS), $lte: new Date(now + AHEAD_MS) } },
    { customerId: 1, nextMeetingAt: 1, nextMeetingWith: 1, meetUrl: 1, meetFor: 1, meetData: 1 },
  )
  const chosen = threads.filter((t) => forWho(who, t.nextMeetingWith ?? ''))
  if (!chosen.length) return []
  const ids = chosen.map((t) => t.customerId)
  const [customers, preps] = await Promise.all([
    Customer.find({ _id: { $in: ids }, active: true }, { name: 1, email: 1 }),
    MeetingPrep.aggregate<{ _id: unknown; headline: string; meetingAt: Date | null }>([
      { $match: { customerId: { $in: ids } } },
      { $sort: { createdAt: -1 } },
      { $group: { _id: '$customerId', headline: { $first: '$headline' }, meetingAt: { $first: '$meetingAt' } } },
    ]),
  ])
  const nameOf = new Map(customers.map((c) => [c.id as string, c.name]))
  const emailOf = new Map(customers.map((c) => [c.id as string, c.email]))
  const prepOf = new Map(preps.map((p) => [String(p._id), p]))
  const out: Wanted[] = []
  for (const t of chosen) {
    const customerId = t.customerId.toString()
    const name = nameOf.get(customerId)
    if (!name || !t.nextMeetingAt) continue
    const withKey = t.nextMeetingWith || 'both'
    const at = t.nextMeetingAt
    const prep = prepOf.get(customerId)
    const headline = prep && prep.meetingAt && prep.meetingAt.getTime() === at.getTime() ? prep.headline : ''
    const description = [
      `פגישת חתך עם ${name} (עם ${WITH_HE[withKey] ?? 'ירין ואורן'}).`,
      headline && `\nבקצרה: ${headline}`,
      site && `\nההכנה לפגישה: ${site}/admin/customers/${customerId}/prep`,
      site && `כרטיס הלקוח: ${site}/admin/customers/${customerId}`,
      '\nהאירוע מגיע מהפורטל. שינוי מועד או ביטול עושים בפורטל, והיומן מתעדכן לבד.',
    ]
      .filter(Boolean)
      .join('\n')
    const id = eventIdOf(customerId, at)
    const shared = {
      summary: `פגישת ליווי: ${name} · ${WITH_HE[withKey] ?? 'ירין ואורן'} (סקיל אורגני)`,
      description: [
        `פגישת הליווי של ${name} עם ${WITH_HE[withKey] ?? 'ירין ואורן'} בתוכנית סקיל אורגני.`,
        site && `\nמה כדאי להכין: ${site}/focus`,
        site && `הסיכומים של הפגישות הקודמות: ${site}/coaching`,
        '\nשינוי מועד או ביטול עושים מול ירין ואורן, והיומן מתעדכן לבד.',
      ]
        .filter(Boolean)
        .join('\n'),
      ...(site ? { source: { title: 'סקיל אורגני', url: `${site}/coaching` } } : {}),
    }
    const ownMeet = Boolean(t.meetUrl && t.meetFor && t.meetFor.getTime() === at.getTime())
    out.push({
      id,
      customerId,
      email: emailOf.get(customerId) ?? '',
      shared,
      start: at.getTime(),
      meetUrl: ownMeet ? (t.meetUrl ?? '') : '',
      meet: ownMeet && t.meetData && typeof t.meetData === 'object' ? (t.meetData as Record<string, unknown>) : null,
      body: {
        id,
        summary: `פגישה: ${name} · ${WITH_HE[withKey] ?? 'ירין ואורן'}`,
        description,
        start: { dateTime: at.toISOString(), timeZone: ZONE },
        end: { dateTime: new Date(at.getTime() + MEETING_MS).toISOString(), timeZone: ZONE },
        colorId: COLOR[withKey] ?? COLOR.both,
        status: 'confirmed',
        reminders: { useDefault: false, overrides: [{ method: 'popup', minutes: 30 }] },
        extendedProperties: { private: { skillogani: '1', customerId } },
        ...(site ? { source: { title: 'סקיל אורגני', url: `${site}/admin/customers/${customerId}/prep` } } : {}),
      },
    })
  }
  return out
}

type GConference = { entryPoints?: { entryPointType?: string; uri?: string }[]; createRequest?: unknown; [key: string]: unknown }
type GEvent = {
  id: string
  summary?: string
  description?: string
  colorId?: string
  status?: string
  start?: { dateTime?: string }
  hangoutLink?: string
  conferenceData?: GConference
  attendees?: { email?: string }[]
  extendedProperties?: { private?: Record<string, string> }
}

/** The Google Meet link of an event ('' = none yet: no Meet, or Google still makes it). */
const meetLinkOf = (e: GEvent | undefined): string =>
  e?.hangoutLink || e?.conferenceData?.entryPoints?.find((p) => p.entryPointType === 'video')?.uri || ''

/** Each meeting gets its own Meet (Yarin, 9 Dec: the meetings are in Google Meet). The request id makes it once. */
const newMeet = (eventId: string) => ({ createRequest: { requestId: `meet-${eventId}`, conferenceSolutionKey: { type: 'hangoutsMeet' } } })

/** Keeps a meeting's Meet on its thread: the portal shows the link, and the other team calendars copy the same Meet. */
async function keepMeet(want: Wanted, event: GEvent): Promise<void> {
  const url = meetLinkOf(event)
  if (!url || want.meetUrl || !/^https:\/\/meet\.google\.com\//.test(url)) return
  const at = new Date(want.start)
  const { createRequest: _made, ...meet } = event.conferenceData ?? {}
  await AdiThread.updateOne(
    { customerId: want.customerId, nextMeetingAt: at, $or: [{ meetFor: { $ne: at } }, { meetUrl: '' }] },
    { $set: { meetUrl: url.slice(0, 300), meetFor: at, meetData: event.conferenceData ? meet : null } },
  )
  want.meetUrl = url
}

async function listOurs(token: string, calendarId: string, now: number): Promise<GEvent[]> {
  const out: GEvent[] = []
  let pageToken = ''
  for (let page = 0; page < 10; page++) {
    const q = new URLSearchParams({ privateExtendedProperty: 'skillogani=1', timeMin: new Date(now - PAST_MS).toISOString(), singleEvents: 'true', maxResults: '250' })
    if (pageToken) q.set('pageToken', pageToken)
    const call = await gapi(token, 'GET', `/calendars/${encodeURIComponent(calendarId)}/events?${q}`)
    if (call.status === 404) throw new GoogleError('gone', 'היומן נמחק בגוגל.')
    if (call.status >= 300) throw failure(call, 'לא הצלחנו לקרוא את היומן')
    out.push(...((call.json.items as GEvent[] | undefined) ?? []))
    pageToken = typeof call.json.nextPageToken === 'string' ? call.json.nextPageToken : ''
    if (!pageToken) break
  }
  return out
}

/** The guests of an event (the customer, when this calendar sends the invitations), as one comparable line. */
const guestsOf = (e: GEvent) =>
  (e.attendees ?? [])
    .map((a) => (a.email ?? '').toLowerCase())
    .filter(Boolean)
    .sort()
    .join(',')

/** What goes into the event: with the customer as a guest, the text that the customer may read. */
const bodyOf = (want: Wanted, guest: string): Record<string, unknown> => (guest ? { ...want.body, ...want.shared } : want.body)

const same = (have: GEvent, want: Wanted, meetOn: boolean, guest: string) =>
  have.status !== 'cancelled' &&
  guestsOf(have) === guest &&
  (!meetOn || (meetLinkOf(have) !== '' && (!want.meetUrl || meetLinkOf(have) === want.meetUrl))) &&
  have.summary === bodyOf(want, guest).summary &&
  (have.description ?? '') === bodyOf(want, guest).description &&
  have.colorId === want.body.colorId &&
  new Date(have.start?.dateTime ?? 0).getTime() === want.start

/** Makes one admin's Google calendar match the portal. Returns the number of meetings in it. Throws GoogleError. */
export async function syncCalendar(row: GoogleCalendarDoc, site: string, now = Date.now()): Promise<number> {
  const sealed = row.refreshToken ?? (await GoogleCalendar.findById(row._id).select('+refreshToken'))?.refreshToken
  if (!sealed) throw new GoogleError('auth', 'אין הרשאה שמורה. התחברו מחדש.')
  const token = await accessToken(openToken(sealed))
  let calendarId = row.calendarId
  if (!calendarId) {
    calendarId = await makeCalendar(token)
    await GoogleCalendar.updateOne({ _id: row._id }, { $set: { calendarId } })
  }
  let have: GEvent[]
  try {
    have = await listOurs(token, calendarId, now)
  } catch (err) {
    // The admin deleted the calendar in Google: make a new one, once.
    if (!(err instanceof GoogleError && err.kind === 'gone')) throw err
    calendarId = await makeCalendar(token)
    await GoogleCalendar.updateOne({ _id: row._id }, { $set: { calendarId } })
    have = []
  }
  const want = await wantedEvents((row.who ?? 'all') as GoogleWho, site, now)
  const path = (id = '') => `/calendars/${encodeURIComponent(calendarId)}/events${id ? `/${id}` : ''}`
  const byId = new Map(have.map((e) => [e.id, e]))
  // Invitations to the customers (gcal/invites.ts, off until the team turns them on): one admin's calendar sends them,
  // so a customer gets one invitation per meeting. The customer is then a guest of the event, and Google emails them
  // when the meeting is set, moved or cancelled.
  const inviting = (await inviteSender()) === row.adminId
  // A meeting that moved keeps its event (the id was made for the old time): the event only changes its time, and a
  // guest gets "the time changed" and not a cancellation with a new invitation.
  const wantedIds = new Set(want.map((w) => w.id))
  const moved = new Map<string, GEvent>()
  for (const e of have) {
    const customerId = e.extendedProperties?.private?.customerId
    if (customerId && !wantedIds.has(e.id) && e.status !== 'cancelled' && new Date(e.start?.dateTime ?? 0).getTime() > now) moved.set(customerId, e)
  }
  const kept = new Set<string>()
  let meetOn = !row.meetOff
  let guestsOn = inviting && !row.inviteOff
  for (const w of want) {
    const e = byId.get(w.id) ?? moved.get(w.customerId)
    const eventId = e?.id ?? w.id
    const guest = guestsOn && w.email ? w.email.toLowerCase() : ''
    if (e) kept.add(e.id)
    if (e && same(e, w, meetOn, guest)) {
      if (meetOn) await keepMeet(w, e)
      continue
    }
    // The meeting's Meet: the one already made for it (in any team calendar), else this event's, else a new one.
    const conference = meetOn ? (w.meet ?? (meetLinkOf(e) ? e?.conferenceData : null) ?? newMeet(eventId)) : null
    const write = async (withMeet: boolean, withGuest: boolean) => {
      const guests = withGuest && guest ? { attendees: [{ email: guest }], guestsCanInviteOthers: false, guestsCanSeeOtherGuests: false } : { attendees: [] }
      const body = { ...bodyOf(w, withGuest ? guest : ''), id: eventId, ...guests, ...(withMeet && conference ? { conferenceData: conference } : {}) }
      // Google writes to the customer only while they are a guest of the meeting (set, moved). When the team turns the
      // invitations off, the guest is taken off quietly: the meeting itself still stands, so no "cancelled" email.
      const notify = withGuest && guest ? 'sendUpdates=all' : e && guestsOf(e) ? 'sendUpdates=none' : ''
      const params = [withMeet && conference ? 'conferenceDataVersion=1' : '', notify].filter(Boolean).join('&')
      const q = params ? `?${params}` : ''
      let call = e ? await gapi(token, 'PUT', `${path(eventId)}${q}`, body) : await gapi(token, 'POST', `${path()}${q}`, body)
      // An event with this id was there before (deleted in Google, or outside the list): bring it back.
      if (call.status === 409) call = await gapi(token, 'PUT', `${path(eventId)}${q}`, body)
      return call
    }
    let call = await write(meetOn, true)
    if (guest && call.status >= 400 && call.status < 500 && call.status !== 429) {
      // Google does not take guests in this calendar: the meeting goes in without the invitation, and the admin page says so.
      const alone = await write(meetOn, false)
      if (alone.status < 300) {
        guestsOn = false
        await GoogleCalendar.updateOne({ _id: row._id }, { $set: { inviteOff: true } })
        console.warn('Google Calendar: no invitations from this calendar', row.adminId, call.status)
        call = alone
      }
    }
    if (meetOn && call.status === 400) {
      // Google does not make Meet links in this calendar (an account without Meet): the meetings go in without one.
      const plain = await write(false, guestsOn)
      if (plain.status < 300) {
        meetOn = false
        await GoogleCalendar.updateOne({ _id: row._id }, { $set: { meetOff: true } })
        console.warn('Google Calendar: no Meet links in this calendar', row.adminId, call.status)
      }
      call = plain
    }
    if (call.status >= 300) throw failure(call, 'לא הצלחנו לכתוב פגישה ביומן')
    if (meetOn) await keepMeet(w, call.json as GEvent)
  }
  for (const e of have) {
    if (wantedIds.has(e.id) || kept.has(e.id) || e.status === 'cancelled') continue
    // Only meetings that have not started: the past stays as it was.
    if (new Date(e.start?.dateTime ?? 0).getTime() <= now) continue
    // A guest of a cancelled meeting is told by Google (the meeting leaves their calendar).
    const call = await gapi(token, 'DELETE', `${path(e.id)}${guestsOf(e) ? '?sendUpdates=all' : ''}`)
    if (call.status >= 300 && call.status !== 404 && call.status !== 410) throw failure(call, 'לא הצלחנו למחוק פגישה שבוטלה')
  }
  return want.length
}

/** Syncs one link and keeps the result on it. Never throws. */
export async function syncOne(row: GoogleCalendarDoc, site: string): Promise<void> {
  try {
    const events = await syncCalendar(row, site)
    await GoogleCalendar.updateOne({ _id: row._id }, { $set: { lastSyncAt: new Date(), lastError: '', events } })
  } catch (err) {
    const message = err instanceof GoogleError ? err.message : 'שגיאה זמנית בחיבור לגוגל. ננסה שוב בעוד כמה דקות.'
    if (!(err instanceof GoogleError)) console.error('Google Calendar sync failed', row.adminId, err)
    await GoogleCalendar.updateOne({ _id: row._id }, { $set: { lastError: message.slice(0, 300) } })
  }
}

export async function deleteCalendar(row: GoogleCalendarDoc, refreshToken: string): Promise<void> {
  if (!row.calendarId) return
  try {
    const token = await accessToken(refreshToken)
    await gapi(token, 'DELETE', `/calendars/${encodeURIComponent(row.calendarId)}`)
  } catch {
    // The admin may have removed the access already; the calendar then stays in Google.
  }
}

// ---------- When to sync ----------

const site = () => env.APP_URL?.replace(/\/+$/, '') ?? ''
let running: Promise<void> | null = null
let again = false
let soon: NodeJS.Timeout | null = null

async function syncAll(): Promise<void> {
  if (!googleConfigured) return
  if (running) {
    again = true
    return running
  }
  running = (async () => {
    do {
      again = false
      const rows = await GoogleCalendar.find({}).select('+refreshToken')
      for (const row of rows) await syncOne(row, site())
    } while (again)
  })().finally(() => {
    running = null
  })
  return running
}

/** A meeting was set, moved or cancelled: sync in a few seconds (several changes together make one sync). */
export function requestGoogleSync(): void {
  if (!googleConfigured) return
  if (soon) clearTimeout(soon)
  soon = setTimeout(() => {
    soon = null
    void syncAll().catch((err) => console.error('Google Calendar sync failed', err))
  }, 3_000)
  soon.unref()
}

/** Every 10 minutes as well, for changes that come another way (a customer who left, a meeting that passed). */
export function startGoogleSync(): void {
  if (!googleConfigured) return
  setTimeout(() => void syncAll().catch(() => undefined), 60_000).unref()
  setInterval(() => void syncAll().catch(() => undefined), 10 * 60_000).unref()
}
