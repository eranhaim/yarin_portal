import { Router } from 'express'
import { isValidObjectId } from 'mongoose'
import { z } from 'zod'
import { adminOf } from '../../auth/admin.ts'
import { parseBody } from '../../http.ts'
import { Customer } from '../../models/Customer.ts'
import { publicTeamTask, TEAM_TASK_OWNERS, TEAM_TASK_STATUSES, TeamTask } from '../../models/TeamTask.ts'
import { alertTeamMember } from '../../teamAlerts.ts'
import { israelTime } from '../../whatsapp/notify.ts'
import { invalidateControl, teamOf } from './control.ts'

// Internal team tasks on a customer (PDF task 36): Yarin and Oran write what they must do for a customer, who owns
// it and by when. The customer card lists them; an open task shows in the control center (and the bell) on its day
// and stays there, in red after a few days, until it is done. Moving a task to Oran (or Yarin) tells him, through
// the team alerts, which stay in rehearsal (only written to the automation log) until an admin turns them live.

export const teamTasksRouter = Router()

/** "2026-12-08" (a day in Israel) or an ISO time; null or '' = no date. */
const dueSchema = z
  .string()
  .max(40)
  .nullable()
  .transform((v, ctx) => {
    if (!v) return null
    // A plain day means the end of that day in Israel, so the task is "today" all day long.
    const d = /^\d{4}-\d{2}-\d{2}$/.test(v) ? new Date(`${v}T20:59:00Z`) : new Date(v)
    if (Number.isNaN(d.getTime())) {
      ctx.addIssue({ code: 'custom', message: 'תאריך היעד לא תקין' })
      return z.NEVER
    }
    return d
  })

const createSchema = z.object({
  title: z.string().trim().min(1, 'כתבו מה צריך לעשות').max(200),
  note: z.string().trim().max(1000).default(''),
  owner: z.enum(TEAM_TASK_OWNERS).default('both'),
  dueAt: dueSchema.default(null),
})
const updateSchema = z.object({
  title: z.string().trim().min(1, 'כתבו מה צריך לעשות').max(200).optional(),
  note: z.string().trim().max(1000).optional(),
  owner: z.enum(TEAM_TASK_OWNERS).optional(),
  dueAt: dueSchema.optional(),
  status: z.enum(TEAM_TASK_STATUSES).optional(),
})

const dueText = (d: Date | null) => {
  if (!d) return 'בלי תאריך יעד.'
  const [, m, day] = israelTime(d).date.split('-')
  return `עד ${Number(day)}.${Number(m)}.`
}

/** Tells Yarin or Oran that a task is his now, unless he gave it to himself. Never throws. */
async function tellOwner(task: Parameters<typeof publicTeamTask>[0], customerName: string, admin: ReturnType<typeof adminOf>) {
  if (task.owner !== 'yarin' && task.owner !== 'oren') return
  if ((await teamOf(admin.id)) === task.owner) return
  await alertTeamMember(
    task.owner,
    { key: `team:${task.id as string}`, customerId: String(task.customerId), customerName, title: `משימת צוות: ${task.title}`, why: [task.note, dueText(task.dueAt ?? null)].filter(Boolean).join(' ') },
    admin,
  )
}

teamTasksRouter.get('/customers/:id/team-tasks', async (req, res) => {
  if (!isValidObjectId(req.params.id)) {
    res.status(404).json({ error: 'הלקוח לא נמצא' })
    return
  }
  const tasks = await TeamTask.find({ customerId: req.params.id }).sort({ createdAt: -1 }).limit(200)
  res.json({ tasks: tasks.map(publicTeamTask) })
})

teamTasksRouter.post('/customers/:id/team-tasks', async (req, res) => {
  const customer = isValidObjectId(req.params.id) ? await Customer.findById(req.params.id, { name: 1 }) : null
  if (!customer) {
    res.status(404).json({ error: 'הלקוח לא נמצא' })
    return
  }
  const body = parseBody(createSchema, req, res)
  if (!body) return
  const admin = adminOf(res)
  const task = await TeamTask.create({ ...body, customerId: customer._id, createdBy: admin.name, createdById: admin.id })
  invalidateControl()
  void tellOwner(task, customer.name, admin).catch(() => undefined)
  res.status(201).json({ task: publicTeamTask(task) })
})

teamTasksRouter.patch('/team-tasks/:id', async (req, res) => {
  const task = isValidObjectId(req.params.id) ? await TeamTask.findById(req.params.id) : null
  if (!task) {
    res.status(404).json({ error: 'המשימה לא נמצאה' })
    return
  }
  const body = parseBody(updateSchema, req, res)
  if (!body) return
  const admin = adminOf(res)
  const ownerBefore = task.owner
  if (body.title !== undefined) task.title = body.title
  if (body.note !== undefined) task.note = body.note
  if (body.owner !== undefined) task.owner = body.owner
  if (body.dueAt !== undefined) task.dueAt = body.dueAt
  if (body.status !== undefined && body.status !== task.status) {
    task.status = body.status
    task.doneAt = body.status === 'done' ? new Date() : null
    task.doneBy = body.status === 'done' ? admin.name : ''
  }
  await task.save()
  invalidateControl()
  if (task.owner !== ownerBefore && task.status !== 'done') {
    const customer = await Customer.findById(task.customerId, { name: 1 })
    void tellOwner(task, customer?.name ?? '', admin).catch(() => undefined)
  }
  res.json({ task: publicTeamTask(task) })
})

teamTasksRouter.delete('/team-tasks/:id', async (req, res) => {
  if (!isValidObjectId(req.params.id)) {
    res.status(404).json({ error: 'המשימה לא נמצאה' })
    return
  }
  await TeamTask.deleteOne({ _id: req.params.id })
  invalidateControl()
  res.json({ ok: true })
})
