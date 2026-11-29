import type { Types } from 'mongoose'
import { aiWorks } from '../ai/claude.ts'
import { voiceText } from '../ai/media.ts'
import { env } from '../env.ts'
import { AdiMessage, AdiReport, AdiThread, AdiTicket, type AdiLevel, type AdiMessageKind, type AdiThreadDoc, type AdiTicketDoc, type AdiTicketKind } from '../models/Adi.ts'
import { Customer, type CustomerDoc } from '../models/Customer.ts'
import { WhatsAppMessage } from '../models/WhatsApp.ts'
import { chatIdOf, deleteNotification, downloadFile, receiveNotification, whatsappConfigured, type GreenNotification } from '../whatsapp/greenApi.ts'
import { enqueue, israelTime, linkedChat, notifyAdmins, type WhatsAppSettings } from '../whatsapp/notify.ts'
import { memoryText, transcript, writeReply, writeReport, writeScheduled, type AdiReply } from './brain.ts'
import { firstName, genderOf, lastProgress, nowLine, participantFacts, planOfCustomer, programOverview, weekKey } from './context.ts'
import { adiSettings, ADI_SLOTS, fillTemplate, type AdiSettings, type AdiSlot } from './settings.ts'

// Adi at work: she reads the incoming WhatsApp messages, answers them, sends the three weekly messages and the
// nudges, checks that requests got an answer, and writes the weekly reports for Yarin and Oren.

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
const site = () => env.APP_URL?.replace(/\/+$/, '') ?? ''
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const minutesOf = (time: string) => {
  const [h = 0, m = 0] = time.split(':').map(Number)
  return h * 60 + m
}
const hide = (text: string, secret: string | null) => (secret ? text.split(secret).join('••••••••') : text)

// ---------- Who Adi talks to ----------

/** Adi may answer this participant (they are in her audience and reachable). */
export async function inAudience(c: CustomerDoc, settings?: AdiSettings): Promise<boolean> {
  const s = settings ?? (await adiSettings())
  if (s.audience === 'none' || !c.active) return false
  if (s.audience === 'selected' && !s.selected.includes(c.id as string)) return false
  const chat = chatIdOf(c.phone)
  if (!chat) return false
  return chat !== (await linkedChat())
}

/** Adi writes to this participant on her own (weekly messages, nudges). */
export async function adiTalksTo(c: CustomerDoc, settings?: AdiSettings): Promise<boolean> {
  return c.whatsapp !== false && Boolean(c.planId) && (await inAudience(c, settings))
}

async function audience(s: AdiSettings): Promise<CustomerDoc[]> {
  if (s.audience === 'none') return []
  const list = await Customer.find({ active: true, planId: { $ne: null }, phone: { $nin: ['', null] }, whatsapp: { $ne: false } })
  const out: CustomerDoc[] = []
  for (const c of list) if (await adiTalksTo(c, s)) out.push(c)
  return out
}

export async function threadOf(customerId: Types.ObjectId): Promise<AdiThreadDoc> {
  return (await AdiThread.findOneAndUpdate({ customerId }, { $setOnInsert: { customerId } }, { upsert: true, returnDocument: 'after' }))!
}

function freshWeek(thread: AdiThreadDoc): void {
  const key = weekKey()
  if (thread.week?.key !== key) thread.set('week', { key })
}

// ---------- The welcome (with login details) and the introduction ----------

export async function welcomeText(c: CustomerDoc, password: string | null): Promise<string> {
  const s = await adiSettings()
  const values = { שם: firstName(c.name), קישור: site() || 'https://skillogani.com', אימייל: c.email, סיסמה: password ?? '' }
  return fillTemplate(password ? s.templates.welcome : s.templates.intro, values, genderOf(c)).trim()
}

/** The welcome is also Adi's first message: it goes into the conversation (without the password). */
export async function noteWelcome(c: CustomerDoc, text: string, key: string, password: string | null): Promise<void> {
  await AdiMessage.create({ customerId: c._id, role: 'adi', kind: password ? 'welcome' : 'intro', text: hide(text, password), outboxKey: key })
  await AdiThread.updateOne({ customerId: c._id }, { $set: { introducedAt: new Date() }, $setOnInsert: { customerId: c._id } }, { upsert: true })
}

// ---------- Sending ----------

