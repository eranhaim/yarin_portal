import { Router } from 'express'
import { isValidObjectId } from 'mongoose'
import { adminOf } from '../../auth/admin.ts'
import { addDoc, addDocBody, completeDoc, findDoc, removeDoc } from '../../docs/added.ts'
import { docsCenter } from '../../docs/center.ts'
import { parseBody } from '../../http.ts'
import { Customer } from '../../models/Customer.ts'

// "מסמכי העסק" (PDF task 13), the team's side: the same page as the customer's, from the customer page.
export const adminDocsRouter = Router()

async function findCustomer(id: string) {
  return isValidObjectId(id) ? Customer.findById(id) : null
}

adminDocsRouter.get('/customers/:id/business-docs', async (req, res) => {
  const customer = await findCustomer(req.params.id)
  if (!customer) {
    res.status(404).json({ error: 'הלקוח לא נמצא' })
    return
  }
  res.json(await docsCenter(customer, 'team'))
})

adminDocsRouter.post('/customers/:id/business-docs', async (req, res) => {
  const body = parseBody(addDocBody, req, res)
  if (!body) return
  const customer = await findCustomer(req.params.id)
  if (!customer) {
    res.status(404).json({ error: 'הלקוח לא נמצא' })
    return
  }
  const admin = adminOf(res)
  await addDoc(customer._id, { addedBy: 'team', byName: admin.owner ? 'ירין ואורן' : admin.name }, body, res)
})

adminDocsRouter.post('/business-docs/:id/complete', async (req, res) => {
  const doc = await findDoc(req.params.id, null, res)
  if (doc) await completeDoc(doc, res)
})

adminDocsRouter.delete('/business-docs/:id', async (req, res) => {
  const doc = await findDoc(req.params.id, null, res)
  if (doc) await removeDoc(doc, res)
})
