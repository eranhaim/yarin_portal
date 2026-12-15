import { Router, type Response } from 'express'
import { isValidObjectId } from 'mongoose'
import { z } from 'zod'
import { adminOf } from '../../auth/admin.ts'
import { parseBody } from '../../http.ts'
import { mirrorToMeeting } from '../../meetingTasks.ts'
import { AdiMeeting } from '../../models/Adi.ts'
import { Customer, type CustomerDoc } from '../../models/Customer.ts'
import { FollowTask } from '../../models/FollowTask.ts'
import { Plan } from '../../models/Plan.ts'
import { CHECK_KEYS, GOAL_KEYS, GOAL_MODES, MAX_LEVELS, READINESS, WorkPlan } from '../../models/WorkPlan.ts'
import { TaskTemplates } from '../../models/TaskTemplates.ts'
import { dayRecords, todayPlan } from '../../tasks/daily.ts'
import { goalModeOf } from '../../tasks/goal.ts'
import { tasksOverview } from '../../tasks/overview.ts'
import { DEFAULT_TEMPLATES, isTemplateKey, TEMPLATE_KEYS, TEMPLATE_MEASURE, taskTemplates } from '../../tasks/templates.ts'

// The work plan of a customer, the team's side (Yarin, 15 Dec): the weekly business goal that Yarin and Oran set, the
// level of importance of each task (they can change it by hand), and the plan of the day as the customer sees it.
export const workPlanRouter = Router()

async function findCustomer(id: string, res: Response): Promise<CustomerDoc | null> {
  const customer = isValidObjectId(id) ? await Customer.findById(id) : null
  if (!customer) res.status(404).json({ error: 'הלקוח לא נמצא' })
  return customer
}

async function send(customer: CustomerDoc, res: Response) {
  const [plan, workPlan] = await Promise.all([customer.planId ? Plan.findById(customer.planId) : null, WorkPlan.findOne({ customerId: customer._id })])
  const overview = await tasksOverview(customer, plan, { workPlan })
  // The team reads the day; a day is written only when the customer opens the portal.
  const [today, days] = await Promise.all([todayPlan(customer, plan, { overview, workPlan, readOnly: true }), dayRecords(customer._id, 7)])
  res.json({
    goal: overview.goal,
    setting: {
      readiness: workPlan?.readiness ?? 'auto',
      headline: workPlan?.headline ?? '',
      targets: Object.fromEntries(GOAL_KEYS.map((k) => [k, workPlan?.targets?.[k] ?? null])),
      goalMode: goalModeOf(workPlan),
      locked: workPlan?.locked ? Object.fromEntries(GOAL_KEYS.map((k) => [k, workPlan.locked?.[k] ?? null])) : null,
    },
    today: { day: today.day, picks: today.picks, done: today.done, total: today.total, minutes: today.minutes, budget: today.budget, later: today.later },
    days,
    tasks: overview.tasks,
    counts: overview.counts,
  })
}

workPlanRouter.get('/customers/:id/work-plan', async (req, res) => {
  const customer = await findCustomer(req.params.id, res)
  if (customer) await send(customer, res)
})

const target = z.number().int().min(0).max(100_000_000).nullable()
const goalBody = z.object({
  readiness: z.enum(READINESS),
  headline: z.string().trim().max(200, 'המטרה ארוכה מדי'),
  targets: z.object({ income: target, leads: target, followUps: target, calls: target, deals: target }),
  /** Yarin, 15 Dec: the system manages the goal, the team changed it by hand, or the team locked it. */
  mode: z.enum(GOAL_MODES).default('manual'),
})

workPlanRouter.put('/customers/:id/weekly-goal', async (req, res) => {
  const body = parseBody(goalBody, req, res)
  if (!body) return
  const customer = await findCustomer(req.params.id, res)
  if (!customer) return
  const admin = adminOf(res)
  const by = admin.owner ? 'ירין ואורן' : admin.name
  // Locked: the numbers in force now are kept as they are (what the team typed, else what the system proposes now).
  let locked = null
  if (body.mode === 'locked') {
    const [plan, workPlan] = await Promise.all([customer.planId ? Plan.findById(customer.planId) : null, WorkPlan.findOne({ customerId: customer._id })])
    const { goal } = await tasksOverview(customer, plan, { workPlan })
    locked = Object.fromEntries(GOAL_KEYS.map((k) => [k, body.targets[k] ?? goal.proposal[k] ?? null]))
  }
  await WorkPlan.updateOne(
    { customerId: customer._id },
    { $set: { readiness: body.readiness, headline: body.headline, targets: body.targets, goalMode: body.mode, locked, goalBy: by, goalAt: new Date() }, $setOnInsert: { customerId: customer._id } },
    { upsert: true },
  )
  await send(customer, res)
})