async function sendToCustomer(c: CustomerDoc, kind: AdiMessageKind, text: string, options: { key?: string; reply?: boolean; by?: string } = {}): Promise<boolean> {
  const key = options.key ?? `adi:${kind}:${c.id}:${Date.now()}`
  const queued = await enqueue({ key, kind: 'adi', phone: c.phone, toName: c.name, customerId: c._id, text, reply: options.reply })
  if (!queued) return false
  await AdiMessage.create({ customerId: c._id, role: kind === 'team' ? 'team' : 'adi', kind, text, by: options.by ?? '', outboxKey: key })
  return true
}

/** Yarin or Oren write to the participant from the admin panel. Adi then waits three hours before she answers. */
export async function sendFromTeam(c: CustomerDoc, text: string, by: string): Promise<boolean> {
  const signed = by ? `${text.trim()}\n— ${by}` : text.trim()
  const sent = await sendToCustomer(c, 'team', signed, { reply: true, by })
  if (sent) await AdiThread.updateOne({ customerId: c._id }, { $set: { lastTeamAt: new Date() }, $setOnInsert: { customerId: c._id } }, { upsert: true })
  return sent
}

// ---------- Alerts for Yarin and Oren ----------

const KIND_LABEL: Record<AdiTicketKind, string> = {
  help: 'מבקש/ת עזרה',
  question: 'שאלה מקצועית',
  negative: 'משוב שלילי',
  urgent: '🚨 דחוף',
  win: '🎉 הצלחה',
  leave: 'רוצה להפסיק או לעזוב',
  technical: 'בעיה טכנית',
}
const OWNER_LABEL = { yarin: 'לירין', oren: 'לאורן', both: 'לירין ולאורן' } as const

async function raise(c: CustomerDoc, kind: AdiTicketKind, owner: 'yarin' | 'oren' | 'both', text: string): Promise<AdiTicketDoc> {
  const ticket = await AdiTicket.create({ customerId: c._id, kind, owner, text: text.slice(0, 1000) })
  const message = [`🔔 עדי | ${c.name}`, `${KIND_LABEL[kind]} · ${OWNER_LABEL[owner]}`, '', text, ...(site() ? [`\n${site()}/admin/adi`] : [])].join('\n')
  await notifyAdmins('adminAdi', `adi-ticket:${ticket.id}`, message, kind === 'urgent').catch((err) => console.error('Adi alert', err))
  return ticket
}

async function setStatus(c: CustomerDoc, thread: AdiThreadDoc, level: AdiLevel, reason: string): Promise<void> {
  if (thread.statusPinnedUntil && thread.statusPinnedUntil > new Date()) return
  const before = thread.status
  thread.status = level
  thread.statusReason = reason.slice(0, 400)
  thread.statusAt = new Date()
  if (level === 'red' && before !== 'red') {
    const text = [`🔴 עדי | ${c.name} עבר/ה לאדום: דורש התערבות אישית`, reason, site() && `${site()}/admin/customers/${c.id}`].filter(Boolean).join('\n')
    await notifyAdmins('adminAdi', `adi-red:${c.id}:${Date.now()}`, text).catch((err) => console.error('Adi alert', err))
  }
}

// ---------- Incoming messages ----------

let chats: { at: number; map: Map<string, string> } | null = null
async function customerByChat(chatId: string): Promise<CustomerDoc | null> {
  if (!chats || Date.now() - chats.at > 5 * MINUTE) {
    const list = await Customer.find({ phone: { $nin: ['', null] } }).select('phone')
    chats = { at: Date.now(), map: new Map(list.flatMap((c) => (chatIdOf(c.phone) ? [[chatIdOf(c.phone)!, c.id as string] as const] : []))) }
  }
  const id = chats.map.get(chatId)
  return id ? Customer.findById(id) : null
}
export const forgetChats = () => {
  chats = null
}

const IGNORED_TYPES = new Set(['reactionMessage', 'pollUpdateMessage', 'editedMessage', 'deletedMessage', 'protocolMessage'])

