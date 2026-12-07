import { Router } from 'express'
import { isValidObjectId, Types } from 'mongoose'
import { z } from 'zod'
import { sendFromTeam } from '../../adi/engine.ts'
import { aiEnabled } from '../../ai/claude.ts'
import { adminOf } from '../../auth/admin.ts'
import { dueAt, openItems, OWNER_HE, ownerOfAdmin, runUpdate, updateView } from '../../coachUpdate.ts'
import { parseBody } from '../../http.ts'
import { ADI_LEVELS, AdiThread, AdiTicket } from '../../models/Adi.ts'
import { CoachUpdate } from '../../models/CoachUpdate.ts'
import { Customer, setTaskStatus } from '../../models/Customer.ts'
import { FollowTask, MAX_FOLLOW_TASKS, syncHolds } from '../../models/FollowTask.ts'
import { Plan } from '../../models/Plan.ts'
import { TeamTask } from '../../models/TeamTask.ts'
import { israelTime } from '../../whatsapp/notify.ts'
import { whatsappConfigured } from '../../whatsapp/greenApi.ts'

// The quick update from the mentor (Yarin, 2026-12-07; see models/CoachUpdate.ts and coachUpdate.ts):
// write or dictate → the AI's draft → the mentor edits and approves once → every place gets it.

export const coachUpdatesRouter = Router()

const DAY = 86_400_000
const owner = z.enum(['yarin', 'oren', 'both'])
const ids = z.array(z.string().refine(isValidObjectId)).max(40).default([])
const day = z.union([z.literal(''), z.string().regex(/^\d{4}-\d{2}-\d{2}$/)]).default('')

const approveBody = z.object({
  headline: z.string().trim().max(200).default(''),
  snapshot: z.string().trim().max(1500).default(''),
  outside: z.array(z.string().trim().max(300)).max(10).default([]),
  planDone: ids,
  planStarted: ids,
  followDone: ids,
  tasks: z.array(z.object({ text: z.string().trim().max(200), due: day })).max(10).default([]),
  focus: z.string().trim().max(600).default(''),
  needsUs: z.array(z.object({ text: z.string().trim().max(200), owner, due: day })).max(8).default([]),
  adiGuidance: z.string().trim().max(1000).default(''),
  status: z.enum([...ADI_LEVELS, '']).default(''),
  statusReason: z.string().trim().max(400).default(''),
  closeTickets: ids,
  closeBlocks: ids,
  whatsapp: z.string().trim().max(2000).default(''),
  /** Send the WhatsApp summary to the customer now (off unless the mentor turns it on). */
  send: z.boolean().default(false),
})

const dayMonth = (d: Date) => {
  const [, m, dd] = israelTime(d).date.split('-')
  return `${Number(dd)}.${Number(m)}`
}

async function customerOf(id: string) {
  return isValidObjectId(id) ? Customer.findById(id) : null
}

/** The update being written or waiting for approval, the last approved ones, and the open items to tick. */
coachUpdatesRouter.get('/customers/:id/coach-updates', async (req, res) => {
  const customer = await customerOf(req.params.id)
  if (!customer) {
    res.status(404).json({ error: 'הלקוח לא נמצא' })
    return
  }
  const [pending, approved, options] = await Promise.all([
    CoachUpdate.findOne({ customerId: customer._id, status: { $in: ['writing', 'ready', 'failed'] }, createdAt: { $gt: new Date(Date.now() - 3 * DAY) } }).sort({ createdAt: -1 }),
    CoachUpdate.find({ customerId: customer._id, status: 'approved' }).sort({ approvedAt: -1 }).limit(5),
    openItems(customer),
  ])
  res.json({
    ai: aiEnabled,
    whatsapp: whatsappConfigured && Boolean(customer.phone) && customer.whatsapp !== false,
    pending: pending ? updateView(pending) : null,
    approved: approved.map(updateView),
    options,
  })
})

coachUpdatesRouter.get('/coach-updates/:uid', async (req, res) => {
  const u = isValidObjectId(req.params.uid) ? await CoachUpdate.findById(req.params.uid) : null
  if (!u) {
    res.status(404).json({ error: 'העדכון לא נמצא' })
    return
  }
  res.json({ update: updateView(u) })
})

