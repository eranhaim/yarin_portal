import { Router, type Response } from 'express'
import { isValidObjectId, type Types } from 'mongoose'
import { z } from 'zod'
import { israelAt } from '../../adi/engine.ts'
import { adminOf } from '../../auth/admin.ts'
import { completeUpload, removeFile, sendTask, startUpload, uploadBody } from '../../follow.ts'
import { parseBody } from '../../http.ts'
import { forgetMeetingTask, mirrorToMeeting } from '../../meetingTasks.ts'
import { Customer, toCustomerView, type CustomerDoc } from '../../models/Customer.ts'
import {
  deleteFollowTasks,
  FollowTask,
  MAX_FOLLOW_TASKS,
  sortFollowTasks,
  toFollowTaskView,
  type FollowTaskDoc,
} from '../../models/FollowTask.ts'
import { WorksheetResponse } from '../../models/Game.ts'
import { levelState, Plan } from '../../models/Plan.ts'

// Follow-up tasks, the admin side: Yarin and Oren give a customer personal next steps (often right after they
// check a work), add files, and approve or return what the customer hands in.
export const followRouter = Router()

const localDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'תאריך')

const taskBody = z.object({
  title: z.string().trim().min(1, 'כתבו כותרת למשימה').max(200, 'הכותרת ארוכה מדי'),
  description: z.string().trim().max(4000, 'התיאור ארוך מדי').default(''),
  priority: z.enum(['high', 'normal']).default('normal'),
  dueAt: localDay.nullable().default(null),
  // A required task holds the customer's current level until it is approved (PDF task 46).
  required: z.boolean().default(false),
})

const createBody = taskBody.extend({ workId: z.string().nullable().default(null) })

/** The level that a required task holds: where the customer is now (the last level when the plan is done). */
async function holdChapterOf(customer: CustomerDoc): Promise<Types.ObjectId | null> {
  const plan = customer.planId ? await Plan.findById(customer.planId) : null
  if (!plan || plan.chapters.length === 0) return null
  const level = levelState(plan, customer)
  return plan.chapters[Math.min(level.index, plan.chapters.length - 1)]!._id
}

/** The task is due at the end of that day (Israel time). */
const dueOf = (day: string | null) => (day ? israelAt(day, 20 * 60) : null)

async function findTask(id: string, res: Response): Promise<FollowTaskDoc | null> {
  const task = isValidObjectId(id) ? await FollowTask.findById(id) : null
  if (!task) res.status(404).json({ error: 'המשימה לא נמצאה' })
  return task
}

/** The tasks with the customer's name and picture, for the queue. */
async function withCustomers(tasks: FollowTaskDoc[]) {
  const customers = await Customer.find({ _id: { $in: tasks.map((t) => t.customerId) } })
  const views = new Map(await Promise.all(customers.map(async (c) => [c.id as string, await toCustomerView(c)] as const)))
  const items = await Promise.all(
    tasks.map(async (t) => {
      const c = views.get(t.customerId.toString())
      return c ? { ...(await toFollowTaskView(t)), customer: { id: c.id, name: c.name, company: c.company, avatarUrl: c.avatarUrl } } : null
    }),
  )
  return items.filter((x) => x !== null)
}

/** The queue: hand-ins that wait for Yarin and Oren (or all the tasks, newest first). */
followRouter.get('/follow-tasks', async (req, res) => {
  const all = req.query.filter === 'all'
  const tasks = await FollowTask.find(all ? {} : { status: 'submitted' })
    .sort(all ? { updatedAt: -1 } : { submittedAt: 1 })
    .limit(200)
  res.json({ tasks: await withCustomers(tasks) })
})

followRouter.get('/customers/:id/follow-tasks', async (req, res) => {
  if (!isValidObjectId(req.params.id)) {
    res.status(404).json({ error: 'הלקוח לא נמצא' })
    return
  }
  const filter: Record<string, unknown> = { customerId: req.params.id }
  if (typeof req.query.workId === 'string' && isValidObjectId(req.query.workId)) filter.workId = req.query.workId
  const tasks = await FollowTask.find(filter)
  res.json({ tasks: await Promise.all(sortFollowTasks(tasks).map(toFollowTaskView)) })
})