async function readContent(body: GreenNotification): Promise<{ text: string; media: '' | 'voice' | 'image' | 'video' | 'file' | 'other' } | null> {
  const data = body.messageData
  const type = data?.typeMessage ?? ''
  if (IGNORED_TYPES.has(type)) return null
  if (type === 'textMessage') return { text: data?.textMessageData?.textMessage ?? '', media: '' }
  if (type === 'extendedTextMessage' || type === 'quotedMessage') return { text: data?.extendedTextMessageData?.text ?? data?.textMessageData?.textMessage ?? '', media: '' }
  const file = data?.fileMessageData
  if (type === 'audioMessage') {
    let heard: string | null = null
    try {
      const audio = file?.downloadUrl ? await downloadFile(file.downloadUrl, 16 * 1024 * 1024) : null
      heard = audio ? await voiceText(audio) : null
    } catch (err) {
      console.warn('Adi could not hear a voice message', err instanceof Error ? err.message : err)
    }
    return { text: heard?.trim() || '(הודעה קולית שלא הצלחתי לשמוע)', media: 'voice' }
  }
  if (type === 'imageMessage') return { text: file?.caption ?? '', media: 'image' }
  if (type === 'videoMessage') return { text: file?.caption ?? '', media: 'video' }
  if (type === 'documentMessage') return { text: [file?.fileName, file?.caption].filter(Boolean).join(' · '), media: 'file' }
  if (type === 'stickerMessage') return { text: '(סטיקר)', media: 'other' }
  return { text: `(${type || 'הודעה'})`, media: 'other' }
}

/** One notification from Green API. Messages of people who are not participants are not kept. */
export async function handleNotification(body: GreenNotification): Promise<'stored' | 'ignored'> {
  const type = body.typeWebhook
  if (type !== 'incomingMessageReceived' && type !== 'outgoingMessageReceived') return 'ignored'
  const chatId = body.senderData?.chatId ?? ''
  if (!chatId.endsWith('@c.us')) return 'ignored'
  const customer = await customerByChat(chatId)
  if (!customer) return 'ignored'
  if (body.idMessage && (await AdiMessage.exists({ waId: body.idMessage }))) return 'ignored'
  const content = await readContent(body)
  if (!content) return 'ignored'
  const at = body.timestamp ? new Date(body.timestamp * 1000) : new Date()
  const thread = await threadOf(customer._id)
  if (type === 'outgoingMessageReceived') {
    // Someone typed on the linked phone itself: a person from the team handles this conversation.
    await AdiMessage.create({ customerId: customer._id, role: 'team', kind: 'team', text: content.text, media: content.media, at, waId: body.idMessage ?? '', by: 'מהטלפון' })
    thread.lastTeamAt = at
    await thread.save()
    return 'stored'
  }
  await AdiMessage.create({ customerId: customer._id, role: 'customer', kind: 'customer', text: content.text, media: content.media, at, waId: body.idMessage ?? '' })
  thread.lastInboundAt = at
  // People often send a few messages in a row: Adi answers all of them after a short pause.
  // Old messages (from a time when the server was down) are only recorded.
  if (Date.now() - at.getTime() < 6 * HOUR) {
    thread.replyDue = new Date(Date.now() + 45_000)
    thread.replyTries = 0
  }
  await thread.save()
  return 'stored'
}

let inboxOn = false
/** Reads incoming messages all the time (long polling). */
export function startInbox(): void {
  if (inboxOn || !whatsappConfigured) return
  inboxOn = true
  void (async () => {
    for (;;) {
      try {
        const note = await receiveNotification(20)
        if (!note) continue
        try {
          await handleNotification(note.body)
        } catch (err) {
          console.error('Adi could not read a message', err)
        }
        await deleteNotification(note.receiptId).catch((err) => console.warn('Green API deleteNotification', err instanceof Error ? err.message : err))
      } catch (err) {
        console.warn('Adi inbox:', err instanceof Error ? err.message : err)
        await sleep(30_000)
      }
    }
  })()
}

// ---------- Answers ----------

type Context = { program: string; facts: string; memory: string; conversation: string; now: string; tickets: AdiTicketDoc[] }

async function contextFor(c: CustomerDoc, thread: AdiThreadDoc | null, options: { days?: number; newSince?: Date | null } = {}): Promise<Context> {
  const plan = await planOfCustomer(c)
  const [program, facts, tickets, recent] = await Promise.all([
    programOverview(plan),
    participantFacts(c, plan),
    AdiTicket.find({ customerId: c._id }).sort({ createdAt: -1 }).limit(20),
    AdiMessage.find({ customerId: c._id, ...(options.days ? { at: { $gte: new Date(Date.now() - options.days * DAY) } } : {}) })
      .sort({ at: -1 })
      .limit(options.days ? 120 : 40),
  ])
  const messages = recent.reverse()
  return { program, facts, tickets, memory: memoryText(thread, tickets), conversation: transcript(messages, options.newSince), now: nowLine() }
}

