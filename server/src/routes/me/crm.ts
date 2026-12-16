import { Router, type Response } from 'express'
import { isValidObjectId, type Types } from 'mongoose'
import { z } from 'zod'
import { israelDay, stepDays } from '../../game/crm.ts'
import { parseBody } from '../../http.ts'
import { changedKeys, dropEdits, markEdits } from '../../auth/teamEdit.ts'
import {
  CRM_HEATS,
  CRM_LOG_KINDS,
  CRM_LOST_REASONS,
  CRM_OPEN_STATUSES,
  CRM_SOURCES,
  CRM_STATUSES,
  CrmLead,
  MAX_CRM_LEADS,
  MAX_CRM_LOG,
  MAX_CRM_PAYMENTS,
  FinanceSheet,
  MAX_MONTH_MONEY,
  SalesPlan,
  toCrmLeadView,
  type CrmLeadDoc,
  type CrmStatus,
} from '../../models/Business.ts'
import { ContentItem } from '../../models/Content.ts'
import { customerOf } from './shared.ts'

// The customer's CRM: the people who asked about their business, from the first message to a closed deal.
// Every lead belongs to the signed-in customer; a lead of someone else answers "not found".
// Phone numbers are private: they are never written to the logs.
export const crmRouter = Router()

const DAY = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/

const fields = {
  name: z.string().trim().min(1, 'מה השם?').max(80, 'השם ארוך מדי'),
  phone: z
    .string()
    .trim()
    .max(30, 'המספר ארוך מדי')
    .regex(/^[\d\s+()\-.]*$/, 'רק ספרות, רווחים, + ו־-'),
  source: z.enum(CRM_SOURCES),
  want: z.string().trim().max(300, 'עד 300 תווים'),
  value: z.number().min(0, 'הסכום לא יכול להיות שלילי').max(MAX_MONTH_MONEY, 'יותר מ־5 מיליון ₪? בדקו שאין אפס מיותר').nullable(),
  status: z.enum(CRM_STATUSES),
  heat: z
    .number()
    .int()
    .refine((n) => (CRM_HEATS as readonly number[]).includes(n), 'רמת חום מ־1 עד 4')
    .nullable(),
  stuck: z.string().trim().max(200, 'עד 200 תווים'),
  optOut: z.boolean(),
  followUpOn: z.string().regex(DAY, 'תאריך לא תקין').nullable(),
  notes: z.string().trim().max(2000, 'עד 2000 תווים'),
  receivedOn: z.string().regex(DAY, 'תאריך לא תקין'),
  lostReason: z.enum(CRM_LOST_REASONS).nullable(),
  /** The content item that brought the lead (one of the customer's own). */
  contentId: z.string().regex(/^[a-f\d]{24}$/i, 'התוכן לא נמצא').nullable(),
}

const createSchema = z.object({
  ...fields,
  phone: fields.phone.default(''),
  source: fields.source.default('other'),
  want: fields.want.default(''),
  value: fields.value.default(null),
  status: fields.status.default('new'),
  heat: fields.heat.default(null),
  stuck: fields.stuck.default(''),
  optOut: fields.optOut.default(false),
  followUpOn: fields.followUpOn.default(null),
  notes: fields.notes.default(''),
  receivedOn: fields.receivedOn.optional(),
  lostReason: fields.lostReason.default(null),
  contentId: fields.contentId.default(null),
})

const updateSchema = z
  .object({
    ...fields,
    /** A board drop: the lead goes to the top of its column. */
    toTop: z.boolean(),
    /** The customer followed up today (the list for today): a follow-up goes into the log. */
    followedUp: z.boolean(),
  })
  .partial()

/** The last 9 digits of a phone number: a local number (with 0) and the same number with the country code are the same person. */
function phoneKey(phone: string): string | null {
  const digits = phone.replace(/\D/g, '')
  return digits.length >= 7 ? digits.slice(-9) : null
}

/**
 * No double leads (Yarin, 7 Dec): a new contact with a phone number that is already in the CRM belongs to the card
 * that exists. Answers 409 with the id of that card, so the page opens it.
 */
async function duplicateOf(customerId: Types.ObjectId, phone: string, except: string | null, res: Response): Promise<boolean> {
  const key = phoneKey(phone)
  if (!key) return false
  const others = await CrmLead.find({ customerId, phone: { $ne: '' }, ...(except ? { _id: { $ne: except } } : {}) }, { name: 1, phone: 1 }).limit(MAX_CRM_LEADS)
  const same = others.find((o) => phoneKey(o.phone) === key)
  if (!same) return false
  res.status(409).json({ error: `המספר הזה כבר שמור אצלכם, בכרטיס של ${same.name}. רשמו את הפנייה בכרטיס הקיים.`, duplicateId: same.id as string })
  return true
}

