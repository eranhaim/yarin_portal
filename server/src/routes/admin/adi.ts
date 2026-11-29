import { Router, type Response } from 'express'
import { isValidObjectId } from 'mongoose'
import { z } from 'zod'
import { aiWorks, sendAiError } from '../../ai/claude.ts'
import { lastActivity } from '../../adi/context.ts'
import { buildReport, compose, inAudience, sendFromTeam, testReply } from '../../adi/engine.ts'
import { adiSettings, ADI_SLOTS, ADI_TEMPLATES, PROFILE, saveAdiSettings, type AdiSettings } from '../../adi/settings.ts'
import { adminOf } from '../../auth/admin.ts'
import { parseBody } from '../../http.ts'
import { AdiMessage, AdiReport, AdiThread, AdiTicket, ADI_LEVELS, type AdiLevel } from '../../models/Adi.ts'
import { Customer, type CustomerDoc } from '../../models/Customer.ts'
import { WhatsAppMessage } from '../../models/WhatsApp.ts'
import { whatsappConfigured } from '../../whatsapp/greenApi.ts'
import { whatsappSettings } from '../../whatsapp/notify.ts'

// Adi for Yarin and Oren: the morning picture of all participants, each participant's conversation and reports,
// the alerts to handle, a test chat, and the settings.
export const adiRouter = Router()

const DAY = 86_400_000

async function findCustomer(id: string, res: Response): Promise<CustomerDoc | null> {
  const customer = isValidObjectId(id) ? await Customer.findById(id) : null
  if (!customer) res.status(404).json({ error: 'הלקוח לא נמצא' })
  return customer
}

/** Before Adi has a conversation, the status follows the activity in the system. */
function baseline(idleDays: number): { status: AdiLevel; reason: string } {
  if (idleDays < 7) return { status: 'green', reason: 'פעיל/ה במערכת (עוד אין שיחה עם עדי)' }
  if (idleDays < 14) return { status: 'yellow', reason: `בלי פעילות במערכת ${idleDays} ימים (עוד אין שיחה עם עדי)` }
  return { status: 'red', reason: `בלי פעילות במערכת ${idleDays} ימים (עוד אין שיחה עם עדי)` }
}

const ticketView = (t: InstanceType<typeof AdiTicket>, name?: string) => ({
  id: t.id as string,
  customerId: t.customerId.toString(),
  customerName: name ?? '',
  kind: t.kind,
  owner: t.owner,
  text: t.text,
  status: t.status,
  createdAt: t.createdAt,
  doneAt: t.doneAt,
  doneBy: t.doneBy,
  confirmedAt: t.confirmedAt,
  followedUpAt: t.followedUpAt,
})

const reportView = (r: InstanceType<typeof AdiReport>) => ({
  id: r.id as string,
  week: r.week,
  status: r.status,
  statusReason: r.statusReason,
  tasks: r.tasks,
  motivation: r.motivation,
  satisfaction: r.satisfaction,
  outreach: r.outreach,
  content: r.content,
  calls: r.calls,
  deals: r.deals,
  revenue: r.revenue,
  achievement: r.achievement,
  blocker: r.blocker,
  actionYarin: r.actionYarin,
  actionOren: r.actionOren,
  recommendation: r.recommendation,
  summary: r.summary,
  createdAt: r.createdAt,
})

// ---------- The morning picture ----------

adiRouter.get('/adi', async (_req, res) => {
  const [settings, whatsapp, customers] = await Promise.all([adiSettings(), whatsappSettings(), Customer.find({ active: true }).sort({ name: 1 })])
  const ids = customers.map((c) => c._id)
  const [threads, tickets, reports] = await Promise.all([
    AdiThread.find({ customerId: { $in: ids } }),
    AdiTicket.find({ status: 'open' }).sort({ createdAt: -1 }).limit(100),
    AdiReport.aggregate<{ _id: unknown; report: InstanceType<typeof AdiReport> }>([
      { $match: { customerId: { $in: ids } } },
      { $sort: { week: -1 } },
      { $group: { _id: '$customerId', report: { $first: '$$ROOT' } } },
    ]),
  ])
  const threadOf = new Map(threads.map((t) => [t.customerId.toString(), t]))
  const reportOf = new Map(reports.map((r) => [String(r._id), r.report]))
  const names = new Map(customers.map((c) => [c.id as string, c.name]))
  const rows = await Promise.all(
    customers.map(async (c) => {
      const thread = threadOf.get(c.id as string)
      const idle = Math.floor((Date.now() - (await lastActivity(c)).getTime()) / DAY)
      const status = thread?.status ? { status: thread.status as AdiLevel, reason: thread.statusReason, by: 'adi' as const } : { ...baseline(idle), by: 'system' as const }
      const report = reportOf.get(c.id as string)
      return {
        id: c.id as string,
        name: c.name,
        company: c.company,
        phone: c.phone,
        status: status.status,
        reason: status.reason,
        statusBy: status.by,
        talking: await inAudience(c, settings),
        paused: Boolean(thread?.paused),
        idleDays: idle,
        lastInboundAt: thread?.lastInboundAt ?? null,
        lastOutboundAt: thread?.lastOutboundAt ?? null,
        openTickets: tickets.filter((t) => t.customerId.equals(c._id)).length,
        report: report ? { week: report.week, tasks: report.tasks, deals: report.deals, revenue: report.revenue, satisfaction: report.satisfaction, blocker: report.blocker } : null,
      }
    }),
  )
  res.json({
    configured: whatsappConfigured,
    whatsappOn: whatsapp.enabled && whatsapp.kinds.adi,
    ai: aiWorks(),
    settings,
    profile: PROFILE,
    customers: rows,
    tickets: tickets.map((t) => ticketView(t, names.get(t.customerId.toString()))),
  })
})

