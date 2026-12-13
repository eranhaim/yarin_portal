import type { Types } from 'mongoose'
import { aiEnabled, aiHealth } from '../ai/claude.ts'
import { Customer, type CustomerDoc } from '../models/Customer.ts'
import { BusinessReport, getSetting, Lead, putSetting, WorksheetResponse } from '../models/Game.ts'
import { AutoDraft } from '../models/AutoDraft.ts'
import { Plan } from '../models/Plan.ts'
import { WhatsAppMessage, type WhatsAppKind } from '../models/WhatsApp.ts'
import { holdForApproval, levelFor } from '../privacy.ts'
import { chatIdOf, ownChat, PartialDelivery, WhatsAppError, whatsappConfigured } from './greenApi.ts'
import { sendWithFile, storedFileOf, type StoredFile } from './sendFile.ts'
import { texts } from './texts.ts'

// WhatsApp messages: every message goes into a queue (one document, with a unique key), and a loop sends them.
// Nothing goes out at night or on Shabbat (unless the admins turn that off); such messages wait for the morning.
// Customers can turn the messages off (Customer.whatsapp); the admins choose which kinds are sent.

export type WhatsAppSettings = {
  /** All messages on or off. */
  enabled: boolean
  /** Yarin's and Oren's numbers. Empty = the linked WhatsApp account's own chat. */
  adminPhones: string[]
  kinds: Record<Exclude<WhatsAppKind, 'test'>, boolean>
  /** No messages at night (21:00-08:30) and from Friday 13:30 to Saturday night. */
  quiet: boolean
}

export const DEFAULT_SETTINGS: WhatsAppSettings = {
  enabled: true,
  adminPhones: [],
  kinds: { welcome: true, decision: true, reminder: true, monthly: true, adi: true, adminRequest: true, adminLead: true, adminDigest: true, adminAi: true, adminAdi: true },
  quiet: true,
}

export async function whatsappSettings(): Promise<WhatsAppSettings> {
  const saved = await getSetting<Partial<WhatsAppSettings>>('whatsapp', {})
  return { ...DEFAULT_SETTINGS, ...saved, kinds: { ...DEFAULT_SETTINGS.kinds, ...saved.kinds } }
}

export async function saveWhatsappSettings(settings: WhatsAppSettings): Promise<void> {
  await putSetting('whatsapp', settings)
}

// ---------- Israel time and quiet hours ----------

const ZONE = 'Asia/Jerusalem'
const format = new Intl.DateTimeFormat('en-US', { timeZone: ZONE, weekday: 'short', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })

/** The time in Israel: weekday (0 = Sunday), minutes after midnight, the date and the month. */
export function israelTime(at: Date) {
  const parts = Object.fromEntries(format.formatToParts(at).map((p) => [p.type, p.value]))
  const weekday = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(parts.weekday!)
  return { weekday, minutes: Number(parts.hour) * 60 + Number(parts.minute), date: `${parts.year}-${parts.month}-${parts.day}`, month: `${parts.year}-${parts.month}`, day: Number(parts.day) }
}

/** Sunday to Thursday 08:30-21:00, Friday 08:30-13:30, no messages on Saturday. */
export function quietAt(at: Date): boolean {
  const { weekday, minutes } = israelTime(at)
  if (weekday === 6) return true
  if (minutes < 8 * 60 + 30) return true
  return minutes >= (weekday === 5 ? 13 * 60 + 30 : 21 * 60)
}

/** Answers to a participant's own message: from 07:30 to 23:00, and not from Friday 13:30 to Saturday 19:30. */
export function replyQuietAt(at: Date): boolean {
  const { weekday, minutes } = israelTime(at)
  if (weekday === 5 && minutes >= 13 * 60 + 30) return true
  if (weekday === 6 && minutes < 19 * 60 + 30) return true
  return minutes < 7 * 60 + 30 || minutes >= 23 * 60
}

/** The first moment at or after `at` when a message may go out. */
export function nextAllowed(at: Date, quiet: boolean, rule: (at: Date) => boolean = quietAt): Date {
  if (!quiet) return at
  const t = new Date(at)
  for (let i = 0; i < 4 * 24 * 4 && rule(t); i++) t.setTime(t.getTime() + 15 * 60_000)
  return t
}

// ---------- The queue ----------

type Outgoing = {
  key: string
  kind: WhatsAppKind
  phone: string | null
  toName: string
  text: string
  customerId?: Types.ObjectId | null
  urgent?: boolean
  /** An answer to the participant's own message (see replyQuietAt). */
  reply?: boolean
  /** A temporary password in the text, hidden in the log after sending. */
  redact?: string
  /** Not before this time. */
  notBefore?: Date
  /** A file that goes with the text (the text becomes its caption when it fits). */
  file?: StoredFile | null
}

