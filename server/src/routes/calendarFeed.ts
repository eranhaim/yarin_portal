import { Router } from 'express'
import { buildIcs, customerIcs, feedTokenHash, siteOf, teamIcs } from '../calendar.ts'
import { CalendarFeed, type FeedWho } from '../models/CalendarFeed.ts'
import { Customer } from '../models/Customer.ts'

// The calendar links (PDF task 49): GET /api/calendar/<token>.ics, without a login, because Google, Apple and
// Outlook calendars read it from their own servers. The token is 32 random characters; only its hash is kept.
export const calendarFeedRouter = Router()

calendarFeedRouter.get('/:file', async (req, res) => {
  const match = /^([A-Za-z0-9_-]{32})\.ics$/.exec(req.params.file)
  const feed = match ? await CalendarFeed.findOne({ tokenHash: feedTokenHash(match[1]!) }) : null
  if (!feed) {
    res.status(404).type('text/plain').send('Not found')
    return
  }
  const site = siteOf(req)
  let body: string
  if (feed.kind === 'team') body = await teamIcs(feed.who as FeedWho, site)
  else {
    // A customer who left the program gets an empty calendar (the old events go away).
    const customerId = feed.customerId
    const active = customerId ? await Customer.exists({ _id: customerId, active: true }) : null
    body = customerId && active ? await customerIcs(customerId, site) : buildIcs('סקיל אורגני', [])
  }
  await CalendarFeed.updateOne({ _id: feed._id }, { $set: { lastUsedAt: new Date() }, $inc: { uses: 1 } })
  res.set({
    'Content-Type': 'text/calendar; charset=utf-8',
    'Content-Disposition': 'inline; filename="skillogani.ics"',
    'Cache-Control': 'private, max-age=300',
    'X-Robots-Tag': 'noindex',
  })
  res.send(body)
})
