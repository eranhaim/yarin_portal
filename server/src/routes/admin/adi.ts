import { Router, type Response } from 'express'
import { isValidObjectId } from 'mongoose'
import { z } from 'zod'
import { markTested } from '../../ai/adiKnowledge.ts'
import { aiWorks, sendAiError } from '../../ai/claude.ts'
import { lastActivity } from '../../adi/context.ts'
import { buildReport, compose, followTaskCheck, inAudience, israelAt, meetingValues, overdueValues, sendFromTeam, testReply } from '../../adi/engine.ts'
import { adiSettings, ADI_SLOTS, ADI_TEMPLATES, MESSAGE_MODES, PROFILE, saveAdiSettings, type AdiSettings } from '../../adi/settings.ts'
import { adminOf } from '../../auth/admin.ts'
import { parseBody } from '../../http.ts'
import { dropMeetingTasks, openMeetingTask, syncMeetingTasks, teamMarkedMeetingTask } from '../../meetingTasks.ts'
import { logAction } from '../../models/ActionLog.ts'
import { AdiMeeting, AdiMessage, AdiReport, AdiThread, AdiTicket, ADI_LEVELS, type AdiLevel, type AdiMeetingDoc } from '../../models/Adi.ts'
import { AutoDraft } from '../../models/AutoDraft.ts'
import { Customer, type CustomerDoc } from '../../models/Customer.ts'
import { requestGoogleSync } from '../../googleCalendar.ts'
import { FollowTask } from '../../models/FollowTask.ts'
import { WhatsAppMessage } from '../../models/WhatsApp.ts'
import { draftView, LEVEL_HE } from '../../privacy.ts'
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
  if (idleDays < 14) return { status: 'orange', reason: `בלי פעילות במערכת ${idleDays} ימים (עוד אין שיחה עם עדי)` }
  return { status: 'red', reason: `בלי פעילות במערכת ${idleDays} ימים (עוד אין שיחה עם עדי)` }
}

const meetingView = (m: AdiMeetingDoc) => ({
  id: m.id as string,
  at: m.at,
  with: m.with,
  workedOn: m.workedOn,
  problem: m.problem,
  tasks: m.tasks.map((t) => ({ id: t._id.toString(), text: t.text, details: t.details ?? '', level: t.level ?? null, doneAt: t.doneAt, checkedAt: t.checkedAt, followTaskId: t.followTaskId?.toString() ?? null })),
  due: m.due,
  goal: m.goal,
  personal: m.personal,
  decisions: m.decisions,
  recordingUrl: m.recordingUrl,
  shared: m.shared,
  by: m.by,
  createdAt: m.createdAt,
})

const ticketView = (t: InstanceType<typeof AdiTicket>, name?: string) => ({
  id: t.id as string,
  customerId: t.customerId.toString(),
  customerName: name ?? '',
  kind: t.kind,
  owner: t.owner,
  text: t.text,
  context: t.context ?? '',
  recommendation: t.recommendation ?? '',
  source: (t.source ?? 'adi') as 'adi' | 'coach',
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
        lastInboundAt: thread?.lastHeardAt ?? null,
        lastOutboundAt: thread?.lastOutboundAt ?? null,
        nextMeetingAt: thread?.nextMeetingAt && thread.nextMeetingAt.getTime() > Date.now() - 2 * 3_600_000 ? thread.nextMeetingAt : null,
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
  prepTime: time,
  // A page from before the service centre sends no service modes: they stay off.
  modes: z.object({
    prep: z.enum(MESSAGE_MODES),
    overdue: z.enum(MESSAGE_MODES),
    followTask: z.enum(MESSAGE_MODES),
    serviceRemind: z.enum(MESSAGE_MODES).default('off'),
    serviceAdapt: z.enum(MESSAGE_MODES).default('off'),
  }),
  paymentsOwner: z.enum(['yarin', 'oren', 'both']),
  // A page from before the brief sends no value: the brief stays as it was saved.
  brief: z.object({ on: z.boolean(), minutes: z.number().int().min(10).max(120) }).optional(),
  templates: z.object(Object.fromEntries(ADI_TEMPLATES.map((k) => [k, z.string().trim().min(10, 'הטקסט קצר מדי').max(3000)])) as Record<(typeof ADI_TEMPLATES)[number], z.ZodString>),
})

