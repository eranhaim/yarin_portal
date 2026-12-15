import { model, Schema, type HydratedDocument, type InferSchemaType } from 'mongoose'
import { signedUrl } from '../storage.ts'
import { levelState, progressSummary, type PlanDoc } from './Plan.ts'

// Status of one task of the assigned plan, for this customer.
// "Started" and "completed" are timestamps; null means "not yet".
const taskProgressSchema = new Schema(
  {
    taskId: { type: Schema.Types.ObjectId, required: true },
    startedAt: { type: Date, default: null },
    completedAt: { type: Date, default: null },
  },
  { _id: false },
)

// The progress lock (PDF tasks 09, 46). A level opens when the level before it is done. Yarin and Oran can open a
// level by hand (work in parallel), mark a lesson as not needed for this customer, and give a required follow-up
// task that holds the next level until they approve it.
const openedChapterSchema = new Schema(
  {
    chapterId: { type: Schema.Types.ObjectId, required: true },
    by: { type: String, default: '' },
    at: { type: Date, default: Date.now },
  },
  { _id: false },
)
const skippedTaskSchema = new Schema(
  {
    taskId: { type: Schema.Types.ObjectId, required: true },
    by: { type: String, default: '' },
    at: { type: Date, default: Date.now },
  },
  { _id: false },
)
/** A copy of the open required follow-up tasks (kept by models/FollowTask.ts), so the level rules stay synchronous. */
const holdSchema = new Schema(
  {
    followTaskId: { type: Schema.Types.ObjectId, required: true },
    chapterId: { type: Schema.Types.ObjectId, required: true },
    title: { type: String, default: '' },
  },
  { _id: false },
)

/** One plan given to the customer. A customer can have several plans (for example the business program and a sales course). */
const assignedPlanSchema = new Schema(
  {
    planId: { type: Schema.Types.ObjectId, ref: 'Plan', required: true },
    assignedAt: { type: Date, default: Date.now },
  },
  { _id: false },
)

const customerSchema = new Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 120 },
    email: { type: String, required: true, trim: true, lowercase: true, unique: true, maxlength: 254 },
    phone: { type: String, trim: true, maxlength: 40, default: '' },
    /** WhatsApp messages from the program (reminders, Yarin and Oren's answers). The customer can turn them off. */
    whatsapp: { type: Boolean, default: true },
    company: { type: String, trim: true, maxlength: 120, default: '' },
    notes: { type: String, trim: true, maxlength: 2000, default: '' },
    // Object key of the avatar image in the storage bucket.
    avatarKey: { type: String, default: null },
    passwordHash: { type: String, required: true, select: false },
    /** A temporary password (made by the server or set by an admin): the customer chooses their own at the next login. */
    mustChangePassword: { type: Boolean, default: false },
    /** How the messages address the customer (Hebrew has two forms). null = not given. */
    gender: { type: String, enum: ['male', 'female', null], default: null },
    active: { type: Boolean, default: true },
    lastLoginAt: { type: Date, default: null },

    // The customer's game character (see game/content.ts, lookSchema). null = the default look.
    look: { type: Schema.Types.Mixed, default: null },
    // Code in the customer's "bring a friend" link.
    // No default: a sparse unique index skips only missing values, and two nulls would collide.
    referralCode: { type: String, index: { unique: true, sparse: true } },

    // The personal route (see game/tracks.ts). The first diagnosis sets it; an admin can change it.
    track: { type: String, default: null },
    stage: { type: String, default: null },
    bottleneck: { type: String, default: null },
    routeBy: { type: String, enum: ['diagnosis', 'admin', null], default: null },
    /** The responsible coach: the admin who gets this customer's hand-overs. Null: all admins (the fallback). */
    coachId: { type: Schema.Types.ObjectId, ref: 'Admin', default: null },

    // planId is the active plan: the one the customer sees now (map, missions, league). plans holds every plan the
    // customer has, the active one included. Progress is kept by task id, so it stays when the active plan changes.
    planId: { type: Schema.Types.ObjectId, ref: 'Plan', default: null, index: true },
    planAssignedAt: { type: Date, default: null },
    plans: { type: [assignedPlanSchema], default: [] },
    taskProgress: { type: [taskProgressSchema], default: [] },
    openedChapters: { type: [openedChapterSchema], default: [] },
    skippedTasks: { type: [skippedTaskSchema], default: [] },
    holds: { type: [holdSchema], default: [] },
  },
  { timestamps: true },
)

export type CustomerDoc = HydratedDocument<InferSchemaType<typeof customerSchema>>

export const Customer = model('Customer', customerSchema)

async function avatarUrl(key: string | null | undefined): Promise<string | null> {
  if (!key) return null
  try {
    return await signedUrl(key)
  } catch {
    return null
  }
}