coachUpdatesRouter.post('/customers/:id/coach-updates', async (req, res) => {
  const body = parseBody(z.object({ text: z.string().trim().min(15, 'כתבו עוד קצת: מה היה בשיחה?').max(8000, 'הטקסט ארוך מדי'), source: z.enum(['text', 'voice']).default('text') }), req, res)
  if (!body) return
  const customer = await customerOf(req.params.id)
  if (!customer) {
    res.status(404).json({ error: 'הלקוח לא נמצא' })
    return
  }
  if (!aiEnabled) {
    res.status(503).json({ error: 'ה-AI לא מחובר בשרת הזה.' })
    return
  }
  const admin = adminOf(res)
  // A draft that waits is replaced: the newest text is the truth.
  await CoachUpdate.updateMany({ customerId: customer._id, status: { $in: ['ready', 'failed'] } }, { $set: { status: 'discarded' } })
  const u = await CoachUpdate.create({ customerId: customer._id, by: admin.name, owner: ownerOfAdmin(admin.name), source: body.source, input: body.text, status: 'writing' })
  void runUpdate(u.id as string)
  res.status(202).json({ update: updateView(u) })
})

coachUpdatesRouter.post('/coach-updates/:uid/discard', async (req, res) => {
  const u = isValidObjectId(req.params.uid) ? await CoachUpdate.findOneAndUpdate({ _id: req.params.uid, status: { $in: ['writing', 'ready', 'failed'] } }, { $set: { status: 'discarded' } }, { new: true }) : null
  if (!u) {
    res.status(404).json({ error: 'העדכון לא נמצא' })
    return
  }
  res.json({ ok: true })
})