const checkBody = z.object({ key: z.enum(CHECK_KEYS), /** null: back to what the system sees in the data. */ value: z.enum(['yes', 'no']).nullable() })

/** Yarin and Oran set one of the five checks of sales readiness by hand (answer 4: the system proposes, they decide). */
workPlanRouter.put('/customers/:id/readiness-check', async (req, res) => {
  const body = parseBody(checkBody, req, res)
  if (!body) return
  const customer = await findCustomer(req.params.id, res)
  if (!customer) return
  const admin = adminOf(res)
  const plan = (await WorkPlan.findOne({ customerId: customer._id })) ?? new WorkPlan({ customerId: customer._id })
  const rest = plan.checks.filter((c) => c.key !== body.key)
  plan.set('checks', body.value ? [...rest, { key: body.key, value: body.value, by: admin.owner ? 'ירין ואורן' : admin.name, at: new Date() }] : rest)
  await plan.save()
  await send(customer, res)
})

// ---------- The P1 task templates (answer 11): one list for the whole portal ----------

async function sendTemplates(res: Response) {
  const { templates, by, at, saved } = await taskTemplates()
  res.json({ templates: templates.map((t) => ({ ...t, measure: TEMPLATE_MEASURE[t.key] })), by, at, saved })
}

workPlanRouter.get('/task-templates', async (_req, res) => {
  await sendTemplates(res)
})

const templateBody = z.object({
  templates: z
    .array(
      z.object({
        key: z.string().refine(isTemplateKey, 'תבנית לא מוכרת'),
        title: z.string().trim().min(2, 'כתבו כותרת').max(160, 'הכותרת ארוכה מדי'),
        result: z.string().trim().max(300, 'התוצאה ארוכה מדי').default(''),
        minutes: z.number().int().min(5).max(240),
        level: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]),
        active: z.boolean(),
        order: z.number().int().min(0).max(100),
      }),
    )
    .max(TEMPLATE_KEYS.length),
})

workPlanRouter.put('/task-templates', async (req, res) => {
  const body = parseBody(templateBody, req, res)
  if (!body) return
  const admin = adminOf(res)
  const keys = new Set(body.templates.map((t) => t.key))
  if (keys.size !== body.templates.length) {
    res.status(400).json({ error: 'כל תבנית מופיעה פעם אחת' })
    return
  }
  await TaskTemplates.updateOne({ key: 'main' }, { $set: { templates: body.templates, by: admin.owner ? 'ירין ואורן' : admin.name }, $setOnInsert: { key: 'main' } }, { upsert: true })
  await sendTemplates(res)
})

/** Back to the wording in the code. */
workPlanRouter.delete('/task-templates', async (_req, res) => {
  await TaskTemplates.deleteOne({ key: 'main' })
  res.json({ templates: DEFAULT_TEMPLATES.map((t) => ({ ...t, measure: TEMPLATE_MEASURE[t.key] })), by: '', at: null, saved: false })
})

const levelBody = z.object({
  /** The id of the line in the customer's list (lesson:…, follow:…, meeting:…, business:…). */
  key: z.string().trim().min(3).max(120),
  /** null: back to the level that the rules give. */
  level: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]).nullable(),
})

/** Yarin and Oran set the level of importance of one task by hand (or give it back to the rules). */
workPlanRouter.put('/customers/:id/task-level', async (req, res) => {
  const body = parseBody(levelBody, req, res)
  if (!body) return
  const customer = await findCustomer(req.params.id, res)
  if (!customer) return
  const admin = adminOf(res)
  const [kind, id, subId] = body.key.split(':')

  if (kind === 'follow' && id && isValidObjectId(id)) {
    // A personal task keeps its level on itself.
    const task = await FollowTask.findOne({ _id: id, customerId: customer._id })
    if (!task) {
      res.status(404).json({ error: 'המשימה לא נמצאה' })
      return
    }
    task.level = body.level
    await task.save()
    await mirrorToMeeting(task)
  } else if (kind === 'meeting' && id && subId && isValidObjectId(id)) {
    const updated = await AdiMeeting.updateOne({ _id: id, customerId: customer._id, 'tasks._id': subId }, { $set: { 'tasks.$.level': body.level } })
    if (updated.matchedCount === 0) {
      res.status(404).json({ error: 'המשימה לא נמצאה' })
      return
    }
  } else {
    // A lesson or the running work of the business: the level is kept in the customer's work plan.
    const plan = (await WorkPlan.findOne({ customerId: customer._id })) ?? new WorkPlan({ customerId: customer._id })
    const rest = plan.levels.filter((l) => l.key !== body.key)
    plan.set('levels', (body.level ? [...rest, { key: body.key, level: body.level, by: admin.owner ? 'ירין ואורן' : admin.name, at: new Date() }] : rest).slice(-MAX_LEVELS))
    await plan.save()
  }
  await send(customer, res)
})
