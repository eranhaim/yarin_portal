import { Router } from 'express'
import { addDoc, addDocBody, completeDoc, findDoc, removeDoc } from '../../docs/added.ts'
import { docsCenter } from '../../docs/center.ts'
import { parseBody } from '../../http.ts'
import { customerOf } from './shared.ts'

// "מסמכי העסק" (PDF task 13), the customer's side: the slots with their documents, and documents they add.
export const docsRouter = Router()

docsRouter.get('/business-docs', async (_req, res) => {
  res.json(await docsCenter(customerOf(res), 'customer'))
})

docsRouter.post('/business-docs', async (req, res) => {
  const body = parseBody(addDocBody, req, res)
  if (!body) return
  const customer = customerOf(res)
  await addDoc(customer._id, { addedBy: 'customer', byName: customer.name }, body, res)
})

docsRouter.post('/business-docs/:id/complete', async (req, res) => {
  const doc = await findDoc(req.params.id, customerOf(res)._id, res)
  if (doc) await completeDoc(doc, res)
})

// The customer deletes what they added. What the team added stays (the team deletes it).
docsRouter.delete('/business-docs/:id', async (req, res) => {
  const doc = await findDoc(req.params.id, customerOf(res)._id, res)
  if (!doc) return
  if (doc.addedBy !== 'customer') {
    res.status(403).json({ error: 'את המסמך הזה הוסיף הצוות, ורק הצוות יכול למחוק אותו' })
    return
  }
  await removeDoc(doc, res)
})
