// Calendar helpers (PDF task 49): Israel day keys, and the links that add a meeting or a calendar link to Google,
// Apple or Outlook. The links open only when the person clicks them.

export const ZONE = 'Asia/Jerusalem'
export const MEETING_MINUTES = 60

/** The Israel date of a moment, as YYYY-MM-DD. */
export const dayKey = (at: string | Date) => new Date(at).toLocaleDateString('en-CA', { timeZone: ZONE })

export function addDays(key: string, days: number): string {
  const [y = 2000, m = 1, d = 1] = key.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10)
}

/** 0 = Sunday. */
export const weekdayOf = (key: string) => new Date(`${key}T12:00:00Z`).getUTCDay()

/** The Sunday of the week of `key` (an Israeli week starts on Sunday). */
export const weekStart = (key: string) => addDays(key, -weekdayOf(key))

const utc = (d: Date) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')

/** Google Calendar's "add this event" page, filled in. */
export function googleEventLink(title: string, at: string, details: string): string {
  const start = new Date(at)
  const end = new Date(start.getTime() + MEETING_MINUTES * 60_000)
  const q = new URLSearchParams({ action: 'TEMPLATE', text: title, dates: `${utc(start)}/${utc(end)}`, details, ctz: ZONE })
  return `https://calendar.google.com/calendar/render?${q.toString()}`
}

/** The same .ics address with webcal:// (Apple and Outlook open it as a subscription). */
export const webcalOf = (url: string) => url.replace(/^https?:\/\//, 'webcal://')

/** Google Calendar's "add a calendar from a link" page (Google must reach the address, so not on localhost). */
export const googleSubscribeLink = (url: string) => `https://calendar.google.com/calendar/r?cid=${encodeURIComponent(webcalOf(url))}`
