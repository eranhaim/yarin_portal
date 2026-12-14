import { createHash, randomUUID, timingSafeEqual } from 'node:crypto'
import express, { Router, type NextFunction, type Request, type Response } from 'express'
import { isValidObjectId, type Types } from 'mongoose'
import { z } from 'zod'
import { aiWorks, sendAiError } from '../ai/claude.ts'
import { adminOf } from '../auth/admin.ts'
import { env, isProduction } from '../env.ts'
import { groupKeyOf, groupsOf, placeLabel, placeOf, plainTask, withoutPersonal } from '../feedback/groups.ts'
import { writeInsight } from '../feedback/insight.ts'
import { parseBody } from '../http.ts'
import { detectImageType, IMAGE_TYPES } from '../images.ts'
import {
  agentComplaint,
  APPROVED,
  approvalOf,
  Complaint,
  COMPLAINT_KINDS,
  COMPLAINT_STATUSES,
  kindOf,
  ownComplaint,
  SHOT_MAX_BYTES,
  teamComplaint,
  type ComplaintDoc,
  type ComplaintSide,
  type ComplaintStatus,
} from '../models/Complaint.ts'
import { agentTask, FeedbackInsight, FeedbackTask, insightView, taskView, type FeedbackTaskDoc } from '../models/FeedbackTask.ts'
import { deleteObject, deleteObjects, getObjectBytes, putObject, storageEnabled } from '../storage.ts'
import { customerOf } from './me/shared.ts'

// "דיווח על תקלה" (the side button next to "עזרה"), in three parts:
//   /api/me/complaints      the customer sends a report and sees their own reports and what happened to them.
//   /api/admin/complaints   the team sends reports too, sees all of them, and changes their status.
//   /api/agent/complaints   the daily cloud agent: the open reports without names, and a status for each one.
//                           Only with "Authorization: Bearer <COMPLAINTS_AGENT_TOKEN>"; off when the token is not set.
//
// Since Dec 2026 it is the customers' feedback button (Yarin's list of 12/10, item 18): a report has a kind, the lesson
// and the field it was written on, and an optional screenshot. The team sees the reports as groups of the same
// repeated problem, and approves a group as an ordered development task. The agent gets only approved reports: a
// customer's report waits for the approval, a report of the team is approved from the start.

const DAY = 24 * 3600 * 1000
const PER_DAY: Record<ComplaintSide, number> = { customer: 10, admin: 40 }

const reportSchema = z.object({
  kind: z.enum(COMPLAINT_KINDS).default('bug'),
  text: z.string().trim().min(3, 'כתבו בכמה מילים מה קרה').max(2000, 'עד 2000 תווים'),
  path: z.string().trim().max(300).default(''),
  screen: z.string().trim().max(40).default(''),
  device: z.string().trim().max(200).default(''),
  version: z.string().trim().max(80).default(''),
  pageTitle: z.string().trim().max(160).default(''),
  section: z.string().trim().max(80).default(''),
  field: z.string().trim().max(200).default(''),
})
type Report = z.infer<typeof reportSchema>

/** A new report with its place (the lesson and the follow-up task, from the database) and its group. */
async function createReport(body: Report, who: { side: ComplaintSide; customerId: Types.ObjectId | null; name: string }): Promise<ComplaintDoc> {
  const place = await placeOf(body.path, who.customerId)
  return Complaint.create({
    ...body,
    ...place,
    ...who,
    groupKey: groupKeyOf({ kind: body.kind, path: body.path, lessonTitle: place.lessonTitle }),
    // The team's own report needs no approval; a customer's report waits for one.
    approval: who.side === 'admin' ? 'approved' : 'pending',
  })
}

// ---------- The screenshot ----------

/** Outside production the objects go under their own prefix: the local server shares the production bucket. */
const SHOT_PREFIX = isProduction ? 'feedback/shots' : 'feedback-dev/shots'
const SHOT_WINDOW = 30 * 60 * 1000
const rawImage = express.raw({ type: IMAGE_TYPES, limit: SHOT_MAX_BYTES })

