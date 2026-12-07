import { Router } from 'express'
import { isValidObjectId } from 'mongoose'
import { z } from 'zod'
import { israelAt } from '../../adi/engine.ts'
import { adminOf } from '../../auth/admin.ts'
import { feedTokenHash, feedUrl, newFeedToken, siteOf, teamCalendar } from '../../calendar.ts'
import { parseBody } from '../../http.ts'
import { logAction } from '../../models/ActionLog.ts'
import { CalendarFeed, FEED_WHO, toFeedView } from '../../models/CalendarFeed.ts'
import { israelTime } from '../../whatsapp/notify.ts'

// The team calendar (PDF task 49): the meetings, the open team tasks with a due date, the meetings without a summary,
// and the calendar links for Google, Apple and Outlook.
export const calendarRouter = Router()

const DAY = 86_400_000
const WHO_HE = { all: 'כל הפגישות', yarin: 'הפגישות של ירין', oren: 'הפגישות של אורן' } as const

const rangeQuery = z.object({
  from: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  days: z.coerce.number().int().min(1).max(120).default(42),
})

calendarRouter.get('/calendar', async (req, res) => {
  const parsed = rangeQuery.safeParse(req.query)
  if (!parsed.success) {
    res.status(400).json({ error: 'טווח תאריכים לא תקין' })
    return
  }
  const from = parsed.data.from ?? israelTime(new Date()).date
  const fromMs = israelAt(from, 0).getTime()
  const { meetings, due, missing } = await teamCalendar(fromMs, fromMs + parsed.data.days * DAY)
  res.json({ from, days: parsed.data.days, meetings, due, missing })
})

calendarRouter.get('/calendar/feeds', async (_req, res) => {
  const feeds = await CalendarFeed.find({ kind: 'team' }).sort({ createdAt: -1 }).limit(50)
  res.json({ feeds: feeds.map(toFeedView) })
})

const feedBody = z.object({
  who: z.enum(FEED_WHO),
  label: z.string().trim().max(80).default(''),
})

/** A new team link. The address is in the answer only this once. */
calendarRouter.post('/calendar/feeds', async (req, res) => {
  const body = parseBody(feedBody, req, res)
  if (!body) return
  if ((await CalendarFeed.countDocuments({ kind: 'team' })) >= 20) {
    res.status(409).json({ error: 'יש כבר 20 קישורים. בטלו קישור ישן לפני שיוצרים חדש.' })
    return
  }
  const admin = adminOf(res)
  const token = newFeedToken()
  const feed = await CalendarFeed.create({ tokenHash: feedTokenHash(token), kind: 'team', who: body.who, label: body.label || `${WHO_HE[body.who]} (${admin.name})`, createdBy: admin.name })
  await logAction({ kind: 'calendarFeed', actor: admin.name, actorId: admin.id, to: 'הצוות', text: `נוצר קישור ליומן: ${feed.label}`, result: 'done' })
  res.status(201).json({ feed: toFeedView(feed), url: feedUrl(siteOf(req), token) })
})

calendarRouter.delete('/calendar/feeds/:id', async (req, res) => {
  const feed = isValidObjectId(req.params.id) ? await CalendarFeed.findOneAndDelete({ _id: req.params.id, kind: 'team' }) : null
  if (!feed) {
    res.status(404).json({ error: 'הקישור לא נמצא' })
    return
  }
  const admin = adminOf(res)
  await logAction({ kind: 'calendarFeed', actor: admin.name, actorId: admin.id, to: 'הצוות', text: `בוטל קישור ליומן: ${feed.label}`, result: 'done' })
  res.json({ ok: true })
})