followRouter.post('/customers/:id/follow-tasks', async (req, res) => {
  const body = parseBody(createBody, req, res)
  if (!body) return
  const customer = isValidObjectId(req.params.id) ? await Customer.findById(req.params.id) : null
  if (!customer) {
    res.status(404).json({ error: 'הלקוח לא נמצא' })
    return
  }
  if ((await FollowTask.countDocuments({ customerId: customer._id })) >= MAX_FOLLOW_TASKS) {
    res.status(409).json({ error: 'ללקוח יש יותר מדי משימות המשך. מחקו משימות ישנות ונסו שוב.' })
    return
  }
  // From the check of a work: remember the lesson, so the customer sees where the task came from.
  let source: { source: 'review' | 'manual'; workId: Types.ObjectId | null; planTaskId: Types.ObjectId | null; sourceTitle: string } = { source: 'manual', workId: null, planTaskId: null, sourceTitle: '' }
  if (body.workId) {
    const work = isValidObjectId(body.workId) ? await WorksheetResponse.findOne({ _id: body.workId, customerId: customer._id }) : null
    if (!work) {
      res.status(404).json({ error: 'העבודה לא נמצאה' })
      return
    }
    const plan = await Plan.findById(work.planId)
    const lesson = plan?.chapters.flatMap((c) => c.tasks).find((t) => t._id.equals(work.taskId))
    source = { source: 'review', workId: work._id, planTaskId: work.taskId, sourceTitle: lesson?.title ?? '' }
  }
  const admin = adminOf(res)
  const task = await FollowTask.create({
    customerId: customer._id,
    title: body.title,
    description: body.description,
    priority: body.priority,
    dueAt: dueOf(body.dueAt),
    ...source,
    required: body.required,
    holdChapterId: body.required ? await holdChapterOf(customer) : null,
    by: admin.owner ? 'ירין ואורן' : admin.name,
    byId: admin.id,
  })
  await sendTask(res, task, 201)
})

followRouter.get('/follow-tasks/:id', async (req, res) => {
  const task = await findTask(req.params.id, res)
  if (!task) return
  const [item] = await withCustomers([task])
  if (!item) {
    res.status(404).json({ error: 'הלקוח לא נמצא' })
    return
  }
  res.json({ task: item })
})

followRouter.put('/follow-tasks/:id', async (req, res) => {
  const body = parseBody(taskBody, req, res)
  if (!body) return
  const task = await findTask(req.params.id, res)
  if (!task) return
  task.title = body.title
  task.description = body.description
  task.priority = body.priority
  task.dueAt = dueOf(body.dueAt)
  if (body.required !== task.required) {
    const customer = body.required ? await Customer.findById(task.customerId) : null
    task.required = body.required
    task.holdChapterId = customer ? await holdChapterOf(customer) : null
  }
  await task.save()
  await mirrorToMeeting(task)
  await sendTask(res, task)
})

followRouter.delete('/follow-tasks/:id', async (req, res) => {
  const task = await findTask(req.params.id, res)
  if (!task) return
  await forgetMeetingTask(task)
  await deleteFollowTasks([task])
  res.json({ ok: true })
})

// ---------- Yarin's files ----------

followRouter.post('/follow-tasks/:id/files', async (req, res) => {
  const body = parseBody(uploadBody, req, res)
  if (!body) return
  const task = await findTask(req.params.id, res)
  if (task) await startUpload(task, 'files', body, res)
})

followRouter.post('/follow-tasks/:id/files/:fileId/complete', async (req, res) => {
  const task = await findTask(req.params.id, res)
  if (task && (await completeUpload(task, 'files', req.params.fileId, res))) await sendTask(res, task)
})

followRouter.delete('/follow-tasks/:id/files/:fileId', async (req, res) => {
  const task = await findTask(req.params.id, res)
  if (task && (await removeFile(task, 'files', req.params.fileId, res))) await sendTask(res, task)
})

// ---------- The answer to a hand-in ----------

const reviewBody = z
  .object({ action: z.enum(['approve', 'return', 'reopen']), note: z.string().trim().max(4000, 'ההערה ארוכה מדי').default('') })
  .refine((b) => b.action !== 'return' || b.note.length > 0, { message: 'כתבו ללקוח מה לתקן', path: ['note'] })

followRouter.post('/follow-tasks/:id/review', async (req, res) => {
  const body = parseBody(reviewBody, req, res)
  if (!body) return
  const task = await findTask(req.params.id, res)
  if (!task) return
  const admin = adminOf(res)
  const latest = task.handIns[task.handIns.length - 1]
  const waiting = latest && !latest.verdict ? latest : null

  if (body.action === 'reopen') {
    task.status = task.handIns.length ? 'returned' : 'open'
    task.doneAt = null
  } else if (body.action === 'return') {
    if (!waiting) {
      res.status(409).json({ error: 'אין הגשה שמחכה לתשובה' })
      return
    }
    task.status = 'returned'
    task.customerSeenAt = null
  } else {
    // An approval closes the task, with or without a hand-in.
    task.status = 'done'
    task.doneAt = new Date()
  }
  if (waiting && body.action !== 'reopen') {
    waiting.verdict = body.action === 'approve' ? 'approved' : 'returned'
    waiting.feedback = body.note
    waiting.feedbackBy = admin.owner ? 'ירין ואורן' : admin.name
    waiting.feedbackAt = new Date()
  }
  await task.save()
  await mirrorToMeeting(task)
  await sendTask(res, task)
})
