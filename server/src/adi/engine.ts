import type { Types } from 'mongoose'
import { adiKnowledge, knowledgeText, usedItems, type AdiKnowledgeItem } from '../ai/adiKnowledge.ts'
import { aiWorks } from '../ai/claude.ts'
import { voiceText } from '../ai/media.ts'
import { env } from '../env.ts'
import { adiHeardMeetingTask } from '../meetingTasks.ts'
import {
  AdiMeeting,
  AdiMessage,
  AdiReport,
  AdiThread,
  AdiTicket,
  type AdiLevel,
  type AdiMeetingDoc,
  type AdiMessageKind,
  type AdiThreadDoc,
  type AdiTicketDoc,
  type AdiTicketKind,
} from '../models/Adi.ts'
import { ActionLog, logAction } from '../models/ActionLog.ts'
import { AutoDraft } from '../models/AutoDraft.ts'
import { Customer, type CustomerDoc } from '../models/Customer.ts'
import { FollowTask, type FollowTaskDoc } from '../models/FollowTask.ts'
import { WhatsAppMessage } from '../models/WhatsApp.ts'
import { holdForApproval, levelFor } from '../privacy.ts'
import { chatIdOf, deleteNotification, downloadFile, receiveNotification, whatsappConfigured, type GreenNotification } from '../whatsapp/greenApi.ts'
import { enqueue, israelTime, linkedChat, notifyAdmins, type WhatsAppSettings } from '../whatsapp/notify.ts'
import { memoryText, transcript, writeReply, writeReport, writeScheduled, type AdiReply } from './brain.ts'
import {
  firstName,
  genderOf,
  lastActivity,
  lastProgress,
  lessonMaterial,
  meetingsText,
  nowLine,
  openMeetingTasks,
  participantFacts,
  planOfCustomer,
  programOverview,
  statusSignals,
  weekKey,
} from './context.ts'
import { adiSettings, ADI_SLOTS, fillTemplate, type AdiSettings, type AdiSlot, type NewMessage } from './settings.ts'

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

// ---------- No double or crowded messages (PDF task 55) ----------

/** The messages that Adi sends on her own schedule (not her answers, not the welcome, not the team's messages). */
const SCHEDULED: readonly AdiMessageKind[] = ['weekStart', 'midWeek', 'weekEnd', 'noTasks', 'noReply', 'followUp', 'prep', 'overdue', 'followTask', 'serviceRemind', 'serviceAdapt']
const SCHEDULED_NAME: Partial<Record<AdiMessageKind, string>> = {
  weekStart: 'פתיחת שבוע',
  midWeek: 'בקרת אמצע שבוע',
  weekEnd: 'סיכום שבועי',
  noTasks: 'תזכורת משימות',
  noReply: 'תזכורת כשאין תשובה',
  followUp: 'בדיקה שהבקשה קיבלה מענה',
  prep: 'הכנה לפגישה',
  overdue: 'בדיקת משימה מהפגישה',
  followTask: 'בדיקת משימת המשך',
  serviceRemind: 'שירות: תזכורת ביצוע',
  serviceAdapt: 'שירות: בירור חסם',
}
const sameText = (a: string, b: string) => a.replace(/\s+/g, ' ').trim() === b.replace(/\s+/g, ' ').trim()

/**
 * Why a scheduled message must wait, or null when it may go. A participant gets at most two scheduled messages a
 * day, three hours apart, one of each kind, and never the same words twice in three days. Answers to the
 * participant's own messages are not limited here (calm() and the daily cap of answers handle them).
 */
