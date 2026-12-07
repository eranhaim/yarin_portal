import { Router } from 'express'
import { isValidObjectId } from 'mongoose'
import { Customer } from '../../models/Customer.ts'
import { notebookOf } from '../../notebook/notebook.ts'

// "מחברת למידה אישית" (PDF task 14), the team's side: the customer's notebook, to read (the customer writes in it).
export const adminNotebookRouter = Router()

adminNotebookRouter.get('/customers/:id/notebook', async (req, res) => {
  const customer = isValidObjectId(req.params.id) ? await Customer.findById(req.params.id) : null
  if (!customer) {
    res.status(404).json({ error: 'הלקוח לא נמצא' })
    return
  }
  res.json(await notebookOf(customer))
})
