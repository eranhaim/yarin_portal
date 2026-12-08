import { Router } from 'express'
import { isValidObjectId } from 'mongoose'
import { z } from 'zod'
import { adminOf } from '../../auth/admin.ts'
import {
  AUDIENCE_FIELDS,
  audienceNow,
  countsOf,
  EXCLUDED,
  mayHaveGot,
  normalizeText,
  perMessageMs,
  PLACEHOLDERS,
  renderFor,
  runBroadcast,
  sendWindow,
  stopBroadcast,
  textHash,
  unknownPlaceholder,
  type SendWindow,
} from '../../broadcast.ts'
import { parseBody } from '../../http.ts'
import { logAction } from '../../models/ActionLog.ts'
import { Broadcast, BROADCAST_MAX, type BroadcastDoc } from '../../models/Broadcast.ts'
import { Customer } from '../../models/Customer.ts'
import { WhatsAppMessage } from '../../models/WhatsApp.ts'
import { whatsappConfigured } from '../../whatsapp/greenApi.ts'
import { flush, notifyAdmins, whatsappSettings } from '../../whatsapp/notify.ts'

// "הודעה לכל המשתתפים": Yarin or Oran write one message, Adi sends it on WhatsApp to every active participant.
// Yarin (2026-12-08): every new automatic message to customers is checked before it goes out, so that no wrong or
// double message is sent. So: a test send to the team first (the same path as the rehearsal of Adi's new
// messages), the real send only with the exact number of participants typed in, one request id per message, and
// only in Adi's hours. Phone numbers and chat ids never leave the server.
export const broadcastsRouter = Router()

const HOUR = 3_600_000
/** A test of the same text, sent to the team in the last hours, opens the real send. */
const TEST_VALID_MS = 12 * HOUR
/** The same words to everyone twice in a day is a mistake. */
const SAME_TEXT_MS = 24 * HOUR
export const HOURS_HE = 'א׳–ה׳ 09:00–20:00, ו׳ 09:00–12:30, לא בשבת'

