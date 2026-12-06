import { Router, type Response } from 'express'
import { isValidObjectId } from 'mongoose'
import { z } from 'zod'
import { completeUpload, removeFile, sendTask, startUpload, uploadBody } from '../../follow.ts'
import { parseBody } from '../../http.ts'
import type { CustomerDoc } from '../../models/Customer.ts'
import { FollowTask, MAX_HAND_INS, sortFollowTasks, toFollowTaskView, type FollowTaskDoc } from '../../models/FollowTask.ts'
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

followRouter.get('/follow-tasks', async (_req, res) => {
  const customer = customerOf(res)
  const tasks = await FollowTask.find({ customerId: customer._id })
  res.json({ tasks: await Promise.all(sortFollowTasks(tasks).map(toFollowTaskView)) })
})

/** The customer opened the task: it is no longer "new". */
followRouter.post('/follow-tasks/:id/seen', async (req, res) => {
  const task = await findOwnTask(customerOf(res), req.params.id, res)
  if (!task) return
  if (!task.customerSeenAt) {
    task.customerSeenAt = new Date()
    await task.save()
  }
  await sendTask(res, task)
})

followRouter.post('/follow-tasks/:id/files', async (req, res) => {
  const body = parseBody(uploadBody, req, res)
  if (!body) return
  const task = await findOwnTask(customerOf(res), req.params.id, res)
  if (task && isOpen(task, res)) await startUpload(task, 'draft', body, res)
})

followRouter.post('/follow-tasks/:id/files/:fileId/complete', async (req, res) => {
  const task = await findOwnTask(customerOf(res), req.params.id, res)
  if (task && (await completeUpload(task, 'draft', req.params.fileId, res))) await sendTask(res, task)
})

followRouter.delete('/follow-tasks/:id/files/:fileId', async (req, res) => {
  const task = await findOwnTask(customerOf(res), req.params.id, res)
  if (task && (await removeFile(task, 'draft', req.params.fileId, res))) await sendTask(res, task)
})

const handInBody = z.object({ note: z.string().trim().max(2000, 'ההערה ארוכה מדי').default('') })

/** Hands in the uploaded files (and a note) as a new version. Yarin sees it in his queue. */
followRouter.post('/follow-tasks/:id/hand-in', async (req, res) => {
  const body = parseBody(handInBody, req, res)
  if (!body) return
  const task = await findOwnTask(customerOf(res), req.params.id, res)
  if (!task || !isOpen(task, res)) return
  const ready = task.draft.filter((f) => f.status === 'ready')
  if (ready.length === 0 && !body.note) {
    res.status(400).json({ error: 'צרפו קובץ או כתבו מה עשיתם', fields: { note: 'צרפו קובץ או כתבו מה עשיתם' } })
    return
  }
  if (task.handIns.length >= MAX_HAND_INS) {
    res.status(409).json({ error: 'הגעתם למספר ההגשות המרבי במשימה הזאת. כתבו לירין.' })
    return
  }
  const latest = task.handIns[task.handIns.length - 1]
  // A new version while the previous one still waits: Yarin answers the newest one.
  if (latest && !latest.verdict) latest.verdict = 'replaced'
  task.handIns.push({
    number: task.handIns.length + 1,
    note: body.note,
    files: ready.map((f) => ({ key: f.key, fileName: f.fileName, contentType: f.contentType, size: f.size, status: 'ready', at: f.at })),
    at: new Date(),
  })
  task.set(
    'draft',
    task.draft.filter((f) => f.status !== 'ready'),
  )
  task.status = 'submitted'
  task.submittedAt = new Date()
  task.customerSeenAt = new Date()
  await task.save()
  await sendTask(res, task)
})
