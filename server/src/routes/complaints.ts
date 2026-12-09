import { createHash, timingSafeEqual } from 'node:crypto'
import { Router, type NextFunction, type Request, type Response } from 'express'
import { isValidObjectId } from 'mongoose'
import { z } from 'zod'
import { adminOf } from '../auth/admin.ts'
import { env } from '../env.ts'
import { parseBody } from '../http.ts'
import { agentComplaint, Complaint, COMPLAINT_STATUSES, ownComplaint, teamComplaint, type ComplaintSide, type ComplaintStatus } from '../models/Complaint.ts'
import { customerOf } from './me/shared.ts'

// "דיווח על תקלה" (the side button next to "עזרה"), in three parts:
//   /api/me/complaints      the customer sends a report and sees their own reports and what happened to them.
//   /api/admin/complaints   the team sends reports too, sees all of them, and changes their status.
//   /api/agent/complaints   the daily cloud agent: the open reports without names, and a status for each one.
//                           Only with "Authorization: Bearer <COMPLAINTS_AGENT_TOKEN>"; off when the token is not set.

const DAY = 24 * 3600 * 1000
const PER_DAY: Record<ComplaintSide, number> = { customer: 10, admin: 40 }

const reportSchema = z.object({
  text: z.string().trim().min(3, 'כתבו בכמה מילים מה לא עבד').max(2000, 'עד 2000 תווים'),
  path: z.string().trim().max(300).default(''),
  screen: z.string().trim().max(40).default(''),
  device: z.string().trim().max(200).default(''),
  version: z.string().trim().max(80).default(''),
})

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
  const complaint = await Complaint.create({ ...body, side: 'customer', customerId: customer._id, name: customer.name })
  res.status(201).json({ complaint: ownComplaint(complaint) })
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
  const waiting = await Complaint.countDocuments({ status: { $in: ['open', 'needs_human'] } })
  res.json({ waiting })
})

adminComplaintsRouter.post('/complaints', async (req, res) => {
  const body = parseBody(reportSchema, req, res)
  if (!body) return
  const admin = adminOf(res)
  if (!(await underDailyCap({ name: admin.name }, 'admin', res))) return
  const complaint = await Complaint.create({ ...body, side: 'admin', name: admin.name })
  res.status(201).json({ complaint: ownComplaint(complaint) })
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
  const list = await Complaint.find({ status: { $in: wanted.length ? wanted : (['open'] as ComplaintStatus[]) } })
    .sort({ createdAt: 1 })
    .limit(50)
  res.json({ complaints: list.map(agentComplaint) })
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
  const complaint = isValidObjectId(id) ? await Complaint.findById(id) : null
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
  res.json({ complaint: agentComplaint(complaint) })
})
