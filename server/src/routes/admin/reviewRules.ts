import { Router, type Response } from 'express'
import { isValidObjectId } from 'mongoose'
import { z } from 'zod'
import { adminOf } from '../../auth/admin.ts'
import { parseBody } from '../../http.ts'
import { Plan } from '../../models/Plan.ts'
import { ApprovedExample, INSTRUCTION_KEYS, MAX_INSTRUCTION_FIELD, MAX_INSTRUCTION_HISTORY, ReviewInstruction } from '../../review/models.ts'
import { EXAMPLES_IN_PROMPT, fieldsOf, forgetReviewRules, hasText, INSTRUCTION_FIELDS, toInstructionView } from '../../review/rules.ts'

// The review instructions of one lesson (Yarin, 15 Dec: 8 fields), and its approved examples. A draft never reaches
// the examiner; an approval does, from the next check (review/rules.ts). Yarin's and Oran's lessons alike.
export const reviewRulesRouter = Router()

const byOf = (res: Response) => {
  const admin = adminOf(res)
  return admin.owner ? 'ירין ואורן' : admin.name
}

async function lessonOf(taskId: string, res: Response) {
  const plan = isValidObjectId(taskId) ? await Plan.findOne({ 'chapters.tasks._id': taskId }) : null
  const task = plan?.chapters.flatMap((c) => c.tasks).find((t) => t._id.toString() === taskId)
  if (!plan || !task) {
    res.status(404).json({ error: 'השיעור לא נמצא' })
    return null
  }
  return { plan, task }
}

async function viewOf(taskId: string) {
  const [doc, examples] = await Promise.all([ReviewInstruction.findOne({ taskId }), ApprovedExample.find({ taskId }).sort({ createdAt: -1 }).limit(50)])
  return {
    instruction: toInstructionView(doc),
    fields: INSTRUCTION_KEYS.map((key) => ({ key, label: INSTRUCTION_FIELDS[key].he, hint: INSTRUCTION_FIELDS[key].hint })),
    examples: examples.map((e) => ({ id: e.id as string, fieldLabel: e.fieldLabel, answer: e.answer, examiner: e.examiner, corrected: e.corrected, by: e.by, at: e.createdAt, enabled: e.enabled })),
    examplesInPrompt: EXAMPLES_IN_PROMPT,
  }
}

reviewRulesRouter.get('/review-rules/:taskId', async (req, res) => {
  if (!(await lessonOf(req.params.taskId, res))) return
  res.json(await viewOf(req.params.taskId))
})

const fieldsBody = z.object(Object.fromEntries(INSTRUCTION_KEYS.map((k) => [k, z.string().trim().max(MAX_INSTRUCTION_FIELD, 'הטקסט ארוך מדי').default('')])) as Record<(typeof INSTRUCTION_KEYS)[number], z.ZodDefault<z.ZodString>>)
const saveBody = z.object({ fields: fieldsBody })

/** Saves the draft. The approved version stays as it is until the next approval. */
reviewRulesRouter.put('/review-rules/:taskId', async (req, res) => {
  const body = parseBody(saveBody, req, res)
  if (!body) return
  const lesson = await lessonOf(req.params.taskId, res)
  if (!lesson) return
  await ReviewInstruction.findOneAndUpdate(
    { taskId: lesson.task._id },
    { $set: { planId: lesson.plan._id, title: lesson.task.title.slice(0, 300), draft: body.fields, draftBy: byOf(res), draftSource: 'team', draftAt: new Date() } },
    { upsert: true },
  )
  res.json(await viewOf(req.params.taskId))
})

/** Approves the draft: from now on the examiner and the coach's draft read it. */
reviewRulesRouter.post('/review-rules/:taskId/approve', async (req, res) => {
  const lesson = await lessonOf(req.params.taskId, res)
  if (!lesson) return
  const doc = await ReviewInstruction.findOne({ taskId: lesson.task._id })
  const draft = fieldsOf(doc?.draft)
  if (!doc || !hasText(draft)) {
    res.status(400).json({ error: 'אין עדיין הוראות לאשר. כתבו לפחות שדה אחד ושמרו.' })
    return
  }
  const version = (doc.approved?.version ?? 0) + 1
  if (doc.approved) doc.history = [...doc.history, doc.approved].slice(-MAX_INSTRUCTION_HISTORY) as typeof doc.history
  doc.approved = { fields: draft, version, by: byOf(res), at: new Date() } as typeof doc.approved
  doc.title = lesson.task.title.slice(0, 300)
  await doc.save()
  forgetReviewRules()
  res.json(await viewOf(req.params.taskId))
})

const exampleBody = z.object({ enabled: z.boolean() })

/** An example can be switched off (it stops reaching the examiner) and on again. */
reviewRulesRouter.patch('/review-rules/:taskId/examples/:id', async (req, res) => {
  const body = parseBody(exampleBody, req, res)
  if (!body) return
  const example = isValidObjectId(req.params.id) ? await ApprovedExample.findOne({ _id: req.params.id, taskId: req.params.taskId }) : null
  if (!example) {
    res.status(404).json({ error: 'הדוגמה לא נמצאה' })
    return
  }
  example.enabled = body.enabled
  await example.save()
  forgetReviewRules()
  res.json(await viewOf(req.params.taskId))
})
