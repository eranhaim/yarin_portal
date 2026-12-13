import { createHash } from 'node:crypto'
import type { Types } from 'mongoose'
import { firstName, genderOf } from './adi/context.ts'
import { fillTemplate } from './adi/settings.ts'
import { env } from './env.ts'
import { logAction } from './models/ActionLog.ts'
import { AdiMessage, AdiThread } from './models/Adi.ts'
import { Broadcast, type BroadcastDoc } from './models/Broadcast.ts'
import { Customer, type CustomerDoc } from './models/Customer.ts'
import { WhatsAppMessage } from './models/WhatsApp.ts'
import { chatIdOf, PartialDelivery, WhatsAppError, whatsappConfigured } from './whatsapp/greenApi.ts'
import { ERRORS, israelTime, linkedChat, nextAllowed, whatsappSettings } from './whatsapp/notify.ts'
import { sendWithFile, storedFileOf } from './whatsapp/sendFile.ts'

// A message from Yarin or Oran to all the participants, sent by Adi on WhatsApp (the same linked account, the same
// Green API call and the same outbox record as Adi's own messages). The outbox loop sends its messages one after
// the other and tries again after an error; a message to everyone needs more care, so this worker:
//   - sends one message at a time, a few seconds apart (WhatsApp blocks accounts that send in bursts);
//   - marks the participant "sending" before the call, so a crash between the call and the save never sends twice
//     (after a restart such a participant becomes "failed: not known if it arrived, not sent again");
//   - never tries again by itself, and stops everything when the plan's limit or the account is the problem;
//   - sends only in Adi's own hours (Sunday to Thursday 09:00-20:00, Friday 09:00-12:30, never on Shabbat).

/** The pause between two messages: gapMs plus a random part up to jitterMs (tests make it shorter). */
export const broadcastTiming = { gapMs: 4000, jitterMs: 2000 }
/** About how long one message takes (the pause, and the call to WhatsApp). */
export const perMessageMs = () => broadcastTiming.gapMs + broadcastTiming.jitterMs / 2 + 1000

export const PLACEHOLDERS = ['{שם}', '{זכר|נקבה}', '{קישור}'] as const

const site = () => env.APP_URL?.replace(/\/+$/, '') ?? ''
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

export const normalizeText = (text: string) => text.replace(/\r\n?/g, '\n').trim()
/** The same words with other spaces or line breaks are the same message. */
export const textHash = (text: string) => createHash('sha256').update(normalizeText(text).replace(/\s+/g, ' ')).digest('hex')
/** The message's hash: its text and, when there is one, its file (a test with another file opens nothing). */
export const messageHash = (text: string, fileKey?: string | null) =>
  fileKey ? createHash('sha256').update(`${textHash(text)}\nfile:${fileKey}`).digest('hex') : textHash(text)
/** How a message with a file shows in Adi's conversation and in the log ("📎 name" and the text). */
export const withFileLine = (text: string, file: { name: string } | null | undefined) => (file ? `📎 ${file.name}${text ? `\n${text}` : ''}` : text)

/** The message as this participant gets it: their first name, and the words for their gender. */
export function renderFor(text: string, c: CustomerDoc): string {
  return fillTemplate(normalizeText(text), { שם: firstName(c.name), קישור: site() }, genderOf(c)).trim()
}

/** The first placeholder that is not known ("{שם פרטי}"), or null. */
export function unknownPlaceholder(text: string): string | null {
  return /\{[^{}]*\}/.exec(fillTemplate(text, { שם: '', קישור: '' }, null))?.[0] ?? null
}

// ---------- The hours ----------

/** The hours of Adi's own messages: Sunday to Thursday 09:00-20:00, Friday 09:00-12:30, nothing on Saturday. */
export function broadcastQuietAt(at: Date): boolean {
  const { weekday, minutes } = israelTime(at)
  if (weekday === 6 || minutes < 9 * 60) return true
  return minutes > (weekday === 5 ? 12 * 60 + 30 : 20 * 60)
}

export type SendWindow = { open: true; endsAt: Date } | { open: false; reason: 'quiet' | 'late'; opensAt: Date; endsAt: Date }

/** Whether a message to `count` participants can start now and end before the hours close. */
export function sendWindow(count: number, now = new Date()): SendWindow {
  const endsAt = new Date(now.getTime() + count * perMessageMs())
  if (broadcastQuietAt(now)) return { open: false, reason: 'quiet', opensAt: nextAllowed(now, true, broadcastQuietAt), endsAt }
  if (broadcastQuietAt(endsAt)) return { open: false, reason: 'late', opensAt: nextAllowed(endsAt, true, broadcastQuietAt), endsAt }
  return { open: true, endsAt }
}

