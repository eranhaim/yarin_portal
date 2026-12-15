import { Router } from 'express'
import { isValidObjectId } from 'mongoose'
import { z } from 'zod'
import { adminOf } from '../../auth/admin.ts'
import { parseBody } from '../../http.ts'
import { Customer } from '../../models/Customer.ts'
import { putSetting } from '../../models/Game.ts'
import { ServiceState } from '../../models/Service.ts'
import { invalidateService, serviceSnapshot } from '../../service/facts.ts'
import { serviceTick } from '../../service/tick.ts'
import { invalidateControl } from './control.ts'

// The service centre ("ניהול שירות וביצועים", Yarin's mock-up of 15 Dec): who needs the team, what Adi handles, and
// what the system and Adi solved alone.

export const serviceRouter = Router()

serviceRouter.get('/service', async (req, res) => {
  res.json(await serviceSnapshot(req.query.fresh === '1'))
})

/** A run now (the same run as every 15 minutes), for a check after a change. */
serviceRouter.post('/service/run', async (_req, res) => {
  const result = await serviceTick()
  invalidateControl()
  res.json({ result, snapshot: await serviceSnapshot(true) })
})

const DAY = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'תאריך לא תקין')

/** A vacation or rest days of one customer: these days do not count as days with no execution. */
serviceRouter.post('/service/customers/:id/away', async (req, res) => {
  const body = parseBody(z.object({ from: DAY, to: DAY, note: z.string().trim().max(120).default('') }).refine((b) => b.from <= b.to, 'תאריך הסיום לפני תאריך ההתחלה'), req, res)
  if (!body) return
  if (!isValidObjectId(req.params.id) || !(await Customer.exists({ _id: req.params.id }))) {
    res.status(404).json({ error: 'הלקוח לא נמצא' })
    return
  }
  const state = (await ServiceState.findOne({ customerId: req.params.id })) ?? new ServiceState({ customerId: req.params.id })
  state.away.push({ ...body, by: adminOf(res).name })
  if (state.away.length > 20) state.away.splice(0, state.away.length - 20)
  await state.save()
  invalidateService()
  invalidateControl()
  res.json({ ok: true })
})

serviceRouter.delete('/service/customers/:id/away/:from', async (req, res) => {
  if (!isValidObjectId(req.params.id)) {
    res.status(404).json({ error: 'הלקוח לא נמצא' })
    return
  }
  await ServiceState.updateOne({ customerId: req.params.id }, { $pull: { away: { from: req.params.from } } })
  invalidateService()
  invalidateControl()
  res.json({ ok: true })
})

/** The WhatsApp side of the service alerts to the team: rehearsal (the bell and the log only) or live. */
serviceRouter.put('/service/alerts', async (req, res) => {
  const body = parseBody(z.object({ mode: z.enum(['rehearsal', 'live']) }), req, res)
  if (!body) return
  await putSetting('service', { alerts: body.mode })
  invalidateService()
  res.json({ ok: true })
})
