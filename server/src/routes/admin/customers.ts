import { randomUUID } from 'node:crypto'
import express, { Router, type Request, type Response } from 'express'
import { isValidObjectId } from 'mongoose'
import { z } from 'zod'
import { adminOf } from '../../auth/admin.ts'
import { hashPassword, temporaryPassword } from '../../auth/password.ts'
import { BOTTLENECK_KEYS, STAGE_KEYS, TRACK_KEYS } from '../../game/tracks.ts'
import { parseBody } from '../../http.ts'
import { activatePlan, assignedPlans, Customer, removePlan, setTaskStatus, toAdminView, type CustomerDoc } from '../../models/Customer.ts'
import { deleteChatOfCustomer } from '../../models/Chat.ts'
import { deleteGameData } from '../../models/Game.ts'
import { deletePlayerProfile } from '../../models/League.ts'
import { deleteBusinessTools } from '../../models/Business.ts'
import { deleteModelings } from '../../models/Modeling.ts'
import { deleteResearch } from '../../models/Research.ts'
import { forgetModelingUse } from '../../content/modelingUsage.ts'
import { Plan, planTaskIds, toPlanProgressView, type PlanDoc } from '../../models/Plan.ts'
import { deleteSubmissions, Submission } from '../../models/Submission.ts'
import { deleteFollowTasks, FollowTask } from '../../models/FollowTask.ts'
import { DayPlan, WorkPlan } from '../../models/WorkPlan.ts'
import { BusinessDoc, deleteBusinessDocs } from '../../models/BusinessDoc.ts'
import { NotebookNote } from '../../models/NotebookNote.ts'
import { HistoryItem } from '../../models/HistoryItem.ts'
import { detectImageType, IMAGE_TYPES } from '../../images.ts'
import { deleteObject, deleteObjects, putObject, storageEnabled } from '../../storage.ts'
import { deleteShotsOf } from '../complaints.ts'
import { WhatsAppMessage } from '../../models/WhatsApp.ts'
import { AdiMeeting, AdiMessage, AdiReport, AdiThread, AdiTicket } from '../../models/Adi.ts'
import { CoachUpdate } from '../../models/CoachUpdate.ts'
import { Admin } from '../../models/Admin.ts'
import { TeamTask } from '../../models/TeamTask.ts'
import { forgetChats } from '../../adi/engine.ts'
import { welcomeCustomer } from '../../whatsapp/notify.ts'
import { dropCustomerCalendar } from '../../gcal/customerSync.ts'

export const customersRouter = Router()

// ---------- Validation ----------

const phone = z
  .string()
  .trim()
  .max(40, 'מספר הטלפון ארוך מדי')
  .regex(/^[+\d\s().-]*$/, 'מספר טלפון יכול לכלול רק ספרות, רווחים ו- + - ( )')

const password = z.string().min(8, 'הסיסמה צריכה לכלול לפחות 8 תווים').max(200)

const customerFields = {
  name: z.string().trim().min(1, 'חובה למלא שם').max(120, 'השם ארוך מדי'),
  email: z.string().trim().toLowerCase().pipe(z.email('הזינו כתובת אימייל תקינה')),
  phone: phone.optional(),
  company: z.string().trim().max(120, 'שם העסק ארוך מדי').optional(),
  notes: z.string().trim().max(2000, 'ההערות ארוכות מדי').optional(),
  active: z.boolean().optional(),
  whatsapp: z.boolean().optional(),
  gender: z.enum(['male', 'female']).nullable().optional(),
}

// A new customer gets a temporary password from the server (an admin may still type one); either way they choose
// their own at the first login.
const createCustomerSchema = z.object({ ...customerFields, password: password.optional() })
const updateCustomerSchema = z.object({ ...customerFields, password: password.optional() }).partial()

const objectId = z.string().refine(isValidObjectId, 'מזהה לא תקין')

// ---------- Helpers ----------

async function findCustomer(id: string, res: Response): Promise<CustomerDoc | null> {
  const customer = isValidObjectId(id) ? await Customer.findById(id) : null
  if (!customer) res.status(404).json({ error: 'הלקוח לא נמצא' })
  return customer
}

/** The plan an admin page looks at: ?planId= (one of the customer's plans), or else the active plan. */
async function planOf(customer: CustomerDoc, req?: Request): Promise<PlanDoc | null> {
  const wanted = typeof req?.query.planId === 'string' ? req.query.planId : ''
  if (wanted && isValidObjectId(wanted) && assignedPlans(customer).some((p) => p.planId === wanted)) return Plan.findById(wanted)
  return customer.planId ? Plan.findById(customer.planId) : null
}

