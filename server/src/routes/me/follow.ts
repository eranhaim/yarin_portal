import { Router, type Response } from 'express'
import { isValidObjectId } from 'mongoose'
import { z } from 'zod'
import { teamEditor } from '../../auth/teamEdit.ts'
import { completeUpload, removeFile, sendTask, startUpload, uploadBody } from '../../follow.ts'
import { parseBody } from '../../http.ts'
import { meetingGiver, mirrorToMeeting } from '../../meetingTasks.ts'
import { AdiMeeting, AdiThread } from '../../models/Adi.ts'
import type { CustomerDoc } from '../../models/Customer.ts'
import { deleteFollowTasks, FollowTask, MAX_HAND_INS, needsApprovalOf, sortFollowTasks, toFollowTaskView, type FollowTaskDoc } from '../../models/FollowTask.ts'
import { CoachSession } from '../../models/Game.ts'
import { autoCloseActions } from '../../tasks/autoClose.ts'
import { customerOf } from './shared.ts'

// Follow-up tasks, the customer's side: the personal next steps from Yarin and Oren. The customer uploads the
// finished files (a draft first), then hands them in together; Yarin approves or returns them.
export const followRouter = Router()

async function findOwnTask(customer: CustomerDoc, id: string, res: Response): Promise<FollowTaskDoc | null> {
  const task = isValidObjectId(id) ? await FollowTask.findOne({ _id: id, customerId: customer._id }) : null
  if (!task) res.status(404).json({ error: 'המשימה לא נמצאה' })
  return task
}

/** A task that Yarin approved is closed: nothing more to hand in. */
function isOpen(task: FollowTaskDoc, res: Response): boolean {
  if (task.status !== 'done') return true
  res.status(409).json({ error: 'המשימה כבר אושרה וסגורה' })
  return false
}

/** A practice task from an AI coach (PDF task 20) is the customer's own: nothing to hand in to Yarin. */
function notPractice(task: FollowTaskDoc, res: Response): boolean {
  if (task.source !== 'coach') return true
  res.status(409).json({ error: 'זו משימת תרגול מהמאמן: אין מה להגיש. כשסיימתם, סמנו אותה כבוצעה.' })
  return false
}

/** The next meeting with Yarin and Oren (until two hours after it starts), or null. */
async function nextMeetingOf(customer: CustomerDoc) {
  const thread = await AdiThread.findOne({ customerId: customer._id }).select('nextMeetingAt nextMeetingWith meetUrl meetFor')
  const at = thread?.nextMeetingAt
  if (!at || at.getTime() < Date.now() - 2 * 3_600_000) return null
  // The meeting's Google Meet link, made by the team's Google Calendar sync ('' until a calendar is linked).
  const url = thread.meetUrl && thread.meetFor?.getTime() === at.getTime() ? thread.meetUrl : ''
  return { at, with: meetingGiver({ with: thread.nextMeetingWith || 'both' }), url }
}

followRouter.get('/follow-tasks', async (_req, res) => {
  const customer = customerOf(res)
  // Action tasks whose work is already recorded close first (tasks/autoClose.ts).
  await autoCloseActions(customer._id).catch(() => [])
  const [tasks, nextMeeting] = await Promise.all([FollowTask.find({ customerId: customer._id }), nextMeetingOf(customer)])
  res.json({ tasks: await Promise.all(sortFollowTasks(tasks).map(toFollowTaskView)), nextMeeting })
})

/**
 * "הליווי האישי שלי" (PDF task 09): the next meeting and the summaries of the past meetings, with the decisions,
 * the recording and the tasks. The main problem and the personal points stay with Yarin, Oren and Adi.
 */
followRouter.get('/meetings', async (_req, res) => {
  const customer = customerOf(res)
  const [meetings, nextMeeting] = await Promise.all([
    AdiMeeting.find({ customerId: customer._id, shared: { $ne: false } }).sort({ at: -1 }).limit(40),
    nextMeetingOf(customer),
  ])
  const linked = await FollowTask.find({ _id: { $in: meetings.flatMap((m) => m.tasks.map((t) => t.followTaskId).filter((id) => id !== null && id !== undefined)) } }).select('status')
  const statusOf = new Map(linked.map((t) => [t.id as string, t.status]))
  res.json({
    nextMeeting,
    meetings: meetings.map((m) => ({
      id: m.id as string,
      at: m.at,
      with: meetingGiver(m),
      workedOn: m.workedOn,
      decisions: m.decisions,
      goal: m.goal,
      recordingUrl: m.recordingUrl,
      due: m.due,
      tasks: m.tasks.map((t) => {
        const followTaskId = t.followTaskId?.toString() ?? null
        const status = followTaskId ? statusOf.get(followTaskId) : undefined
        return { id: t._id.toString(), text: t.text ?? '', details: t.details ?? '', followTaskId: status ? followTaskId : null, status: status ?? (t.doneAt ? 'done' : 'open') }
      }),
    })),
  })
})