// ---------- Who gets it ----------

/** Who never gets a message to everyone, and why (shown to the admins). */
export const EXCLUDED = {
  inactive: 'לא פעיל/ה',
  noPhone: 'אין מספר וואטסאפ תקין',
  optOut: 'ביקש/ה לא לקבל הודעות בוואטסאפ',
  paused: 'עדי מושהית אצל הלקוח/ה',
  linked: 'המספר של עדי עצמה',
  missing: 'הלקוח/ה נמחק/ה',
} as const
export type Exclusion = keyof typeof EXCLUDED

export const AUDIENCE_FIELDS = 'name phone whatsapp active gender'

function exclusion(c: CustomerDoc, paused: Set<string>, linked: string | null): Exclusion | null {
  if (!c.active) return 'inactive'
  const chat = chatIdOf(c.phone)
  if (!chat) return 'noPhone'
  if (c.whatsapp === false) return 'optOut'
  if (paused.has(c.id as string)) return 'paused'
  if (linked && chat === linked) return 'linked'
  return null
}

/** Every customer, with the reason when they do not get the message. Phone numbers stay inside the server. */
export async function audienceNow(): Promise<{ customer: CustomerDoc; why: Exclusion | null }[]> {
  const [customers, threads, linked] = await Promise.all([
    Customer.find().select(AUDIENCE_FIELDS).sort({ name: 1 }).limit(5000),
    AdiThread.find({ paused: true }).select('customerId'),
    linkedChat(),
  ])
  const paused = new Set(threads.map((t) => t.customerId.toString()))
  return customers.map((customer) => ({ customer, why: exclusion(customer, paused, linked) }))
}

async function whyNotNow(customerId: Types.ObjectId, linked: string | null): Promise<{ c: CustomerDoc | null; why: Exclusion | null }> {
  const c = await Customer.findById(customerId).select(AUDIENCE_FIELDS)
  if (!c) return { c: null, why: 'missing' }
  const paused = (await AdiThread.exists({ customerId, paused: true })) ? new Set([c.id as string]) : new Set<string>()
  return { c, why: exclusion(c, paused, linked) }
}

// ---------- The worker ----------

const UNKNOWN = 'לא ידוע אם ההודעה הגיעה (השרת הופעל מחדש באמצע השליחה). לא נשלחה שוב.'
const NETWORK = 'לא ידוע אם ההודעה הגיעה (תקלת רשת). לא נשלחה שוב.'
/** Whether this participant may have the message: sent, being sent, or a failure that may have arrived. */
export const mayHaveGot = (r: { status: string; reason: string }) =>
  r.status === 'sent' || r.status === 'sending' || (r.status === 'failed' && (r.reason === UNKNOWN || r.reason === NETWORK))
export const outboxKey = (broadcastId: string, customerId: string) => `adi:broadcast:${broadcastId}:${customerId}`

const running = new Set<string>()
const timers = new Map<string, ReturnType<typeof setTimeout>>()

/** Starts sending in the background (once per broadcast in this process). */
export function runBroadcast(id: string): void {
  if (running.has(id)) return
  running.add(id)
  void work(id)
    .catch((err) => console.error('Broadcast stopped early', err instanceof Error ? err.message : err))
    .finally(() => running.delete(id))
}

/** For the tests: resolves when no broadcast is being sent in this process. */
export async function idle(): Promise<void> {
  while (running.size > 0) await sleep(20)
}

async function setRecipient(b: BroadcastDoc, customerId: Types.ObjectId, status: 'sent' | 'skipped' | 'failed', reason = ''): Promise<void> {
  await Broadcast.updateOne(
    { _id: b._id, 'recipients.customerId': customerId },
    { $set: { 'recipients.$.status': status, 'recipients.$.reason': reason, 'recipients.$.at': new Date() } },
  )
}

/** Ends a broadcast: the participants still waiting get `reason` (skipped, or failed when something broke). */
async function close(b: BroadcastDoc, status: 'done' | 'stopped' | 'failed', note: string, waiting: 'skipped' | 'failed'): Promise<void> {
  const now = new Date()
  await Broadcast.updateOne(
    { _id: b._id },
    {
      $set: {
        status,
        open: false,
        note,
        finishedAt: now,
        holdUntil: null,
        'recipients.$[q].status': waiting,
        'recipients.$[q].reason': note,
        'recipients.$[q].at': now,
      },
    },
    { arrayFilters: [{ 'q.status': 'queued' }] },
  )
  const timer = timers.get(b.id as string)
  if (timer) clearTimeout(timer)
  timers.delete(b.id as string)
}

