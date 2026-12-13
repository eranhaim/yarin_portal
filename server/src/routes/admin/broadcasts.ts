import { randomUUID } from 'node:crypto'
import { Router } from 'express'
import { isValidObjectId } from 'mongoose'
import { z } from 'zod'
import { ffmpegAvailable, toVoiceNote } from '../../ai/media.ts'
import { adminOf } from '../../auth/admin.ts'
import {
  AUDIENCE_FIELDS,
  audienceNow,
  countsOf,
  EXCLUDED,
  mayHaveGot,
  messageHash,
  normalizeText,
  perMessageMs,
  PLACEHOLDERS,
  renderFor,
  runBroadcast,
  sendWindow,
  stopBroadcast,
  unknownPlaceholder,
  withFileLine,
  type SendWindow,
} from '../../broadcast.ts'
import { parseBody } from '../../http.ts'
import { logAction } from '../../models/ActionLog.ts'
import { Broadcast, BROADCAST_MAX, type BroadcastDoc } from '../../models/Broadcast.ts'
import { Customer } from '../../models/Customer.ts'
import { WhatsAppMessage } from '../../models/WhatsApp.ts'
import { deleteObject, headObject, putObject, signedUploadUrl, signedUrl, storageEnabled } from '../../storage.ts'
import { safeFileName } from '../../uploads.ts'
import { CAPTION_MAX, FILE_MAX_BYTES, fileKindOf, fileNameFor } from '../../whatsapp/filePayload.ts'
import { whatsappConfigured } from '../../whatsapp/greenApi.ts'
import { flush, notifyAdmins, whatsappSettings } from '../../whatsapp/notify.ts'
import { storedFileOf, type StoredFile } from '../../whatsapp/sendFile.ts'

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
/** The test's own message to each admin ("<prefix><time>:<customer>:<chat>"), not its "-head" line before a file. */
const testMessage = (hash: string) => new RegExp(`^${testPrefix(hash)}[0-9a-z]+:`)

/** May be empty when a file goes with it (checked in each route). */
const text = z.string().trim().max(BROADCAST_MAX, `עד ${BROADCAST_MAX} תווים`).transform(normalizeText)
const objectId = z.string().refine((id) => isValidObjectId(id), 'מזהה לא תקין')
const EMPTY = 'כתבו את ההודעה, או צרפו סרטון, הקלטה, תמונה או קובץ.'

// ---------- The file that goes with the message ----------
// The browser uploads it straight to the bucket (a signed PUT, like the other uploads), then "ready" checks it.
// A recording from the dialog becomes a WhatsApp voice message (Ogg Opus) on the server.

const FILE_PREFIX = 'broadcasts/'
const fileKey = z.string().regex(/^broadcasts\/\d{4}-\d{2}\/[0-9a-f-]{36}-[\w.-]{1,110}$/, 'הקובץ לא תקין')
const fileName = z.string().trim().min(1).max(200)
const attachmentInput = z.object({ key: fileKey, name: fileName })
const mb = (bytes: number) => `${Math.round(bytes / 1_000_000)}MB`
const KIND_ERROR = 'אפשר לצרף סרטון, הקלטה, תמונה או PDF.'

/** The file as it is in the bucket now (its size and type from the bucket, not from the browser), or an error. */
async function checkedFile(input: { key: string; name: string } | undefined | null): Promise<{ file: StoredFile | null } | { error: string; status: number }> {
  if (!input) return { file: null }
  if (!storageEnabled) return { error: 'אחסון הקבצים לא מוגדר בשרת, ולכן אי אפשר לצרף קבצים.', status: 503 }
  const head = await headObject(input.key)
  if (!head) return { error: 'הקובץ המצורף לא נמצא באחסון. צרפו אותו שוב.', status: 409 }
  const type = head.contentType ?? ''
  const kind = fileKindOf(type)
  if (!kind) return { error: KIND_ERROR, status: 415 }
  if (head.size > FILE_MAX_BYTES) return { error: `הקובץ גדול מדי לוואטסאפ: עד ${mb(FILE_MAX_BYTES)}.`, status: 413 }
  return { file: { key: input.key, name: fileNameFor(input.name, type), type, size: head.size, kind } }
}