/** Stores the image of a report that the reporter just sent. Images only; the type comes from the bytes. */
async function saveShot(complaint: ComplaintDoc | null, req: Request, res: Response): Promise<void> {
  if (!complaint) {
    res.status(404).json({ error: 'הדיווח לא נמצא' })
    return
  }
  if (!storageEnabled) {
    res.status(503).json({ error: 'אחסון הקבצים לא מוגדר, ולכן אי אפשר לצרף צילום מסך.' })
    return
  }
  if (Date.now() - complaint.createdAt.getTime() > SHOT_WINDOW) {
    res.status(409).json({ error: 'אפשר לצרף צילום מסך רק מיד אחרי השליחה. שלחו דיווח חדש.' })
    return
  }
  const data: unknown = req.body
  const type = Buffer.isBuffer(data) ? detectImageType(data) : null
  if (!Buffer.isBuffer(data) || !type) {
    res.status(415).json({ error: 'אפשר לצרף רק תמונה מסוג JPEG, PNG או WebP.' })
    return
  }
  const key = `${SHOT_PREFIX}/${complaint.id as string}/${randomUUID()}.${type.ext}`
  await putObject(key, data, type.mime)
  const previous = complaint.shot?.key
  complaint.shot = { key, mime: type.mime, size: data.length }
  await complaint.save()
  if (previous) await deleteObject(previous).catch((err) => console.warn('Could not delete an old feedback screenshot', err))
  res.json({ complaint: ownComplaint(complaint) })
}

async function sendShot(complaint: ComplaintDoc | null, res: Response): Promise<void> {
  const image = complaint?.shot?.key && storageEnabled ? await getObjectBytes(complaint.shot.key) : null
  if (!complaint?.shot || !image) {
    res.status(404).json({ error: 'אין צילום מסך לדיווח הזה' })
    return
  }
  res.set({ 'Content-Type': complaint.shot.mime, 'Cache-Control': 'private, max-age=600', 'X-Content-Type-Options': 'nosniff' }).send(image)
}

/** When a customer is deleted, the screenshots of their reports go too. The reports stay, without a picture. */
export async function deleteShotsOf(customerId: Types.ObjectId): Promise<void> {
  const list = await Complaint.find({ customerId, 'shot.key': { $exists: true } }, { shot: 1 })
  const keys = list.flatMap((c) => (c.shot?.key ? [c.shot.key] : []))
  if (keys.length === 0) return
  await Complaint.updateMany({ _id: { $in: list.map((c) => c._id) } }, { $set: { shot: null } })
  if (storageEnabled) await deleteObjects(keys).catch((err) => console.warn('Could not delete feedback screenshots', err))
}

const byId = (id: string, filter: Record<string, unknown> = {}) => (isValidObjectId(id) ? Complaint.findOne({ _id: id, ...filter }) : null)

// ---------- Development tasks ----------

/** A task closes when all its reports are closed, and opens again when one of them is opened again. */
async function syncTask(taskId: Types.ObjectId | null | undefined): Promise<void> {
  if (!taskId) return
  const task = await FeedbackTask.findById(taskId)
  if (!task || task.status === 'cancelled') return
  const open = await Complaint.countDocuments({ devTaskId: task._id, status: { $in: ['open', 'in_progress', 'needs_human'] } })
  const next = open === 0 ? 'done' : 'queued'
  if (task.status === next) return
  task.status = next
  task.closedAt = next === 'done' ? new Date() : null
  await task.save()
}

