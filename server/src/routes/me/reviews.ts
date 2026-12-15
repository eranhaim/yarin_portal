import { Router } from 'express'
import { isValidObjectId } from 'mongoose'
import type { Worksheet } from '../../game/content.ts'
import { Plan } from '../../models/Plan.ts'
import { customerView } from '../../review/center.ts'
import { CoachReview } from '../../review/models.ts'
import { customerOf } from './shared.ts'

// The coach's published review, the customer's side: what we worked on, what we decided, the tasks and the goal.
// Only the customer's own, only once published, and never the team's internal notes.
export const reviewsRouter = Router()

reviewsRouter.get('/reviews', async (_req, res) => {
  const customer = customerOf(res)
  const reviews = await CoachReview.find({ customerId: customer._id, status: 'published' }).select('planId taskId version published').sort({ 'published.at': -1 }).limit(20)
  const plans = await Plan.find({ _id: { $in: [...new Set(reviews.map((r) => r.planId?.toString()).filter(Boolean))] } })
  const titles = new Map(plans.flatMap((p) => p.chapters.flatMap((c) => c.tasks.map((t) => [t._id.toString(), t.title] as const))))
  res.json({ reviews: reviews.map((r) => ({ id: r.id as string, title: titles.get(r.taskId.toString()) ?? '', version: r.version, at: r.published?.at ?? null, decision: r.published?.decision ?? null })) })
})

reviewsRouter.get('/reviews/:id', async (req, res) => {
  const customer = customerOf(res)
  const review = isValidObjectId(req.params.id) ? await CoachReview.findOne({ _id: req.params.id, customerId: customer._id, status: 'published' }) : null
  const plan = review ? await Plan.findById(review.planId) : null
  const chapter = plan?.chapters.find((c) => c.tasks.some((t) => t._id.equals(review!.taskId)))
  const task = chapter?.tasks.find((t) => t._id.equals(review!.taskId))
  if (!review || !chapter || !task) {
    res.status(404).json({ error: 'הבדיקה לא נמצאה' })
    return
  }
  res.json({ review: customerView(review, { title: task.title, chapterId: chapter._id.toString(), taskId: task._id.toString() }, (task.worksheet as Worksheet | null | undefined) ?? null) })
})