// A write answers at once and says only whether the numbers of the funnel changed (`funnel: true`).
// The full game summary is slow to build, so the page asks for it once, after the last of a few quick moves.

/** A lead can point only at the customer's own content. Answers 400 for any other id. */
async function foreignContent(customerId: Types.ObjectId, contentId: string | null | undefined, res: Response): Promise<boolean> {
  if (!contentId || (await ContentItem.exists({ _id: contentId, customerId }))) return false
  res.status(400).json({ error: 'התוכן הזה לא נמצא בלוח התוכן שלכם', fields: { contentId: 'התוכן הזה לא נמצא בלוח התוכן שלכם' } })
  return true
}

/** The content items a lead can point at, newest first: what the lead's card offers as "came from this post". */
const MAX_CONTENT_CHOICES = 300
async function contentChoices(customerId: Types.ObjectId) {
  const items = await ContentItem.find({ customerId }, { title: 1, publishOn: 1, platform: 1, stage: 1 }).sort({ publishOn: -1, createdAt: -1 }).limit(MAX_CONTENT_CHOICES).lean()
  return items.map((i) => ({ id: String(i._id), title: i.title, publishOn: i.publishOn ?? null, platform: i.platform, published: i.stage === 'published' }))
}

async function findLead(id: string, res: Response): Promise<CrmLeadDoc | null> {
  const lead = isValidObjectId(id) ? await CrmLead.findOne({ _id: id, customerId: customerOf(res)._id }) : null
  if (!lead) res.status(404).json({ error: 'הפנייה לא נמצאה' })
  return lead
}

async function topRank(customerId: Types.ObjectId, status: CrmStatus): Promise<number> {
  const first = await CrmLead.findOne({ customerId, status }, { rank: 1 }).sort({ rank: 1 })
  return (first?.rank ?? 0) - 1
}

type PlanDoc = { income: number; deal: number; closeRate: number; callRate: number; weeks: number; updatedAt?: Date }
const planView = (p: PlanDoc | null) =>
  p ? { income: p.income, deal: p.deal, closeRate: p.closeRate, callRate: p.callRate, weeks: p.weeks, savedAt: p.updatedAt ?? null } : null

/** The income goal of the money page for a month: the newest one set in it or before it (zero means none). */
function financeGoal(goals: Map<string, number> | undefined, month: string): number | null {
  let key = ''
  for (const m of goals?.keys() ?? []) if (m <= month && m > key) key = m
  const goal = key ? goals!.get(key) : undefined
  return typeof goal === 'number' && goal > 0 ? goal : null
}

crmRouter.get('/crm', async (_req, res) => {
  const customerId = customerOf(res)._id
  const today = israelDay()
  const [leads, plan, sheet, content] = await Promise.all([
    CrmLead.find({ customerId }).sort({ rank: 1, createdAt: -1 }).limit(MAX_CRM_LEADS),
    SalesPlan.findOne({ customerId }).lean(),
    FinanceSheet.findOne({ customerId }, { goals: 1 }),
    contentChoices(customerId),
  ])
  res.json({ leads: leads.map(toCrmLeadView), today, max: MAX_CRM_LEADS, plan: planView(plan), financeGoal: financeGoal(sheet?.goals, today.slice(0, 7)), content })
})

// The conversion calculator: the customer saves the goal and the numbers behind it. Whole numbers only.
const whole = (min: number, max: number) =>
  z
    .number({ error: 'כתבו מספר' })
    .int('מספר שלם בלבד')
    .min(min, `לפחות ${min.toLocaleString('en-US')}`)
    .max(max, `עד ${max.toLocaleString('en-US')}`)
const planInput = z.object({
  income: whole(1, MAX_MONTH_MONEY),
  deal: whole(1, MAX_MONTH_MONEY),
  closeRate: whole(1, 100),
  callRate: whole(1, 100),
  weeks: whole(1, 5),
})

crmRouter.put('/crm/plan', async (req, res) => {
  const body = parseBody(planInput, req, res)
  if (!body) return
  const customerId = customerOf(res)._id
  const plan = await SalesPlan.findOneAndUpdate({ customerId }, { $set: body }, { upsert: true, returnDocument: 'after', runValidators: true }).lean()
  res.json({ plan: planView(plan) })
})

crmRouter.delete('/crm/plan', async (_req, res) => {
  await SalesPlan.deleteOne({ customerId: customerOf(res)._id })
  res.json({ plan: null })
})

