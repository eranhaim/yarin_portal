import { Router, type Response } from 'express'
import { isValidObjectId } from 'mongoose'
import { z } from 'zod'
import { adiSettings } from '../../adi/settings.ts'
import { adminOf } from '../../auth/admin.ts'
import { parseBody } from '../../http.ts'
import { logAction } from '../../models/ActionLog.ts'
import { AdiThread } from '../../models/Adi.ts'
import { AutoDraft, DRAFT_STATES } from '../../models/AutoDraft.ts'
import { Customer } from '../../models/Customer.ts'
import {
  AI_SOURCES,
  approveDraft,
  AUTOMATION_LEVELS,
  draftView,
  LEVEL_HE,
  privacySettings,
  rejectDraft,
  savePrivacySettings,
  type AiSource,
  type Decision,
} from '../../privacy.ts'
import { saveWhatsappSettings, whatsappSettings } from '../../whatsapp/notify.ts'

// The permissions and privacy center (PDF task 67): the automation level (everyone, and one customer), the messages
// that wait for approval, what the AI may read, and one place to stop each automation. Every change goes into the
// action log.
export const privacyRouter = Router()

const AI_HE: Record<AiSource, string> = {
  finance: 'טבלת הכספים',
  crm: 'הלידים ב-CRM',
  history: 'ההיסטוריה שיובאה',
  works: 'העבודות וטפסי העבודה',
  coachMemory: 'הזיכרון של מאמני ה-AI',
  teamNotes: 'הערות פנימיות של הצוות',
}
const AUTOMATIONS = ['all', 'adi', 'reminder', 'monthly'] as const
const AUTOMATION_HE: Record<(typeof AUTOMATIONS)[number], string> = {
  all: 'כל הודעות הוואטסאפ',
  adi: 'ההודעות של עדי',
  reminder: 'תזכורת אחרי ימים שקטים',
  monthly: 'בקשת המספרים של החודש',
}

const who = (res: Response) => {
  const admin = adminOf(res)
  return { name: admin.name, id: admin.id }
}

async function names(ids: string[]): Promise<Map<string, string>> {
  const list = await Customer.find({ _id: { $in: [...new Set(ids)] } }).select('name')
  return new Map(list.map((c) => [c.id as string, c.name]))
}

privacyRouter.get('/privacy', async (_req, res) => {
  const [settings, wa, adi, threads, customers, pending, recent] = await Promise.all([
    privacySettings(),
    whatsappSettings(),
    adiSettings(),
    AdiThread.find({ $or: [{ automation: { $in: AUTOMATION_LEVELS } }, { paused: true }] }).select('customerId automation paused'),
    Customer.find({ active: true }).select('name').sort({ name: 1 }),
    AutoDraft.find({ state: 'pending' }).sort({ at: -1 }).limit(100),
    AutoDraft.find({ state: { $ne: 'pending' } }).sort({ at: -1 }).limit(30),
  ])
  const nameOf = new Map(customers.map((c) => [c.id as string, c.name]))
  const missing = [...threads.map((t) => t.customerId.toString()), ...pending.map((d) => d.customerId.toString()), ...recent.map((d) => d.customerId.toString())].filter(
    (id) => !nameOf.has(id),
  )
  for (const [id, name] of await names(missing)) nameOf.set(id, name)
  res.json({
    settings,
    automations: {
      all: wa.enabled,
      adi: wa.kinds.adi,
      reminder: wa.kinds.reminder,
      monthly: wa.kinds.monthly,
      adiAudience: adi.audience,
    },
    overrides: threads
      .map((t) => ({ customerId: t.customerId.toString(), name: nameOf.get(t.customerId.toString()) ?? 'לקוח שנמחק', automation: t.automation || '', paused: t.paused }))
      .sort((a, b) => a.name.localeCompare(b.name, 'he')),
    customers: customers.map((c) => ({ id: c.id as string, name: c.name })),
    pending: pending.map((d) => draftView(d, nameOf.get(d.customerId.toString()))),
    recent: recent.map((d) => draftView(d, nameOf.get(d.customerId.toString()))),
  })
})

/** Only the number of waiting messages (the badge in the menu). */
privacyRouter.get('/privacy/pending', async (_req, res) => {
  res.json({ pending: await AutoDraft.countDocuments({ state: 'pending' }) })
})

const settingsBody = z.object({
  level: z.enum(AUTOMATION_LEVELS),
  ai: z.object(Object.fromEntries(AI_SOURCES.map((s) => [s, z.boolean()])) as Record<AiSource, z.ZodBoolean>),
})

privacyRouter.put('/privacy', async (req, res) => {
  const body = parseBody(settingsBody, req, res)
  if (!body) return
  const before = await privacySettings()
  await savePrivacySettings(body)
  const changes = [
    ...(before.level !== body.level ? [`רמת האוטומציה: ${LEVEL_HE[before.level]} ← ${LEVEL_HE[body.level]}`] : []),
    ...AI_SOURCES.filter((s) => before.ai[s] !== body.ai[s]).map((s) => `ה-AI ${body.ai[s] ? 'קורא' : 'לא קורא'} את ${AI_HE[s]}`),
  ]
  if (changes.length) await logAction({ kind: 'privacy', actor: who(res).name, actorId: who(res).id, text: changes.join(' · '), result: 'done' })
  res.json({ settings: await privacySettings() })
})

