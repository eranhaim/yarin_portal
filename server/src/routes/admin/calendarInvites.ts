import type { Request, Response } from 'express'
import { Router } from 'express'
import { isValidObjectId } from 'mongoose'
import { z } from 'zod'
import { adminOf } from '../../auth/admin.ts'
import { customerCalendarOn } from '../../gcal/client.ts'
import { requestCustomerSync } from '../../gcal/customerSync.ts'
import { inviteSetting, saveInviteSetting } from '../../gcal/invites.ts'
import { googleConfigured, requestGoogleSync } from '../../googleCalendar.ts'
import { parseBody } from '../../http.ts'
import { logAction } from '../../models/ActionLog.ts'
import { AdiThread } from '../../models/Adi.ts'
import { CustomerCalendar } from '../../models/CustomerCalendar.ts'
import { FollowTask } from '../../models/FollowTask.ts'
import { GoogleCalendar } from '../../models/GoogleCalendar.ts'

// Calendar invitations to the customers, and the state of the customers' own Google calendars (Yarin's 12/10 list,
// item 16). The invitation is an email that Google sends to the customer for each meeting: a new automatic message,
// so it is OFF until an admin turns it on here.
export const calendarInvitesRouter = Router()

async function invitesView(adminId: string) {
  const [setting, mine, upcoming, linked, noAccess, waiting] = await Promise.all([
    inviteSetting(),
    GoogleCalendar.findOne({ adminId }, { email: 1 }),
    AdiThread.countDocuments({ nextMeetingAt: { $gt: new Date() } }),
    CustomerCalendar.countDocuments({}),
    CustomerCalendar.countDocuments({ errorKind: 'auth' }),
    CustomerCalendar.countDocuments({ errorKind: { $in: ['rate', 'other'] } }),
  ])
  const sender = setting.on ? await GoogleCalendar.findOne({ adminId: setting.adminId }, { adminName: 1, email: 1, inviteOff: 1 }) : null
  return {
    /** The Google app is set on this server. */
    available: googleConfigured,
    on: setting.on,
    /** Whose Google calendar sends the invitations (null: off, or that admin's link is gone). */
    sender: sender ? { name: sender.adminName ?? '', email: sender.email ?? '', mine: setting.adminId === adminId } : null,
    /** The invitations are on, and the calendar that sends them is not linked any more: nothing goes out. */
    senderGone: setting.on && !sender,
    /** Google refused guests in the sender's calendar: the meetings go in without an invitation. */
    refused: Boolean(sender?.inviteOff),
    /** This admin's own link: only an admin with a linked calendar can turn the invitations on. */
    mine: { connected: Boolean(mine), email: mine?.email ?? '' },
    /** Meetings that are set now: each of them sends one invitation when the invitations are turned on. */
    upcoming,
    changedBy: setting.by,
    changedAt: setting.at,
    /** The customers' own Google calendars: how many are linked, and how many need attention. Numbers only. */
    customers: { available: customerCalendarOn, linked, noAccess, waiting },
  }
}

calendarInvitesRouter.get('/calendar/invites', async (_req, res) => {
  res.json(await invitesView(adminOf(res).id))
})

const body = z.object({ on: z.boolean() })

calendarInvitesRouter.put('/calendar/invites', async (req, res) => {
  const input = parseBody(body, req, res)
  if (!input) return
  const admin = adminOf(res)
  if (input.on) {
    // The invitations go out from the calendar of the admin who turns them on.
    const mine = await GoogleCalendar.findOne({ adminId: admin.id })
    if (!googleConfigured || !mine) {
      res.status(409).json({ error: 'כדי לשלוח הזמנות, חברו קודם את יומן גוגל שלכם (למעלה בעמוד הזה).' })
      return
    }
    // A new try: Google may take guests now.
    await GoogleCalendar.updateOne({ _id: mine._id }, { $set: { inviteOff: false } })
  }
  await saveInviteSetting(input.on, admin.id, admin.name)
  await logAction({
    kind: 'googleCalendar',
    actor: admin.name,
    actorId: admin.id,
    result: 'done',
    detail: input.on ? 'הזמנות יומן ללקוחות הופעלו: גוגל שולחת ללקוח הזמנה לכל פגישה' : 'הזמנות יומן ללקוחות כובו',
  })
  // The meetings that are already set get (or lose) their guest in the next sync.
  requestGoogleSync()
  res.json(await invitesView(admin.id))
})

// ---------- A change that the team made for a customer: that customer's own calendar follows ----------

const READS = new Set(['GET', 'HEAD', 'OPTIONS'])
const CUSTOMER_PATH = /^\/(?:adi\/)?customers\/([0-9a-f]{24})(?:\/|$)/
const TASK_PATH = /^\/follow-tasks\/([0-9a-f]{24})(?:\/|$)/

/**
 * Mounted before the admin routes. A meeting that was set, moved or cancelled, and a follow-up task that the team
 * gave, changed or took away, reach the customer's Google calendar in a few seconds (the timed round would bring
 * them in 15 minutes anyway).
 */
export function customerCalendarFollows(req: Request, res: Response, next: (err?: unknown) => void): void {
  if (!customerCalendarOn || READS.has(req.method)) {
    next()
    return
  }
  const customerId = CUSTOMER_PATH.exec(req.path)?.[1]
  const taskId = TASK_PATH.exec(req.path)?.[1]
  if (customerId) {
    res.on('finish', () => {
      if (res.statusCode < 400) requestCustomerSync(customerId)
    })
    next()
    return
  }
  if (!taskId || !isValidObjectId(taskId)) {
    next()
    return
  }
  // The task may be deleted by this request: its customer is read first.
  FollowTask.findById(taskId, { customerId: 1 })
    .then((task) => {
      if (task) {
        res.on('finish', () => {
          if (res.statusCode < 400) requestCustomerSync(task.customerId)
        })
      }
      next()
    })
    .catch(() => next())
}
