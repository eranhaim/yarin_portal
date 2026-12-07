import { z } from 'zod'
import { israelAt } from './adi/engine.ts'
import { businessFile } from './ai/businessFile.ts'
import { aiJson, AiError } from './ai/claude.ts'
import { israelDay } from './game/crm.ts'
import { ADI_LEVELS, AdiMeeting, AdiThread, AdiTicket } from './models/Adi.ts'
import { CoachUpdate, type CoachUpdateDoc } from './models/CoachUpdate.ts'
import { Customer, type CustomerDoc } from './models/Customer.ts'
import { FollowTask } from './models/FollowTask.ts'
import { Plan } from './models/Plan.ts'

// The quick update from the mentor (Yarin, 2026-12-07): the mentor writes or says what happened in a talk with the
// customer; the AI turns it into a draft for every place that must know it. See models/CoachUpdate.ts.

const DAY = 86_400_000
const OWNER_EN = { yarin: 'Yarin (ירין)', oren: 'Oran (אורן)', both: 'Yarin and Oran' } as const
export const OWNER_HE = { yarin: 'ירין', oren: 'אורן', both: 'ירין ואורן' } as const
export type Owner = keyof typeof OWNER_HE

/** Which of the two mentors an admin is, by the name ("ירין …", "Oran"); 'both' when it is not clear. */
export function ownerOfAdmin(name: string): Owner {
  const n = name.toLowerCase()
  const yarin = n.includes('ירין') || n.includes('yarin')
  const oren = n.includes('אורן') || n.includes('oran') || n.includes('oren')
  return yarin === oren ? 'both' : yarin ? 'yarin' : 'oren'
}

/** The open things that an update can close: numbered for the AI, with their ids for the approval form. */
export type Options = {
  plan: { id: string; title: string; chapter: string; started: boolean }[]
  follow: { id: string; title: string; dueAt: Date | null }[]
  tickets: { id: string; kind: string; text: string; at: Date }[]
  blocks: { id: string; task: string; detail: string }[]
}

export async function openItems(c: CustomerDoc): Promise<Options> {
  const [plan, follow, tickets, thread] = await Promise.all([
    c.planId ? Plan.findById(c.planId) : null,
    FollowTask.find({ customerId: c._id, status: { $in: ['open', 'returned'] } }).sort({ createdAt: -1 }).limit(25),
    AdiTicket.find({ customerId: c._id, status: 'open' }).sort({ createdAt: -1 }).limit(15),
    AdiThread.findOne({ customerId: c._id }).select('blocks'),
  ])
  const progress = new Map(c.taskProgress.map((p) => [p.taskId.toString(), p]))
  const planTasks: Options['plan'] = []
  for (const chapter of plan?.chapters ?? []) {
    for (const task of chapter.tasks) {
      const p = progress.get(task._id.toString())
      if (p?.completedAt) continue
      planTasks.push({ id: task._id.toString(), title: task.title, chapter: chapter.title, started: Boolean(p?.startedAt) })
    }
  }
  return {
    // The first open tasks of the path: the ones a talk can be about.
    plan: planTasks.slice(0, 30),
    follow: follow.map((t) => ({ id: t.id as string, title: t.title, dueAt: t.dueAt ?? null })),
    tickets: tickets.map((t) => ({ id: t.id as string, kind: t.kind, text: t.text, at: t.createdAt })),
    blocks: (thread?.blocks ?? []).filter((b) => !b.resolvedAt).map((b) => ({ id: String(b._id), task: b.task ?? '', detail: b.detail ?? '' })),
  }
}