/** Puts a message in the queue (once per key). Returns false when it is not sent (off, no number, ...). */
export async function enqueue(message: Outgoing, settings?: WhatsAppSettings): Promise<boolean> {
  if (!whatsappConfigured) return false
  const s = settings ?? (await whatsappSettings())
  if (message.kind !== 'test' && (!s.enabled || !s.kinds[message.kind])) return false
  const chatId = chatIdOf(message.phone)
  if (!chatId) return false
  const now = message.notBefore && message.notBefore > new Date() ? message.notBefore : new Date()
  const result = await WhatsAppMessage.updateOne(
    { key: message.key },
    {
      $setOnInsert: {
        kind: message.kind,
        chatId,
        toName: message.toName,
        customerId: message.customerId ?? null,
        text: message.text,
        file: message.file ?? null,
        urgent: Boolean(message.urgent),
        reply: Boolean(message.reply),
        redact: message.redact ?? '',
        sendAfter: message.urgent ? now : nextAllowed(now, s.quiet, message.reply ? replyQuietAt : quietAt),
      },
    },
    { upsert: true },
  )
  if (result.upsertedCount > 0) void flush()
  return result.upsertedCount > 0
}

let ownChatCache: { chat: string | null; at: number } | null = null
async function adminChats(s: WhatsAppSettings): Promise<{ phone: string; name: string }[]> {
  const listed = s.adminPhones.filter((p) => chatIdOf(p)).map((phone) => ({ phone, name: 'מנהל' }))
  if (listed.length > 0) return listed
  if (!ownChatCache || Date.now() - ownChatCache.at > 3_600_000) ownChatCache = { chat: await ownChat().catch(() => null), at: Date.now() }
  return ownChatCache.chat ? [{ phone: ownChatCache.chat, name: 'המספר המחובר' }] : []
}

/** One message to each admin number (with a file, when given). Urgent ones go out also at night. */
export async function notifyAdmins(kind: WhatsAppKind, key: string, text: string, urgent = false, file: StoredFile | null = null): Promise<void> {
  if (!whatsappConfigured) return
  const s = await whatsappSettings()
  if (!s.enabled || (kind !== 'test' && !s.kinds[kind])) return
  for (const admin of await adminChats(s)) await enqueue({ key: `${key}:${chatIdOf(admin.phone)}`, kind, phone: admin.phone, toName: admin.name, text, urgent, file }, s)
}

/** The linked account's own chat id (cached for an hour), so Adi never talks to herself. */
export async function linkedChat(): Promise<string | null> {
  if (!whatsappConfigured) return null
  if (!ownChatCache || Date.now() - ownChatCache.at > 3_600_000) ownChatCache = { chat: await ownChat().catch(() => null), at: Date.now() }
  return ownChatCache.chat
}

export const ERRORS: Record<WhatsAppError['kind'], string> = {
  quota: 'המכסה של התוכנית ב-Green API נגמרה (בתוכנית החינמית: 3 צ׳אטים בחודש)',
  auth: 'המזהה או הטוקן של Green API לא נכונים',
  offline: 'חשבון הוואטסאפ לא מחובר ל-Green API',
  other: 'שגיאה זמנית בשליחה',
}

let running: Promise<void> | null = null
let again = false
/**
 * Sends what is due, oldest first. A temporary error tries again later (up to 4 times). A call during a run asks
 * for one more pass, and its promise ends after that pass (so a caller's new message is included).
 */
export function flush(): Promise<void> {
  if (!whatsappConfigured) return Promise.resolve()
  if (running) {
    again = true
    return running
  }
  running = (async () => {
    do {
      again = false
      await sendDue()
    } while (again)
  })().finally(() => {
    running = null
  })
  return running
}

async function sendDue(): Promise<void> {
  const s = await whatsappSettings()
  for (let round = 0; round < 5; round++) {
    const due = await WhatsAppMessage.find({ status: 'queued', sendAfter: { $lte: new Date() } }).sort({ createdAt: 1 }).limit(20)
    if (due.length === 0) break
    for (const message of due) {
      const rule = message.reply ? replyQuietAt : quietAt
      if (!message.urgent && s.quiet && rule(new Date())) {
        message.sendAfter = nextAllowed(new Date(), true, rule)
        await message.save()
        continue
      }
      try {
        try {
          message.providerId = await sendWithFile(message.chatId, message.text, storedFileOf(message.file))
          message.error = ''
        } catch (err) {
          // The file went out and its text did not: never again (the file would come twice).
          if (!(err instanceof PartialDelivery)) throw err
          message.providerId = err.providerId
          message.error = 'הקובץ נשלח, אבל הטקסט שאחריו לא נשלח'
          console.warn(`WhatsApp message ${message.kind}: ${err.message}`)
        }
        message.status = 'sent'
        message.sentAt = new Date()
        if ((message.kind === 'adi' || message.kind === 'welcome') && message.customerId) {
          const { AdiThread } = await import('../models/Adi.ts')
          await AdiThread.updateOne({ customerId: message.customerId }, { $set: { lastOutboundAt: message.sentAt } })
        }
      } catch (err) {
        const kind = err instanceof WhatsAppError ? err.kind : 'other'
        message.tries += 1
        message.error = ERRORS[kind]
        if (kind === 'quota' || kind === 'auth' || message.tries >= 4) message.status = 'failed'
        else message.sendAfter = new Date(Date.now() + message.tries * 10 * 60_000)
        console.warn(`WhatsApp message ${message.kind} not sent: ${err instanceof Error ? err.message : err}`)
      }
      await message.save()
      // A temporary password stays in the log only until the message is out (or failed for good).
      if (message.status !== 'queued') await hidePassword(message.id as string)
    }
  }
}

