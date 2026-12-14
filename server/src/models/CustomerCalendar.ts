import { model, Schema, type HydratedDocument, type InferSchemaType } from 'mongoose'

// A customer's own link to Google Calendar (Yarin's 12/10 list, item 16). With the customer's consent the portal
// makes a calendar of its own in their Google account ("סקיל אורגני") and keeps it equal to what the portal knows:
// the meeting with Yarin and Oran, tasks with a due date, shooting and publishing days, and the content work windows.
// One way: the portal is the source. The portal cannot read or change the customer's other calendars.

/** What can go into the calendar. The customer chooses. */
export const CALENDAR_KINDS = ['meetings', 'tasks', 'shoot', 'publish', 'windows'] as const
export type CalendarKind = (typeof CALENDAR_KINDS)[number]

const customerCalendarSchema = new Schema(
  {
    customerId: { type: Schema.Types.ObjectId, ref: 'Customer', required: true, unique: true },
    /** The Google account (from the sign-in), to show the customer which account is linked. */
    email: { type: String, default: '', maxlength: 200 },
    /** AES-256-GCM (googleCalendar.ts). Never sent to a browser, never logged. */
    refreshToken: { type: String, required: true, select: false },
    /** The calendar the portal made in that account ('' until it is made). */
    calendarId: { type: String, default: '', maxlength: 300 },
    kinds: { type: [{ type: String, enum: CALENDAR_KINDS }], default: () => [...CALENDAR_KINDS] },
    lastSyncAt: { type: Date, default: null },
    /** The number of events in the calendar after the last sync. */
    events: { type: Number, default: 0 },
    /** Why the last sync failed: '' = it worked. `auth` stops the sync until the customer connects again. */
    errorKind: { type: String, enum: ['', 'auth', 'rate', 'other'], default: '' },
    /** The same, in Hebrew for the customer. */
    lastError: { type: String, default: '', maxlength: 300 },
    /** Failed syncs in a row: each one makes the wait before the next try longer. */
    fails: { type: Number, default: 0 },
    /** Not before this moment (after Google asked to slow down, or a failure). */
    nextTryAt: { type: Date, default: null },
  },
  { timestamps: true },
)

export type CustomerCalendarDoc = HydratedDocument<InferSchemaType<typeof customerCalendarSchema>>
export const CustomerCalendar = model('CustomerCalendar', customerCalendarSchema)
