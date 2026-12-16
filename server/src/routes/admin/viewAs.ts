import { Router } from 'express'
import { isValidObjectId } from 'mongoose'
import { adminOf } from '../../auth/admin.ts'
import { readSessionToken, startViewSession } from '../../auth/session.ts'
import { ActionLog, logAction } from '../../models/ActionLog.ts'
import { Customer } from '../../models/Customer.ts'

// "View as the customer" (PDF task 31): from the customer card, an admin opens the customer's own portal screens,
// read-only. The session lasts 30 minutes, cannot change data or send anything (see auth/viewOnly.ts), and every
// use is kept in the action log: who looked, at whom and when.
export const viewAsRouter = Router()

viewAsRouter.post('/customers/:id/view-as', async (req, res) => {
  const customer = isValidObjectId(req.params.id) ? await Customer.findById(req.params.id) : null
  if (!customer) {
    res.status(404).json({ error: 'הלקוח לא נמצא' })
    return
  }
  const admin = adminOf(res)
  // The view keeps the admin's own session fingerprint: it ends when that session ends.
  const session = await readSessionToken(req, 'admin')
  if (!session) {
    res.status(401).json({ error: 'נדרשת התחברות מנהל' })
    return
  }
  // { edit: true }: "edit as the customer" (Yarin, 16 Dec). The admin may change the customer's fields; each changed
  // field gets a badge with the admin's name (auth/teamEdit.ts).
  const edit = (req.body as { edit?: unknown } | undefined)?.edit === true
  const until = await startViewSession(res, { customerId: customer.id as string, adminId: admin.id, adminName: admin.name, adminFingerprint: session.fingerprint ?? '', edit })
  const text = edit ? 'עריכה בפורטל כלקוח (כל שינוי מסומן, 90 דקות)' : 'צפייה בפורטל כלקוח (קריאה בלבד, 30 דקות)'
  await logAction({ kind: 'viewAsCustomer', actor: admin.name, actorId: admin.id, customerId: customer._id, to: customer.name, text, result: 'done' })
  res.json({ until: until.toISOString() })
})

/** Who looked at this customer's portal lately. */
viewAsRouter.get('/customers/:id/view-as', async (req, res) => {
  if (!isValidObjectId(req.params.id)) {
    res.status(404).json({ error: 'הלקוח לא נמצא' })
    return
  }
  const uses = await ActionLog.find({ kind: 'viewAsCustomer', customerId: req.params.id }).sort({ at: -1 }).limit(5)
  res.json({ uses: uses.map((u) => ({ at: u.at, by: u.actor })) })
})
