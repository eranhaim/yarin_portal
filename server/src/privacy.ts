import type { Types } from 'mongoose'
import { logAction } from './models/ActionLog.ts'
import { AdiMessage, AdiThread, type AdiMessageKind } from './models/Adi.ts'
import { AutoDraft, type AutoDraftDoc, type DraftChannel } from './models/AutoDraft.ts'
import { Customer } from './models/Customer.ts'
import { getSetting, putSetting } from './models/Game.ts'

// Permissions and privacy (PDF task 67): how far the automation may act alone, and which customer data the AI
// coaches and Adi may read. The customer's own screens show only their own data (every /me route reads the
// logged-in customer only), and the team's internal notes never reach a customer or an AI that talks to customers.

/**
 * trial     automatic messages to customers are only kept (the team sees what would have gone out)
 * approval  every automatic message to a customer waits until Yarin or Oran send it, edit it or drop it
 * auto      the messages go out by themselves (the rules against crowded messages still apply)
 */
export const AUTOMATION_LEVELS = ['trial', 'approval', 'auto'] as const
export type AutomationLevel = (typeof AUTOMATION_LEVELS)[number]

/** What the AI may read in the business file, besides the diagnosis and the monthly numbers (always). */
export const AI_SOURCES = ['finance', 'crm', 'history', 'works', 'coachMemory', 'teamNotes'] as const
export type AiSource = (typeof AI_SOURCES)[number]

export type PrivacySettings = { level: AutomationLevel; ai: Record<AiSource, boolean> }

/** "auto" keeps what was live before this setting existed. The internal notes stay with the team unless turned on. */
export const DEFAULT_PRIVACY: PrivacySettings = {
  level: 'auto',
  ai: { finance: true, crm: true, history: true, works: true, coachMemory: true, teamNotes: false },
}

const isLevel = (value: unknown): value is AutomationLevel => AUTOMATION_LEVELS.includes(value as AutomationLevel)

let cache: { at: number; value: PrivacySettings } | null = null

export async function privacySettings(): Promise<PrivacySettings> {
  if (cache && Date.now() - cache.at < 30_000) return cache.value
  const saved = await getSetting<Partial<PrivacySettings>>('privacy', {})
  const ai = { ...DEFAULT_PRIVACY.ai }
  for (const source of AI_SOURCES) if (typeof saved.ai?.[source] === 'boolean') ai[source] = saved.ai[source]
  const value: PrivacySettings = { level: isLevel(saved.level) ? saved.level : DEFAULT_PRIVACY.level, ai }
  cache = { at: Date.now(), value }
  return value
}

export async function savePrivacySettings(value: PrivacySettings): Promise<void> {
  await putSetting('privacy', value)
  cache = null
}

/** The level for one customer: their own level when the team set one, otherwise the level of everyone. */
export async function levelFor(customerId: Types.ObjectId): Promise<AutomationLevel> {
  const thread = await AdiThread.findOne({ customerId }).select('automation').lean()
  if (isLevel(thread?.automation)) return thread.automation
  return (await privacySettings()).level
}

// ---------- Automatic messages that wait ----------

export const LEVEL_HE: Record<AutomationLevel, string> = { trial: 'ניסיון', approval: 'אישור אנושי', auto: 'אוטומטי' }
const CHANNEL_HE: Record<DraftChannel, string> = { adi: 'הודעה של עדי', reminder: 'תזכורת אחרי ימים שקטים', monthly: 'בקשת המספרים של החודש' }
const DAY = 86_400_000

/**
 * Keeps an automatic message that may not go out by itself, once per key. Returns true: for the caller the step is
 * handled (it is marked as done, and the same message is not written again).
 */
export async function holdForApproval(m: {
  customerId: Types.ObjectId
  name: string
  key: string
  channel: DraftChannel
  kind?: string
  text: string
  reply?: boolean
  level: Exclude<AutomationLevel, 'auto'>
}): Promise<true> {
  const state = m.level === 'trial' ? 'rehearsal' : 'pending'
  const kind = m.kind ?? ''
  try {
    const result = await AutoDraft.updateOne(
      { key: m.key },
      { $setOnInsert: { customerId: m.customerId, channel: m.channel, kind, text: m.text.slice(0, 8000), reply: Boolean(m.reply), level: m.level, state, at: new Date() } },
      { upsert: true },
    )
    if (result.upsertedCount === 0) return true
  } catch {
    // Two copies at the same moment: the other one is kept.
    return true
  }
  // A newer message of the same kind makes the older one that still waits stale (an old answer, last week's message).
  if (state === 'pending') {
    await AutoDraft.updateMany(
      { customerId: m.customerId, channel: m.channel, kind, state: 'pending', key: { $ne: m.key } },
      { $set: { state: 'replaced', decidedBy: 'המערכת', decidedAt: new Date() } },
    )
  }
  await logAction({
    kind: 'autoDraft',
    actor: m.channel === 'adi' ? 'עדי' : 'המערכת',
    customerId: m.customerId,
    to: m.name,
    text: m.text,
    result: state === 'rehearsal' ? 'rehearsal' : 'queued',
    detail: state === 'rehearsal' ? `רמת ניסיון: ${CHANNEL_HE[m.channel]} לא נשלחה ללקוח` : `${CHANNEL_HE[m.channel]} מחכה לאישור`,
  })
  return true
}