export function countsOf(b: Pick<BroadcastDoc, 'recipients'>) {
  const n = (s: string) => b.recipients.filter((r) => r.status === s).length
  return { total: b.recipients.length, sent: n('sent'), failed: n('failed'), skipped: n('skipped'), queued: n('queued') + n('sending') }
}

async function finish(b: BroadcastDoc): Promise<void> {
  await close(b, 'done', '', 'skipped')
  const done = await Broadcast.findById(b._id)
  if (!done) return
  const c = countsOf(done)
  await logAction({
    kind: 'broadcast',
    actor: done.by,
    actorId: done.byId,
    to: `${c.total} משתתפים`,
    text: withFileLine(done.text, done.attachment),
    result: c.sent > 0 ? 'done' : 'failed',
    detail: `נשלחה ל-${c.sent} מתוך ${c.total}${c.failed ? ` · ${c.failed} נכשלו` : ''}${c.skipped ? ` · ${c.skipped} דולגו` : ''}`,
  })
}

/** Stopped for the quiet hours: it goes on by itself when they end. */
async function pause(b: BroadcastDoc): Promise<void> {
  const until = nextAllowed(new Date(), true, broadcastQuietAt)
  await Broadcast.updateOne({ _id: b._id, status: 'sending' }, { $set: { status: 'paused', holdUntil: until } })
  resumeAt(b.id as string, until)
}

function resumeAt(id: string, at: Date): void {
  const old = timers.get(id)
  if (old) clearTimeout(old)
  const timer = setTimeout(
    () => {
      timers.delete(id)
      void Broadcast.updateOne({ _id: id, status: 'paused' }, { $set: { status: 'sending', holdUntil: null } }).then((r) => {
        if (r.modifiedCount > 0) runBroadcast(id)
      })
    },
    Math.max(0, at.getTime() - Date.now()),
  )
  timer.unref()
  timers.set(id, timer)
}

type Step = 'sent' | 'failed' | 'skipped' | 'none' | 'fatal'

async function work(id: string): Promise<void> {
  const linked = await linkedChat()
  for (;;) {
    const b = await Broadcast.findById(id)
    if (!b || b.status !== 'sending') return
    const next = b.recipients.find((r) => r.status === 'queued')
    if (!next) return finish(b)
    const s = await whatsappSettings()
    if (!whatsappConfigured || !s.enabled || !s.kinds.adi) {
      await close(b, 'failed', 'הודעות הוואטסאפ של עדי כבויות בהגדרות. השאר לא נשלחו.', 'skipped')
      await logAction({ kind: 'broadcast', actor: 'המערכת', to: b.by, text: withFileLine(b.text, b.attachment), result: 'failed', detail: 'הודעות הוואטסאפ של עדי כבויות' })
      return
    }
    if (broadcastQuietAt(new Date())) return pause(b)
    const step = await sendOne(b, next.customerId, next.name, linked)
    if (step === 'fatal') return
    if (step === 'sent' || step === 'failed') await sleep(broadcastTiming.gapMs + Math.random() * broadcastTiming.jitterMs)
  }
}