const when = new Intl.DateTimeFormat('he-IL', { timeZone: 'Asia/Jerusalem', weekday: 'long', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
const testPrefix = (hash: string) => `adi-rehearsal:broadcast-${hash.slice(0, 12)}-`

const text = z
  .string()
  .trim()
  .min(1, 'כתבו את ההודעה')
  .max(BROADCAST_MAX, `עד ${BROADCAST_MAX} תווים`)
  .transform(normalizeText)
const objectId = z.string().refine((id) => isValidObjectId(id), 'מזהה לא תקין')

function windowView(w: SendWindow) {
  return w.open ? { open: true, reason: null, opensAt: null, endsAt: w.endsAt } : { open: false, reason: w.reason, opensAt: w.opensAt, endsAt: w.endsAt }
}

function windowError(w: SendWindow & { open: false }): string {
  const at = when.format(w.opensAt)
  return w.reason === 'quiet'
    ? `עכשיו מחוץ לשעות של עדי (${HOURS_HE}). אפשר לשלוח מ${at}.`
    : `השליחה לכולם לא תסתיים לפני סוף השעות של עדי (${HOURS_HE}). אפשר לשלוח מ${at}, או לבחור פחות משתתפים.`
}

function view(b: BroadcastDoc) {
  return {
    id: b.id as string,
    text: b.text,
    by: b.by,
    status: b.status,
    holdUntil: b.holdUntil,
    note: b.note,
    createdAt: b.createdAt,
    finishedAt: b.finishedAt,
    counts: countsOf(b),
    recipients: b.recipients.map((r) => ({ customerId: r.customerId.toString(), name: r.name, status: r.status, reason: r.reason, at: r.at })),
  }
}

/** Who gets the message now, who does not and why, and whether it can go out. */
broadcastsRouter.get('/broadcasts/recipients', async (_req, res) => {
  const [s, list, open] = await Promise.all([whatsappSettings(), audienceNow(), Broadcast.exists({ open: true })])
  const recipients = list.filter((x) => !x.why).map(({ customer: c }) => ({ id: c.id as string, name: c.name }))
  res.json({
    configured: whatsappConfigured,
    sendOn: s.enabled && s.kinds.adi,
    testOn: s.enabled && s.kinds.adminAdi,
    busy: Boolean(open),
    recipients,
    excluded: list.filter((x) => x.why && x.why !== 'inactive').map(({ customer: c, why }) => ({ id: c.id as string, name: c.name, reason: EXCLUDED[why!] })),
    inactive: list.filter((x) => x.why === 'inactive').length,
    window: windowView(sendWindow(recipients.length)),
    hours: HOURS_HE,
    perMessageMs: perMessageMs(),
    max: BROADCAST_MAX,
    placeholders: PLACEHOLDERS,
  })
})

/** The message as one participant gets it (the same template code as Adi's messages). */
broadcastsRouter.post('/broadcasts/preview', async (req, res) => {
  const body = parseBody(z.object({ text: z.string().max(BROADCAST_MAX * 2).transform(normalizeText), customerId: objectId }), req, res)
  if (!body) return
  const c = await Customer.findById(body.customerId).select(AUDIENCE_FIELDS)
  if (!c) {
    res.status(404).json({ error: 'הלקוח לא נמצא' })
    return
  }
  res.json({ name: c.name, text: renderFor(body.text, c), unknown: unknownPlaceholder(body.text), length: body.text.length })
})

/** A test send: the team gets the message as one participant would see it, and no participant gets anything. */
broadcastsRouter.post('/broadcasts/test', async (req, res) => {
  const body = parseBody(z.object({ text, customerId: objectId }), req, res)
  if (!body) return
  if (!whatsappConfigured) {
    res.status(503).json({ error: 'Green API לא מוגדר בשרת' })
    return
  }
  const unknown = unknownPlaceholder(body.text)
  if (unknown) {
    res.status(400).json({ error: `${unknown} לא מוכר. אפשר להשתמש ב: ${PLACEHOLDERS.join(' ')}` })
    return
  }
  const s = await whatsappSettings()
  if (!s.enabled) {
    res.status(409).json({ error: 'הודעות הוואטסאפ כבויות בעמוד הוואטסאפ.' })
    return
  }
  if (!s.kinds.adminAdi) {
    res.status(409).json({ error: 'כדי לקבל את הבדיקה, הפעילו "עדכונים מעדי" בעמוד הוואטסאפ.' })
    return
  }
  const c = await Customer.findById(body.customerId).select(AUDIENCE_FIELDS)
  if (!c) {
    res.status(404).json({ error: 'הלקוח לא נמצא' })
    return
  }
  const admin = adminOf(res)
  // The rehearsal key of Adi's new messages ("adi-rehearsal:<event>:<customer>"): the log shows it as a rehearsal.
  const key = `${testPrefix(textHash(body.text))}${Date.now().toString(36)}:${c.id as string}`
  const lines = [
    `🧪 עדי | בדיקה: הודעה לכל המשתתפים (${admin.name})`,
    `ההודעה עוד לא נשלחה לאף משתתף. כך היא תיראה אצל ${c.name}:`,
    '',
    renderFor(body.text, c),
  ]
  await notifyAdmins('adminAdi', key, lines.join('\n'), true)
  await flush()
  const records = await WhatsAppMessage.find({ key: { $regex: `^${key}:` } }).select('status error')
  if (records.length === 0) {
    res.status(409).json({ error: 'לא נמצא מספר של הצוות לבדיקה. הוסיפו מספר מנהל בעמוד הוואטסאפ.' })
    return
  }
  const sent = records.filter((r) => r.status === 'sent').length
  if (sent === 0) {
    res.status(502).json({ error: records.find((r) => r.error)?.error || 'הבדיקה לא נשלחה' })
    return
  }
  res.json({ sent })
})

const createSchema = z.object({
  requestId: z.string().regex(/^[A-Za-z0-9-]{8,80}$/, 'מזהה בקשה לא תקין'),
  text,
  customerIds: z.array(objectId).min(1, 'בחרו לפחות משתתף אחד').max(5000),
  confirmCount: z.number().int().min(1),
})

const duplicateOf = (err: unknown): string | null => {
  if (!err || typeof err !== 'object' || (err as { code?: number }).code !== 11000) return null
  return Object.keys((err as { keyPattern?: Record<string, number> }).keyPattern ?? {})[0] ?? 'requestId'
}

/** The real send. Every check is here again, also the ones that the dialog already showed. */
broadcastsRouter.post('/broadcasts', async (req, res) => {
  const body = parseBody(createSchema, req, res)
  if (!body) return
  await Broadcast.init()
  // The same request again (a double click, a retry after a network error): the broadcast that was made.
  const same = await Broadcast.findOne({ requestId: body.requestId })
  if (same) {
    res.status(409).json({ error: 'ההודעה הזאת כבר נוצרה ונשלחת. היא לא תישלח פעם שנייה.', duplicateId: same.id as string, broadcast: view(same) })
    return
  }
  if (!whatsappConfigured) {
    res.status(503).json({ error: 'Green API לא מוגדר בשרת' })
    return
  }
  const s = await whatsappSettings()
  if (!s.enabled || !s.kinds.adi) {
    res.status(409).json({ error: 'הודעות הוואטסאפ של עדי ללקוחות כבויות בעמוד הוואטסאפ.' })
    return
  }
  const unknown = unknownPlaceholder(body.text)
  if (unknown) {
    res.status(400).json({ error: `${unknown} לא מוכר. אפשר להשתמש ב: ${PLACEHOLDERS.join(' ')}` })
    return
  }
  if (await Broadcast.exists({ open: true })) {
    res.status(409).json({ error: 'הודעה אחרת לכל המשתתפים עוד נשלחת. חכו שתסתיים, או עצרו אותה.' })
    return
  }
  const hash = textHash(body.text)
  // The same words again within a day: refused when the earlier one reached (or may have reached) anyone. An earlier
  // one that reached nobody (for example the plan's limit at the first message) can be sent again.
  const earlier = await Broadcast.find({ textHash: hash, createdAt: { $gte: new Date(Date.now() - SAME_TEXT_MS) } }).select('recipients.status recipients.reason')
  if (earlier.some((b) => b.recipients.some(mayHaveGot))) {
    res.status(409).json({ error: 'הנוסח הזה כבר נשלח למשתתפים ב-24 השעות האחרונות. הודעה כפולה לא נשלחת.' })
    return
  }
  const tested = await WhatsAppMessage.exists({
    key: { $regex: `^${testPrefix(hash)}` },
    status: 'sent',
    createdAt: { $gte: new Date(Date.now() - TEST_VALID_MS) },
  })
  if (!tested) {
    res.status(409).json({ error: 'קודם שלחו בדיקה לצוות של הנוסח הזה בדיוק.' })
    return
  }

  // Only participants who may get it now, each once, in the order that the dialog showed.
  const allowed = new Map((await audienceNow()).filter((x) => !x.why).map(({ customer }) => [customer.id as string, customer]))
  const chosen = [...new Set(body.customerIds)].flatMap((id) => (allowed.has(id) ? [allowed.get(id)!] : []))
  if (chosen.length === 0) {
    res.status(409).json({ error: 'אף אחד מהמשתתפים שנבחרו לא יכול לקבל את ההודעה עכשיו.', count: 0 })
    return
  }
  if (chosen.length !== body.confirmCount) {
    res.status(409).json({ error: `רשימת המשתתפים השתנתה: עכשיו ${chosen.length}. בדקו את הרשימה ואשרו שוב.`, count: chosen.length })
    return
  }
  const window = sendWindow(chosen.length)
  if (!window.open) {
    res.status(409).json({ error: windowError(window), window: windowView(window) })
    return
  }

  const admin = adminOf(res)
  let broadcast: BroadcastDoc
  try {
    broadcast = await Broadcast.create({
      requestId: body.requestId,
      text: body.text,
      textHash: hash,
      by: admin.name,
      byId: admin.id,
      recipients: chosen.map((c) => ({ customerId: c._id, name: c.name })),
    })
  } catch (err) {
    const field = duplicateOf(err)
    if (!field) throw err
    const existing = field === 'requestId' ? await Broadcast.findOne({ requestId: body.requestId }) : null
    res.status(409).json({
      error: existing ? 'ההודעה הזאת כבר נוצרה ונשלחת. היא לא תישלח פעם שנייה.' : 'הודעה אחרת לכל המשתתפים עוד נשלחת. חכו שתסתיים, או עצרו אותה.',
      ...(existing ? { duplicateId: existing.id as string, broadcast: view(existing) } : {}),
    })
    return
  }
  await logAction({
    kind: 'broadcast',
    actor: admin.name,
    actorId: admin.id,
    to: `${chosen.length} משתתפים`,
    text: body.text,
    result: 'queued',
    detail: `נשלחת אחת אחת, כ-${Math.round(perMessageMs() / 1000)} שניות בין הודעה להודעה`,
  })
  runBroadcast(broadcast.id as string)
  res.status(201).json({ broadcast: view(broadcast) })
})

broadcastsRouter.get('/broadcasts', async (_req, res) => {
  const list = await Broadcast.find().sort({ createdAt: -1 }).limit(8)
  res.json({ broadcasts: list.map(view) })
})

broadcastsRouter.post('/broadcasts/:id/stop', async (req, res) => {
  const b = isValidObjectId(req.params.id) ? await Broadcast.findById(req.params.id) : null
  if (!b) {
    res.status(404).json({ error: 'ההודעה לא נמצאה' })
    return
  }
  if (b.status === 'sending' || b.status === 'paused') {
    const admin = adminOf(res)
    await stopBroadcast(b, admin.name, admin.id)
  }
  res.json({ broadcast: view((await Broadcast.findById(b._id))!) })
})