// ---------- Settings ----------

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'שעה בפורמט 10:00')
const slot = z.object({ day: z.number().int().min(0).max(6), time, on: z.boolean() })
const settingsBody = z.object({
  audience: z.enum(['none', 'selected', 'all']),
  selected: z.array(z.string().refine(isValidObjectId)).max(2000),
  slots: z.object(Object.fromEntries(ADI_SLOTS.map((k) => [k, slot])) as Record<(typeof ADI_SLOTS)[number], typeof slot>),
  report: slot,
  noTasksDays: z.number().int().min(2).max(30),
  noReplyDays: z.number().int().min(2).max(30),
  personalize: z.boolean(),
  templates: z.object(Object.fromEntries(ADI_TEMPLATES.map((k) => [k, z.string().trim().min(10, 'הטקסט קצר מדי').max(3000)])) as Record<(typeof ADI_TEMPLATES)[number], z.ZodString>),
})

adiRouter.put('/adi/settings', async (req, res) => {
  const body = parseBody(settingsBody, req, res)
  if (!body) return
  if (!body.templates.welcome.includes('{סיסמה}')) {
    res.status(400).json({ error: 'בהודעת הפתיחה חייב להופיע {סיסמה}', fields: { welcome: 'חייב להופיע {סיסמה}' } })
    return
  }
  await saveAdiSettings(body as AdiSettings)
  res.json({ settings: await adiSettings() })
})

// ---------- One participant ----------

adiRouter.get('/adi/customers/:id', async (req, res) => {
  const customer = await findCustomer(req.params.id, res)
  if (!customer) return
  const [thread, messages, reports, tickets, settings] = await Promise.all([
    AdiThread.findOne({ customerId: customer._id }),
    AdiMessage.find({ customerId: customer._id }).sort({ at: -1 }).limit(150),
    AdiReport.find({ customerId: customer._id }).sort({ week: -1 }).limit(12),
    AdiTicket.find({ customerId: customer._id }).sort({ createdAt: -1 }).limit(30),
    adiSettings(),
  ])
  const keys = messages.flatMap((m) => (m.outboxKey ? [m.outboxKey] : []))
  const outbox = new Map((await WhatsAppMessage.find({ key: { $in: keys } }).select('key status sendAfter error')).map((m) => [m.key, m]))
  res.json({
    talking: await inAudience(customer, settings),
    thread: thread
      ? {
          status: thread.status,
          statusReason: thread.statusReason,
          statusAt: thread.statusAt,
          pinned: Boolean(thread.statusPinnedUntil && thread.statusPinnedUntil > new Date()),
          paused: thread.paused,
          introducedAt: thread.introducedAt,
          notes: thread.notes.map((n) => ({ id: n._id.toString(), text: n.text, at: n.at })),
          commitments: thread.commitments.map((c) => ({ id: c._id.toString(), text: c.text, at: c.at, due: c.due, doneAt: c.doneAt })),
          week: thread.week,
        }
      : null,
    messages: messages.reverse().map((m) => {
      const out = m.outboxKey ? outbox.get(m.outboxKey) : undefined
      return { id: m.id as string, role: m.role, kind: m.kind, text: m.text, media: m.media, by: m.by, at: m.at, delivery: out ? { status: out.status, sendAfter: out.sendAfter, error: out.error } : null }
    }),
    reports: reports.map(reportView),
    tickets: tickets.map((t) => ticketView(t, customer.name)),
  })
})

const threadPatch = z.object({
  paused: z.boolean().optional(),
  /** An admin's status holds for 7 days; null hands it back to Adi. */
  status: z.enum(ADI_LEVELS).nullable().optional(),
  statusReason: z.string().trim().max(400).optional(),
  removeNote: z.string().optional(),
  removeCommitment: z.string().optional(),
  doneCommitment: z.string().optional(),
})

