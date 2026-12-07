import { model, Schema, type HydratedDocument, type InferSchemaType } from 'mongoose'

// A calendar subscription link (PDF task 49): Google, Apple or Outlook calendars read the meetings from
// /api/calendar/<token>.ics and keep them in sync. A team link shows all the meetings (or only Yarin's or only
// Oran's) and the team tasks; a customer link shows that customer's meetings and the due dates of their follow-up
// tasks. Only the SHA-256 of the token is kept, so the link is shown once, when it is made.

export const FEED_WHO = ['all', 'yarin', 'oren'] as const
export type FeedWho = (typeof FEED_WHO)[number]

const calendarFeedSchema = new Schema(
  {
    tokenHash: { type: String, required: true, unique: true },
    kind: { type: String, enum: ['team', 'customer'], required: true },
    /** A team link: whose meetings it shows. */
    who: { type: String, enum: FEED_WHO, default: 'all' },
    /** A customer link: whose meetings it shows. */
    customerId: { type: Schema.Types.ObjectId, ref: 'Customer', default: null },
    label: { type: String, default: '', trim: true, maxlength: 80 },
    createdBy: { type: String, default: '', maxlength: 120 },
    /** The last time a calendar read the link, and how often (calendars read it every few hours). */
    lastUsedAt: { type: Date, default: null },
    uses: { type: Number, default: 0 },
  },
  { timestamps: true },
)
calendarFeedSchema.index({ kind: 1, customerId: 1 })

export type CalendarFeedDoc = HydratedDocument<InferSchemaType<typeof calendarFeedSchema>>
export const CalendarFeed = model('CalendarFeed', calendarFeedSchema)

export const toFeedView = (f: CalendarFeedDoc) => ({
  id: f.id as string,
  who: f.who as FeedWho,
  label: f.label ?? '',
  createdBy: f.createdBy ?? '',
  createdAt: f.createdAt,
  lastUsedAt: f.lastUsedAt ?? null,
  uses: f.uses ?? 0,
})