async function taskViews(tasks: FeedbackTaskDoc[]) {
  if (tasks.length === 0) return []
  const counts = await Complaint.aggregate<{ _id: { task: Types.ObjectId; open: boolean }; n: number }>([
    { $match: { devTaskId: { $in: tasks.map((t) => t._id) } } },
    { $group: { _id: { task: '$devTaskId', open: { $in: ['$status', ['open', 'in_progress', 'needs_human']] } }, n: { $sum: 1 } } },
  ])
  return tasks.map((t) => {
    const mine = counts.filter((c) => String(c._id.task) === t.id)
    return taskView(t, { total: mine.reduce((n, c) => n + c.n, 0), open: mine.filter((c) => c._id.open).reduce((n, c) => n + c.n, 0) })
  })
}

async function underDailyCap(filter: Record<string, unknown>, side: ComplaintSide, res: Response): Promise<boolean> {
  const today = await Complaint.countDocuments({ ...filter, side, createdAt: { $gte: new Date(Date.now() - DAY) } })
  if (today < PER_DAY[side]) return true
  res.status(429).json({ error: 'נשלחו הרבה דיווחים היום. נסו שוב מחר, או כתבו לצוות בקבוצה.' })
  return false
}

// ---------- The customer ----------

export const meComplaintsRouter = Router()

meComplaintsRouter.get('/complaints', async (_req, res) => {
  const customer = customerOf(res)
  const list = await Complaint.find({ side: 'customer', customerId: customer._id }).sort({ createdAt: -1 }).limit(20)
  res.json({ complaints: list.map(ownComplaint) })
})

meComplaintsRouter.post('/complaints', async (req, res) => {
  const body = parseBody(reportSchema, req, res)
  if (!body) return
  const customer = customerOf(res)
  if (!(await underDailyCap({ customerId: customer._id }, 'customer', res))) return
  const complaint = await createReport(body, { side: 'customer', customerId: customer._id, name: customer.name })
  res.status(201).json({ complaint: ownComplaint(complaint) })
})

/** The screenshot of a report that the customer just sent (their own report only). */
meComplaintsRouter.put('/complaints/:id/shot', rawImage, async (req, res) => {
  await saveShot(await byId(String(req.params.id), { side: 'customer', customerId: customerOf(res)._id }), req, res)
})

meComplaintsRouter.get('/complaints/:id/shot', async (req, res) => {
  await sendShot(await byId(String(req.params.id), { side: 'customer', customerId: customerOf(res)._id }), res)
})

// ---------- The team ----------

export const adminComplaintsRouter = Router()

adminComplaintsRouter.get('/complaints', async (req, res) => {
  const show = String(req.query.show ?? 'open')
  const statuses: ComplaintStatus[] = show === 'all' ? [...COMPLAINT_STATUSES] : show === 'done' ? ['fixed', 'wont_fix'] : ['open', 'in_progress', 'needs_human']
  const [list, open, needsHuman] = await Promise.all([
    Complaint.find({ status: { $in: statuses } }).sort({ createdAt: -1 }).limit(200),
    Complaint.countDocuments({ status: { $in: ['open', 'in_progress'] } }),
    Complaint.countDocuments({ status: 'needs_human' }),
  ])
  res.json({ complaints: list.map(teamComplaint), counts: { open, needsHuman } })
})

// For the badge in the side menu.
adminComplaintsRouter.get('/complaints/count', async (_req, res) => {
  // What waits for the team: a customer's report that nobody approved yet, and a report that the agent sent back.
  const waiting = await Complaint.countDocuments({ $or: [{ approval: 'pending', status: { $in: ['open', 'in_progress'] } }, { status: 'needs_human' }] })
  res.json({ waiting })
})

adminComplaintsRouter.post('/complaints', async (req, res) => {
  const body = parseBody(reportSchema, req, res)
  if (!body) return
  const admin = adminOf(res)
  if (!(await underDailyCap({ name: admin.name }, 'admin', res))) return
  const complaint = await createReport(body, { side: 'admin', customerId: null, name: admin.name })
  res.status(201).json({ complaint: ownComplaint(complaint) })
})