async function hidePassword(id: string): Promise<void> {
  const doc = await WhatsAppMessage.findById(id).select('+redact text')
  if (!doc?.redact) return
  doc.text = doc.text.split(doc.redact).join('••••••••')
  doc.redact = ''
  await doc.save()
}

// ---------- Customers ----------

const reachable = (c: CustomerDoc) => c.active && c.whatsapp !== false && Boolean(chatIdOf(c.phone))

/**
 * Adi's welcome with the login details: once per customer, or again (`again`) when an admin sends new details.
 * Returns whether the message was queued.
 */
export async function welcomeCustomer(c: CustomerDoc, password: string | null, again = false): Promise<boolean> {
  if (!reachable(c)) return false
  const { welcomeText, noteWelcome } = await import('../adi/engine.ts')
  const text = await welcomeText(c, password)
  const key = again ? `welcome:${c.id}:${Date.now()}` : `welcome:${c.id}`
  const queued = await enqueue({ key, kind: 'welcome', phone: c.phone, toName: c.name, customerId: c._id, text, redact: password ?? undefined }).catch((err) => {
    logError(err)
    return false
  })
  if (queued) await noteWelcome(c, text, key, password)
  return queued
}

/** Yarin's or Oren's answer on a work. */
export function tellDecision(c: CustomerDoc, workId: string, at: Date, action: 'approve' | 'return' | 'note', task: string, note: string, by: string): void {
  if (!reachable(c)) return
  const text = action === 'approve' ? texts.approved(c.name, task, note, by) : action === 'return' ? texts.returned(c.name, task, note, by) : texts.note(c.name, task, note, by)
  void enqueue({ key: `decision:${workId}:${at.getTime()}`, kind: 'decision', phone: c.phone, toName: c.name, customerId: c._id, text }).catch(logError)
}

/** A customer asked for a personal check (or moved on with work that did not pass). */
export function tellAdminsRequest(customer: string, workId: string, task: string, request: string): void {
  // Pressing twice within ten minutes sends one message.
  void notifyAdmins('adminRequest', `request:${workId}:${Math.floor(Date.now() / 600_000)}`, texts.adminRequest(customer, task, request)).catch(logError)
}

export function tellAdminsLead(leadId: string, lead: string, phone: string, referrer: string, note: string): void {
  void notifyAdmins('adminLead', `lead:${leadId}`, texts.adminLead(lead, phone, referrer, note)).catch(logError)
}

const logError = (err: unknown) => console.error('WhatsApp', err)

// ---------- Scheduled messages ----------

const DAY = 86_400_000

/** The last time the customer did anything in the program. */
async function lastActivity(c: CustomerDoc): Promise<Date> {
  const context = await import('../adi/context.ts')
  return context.lastActivity(c)
}

const customersToReach = async () => (await Customer.find({ active: true, planId: { $ne: null }, phone: { $nin: ['', null] }, whatsapp: { $ne: false } })).filter(reachable)

/** The message with this key already went out, or it was kept for the team (the trial or approval level). */
const sentOrKept = async (key: string) => Boolean((await WhatsAppMessage.exists({ key })) || (await AutoDraft.exists({ key })))

/** A fixed automatic message to a customer goes out by the automation level of that customer (PDF task 67). */
async function toCustomer(c: CustomerDoc, key: string, kind: 'reminder' | 'monthly', text: string, s: WhatsAppSettings): Promise<void> {
  const level = await levelFor(c._id)
  if (level !== 'auto') await holdForApproval({ customerId: c._id, name: c.name, key, channel: kind, text, level })
  else await enqueue({ key, kind, phone: c.phone, toName: c.name, customerId: c._id, text }, s)
}