crmRouter.post('/crm', async (req, res) => {
  const body = parseBody(createSchema, req, res)
  if (!body) return
  const customer = customerOf(res)
  if ((await CrmLead.countDocuments({ customerId: customer._id })) >= MAX_CRM_LEADS) {
    res.status(400).json({ error: `אפשר לשמור עד ${MAX_CRM_LEADS.toLocaleString('en-US')} פניות. מחקו פניות ישנות כדי להוסיף חדשות.` })
    return
  }
  if (await duplicateOf(customer._id, body.phone, null, res)) return
  if (await foreignContent(customer._id, body.contentId, res)) return
  const receivedOn = body.receivedOn ?? israelDay()
  // A lead added after the fact (already in a meeting, already closed) reached its steps on the day it came in.
  const steps = stepDays({ status: 'new', receivedOn, meetingOn: null, wonOn: null, lostOn: null }, body.status, receivedOn)
  const lead = await CrmLead.create({
    ...body,
    ...steps,
    receivedOn,
    lostReason: body.status === 'lost' ? body.lostReason : null,
    followUpOn: body.optOut ? null : body.followUpOn,
    customerId: customer._id,
    rank: await topRank(customer._id, body.status),
  })
  await markEdits(customer._id, [`crm:${lead._id}:name`])
  res.status(201).json({ lead: toCrmLeadView(lead), funnel: true })
})

crmRouter.patch('/crm/:id', async (req, res) => {
  const body = parseBody(updateSchema, req, res)
  if (!body) return
  const lead = await findLead(String(req.params.id), res)
  if (!lead) return
  const { toTop, status, followedUp, ...rest } = body
  if (rest.phone !== undefined && rest.phone !== lead.phone && (await duplicateOf(lead.customerId, rest.phone, lead.id as string, res))) return
  if (rest.contentId && rest.contentId !== String(lead.contentId ?? '') && (await foreignContent(lead.customerId, rest.contentId, res))) return
  const before = JSON.stringify([lead.receivedOn, lead.meetingOn, lead.wonOn, lead.status, lead.value])
  const edited = changedKeys(lead.toObject() as Record<string, unknown>, rest as Record<string, unknown>)
  if (status && status !== lead.status) edited.push('status')
  if (followedUp) edited.push('log')

  lead.set(rest)
  if (followedUp) {
    if (lead.log.length >= MAX_CRM_LOG) lead.log.shift()
    lead.log.push({ kind: 'followup', on: israelDay(), note: '' })
  }
  // Somebody who asked not to get messages leaves the follow-up list.
  if (lead.optOut) lead.followUpOn = null
  if (status && status !== lead.status) {
    lead.set(stepDays({ status: lead.status as CrmStatus, receivedOn: lead.receivedOn, meetingOn: lead.meetingOn ?? null, wonOn: lead.wonOn ?? null, lostOn: lead.lostOn ?? null }, status, israelDay()))
    lead.status = status
  }
  // A reason for no close belongs to a lost lead only.
  if (lead.status !== 'lost') lead.lostReason = null
  // A step cannot come before the lead came in (when the day it came in moves later).
  for (const key of ['meetingOn', 'wonOn', 'lostOn'] as const) {
    const day = lead[key]
    if (day && day < lead.receivedOn) lead[key] = lead.receivedOn
  }
  if (toTop) lead.rank = await topRank(lead.customerId, lead.status as CrmStatus)
  await lead.save()
  const changed = JSON.stringify([lead.receivedOn, lead.meetingOn, lead.wonOn, lead.status, lead.value]) !== before
  await markEdits(lead.customerId, edited.map((f) => `crm:${lead._id}:${f}`))
  res.json({ lead: toCrmLeadView(lead), funnel: changed })
})

// ---------- The log: calls, meetings, messages ----------

const logSchema = z.object({
  kind: z.enum(CRM_LOG_KINDS),
  on: z.string().regex(DAY, 'תאריך לא תקין'),
  note: z.string().trim().max(300, 'עד 300 תווים').default(''),
  /**
   * The next follow-up day, set in the same step (the list for today: "called, back in 3 days"). Null clears it;
   * no key keeps the day that is there. Older pages do not send it.
   */
  next: z.string().regex(DAY, 'תאריך לא תקין').nullable().optional(),
  /** False for a call that nobody answered: it goes into the log but does not move the lead to "talking". */
  advance: z.boolean().default(true),
})

