import { Router } from 'express'
import { buildIcs, customerEvents, feedTokenHash, feedUrl, newFeedToken, siteOf } from '../../calendar.ts'
import { CalendarFeed } from '../../models/CalendarFeed.ts'
import { customerOf } from './shared.ts'

// The customer's calendar (PDF task 49): a file with the next meeting ("add to my calendar"), and a personal link
// that keeps the meetings and the due dates of the follow-up tasks in sync with their own calendar.
export const calendarRouter = Router()

calendarRouter.get('/calendar/next.ics', async (req, res) => {
  const customer = customerOf(res)
  const events = await customerEvents(customer._id, siteOf(req), false)
  if (events.length === 0) {
    res.status(404).json({ error: 'עוד לא נקבעה פגישה' })
    return
  }
  res.set({ 'Content-Type': 'text/calendar; charset=utf-8', 'Content-Disposition': 'attachment; filename="skillogani-meeting.ics"', 'Cache-Control': 'no-store' })
  res.send(buildIcs('סקיל אורגני', events))
})

calendarRouter.get('/calendar/feed', async (_req, res) => {
  const feed = await CalendarFeed.findOne({ kind: 'customer', customerId: customerOf(res)._id }).sort({ createdAt: -1 })
  res.json({ feed: feed ? { createdAt: feed.createdAt, lastUsedAt: feed.lastUsedAt ?? null } : null })
})

/** A new personal link; the old one stops. The address is in the answer only this once. */
calendarRouter.post('/calendar/feed', async (req, res) => {
  const customer = customerOf(res)
  await CalendarFeed.deleteMany({ kind: 'customer', customerId: customer._id })
  const token = newFeedToken()
  const feed = await CalendarFeed.create({ tokenHash: feedTokenHash(token), kind: 'customer', customerId: customer._id, label: customer.name, createdBy: customer.name })
  res.status(201).json({ feed: { createdAt: feed.createdAt, lastUsedAt: null }, url: feedUrl(siteOf(req), token) })
})

calendarRouter.delete('/calendar/feed', async (_req, res) => {
  await CalendarFeed.deleteMany({ kind: 'customer', customerId: customerOf(res)._id })
  res.json({ ok: true })
})