const customerBody = z
  .object({ automation: z.enum(['', 'trial', 'approval', 'auto']).optional(), paused: z.boolean().optional() })
  .refine((b) => b.automation !== undefined || b.paused !== undefined, 'אין מה לשנות')

/** One customer: their own automation level, and whether Adi is stopped for them. */
privacyRouter.put('/privacy/customers/:id', async (req, res) => {
  const body = parseBody(customerBody, req, res)
  if (!body) return
  const customer = isValidObjectId(req.params.id) ? await Customer.findById(req.params.id).select('name') : null
  if (!customer) {
    res.status(404).json({ error: 'הלקוח לא נמצא' })
    return
  }
  const thread = (await AdiThread.findOneAndUpdate({ customerId: customer._id }, { $setOnInsert: { customerId: customer._id } }, { upsert: true, returnDocument: 'after' }))!
  const changes: string[] = []
  if (body.automation !== undefined && body.automation !== (thread.automation || '')) {
    const label = (level: string) => (level ? LEVEL_HE[level as keyof typeof LEVEL_HE] : 'כמו כולם')
    changes.push(`רמת האוטומציה ללקוח: ${label(thread.automation || '')} ← ${label(body.automation)}`)
    thread.automation = body.automation
  }
  if (body.paused !== undefined && body.paused !== thread.paused) {
    changes.push(body.paused ? 'עדי נעצרה ללקוח' : 'עדי חזרה לעבוד עם הלקוח')
    thread.paused = body.paused
  }
  await thread.save()
  if (changes.length) await logAction({ kind: 'privacy', actor: who(res).name, actorId: who(res).id, customerId: customer._id, to: customer.name, text: changes.join(' · '), result: 'done' })
  res.json({ automation: thread.automation || '', paused: thread.paused })
})

const automationBody = z.object({ kind: z.enum(AUTOMATIONS), on: z.boolean() })

/** Stops (or starts again) one automation for everyone. */
privacyRouter.put('/privacy/automations', async (req, res) => {
  const body = parseBody(automationBody, req, res)
  if (!body) return
  const s = await whatsappSettings()
  const before = body.kind === 'all' ? s.enabled : s.kinds[body.kind]
  if (before !== body.on) {
    if (body.kind === 'all') s.enabled = body.on
    else s.kinds[body.kind] = body.on
    await saveWhatsappSettings(s)
    await logAction({ kind: 'privacy', actor: who(res).name, actorId: who(res).id, text: `${AUTOMATION_HE[body.kind]}: ${body.on ? 'הופעלו מחדש' : 'נעצרו'}`, result: 'done' })
  }
  const after = await whatsappSettings()
  res.json({ all: after.enabled, adi: after.kinds.adi, reminder: after.kinds.reminder, monthly: after.kinds.monthly })
})

// ---------- Messages that wait for approval ----------

const draftsQuery = z.object({
  state: z.enum(DRAFT_STATES).optional(),
  customer: z
    .string()
    .refine((id) => isValidObjectId(id))
    .optional(),
})

privacyRouter.get('/privacy/drafts', async (req, res) => {
  const parsed = draftsQuery.safeParse(req.query)
  if (!parsed.success) {
    res.status(400).json({ error: 'סינון לא תקין' })
    return
  }
  const { state, customer } = parsed.data
  const drafts = await AutoDraft.find({ ...(state ? { state } : {}), ...(customer ? { customerId: customer } : {}) })
    .sort({ at: -1 })
    .limit(50)
  const nameOf = await names(drafts.map((d) => d.customerId.toString()))
  res.json({ drafts: drafts.map((d) => draftView(d, nameOf.get(d.customerId.toString()))) })
})

const send = (res: Response, decision: Decision) => {
  if (decision.ok) res.json({ ok: true })
  else res.status(decision.status).json({ error: decision.error })
}

const approveBody = z.object({ text: z.string().trim().min(1, 'ההודעה ריקה').max(4000).optional() })

privacyRouter.post('/privacy/drafts/:id/approve', async (req, res) => {
  const body = parseBody(approveBody, req, res)
  if (!body) return
  if (!isValidObjectId(req.params.id)) {
    res.status(404).json({ error: 'ההודעה לא נמצאה' })
    return
  }
  send(res, await approveDraft(req.params.id, who(res), body.text))
})

privacyRouter.post('/privacy/drafts/:id/reject', async (req, res) => {
  if (!isValidObjectId(req.params.id)) {
    res.status(404).json({ error: 'ההודעה לא נמצאה' })
    return
  }
  send(res, await rejectDraft(req.params.id, who(res)))
})