export async function holdReason(customerId: Types.ObjectId, kind: AdiMessageKind, text?: string): Promise<string | null> {
  if (!SCHEDULED.includes(kind)) return null
  const recent = await AdiMessage.find({ customerId, role: 'adi', kind: { $in: SCHEDULED }, at: { $gte: new Date(Date.now() - 3 * DAY) } })
    .sort({ at: -1 })
    .select('kind text at')
  const day = israelTime(new Date()).date
  const today = recent.filter((m) => israelTime(m.at).date === day)
  if (recent[0] && Date.now() - recent[0].at.getTime() < 3 * HOUR) return 'הודעה מתוזמנת אחרת יצאה לפני פחות משלוש שעות.'
  // The preparation for a meeting is not held for the daily cap: a day later the meeting may already be over.
  if (today.length >= 2 && kind !== 'prep') return 'כבר יצאו היום שתי הודעות מתוזמנות.'
  if (today.some((m) => m.kind === kind)) return 'הודעה מאותו סוג כבר יצאה היום.'
  if (text && recent.some((m) => sameText(m.text, text))) return 'אותו נוסח בדיוק כבר יצא בשלושת הימים האחרונים.'
  return null
}

/** true when the message waits. The reason goes into the action log once a day for each kind. */
async function held(c: CustomerDoc, kind: AdiMessageKind, text?: string): Promise<boolean> {
  const reason = await holdReason(c._id, kind, text)
  if (!reason) return false
  const name = SCHEDULED_NAME[kind] ?? kind
  if (!(await ActionLog.exists({ kind: 'adiHeld', customerId: c._id, text: name, at: { $gte: new Date(Date.now() - 20 * HOUR) } }))) {
    await logAction({ kind: 'adiHeld', actor: 'עדי', customerId: c._id, to: c.name, text: name, result: 'skipped', detail: reason })
  }
  return true
}

// ---------- Sending ----------

/**
 * Every message to a participant goes out here. Adi's own messages follow the automation level (PDF task 67): in the
 * trial level they are only kept, in the approval level they wait for Yarin or Oran; then true means "handled", so
 * that the caller marks the step as done and does not write it again. The team's own messages are never held.
 */
export async function sendToCustomer(c: CustomerDoc, kind: AdiMessageKind, text: string, options: { key?: string; reply?: boolean; by?: string; knowledge?: string[] } = {}): Promise<boolean> {
  if (await held(c, kind, text)) return false
  const key = options.key ?? `adi:${kind}:${c.id}:${Date.now()}`
  if (kind !== 'team') {
    const level = await levelFor(c._id)
    if (level !== 'auto') return holdForApproval({ customerId: c._id, name: c.name, key, channel: 'adi', kind, text, reply: options.reply, level })
  }
  const queued = await enqueue({ key, kind: 'adi', phone: c.phone, toName: c.name, customerId: c._id, text, reply: options.reply })
  if (!queued) return false
  await AdiMessage.create({ customerId: c._id, role: kind === 'team' ? 'team' : 'adi', kind, text, by: options.by ?? '', outboxKey: key, knowledge: options.knowledge ?? [] })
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
  payment: '💳 תשלום',
}
const OWNER_LABEL = { yarin: 'לירין', oren: 'לאורן', both: 'לירין ולאורן' } as const

