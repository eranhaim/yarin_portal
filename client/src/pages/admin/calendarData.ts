import { ZONE } from '../../lib/calendar'
import { LOCALE } from '../../lib/format'

// The data of the team calendar page (PDF task 49, Yarin 7 Dec): the meetings, the team tasks, the meetings without a
// summary, and Adi's brief before a meeting.

export type With = 'yarin' | 'oren' | 'both'
export type Who = 'all' | 'yarin' | 'oren'
export type Meeting = { customerId: string; customerName: string; at: string; with: With; prepReady: boolean }
export type Due = { id: string; customerId: string; customerName: string; title: string; dueAt: string; owner: With; status: string }
export type Missing = { customerId: string; customerName: string; at: string; with: With }
export type CalendarData = { from: string; days: number; meetings: Meeting[]; due: Due[]; missing: Missing[] }
export type CustomerOption = { id: string; name: string; nextMeetingAt: string | null }
export type BriefView = {
  settings: { on: boolean; minutes: number }
  text: string
  at: string | null
  with: string
  prep: boolean
  sent: { at: string; result: string; to: string[]; detail: string; text: string } | null
}

/** A meeting fills one hour on the calendar (the portal keeps only its start). */
export const MEETING_MINUTES = 60
export const WITH_HE: Record<With, string> = { yarin: 'ירין', oren: 'אורן', both: 'ירין ואורן' }
export const WHO_LABEL: Record<Who, string> = { all: 'כל הפגישות', yarin: 'ירין', oren: 'אורן' }
export const shows = (who: Who, w: With) => who === 'all' || w === who || w === 'both'

/** The colour of each person on the calendar, with a text colour that keeps the contrast. */
export const COLORS: Record<With | 'task', { color: string; contrastColor: string }> = {
  yarin: { color: '#f0b84a', contrastColor: '#18202b' },
  oren: { color: '#2b5fa8', contrastColor: '#ffffff' },
  both: { color: '#257a41', contrastColor: '#ffffff' },
  task: { color: '#e3e9f0', contrastColor: '#2a3443' },
}

export const clock = new Intl.DateTimeFormat(LOCALE, { hour: '2-digit', minute: '2-digit', timeZone: ZONE })
export const dateTime = new Intl.DateTimeFormat(LOCALE, { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: ZONE })
export const shortDate = new Intl.DateTimeFormat(LOCALE, { day: 'numeric', month: 'numeric', timeZone: ZONE })
export const longDateTime = new Intl.DateTimeFormat(LOCALE, { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', timeZone: ZONE })
export const longDate = new Intl.DateTimeFormat(LOCALE, { weekday: 'long', day: 'numeric', month: 'long', timeZone: ZONE })