adiRouter.patch('/adi/customers/:id', async (req, res) => {
  const body = parseBody(threadPatch, req, res)
  if (!body) return
  const customer = await findCustomer(req.params.id, res)
  if (!customer) return
  const thread = (await AdiThread.findOneAndUpdate({ customerId: customer._id }, { $setOnInsert: { customerId: customer._id } }, { upsert: true, returnDocument: 'after' }))!
  if (body.paused !== undefined) thread.paused = body.paused
  if (body.status !== undefined) {
    if (body.status === null) thread.statusPinnedUntil = null
    else {
      thread.status = body.status
      thread.statusReason = body.statusReason || `נקבע על ידי ${adminOf(res).name}`
      thread.statusAt = new Date()
      thread.statusPinnedUntil = new Date(Date.now() + 7 * DAY)
    }
  }
  if (body.removeNote) thread.notes.pull({ _id: body.removeNote })
  if (body.removeCommitment) thread.commitments.pull({ _id: body.removeCommitment })
  if (body.doneCommitment) {
    const item = thread.commitments.id(body.doneCommitment)
    if (item) item.doneAt = item.doneAt ? null : new Date()
  }
  await thread.save()
  res.json({ ok: true })
})

/** Yarin or Oren write to the participant on WhatsApp (from Adi's number, signed with their name). */
adiRouter.post('/adi/customers/:id/send', async (req, res) => {
  const body = parseBody(z.object({ text: z.string().trim().min(1, 'כתבו הודעה').max(3000) }), req, res)
  if (!body) return
  const customer = await findCustomer(req.params.id, res)
  if (!customer) return
  if (!whatsappConfigured) {
    res.status(503).json({ error: 'Green API לא מוגדר בשרת' })
    return
  }
  const sent = await sendFromTeam(customer, body.text, adminOf(res).name)
  if (!sent) {
    res.status(409).json({ error: 'ההודעה לא נשלחה: אין ללקוח מספר וואטסאפ תקין, או שההודעות כבויות בדף הוואטסאפ.' })
    return
  }
  res.json({ ok: true })
})

/** The weekly report now (also in the middle of the week). */
adiRouter.post('/adi/customers/:id/report', async (req, res) => {
  const customer = await findCustomer(req.params.id, res)
  if (!customer) return
  try {
    const report = await buildReport(customer, await adiSettings())
    res.json({ report: reportView(report) })
  } catch (err) {
    if (!sendAiError(err, res)) throw err
  }
})

/** How a scheduled message would look for this participant now. Nothing is sent. */
adiRouter.post('/adi/customers/:id/preview', async (req, res) => {
  const body = parseBody(z.object({ kind: z.enum(['weekStart', 'midWeek', 'weekEnd', 'noTasks', 'noReply']) }), req, res)
  if (!body) return
  const customer = await findCustomer(req.params.id, res)
  if (!customer) return
  try {
    const thread = await AdiThread.findOne({ customerId: customer._id })
    res.json({ text: await compose(customer, thread, body.kind, await adiSettings()) })
  } catch (err) {
    if (!sendAiError(err, res)) throw err
  }
})

// ---------- Alerts ----------

adiRouter.patch('/adi/tickets/:id', async (req, res) => {
  const body = parseBody(z.object({ status: z.enum(['open', 'done']) }), req, res)
  if (!body) return
  const ticket = isValidObjectId(req.params.id) ? await AdiTicket.findById(req.params.id) : null
  if (!ticket) {
    res.status(404).json({ error: 'לא נמצא' })
    return
  }
  ticket.status = body.status
  if (body.status === 'done') {
    ticket.doneAt = new Date()
    ticket.doneBy = adminOf(res).name
    // Requests for help get a check the next day: did the participant really get an answer?
    ticket.followUpAt = ['help', 'question', 'technical', 'negative'].includes(ticket.kind) ? new Date(Date.now() + 20 * 3_600_000) : null
  } else {
    ticket.doneAt = null
    ticket.doneBy = ''
    ticket.followUpAt = null
  }
  await ticket.save()
  res.json({ ticket: ticketView(ticket) })
})

// ---------- The test chat ----------

adiRouter.post('/adi/test', async (req, res) => {
  const body = parseBody(
    z.object({
      customerId: z.string().refine(isValidObjectId, 'בחרו לקוח'),
      messages: z.array(z.object({ role: z.enum(['customer', 'adi']), text: z.string().trim().min(1).max(3000) })).min(1).max(40),
    }),
    req,
    res,
  )
  if (!body) return
  const customer = await findCustomer(body.customerId, res)
  if (!customer) return
  try {
    res.json({ result: await testReply(customer, body.messages) })
  } catch (err) {
    if (!sendAiError(err, res)) throw err
  }
})