adiRouter.put('/adi/settings', async (req, res) => {
  const body = parseBody(settingsBody, req, res)
  if (!body) return
  if (!body.templates.welcome.includes('{סיסמה}')) {
    res.status(400).json({ error: 'בהודעת הפתיחה חייב להופיע {סיסמה}', fields: { welcome: 'חייב להופיע {סיסמה}' } })
    return
  }
  await saveAdiSettings({ ...body, brief: body.brief ?? (await adiSettings()).brief } as AdiSettings)
  res.json({ settings: await adiSettings() })
})

// ---------- One participant ----------

adiRouter.get('/adi/customers/:id', async (req, res) => {
  const customer = await findCustomer(req.params.id, res)
  if (!customer) return
  const [thread, messages, reports, tickets, settings, meetings, drafts] = await Promise.all([
    AdiThread.findOne({ customerId: customer._id }),
    AdiMessage.find({ customerId: customer._id }).sort({ at: -1 }).limit(150),
    AdiReport.find({ customerId: customer._id }).sort({ week: -1 }).limit(12),
    AdiTicket.find({ customerId: customer._id }).sort({ createdAt: -1 }).limit(30),
    adiSettings(),
    AdiMeeting.find({ customerId: customer._id }).sort({ at: -1 }).limit(30),
    AutoDraft.find({ customerId: customer._id }).sort({ at: -1 }).limit(20),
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
          automation: thread.automation || '',
          introducedAt: thread.introducedAt,
          notes: thread.notes.map((n) => ({ id: n._id.toString(), text: n.text, at: n.at })),
          commitments: thread.commitments.map((c) => ({ id: c._id.toString(), text: c.text, at: c.at, due: c.due, doneAt: c.doneAt })),
          blocks: thread.blocks.map((b) => ({ id: b._id.toString(), task: b.task, reason: b.reason, detail: b.detail, at: b.at, resolvedAt: b.resolvedAt })),
          nextMeetingAt: thread.nextMeetingAt && thread.nextMeetingAt.getTime() > Date.now() - 2 * 3_600_000 ? thread.nextMeetingAt : null,
          nextMeetingWith: thread.nextMeetingWith,
          nextMeetingUrl: thread.meetUrl && thread.meetFor && thread.meetFor.getTime() === thread.nextMeetingAt?.getTime() ? thread.meetUrl : '',
          week: thread.week,
        }
      : null,
    meetings: meetings.map(meetingView),
    messages: messages.reverse().map((m) => {
      const out = m.outboxKey ? outbox.get(m.outboxKey) : undefined
      return { id: m.id as string, role: m.role, kind: m.kind, text: m.text, media: m.media, by: m.by, at: m.at, knowledge: [...m.knowledge], delivery: out ? { status: out.status, sendAfter: out.sendAfter, error: out.error } : null }
    }),
    reports: reports.map(reportView),
    tickets: tickets.map((t) => ticketView(t, customer.name)),
    // Messages that waited for the team (PDF task 67): rehearsals, approvals, and what happened to them.
    drafts: drafts.map((d) => draftView(d, customer.name)),
  })
})

const localTime = z.string().regex(/^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d$/, 'תאריך ושעה')
const localDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'תאריך')
/** YYYY-MM-DDTHH:MM (Israel time) as a moment. */
const fromLocal = (value: string) => israelAt(value.slice(0, 10), Number(value.slice(11, 13)) * 60 + Number(value.slice(14, 16)))

const threadPatch = z.object({
  paused: z.boolean().optional(),
  /** This customer's own automation level (PDF task 67); '' follows the level of everyone. */
  automation: z.enum(['', 'trial', 'approval', 'auto']).optional(),
  /** An admin's status holds for 7 days; null hands it back to Adi. */
  status: z.enum(ADI_LEVELS).nullable().optional(),
  statusReason: z.string().trim().max(400).optional(),
  removeNote: z.string().optional(),
  removeCommitment: z.string().optional(),
  doneCommitment: z.string().optional(),
  /** The next meeting, as YYYY-MM-DDTHH:MM in Israel time; null clears it. */
  nextMeeting: z.object({ at: localTime, with: z.enum(['yarin', 'oren', 'both']) }).nullable().optional(),
  resolveBlock: z.string().optional(),
})