/** Applies what Adi learned from an answer: memory, commitments, numbers, status and alerts. */
async function apply(c: CustomerDoc, thread: AdiThreadDoc, tickets: AdiTicketDoc[], out: AdiReply): Promise<void> {
  const now = new Date()
  freshWeek(thread)
  for (const text of out.remember.map((t) => t.trim()).filter(Boolean).slice(0, 5)) thread.notes.push({ text: text.slice(0, 400), at: now })
  if (thread.notes.length > 60) thread.notes.splice(0, thread.notes.length - 60)
  const open = thread.commitments.filter((x) => !x.doneAt)
  for (const n of out.done) if (open[n - 1]) open[n - 1]!.doneAt = now
  for (const item of out.commitments.slice(0, 6)) {
    if (!item.text.trim()) continue
    const due = /^\d{4}-\d{2}-\d{2}$/.test(item.due) ? new Date(`${item.due}T18:00:00+02:00`) : null
    thread.commitments.push({ text: item.text.trim().slice(0, 300), at: now, due, doneAt: null })
  }
  if (thread.commitments.length > 40) thread.commitments.splice(0, thread.commitments.length - 40)
  for (const key of ['motivation', 'satisfaction', 'outreach', 'content', 'calls', 'deals', 'revenue'] as const) {
    const value = out.numbers[key]
    if (typeof value === 'number' && value >= 0) thread.set(`week.${key}`, value)
  }
  if (out.achievement.trim()) thread.set('week.achievement', out.achievement.trim().slice(0, 600))
  if (out.blocker.trim()) thread.set('week.blocker', out.blocker.trim().slice(0, 600))
  await setStatus(c, thread, out.status.level, out.status.reason)
  const answered = tickets.filter((t) => t.status === 'done' && !t.confirmedAt && t.doneAt && Date.now() - t.doneAt.getTime() < 10 * DAY)
  for (const n of out.confirmed) {
    const t = answered[n - 1]
    if (t) await AdiTicket.updateOne({ _id: t._id }, { $set: { confirmedAt: now } })
  }
  for (const alert of out.alerts.slice(0, 3)) if (alert.text.trim()) await raise(c, alert.kind, alert.owner, alert.text.trim())
  if (out.stop && c.whatsapp !== false) {
    c.whatsapp = false
    await c.save()
  }
}

async function answer(c: CustomerDoc, thread: AdiThreadDoc, s: AdiSettings): Promise<void> {
  const lastOurs = await AdiMessage.findOne({ customerId: c._id, role: { $in: ['adi', 'team'] } }).sort({ at: -1 }).select('at')
  const ctx = await contextFor(c, thread, { newSince: lastOurs?.at ?? null })
  const teamActive = Boolean(thread.lastTeamAt && Date.now() - thread.lastTeamAt.getTime() < 3 * HOUR)
  const out = await writeReply({ settings: s, program: ctx.program, facts: ctx.facts, memory: ctx.memory, conversation: ctx.conversation, now: ctx.now, teamActive })
  // An away message is not an answer: the silence goes on (for the "no answer" nudge and the status).
  if (!out.automatic) thread.lastHeardAt = thread.lastInboundAt
  await apply(c, thread, ctx.tickets, out)
  // A safety cap: an automatic reply on the other side must never start an endless exchange.
  const today = await AdiMessage.countDocuments({ customerId: c._id, role: 'adi', kind: 'reply', at: { $gte: new Date(Date.now() - DAY) } })
  if (out.reply.trim() && !teamActive && !thread.paused && today < 30) await sendToCustomer(c, 'reply', out.reply.trim(), { reply: true })
}