/** The screenshot of a report that this admin just sent. */
adminComplaintsRouter.put('/complaints/:id/shot', rawImage, async (req, res) => {
  await saveShot(await byId(String(req.params.id), { side: 'admin', name: adminOf(res).name }), req, res)
})

/** The team sees the screenshot of every report. */
adminComplaintsRouter.get('/complaints/:id/shot', async (req, res) => {
  await sendShot(await byId(String(req.params.id)), res)
})

// ----- Repeated problems, and their approval as development tasks -----

const OPEN_STATUSES: ComplaintStatus[] = ['open', 'in_progress', 'needs_human']

/** The open reports as groups of the same problem, with the AI's stored summary and the group's task in the queue. */
adminComplaintsRouter.get('/complaints/groups', async (_req, res) => {
  const [list, tasks] = await Promise.all([
    Complaint.find({ status: { $in: OPEN_STATUSES } }).sort({ createdAt: -1 }).limit(500),
    FeedbackTask.find({ status: 'queued' }).sort({ order: 1 }),
  ])
  const groups = groupsOf(list)
  const insights = await FeedbackInsight.find({ groupKey: { $in: groups.map((g) => g.key) } })
  const byKey = new Map(list.map((c) => [c.id as string, c]))
  const views = await taskViews(tasks)
  res.json({
    groups: groups.map((g) => {
      const reports = g.ids.map((id) => byKey.get(id)!)
      const insight = insights.find((i) => i.groupKey === g.key)
      return {
        ...g,
        reports: reports.map(teamComplaint),
        insight: insight ? insightView(insight) : null,
        task: views.find((t) => t.groupKey === g.key) ?? null,
        plain: plainTask(g, reports.filter((c) => approvalOf(c) === 'pending').map((c) => c.text)),
      }
    }),
    tasks: views,
    ai: aiWorks(),
  })
})

/** The AI reads one group and proposes a summary and a fix. The team decides; nothing else changes. */
adminComplaintsRouter.post('/complaints/groups/insight', async (req, res) => {
  const body = parseBody(z.object({ key: z.string().min(1).max(400) }), req, res)
  if (!body) return
  if (!aiWorks()) {
    res.status(503).json({ error: 'ה-AI כבוי עכשיו. אפשר לאשר את המשימה גם בלי הסיכום שלו.' })
    return
  }
  const list = (await Complaint.find({ status: { $in: OPEN_STATUSES } }).sort({ createdAt: -1 }).limit(500)).filter((c) => (c.groupKey || groupKeyOf(c)) === body.key)
  if (list.length === 0) {
    res.status(404).json({ error: 'אין דיווחים פתוחים בנושא הזה.' })
    return
  }
  try {
    res.json({ insight: insightView(await writeInsight(body.key, list, adminOf(res).name)) })
  } catch (err) {
    if (!sendAiError(err, res)) throw err
  }
})

/** The development tasks: the queue in its order, or all of them. */
adminComplaintsRouter.get('/complaints/tasks', async (req, res) => {
  const all = String(req.query.show ?? '') === 'all'
  const tasks = await FeedbackTask.find(all ? {} : { status: 'queued' })
    .sort(all ? { number: -1 } : { order: 1 })
    .limit(200)
  res.json({ tasks: await taskViews(tasks) })
})

const approveSchema = z.object({
  /** The reports to approve: all of them wait for an approval and are open. */
  ids: z.array(z.string()).min(1).max(100),
  /** Add them to a task that is in the queue, or open a new one with this title and text. */
  taskId: z.string().optional(),
  title: z.string().trim().max(200).default(''),
  description: z.string().trim().max(3000).default(''),
})