adiRouter.patch('/adi/customers/:id', async (req, res) => {
  const body = parseBody(threadPatch, req, res)
  if (!body) return
  const customer = await findCustomer(req.params.id, res)
  if (!customer) return
  const thread = (await AdiThread.findOneAndUpdate({ customerId: customer._id }, { $setOnInsert: { customerId: customer._id } }, { upsert: true, returnDocument: 'after' }))!
  // A stop or a level change for one customer goes into the action log (PDF task 67).
  const changes: string[] = []
  if (body.paused !== undefined && body.paused !== thread.paused) {
    changes.push(body.paused ? 'עדי נעצרה ללקוח' : 'עדי חזרה לעבוד עם הלקוח')
    thread.paused = body.paused
  }
  if (body.automation !== undefined && body.automation !== (thread.automation || '')) {
    const label = (level: string) => (level ? LEVEL_HE[level as keyof typeof LEVEL_HE] : 'כמו כולם')
    changes.push(`רמת האוטומציה ללקוח: ${label(thread.automation || '')} ← ${label(body.automation)}`)
    thread.automation = body.automation
  }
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
  if (body.resolveBlock) {
    const item = thread.blocks.id(body.resolveBlock)
    if (item) item.resolvedAt = item.resolvedAt ? null : new Date()
  }
  if (body.nextMeeting !== undefined) {
    thread.nextMeetingAt = body.nextMeeting ? fromLocal(body.nextMeeting.at) : null
    thread.nextMeetingWith = body.nextMeeting?.with ?? ''
  }
  await thread.save()
  if (body.nextMeeting !== undefined) requestGoogleSync()
  if (changes.length) {
    const admin = adminOf(res)
    await logAction({ kind: 'privacy', actor: admin.name, actorId: admin.id, customerId: customer._id, to: customer.name, text: changes.join(' · '), result: 'done' })
  }
  res.json({ ok: true })
})

// ---------- Meeting summaries (Yarin's six fields) ----------

const meetingBody = z.object({
  at: localDay,
  with: z.enum(['yarin', 'oren', 'both']),
  workedOn: z.string().trim().max(3000),
  problem: z.string().trim().max(2000),
  // A task is a short title and the full guidance under it (Yarin, 15 Dec: the details have no short limit).
  tasks: z
    .array(
      z.object({
        id: z.string().optional(),
        text: z.string().trim().min(1).max(400, 'הכותרת ארוכה מדי. העבירו את הפירוט לשדה הפירוט'),
        details: z.string().trim().max(60_000, 'הפירוט ארוך מדי').default(''),
        level: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]).nullable().default(null),
      }),
    )
    .max(30),
  due: localDay.or(z.literal('')),
  goal: z.string().trim().max(2000),
  personal: z.string().trim().max(2000),
  decisions: z.string().trim().max(2000).default(''),
  recordingUrl: z
    .string()
    .trim()
    .max(500, 'הקישור ארוך מדי')
    .refine((v) => v === '' || /^https?:\/\/\S+$/i.test(v), 'קישור להקלטה מתחיל ב-https://')
    .default(''),
  /** The customer sees the summary (without the problem and the personal points). */
  shared: z.boolean().default(true),
  /** The next meeting, set together with the summary (optional). */
  nextMeeting: z.object({ at: localTime, with: z.enum(['yarin', 'oren', 'both']) }).nullable().optional(),
})

async function saveMeeting(meeting: AdiMeetingDoc, body: z.infer<typeof meetingBody>, customerId: AdiMeetingDoc['customerId']) {
  const old = new Map(meeting.tasks.map((t) => [t._id.toString(), t]))
  meeting.at = israelAt(body.at, 12 * 60)
  meeting.with = body.with
  meeting.workedOn = body.workedOn
  meeting.problem = body.problem
  meeting.set(
    'tasks',
    body.tasks.map((t) => {
      const before = t.id ? old.get(t.id) : undefined
      return before ? { _id: before._id, text: t.text, details: t.details, level: t.level, doneAt: before.doneAt, checkedAt: before.checkedAt, followTaskId: before.followTaskId } : { text: t.text, details: t.details, level: t.level }
    }),
  )
  // The tasks are due at the end of that day.
  meeting.due = body.due ? israelAt(body.due, 20 * 60) : null
  meeting.goal = body.goal
  meeting.personal = body.personal
  meeting.decisions = body.decisions
  meeting.recordingUrl = body.recordingUrl
  meeting.shared = body.shared
  await meeting.save()
  // Each task of the summary is also a follow-up task in the customer's task centre.
  await syncMeetingTasks(meeting)
  if (body.nextMeeting !== undefined) {
    await AdiThread.updateOne(
      { customerId },
      { $set: { nextMeetingAt: body.nextMeeting ? fromLocal(body.nextMeeting.at) : null, nextMeetingWith: body.nextMeeting?.with ?? '' }, $setOnInsert: { customerId } },
      { upsert: true },
    )
    requestGoogleSync()
  }
}