const SYSTEM = `You help Yarin and Oran, the two mentors of Skill Organic (סקיל אורגני), a six-month program that grows small Israeli service businesses (Yarin teaches marketing and content, Oran teaches sales). The program has a portal with a path of lessons and tasks, and Adi, an AI assistant who follows each participant on WhatsApp.

A mentor just talked with a participant (a phone call, WhatsApp, a meeting) and wrote or said freely what happened. The portal does not know about it: the participant may have done work outside the portal, the mentor may have answered questions that Adi raised, and they may have agreed on new tasks. Turn what the mentor wrote into one update that the mentor will check and approve once; then it goes to the customer card, to Adi and to the task lists.

How to write:
- Hebrew, short and plain, everyday words. No greetings, no emojis, no titles. Masculine or feminine forms by the participant's gender (when not known, masculine).
- Use only what the mentor wrote, and the facts given. Never invent results, numbers, tasks, dates or feelings. When something is not clear, write it in "check" and leave it out.
- The mentor's text is the newest truth: it is newer than the portal data. When it says something is done or answered, it is.
- Dates: today's date is given. Turn "Sunday", "next week", "in two days" into YYYY-MM-DD; when no day was said, leave it empty.
- The numbered lists (P, F, T, B) are the open items in the portal. Pick numbers only when the mentor's text clearly says so.`

const draftSchema = z.object({
  headline: z.string().describe('One short line for the top of the card: what happened, e.g. "התקיימה שיחת טלפון היום". Up to 10 words.'),
  snapshot: z.string().describe('Where the participant stands now, in 1–3 short sentences, e.g. "דויד מתקדם בפועל. נדרש להשלים את התוצרים לפני הפגישה הבאה."'),
  outside: z.array(z.string()).describe('Actions the participant did outside the portal (sent in the WhatsApp group, did with a client, finished in a file ...), one short line each. Empty when none.'),
  planDone: z.array(z.number()).describe('Numbers N of the plan tasks [PN] that the text says are finished.'),
  planStarted: z.array(z.number()).describe('Numbers N of the plan tasks [PN] that the text says are in progress (started, not finished).'),
  followDone: z.array(z.number()).describe('Numbers N of the follow-up tasks [FN] that the text says are finished.'),
  tasks: z
    .array(z.object({ text: z.string().describe('The task for the participant, short, starting with an infinitive verb (להשלים, לשלוח ...).'), due: z.string().describe('YYYY-MM-DD, or an empty string.') }))
    .describe('New tasks for the participant that were agreed and are not already an open item. Usually 0–3. Not tasks for the mentors.'),
  focus: z.string().describe('The one main focus of the participant until the next meeting, one sentence. Empty when not said.'),
  needsUs: z
    .array(z.object({ text: z.string().describe('What Yarin or Oran must do, starting with an infinitive verb.'), owner: z.enum(['yarin', 'oren', 'both']).describe('oren = Oran.') }))
    .describe('Things that need the mentors (to check work that was sent, to send an example, to call ...). Empty when none.'),
  adiGuidance: z
    .string()
    .describe('A short guideline for Adi in Hebrew: what to follow with the participant now, what not to do (for example not to add tasks, not to ask again what was answered), the tone. 1–3 sentences.'),
  status: z.enum(ADI_LEVELS).describe(
    'green = executes and moves; yellow = takes part but stuck; orange = the contact fades; red = speaks about leaving, a crisis, or gone two weeks. By what the mentor says now.',
  ),
  statusReason: z.string().describe('Why this status, one short Hebrew sentence.'),
  closeTickets: z.array(z.number()).describe("Numbers N of Adi's open alerts [TN] that this talk answered or handled."),
  closeBlocks: z.array(z.number()).describe('Numbers N of the stuck tasks [BN] that the talk solved.'),
  whatsapp: z
    .string()
    .describe(
      'A short WhatsApp summary from the mentor to the participant, in Hebrew, in the mentor\'s voice: what we agreed, the tasks with their dates, and one line of encouragement. Short lines. No signature (it is added).',
    ),
  check: z.array(z.string()).describe('Up to 4 short notes for the mentor: what was not clear in the text. Empty when all is clear.'),
})

export type Draft = {
  headline: string
  snapshot: string
  outside: string[]
  planDone: string[]
  planStarted: string[]
  followDone: string[]
  tasks: { text: string; due: string }[]
  focus: string
  needsUs: { text: string; owner: Owner }[]
  adiGuidance: string
  status: (typeof ADI_LEVELS)[number] | ''
  statusReason: string
  closeTickets: string[]
  closeBlocks: string[]
  whatsapp: string
  check: string[]
}