async function sendOne(b: BroadcastDoc, customerId: Types.ObjectId, name: string, linked: string | null): Promise<Step> {
  // Take the participant: only one worker, and only once, can move them from "queued" to "sending".
  const claim = await Broadcast.updateOne(
    { _id: b._id, status: 'sending', recipients: { $elemMatch: { customerId, status: 'queued' } } },
    { $set: { 'recipients.$.status': 'sending', 'recipients.$.at': new Date() } },
  )
  if (claim.modifiedCount === 0) return 'none'

  const { c, why } = await whyNotNow(customerId, linked)
  if (!c || why) {
    await setRecipient(b, customerId, 'skipped', EXCLUDED[why ?? 'missing'])
    await logAction({ kind: 'broadcast', actor: b.by, actorId: b.byId, customerId, to: c?.name ?? name, text: withFileLine(b.text, b.attachment), result: 'skipped', detail: EXCLUDED[why ?? 'missing'] })
    return 'skipped'
  }

  const key = outboxKey(b.id as string, c.id as string)
  const before = await WhatsAppMessage.findOne({ key }).select('status')
  if (before) {
    await setRecipient(b, customerId, before.status === 'sent' ? 'sent' : 'failed', before.status === 'sent' ? '' : 'נשלחה כבר בעבר ונכשלה. לא נשלחה שוב.')
    return 'none'
  }

  const chatId = chatIdOf(c.phone)!
  const text = renderFor(b.text, c)
  const file = storedFileOf(b.attachment)
  let providerId = ''
  let partial: PartialDelivery | null = null
  try {
    providerId = await sendWithFile(chatId, text, file)
  } catch (err) {
    if (err instanceof PartialDelivery) {
      // The file arrived and the text after it did not: the participant has the message (never sent again).
      partial = err
      providerId = err.providerId
    } else {
      const kind = err instanceof WhatsAppError ? err.kind : 'other'
      // A network error or a timeout: the message may have arrived. An answer with an error code: it did not.
      const unknown = kind === 'other' && !/HTTP \d/.test(err instanceof Error ? err.message : '')
      const reason = unknown ? NETWORK : `${ERRORS[kind]}. לא נשלחה שוב.`
      await setRecipient(b, customerId, 'failed', reason)
      await WhatsAppMessage.create({ key, kind: 'adi', chatId, toName: c.name, customerId: c._id, text, file, status: 'failed', tries: 1, error: ERRORS[kind] }).catch(() => undefined)
      console.warn(`Broadcast message not sent: ${err instanceof Error ? err.message : err}`)
      if (kind === 'other') return 'failed'
      // The plan's limit, a wrong token or an account that is not linked: the next ones would fail too.
      const note = `${ERRORS[kind]}. השליחה נעצרה; השאר לא נשלחו.`
      await close(b, 'failed', note, 'failed')
      await logAction({ kind: 'broadcast', actor: 'המערכת', to: b.by, text: withFileLine(b.text, b.attachment), result: 'failed', detail: note })
      return 'fatal'
    }
  }

  // Out: first the status (no second send, whatever happens next), then the records that the admins see.
  const now = new Date()
  const textLost = partial ? `הקובץ נשלח, אבל הטקסט שאחריו לא נשלח (${ERRORS[partial.cause instanceof WhatsAppError ? partial.cause.kind : 'other']}).` : ''
  await setRecipient(b, customerId, 'sent', textLost)
  await WhatsAppMessage.create({ key, kind: 'adi', chatId, toName: c.name, customerId: c._id, text, file, status: 'sent', tries: 1, providerId, sentAt: now, sendAfter: now, error: textLost }).catch(
    (err) => console.warn('Broadcast outbox record not saved', err instanceof Error ? err.message : err),
  )
  await AdiMessage.create({ customerId: c._id, role: 'team', kind: 'broadcast', text: withFileLine(text, file), by: b.by, outboxKey: key, at: now })
  await AdiThread.updateOne({ customerId: c._id }, { $set: { lastOutboundAt: now }, $setOnInsert: { customerId: c._id } }, { upsert: true })
  // The plan's limit, a wrong token or an account that is not linked, on the text after the file: the next ones would fail too.
  const lostKind = partial?.cause instanceof WhatsAppError ? partial.cause.kind : 'other'
  if (partial && lostKind !== 'other') {
    const note = `${ERRORS[lostKind]}. השליחה נעצרה; השאר לא נשלחו.`
    await close(b, 'failed', note, 'failed')
    await logAction({ kind: 'broadcast', actor: 'המערכת', to: b.by, text: withFileLine(b.text, b.attachment), result: 'failed', detail: note })
    return 'fatal'
  }
  return 'sent'
}

/** An admin stops a broadcast: nobody who is still waiting gets it. */
export async function stopBroadcast(b: BroadcastDoc, by: string, byId: string): Promise<void> {
  const note = `נעצרה על ידי ${by}`
  await close(b, 'stopped', note, 'skipped')
  const done = await Broadcast.findById(b._id)
  const c = done ? countsOf(done) : null
  await logAction({ kind: 'broadcast', actor: by, actorId: byId, to: `${b.recipients.length} משתתפים`, text: withFileLine(b.text, b.attachment), result: 'skipped', detail: `${note}${c ? ` · נשלחה ל-${c.sent} מתוך ${c.total}` : ''}` })
}

/**
 * On start: a broadcast that was being sent goes on with the participants still waiting. A participant left in
 * "sending" may have got the message, so they are never sent again (sent when the outbox shows it, else failed).
 */
export async function resumeBroadcasts(): Promise<void> {
  const open = await Broadcast.find({ status: { $in: ['sending', 'paused'] } })
  for (const b of open) {
    for (const r of b.recipients.filter((x) => x.status === 'sending')) {
      const record = await WhatsAppMessage.findOne({ key: outboxKey(b.id as string, r.customerId.toString()) }).select('status')
      await setRecipient(b, r.customerId, record?.status === 'sent' ? 'sent' : 'failed', record?.status === 'sent' ? '' : UNKNOWN)
    }
    if (b.status === 'paused') resumeAt(b.id as string, b.holdUntil ?? new Date())
    else runBroadcast(b.id as string)
  }
}