async function fileView(f: StoredFile | null) {
  if (!f) return null
  return { key: f.key, name: f.name, type: f.type, size: f.size, kind: f.kind, url: storageEnabled ? await signedUrl(f.key).catch(() => null) : null }
}

/** A signed upload address for one file. */
broadcastsRouter.post('/broadcasts/uploads', async (req, res) => {
  const body = parseBody(z.object({ fileName, contentType: z.string().min(3).max(120), size: z.number().int().min(1) }), req, res)
  if (!body) return
  if (!storageEnabled) {
    res.status(503).json({ error: 'אחסון הקבצים לא מוגדר בשרת, ולכן אי אפשר לצרף קבצים.' })
    return
  }
  if (!fileKindOf(body.contentType)) {
    res.status(415).json({ error: KIND_ERROR })
    return
  }
  if (body.size > FILE_MAX_BYTES) {
    res.status(413).json({ error: `הקובץ גדול מדי לוואטסאפ: עד ${mb(FILE_MAX_BYTES)}. אפשר לקצר או לכווץ את הסרטון.` })
    return
  }
  const key = `${FILE_PREFIX}${new Date().toISOString().slice(0, 7)}/${randomUUID()}-${safeFileName(body.fileName)}`
  res.status(201).json({ key, upload: { url: await signedUploadUrl(key, body.contentType), method: 'PUT', headers: { 'Content-Type': body.contentType } } })
})

/** After the upload: the file's real size and type, and a recording as a voice message. */
broadcastsRouter.post('/broadcasts/uploads/ready', async (req, res) => {
  const body = parseBody(attachmentInput.extend({ voice: z.boolean().default(false) }), req, res)
  if (!body) return
  const checked = await checkedFile(body)
  if ('error' in checked) {
    res.status(checked.status).json({ error: checked.error })
    return
  }
  let file = checked.file!
  // WhatsApp shows WebM or MP4 sound as a file to download: a recording becomes Ogg Opus, a real voice message.
  if (file.kind === 'audio' && !/ogg|opus/.test(file.type) && (body.voice || /webm/.test(file.type)) && (await ffmpegAvailable())) {
    try {
      const data = await toVoiceNote(await signedUrl(file.key))
      const key = file.key.replace(/\.[\w]+$/, '') + '.ogg'
      await putObject(key, data, 'audio/ogg')
      if (key !== file.key) await deleteObject(file.key).catch(() => undefined)
      file = { ...file, key, name: fileNameFor(file.name, 'audio/ogg'), type: 'audio/ogg', size: data.length }
    } catch (err) {
      console.warn('Broadcast recording not converted', err instanceof Error ? err.message : err)
    }
  }
  res.json({ attachment: await fileView(file) })
})

/** A file that was removed or replaced before the message went out. */
broadcastsRouter.post('/broadcasts/uploads/discard', async (req, res) => {
  const body = parseBody(z.object({ key: fileKey }), req, res)
  if (!body) return
  if (storageEnabled && !(await Broadcast.exists({ 'attachment.key': body.key }))) {
    await deleteObject(body.key).catch((err) => console.warn('Could not delete a broadcast upload', err instanceof Error ? err.message : err))
  }
  res.json({ ok: true })
})

function windowView(w: SendWindow) {
  return w.open ? { open: true, reason: null, opensAt: null, endsAt: w.endsAt } : { open: false, reason: w.reason, opensAt: w.opensAt, endsAt: w.endsAt }
}

function windowError(w: SendWindow & { open: false }): string {
  const at = when.format(w.opensAt)
  return w.reason === 'quiet'
    ? `עכשיו מחוץ לשעות של עדי (${HOURS_HE}). אפשר לשלוח מ${at}.`
    : `השליחה לכולם לא תסתיים לפני סוף השעות של עדי (${HOURS_HE}). אפשר לשלוח מ${at}, או לבחור פחות משתתפים.`
}

