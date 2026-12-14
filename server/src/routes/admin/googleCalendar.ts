import { Router } from 'express'
import { isValidObjectId } from 'mongoose'
import { z } from 'zod'
import { adminOf } from '../../auth/admin.ts'
import { siteOf } from '../../calendar.ts'
import { consentUrl, deleteCalendar, exchangeCode, googleConfigured, openToken, readState, revoke, sealToken, syncOne } from '../../googleCalendar.ts'
import { parseBody } from '../../http.ts'
import { logAction } from '../../models/ActionLog.ts'
import { Admin } from '../../models/Admin.ts'
import { GOOGLE_WHO, GoogleCalendar, type GoogleCalendarDoc } from '../../models/GoogleCalendar.ts'
import { customerGoogleCallback } from '../me/googleCalendar.ts'

// The link of each admin to Google Calendar (Yarin, 7 Dec). Each admin links their own Google account; the portal
// writes the customer meetings into a calendar of its own there ("סקיל אורגני · פגישות").
export const googleCalendarRouter = Router()

function statusOf(row: GoogleCalendarDoc | null) {
  return {
    available: googleConfigured,
    connected: Boolean(row),
    email: row?.email ?? '',
    who: row?.who ?? null,
    events: row?.events ?? 0,
    lastSyncAt: row?.lastSyncAt ?? null,
    lastError: row?.lastError ?? '',
  }
}

googleCalendarRouter.get('/google-calendar', async (_req, res) => {
  res.json(statusOf(await GoogleCalendar.findOne({ adminId: adminOf(res).id })))
})

googleCalendarRouter.post('/google-calendar/connect', (req, res) => {
  if (!googleConfigured) {
    res.status(503).json({ error: 'החיבור לגוגל לא מוגדר בשרת הזה (GOOGLE_CLIENT_ID).' })
    return
  }
  res.json({ url: consentUrl(adminOf(res).id, siteOf(req)) })
})

const whoBody = z.object({ who: z.enum(GOOGLE_WHO) })

googleCalendarRouter.put('/google-calendar', async (req, res) => {
  const body = parseBody(whoBody, req, res)
  if (!body) return
  const row = await GoogleCalendar.findOneAndUpdate({ adminId: adminOf(res).id }, { $set: { who: body.who } }, { returnDocument: 'after' })
  if (!row) {
    res.status(404).json({ error: 'היומן של גוגל לא מחובר' })
    return
  }
  await syncOne(row, siteOf(req))
  res.json(statusOf(await GoogleCalendar.findById(row._id)))
})

googleCalendarRouter.post('/google-calendar/sync', async (req, res) => {
  const row = await GoogleCalendar.findOne({ adminId: adminOf(res).id })
  if (!row) {
    res.status(404).json({ error: 'היומן של גוגל לא מחובר' })
    return
  }
  await syncOne(row, siteOf(req))
  res.json(statusOf(await GoogleCalendar.findById(row._id)))
})

googleCalendarRouter.delete('/google-calendar', async (_req, res) => {
  const admin = adminOf(res)
  const row = await GoogleCalendar.findOne({ adminId: admin.id }).select('+refreshToken')
  if (row) {
    let token = ''
    try {
      token = openToken(row.refreshToken)
    } catch {
      token = ''
    }
    // The portal's calendar goes too: it holds only the portal's meetings, and without the link it would go stale.
    if (token) {
      await deleteCalendar(row, token)
      await revoke(token)
    }
    await row.deleteOne()
    await logAction({ kind: 'googleCalendar', actor: admin.name, actorId: admin.id, to: row.email, result: 'done', detail: 'החיבור ליומן גוגל נותק' })
  }
  res.json(statusOf(null))
})

// ---------- The answer from Google (no admin cookie: the state says who asked) ----------

export const googleCallbackRouter = Router()

googleCallbackRouter.get('/callback', async (req, res) => {
  // A customer's own calendar comes back to the same address (routes/me/googleCalendar.ts).
  if (await customerGoogleCallback(req, res)) return
  const site = siteOf(req)
  const back = (result: 'connected' | 'failed' | 'cancelled') => res.redirect(303, `${site}/admin/calendar?google=${result}`)
  const q = req.query as Record<string, unknown>
  const adminId = typeof q.state === 'string' ? readState(q.state) : null
  if (!googleConfigured || !adminId) return back('failed')
  if (typeof q.error === 'string') return back(q.error === 'access_denied' ? 'cancelled' : 'failed')
  if (typeof q.code !== 'string' || q.code.length > 2000) return back('failed')
  // The admin may have been deleted in the 15 minutes of the sign-in.
  const admin = adminId === 'owner' ? { name: 'מנהל ראשי', team: '' } : isValidObjectId(adminId) ? await Admin.findById(adminId) : null
  if (!admin) return back('failed')
  try {
    const { refreshToken, email } = await exchangeCode(q.code, site)
    const before = await GoogleCalendar.findOne({ adminId })
    const who = before?.who ?? (admin.team === 'yarin' || admin.team === 'oren' ? admin.team : 'all')
    const row = await GoogleCalendar.findOneAndUpdate(
      { adminId },
      {
        $set: {
          adminName: admin.name,
          email,
          refreshToken: sealToken(refreshToken),
          // The same Google account keeps its calendar; another account gets a new one.
          calendarId: before && before.email === email ? before.calendarId : '',
          who,
          lastError: '',
        },
      },
      { upsert: true, returnDocument: 'after' },
    )
    await logAction({ kind: 'googleCalendar', actor: admin.name, actorId: adminId, to: email, result: 'done', detail: 'יומן גוגל חובר' })
    // The first sync makes the calendar and puts the meetings in. A slow one goes on after the page opens.
    await Promise.race([syncOne(row, site), new Promise((resolve) => setTimeout(resolve, 8_000))])
    back('connected')
  } catch (err) {
    console.error('Google Calendar sign-in failed', err instanceof Error ? err.message : err)
    back('failed')
  }
})