coachUpdatesRouter.post('/coach-updates/:uid/approve', async (req, res) => {
  const body = parseBody(approveBody, req, res)
  if (!body) return
  // Only once: a second click (or a second admin) finds it approved already.
  const u = isValidObjectId(req.params.uid) ? await CoachUpdate.findOneAndUpdate({ _id: req.params.uid, status: 'ready' }, { $set: { status: 'approved' } }, { new: true }) : null
  if (!u) {
    res.status(409).json({ error: 'העדכון כבר אושר או בוטל. רעננו את הדף.' })
    return
  }
  const customer = await Customer.findById(u.customerId)
  if (!customer) {
    res.status(404).json({ error: 'הלקוח לא נמצא' })
    return
  }
  const admin = adminOf(res)
  const by = admin.owner ? 'ירין ואורן' : admin.name
  const now = new Date()
  const done: string[] = []
  const tasks = body.tasks.filter((t) => t.text)
  const needsUs = body.needsUs.filter((n) => n.text)

  // 1. Adi: the status (pinned for ten days), the guidance, and what she must not ask again.
  const thread = (await AdiThread.findOne({ customerId: customer._id })) ?? new AdiThread({ customerId: customer._id })
  if (body.status) {
    thread.status = body.status
    thread.statusReason = body.statusReason || body.headline
    thread.statusAt = now
    thread.statusPinnedUntil = new Date(now.getTime() + 10 * DAY)
    done.push('הסטטוס עודכן')
  }
  thread.set('coach', { at: now, by, headline: body.headline, snapshot: body.snapshot, outside: body.outside.filter(Boolean), focus: body.focus, guidance: body.adiGuidance, tasks: tasks.map((t) => (t.due ? `${t.text} (עד ${t.due})` : t.text)) })
  let blocks = 0
  for (const b of thread.blocks) {
    if (!b.resolvedAt && body.closeBlocks.includes(String(b._id))) {
      b.resolvedAt = now
      blocks++
    }
  }
  await thread.save()
  if (body.adiGuidance) done.push('עדי קיבלה הנחיה חדשה')
  if (blocks) done.push(blocks === 1 ? 'משימה תקועה אחת סומנה כפתורה' : `${blocks} משימות תקועות סומנו כפתורות`)

  // 2. Adi's alerts that the talk answered: handled, and no "did you get an answer?" check (the mentor talked to them).
  if (body.closeTickets.length) {
    const r = await AdiTicket.updateMany(
      { _id: { $in: body.closeTickets.map((id) => new Types.ObjectId(id)) }, customerId: customer._id, status: 'open' },
      { $set: { status: 'done', doneAt: now, doneBy: by, followUpAt: null, confirmedAt: now } },
    )
    if (r.modifiedCount) done.push(r.modifiedCount === 1 ? 'התראה אחת של עדי נסגרה' : `${r.modifiedCount} התראות של עדי נסגרו`)
  }

  // 3. The path: tasks done or started outside the portal.
  const planIds = new Set<string>()
  if (customer.planId) {
    const plan = await Plan.findById(customer.planId).select('chapters._id chapters.tasks._id')
    for (const ch of plan?.chapters ?? []) for (const t of ch.tasks) planIds.add(t._id.toString())
  }
  const planDone = body.planDone.filter((id) => planIds.has(id))
  const planStarted = body.planStarted.filter((id) => planIds.has(id) && !planDone.includes(id))
  for (const id of planDone) setTaskStatus(customer, id, 'completed')
  for (const id of planStarted) {
    const p = customer.taskProgress.find((x) => x.taskId.toString() === id)
    if (!p?.completedAt) setTaskStatus(customer, id, 'started')
  }
  if (planDone.length || planStarted.length) {
    await customer.save()
    if (planDone.length) done.push(planDone.length === 1 ? 'משימה אחת במסלול סומנה כבוצעה' : `${planDone.length} משימות במסלול סומנו כבוצעו`)
    if (planStarted.length) done.push(planStarted.length === 1 ? 'משימה אחת במסלול סומנה בתהליך' : `${planStarted.length} משימות במסלול סומנו בתהליך`)
  }

  // 4. Follow-up tasks: done ones close; new ones are given (they show to the customer, and Adi follows them).
  if (body.followDone.length) {
    const r = await FollowTask.updateMany(
      { _id: { $in: body.followDone.map((id) => new Types.ObjectId(id)) }, customerId: customer._id, status: { $in: ['open', 'returned', 'submitted'] } },
      { $set: { status: 'done', doneAt: now } },
    )
    if (r.modifiedCount) {
      await syncHolds(customer._id)
      done.push(r.modifiedCount === 1 ? 'משימת המשך אחת נסגרה' : `${r.modifiedCount} משימות המשך נסגרו`)
    }
  }
  const room = MAX_FOLLOW_TASKS - (await FollowTask.countDocuments({ customerId: customer._id }))
  const sourceTitle = `העדכון של ${by} ב-${dayMonth(now)}`
  const given = tasks.slice(0, Math.max(0, room))
  if (given.length) {
    await FollowTask.insertMany(given.map((t) => ({ customerId: customer._id, title: t.text, dueAt: dueAt(t.due), source: 'manual', sourceTitle, by, byId: admin.id })))
    done.push(given.length === 1 ? 'משימה חדשה ניתנה ללקוח' : `${given.length} משימות חדשות ניתנו ללקוח`)
  }

  // 5. What waits for the team.
  if (needsUs.length) {
    await TeamTask.insertMany(needsUs.map((n) => ({ customerId: customer._id, title: n.text, note: sourceTitle, owner: n.owner, dueAt: n.due ? dueAt(n.due) : null, createdBy: by, createdById: admin.id })))
    done.push(needsUs.length === 1 ? `משימת צוות אחת (${OWNER_HE[needsUs[0]!.owner]})` : `${needsUs.length} משימות צוות`)
  }

  // 6. The WhatsApp summary: only when the mentor asked for it.
  let sent = false
  if (body.send && body.whatsapp) {
    if (!whatsappConfigured || !customer.phone) done.push('הסיכום לא נשלח: וואטסאפ לא מחובר ללקוח הזה')
    else {
      sent = await sendFromTeam(customer, body.whatsapp, by === 'ירין ואורן' ? '' : by).catch(() => false)
      done.push(sent ? 'הסיכום נשלח ללקוח בוואטסאפ' : 'הסיכום לא נשלח (עדי במצב חזרה או שהשליחה נכשלה)')
    }
  }

  const { send: _send, ...approved } = body
  u.set('approved', { ...approved, planDone, planStarted, tasks: given.map((t) => ({ text: t.text, due: t.due })), needsUs: needsUs.map((n) => ({ text: n.text, owner: n.owner })) })
  u.approvedAt = now
  u.approvedBy = by
  u.sent = sent
  u.done = done
  await u.save()
  res.json({ update: updateView(u) })
})