async function view(b: BroadcastDoc) {
  return {
    id: b.id as string,
    text: b.text,
    attachment: await fileView(storedFileOf(b.attachment)),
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
    files: storageEnabled,
    fileMax: FILE_MAX_BYTES,
    captionMax: CAPTION_MAX,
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
  const body = parseBody(z.object({ text, customerId: objectId, attachment: attachmentInput.nullish() }), req, res)
  if (!body) return
  if (!whatsappConfigured) {
    res.status(503).json({ error: 'Green API לא מוגדר בשרת' })
    return
  }
  if (!body.text && !body.attachment) {
    res.status(400).json({ error: EMPTY })
    return
  }
  const checked = await checkedFile(body.attachment)
  if ('error' in checked) {
    res.status(checked.status).json({ error: checked.error })
    return
  }
  const file = checked.file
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
  const stamp = `${testPrefix(messageHash(body.text, file?.key))}${Date.now().toString(36)}`
  const key = `${stamp}:${c.id as string}`
  const head = [`🧪 עדי | בדיקה: הודעה לכל המשתתפים (${admin.name})`, `ההודעה עוד לא נשלחה לאף משתתף. כך היא תיראה אצל ${c.name}:`]
  if (file) {
    // With a file: this line first, then the message exactly as the participant gets it (the file, its caption).
    await notifyAdmins('adminAdi', `${stamp}-head:${c.id as string}`, `${head.join('\n')}\n👇`, true)
    await notifyAdmins('adminAdi', key, renderFor(body.text, c), true, file)
  } else {
    await notifyAdmins('adminAdi', key, [...head, '', renderFor(body.text, c)].join('\n'), true)
  }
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
  attachment: attachmentInput.nullish(),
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
    res.status(409).json({ error: 'ההודעה הזאת כבר נוצרה ונשלחת. היא לא תישלח פעם שנייה.', duplicateId: same.id as string, broadcast: await view(same) })
    return
  }
  if (!body.text && !body.attachment) {
    res.status(400).json({ error: EMPTY })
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
  const checked = await checkedFile(body.attachment)
  if ('error' in checked) {
    res.status(checked.status).json({ error: checked.error })
    return
  }
  const file = checked.file
  const hash = messageHash(body.text, file?.key)
  // The same words again within a day: refused when the earlier one reached (or may have reached) anyone. An earlier
  // one that reached nobody (for example the plan's limit at the first message) can be sent again.
  const earlier = await Broadcast.find({ textHash: hash, createdAt: { $gte: new Date(Date.now() - SAME_TEXT_MS) } }).select('recipients.status recipients.reason')
  if (earlier.some((b) => b.recipients.some(mayHaveGot))) {
    res.status(409).json({ error: 'ההודעה הזאת כבר נשלחה למשתתפים ב-24 השעות האחרונות. הודעה כפולה לא נשלחת.' })
    return
  }
  const tested = await WhatsAppMessage.exists({
    key: { $regex: testMessage(hash) },
    status: 'sent',
    createdAt: { $gte: new Date(Date.now() - TEST_VALID_MS) },
  })
  if (!tested) {
    res.status(409).json({ error: file ? 'קודם שלחו בדיקה לצוות של הנוסח הזה ושל הקובץ הזה בדיוק.' : 'קודם שלחו בדיקה לצוות של הנוסח הזה בדיוק.' })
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
      attachment: file,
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
      ...(existing ? { duplicateId: existing.id as string, broadcast: await view(existing) } : {}),
    })
    return
  }
  await logAction({
    kind: 'broadcast',
    actor: admin.name,
    actorId: admin.id,
    to: `${chosen.length} משתתפים`,
    text: withFileLine(body.text, file),
    result: 'queued',
    detail: `נשלחת אחת אחת, כ-${Math.round(perMessageMs() / 1000)} שניות בין הודעה להודעה`,
  })
  runBroadcast(broadcast.id as string)
  res.status(201).json({ broadcast: await view(broadcast) })
})

broadcastsRouter.get('/broadcasts', async (_req, res) => {
  const list = await Broadcast.find().sort({ createdAt: -1 }).limit(8)
  res.json({ broadcasts: await Promise.all(list.map(view)) })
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
  res.json({ broadcast: await view((await Broadcast.findById(b._id))!) })
})