async function answerDue(s: AdiSettings): Promise<void> {
  const due = await AdiThread.find({ replyDue: { $ne: null, $lte: new Date() } }).limit(10)
  for (const thread of due) {
    const customer = await Customer.findById(thread.customerId)
    if (!customer || thread.paused || !(await inAudience(customer, s))) {
      thread.replyDue = null
      await thread.save()
      continue
    }
    // Still typing: wait for a quiet moment.
    if (thread.lastInboundAt && Date.now() - thread.lastInboundAt.getTime() < 40_000) continue
    if (!aiWorks()) {
      await AdiThread.updateOne({ _id: thread._id, replyDue: thread.replyDue }, { $set: { replyDue: new Date(Date.now() + 10 * MINUTE) } })
      continue
    }
    // Take the job atomically: a message that comes in meanwhile sets a new replyDue, and the save below must not erase it.
    const claimed = await AdiThread.updateOne({ _id: thread._id, replyDue: thread.replyDue }, { $set: { replyDue: null } })
    if (claimed.modifiedCount === 0) continue
    const tries = thread.replyTries
    try {
      await answer(customer, thread, s)
      await thread.save()
      if (tries) await AdiThread.updateOne({ _id: thread._id }, { $set: { replyTries: 0 } })
    } catch (err) {
      console.error(`Adi could not answer ${customer.id}`, err)
      if (tries + 1 < 3) await AdiThread.updateOne({ _id: thread._id, replyDue: null }, { $set: { replyDue: new Date(Date.now() + (tries + 1) * 5 * MINUTE), replyTries: tries + 1 } })
      else await AdiThread.updateOne({ _id: thread._id }, { $set: { replyTries: 0 } })
    }
  }
}

// ---------- Scheduled messages ----------

/** Yarin's text for this participant, adapted by Adi when that is on (and the plain text when the AI is away). */
export async function compose(c: CustomerDoc, thread: AdiThreadDoc | null, kind: AdiSlot | 'noTasks' | 'noReply' | 'followUp', s: AdiSettings, extra: Record<string, string> = {}): Promise<string> {
  const base = fillTemplate(s.templates[kind], { שם: firstName(c.name), קישור: site(), ...extra }, genderOf(c)).trim()
  if (!s.personalize || !aiWorks()) return base
  try {
    const ctx = await contextFor(c, thread)
    return await writeScheduled({ settings: s, program: ctx.program, facts: ctx.facts, memory: ctx.memory, conversation: ctx.conversation, now: ctx.now, kind, base })
  } catch (err) {
    console.warn(`Adi wrote ${kind} from the plain text`, err instanceof Error ? err.message : err)
    return base
  }
}

/** Not in the middle of a conversation, and not twice in a short time. */
function calm(thread: AdiThreadDoc): boolean {
  if (thread.paused || thread.replyDue) return false
  if (thread.lastInboundAt && Date.now() - thread.lastInboundAt.getTime() < 20 * MINUTE) return false
  return !(thread.lastTeamAt && Date.now() - thread.lastTeamAt.getTime() < 3 * HOUR)
}

async function slots(s: AdiSettings, now: ReturnType<typeof israelTime>, people: CustomerDoc[]): Promise<void> {
  for (const slot of ADI_SLOTS) {
    const cfg = s.slots[slot]
    const start = minutesOf(cfg.time)
    if (!cfg.on || cfg.day !== now.weekday || now.minutes < start || now.minutes > start + 180) continue
    for (const c of people) {
      const key = `adi:${slot}:${c.id}:${now.date}`
      if (await WhatsAppMessage.exists({ key })) continue
      const thread = await threadOf(c._id)
      // The weekly rhythm starts the day after Adi introduced herself.
      if (!thread.introducedAt || Date.now() - thread.introducedAt.getTime() < 20 * HOUR || !calm(thread)) continue
      await sendToCustomer(c, slot, await compose(c, thread, slot, s), { key })
    }
  }
}

async function introductions(people: CustomerDoc[]): Promise<void> {
  for (const c of people) {
    const thread = await threadOf(c._id)
    if (thread.introducedAt || !calm(thread)) continue
    const key = `adi:intro:${c.id}`
    if (await WhatsAppMessage.exists({ key })) continue
    const text = await welcomeText(c, null)
    if (await sendToCustomer(c, 'intro', text, { key })) {
      thread.introducedAt = new Date()
      await thread.save()
    }
  }
}

