import { env, isProduction } from '../env.ts'
import { accessToken, exchangeCode, gapi, GoogleError, redirectUri, revoke } from '../googleCalendar.ts'
import { fakeClient } from './fakeClient.ts'
import { CalError, type CalendarClient, type CalEvent } from './types.ts'

// The few calls to Google Calendar that a customer's own calendar needs, behind one small interface. The sync
// (gcal/customerSync.ts) knows only this interface, so its rules are tested with a stand-in for Google
// (gcal/fakeClient.ts, server/scripts/gcal-sync-check.ts) and never against a real account.
//
// The permission is the smallest that works: "calendar.app.created" lets the portal make a calendar of its own in the
// customer's account and change only that calendar. It cannot read or change the customer's other calendars.

export { CalError, type CalendarClient, type CalErrorKind, type CalEvent } from './types.ts'

const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth'
export const CUSTOMER_SCOPE = 'https://www.googleapis.com/auth/calendar.app.created openid email'
const ZONE = 'Asia/Jerusalem'
const MARK = 'skillogani=1'

type Call = { status: number; json: Record<string, unknown> }

/** Google's answers that mean "slow down": 429, and 403 with one of the rate reasons. */
function isRate(call: Call): boolean {
  if (call.status === 429) return true
  if (call.status !== 403) return false
  const error = call.json.error as { errors?: { reason?: string }[]; status?: string } | undefined
  const reasons = (error?.errors ?? []).map((e) => e.reason ?? '')
  return reasons.some((r) => /rateLimitExceeded|userRateLimitExceeded|quotaExceeded/.test(r)) || error?.status === 'RESOURCE_EXHAUSTED'
}

function failure(call: Call, what: string): CalError {
  if (isRate(call)) return new CalError('rate', 'גוגל ביקשה לחכות קצת. הסנכרון ימשיך לבד בעוד כמה דקות.')
  if (call.status === 403) return new CalError('auth', 'אין לפורטל הרשאה ליומן הזה. חברו את היומן מחדש.')
  return new CalError('other', `${what} (${call.status}).`)
}

/** Runs one request. The errors of the shared Google code become `CalError`, so the sync sees one kind of error. */
async function call(refreshToken: string, method: string, path: string, body?: unknown): Promise<Call> {
  try {
    const token = await accessToken(refreshToken)
    return await gapi(token, method, path, body)
  } catch (err) {
    if (err instanceof GoogleError) throw new CalError(err.kind === 'auth' ? 'auth' : 'other', err.kind === 'auth' ? 'ההרשאה בגוגל בוטלה או פגה. חברו את היומן מחדש.' : 'גוגל לא ענתה. ננסה שוב בעוד כמה דקות.')
    throw new CalError('other', 'גוגל לא ענתה. ננסה שוב בעוד כמה דקות.')
  }
}

const eventsPath = (calendarId: string, id = '') => `/calendars/${encodeURIComponent(calendarId)}/events${id ? `/${id}` : ''}`

const realClient: CalendarClient = {
  consentUrl(state, site) {
    const q = new URLSearchParams({
      client_id: env.GOOGLE_CLIENT_ID ?? '',
      redirect_uri: redirectUri(site),
      response_type: 'code',
      scope: CUSTOMER_SCOPE,
      access_type: 'offline',
      // Consent every time: Google gives a permission that stays only then.
      prompt: 'consent',
      state,
    })
    return `${AUTH_URL}?${q}`
  },

  async exchange(code, site) {
    try {
      const out = await exchangeCode(code, site)
      return { refreshToken: out.refreshToken, email: out.email }
    } catch (err) {
      throw new CalError(err instanceof GoogleError && err.kind === 'auth' ? 'auth' : 'other', 'גוגל לא נתנה הרשאה. נסו שוב.')
    }
  },

  async createCalendar(refreshToken, name, description) {
    const made = await call(refreshToken, 'POST', '/calendars', { summary: name, timeZone: ZONE, description })
    if (made.status >= 300 || typeof made.json.id !== 'string') throw failure(made, 'לא הצלחנו ליצור יומן בגוגל')
    return made.json.id
  },

  async listEvents(refreshToken, calendarId) {
    const out: CalEvent[] = []
    let pageToken = ''
    for (let page = 0; page < 20; page++) {
      // Recurring events come as one line each (not one per week), and deleted ones are left out.
      const q = new URLSearchParams({ privateExtendedProperty: MARK, maxResults: '250', showDeleted: 'false' })
      if (pageToken) q.set('pageToken', pageToken)
      const got = await call(refreshToken, 'GET', `${eventsPath(calendarId)}?${q}`)
      if (got.status === 404 || got.status === 410) throw new CalError('gone', 'היומן נמחק בגוגל.')
      if (got.status >= 300) throw failure(got, 'לא הצלחנו לקרוא את היומן')
      out.push(...((got.json.items as CalEvent[] | undefined) ?? []))
      pageToken = typeof got.json.nextPageToken === 'string' ? got.json.nextPageToken : ''
      if (!pageToken) break
    }
    return out
  },

  async insertEvent(refreshToken, calendarId, body) {
    const made = await call(refreshToken, 'POST', eventsPath(calendarId), body)
    if (made.status === 409) return 'exists'
    if (made.status === 404) throw new CalError('gone', 'היומן נמחק בגוגל.')
    if (made.status >= 300) throw failure(made, 'לא הצלחנו לכתוב ביומן')
    return 'made'
  },

  async updateEvent(refreshToken, calendarId, id, body) {
    const put = await call(refreshToken, 'PUT', eventsPath(calendarId, id), body)
    if (put.status >= 300) throw failure(put, 'לא הצלחנו לעדכן ביומן')
  },

  async deleteEvent(refreshToken, calendarId, id) {
    const gone = await call(refreshToken, 'DELETE', eventsPath(calendarId, id))
    if (gone.status >= 300 && gone.status !== 404 && gone.status !== 410) throw failure(gone, 'לא הצלחנו למחוק מהיומן')
  },

  async deleteCalendar(refreshToken, calendarId) {
    try {
      await call(refreshToken, 'DELETE', `/calendars/${encodeURIComponent(calendarId)}`)
    } catch {
      // The calendar then stays in the customer's Google account; they can delete it there.
    }
  },

  async revoke(refreshToken) {
    await revoke(refreshToken)
  },
}

/**
 * On a developer's computer, GCAL_FAKE=1 puts a stand-in in place of Google (it keeps the calendars in memory), so the
 * whole flow can be tried in the browser without a Google account. It never runs in production.
 */
export const fakeGoogle = !isProduction && process.env.GCAL_FAKE === '1'

/** The customers' calendar link is on: the Google app is set on this server (or the stand-in runs). */
export const customerCalendarOn = fakeGoogle || Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET)

let client: CalendarClient = fakeGoogle ? fakeClient() : realClient

export const calendarClient = (): CalendarClient => client

/** For the checks only (server/scripts/gcal-sync-check.ts). */
export function useCalendarClient(next: CalendarClient): void {
  client = next
}