adiRouter.post('/adi/customers/:id/meetings', async (req, res) => {
  const body = parseBody(meetingBody, req, res)
  if (!body) return
  const customer = await findCustomer(req.params.id, res)
  if (!customer) return
  const meeting = new AdiMeeting({ customerId: customer._id, at: new Date(), by: adminOf(res).name })
  await saveMeeting(meeting, body, customer._id)
  res.status(201).json({ meeting: meetingView(meeting) })
})

async function findMeeting(id: string, res: Response): Promise<AdiMeetingDoc | null> {
  const meeting = isValidObjectId(id) ? await AdiMeeting.findById(id) : null
  if (!meeting) res.status(404).json({ error: 'הסיכום לא נמצא' })
  return meeting
}

adiRouter.put('/adi/meetings/:id', async (req, res) => {
  const body = parseBody(meetingBody, req, res)
  if (!body) return
  const meeting = await findMeeting(req.params.id, res)
  if (!meeting) return
  await saveMeeting(meeting, body, meeting.customerId)
  res.json({ meeting: meetingView(meeting) })
})

adiRouter.patch('/adi/meetings/:id/tasks/:taskId', async (req, res) => {
  const body = parseBody(z.object({ done: z.boolean() }), req, res)
  if (!body) return
  const meeting = await findMeeting(req.params.id, res)
  if (!meeting) return
  const task = meeting.tasks.id(req.params.taskId)
  if (!task) {
    res.status(404).json({ error: 'המשימה לא נמצאה' })
    return
  }
  task.doneAt = body.done ? new Date() : null
  await meeting.save()
  const admin = adminOf(res)
  await teamMarkedMeetingTask(task, body.done, admin.owner ? 'ירין ואורן' : admin.name)
  res.json({ meeting: meetingView(meeting) })
})

/**
 * Opens a task of a summary as a full task of the customer, so that Yarin and Oran can add files to it and check what
 * the customer hands in. The same task is returned on a second call.
 */
adiRouter.post('/adi/meetings/:id/tasks/:taskId/open', async (req, res) => {
  const meeting = await findMeeting(req.params.id, res)
  if (!meeting) return
  const task = await openMeetingTask(meeting, req.params.taskId, { seen: false })
  if (!task) {
    res.status(404).json({ error: 'המשימה לא נמצאה' })
    return
  }
  res.json({ followTaskId: task.id as string })
})

adiRouter.delete('/adi/meetings/:id', async (req, res) => {
  const meeting = await findMeeting(req.params.id, res)
  if (!meeting) return
  await dropMeetingTasks(meeting)
  await meeting.deleteOne()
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
  const body = parseBody(z.object({ kind: z.enum(['weekStart', 'midWeek', 'weekEnd', 'noTasks', 'noReply', 'prep', 'overdue', 'followTask']) }), req, res)
  if (!body) return
  const customer = await findCustomer(req.params.id, res)
  if (!customer) return
  try {
    const thread = await AdiThread.findOne({ customerId: customer._id })
    let extra: Record<string, string> = {}
    if (body.kind === 'prep') extra = meetingValues(thread)
    if (body.kind === 'overdue') {
      const meeting = await AdiMeeting.findOne({ customerId: customer._id }).sort({ at: -1 })
      if (!meeting?.tasks.some((t) => !t.doneAt)) {
        res.status(409).json({ error: 'אין משימות פתוחות בסיכום הפגישה האחרון.' })
        return
      }
      extra = overdueValues(meeting)
    }
    if (body.kind === 'followTask') {
      const tasks = await FollowTask.find({ customerId: customer._id, status: { $in: ['open', 'returned'] }, source: { $ne: 'coach' } }).limit(30)
      const check = followTaskCheck(tasks, {})
      if (!check) {
        res.status(409).json({ error: 'אין משימת המשך באיחור או בתיקון.' })
        return
      }
      extra = check.values
    }
    res.json({ text: await compose(customer, thread, body.kind, await adiSettings(), extra) })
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
      /** draft: the knowledge in the brain now, not yet published to customers (PDF task 59). */
      knowledge: z.enum(['live', 'draft']).default('live'),
    }),
    req,
    res,
  )
  if (!body) return
  const customer = await findCustomer(body.customerId, res)
  if (!customer) return
  try {
    const { out, sources, hash } = await testReply(customer, body.messages, body.knowledge)
    // A draft that Adi answered with may be published (the team saw how she uses it).
    if (body.knowledge === 'draft') await markTested(hash, adminOf(res).name)
    res.json({ result: out, sources, knowledge: body.knowledge })
  } catch (err) {
    if (!sendAiError(err, res)) throw err
  }
})