/** The approval: the reports become an ordered development task, and from now on the agent sees them. */
adminComplaintsRouter.post('/complaints/tasks', async (req, res) => {
  const body = parseBody(approveSchema, req, res)
  if (!body) return
  const ids = body.ids.filter((id) => isValidObjectId(id))
  const reports = await Complaint.find({ _id: { $in: ids }, status: { $in: OPEN_STATUSES }, devTaskId: null })
  if (reports.length === 0) {
    res.status(409).json({ error: 'הדיווחים האלה כבר אושרו או נסגרו. רעננו את הדף.' })
    return
  }
  const admin = adminOf(res)
  let task = body.taskId && isValidObjectId(body.taskId) ? await FeedbackTask.findOne({ _id: body.taskId, status: 'queued' }) : null
  if (body.taskId && !task) {
    res.status(404).json({ error: 'המשימה לא נמצאה בתור. רעננו את הדף.' })
    return
  }
  if (!task) {
    if (body.title.length < 3) {
      res.status(422).json({ error: 'תנו למשימה שם קצר.', fields: { title: 'חסר שם' } })
      return
    }
    const first = reports[0]!
    const [last, tail] = await Promise.all([FeedbackTask.findOne({}, { number: 1 }).sort({ number: -1 }), FeedbackTask.findOne({ status: 'queued' }, { order: 1 }).sort({ order: -1 })])
    task = await FeedbackTask.create({
      number: (last?.number ?? 0) + 1,
      order: (tail?.order ?? 0) + 1,
      kind: kindOf(first),
      groupKey: first.groupKey || groupKeyOf(first),
      place: placeLabel(first),
      title: withoutPersonal(body.title),
      description: withoutPersonal(body.description),
      approvedBy: admin.name,
    })
  }
  await Complaint.updateMany({ _id: { $in: reports.map((c) => c._id) } }, { $set: { approval: 'approved', devTaskId: task._id } })
  res.status(201).json({ task: (await taskViews([task]))[0] })
})

const taskUpdateSchema = z.object({
  title: z.string().trim().min(3).max(200).optional(),
  description: z.string().trim().max(3000).optional(),
  move: z.enum(['up', 'down']).optional(),
  /** Takes the task out of the queue: its open reports wait for a new decision. */
  cancel: z.boolean().optional(),
})

adminComplaintsRouter.patch('/complaints/tasks/:id', async (req, res) => {
  const body = parseBody(taskUpdateSchema, req, res)
  if (!body) return
  const id = String(req.params.id)
  const task = isValidObjectId(id) ? await FeedbackTask.findById(id) : null
  if (!task) {
    res.status(404).json({ error: 'המשימה לא נמצאה' })
    return
  }
  if (body.title !== undefined) task.title = withoutPersonal(body.title)
  if (body.description !== undefined) task.description = withoutPersonal(body.description)
  if (body.move && task.status === 'queued') {
    const other = await FeedbackTask.findOne({ status: 'queued', order: body.move === 'up' ? { $lt: task.order } : { $gt: task.order } }).sort({ order: body.move === 'up' ? -1 : 1 })
    if (other) {
      const mine = task.order
      task.order = other.order
      other.order = mine
      await other.save()
    }
  }
  if (body.cancel && task.status === 'queued') {
    task.status = 'cancelled'
    task.closedAt = new Date()
    // A customer's report goes back to wait for a decision; the team's own report stays approved, without a task.
    await Complaint.updateMany({ devTaskId: task._id, status: { $in: OPEN_STATUSES }, side: 'customer' }, { $set: { approval: 'pending', devTaskId: null } })
    await Complaint.updateMany({ devTaskId: task._id, status: { $in: OPEN_STATUSES } }, { $set: { devTaskId: null } })
  }
  await task.save()
  res.json({ task: (await taskViews([task]))[0] })
})

const teamUpdateSchema = z.object({
  status: z.enum(COMPLAINT_STATUSES),
  note: z.string().trim().max(3000).optional(),
})

