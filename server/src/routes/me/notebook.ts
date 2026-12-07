import { Router } from 'express'
import { isValidObjectId, type Types } from 'mongoose'
import { z } from 'zod'
import { parseBody } from '../../http.ts'
import { MAX_COACH_NOTE_LENGTH, MAX_NOTE_LENGTH, MAX_NOTES, NotebookNote, WRITTEN_KINDS } from '../../models/NotebookNote.ts'
import { Plan } from '../../models/Plan.ts'
import { allLessons, notebookOf, noteView } from '../../notebook/notebook.ts'
import { customerOf } from './shared.ts'

// "מחברת למידה אישית" (PDF task 14), the customer's side: the notebook, and the notes they write in it.
export const notebookRouter = Router()

const text = z.string().trim().min(1, 'כתבו משהו לפני ששומרים').max(MAX_NOTE_LENGTH, 'הטקסט ארוך מדי')
const taskId = z
  .string()
  .refine((v) => isValidObjectId(v), 'השיעור לא נמצא')
  .nullable()
  .default(null)
const addBody = z.object({ kind: z.enum(WRITTEN_KINDS), text, taskId })
// A kept answer of a coach (PDF task 20) can be longer.
const editBody = z.object({ text: z.string().trim().min(1, 'כתבו משהו לפני ששומרים').max(MAX_COACH_NOTE_LENGTH, 'הטקסט ארוך מדי'), taskId: taskId.optional() })

async function lessonsOfCustomer(planId: Types.ObjectId | null | undefined) {
  return allLessons(planId ? await Plan.findById(planId) : null)
}

notebookRouter.get('/notebook', async (_req, res) => {
  res.json(await notebookOf(customerOf(res)))
})

// A summary is one per lesson: writing it again changes the one that is there.
notebookRouter.post('/notebook', async (req, res) => {
  const body = parseBody(addBody, req, res)
  if (!body) return
  const customer = customerOf(res)
  const lessons = await lessonsOfCustomer(customer.planId)
  if (body.kind === 'summary' && !body.taskId) {
    res.status(400).json({ error: 'בחרו את השיעור שאתם מסכמים' })
    return
  }
  if (body.taskId && !lessons.has(body.taskId)) {
    res.status(400).json({ error: 'השיעור לא נמצא בתוכנית שלכם' })
    return
  }
  if (body.kind === 'summary') {
    const existing = await NotebookNote.findOne({ customerId: customer._id, kind: 'summary', taskId: body.taskId })
    if (existing) {
      existing.text = body.text
      await existing.save()
      res.json({ note: noteView(existing, lessons) })
      return
    }
  }
  if ((await NotebookNote.countDocuments({ customerId: customer._id })) >= MAX_NOTES) {
    res.status(409).json({ error: `המחברת מלאה (${MAX_NOTES} רשומות). מחקו רשומות ישנות כדי להוסיף.` })
    return
  }
  const note = await NotebookNote.create({ customerId: customer._id, kind: body.kind, taskId: body.taskId, text: body.text })
  res.status(201).json({ note: noteView(note, lessons) })
})

async function findNote(id: string, customerId: Types.ObjectId) {
  return isValidObjectId(id) ? NotebookNote.findOne({ _id: id, customerId }) : null
}

notebookRouter.patch('/notebook/:id', async (req, res) => {
  const body = parseBody(editBody, req, res)
  if (!body) return
  const customer = customerOf(res)
  const note = await findNote(req.params.id, customer._id)
  if (!note) {
    res.status(404).json({ error: 'הרשומה לא נמצאה' })
    return
  }
  const lessons = await lessonsOfCustomer(customer.planId)
  // The lesson of an insight can change; a summary stays with its lesson.
  if (body.taskId !== undefined && note.kind === 'insight') {
    if (body.taskId && !lessons.has(body.taskId)) {
      res.status(400).json({ error: 'השיעור לא נמצא בתוכנית שלכם' })
      return
    }
    note.set('taskId', body.taskId)
  }
  if (note.kind !== 'coach' && body.text.length > MAX_NOTE_LENGTH) {
    res.status(400).json({ error: 'הטקסט ארוך מדי' })
    return
  }
  note.text = body.text
  await note.save()
  res.json({ note: noteView(note, lessons) })
})

notebookRouter.delete('/notebook/:id', async (req, res) => {
  const note = await findNote(req.params.id, customerOf(res)._id)
  if (!note) {
    res.status(404).json({ error: 'הרשומה לא נמצאה' })
    return
  }
  await note.deleteOne()
  res.status(204).end()
})
