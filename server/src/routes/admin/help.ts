import { Router } from 'express'
import { isValidObjectId } from 'mongoose'
import { z } from 'zod'
import { adminOf } from '../../auth/admin.ts'
import { forgetHelpNotes } from '../../help/manual.ts'
import { helpRoutes } from '../../help/routes.ts'
import { parseBody } from '../../http.ts'
import { HELP_SIDES, HelpNote, HelpQuestion, publicHelpQuestion, type HelpNoteDoc } from '../../models/Help.ts'

// The help assistant for the team ("/api/admin/help/..."): both parts of the manual, and the loop that improves it.
// Questions the manual did not answer, and answers marked 👎, show as "שאלות בלי תשובה". The team answers such a
// question in its own words ("תשובה למדריך"), and the answer joins the manual's index at once.

export const adminHelpRouter = Router()

adminHelpRouter.use(helpRoutes('admin', { asker: (res) => ({ customerId: null, adminName: adminOf(res).name }) }))

const noteView = (n: HelpNoteDoc) => ({
  id: n.id as string,
  side: n.side,
  title: n.title,
  body: n.body,
  route: n.route ?? '',
  keywords: n.keywords ?? '',
  createdBy: n.createdBy ?? '',
  updatedAt: n.updatedAt,
})

adminHelpRouter.get('/help/questions', async (req, res) => {
  const show = req.query.show === 'all' ? 'all' : 'gaps'
  const gaps = { handled: { $ne: true }, $or: [{ found: false }, { helpful: false }] }
  const since = new Date(Date.now() - 30 * 24 * 3600 * 1000)
  const [questions, total, open, helpful, notHelpful] = await Promise.all([
    HelpQuestion.find(show === 'all' ? {} : gaps)
      .sort({ createdAt: -1 })
      .limit(150),
    HelpQuestion.countDocuments({ createdAt: { $gte: since } }),
    HelpQuestion.countDocuments(gaps),
    HelpQuestion.countDocuments({ createdAt: { $gte: since }, helpful: true }),
    HelpQuestion.countDocuments({ createdAt: { $gte: since }, helpful: false }),
  ])
  res.json({ questions: questions.map(publicHelpQuestion), counts: { total, open, helpful, notHelpful } })
})

adminHelpRouter.post('/help/questions/:id/handled', async (req, res) => {
  const id = String(req.params.id)
  const question = isValidObjectId(id) ? await HelpQuestion.findById(id) : null
  if (!question) {
    res.status(404).json({ error: 'השאלה לא נמצאה' })
    return
  }
  question.handled = true
  await question.save()
  res.json({ question: publicHelpQuestion(question) })
})

const noteBody = z.object({
  side: z.enum(HELP_SIDES),
  title: z.string().trim().min(3, 'כתבו כותרת').max(160),
  body: z.string().trim().min(10, 'כתבו את התשובה').max(6000),
  route: z
    .string()
    .trim()
    .max(200)
    .regex(/^(\/[\w\-/]*)?$/, 'נתיב מתחיל ב-/')
    .default(''),
  keywords: z.string().trim().max(500).default(''),
  questionId: z.string().optional(),
})

adminHelpRouter.get('/help/notes', async (_req, res) => {
  const notes = await HelpNote.find().sort({ updatedAt: -1 }).limit(300)
  res.json({ notes: notes.map(noteView) })
})

adminHelpRouter.post('/help/notes', async (req, res) => {
  const body = parseBody(noteBody, req, res)
  if (!body) return
  const { questionId, ...fields } = body
  const note = await HelpNote.create({ ...fields, createdBy: adminOf(res).name })
  if (questionId && isValidObjectId(questionId)) await HelpQuestion.updateOne({ _id: questionId }, { handled: true })
  forgetHelpNotes()
  res.status(201).json({ note: noteView(note) })
})

adminHelpRouter.patch('/help/notes/:id', async (req, res) => {
  const body = parseBody(noteBody.omit({ questionId: true }), req, res)
  if (!body) return
  const id = String(req.params.id)
  const note = isValidObjectId(id) ? await HelpNote.findByIdAndUpdate(id, body, { returnDocument: 'after' }) : null
  if (!note) {
    res.status(404).json({ error: 'התשובה לא נמצאה' })
    return
  }
  forgetHelpNotes()
  res.json({ note: noteView(note) })
})

adminHelpRouter.delete('/help/notes/:id', async (req, res) => {
  const id = String(req.params.id)
  if (isValidObjectId(id)) await HelpNote.deleteOne({ _id: id })
  forgetHelpNotes()
  res.json({ ok: true })
})