export type Decision = { ok: true } | { ok: false; status: number; error: string }

/** Yarin or Oran send a waiting message, as it is or with their changes. */
export async function approveDraft(id: string, admin: { name: string; id: string }, edited?: string): Promise<Decision> {
  const draft = await AutoDraft.findById(id)
  if (!draft) return { ok: false, status: 404, error: 'ההודעה לא נמצאה' }
  if (draft.state !== 'pending') return { ok: false, status: 409, error: 'כבר הוחלט על ההודעה הזאת' }
  if (Date.now() - draft.at.getTime() > 7 * DAY) return { ok: false, status: 409, error: 'ההודעה מחכה יותר משבוע, ואין טעם לשלוח אותה עכשיו. אפשר לדחות אותה.' }
  const customer = await Customer.findById(draft.customerId)
  if (!customer?.active) return { ok: false, status: 409, error: 'הלקוח לא פעיל' }
  if (customer.whatsapp === false) return { ok: false, status: 409, error: 'הלקוח ביקש לא לקבל הודעות בוואטסאפ' }
  const text = (edited ?? draft.text).trim()
  if (!text) return { ok: false, status: 400, error: 'ההודעה ריקה' }
  const isEdited = text !== draft.text.trim()
  // Take the decision atomically: two clicks never send twice.
  const claimed = await AutoDraft.updateOne({ _id: draft._id, state: 'pending' }, { $set: { state: 'sent', decidedBy: admin.name, decidedAt: new Date(), text, edited: isEdited } })
  if (claimed.modifiedCount === 0) return { ok: false, status: 409, error: 'כבר הוחלט על ההודעה הזאת' }
  const { enqueue } = await import('./whatsapp/notify.ts')
  const queued = await enqueue({
    key: draft.key,
    kind: draft.channel,
    phone: customer.phone,
    toName: customer.name,
    customerId: customer._id,
    text,
    reply: draft.reply,
  }).catch(() => false)
  if (!queued) {
    await AutoDraft.updateOne({ _id: draft._id }, { $set: { state: 'pending', decidedBy: '', decidedAt: null, text: draft.text, edited: false } })
    return { ok: false, status: 409, error: 'ההודעה לא נכנסה לתור השליחה: הוואטסאפ כבוי או לא מחובר, הסוג הזה כבוי בהגדרות, או שאין ללקוח מספר.' }
  }
  // Only now is it part of Adi's conversation (her counts and her rules see what the customer really got).
  if (draft.channel === 'adi') await AdiMessage.create({ customerId: customer._id, role: 'adi', kind: draft.kind as AdiMessageKind, text, by: admin.name, outboxKey: draft.key })
  await logAction({
    kind: 'autoDraft',
    actor: admin.name,
    actorId: admin.id,
    customerId: customer._id,
    to: customer.name,
    text,
    result: 'done',
    detail: isEdited ? 'אושרה אחרי עריכה ונשלחה' : 'אושרה ונשלחה',
  })
  return { ok: true }
}

/** Yarin or Oran drop a waiting message: it never goes out. */
export async function rejectDraft(id: string, admin: { name: string; id: string }): Promise<Decision> {
  const draft = await AutoDraft.findById(id)
  if (!draft) return { ok: false, status: 404, error: 'ההודעה לא נמצאה' }
  const claimed = await AutoDraft.updateOne({ _id: draft._id, state: 'pending' }, { $set: { state: 'rejected', decidedBy: admin.name, decidedAt: new Date() } })
  if (claimed.modifiedCount === 0) return { ok: false, status: 409, error: 'כבר הוחלט על ההודעה הזאת' }
  const customer = await Customer.findById(draft.customerId).select('name')
  await logAction({
    kind: 'autoDraft',
    actor: admin.name,
    actorId: admin.id,
    customerId: draft.customerId,
    to: customer?.name ?? '',
    text: draft.text,
    result: 'skipped',
    detail: 'נדחתה ולא נשלחה',
  })
  return { ok: true }
}

export const draftView = (d: AutoDraftDoc, name = '') => ({
  id: d.id as string,
  customerId: d.customerId.toString(),
  customerName: name,
  channel: d.channel,
  kind: d.kind,
  text: d.text,
  state: d.state,
  level: d.level,
  at: d.at,
  decidedBy: d.decidedBy,
  decidedAt: d.decidedAt,
  edited: d.edited,
})
