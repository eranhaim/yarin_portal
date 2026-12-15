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
import { GOAL_KEYS, MAX_LEVELS, READINESS, WorkPlan } from '../../models/WorkPlan.ts'
import { dayRecords, todayPlan } from '../../tasks/daily.ts'
import { tasksOverview } from '../../tasks/overview.ts'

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
})

workPlanRouter.put('/customers/:id/weekly-goal', async (req, res) => {
  const body = parseBody(goalBody, req, res)
  if (!body) return
  const customer = await findCustomer(req.params.id, res)
  if (!customer) return
  const admin = adminOf(res)
  await WorkPlan.updateOne(
    { customerId: customer._id },
    { $set: { readiness: body.readiness, headline: body.headline, targets: body.targets, goalBy: admin.owner ? 'ירין ואורן' : admin.name, goalAt: new Date() }, $setOnInsert: { customerId: customer._id } },
    { upsert: true },
  )
  await send(customer, res)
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