adminComplaintsRouter.patch('/complaints/:id', async (req, res) => {
  const body = parseBody(teamUpdateSchema, req, res)
  if (!body) return
  const id = String(req.params.id)
  const complaint = isValidObjectId(id) ? await Complaint.findById(id) : null
  if (!complaint) {
    res.status(404).json({ error: 'הדיווח לא נמצא' })
    return
  }
  complaint.status = body.status
  if (body.note !== undefined) complaint.note = body.note
  const closed = body.status !== 'open' && body.status !== 'in_progress'
  complaint.handledBy = closed ? adminOf(res).name : ''
  complaint.handledAt = closed ? new Date() : null
  await complaint.save()
  await syncTask(complaint.devTaskId)
  res.json({ complaint: teamComplaint(complaint) })
})

// ---------- The cloud agent ----------

const sha256 = (value: string) => createHash('sha256').update(value).digest()

function requireAgent(req: Request, res: Response, next: NextFunction): void {
  const token = env.COMPLAINTS_AGENT_TOKEN
  const header = req.get('authorization') ?? ''
  const given = header.startsWith('Bearer ') ? header.slice(7).trim() : ''
  if (!token) {
    res.status(404).json({ error: 'Not found' })
    return
  }
  if (!given || !timingSafeEqual(sha256(given), sha256(token))) {
    res.status(401).json({ error: 'Unauthorized' })
    return
  }
  next()
}

export const agentComplaintsRouter = Router()

agentComplaintsRouter.use(requireAgent)

agentComplaintsRouter.get('/complaints', async (req, res) => {
  const wanted = String(req.query.status ?? 'open,in_progress')
    .split(',')
    .filter((s): s is ComplaintStatus => (COMPLAINT_STATUSES as readonly string[]).includes(s))
  // Only what the team approved: the reports of a development task, the team's own reports, and the reports from
  // before the approvals. A customer's report that waits for a decision never reaches the agent.
  const list = await Complaint.find({ ...APPROVED, status: { $in: wanted.length ? wanted : (['open'] as ComplaintStatus[]) } })
    .sort({ createdAt: 1 })
    .limit(200)
  const tasks = await FeedbackTask.find({ _id: { $in: list.flatMap((c) => (c.devTaskId ? [c.devTaskId] : [])) } })
  const taskOf = new Map(tasks.map((t) => [t.id as string, t]))
  // The tasks in the team's order first, then the reports without a task, oldest first.
  const order = (c: ComplaintDoc) => taskOf.get(String(c.devTaskId))?.order ?? Number.MAX_SAFE_INTEGER
  const sorted = [...list].sort((a, b) => order(a) - order(b) || a.createdAt.getTime() - b.createdAt.getTime()).slice(0, 50)
  res.json({
    complaints: sorted.map((c) => {
      const task = taskOf.get(String(c.devTaskId))
      return { ...agentComplaint(c), task: task ? agentTask(task) : null }
    }),
  })
})

const agentUpdateSchema = z.object({
  status: z.enum(['in_progress', 'fixed', 'needs_human', 'wont_fix']),
  note: z.string().trim().max(3000).default(''),
  commit: z
    .string()
    .trim()
    .regex(/^[0-9a-f]{7,40}$/)
    .optional(),
})

agentComplaintsRouter.patch('/complaints/:id', async (req, res) => {
  const body = parseBody(agentUpdateSchema, req, res)
  if (!body) return
  const id = String(req.params.id)
  // A report that waits for the team's approval is not the agent's to touch.
  const complaint = isValidObjectId(id) ? await Complaint.findOne({ _id: id, ...APPROVED }) : null
  if (!complaint) {
    res.status(404).json({ error: 'Not found' })
    return
  }
  complaint.status = body.status
  if (body.note) complaint.note = body.note
  if (body.commit) complaint.commit = body.commit
  const closed = body.status !== 'in_progress'
  complaint.handledBy = closed ? 'סוכן התיקונים' : ''
  complaint.handledAt = closed ? new Date() : null
  await complaint.save()
  await syncTask(complaint.devTaskId)
  res.json({ complaint: agentComplaint(complaint) })
})
