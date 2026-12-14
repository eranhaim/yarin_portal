import { randomBytes } from 'node:crypto'
import { CalError, type CalendarClient, type CalErrorKind, type CalEvent } from './types.ts'

// A stand-in for Google Calendar that keeps everything in memory. It behaves like Google in the ways the sync depends
// on: an id that was used stays taken after its event is deleted (insert answers "exists"), a calendar can be deleted
// behind the portal's back, the short-lived access token runs out and is renewed, the customer can take the
// permission back, and Google can ask to slow down.
//
// Used by the checks (server/scripts/gcal-sync-check.ts) and, on a developer's computer only, by GCAL_FAKE=1.

type Stored = CalEvent & Record<string, unknown>
type FakeCalendar = { name: string; description: string; events: Map<string, Stored>; taken: Set<string> }
type Account = { email: string; revoked: boolean; calendars: Map<string, FakeCalendar>; accessUntil: number; refreshes: number }

export type FakeGoogle = CalendarClient & {
  /** Every call that reached "Google", in order: `insert`, `update`, `delete`, `list`, `createCalendar`, ... */
  calls: { op: string; id?: string }[]
  accounts: Map<string, Account>
  /** The events of the account's only calendar (the checks use one calendar per account). */
  eventsOf(refreshToken: string): Stored[]
  /** The customer removed the portal's access in their Google account. */
  revokeAccess(refreshToken: string): void
  /** The short-lived access token ran out: the next call renews it. */
  expireAccess(refreshToken: string): void
  /** The customer deleted the portal's calendar in Google. */
  dropCalendar(refreshToken: string): void
  /** The next `count` write calls fail with this kind of error. */
  failWrites(kind: CalErrorKind, count: number): void
  /** A new account, as after a consent: returns its refresh token. */
  newAccount(email: string): string
  clock: { now: number }
}

const HOUR = 3_600_000

export function fakeClient(): FakeGoogle {
  const accounts = new Map<string, Account>()
  const codes = new Map<string, string>()
  const calls: FakeGoogle['calls'] = []
  const clock = { now: 0 }
  let failing: { kind: CalErrorKind; left: number } | null = null
  const time = () => clock.now || Date.now()

  const accountOf = (refreshToken: string): Account => {
    const account = accounts.get(refreshToken)
    if (!account || account.revoked) throw new CalError('auth', 'ההרשאה בגוגל בוטלה או פגה. חברו את היומן מחדש.')
    // The access token lives an hour; the refresh token makes a new one.
    if (account.accessUntil <= time()) {
      account.accessUntil = time() + HOUR
      account.refreshes += 1
    }
    return account
  }

  const calendarOf = (refreshToken: string, calendarId: string): FakeCalendar => {
    const calendar = accountOf(refreshToken).calendars.get(calendarId)
    if (!calendar) throw new CalError('gone', 'היומן נמחק בגוגל.')
    return calendar
  }

  const write = (op: string, id?: string) => {
    if (failing && failing.left > 0) {
      failing.left -= 1
      const kind = failing.kind
      throw new CalError(kind, kind === 'rate' ? 'גוגל ביקשה לחכות קצת. הסנכרון ימשיך לבד בעוד כמה דקות.' : 'גוגל לא ענתה. ננסה שוב בעוד כמה דקות.')
    }
    calls.push({ op, id })
  }

  const newAccount = (email: string) => {
    const refreshToken = `fake-refresh-${randomBytes(9).toString('hex')}`
    accounts.set(refreshToken, { email, revoked: false, calendars: new Map(), accessUntil: 0, refreshes: 0 })
    return refreshToken
  }

  return {
    calls,
    accounts,
    clock,
    newAccount,

    eventsOf(refreshToken) {
      const account = accounts.get(refreshToken)
      return account ? [...account.calendars.values()].flatMap((c) => [...c.events.values()]) : []
    },
    revokeAccess(refreshToken) {
      const account = accounts.get(refreshToken)
      if (account) account.revoked = true
    },
    expireAccess(refreshToken) {
      const account = accounts.get(refreshToken)
      if (account) account.accessUntil = 0
    },
    dropCalendar(refreshToken) {
      accounts.get(refreshToken)?.calendars.clear()
    },
    failWrites(kind, count) {
      failing = { kind, left: count }
    },

    // The stand-in has no consent page: the "page" sends the customer straight back with a code.
    consentUrl(state, site) {
      const code = `fake-code-${randomBytes(9).toString('hex')}`
      codes.set(code, 'fake-user@example.com')
      return `${site}/api/google-calendar/callback?${new URLSearchParams({ state, code })}`
    },

    async exchange(code) {
      const email = codes.get(code)
      if (!email) throw new CalError('other', 'גוגל לא נתנה הרשאה. נסו שוב.')
      codes.delete(code)
      return { refreshToken: newAccount(email), email }
    },

    async createCalendar(refreshToken, name, description) {
      const account = accountOf(refreshToken)
      write('createCalendar')
      const id = `fake-cal-${randomBytes(6).toString('hex')}@group.calendar.google.com`
      account.calendars.set(id, { name, description, events: new Map(), taken: new Set() })
      return id
    },

    async listEvents(refreshToken, calendarId) {
      const calendar = calendarOf(refreshToken, calendarId)
      calls.push({ op: 'list' })
      return [...calendar.events.values()].map((e) => structuredClone(e))
    },

    async insertEvent(refreshToken, calendarId, body) {
      const calendar = calendarOf(refreshToken, calendarId)
      const id = String(body.id ?? '')
      if (!/^[a-v0-9]{5,1024}$/.test(id)) throw new CalError('other', `לא הצלחנו לכתוב ביומן (400).`)
      if (calendar.taken.has(id)) return 'exists'
      write('insert', id)
      calendar.taken.add(id)
      calendar.events.set(id, { ...structuredClone(body), id, status: 'confirmed' } as Stored)
      return 'made'
    },

    async updateEvent(refreshToken, calendarId, id, body) {
      const calendar = calendarOf(refreshToken, calendarId)
      if (!calendar.taken.has(id)) throw new CalError('other', 'לא הצלחנו לעדכן ביומן (404).')
      write('update', id)
      calendar.events.set(id, { ...structuredClone(body), id, status: 'confirmed' } as Stored)
    },

    async deleteEvent(refreshToken, calendarId, id) {
      const calendar = calendarOf(refreshToken, calendarId)
      if (!calendar.events.has(id)) return
      write('delete', id)
      calendar.events.delete(id)
    },

    async deleteCalendar(refreshToken, calendarId) {
      const account = accounts.get(refreshToken)
      if (!account || account.revoked) return
      calls.push({ op: 'deleteCalendar' })
      account.calendars.delete(calendarId)
    },

    async revoke(refreshToken) {
      const account = accounts.get(refreshToken)
      if (!account) return
      calls.push({ op: 'revoke' })
      account.revoked = true
    },
  }
}