/** One nudge a day at most: missions that do not move, or no answer to Adi. */
async function nudges(s: AdiSettings, now: ReturnType<typeof israelTime>, people: CustomerDoc[]): Promise<void> {
  if (now.weekday > 4 || now.minutes < 11 * 60 || now.minutes > 19 * 60) return
  for (const c of people) {
    const thread = await threadOf(c._id)
    if (!thread.introducedAt || !calm(thread)) continue
    const lastAdi = await AdiMessage.findOne({ customerId: c._id, role: 'adi' }).sort({ at: -1 }).select('at')
    if (lastAdi && Date.now() - lastAdi.at.getTime() < 20 * HOUR) continue
    const nudged = (thread.nudgedAt ?? {}) as Record<string, string>
    const since = (key: string) => (nudged[key] ? Date.now() - new Date(nudged[key]).getTime() : Infinity)
    const heard = thread.lastHeardAt ?? thread.introducedAt!
    const silent = Date.now() - heard.getTime()
    const unanswered = await AdiMessage.countDocuments({ customerId: c._id, role: 'adi', at: { $gt: heard } })

    // Silence for a long time: red, and Yarin hears about it once.
    if (silent >= 10 * DAY && thread.status !== 'red') await setStatus(c, thread, 'red', `לא עונה לעדי כבר ${Math.floor(silent / DAY)} ימים`)

    let kind: 'noReply' | 'noTasks' | null = null
    if (unanswered >= 2 && silent >= s.noReplyDays * DAY && since('noReply') >= 7 * DAY) kind = 'noReply'
    else {
      const progress = (await lastProgress(c)) ?? c.planAssignedAt ?? c.createdAt
      if (progress && Date.now() - progress.getTime() >= s.noTasksDays * DAY && since('noTasks') >= 7 * DAY) kind = 'noTasks'
    }
    if (!kind) {
      if (thread.isModified()) await thread.save()
      continue
    }
    if (await sendToCustomer(c, kind, await compose(c, thread, kind, s), { key: `adi:${kind}:${c.id}:${now.date}` })) {
      thread.set('nudgedAt', { ...nudged, [kind]: new Date().toISOString() })
    }
    await thread.save()
  }
}

/** A request that Yarin or Oren marked as handled: the next day Adi checks that the participant got an answer. */
async function followUps(s: AdiSettings, now: ReturnType<typeof israelTime>): Promise<void> {
  if (now.minutes < 9 * 60 || now.minutes > 20 * 60) return
  const due = await AdiTicket.find({ status: 'done', followUpAt: { $ne: null, $lte: new Date() }, followedUpAt: null, confirmedAt: null }).limit(10)
  for (const ticket of due) {
    ticket.followedUpAt = new Date()
    await ticket.save()
    const c = await Customer.findById(ticket.customerId)
    if (!c || !(await adiTalksTo(c, s))) continue
    const thread = await threadOf(c._id)
    if (!calm(thread)) {
      ticket.followedUpAt = null
      ticket.followUpAt = new Date(Date.now() + 2 * HOUR)
      await ticket.save()
      continue
    }
    const topic = ticket.text.replace(/\s+/g, ' ').slice(0, 80)
    await sendToCustomer(c, 'followUp', await compose(c, thread, 'followUp', s, { נושא: topic }), { key: `adi:followUp:${ticket.id}` })
  }
  // Still open after two days: one reminder to Yarin.
  const stale = await AdiTicket.find({ status: 'open', remindedAt: null, kind: { $nin: ['win'] }, createdAt: { $lte: new Date(Date.now() - 2 * DAY) } }).limit(10)
  for (const ticket of stale) {
    ticket.remindedAt = new Date()
    await ticket.save()
    const c = await Customer.findById(ticket.customerId).select('name')
    const text = [`⏰ עדי | עדיין פתוח אצל ${c?.name ?? 'לקוח'} (${KIND_LABEL[ticket.kind as AdiTicketKind]})`, ticket.text, site() && `${site()}/admin/adi`].filter(Boolean).join('\n')
    await notifyAdmins('adminAdi', `adi-stale:${ticket.id}`, text).catch((err) => console.error('Adi alert', err))
  }
}

// ---------- The weekly reports ----------

const LEVEL_ICON: Record<AdiLevel, string> = { green: '🟢', yellow: '🟡', red: '🔴' }