const STATUS_EN = { green: 'green (מתקדם)', yellow: 'yellow (תקוע)', orange: 'orange (מתרחק)', red: 'red (בסיכון עזיבה)' } as const
const short = (d: Date | null | undefined) => (d ? israelDay(new Date(d)) : '')

async function context(c: CustomerDoc, u: CoachUpdateDoc, items: Options): Promise<string> {
  const [thread, last, file] = await Promise.all([
    AdiThread.findOne({ customerId: c._id }),
    AdiMeeting.findOne({ customerId: c._id }).sort({ at: -1 }),
    businessFile(c).catch(() => ''),
  ])
  const today = israelDay(new Date())
  const weekday = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][new Date(`${today}T12:00:00Z`).getUTCDay()]
  const lines = [
    `Today: ${today} (${weekday}).`,
    `The participant: ${c.name}${c.company ? `, ${c.company}` : ''}. Gender: ${c.gender === 'female' ? 'female' : c.gender === 'male' ? 'male' : 'not known'}.`,
    `The mentor who wrote the update: ${OWNER_EN[u.owner as Owner] ?? OWNER_EN.both}${u.by ? ` (${u.by})` : ''}.`,
    `Adi's status now: ${thread?.status ? `${STATUS_EN[thread.status as keyof typeof STATUS_EN]}: ${thread.statusReason}` : 'not set'}.`,
  ]
  if (thread?.coach?.at) {
    lines.push('', `# The previous update (${short(thread.coach.at)})`, thread.coach.snapshot ?? '', thread.coach.guidance ? `Guidance to Adi: ${thread.coach.guidance}` : '')
  }
  if (thread?.nextMeetingAt && thread.nextMeetingAt.getTime() > Date.now()) lines.push('', `The next meeting: ${short(thread.nextMeetingAt)}.`)
  if (last) {
    lines.push('', `# The last meeting (${short(last.at)})`)
    if (last.workedOn) lines.push(`Worked on: ${last.workedOn.slice(0, 600)}`)
    if (last.goal) lines.push(`Goal: ${last.goal.slice(0, 300)}`)
    for (const t of last.tasks) lines.push(`- Task: ${t.text} (${t.doneAt ? 'done' : 'open'})`)
  }
  lines.push('', '# Open plan tasks in the portal (in the order of the path)', ...(items.plan.length ? items.plan.map((t, i) => `[P${i + 1}] ${t.title} (${t.chapter}${t.started ? ', started' : ''})`) : ['(none)']))
  lines.push('', '# Open follow-up tasks', ...(items.follow.length ? items.follow.map((t, i) => `[F${i + 1}] ${t.title}${t.dueAt ? ` (due ${short(t.dueAt)})` : ''}`) : ['(none)']))
  lines.push('', "# Adi's open alerts to the mentors", ...(items.tickets.length ? items.tickets.map((t, i) => `[T${i + 1}] (${t.kind}, ${short(t.at)}) ${t.text.slice(0, 300)}`) : ['(none)']))
  lines.push('', '# Tasks Adi recorded as stuck', ...(items.blocks.length ? items.blocks.map((b, i) => `[B${i + 1}] ${b.task}${b.detail ? `: ${b.detail.slice(0, 200)}` : ''}`) : ['(none)']))
  const notes = (thread?.notes ?? []).slice(-12).map((n) => `- ${n.text}`)
  if (notes.length) lines.push('', '# What Adi remembers about them', ...notes)
  lines.push('', '# The business file (short)', file.slice(0, 5000) || '(empty)')
  return lines.join('\n')
}

/** A date the mentor could have meant: from today to three months on. */
function cleanDue(due: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(due)) return ''
  const today = Date.parse(`${israelDay(new Date())}T00:00:00Z`)
  const at = Date.parse(`${due}T00:00:00Z`)
  return at >= today && at <= today + 92 * DAY ? due : ''
}

