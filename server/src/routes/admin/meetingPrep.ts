import { Router } from 'express'
import { isValidObjectId } from 'mongoose'
import { aiEnabled, sendAiError } from '../../ai/claude.ts'
import { adminOf } from '../../auth/admin.ts'
import { prepFacts, prepView, writeMeetingPrep } from '../../meetingPrep.ts'
import { Customer } from '../../models/Customer.ts'
import { MeetingPrep } from '../../models/MeetingPrep.ts'

// The report before a cut meeting (PDF tasks 32 and 60): the facts are counted on each open; the AI's reading is
// kept (the caretaker writes it before each meeting, or an admin asks for it here).

export const meetingPrepRouter = Router()

async function findCustomer(id: string) {
  return isValidObjectId(id) ? Customer.findById(id) : null
}

meetingPrepRouter.get('/customers/:id/prep', async (req, res) => {
  const customer = await findCustomer(req.params.id)
  if (!customer) {
    res.status(404).json({ error: 'הלקוח לא נמצא' })
    return
  }
  const [facts, last] = await Promise.all([prepFacts(customer), MeetingPrep.findOne({ customerId: customer._id }).sort({ createdAt: -1 })])
  res.json({ facts, ai: prepView(last), aiEnabled })
})

meetingPrepRouter.post('/customers/:id/prep', async (req, res) => {
  const customer = await findCustomer(req.params.id)
  if (!customer) {
    res.status(404).json({ error: 'הלקוח לא נמצא' })
    return
  }
  if (!aiEnabled) {
    res.status(503).json({ error: 'ה-AI לא מחובר בשרת הזה.' })
    return
  }
  try {
    const { doc, facts } = await writeMeetingPrep(customer, adminOf(res).name)
    res.json({ facts, ai: prepView(doc), aiEnabled })
  } catch (err) {
    if (!sendAiError(err, res)) throw err
  }
})
