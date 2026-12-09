import { Router, type Response } from 'express'
import { isValidObjectId } from 'mongoose'
import { z } from 'zod'
import { aiWorks, sendAiError } from '../../ai/claude.ts'
import { adminOf } from '../../auth/admin.ts'
import type { WorksheetField } from '../../game/content.ts'
import { parseBody } from '../../http.ts'
import { addGapToWorksheet, auditPlan, auditTaskOf, checkPlanSources, checkSource, compareSource, compareView, CompareError } from '../../knowledge/materials.ts'
import { Customer } from '../../models/Customer.ts'
import { LessonCard } from '../../models/LessonCard.ts'
import { Plan } from '../../models/Plan.ts'

// "חומרי השיעורים" (Yarin, Dec 2026, items 2 and 3): every lesson with what it has and what it misses, the check of
// its Google Docs source document, and the comparison of that document with the portal.
export const lessonCenterRouter = Router()

async function findLesson(planId: string, taskId: string, res: Response) {
  const plan = isValidObjectId(planId) ? await Plan.findById(planId) : null
  const task = plan?.chapters.flatMap((c) => c.tasks).find((t) => t._id.toString() === taskId)
  if (!plan || !task) {
    res.status(404).json({ error: 'השיעור לא נמצא' })
    return null
  }
  return { plan, task }
}

/** All the plans, and the lessons of one (the plan with the most customers when none is chosen). */
lessonCenterRouter.get('/lesson-center', async (req, res) => {
  const [plans, counts] = await Promise.all([
    Plan.find({}, { title: 1, chapters: 1 }).sort({ createdAt: 1 }),
    Customer.aggregate<{ _id: unknown; n: number }>([{ $match: { planId: { $ne: null } } }, { $group: { _id: '$planId', n: { $sum: 1 } } }]),
  ])
  const customersOf = new Map(counts.map((c) => [String(c._id), c.n]))
  const list = plans.map((p) => ({ id: p.id as string, title: p.title, lessons: p.chapters.reduce((n, c) => n + c.tasks.length, 0), customers: customersOf.get(p.id as string) ?? 0 }))
  const wanted = typeof req.query.planId === 'string' ? req.query.planId : ''
  const chosen = plans.find((p) => p.id === wanted) ?? [...plans].sort((a, b) => (customersOf.get(b.id as string) ?? 0) - (customersOf.get(a.id as string) ?? 0))[0]
  const plan = chosen ? await Plan.findById(chosen._id) : null
  res.json({ plans: list, planId: plan ? (plan.id as string) : null, lessons: plan ? await auditPlan(plan) : [], ai: aiWorks() })
})

/** One lesson: its audit, and the full comparison with its source document. */
lessonCenterRouter.get('/lesson-center/plans/:planId/tasks/:taskId', async (req, res) => {
  const found = await findLesson(req.params.planId, req.params.taskId, res)
  if (!found) return
  const [lesson, card] = await Promise.all([auditTaskOf(found.plan, req.params.taskId), LessonCard.findOne({ taskId: found.task._id }, { 'source.text': 0 })])
  res.json({ lesson, compare: compareView(card), ai: aiWorks() })
})

/** Opens every Google Docs link of the plan: is it open to view, and does its title fit the lesson. No AI. */
lessonCenterRouter.post('/lesson-center/plans/:planId/check-docs', async (req, res) => {
  const plan = isValidObjectId(req.params.planId) ? await Plan.findById(req.params.planId) : null
  if (!plan) {
    res.status(404).json({ error: 'התוכנית לא נמצאה' })
    return
  }
  const result = await checkPlanSources(plan)
  res.json({ ...result, lessons: await auditPlan(plan) })
})

lessonCenterRouter.post('/lesson-center/plans/:planId/tasks/:taskId/check-doc', async (req, res) => {
  const found = await findLesson(req.params.planId, req.params.taskId, res)
  if (!found) return
  await checkSource(found.plan, found.task)
  res.json({ lesson: await auditTaskOf(found.plan, req.params.taskId) })
})

/** Compares the source document with what the portal holds (one AI call). */
lessonCenterRouter.post('/lesson-center/plans/:planId/tasks/:taskId/compare', async (req, res) => {
  const found = await findLesson(req.params.planId, req.params.taskId, res)
  if (!found) return
  try {
    const card = await compareSource(found.plan, found.task, adminOf(res).name)
    res.json({ lesson: await auditTaskOf(found.plan, req.params.taskId), compare: compareView(card) })
  } catch (err) {
    if (err instanceof CompareError) {
      res.status(422).json({ error: err.message })
      return
    }
    if (!sendAiError(err, res)) throw err
  }
})

/** One gap of the comparison: add its field to the work screen, put it aside, or open it again. */
lessonCenterRouter.post('/lesson-center/plans/:planId/tasks/:taskId/gaps/:gapId', async (req, res) => {
  const body = parseBody(z.object({ action: z.enum(['worksheet', 'ignore', 'done', 'open']) }), req, res)
  if (!body) return
  const found = await findLesson(req.params.planId, req.params.taskId, res)
  if (!found) return
  const card = await LessonCard.findOne({ taskId: found.task._id })
  const gap = card?.compare?.gaps.find((g) => g.id === req.params.gapId)
  if (!card || !gap) {
    res.status(404).json({ error: 'הפריט לא נמצא. הריצו את ההשוואה שוב.' })
    return
  }
  if (body.action === 'worksheet') {
    if (!gap.field) {
      res.status(422).json({ error: 'לפריט הזה אין שדה מוכן למסך העבודה.' })
      return
    }
    await addGapToWorksheet(found.plan, found.task, gap.field as WorksheetField)
  }
  gap.status = body.action === 'open' ? 'open' : body.action === 'ignore' ? 'ignored' : 'added'
  await card.save()
  const plan = (await Plan.findById(found.plan._id))!
  res.json({ lesson: await auditTaskOf(plan, req.params.taskId), compare: compareView(card) })
})