/** The customer opened the task: it is no longer "new". */
followRouter.post('/follow-tasks/:id/seen', async (req, res) => {
  const task = await findOwnTask(customerOf(res), req.params.id, res)
  if (!task) return
  if (!task.customerSeenAt && !teamEditor()) {
    task.customerSeenAt = new Date()
    await task.save()
  }
  await sendTask(res, task)
})

followRouter.post('/follow-tasks/:id/files', async (req, res) => {
  const body = parseBody(uploadBody, req, res)
  if (!body) return
  const task = await findOwnTask(customerOf(res), req.params.id, res)
  if (task && isOpen(task, res) && notPractice(task, res)) await startUpload(task, 'draft', body, res)
})

followRouter.post('/follow-tasks/:id/files/:fileId/complete', async (req, res) => {
  const task = await findOwnTask(customerOf(res), req.params.id, res)
  if (task && (await completeUpload(task, 'draft', req.params.fileId, res))) await sendTask(res, task)
})

followRouter.delete('/follow-tasks/:id/files/:fileId', async (req, res) => {
  const task = await findOwnTask(customerOf(res), req.params.id, res)
  if (task && (await removeFile(task, 'draft', req.params.fileId, res))) await sendTask(res, task)
})

const handInBody = z.object({ note: z.string().trim().max(20_000, 'ההערה ארוכה מדי').default('') })

/** Hands in the uploaded files (and a note) as a new version. Yarin sees it in his queue. */
followRouter.post('/follow-tasks/:id/hand-in', async (req, res) => {
  const body = parseBody(handInBody, req, res)
  if (!body) return
  const task = await findOwnTask(customerOf(res), req.params.id, res)
  if (!task || !isOpen(task, res) || !notPractice(task, res)) return
  // A hand-in can be only "I did it" (Yarin, 15 Dec: the customer marks the task done and hands it in for the check).
  const ready = task.draft.filter((f) => f.status === 'ready')
  if (task.handIns.length >= MAX_HAND_INS) {
    res.status(409).json({ error: 'הגעתם למספר ההגשות המרבי במשימה הזאת. כתבו לירין.' })
    return
  }
  const latest = task.handIns[task.handIns.length - 1]
  // A new version while the previous one still waits: Yarin answers the newest one.
  if (latest && !latest.verdict) latest.verdict = 'replaced'
  // Yarin, 15 Dec: a task that does not need our approval closes when the customer marks it done.
  const approval = needsApprovalOf(task)
  const now = new Date()
  task.handIns.push({
    number: task.handIns.length + 1,
    note: body.note || (ready.length === 0 ? 'סימנתי שביצעתי את המשימה.' : ''),
    files: ready.map((f) => ({ key: f.key, fileName: f.fileName, contentType: f.contentType, size: f.size, status: 'ready', at: f.at })),
    at: now,
    ...(approval ? {} : { verdict: 'approved' as const, feedback: '', feedbackBy: 'המערכת', feedbackAt: now }),
  })
  task.set(
    'draft',
    task.draft.filter((f) => f.status !== 'ready'),
  )
  task.status = approval ? 'submitted' : 'done'
  task.submittedAt = now
  if (!approval) {
    task.doneAt = now
    task.closedBy = 'customer'
  }
  task.customerSeenAt = now
  await task.save()
  await mirrorToMeeting(task)
  await sendTask(res, task)
})

// ---------- PDF task 20: the practice tasks of the AI coaches ----------

/** Only a practice task from a coach: the tasks from Yarin and Oran close when they approve them. */
async function findPractice(customer: CustomerDoc, id: string, res: Response): Promise<FollowTaskDoc | null> {
  const task = await findOwnTask(customer, id, res)
  if (task && task.source !== 'coach') {
    res.status(409).json({ error: 'את המשימה הזו ירין ואורן סוגרים כשהם מאשרים את ההגשה.' })
    return null
  }
  return task
}

/** The customer marks a practice task as done (or opens it again). */
followRouter.post('/follow-tasks/:id/done', async (req, res) => {
  const body = parseBody(z.object({ done: z.boolean().default(true) }), req, res)
  if (!body) return
  const task = await findPractice(customerOf(res), req.params.id, res)
  if (!task) return
  task.status = body.done ? 'done' : 'open'
  task.doneAt = body.done ? new Date() : null
  task.customerSeenAt = new Date()
  await task.save()
  await sendTask(res, task)
})

/** The customer removes a practice task that does not fit them. */
followRouter.delete('/follow-tasks/:id', async (req, res) => {
  const task = await findPractice(customerOf(res), req.params.id, res)
  if (!task) return
  if (task.coachSessionId) await CoachSession.updateOne({ _id: task.coachSessionId, practiceTaskId: task._id }, { $set: { practiceTaskId: null } })
  await deleteFollowTasks([task])
  res.status(204).end()
})