/** A handoff to Yarin or Oran (PDF task 53): the facts, what led to it, and Adi's recommended next action. */
async function raise(c: CustomerDoc, kind: AdiTicketKind, owner: 'yarin' | 'oren' | 'both', text: string, more: { context?: string; recommendation?: string } = {}): Promise<AdiTicketDoc> {
  const context = more.context?.trim().slice(0, 1000) ?? ''
  const recommendation = more.recommendation?.trim().slice(0, 500) ?? ''
  const ticket = await AdiTicket.create({ customerId: c._id, kind, owner, text: text.slice(0, 1000), context, recommendation })
  const message = [
    `🔔 עדי | ${c.name}`,
    `${KIND_LABEL[kind]} · ${OWNER_LABEL[owner]}`,
    '',
    text,
    ...(context ? ['', `הרקע: ${context}`] : []),
    ...(recommendation ? ['', `ההמלצה של עדי: ${recommendation}`] : []),
    ...(site() ? [`\n${site()}/admin/customers/${c.id}#adi`] : []),
  ].join('\n')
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

type Context = { program: string; knowledge: AdiKnowledgeItem[]; facts: string; memory: string; conversation: string; now: string; tickets: AdiTicketDoc[]; meetings: AdiMeetingDoc[] }

/** The program, and after it the approved knowledge that Adi may use (PDF tasks 56–59). */
const withKnowledge = (program: string, items: AdiKnowledgeItem[]) => [program, knowledgeText(items)].filter(Boolean).join('\n\n')
type Said = Pick<InstanceType<typeof AdiMessage>, 'role' | 'text' | 'media' | 'at' | 'by'>

const OWNER_NAME = { yarin: 'Yarin', oren: 'Oren', both: 'Yarin and Oren' } as const

/** The latest meeting summaries (Adi numbers their open tasks in this order). */
const recentMeetings = (c: CustomerDoc) => AdiMeeting.find({ customerId: c._id }).sort({ at: -1 }).limit(3)

/** Everything about one participant that Adi reads, besides the program. */
async function factsFor(c: CustomerDoc, thread: AdiThreadDoc | null, meetings: AdiMeetingDoc[], said: string, s: AdiSettings): Promise<string> {
  const plan = await planOfCustomer(c)
  const heard = thread?.lastHeardAt ?? thread?.introducedAt ?? null
  const [facts, material, unanswered] = await Promise.all([
    participantFacts(c, plan),
    lessonMaterial(c, plan, said).catch(() => ''),
    heard ? AdiMessage.countDocuments({ customerId: c._id, role: 'adi', at: { $gt: heard } }) : Promise.resolve(0),
  ])
  const signals = await statusSignals(c, thread, meetings, unanswered)
  return [facts, meetingsText(meetings, thread), signals, `## Payments\nThe owner of payments (for a "payment" alert): ${OWNER_NAME[s.paymentsOwner]}.`, material].filter(Boolean).join('\n\n')
}

async function contextFor(c: CustomerDoc, thread: AdiThreadDoc | null, s: AdiSettings, options: { days?: number; newSince?: Date | null } = {}): Promise<Context> {
  const plan = await planOfCustomer(c)
  const [program, knowledge, tickets, recent, meetings] = await Promise.all([
    programOverview(plan),
    adiKnowledge('live'),
    AdiTicket.find({ customerId: c._id }).sort({ createdAt: -1 }).limit(20),
    AdiMessage.find({ customerId: c._id, ...(options.days ? { at: { $gte: new Date(Date.now() - options.days * DAY) } } : {}) })
      .sort({ at: -1 })
      .limit(options.days ? 120 : 40),
    recentMeetings(c),
  ])
  const messages = recent.reverse()
  const said = messages.filter((m) => m.role === 'customer' && (!options.newSince || m.at > options.newSince)).slice(-8).map((m) => m.text).join('\n')
  const facts = await factsFor(c, thread, meetings, said, s)
  return { program: withKnowledge(program, knowledge.items), knowledge: knowledge.items, facts, tickets, meetings, memory: memoryText(thread, tickets), conversation: transcript(messages, options.newSince), now: nowLine() }
}

/** Applies what Adi learned from an answer: memory, commitments, meeting tasks, stuck tasks, numbers, status and alerts. */
async function apply(c: CustomerDoc, thread: AdiThreadDoc, ctx: Pick<Context, 'tickets' | 'meetings'>, out: AdiReply, s: AdiSettings): Promise<void> {
  const { tickets } = ctx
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
  // Tasks from the meetings that they did.
  const meetingTasks = openMeetingTasks(ctx.meetings)
  const changed = new Set<AdiMeetingDoc>()
  const heard: AdiMeetingDoc['tasks'][number][] = []
  for (const n of out.meetingDone) {
    const item = meetingTasks[n - 1]
    if (!item) continue
    item.task.doneAt = now
    changed.add(item.meeting)
    heard.push(item.task)
  }
  for (const meeting of changed) await meeting.save()
  // The follow-up task of each one is handed in, and waits for Yarin's approval.
  for (const task of heard) await adiHeardMeetingTask(task).catch((err) => console.error('Adi meeting task hand-in', err))
  // Tasks that do not move, and why; and the ones that move again.
  const stuck = thread.blocks.filter((b) => !b.resolvedAt)
  for (const n of out.resolved) if (stuck[n - 1]) stuck[n - 1]!.resolvedAt = now
  for (const block of out.blocks.slice(0, 4)) {
    const task = block.task.trim().slice(0, 300)
    if (!task) continue
    const same = thread.blocks.find((b) => !b.resolvedAt && b.task === task)
    if (same) {
      same.reason = block.reason
      same.detail = block.detail.trim().slice(0, 500)
      same.at = now
    } else thread.blocks.push({ task, reason: block.reason, detail: block.detail.trim().slice(0, 500), at: now, resolvedAt: null })
  }
  if (thread.blocks.length > 30) thread.blocks.splice(0, thread.blocks.length - 30)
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
  // Payments always go to the person defined as responsible for them.
  for (const alert of out.alerts.slice(0, 3)) {
    if (alert.text.trim()) await raise(c, alert.kind, alert.kind === 'payment' ? s.paymentsOwner : alert.owner, alert.text.trim(), { context: alert.context, recommendation: alert.recommendation })
  }
  if (out.stop && c.whatsapp !== false) {
    c.whatsapp = false
    await c.save()
  }
}

async function answer(c: CustomerDoc, thread: AdiThreadDoc, s: AdiSettings): Promise<void> {
  const lastOurs = await AdiMessage.findOne({ customerId: c._id, role: { $in: ['adi', 'team'] } }).sort({ at: -1 }).select('at')
  const ctx = await contextFor(c, thread, s, { newSince: lastOurs?.at ?? null })
  const teamActive = Boolean(thread.lastTeamAt && Date.now() - thread.lastTeamAt.getTime() < 3 * HOUR)
  const out = await writeReply({ settings: s, program: ctx.program, facts: ctx.facts, memory: ctx.memory, conversation: ctx.conversation, now: ctx.now, teamActive })
  // An away message is not an answer: the silence goes on (for the "no answer" nudge and the status).
  if (!out.automatic) thread.lastHeardAt = thread.lastInboundAt
  await apply(c, thread, ctx, out, s)
  // A safety cap: an automatic reply on the other side must never start an endless exchange.
  const today = await AdiMessage.countDocuments({ customerId: c._id, role: 'adi', kind: 'reply', at: { $gte: new Date(Date.now() - DAY) } })
  // The admins see which approved knowledge the answer relied on (PDF task 58).
  const knowledge = usedItems(ctx.knowledge, out.used).map((item) => item.title)
  if (out.reply.trim() && !teamActive && !thread.paused && today < 30) await sendToCustomer(c, 'reply', out.reply.trim(), { reply: true, knowledge })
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

export type ComposeKind = AdiSlot | 'noTasks' | 'noReply' | 'followUp' | NewMessage

/** Yarin's text for this participant, adapted by Adi when that is on (and the plain text when the AI is away). */
export async function compose(c: CustomerDoc, thread: AdiThreadDoc | null, kind: ComposeKind, s: AdiSettings, extra: Record<string, string> = {}): Promise<string> {
  const base = fillTemplate(s.templates[kind], { שם: firstName(c.name), קישור: site(), ...extra }, genderOf(c)).trim()
  if (!s.personalize || !aiWorks()) return base
  try {
    const ctx = await contextFor(c, thread, s)
    return await writeScheduled({ settings: s, program: ctx.program, facts: ctx.facts, memory: ctx.memory, conversation: ctx.conversation, now: ctx.now, kind, base })
  } catch (err) {
    console.warn(`Adi wrote ${kind} from the plain text`, err instanceof Error ? err.message : err)
    return base
  }
}

/** The message with this key already went out, or it was kept for the team (trial or approval level). */
const handled = async (key: string) => Boolean((await WhatsAppMessage.exists({ key })) || (await AutoDraft.exists({ key })))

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
      if (await handled(key)) continue
      const thread = await threadOf(c._id)
      // The weekly rhythm starts the day after Adi introduced herself.
      if (!thread.introducedAt || Date.now() - thread.introducedAt.getTime() < 20 * HOUR || !calm(thread)) continue
      // A message that must wait is checked before Adi writes it (the writing costs an AI call).
      if (await held(c, slot)) continue
      await sendToCustomer(c, slot, await compose(c, thread, slot, s), { key })
    }
  }
}