/** The customer as the customer sees it. */
export async function toCustomerView(c: CustomerDoc) {
  return {
    id: c.id as string,
    name: c.name,
    email: c.email,
    phone: c.phone,
    whatsapp: c.whatsapp !== false,
    company: c.company,
    avatarUrl: await avatarUrl(c.avatarKey),
    mustChangePassword: Boolean(c.mustChangePassword),
  }
}

/** Mongo filter: customers who have this plan (active or not). */
export const hasPlan = (planId: unknown): { $or: Record<string, unknown>[] } => ({ $or: [{ planId }, { 'plans.planId': planId }] })

/** Aggregation stages that count customers for each plan they have (active or not). */
export const COUNT_BY_PLAN = [
  { $project: { ids: { $setUnion: [{ $ifNull: ['$plans.planId', []] }, { $cond: [{ $ifNull: ['$planId', false] }, ['$planId'], []] }] } } },
  { $unwind: '$ids' },
  { $group: { _id: '$ids', count: { $sum: 1 } } },
]

/** Every plan the customer has, the active one first. Customers from before 2026-12-13 have only planId. */
export function assignedPlans(c: CustomerDoc): { planId: string; assignedAt: Date | null }[] {
  const list: { planId: string; assignedAt: Date | null }[] = (c.plans ?? []).map((p) => ({ planId: p.planId.toString(), assignedAt: p.assignedAt ?? null }))
  const active = c.planId?.toString()
  if (active && !list.some((p) => p.planId === active)) list.unshift({ planId: active, assignedAt: c.planAssignedAt ?? null })
  return list.sort((a, b) => Number(b.planId === active) - Number(a.planId === active))
}

/** Gives the customer a plan (if new) and makes it the active one. Progress of all plans stays. */
export function activatePlan(c: CustomerDoc, planId: string): void {
  const list = assignedPlans(c)
  let entry = list.find((p) => p.planId === planId)
  if (!entry) {
    entry = { planId, assignedAt: new Date() }
    list.push(entry)
  }
  c.set('plans', list.map((p) => ({ planId: p.planId, assignedAt: p.assignedAt ?? new Date() })))
  c.set('planId', planId)
  c.planAssignedAt = entry.assignedAt ?? new Date()
}

/** Takes a plan away (null = all of them). The progress stays, so the plan comes back as it was if it is given again. */
export function removePlan(c: CustomerDoc, planId: string | null): void {
  const rest = planId ? assignedPlans(c).filter((p) => p.planId !== planId) : []
  c.set('plans', rest.map((p) => ({ planId: p.planId, assignedAt: p.assignedAt ?? new Date() })))
  if (!planId || c.planId?.toString() === planId) {
    const next = rest[0]
    c.set('planId', next ? next.planId : null)
    c.planAssignedAt = next ? (next.assignedAt ?? new Date()) : null
  }
}

/** The customer as the admin sees it (adds private fields and a plan summary). */
export async function toAdminView(c: CustomerDoc, plan: PlanDoc | null, others: PlanDoc[] = []) {
  return {
    ...(await toCustomerView(c)),
    notes: c.notes,
    gender: c.gender ?? null,
    active: c.active,
    lastLoginAt: c.lastLoginAt,
    createdAt: c.createdAt,
    route: { track: c.track ?? null, stage: c.stage ?? null, bottleneck: c.bottleneck ?? null, by: c.routeBy ?? null },
    coachId: c.coachId ? c.coachId.toString() : null,
    plan: plan ? planSummary(c, plan) : null,
    plans: assignedPlans(c).flatMap((a) => {
      const p = a.planId === plan?.id ? plan : others.find((o) => o.id === a.planId)
      return p ? [{ id: p.id as string, title: p.title, assignedAt: a.assignedAt, active: a.planId === c.planId?.toString(), ...progressSummary(p, c) }] : []
    }),
  }
}

function planSummary(c: CustomerDoc, plan: PlanDoc) {
  const level = levelState(plan, c)
  return {
    id: plan.id as string,
    title: plan.title,
    assignedAt: c.planAssignedAt,
    ...progressSummary(plan, c),
    level: { index: level.index, position: level.position, total: level.total, finished: level.finished, title: level.title },
  }
}

export type TaskStatus = 'not_started' | 'started' | 'completed'

/** Sets one task's status for this customer. A completed task is always also started. */
export function setTaskStatus(c: CustomerDoc, taskId: string, status: TaskStatus): void {
  let entry = c.taskProgress.find((p) => p.taskId.toString() === taskId)
  if (!entry) {
    c.taskProgress.push({ taskId, startedAt: null, completedAt: null })
    entry = c.taskProgress[c.taskProgress.length - 1]!
  }
  const now = new Date()
  if (status === 'not_started') {
    entry.startedAt = null
    entry.completedAt = null
  } else if (status === 'started') {
    entry.startedAt ??= now
    entry.completedAt = null
  } else {
    entry.startedAt ??= now
    entry.completedAt ??= now
  }
}
