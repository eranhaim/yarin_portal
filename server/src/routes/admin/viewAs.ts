import { Router } from 'express'
import { isValidObjectId } from 'mongoose'
import { adminOf } from '../../auth/admin.ts'
import { readSessionToken, startViewSession } from '../../auth/session.ts'
import { ActionLog, logAction } from '../../models/ActionLog.ts'
import { Customer } from '../../models/Customer.ts'

// "Enter as the customer" (PDF task 31, merged with edit mode on 16 Dec): from the customer card, an admin opens the
// customer's own portal screens and may fill in fields for the customer. Each changed field gets a badge with the
// admin's name (auth/teamEdit.ts). The session ends with the admin's own session, and every use is kept in the
// action log: who entered, as whom and when.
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
  const until = await startViewSession(res, { customerId: customer.id as string, adminId: admin.id, adminName: admin.name, adminFingerprint: session.fingerprint ?? '', edit: true })
  const text = 'כניסה לפורטל כלקוח (כל שינוי מסומן)'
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