async function adminView(customer: CustomerDoc) {
  const ids = assignedPlans(customer).map((p) => p.planId)
  const plans = ids.length ? await Plan.find({ _id: { $in: ids } }) : []
  return toAdminView(customer, plans.find((p) => p.id === customer.planId?.toString()) ?? null, plans)
}

// ---------- Customers ----------

customersRouter.get('/', async (_req, res) => {
  const customers = await Customer.find().sort({ createdAt: -1 }).limit(2000)
  const planIds = [...new Set(customers.flatMap((c) => assignedPlans(c).map((p) => p.planId)))]
  const [plans, threads] = await Promise.all([
    Plan.find({ _id: { $in: planIds } }).then((list) => new Map(list.map((p) => [p.id as string, p]))),
    AdiThread.find({ customerId: { $in: customers.map((c) => c._id) } }).select('customerId status statusReason').then((list) => new Map(list.map((t) => [t.customerId.toString(), t]))),
  ])
  const views = await Promise.all(
    customers.map(async (c) => {
      const thread = threads.get(c.id as string)
      const own = assignedPlans(c).flatMap((p) => plans.get(p.planId) ?? [])
      return { ...(await toAdminView(c, c.planId ? (plans.get(c.planId.toString()) ?? null) : null, own)), adi: thread?.status ? { status: thread.status, reason: thread.statusReason } : null }
    }),
  )
  res.json({ customers: views })
})

customersRouter.get('/:id', async (req, res) => {
  const customer = await findCustomer(req.params.id, res)
  if (!customer) return
  res.json({ customer: await adminView(customer) })
})

customersRouter.post('/', async (req, res) => {
  const body = parseBody(createCustomerSchema, req, res)
  if (!body) return
  const { password: typed, ...fields } = body
  const plain = typed || temporaryPassword()
  const customer = await Customer.create({ ...fields, passwordHash: await hashPassword(plain), mustChangePassword: true })
  forgetChats()
  // Adi's welcome on WhatsApp with the login details, when there is a number (once per customer).
  const sent = await welcomeCustomer(customer, plain)
  res.status(201).json({ customer: await adminView(customer), login: { password: plain, sent } })
})

/** New login details: a new temporary password, sent by Adi on WhatsApp when possible, and shown to the admin. */
customersRouter.post('/:id/credentials', async (req, res) => {
  const customer = await findCustomer(req.params.id, res)
  if (!customer) return
  const plain = temporaryPassword()
  customer.passwordHash = await hashPassword(plain)
  customer.mustChangePassword = true
  await customer.save()
  const sent = await welcomeCustomer(customer, plain, true)
  res.json({ customer: await adminView(customer), login: { password: plain, sent } })
})

customersRouter.patch('/:id', async (req, res) => {
  const body = parseBody(updateCustomerSchema, req, res)
  if (!body) return
  const customer = await findCustomer(req.params.id, res)
  if (!customer) return
  const { password: plain, ...fields } = body
  const hadPhone = Boolean(customer.phone)
  customer.set(fields)
  if (plain) {
    customer.passwordHash = await hashPassword(plain)
    // A password that an admin typed is temporary too.
    customer.mustChangePassword = true
  }
  await customer.save()
  forgetChats()
  // A number added later still gets Adi's introduction (once per customer).
  if (!hadPhone && customer.phone) void welcomeCustomer(customer, null)
  res.json({ customer: await adminView(customer) })
})

customersRouter.delete('/:id', async (req, res) => {
  const customer = await findCustomer(req.params.id, res)
  if (!customer) return
  const { avatarKey } = customer
  // The customer's own Google calendar link ends first: the permission goes back to them.
  await dropCustomerCalendar(customer._id).catch(() => undefined)
  await customer.deleteOne()
  if (avatarKey) await deleteObject(avatarKey).catch((err) => console.warn('Could not delete avatar', err))
  // The customer's homework and game data go with them.
  await deleteSubmissions(await Submission.find({ customerId: customer._id }))
  await deleteFollowTasks(await FollowTask.find({ customerId: customer._id }))
  await deleteBusinessDocs(await BusinessDoc.find({ customerId: customer._id }))
  await NotebookNote.deleteMany({ customerId: customer._id })
  await HistoryItem.deleteMany({ customerId: customer._id })
  const keys = await deleteGameData(customer._id)
  await deleteBusinessTools(customer._id)
  await Promise.all([WorkPlan.deleteOne({ customerId: customer._id }), DayPlan.deleteMany({ customerId: customer._id })])
  await deleteModelings(customer._id)
  await deleteResearch(customer._id)
  await forgetModelingUse(customer.id as string)
  await WhatsAppMessage.deleteMany({ customerId: customer._id })
  await deleteChatOfCustomer(customer.id as string)
  await deletePlayerProfile(customer._id)
  await deleteShotsOf(customer._id)
  await Promise.all([AdiThread.deleteMany({ customerId: customer._id }), AdiMessage.deleteMany({ customerId: customer._id }), AdiTicket.deleteMany({ customerId: customer._id }), AdiReport.deleteMany({ customerId: customer._id }), AdiMeeting.deleteMany({ customerId: customer._id }), CoachUpdate.deleteMany({ customerId: customer._id }), TeamTask.deleteMany({ customerId: customer._id })])
  forgetChats()
  if (keys.length) await deleteObjects(keys).catch((err) => console.warn('Could not delete coach files', err))
  res.json({ ok: true })
})