export async function buildReport(c: CustomerDoc, s: AdiSettings, week = weekKey()) {
  const thread = await threadOf(c._id)
  freshWeek(thread)
  const ctx = await contextFor(c, thread, { days: 14 })
  const out = await writeReport({ settings: s, program: ctx.program, facts: ctx.facts, memory: ctx.memory, conversation: ctx.conversation, now: ctx.now, week })
  const num = (v: number) => (typeof v === 'number' && v >= 0 ? v : null)
  const report = await AdiReport.findOneAndUpdate(
    { customerId: c._id, week },
    {
      $set: {
        status: out.status.level,
        statusReason: out.status.reason,
        tasks: num(out.tasks) === null ? null : Math.min(100, Math.round(out.tasks)),
        motivation: num(out.motivation),
        satisfaction: num(out.satisfaction),
        outreach: num(out.outreach),
        content: num(out.content),
        calls: num(out.calls),
        deals: num(out.deals),
        revenue: num(out.revenue),
        achievement: out.achievement,
        blocker: out.blocker,
        actionYarin: out.actionYarin,
        actionOren: out.actionOren,
        recommendation: out.recommendation,
        summary: out.summary,
      },
    },
    { upsert: true, returnDocument: 'after' },
  )
  await setStatus(c, thread, out.status.level, out.status.reason)
  await thread.save()
  return report!
}

async function weeklyReports(s: AdiSettings, now: ReturnType<typeof israelTime>, people: CustomerDoc[]): Promise<void> {
  const start = minutesOf(s.report.time)
  if (!s.report.on || now.weekday !== s.report.day || now.minutes < start || now.minutes > start + 240 || !aiWorks()) return
  const week = weekKey()
  const summaryKey = `adi:reports:${week}`
  if (await WhatsAppMessage.exists({ key: new RegExp(`^${summaryKey}:`) })) return
  const lines: { level: AdiLevel; line: string }[] = []
  for (const c of people) {
    let report = await AdiReport.findOne({ customerId: c._id, week })
    if (!report) {
      try {
        report = await buildReport(c, s, week)
      } catch (err) {
        console.error(`Adi could not write the report of ${c.id}`, err)
        continue
      }
    }
    lines.push({ level: report.status as AdiLevel, line: `${LEVEL_ICON[report.status as AdiLevel]} ${c.name}: ${report.blocker || report.statusReason}` })
  }
  if (lines.length === 0) return
  const order: AdiLevel[] = ['red', 'yellow', 'green']
  lines.sort((a, b) => order.indexOf(a.level) - order.indexOf(b.level))
  const text = ['📋 עדי | הדוחות השבועיים מוכנים', '', ...lines.map((l) => l.line), ...(site() ? [`\nהדוח המלא של כל לקוח:\n${site()}/admin/adi`] : [])].join('\n')
  await notifyAdmins('adminAdi', summaryKey, text)
}

// ---------- The loop ----------

let busy = false
/** Called every minute by the WhatsApp loop. */
export async function adiTick(w: WhatsAppSettings): Promise<void> {
  if (busy || !w.kinds.adi) return
  busy = true
  try {
    const s = await adiSettings()
    if (s.audience === 'none') return
    await answerDue(s)
    const now = israelTime(new Date())
    // Adi writes on her own only from 09:00 to 20:00, Sunday to Friday noon.
    const daytime = now.weekday < 5 ? now.minutes >= 9 * 60 && now.minutes <= 20 * 60 : now.weekday === 5 && now.minutes >= 9 * 60 && now.minutes <= 12 * 60 + 30
    if (!daytime) return
    const people = await audience(s)
    await introductions(people)
    await slots(s, now, people)
    await followUps(s, now)
    await nudges(s, now, people)
    await weeklyReports(s, now, people)
  } catch (err) {
    console.error('Adi stopped early', err)
  } finally {
    busy = false
  }
}

// ---------- For the admin page ----------

/** Adi's answer to a conversation that an admin writes in the test page. Nothing is saved or sent. */
export async function testReply(c: CustomerDoc, messages: { role: 'customer' | 'adi'; text: string }[]): Promise<AdiReply> {
  const thread = await AdiThread.findOne({ customerId: c._id })
  const plan = await planOfCustomer(c)
  const tickets = await AdiTicket.find({ customerId: c._id }).sort({ createdAt: -1 }).limit(20)
  const s = await adiSettings()
  const now = Date.now()
  const lastOurs = messages.map((m) => m.role).lastIndexOf('adi')
  const items = messages.map((m, i) => ({ role: m.role, text: m.text, media: '' as const, by: '', at: new Date(now - (messages.length - i) * MINUTE) }))
  const conversation = transcript(items, lastOurs >= 0 ? items[lastOurs]!.at : new Date(0))
  return writeReply({
    settings: s,
    program: await programOverview(plan),
    facts: await participantFacts(c, plan),
    memory: memoryText(thread, tickets),
    conversation,
    now: nowLine(),
    teamActive: false,
  })
}
