// What the sync knows about Google Calendar: a few calls, one kind of error. The real calls are in client.ts, and the
// stand-in for the checks is in fakeClient.ts.

export type CalErrorKind = 'auth' | 'gone' | 'rate' | 'other'

export class CalError extends Error {
  /** auth = the customer took the permission back (or it ran out): connect again. gone = the calendar was deleted in
   * Google. rate = Google asks to slow down: try later. other = a passing failure. */
  readonly kind: CalErrorKind
  constructor(kind: CalErrorKind, message: string) {
    super(message)
    this.kind = kind
  }
}

export type CalEvent = {
  id: string
  status?: string
  summary?: string
  start?: { date?: string; dateTime?: string }
  recurrence?: string[]
  extendedProperties?: { private?: Record<string, string> }
}

export interface CalendarClient {
  /** The address of Google's page where the customer agrees. */
  consentUrl(state: string, site: string): string
  /** The answer of that page: the permission that stays, and the account's email. */
  exchange(code: string, site: string): Promise<{ refreshToken: string; email: string }>
  createCalendar(refreshToken: string, name: string, description: string): Promise<string>
  /** Every event that the portal wrote into the calendar. Throws `gone` when the calendar is not there. */
  listEvents(refreshToken: string, calendarId: string): Promise<CalEvent[]>
  /** `exists`: Google remembers an event with this id (it was deleted there): write it with `updateEvent`. */
  insertEvent(refreshToken: string, calendarId: string, body: Record<string, unknown>): Promise<'made' | 'exists'>
  updateEvent(refreshToken: string, calendarId: string, id: string, body: Record<string, unknown>): Promise<void>
  /** An event that is already gone is not an error. */
  deleteEvent(refreshToken: string, calendarId: string, id: string): Promise<void>
  /** Never throws: the customer may have removed the access already. */
  deleteCalendar(refreshToken: string, calendarId: string): Promise<void>
  /** Never throws. */
  revoke(refreshToken: string): Promise<void>
}