async function introductions(people: CustomerDoc[]): Promise<void> {
  for (const c of people) {
    const thread = await threadOf(c._id)
    if (thread.introducedAt || !calm(thread)) continue
    const key = `adi:intro:${c.id}`
    if (await handled(key)) continue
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

    // Silence: the contact fades (orange) after a week; gone from everything for two weeks is a risk of leaving (red,
    // and Yarin hears about it once).
    if (unanswered >= 2 && silent >= 7 * DAY && (thread.status === 'green' || thread.status === 'yellow' || !thread.status)) {
      await setStatus(c, thread, 'orange', `לא עונה לעדי כבר ${Math.floor(silent / DAY)} ימים`)
    }
    if (silent >= 14 * DAY && thread.status !== 'red') {
      const idle = Math.floor((Date.now() - (await lastActivity(c)).getTime()) / DAY)
      if (idle >= 14) await setStatus(c, thread, 'red', `לא עונה לעדי ${Math.floor(silent / DAY)} ימים, ובלי פעילות במערכת ${idle} ימים`)
    }

    let kind: 'noReply' | 'noTasks' | null = null
    if (unanswered >= 2 && silent >= s.noReplyDays * DAY && since('noReply') >= 7 * DAY) kind = 'noReply'
    else {
      const progress = (await lastProgress(c)) ?? c.planAssignedAt ?? c.createdAt
      if (progress && Date.now() - progress.getTime() >= s.noTasksDays * DAY && since('noTasks') >= 7 * DAY) kind = 'noTasks'
    }
    if (!kind || (await held(c, kind))) {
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
    if (!calm(thread) || (await held(c, 'followUp'))) {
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

// ---------- Meetings: the preparation the day before, and tasks whose date passed ----------

const WEEKDAY_HE = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת']
const WITH_HE = { yarin: 'ירין', oren: 'אורן', both: 'ירין ואורן' } as const
const KIND_HE: Record<NewMessage, string> = {
  prep: 'ההכנה לפגישה',
  overdue: 'הבדיקה של משימה מהפגישה',
  followTask: 'הבדיקה של משימת המשך',
  serviceRemind: 'תזכורת הביצוע',
  serviceAdapt: 'בירור החסם',
}
const hhmm = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`

/** The moment of `date` (YYYY-MM-DD) at `minutes` after midnight, Israel time. */
export function israelAt(date: string, minutes: number): Date {
  const [y = 2000, m = 1, d = 1] = date.split('-').map(Number)
  const guess = Date.UTC(y, m - 1, d, 0, minutes)
  const t = israelTime(new Date(guess))
  const [ty = 2000, tm = 1, td = 1] = t.date.split('-').map(Number)
  const offset = Date.UTC(ty, tm - 1, td, 0, t.minutes) - guess
  return new Date(guess - offset)
}

/** When the preparation for a meeting goes out: the day before at prepTime; for a meeting on Sunday (or Saturday), Friday at 09:30. */
export function prepMomentOf(meetingAt: Date, prepTime: string): Date {
  const t = israelTime(meetingAt)
  const [y = 2000, m = 1, d = 1] = t.date.split('-').map(Number)
  const back = t.weekday === 0 ? 2 : 1
  const day = new Date(Date.UTC(y, m - 1, d - back, 12))
  const date = day.toISOString().slice(0, 10)
  return israelAt(date, israelTime(day).weekday >= 5 ? 9 * 60 + 30 : minutesOf(prepTime))
}

/** The values of the meeting texts: {מי} and {מתי} for the preparation. */
export function meetingValues(thread: Pick<AdiThreadDoc, 'nextMeetingAt' | 'nextMeetingWith'> | null): Record<string, string> {
  const at = thread?.nextMeetingAt
  if (!at) return { מי: 'ירין ואורן', מתי: 'מחר' }
  const t = israelTime(at)
  return { מי: WITH_HE[(thread.nextMeetingWith || 'both') as keyof typeof WITH_HE] ?? 'ירין ואורן', מתי: `יום ${WEEKDAY_HE[t.weekday]} ב-${hhmm(t.minutes)}` }
}

/** The values for a check of meeting tasks whose date passed: {משימה} and {תאריך}. */
export function overdueValues(meeting: AdiMeetingDoc): Record<string, string> {
  const open = meeting.tasks.filter((t) => !t.doneAt).map((t) => t.text)
  const names = open.length > 1 ? `${open.slice(0, -1).slice(0, 2).join('”, „')}” ו„${open.at(-1)}` : (open[0] ?? '')
  const due = meeting.due ? israelTime(meeting.due).date.split('-').reverse().slice(0, 2).join('.') : ''
  return { משימה: names, תאריך: due }
}

/**
 * A new kind of automatic message goes out by its mode: off, team (a rehearsal: Yarin and Oren get the message that
 * would have gone to the participant, and the participant gets nothing), or live. Each event is handled once.
 */
async function deliver(c: CustomerDoc, thread: AdiThreadDoc, kind: NewMessage, event: string, extra: Record<string, string>, s: AdiSettings): Promise<boolean> {
  const mode = s.modes[kind]
  if (mode === 'off') return false
  const marks = { ...((thread.nudgedAt ?? {}) as Record<string, string>) }
  if (marks[event] || (await held(c, kind))) return false
  const text = await compose(c, thread, kind, s, extra)
  let done = false
  if (mode === 'live') done = await sendToCustomer(c, kind, text, { key: `adi:${event}:${c.id}` })
  else if (await held(c, kind, text)) return false
  else {
    const lines = [`🧪 עדי | חזרה: ${KIND_HE[kind]} של ${c.name}`, 'ההודעה לא נשלחה ללקוח. כך היא הייתה נראית:', '', text]
    if (site()) lines.push('', `כדי שההודעות האלה יישלחו ללקוחות: ${site()}/admin/adi → הגדרות`)
    await notifyAdmins('adminAdi', `adi-rehearsal:${event}:${c.id}`, lines.join('\n'))
    done = true
  }
  if (done) {
    // Keep the marks of the last 60 days.
    for (const [key, at] of Object.entries(marks)) if (/^(prep|overdue|follow|service):/.test(key) && Date.now() - new Date(at).getTime() > 60 * DAY) delete marks[key]
    thread.set('nudgedAt', { ...marks, [event]: new Date().toISOString() })
    await thread.save()
  }
  return done
}

/** The service centre's messages (server/src/service): one per event, by the mode of the kind (off by default). */
export async function deliverService(c: CustomerDoc, kind: 'serviceRemind' | 'serviceAdapt', event: string, extra: Record<string, string>): Promise<'off' | 'held' | 'team' | 'live'> {
  const s = await adiSettings()
  const mode = s.modes[kind]
  if (mode === 'off') return 'off'
  if (!(await adiTalksTo(c, s))) return 'held'
  const thread = await threadOf(c._id)
  if (thread.paused) return 'held'
  return (await deliver(c, thread, kind, `service:${event}`, extra, s)) ? mode : 'held'
}

/** The day before a meeting: a personal message (what they did, what is open, what to prepare). */
async function meetingPreps(s: AdiSettings, people: CustomerDoc[]): Promise<void> {
  if (s.modes.prep === 'off') return
  for (const c of people) {
    const thread = await threadOf(c._id)
    const at = thread.nextMeetingAt
    if (!at || !thread.introducedAt || !calm(thread)) continue
    const from = prepMomentOf(at, s.prepTime)
    // A meeting that was set late still gets its preparation, but not in the last three hours before it.
    if (Date.now() < from.getTime() || Date.now() > at.getTime() - 3 * HOUR) continue
    const lastAdi = await AdiMessage.findOne({ customerId: c._id, role: 'adi' }).sort({ at: -1 }).select('at')
    if (lastAdi && Date.now() - lastAdi.at.getTime() < HOUR) continue
    await deliver(c, thread, 'prep', `prep:${at.toISOString()}`, meetingValues(thread), s).catch((err) => console.error(`Adi prep ${c.id}`, err))
  }
}

/** Tasks from the last meeting whose date passed: Adi asks once what stopped them, to help (not to push). */
async function overdueTasks(s: AdiSettings, now: ReturnType<typeof israelTime>, people: CustomerDoc[]): Promise<void> {
  if (s.modes.overdue === 'off' || now.weekday > 4 || now.minutes < 11 * 60 || now.minutes > 19 * 60) return
  for (const c of people) {
    const meeting = await AdiMeeting.findOne({ customerId: c._id }).sort({ at: -1 })
    if (!meeting?.due || !meeting.tasks.some((t) => !t.doneAt)) continue
    const late = Date.now() - meeting.due.getTime()
    if (late < 12 * HOUR || late > 14 * DAY) continue
    const thread = await threadOf(c._id)
    if (!thread.introducedAt || !calm(thread)) continue
    // A meeting in the next two days: the preparation covers what is open.
    if (thread.nextMeetingAt && thread.nextMeetingAt.getTime() > Date.now() && thread.nextMeetingAt.getTime() - Date.now() < 2 * DAY) continue
    const lastAdi = await AdiMessage.findOne({ customerId: c._id, role: 'adi' }).sort({ at: -1 }).select('at')
    if (lastAdi && Date.now() - lastAdi.at.getTime() < 4 * HOUR) continue
    const sent = await deliver(c, thread, 'overdue', `overdue:${meeting.id}`, overdueValues(meeting), s).catch((err) => {
      console.error(`Adi overdue ${c.id}`, err)
      return false
    })
    if (sent) {
      for (const t of meeting.tasks) if (!t.doneAt) t.checkedAt = new Date()
      await meeting.save()
    }
  }
}

// ---------- Personal follow-up tasks (PDF task 50) ----------

const shortDay = (d: Date) => israelTime(d).date.split('-').reverse().slice(0, 2).join('.')

/**
 * The follow-up task that Adi should check now, and the event that marks it: a task that came back for a fix three
 * days ago or more and was not handed in again, or a due date that passed (from 12 hours to two weeks late; not for
 * tasks from a meeting summary, which the meeting check covers). Required
 * tasks come first, then high priority, then the oldest. Each event is checked once.
 */
export function followTaskCheck(tasks: FollowTaskDoc[], marks: Record<string, string>, now = Date.now()): { task: FollowTaskDoc; event: string; values: Record<string, string> } | null {
  const rank = (t: FollowTaskDoc) => (t.required ? 0 : 2) + (t.priority === 'high' ? 0 : 1)
  const sorted = [...tasks].sort((a, b) => rank(a) - rank(b) || (a.dueAt ?? a.createdAt).getTime() - (b.dueAt ?? b.createdAt).getTime())
  for (const t of sorted) {
    if (t.status !== 'open' && t.status !== 'returned') continue
    const last = t.handIns[t.handIns.length - 1]
    if (t.status === 'returned' && last?.verdict === 'returned' && last.feedbackAt) {
      const waited = now - last.feedbackAt.getTime()
      const event = `follow:${t.id}:fix:${last.number}`
      if (waited >= 3 * DAY && waited <= 21 * DAY && !marks[event]) {
        const by = last.feedbackBy.trim().split(' ')[0] || 'ירין ואורן'
        return { task: t, event, values: { משימה: t.title, מצב: `חזרה אליך מ${by} עם הערות לתיקון ב-${shortDay(last.feedbackAt)}` } }
      }
    }
    // A task from a meeting summary: the meeting's own check ("overdue") asks about its due date.
    if (t.dueAt && !t.meetingId) {
      const late = now - t.dueAt.getTime()
      const event = `follow:${t.id}:due`
      if (late >= 12 * HOUR && late <= 14 * DAY && !marks[event]) return { task: t, event, values: { משימה: t.title, מצב: `תאריך היעד היה ${shortDay(t.dueAt)}` } }
    }
  }
  return null
}

/** Adi checks one follow-up task a day at most for each participant: to help with the next step, not to push. */
async function followTaskChecks(s: AdiSettings, now: ReturnType<typeof israelTime>, people: CustomerDoc[]): Promise<void> {
  if (s.modes.followTask === 'off' || now.weekday > 4 || now.minutes < 11 * 60 || now.minutes > 19 * 60) return
  for (const c of people) {
    // The practice tasks of the AI coaches are the customer's own choice: Adi does not ask about them.
    const tasks = await FollowTask.find({ customerId: c._id, status: { $in: ['open', 'returned'] }, source: { $ne: 'coach' } }).limit(30)
    if (tasks.length === 0) continue
    const thread = await threadOf(c._id)
    const check = followTaskCheck(tasks, (thread.nudgedAt ?? {}) as Record<string, string>)
    if (!check || !thread.introducedAt || !calm(thread)) continue
    // A meeting in the next two days: the preparation covers what is open.
    if (thread.nextMeetingAt && thread.nextMeetingAt.getTime() > Date.now() && thread.nextMeetingAt.getTime() - Date.now() < 2 * DAY) continue
    const lastAdi = await AdiMessage.findOne({ customerId: c._id, role: 'adi' }).sort({ at: -1 }).select('at')
    if (lastAdi && Date.now() - lastAdi.at.getTime() < 4 * HOUR) continue
    await deliver(c, thread, 'followTask', check.event, check.values, s).catch((err) => console.error(`Adi follow task ${c.id}`, err))
  }
}

// ---------- The weekly reports ----------

const LEVEL_ICON: Record<AdiLevel, string> = { green: '🟢', yellow: '🟡', orange: '🟠', red: '🔴' }

export async function buildReport(c: CustomerDoc, s: AdiSettings, week = weekKey()) {
  const thread = await threadOf(c._id)
  freshWeek(thread)
  const ctx = await contextFor(c, thread, s, { days: 14 })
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
  const order: AdiLevel[] = ['red', 'orange', 'yellow', 'green']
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
    await meetingPreps(s, people)
    await overdueTasks(s, now, people)
    await followTaskChecks(s, now, people)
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
export async function testReply(
  c: CustomerDoc,
  messages: { role: 'customer' | 'adi'; text: string }[],
  which: 'live' | 'draft' = 'live',
): Promise<{ out: AdiReply; sources: ReturnType<typeof usedItems>; hash: string }> {
  const thread = await AdiThread.findOne({ customerId: c._id })
  const plan = await planOfCustomer(c)
  // The test chat may try the knowledge that is not published yet (PDF task 59).
  const [tickets, meetings, s, knowledge] = await Promise.all([AdiTicket.find({ customerId: c._id }).sort({ createdAt: -1 }).limit(20), recentMeetings(c), adiSettings(), adiKnowledge(which)])
  const now = Date.now()
  const lastOurs = messages.map((m) => m.role).lastIndexOf('adi')
  const items: Said[] = messages.map((m, i) => ({ role: m.role, text: m.text, media: '', by: '', at: new Date(now - (messages.length - i) * MINUTE) }))
  const conversation = transcript(items, lastOurs >= 0 ? items[lastOurs]!.at : new Date(0))
  const said = messages.slice(lastOurs + 1).map((m) => m.text).join('\n')
  const out = await writeReply({
    settings: s,
    program: withKnowledge(await programOverview(plan), knowledge.items),
    facts: await factsFor(c, thread, meetings, said, s),
    memory: memoryText(thread, tickets),
    conversation,
    now: nowLine(),
    teamActive: false,
  })
  return { out, sources: usedItems(knowledge.items, out.used), hash: knowledge.hash }
}