/** After 3 and after 7 quiet days: the next task. Never more than these two for one quiet period. */
async function remind(s: WhatsAppSettings): Promise<void> {
  if (!s.kinds.reminder) return
  const { planView } = await import('../routes/me/shared.ts')
  const { adiTalksTo } = await import('../adi/engine.ts')
  for (const c of await customersToReach()) {
    // Adi has her own nudges for the participants she talks to.
    if (s.kinds.adi && (await adiTalksTo(c))) continue
    const last = await lastActivity(c)
    const idle = (Date.now() - last.getTime()) / DAY
    const step = idle >= 7 ? 2 : idle >= 3 ? 1 : 0
    if (!step) continue
    const key = `reminder:${c.id}:${last.toISOString().slice(0, 10)}:${step}`
    if (await sentOrKept(key)) continue
    const plan = await Plan.findById(c.planId)
    if (!plan) continue
    const { focus } = await planView(c, plan)
    if (focus.kind === 'finished') continue
    await toCustomer(c, key, 'reminder', texts.reminder(c.name, focus.title, focus.minutes, step === 2), s)
  }
}

const monthName = (month: string) => new Intl.DateTimeFormat('he-IL', { month: 'long', timeZone: 'UTC' }).format(new Date(`${month}-15T00:00:00Z`))

/** On the 1st-3rd of the month: the business numbers of the month that ended, if they are missing. */
async function askForNumbers(s: WhatsAppSettings, now: ReturnType<typeof israelTime>): Promise<void> {
  if (!s.kinds.monthly || now.day > 3) return
  const [y, m] = now.month.split('-').map(Number) as [number, number]
  const previous = m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`
  for (const c of await customersToReach()) {
    if (await BusinessReport.exists({ customerId: c._id, month: previous })) continue
    const key = `monthly:${c.id}:${previous}`
    if (await sentOrKept(key)) continue
    await toCustomer(c, key, 'monthly', texts.monthly(c.name, monthName(previous)), s)
  }
}

/** Every morning: work to check, new leads, and customers who went quiet. Only when there is something. */
async function morningDigest(s: WhatsAppSettings, now: ReturnType<typeof israelTime>): Promise<void> {
  if (!s.kinds.adminDigest || now.minutes < 8 * 60 + 45 || now.minutes > 11 * 60) return
  const key = `digest:${now.date}`
  if (await WhatsAppMessage.exists({ key: new RegExp(`^${key}:`) })) return
  const { OPEN_WORKS } = await import('../routes/admin/works.ts')
  const [open, requested, leads, customers] = await Promise.all([
    WorksheetResponse.countDocuments(OPEN_WORKS),
    WorksheetResponse.countDocuments({ 'human.status': 'requested' }),
    Lead.countDocuments({ status: 'new' }),
    Customer.find({ active: true, planId: { $ne: null } }),
  ])
  const idle: string[] = []
  for (const c of customers) if (Date.now() - (await lastActivity(c)).getTime() >= 7 * DAY) idle.push(c.name)
  if (open + leads + idle.length === 0) return
  await notifyAdmins('adminDigest', key, texts.adminDigest(open, requested, leads, idle))
}

let aiDownSince: string | null = null
/** When the AI stops (credit, key) and when it works again. */
async function watchAi(): Promise<void> {
  if (!aiEnabled) return
  const health = aiHealth()
  if (!health.ok && health.since) {
    const since = new Date(health.since).toISOString()
    if (aiDownSince !== since) {
      aiDownSince = since
      await notifyAdmins('adminAi', `ai-down:${since}`, texts.aiDown(health.reason))
    }
  } else if (health.ok && aiDownSince) {
    const since = aiDownSince
    aiDownSince = null
    await notifyAdmins('adminAi', `ai-up:${since}`, texts.aiUp())
  }
}

let lastPlanned = 0
async function tick(): Promise<void> {
  try {
    await watchAi()
    const s = await whatsappSettings()
    // The scheduled kinds are checked twice an hour, in the day only.
    if (s.enabled && Date.now() - lastPlanned > 30 * 60_000 && !quietAt(new Date())) {
      lastPlanned = Date.now()
      const now = israelTime(new Date())
      await morningDigest(s, now)
      if (now.minutes >= 10 * 60 && now.minutes <= 19 * 60) {
        await askForNumbers(s, now)
        await remind(s)
      }
    }
    if (s.enabled) {
      const { adiTick } = await import('../adi/engine.ts')
      await adiTick(s)
    }
    await flush()
  } catch (err) {
    console.error('The WhatsApp loop stopped early', err)
  }
}

/** The sending loop and the scheduled messages (production only: a developer's computer sends nothing). */
export function startWhatsApp(): void {
  if (!whatsappConfigured) {
    console.warn('WhatsApp (Green API) is not configured. No messages are sent.')
    return
  }
  setTimeout(() => void tick(), 20_000).unref()
  setInterval(() => void tick(), 60_000).unref()
  // Incoming messages: Adi's conversations.
  setTimeout(() => void import('../adi/engine.ts').then((m) => m.startInbox()), 5_000).unref()
}