// ---------- The personal route ----------

const routeSchema = z.object({ track: z.enum(TRACK_KEYS).nullable(), stage: z.enum(STAGE_KEYS).nullable(), bottleneck: z.enum(BOTTLENECK_KEYS).nullable() })

/** An admin's choice wins over later diagnoses; track = null gives the route back to the diagnosis. */
customersRouter.put('/:id/route', async (req, res) => {
  const body = parseBody(routeSchema, req, res)
  if (!body) return
  const customer = await findCustomer(req.params.id, res)
  if (!customer) return
  customer.track = body.track
  customer.stage = body.stage
  customer.bottleneck = body.bottleneck
  customer.routeBy = body.track ? 'admin' : null
  await customer.save()
  const plan = await planOf(customer)
  res.json({
    customer: await adminView(customer),
    plan: plan ? toPlanProgressView(plan, customer.planAssignedAt, customer) : null,
  })
})

// ---------- Responsible coach ----------
// The admin who gets this customer's hand-overs. Null: every admin gets them.

const coachSchema = z.object({ coachId: objectId.nullable() })

customersRouter.put('/:id/coach', async (req, res) => {
  const body = parseBody(coachSchema, req, res)
  if (!body) return
  const customer = await findCustomer(req.params.id, res)
  if (!customer) return
  if (body.coachId && !(await Admin.exists({ _id: body.coachId }))) {
    res.status(400).json({ error: 'המלווה לא נמצא' })
    return
  }
  customer.set('coachId', body.coachId)
  await customer.save()
  res.json({ customer: await adminView(customer) })
})

// ---------- Avatar ----------
// The browser crops and resizes the image, then sends the bytes as the request body.

customersRouter.put('/:id/avatar', express.raw({ type: IMAGE_TYPES, limit: '5mb' }), async (req, res) => {
  if (!storageEnabled) {
    res.status(503).json({ error: 'אחסון הקבצים לא מוגדר' })
    return
  }
  const data: unknown = req.body
  const type = Buffer.isBuffer(data) ? detectImageType(data) : null
  if (!Buffer.isBuffer(data) || !type) {
    res.status(415).json({ error: 'העלו תמונה מסוג JPEG, PNG או WebP' })
    return
  }
  const customer = await findCustomer(req.params.id, res)
  if (!customer) return

  const key = `avatars/${customer.id}/${randomUUID()}.${type.ext}`
  await putObject(key, data, type.mime)

  const previousKey = customer.avatarKey
  customer.avatarKey = key
  await customer.save()
  if (previousKey) await deleteObject(previousKey).catch((err) => console.warn('Could not delete old avatar', err))

  res.json({ customer: await adminView(customer) })
})

customersRouter.delete('/:id/avatar', async (req, res) => {
  const customer = await findCustomer(req.params.id, res)
  if (!customer) return
  const previousKey = customer.avatarKey
  customer.avatarKey = null
  await customer.save()
  if (previousKey) await deleteObject(previousKey).catch((err) => console.warn('Could not delete avatar', err))
  res.json({ customer: await adminView(customer) })
})

// ---------- Assigned plan and task progress ----------

customersRouter.get('/:id/plan', async (req, res) => {
  const customer = await findCustomer(req.params.id, res)
  if (!customer) return
  const plan = await planOf(customer, req)
  res.json({ plan: plan ? progressView(customer, plan) : null })
})

/** The progress view of one of the customer's plans, with the date that plan was given. */
function progressView(customer: CustomerDoc, plan: PlanDoc) {
  const assignedAt = assignedPlans(customer).find((p) => p.planId === plan.id)?.assignedAt ?? customer.planAssignedAt
  return toPlanProgressView(plan, assignedAt, customer)
}

// A customer can have several plans. Progress is kept by task, so nothing is lost when plans are added, switched or
// taken away (before 2026-12-13 a new plan here erased the customer's progress).