const pick = <T extends { id: string }>(list: T[], numbers: number[]) => [...new Set(numbers)].map((n) => list[n - 1]?.id).filter((id): id is string => Boolean(id))
const text = (s: string, n: number) => s.trim().slice(0, n)

async function writeDraft(u: CoachUpdateDoc): Promise<Draft> {
  const c = await Customer.findById(u.customerId)
  if (!c) throw new AiError(404, 'הלקוח לא נמצא')
  const items = await openItems(c)
  const facts = await context(c, u, items)
  const out = await aiJson({
    schema: draftSchema,
    system: SYSTEM,
    messages: [{ role: 'user', content: `${facts}\n\n# What the mentor ${u.source === 'voice' ? 'said (dictated; the words may have small recognition errors)' : 'wrote'}\n${u.input}` }],
    effort: 'medium',
    maxTokens: 5000,
  })
  const planDone = pick(items.plan, out.planDone)
  return {
    headline: text(out.headline, 200),
    snapshot: text(out.snapshot, 1500),
    outside: out.outside.map((o) => text(o, 300)).filter(Boolean).slice(0, 8),
    planDone,
    planStarted: pick(items.plan, out.planStarted).filter((id) => !planDone.includes(id)),
    followDone: pick(items.follow, out.followDone),
    tasks: out.tasks
      .map((t) => ({ text: text(t.text, 200), due: cleanDue(t.due.trim()) }))
      .filter((t) => t.text)
      .slice(0, 8),
    focus: text(out.focus, 600),
    needsUs: out.needsUs.map((n) => ({ text: text(n.text, 200), owner: n.owner })).filter((n) => n.text).slice(0, 6),
    adiGuidance: text(out.adiGuidance, 1000),
    status: out.status,
    statusReason: text(out.statusReason, 400),
    closeTickets: pick(items.tickets, out.closeTickets),
    closeBlocks: pick(items.blocks, out.closeBlocks),
    whatsapp: text(out.whatsapp, 2000),
    check: out.check.map((t) => text(t, 300)).filter(Boolean).slice(0, 4),
  }
}

const running = new Set<string>()
const STALE_MS = 10 * 60_000

/** Asks the AI for the draft. Runs in the background; the page asks for the result every few seconds. */
export async function runUpdate(id: string): Promise<void> {
  if (running.has(id)) return
  running.add(id)
  const u = await CoachUpdate.findById(id)
  try {
    if (!u) return
    u.set('draft', await writeDraft(u))
    u.status = 'ready'
    u.error = ''
    await u.save()
  } catch (err) {
    console.warn('Coach update failed:', err)
    if (u) {
      u.status = 'failed'
      u.error = err instanceof AiError ? err.message : 'לא הצלחנו להכין את העדכון. נסו שוב.'
      await u.save().catch(() => undefined)
    }
  } finally {
    running.delete(id)
  }
}

const plainDraft = (d: unknown): Draft | null => (d && typeof d === 'object' ? (JSON.parse(JSON.stringify(d)) as Draft) : null)

export function updateView(u: CoachUpdateDoc) {
  const cut = u.status === 'writing' && !running.has(u.id as string) && Date.now() - u.updatedAt.getTime() > STALE_MS
  return {
    id: u.id as string,
    by: u.by,
    owner: u.owner as Owner,
    source: u.source,
    input: u.input,
    status: cut ? 'failed' : u.status,
    error: cut ? 'העבודה נקטעה באמצע. נסו שוב.' : u.error,
    draft: plainDraft(u.draft),
    approved: plainDraft(u.approved),
    approvedAt: u.approvedAt,
    approvedBy: u.approvedBy,
    sent: u.sent,
    done: u.done,
    createdAt: u.createdAt,
  }
}
export type UpdateView = ReturnType<typeof updateView>

/** The end of the day `day` (20:00 Israel time), the time of day that the other task dates use. */
export const dueAt = (day: string) => (day ? israelAt(day, 20 * 60) : null)
