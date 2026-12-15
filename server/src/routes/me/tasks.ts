import { Router } from 'express'
import { isValidObjectId } from 'mongoose'
import { openMeetingTask } from '../../meetingTasks.ts'
import { AdiMeeting } from '../../models/Adi.ts'
import { todayPlan } from '../../tasks/daily.ts'
import { tasksOverview } from '../../tasks/overview.ts'
import { customerOf, planOf } from './shared.ts'

// "המשימות שלי" (Yarin, 10 Dec, item 17): the one list of what to do now. See tasks/overview.ts.
// The plan of the day and the weekly goal (Yarin, 15 Dec): see tasks/daily.ts and tasks/goal.ts.
export const tasksRouter = Router()

tasksRouter.get('/my-tasks', async (_req, res) => {
  const customer = customerOf(res)
  res.json(await tasksOverview(customer, await planOf(customer)))
})

/** The home screen: today's tasks (at most three), the weekly goal and its numbers, and the close of the last day. */
tasksRouter.get('/today', async (_req, res) => {
  const customer = customerOf(res)
  res.json(await todayPlan(customer, await planOf(customer)))
})

/** One more task for today, after the day's tasks are done. */
tasksRouter.post('/today/more', async (_req, res) => {
  const customer = customerOf(res)
  res.json(await todayPlan(customer, await planOf(customer), { addOne: true }))
})

/**
 * The customer opens a task of a meeting summary to do it and hand it in: it becomes a full task of theirs (once).
 * Only a summary that was shared with the customer.
 */
tasksRouter.post('/meetings/:id/tasks/:taskId/open', async (req, res) => {
  const customer = customerOf(res)
  const meeting = isValidObjectId(req.params.id) ? await AdiMeeting.findOne({ _id: req.params.id, customerId: customer._id, shared: { $ne: false } }) : null
  const task = meeting ? await openMeetingTask(meeting, req.params.taskId, { seen: true }) : null
  if (!task) {
    res.status(404).json({ error: 'המשימה לא נמצאה' })
    return
  }
  res.json({ followTaskId: task.id as string })
})