/** Makes a plan the active one (the one the customer sees now), and gives it first if needed. null takes away all plans. */
customersRouter.put('/:id/plan', async (req, res) => {
  const body = parseBody(z.object({ planId: objectId.nullable() }), req, res)
  if (!body) return
  const customer = await findCustomer(req.params.id, res)
  if (!customer) return

  const plan = body.planId ? await Plan.findById(body.planId) : null
  if (body.planId && !plan) {
    res.status(404).json({ error: 'התוכנית לא נמצאה' })
    return
  }
  if (plan) activatePlan(customer, plan.id as string)
  else removePlan(customer, null)
  await customer.save()

  res.json({ customer: await adminView(customer), plan: plan ? progressView(customer, plan) : null })
})

/** Gives one more plan. The active plan stays, unless the customer had none. */
customersRouter.post('/:id/plans', async (req, res) => {
  const body = parseBody(z.object({ planId: objectId }), req, res)
  if (!body) return
  const customer = await findCustomer(req.params.id, res)
  if (!customer) return
  const plan = await Plan.findById(body.planId)
  if (!plan) {
    res.status(404).json({ error: 'התוכנית לא נמצאה' })
    return
  }
  const active = customer.planId?.toString() ?? null
  activatePlan(customer, plan.id as string)
  if (active && active !== plan.id) activatePlan(customer, active)
  await customer.save()
  res.json({ customer: await adminView(customer), plan: progressView(customer, plan) })
})

/** Takes one plan away. The progress in it stays, in case it is given again. */
customersRouter.delete('/:id/plans/:planId', async (req, res) => {
  const customer = await findCustomer(req.params.id, res)
  if (!customer) return
  if (!assignedPlans(customer).some((p) => p.planId === req.params.planId)) {
    res.status(404).json({ error: 'התוכנית לא משויכת ללקוח' })
    return
  }
  removePlan(customer, req.params.planId)
  await customer.save()
  const plan = await planOf(customer)
  res.json({ customer: await adminView(customer), plan: plan ? progressView(customer, plan) : null })
})

const taskStatusSchema = z.object({ status: z.enum(['not_started', 'started', 'completed']) })

customersRouter.patch('/:id/plan/tasks/:taskId', async (req, res) => {
  const body = parseBody(taskStatusSchema, req, res)
  if (!body) return
  const customer = await findCustomer(req.params.id, res)
  if (!customer) return
  const plan = await planOf(customer, req)
  if (!plan || !planTaskIds(plan).has(req.params.taskId)) {
    res.status(404).json({ error: 'המשימה לא נמצאה בתוכנית של הלקוח' })
    return
  }

  setTaskStatus(customer, req.params.taskId, body.status)
  await customer.save()

  res.json({ plan: progressView(customer, plan) })
})

// ---------- The progress lock (PDF tasks 09, 46) ----------

const who = (res: Response) => {
  const admin = adminOf(res)
  return admin.owner ? 'ירין ואורן' : admin.name
}

/** Opens a locked level by hand (to work in parallel), or closes it again. */
customersRouter.put('/:id/plan/chapters/:chapterId/open', async (req, res) => {
  const body = parseBody(z.object({ open: z.boolean() }), req, res)
  if (!body) return
  const customer = await findCustomer(req.params.id, res)
  if (!customer) return
  const plan = await planOf(customer, req)
  if (!plan || !plan.chapters.some((c) => c._id.toString() === req.params.chapterId)) {
    res.status(404).json({ error: 'השלב לא נמצא בתוכנית של הלקוח' })
    return
  }
  const rest = customer.openedChapters.filter((o) => o.chapterId.toString() !== req.params.chapterId)
  customer.set('openedChapters', body.open ? [...rest, { chapterId: req.params.chapterId, by: who(res), at: new Date() }] : rest)
  await customer.save()
  res.json({ plan: progressView(customer, plan) })
})

/** Marks a lesson as not needed for this customer (it no longer holds the level), or as needed again. */
customersRouter.put('/:id/plan/tasks/:taskId/skip', async (req, res) => {
  const body = parseBody(z.object({ skip: z.boolean() }), req, res)
  if (!body) return
  const customer = await findCustomer(req.params.id, res)
  if (!customer) return
  const plan = await planOf(customer, req)
  if (!plan || !planTaskIds(plan).has(req.params.taskId)) {
    res.status(404).json({ error: 'המשימה לא נמצאה בתוכנית של הלקוח' })
    return
  }
  const rest = customer.skippedTasks.filter((t) => t.taskId.toString() !== req.params.taskId)
  customer.set('skippedTasks', body.skip ? [...rest, { taskId: req.params.taskId, by: who(res), at: new Date() }] : rest)
  await customer.save()
  res.json({ plan: progressView(customer, plan) })
})