/** A call moves a new lead to "talking"; a meeting moves a new, talking or fit lead to "meeting". Never backwards. */
const STEP_OF_LOG: Record<(typeof CRM_LOG_KINDS)[number], CrmStatus | null> = { call: 'talking', meeting: 'meeting', message: null, followup: null }
const ORDER: CrmStatus[] = CRM_OPEN_STATUSES.slice(0, 4)

crmRouter.post('/crm/:id/log', async (req, res) => {
  const body = parseBody(logSchema, req, res)
  if (!body) return
  const lead = await findLead(String(req.params.id), res)
  if (!lead) return
  if (body.on > israelDay()) {
    res.status(400).json({ error: 'אפשר לרשום רק מה שכבר קרה', fields: { on: 'אפשר לרשום רק מה שכבר קרה' } })
    return
  }
  const { next, advance, ...entry } = body
  if (next && next < israelDay()) {
    res.status(400).json({ error: 'היום הבא לא יכול להיות בעבר', fields: { next: 'היום הבא לא יכול להיות בעבר' } })
    return
  }
  if (lead.log.length >= MAX_CRM_LOG) lead.log.shift()
  lead.log.push(entry)
  // Somebody who asked not to get messages stays off the follow-up list.
  if (next !== undefined) lead.followUpOn = lead.optOut ? null : next
  const step = advance ? STEP_OF_LOG[entry.kind] : null
  const from = lead.status as CrmStatus
  let moved: CrmStatus | null = null
  if (step && ORDER.includes(from) && ORDER.indexOf(step) > ORDER.indexOf(from)) {
    // The step's day is the day of the call or meeting (not before the lead came in).
    const day = entry.on < lead.receivedOn ? lead.receivedOn : entry.on
    lead.set(stepDays({ status: from, receivedOn: lead.receivedOn, meetingOn: lead.meetingOn ?? null, wonOn: lead.wonOn ?? null, lostOn: lead.lostOn ?? null }, step, day))
    lead.status = step
    lead.rank = await topRank(lead.customerId, step)
    moved = step
  }
  await lead.save()
  await markEdits(lead.customerId, [`crm:${lead._id}:log`, ...(moved ? [`crm:${lead._id}:status`] : [])])
  res.status(201).json({ lead: toCrmLeadView(lead), funnel: moved === 'meeting', moved })
})

crmRouter.delete('/crm/:id/log/:entry', async (req, res) => {
  const lead = await findLead(String(req.params.id), res)
  if (!lead) return
  const entry = lead.log.id(String(req.params.entry))
  if (!entry) {
    res.status(404).json({ error: 'הרישום לא נמצא' })
    return
  }
  entry.deleteOne()
  await lead.save()
  res.json({ lead: toCrmLeadView(lead), funnel: false })
})

// ---------- Payments: the money that came in for a deal ----------

const paymentSchema = z.object({
  on: z.string().regex(DAY, 'תאריך לא תקין'),
  amount: z.number().min(1, 'סכום של שקל לפחות').max(MAX_MONTH_MONEY, 'יותר מ־5 מיליון ₪? בדקו שאין אפס מיותר'),
})

crmRouter.post('/crm/:id/payments', async (req, res) => {
  const body = parseBody(paymentSchema, req, res)
  if (!body) return
  const lead = await findLead(String(req.params.id), res)
  if (!lead) return
  if (lead.payments.length >= MAX_CRM_PAYMENTS) {
    res.status(400).json({ error: `אפשר לרשום עד ${MAX_CRM_PAYMENTS} תשלומים לפנייה` })
    return
  }
  if (body.on > israelDay()) {
    res.status(400).json({ error: 'אפשר לרשום רק כסף שכבר נכנס', fields: { on: 'אפשר לרשום רק כסף שכבר נכנס' } })
    return
  }
  lead.payments.push(body)
  await lead.save()
  res.status(201).json({ lead: toCrmLeadView(lead), funnel: false })
})

crmRouter.delete('/crm/:id/payments/:payment', async (req, res) => {
  const lead = await findLead(String(req.params.id), res)
  if (!lead) return
  const payment = lead.payments.id(String(req.params.payment))
  if (!payment) {
    res.status(404).json({ error: 'התשלום לא נמצא' })
    return
  }
  payment.deleteOne()
  await lead.save()
  res.json({ lead: toCrmLeadView(lead), funnel: false })
})

crmRouter.delete('/crm/:id', async (req, res) => {
  const lead = await findLead(String(req.params.id), res)
  if (!lead) return
  await lead.deleteOne()
  await dropEdits(lead.customerId, `crm:${lead._id}:`)
  res.json({ ok: true, funnel: true })
})
