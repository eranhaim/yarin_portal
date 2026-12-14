import { model, Schema, type HydratedDocument, type InferSchemaType } from 'mongoose'

// One admin's link to Google Calendar (Yarin, 7 Dec: "the portal meetings are not in my calendar"). The portal writes
// the customer meetings into a calendar of its own in the admin's Google account ("סקיל אורגני · פגישות"), one way:
// a change is made in the portal, and the next sync moves the event. The refresh token is kept encrypted.
export const GOOGLE_WHO = ['all', 'yarin', 'oren'] as const
export type GoogleWho = (typeof GOOGLE_WHO)[number]

const googleCalendarSchema = new Schema(
  {
    /** The admin account id, or "owner" for the main admin password. */
    adminId: { type: String, required: true, unique: true, maxlength: 60 },
    adminName: { type: String, default: '', maxlength: 120 },
    /** The Google account (from the sign-in), to show which account is linked. */
    email: { type: String, default: '', maxlength: 200 },
    /** AES-256-GCM, see googleCalendar.ts. Never sent to the browser. */
    refreshToken: { type: String, required: true, select: false },
    /** The calendar the portal made in that account ('' until it is made). */
    calendarId: { type: String, default: '', maxlength: 300 },
    /** Which meetings go in: all of them, or only Yarin's / only Oran's (a meeting with both goes to both). */
    who: { type: String, enum: GOOGLE_WHO, default: 'all' },
    lastSyncAt: { type: Date, default: null },
    /** The number of meetings in the calendar after the last sync. */
    events: { type: Number, default: 0 },
    /** Why the last sync failed, in Hebrew for the admin ('' = it worked). */
    lastError: { type: String, default: '', maxlength: 300 },
    /** Google refused to make Google Meet links in this calendar: meetings go in without one. */
    meetOff: { type: Boolean, default: false },
    /** Google refused guests in this calendar: meetings go in without an invitation to the customer (gcal/invites.ts). */
    inviteOff: { type: Boolean, default: false },
  },
  { timestamps: true },
)

export type GoogleCalendarDoc = HydratedDocument<InferSchemaType<typeof googleCalendarSchema>>
export const GoogleCalendar = model('GoogleCalendar', googleCalendarSchema)
