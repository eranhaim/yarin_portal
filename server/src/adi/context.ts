import { businessFile } from '../ai/businessFile.ts'
import { BLOCKERS, type BlockerKey } from '../ai/coaches.ts'
import { env } from '../env.ts'
import { worksheetGuide, type Worksheet } from '../game/content.ts'
import type { AdiMeetingDoc, AdiThreadDoc } from '../models/Adi.ts'
import type { CustomerDoc } from '../models/Customer.ts'
import { FollowTask, sortFollowTasks } from '../models/FollowTask.ts'
import { BusinessReport, CoachSession, KnowledgeItem, LessonNote, WatchProgress, WorksheetResponse, XpEvent } from '../models/Game.ts'
import { learnerTasks, levelState, Plan, type PlanDoc } from '../models/Plan.ts'
import { israelTime } from '../whatsapp/notify.ts'
import type { Gender } from './settings.ts'

// What Adi knows: the program (the same for everybody, so it is cached), and one participant's facts.

const DAY = 86_400_000
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const PERSONA_LABEL: Record<string, string> = { sales: 'the sales simulator (Oren)', scripts: 'the marketer (Yarin)', mental: 'the mental coach (Yarin)' }

export const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? name
export const genderOf = (c: CustomerDoc): Gender => (c.gender === 'male' || c.gender === 'female' ? c.gender : null)
const day = (d: Date | null | undefined) => (d ? new Date(d).toISOString().slice(0, 10) : 'never')

/** The Sunday that starts the week of `at` (Israel time), as YYYY-MM-DD. */
export function weekKey(at = new Date()): string {
  const t = israelTime(at)
  const [y, m, d] = t.date.split('-').map(Number) as [number, number, number]
  const sunday = new Date(Date.UTC(y, m - 1, d - t.weekday, 12))
  return sunday.toISOString().slice(0, 10)
}

export function nowLine(at = new Date()): string {
  const t = israelTime(at)
  const hh = String(Math.floor(t.minutes / 60)).padStart(2, '0')
  const mm = String(t.minutes % 60).padStart(2, '0')
  return `${WEEKDAYS[t.weekday]} ${t.date}, ${hh}:${mm} (Israel time)`
}

/** The last time the participant did anything in the program. */
export async function lastActivity(c: CustomerDoc): Promise<Date> {
  const filter = { customerId: c._id }
  const latest = await Promise.all([
    XpEvent.findOne(filter).sort({ createdAt: -1 }).select('createdAt').lean(),
    WatchProgress.findOne(filter).sort({ updatedAt: -1 }).select('updatedAt').lean(),
    WorksheetResponse.findOne(filter).sort({ updatedAt: -1 }).select('updatedAt').lean(),
    CoachSession.findOne(filter).sort({ updatedAt: -1 }).select('updatedAt').lean(),
    BusinessReport.findOne(filter).sort({ updatedAt: -1 }).select('updatedAt').lean(),
  ])
  const times = [c.lastLoginAt, c.planAssignedAt, c.createdAt, ...latest.map((d) => (d as { updatedAt?: Date; createdAt?: Date } | null)?.updatedAt ?? (d as { createdAt?: Date } | null)?.createdAt)]
  return new Date(Math.max(...times.map((t) => (t ? new Date(t).getTime() : 0))))
}

/** The last time the participant finished something in the program (a task, a worksheet, points). */
export async function lastProgress(c: CustomerDoc): Promise<Date | null> {
  const xp = await XpEvent.findOne({ customerId: c._id }).sort({ createdAt: -1 }).select('createdAt').lean()
  const done = c.taskProgress.map((p) => p.completedAt?.getTime() ?? 0)
  const latest = Math.max(xp?.createdAt ? new Date(xp.createdAt).getTime() : 0, ...done)
  return latest > 0 ? new Date(latest) : null
}

// ---------- The program (cached part of the prompt) ----------

let programCache: { key: string; at: number; text: string } | null = null

export async function programOverview(plan: PlanDoc | null): Promise<string> {
  const key = plan ? `${plan.id}:${plan.updatedAt?.getTime() ?? 0}` : 'none'
  if (programCache && programCache.key === key && Date.now() - programCache.at < 10 * 60_000) return programCache.text
  const site = env.APP_URL?.replace(/\/+$/, '') ?? ''
  const parts = [
    `## The platform that participants use${site ? ` (${site})` : ''}
- They log in with their email and a password. A forgotten password: Adi passes it to Yarin, who sends new login details.
- "עכשיו" (the map): a street in a 3D city. At every moment there is one clear mission: watch the lesson, a short quiz, then the work on their own business. All the work is done only inside the portal: for the lessons they fill the lesson's document right in the portal (it saves by itself, and they can download it as a Word file); the personal-route tasks are answered on an in-app work screen ("מסך העבודה"). There is no Google Docs option and no file upload for the worksheets any more: never suggest them. Camera lessons are handed in as a video (marked in the list of lessons below): some need only the video (the worksheet only helps to prepare), some need the worksheet and the video.
- "הבוחן" (an AI examiner, a business companion) reads the work in the portal and watches uploaded videos, against what the lesson teaches. It gives no score: it gives one of three results: "אושר" (approved), "אושר עם המלצה לשיפור" (approved, with a recommendation to improve: they may move on) or "נדרש תיקון מהותי" (a material fix is needed: only this result blocks the next step). After a fix it checks again only the points it asked to fix. A participant can ask Yarin and Oran for a personal check; their decision always wins over the examiner and over Adi.
- "מאמנים": three AI coaches that know the participant's business. The sales simulator (in Oren's voice): practice a sales call with a simulated client, or upload a real call recording for analysis. The marketer "המשווק" (in Yarin's voice): hooks, video scripts, a content plan, messages. The mental coach (in Yarin's voice): fear of selling or of the camera, consistency, setbacks. They can talk by voice too.
- "העסק": the monthly numbers (leads, sales calls, new customers, revenue, expenses) and the business rank. "הלמידה": learning points and levels. "פרסים": prizes for progress. "ספרייה": all the lesson videos. A "bring a friend" link.
- Yarin and Oren see everything in their admin panel, including Adi's reports.`,
  ]
  if (plan) {
    const notes = new Map((await LessonNote.find({ planId: plan._id }, { taskId: 1, summary: 1, keyPoints: 1 })).map((n) => [n.taskId.toString(), n]))
    const levels = plan.chapters.map((chapter, i) => {
      const lessons = chapter.tasks.map((t) => {
        const note = notes.get(t._id.toString())
        const points = (note?.keyPoints ?? []).map((p) => p.replace(/\s+/g, ' ').trim()).filter(Boolean)
        const summary = [(note?.summary ?? '').replace(/\s+/g, ' ').trim().slice(0, 240), points.length ? `Key points: ${points.join(' / ')}` : ''].filter(Boolean).join(' ')
        const handIn = t.handIn === 'video' ? 'a video only' : t.handIn === 'both' ? 'the worksheet and a video' : ''
        const marks = [handIn && `hand in: ${handIn}`, t.mustPass && 'must pass the check'].filter(Boolean).join('; ')
        return `  - ${t.title}${marks ? ` [${marks}]` : ''}${summary ? `: ${summary}` : ''}`
      })
      return `Level ${i + 1}: ${chapter.title}\n${lessons.join('\n')}`
    })
    parts.push(`## The program "${plan.title}": levels and lessons\nSome lessons appear only on certain personal routes (solo, local business, products, team). Every lesson has a recorded video (in the "ספרייה" library too) and a worksheet. The full method of the lessons that fit the conversation comes with the participant's facts.\n${levels.join('\n')}`)
  }
  const items = await KnowledgeItem.find({ enabled: true, status: 'ready', method: { $ne: '' }, personas: { $size: 0 } }, { title: 1, method: 1 }).sort({ createdAt: 1 })
  let material = ''
  for (const item of items) {
    const part = `### ${item.title}\n${item.method.trim()}\n`
    if (material.length + part.length > 30_000) break
    material += part
  }
  if (material) parts.push(`## Material from Yarin and Oren (their method)\n${material}`)
  const text = parts.join('\n\n')
  programCache = { key, at: Date.now(), text }
  return text
}

// ---------- One participant ----------

export async function participantFacts(c: CustomerDoc, plan: PlanDoc | null): Promise<string> {
  const since = new Date(Date.now() - 14 * DAY)
  const [file, last, sessions, works, follow] = await Promise.all([
    businessFile(c, { plan }),
    lastActivity(c),
    CoachSession.find({ customerId: c._id, updatedAt: { $gte: since } }).select('persona title evaluation updatedAt').sort({ updatedAt: -1 }).limit(8),
    WorksheetResponse.find({ customerId: c._id, $or: [{ 'human.status': 'requested' }, { 'human.at': { $gte: since } }] }).select('taskId human'),
    FollowTask.find({ customerId: c._id, $or: [{ status: { $ne: 'done' } }, { doneAt: { $gte: since } }] }).limit(30),
  ])
  const gender = genderOf(c)
  const parts = [
    `## The participant\nFirst name: ${firstName(c.name)}. Gender: ${gender ?? 'not given (infer it from the name and their own words; if still unclear, use the masculine form as in Yarin’s copy)'}.`,
    `## Their business file\n${file}`,
  ]
  if (plan) {
    const { planView } = await import('../routes/me/shared.ts')
    const tasks = new Map(learnerTasks(plan, c).map((t) => [t._id.toString(), t.title]))
    const level = levelState(plan, c)
    const lines = [`Level ${Math.min(level.index + 1, level.total)} of ${level.total}${level.title ? ` ("${level.title}")` : ''}.`]
    // The progress lock (PDF task 46): Adi guides by this order and does not send them ahead.
    if (level.heldBy.length) lines.push(`The next level opens only after Yarin or Oren approve these required follow-up tasks: ${level.heldBy.map((t) => `"${t}"`).join(', ')}. Guide them to finish these first.`)
    const opened = level.chapters.filter((ch, i) => i > level.index && ch.opened && ch.state !== 'locked').map((ch) => `"${ch.title}"`)
    if (opened.length) lines.push(`Yarin or Oren opened these later levels early, to work on in parallel: ${opened.join(', ')}.`)
    try {
      const { focus, summary } = await planView(c, plan)
      lines.push(`Missions done: ${summary.completed} of ${summary.total}.`)
      if (focus.kind === 'task') lines.push(`The mission waiting now: "${focus.title}" (next step: ${focus.cta}, about ${focus.minutes} minutes).`)
      else if (focus.kind === 'finished') lines.push('They finished all the missions of the program.')
    } catch {
      // The plan view is extra.
    }
    const done = c.taskProgress
      .filter((p) => p.completedAt && p.completedAt >= since && tasks.has(p.taskId.toString()))
      .sort((a, b) => b.completedAt!.getTime() - a.completedAt!.getTime())
      .map((p) => `- ${tasks.get(p.taskId.toString())} (finished ${day(p.completedAt)})`)
    const open = c.taskProgress.filter((p) => p.startedAt && !p.completedAt && tasks.has(p.taskId.toString())).map((p) => `- ${tasks.get(p.taskId.toString())} (started ${day(p.startedAt)})`)
    lines.push(done.length ? `Finished in the last 14 days:\n${done.join('\n')}` : 'Nothing finished in the last 14 days.')
    if (open.length) lines.push(`Started and not finished:\n${open.join('\n')}`)
    const decided = works
      .filter((w) => w.human?.status === 'approved' || w.human?.status === 'returned')
      .map((w) => {
        const line = `- ${tasks.get(w.taskId.toString()) ?? 'a task'}: ${w.human!.status === 'approved' ? 'approved' : 'returned with notes'} by ${w.human!.by || 'Yarin or Oren'} on ${day(w.human!.at)}${w.human!.note ? `: "${w.human!.note.slice(0, 300)}"` : ''}`
        if (w.human!.status !== 'returned') return line
        // The fixes that block approval, so Adi can follow them one by one (Yarin, 7 Dec).
        const must = (w.human!.comments ?? []).filter((c) => c.level !== 'nice' && (c.problem || c.fix)).slice(0, 6)
        if (!must.length) return line
        const fixes = must.map((c) => `  * ${c.label ? `${c.label.slice(0, 80)}: ` : ''}${(c.problem ?? '').slice(0, 200)}${c.fix ? ` (how: ${c.fix.slice(0, 200)})` : ''}`)
        return `${line}\n  Fixes that must be done before approval:\n${fixes.join('\n')}`
      })
    const waiting = works.filter((w) => w.human?.status === 'requested').map((w) => `- ${tasks.get(w.taskId.toString()) ?? 'a task'}${w.human?.request ? `: "${w.human.request.slice(0, 200)}"` : ''}`)
    if (decided.length) lines.push(`Yarin's and Oren's checks of their work (14 days):\n${decided.join('\n')}`)
    // The team's latest word, of any age (Yarin, 15 Dec, point 11): Adi never contradicts it.
    const recentIds = new Set(works.map((w) => w.id))
    const older = await WorksheetResponse.find({ customerId: c._id, 'human.status': { $in: ['approved', 'returned'] }, 'human.note': { $nin: [null, ''] } })
      .sort({ 'human.at': -1 })
      .limit(3)
      .select('taskId human')
    const latest = older
      .filter((w) => !recentIds.has(w.id))
      .map((w) => `- ${tasks.get(w.taskId.toString()) ?? 'a task'} (${w.human!.status === 'approved' ? 'approved' : 'returned'} by ${w.human!.by || 'Yarin or Oran'} on ${day(w.human!.at)}): "${w.human!.note!.slice(0, 300)}"`)
    if (latest.length) lines.push(`Earlier feedback from Yarin and Oran that still holds:\n${latest.join('\n')}`)
    if (waiting.length) lines.push(`Work waiting for Yarin's or Oren's personal check:\n${waiting.join('\n')}`)
    parts.push(`## In the program\n${lines.join('\n')}`)
  } else {
    parts.push('## In the program\nNo plan is assigned yet.')
  }
  if (follow.length) {
    const now = Date.now()
    const STATE: Record<string, string> = { open: 'waiting for the participant', returned: 'returned to the participant for a fix', submitted: 'handed in, waiting for Yarin or Oren', done: 'approved' }
    const lines = sortFollowTasks(follow).slice(0, 12).map((t) => {
      const lastHandIn = t.handIns[t.handIns.length - 1]
      const late = t.dueAt && t.status !== 'done' && t.dueAt.getTime() < now ? `, ${Math.floor((now - t.dueAt.getTime()) / DAY)} days late` : ''
      return [
        `- "${t.title}"${t.required ? ' (REQUIRED: holds the next level until approved)' : ''}${t.source === 'coach' ? ' (a practice task that an AI coach suggested and the participant chose: not from Yarin or Oran; the participant marks it done; do not ask about it)' : t.source === 'meeting' ? ' (a task from a meeting summary: the same task as in the meeting list)' : t.source === 'manual' && t.sourceTitle ? ` (agreed with the participant: ${t.sourceTitle})` : t.sourceTitle ? ` (from the check of "${t.sourceTitle}")` : ''}: ${STATE[t.status] ?? t.status}`,
        t.priority === 'high' ? ', high priority' : '',
        t.dueAt ? `, due ${day(t.dueAt)}${late}` : '',
        t.status === 'returned' && lastHandIn?.feedback ? `. Their note: "${lastHandIn.feedback.slice(0, 300)}"` : '',
        // What to do, so that Adi can help with the first step (PDF task 52).
        t.status !== 'done' && t.description ? `. What to do: "${t.description.replace(/\s+/g, ' ').slice(0, 400)}"` : '',
      ].join('')
    })
    parts.push(`## Follow-up tasks from Yarin and Oren (personal next steps after their checks; the participant sees them on the home screen, hands in files there, and Yarin approves)\n${lines.join('\n')}`)
  }
  if (sessions.length) {
    const lines = sessions.map(
      (s) =>
        `- ${day(s.updatedAt)}: ${PERSONA_LABEL[s.persona] ?? s.persona}${s.title ? `, "${s.title}"` : ''}${typeof s.evaluation?.score === 'number' ? `, score ${s.evaluation.score}` : ''}${s.evaluation?.blocker && s.evaluation.blocker in BLOCKERS ? `, what blocks them: ${BLOCKERS[s.evaluation.blocker as BlockerKey]}` : ''}`,
    )
    parts.push(`## Sessions with the AI coaches (14 days)\n${lines.join('\n')}`)
  }
  // The one task list of the portal (Yarin, 10 Dec, item 17): Adi sees the tasks in the order the participant sees them.
  try {
    const { tasksOverview, tasksOverviewText } = await import('../tasks/overview.ts')
    const overview = await tasksOverview(c, plan)
    parts.push(tasksOverviewText(overview))
    // The plan of the day that the participant sees now, so that Adi asks for the same tasks (Yarin, 15 Dec, point 11).
    const { todayPlan, todayText } = await import('../tasks/daily.ts')
    parts.push(todayText(await todayPlan(c, plan, { overview, readOnly: true })))
  } catch {
    // The list is extra: the sections above already hold the lessons and the personal tasks.
  }
  parts.push(`## Activity\nLast activity in the system: ${day(last)} (${Math.floor((Date.now() - last.getTime()) / DAY)} days ago). Last login: ${day(c.lastLoginAt)}.`)
  return parts.join('\n\n')
}

// ---------- The lessons that fit the conversation ----------

const MAX_LESSONS = 4
const FINALS: Record<string, string> = { ך: 'כ', ם: 'מ', ן: 'נ', ף: 'פ', ץ: 'צ' }
const STOP = new Set(['איכ', 'מה', 'של', 'עמ', 'את', 'על', 'לא', 'כל', 'זה', 'אחרי', 'לפני', 'בלי', 'שלכמ', 'שלכ', 'איזה', 'מתי', 'למה', 'שיעור'])
/** Hebrew without final letter forms, so "סרטון" and "סרטונים" share a root. */
const normalize = (text: string) => text.replace(/[ךםןףץ]/g, (c) => FINALS[c] ?? c)
/** The roots of a lesson title's words: without the plural ending, three letters at least, no small words. */
function titleRoots(title: string): string[] {
  const words = normalize(title.split('·').slice(1).join(' ') || title).split(/[^\p{L}\p{N}]+/u)
  return words.map((w) => w.replace(/(ימ|ות)$/, '')).filter((w) => w.length >= 3 && !STOP.has(w))
}

/**
 * The full method and the worksheet of the lessons that fit now: the lessons named in the new messages, the mission
 * that waits, and the lessons they worked on last. Adi answers professional questions from these (Yarin, 2026-12-06).
 */
export async function lessonMaterial(c: CustomerDoc, plan: PlanDoc | null, said: string): Promise<string> {
  if (!plan) return ''
  const tasks = learnerTasks(plan, c)
  const chosen: string[] = []
  const add = (id: string | null | undefined) => {
    if (id && !chosen.includes(id) && tasks.some((t) => t._id.toString() === id) && chosen.length < MAX_LESSONS) chosen.push(id)
  }
  // "שיעור 7", "בשיעור 12", "lesson 3"
  for (const m of said.matchAll(/(?:שיעור|lesson)\s*(\d{1,2})/gi)) {
    const number = Number(m[1])
    add(tasks.find((t) => Number(/(\d{1,2})/.exec(t.title)?.[1] ?? -1) === number)?._id.toString())
  }
  // Words of a lesson's title that appear in what they wrote ("הוק" finds "הוקים", "סרטון" finds "סרטונים"); two at most,
  // so that the mission that waits keeps its place.
  const text = normalize(said)
  let found = 0
  for (const t of tasks) {
    if (found >= 2) break
    if (titleRoots(t.title).some((root) => text.includes(root)) && !chosen.includes(t._id.toString())) {
      add(t._id.toString())
      found++
    }
  }
  try {
    const { planView } = await import('../routes/me/shared.ts')
    const { focus } = await planView(c, plan)
    add(focus.taskId)
  } catch {
    // The plan view is extra.
  }
  const recent = [...c.taskProgress]
    .filter((p) => p.startedAt)
    .sort((a, b) => (b.completedAt ?? b.startedAt!).getTime() - (a.completedAt ?? a.startedAt!).getTime())
  for (const p of recent.slice(0, 2)) add(p.taskId.toString())
  if (chosen.length === 0) return ''
  const notes = new Map((await LessonNote.find({ taskId: { $in: chosen } }, { taskId: 1, method: 1 })).map((n) => [n.taskId.toString(), n.method ?? '']))
  const parts = chosen.map((id) => {
    const task = tasks.find((t) => t._id.toString() === id)!
    const method = (notes.get(id) ?? '').trim().slice(0, 5000)
    const guide = task.worksheet ? worksheetGuide(task.worksheet as Worksheet).slice(0, 2500) : ''
    return [`### ${task.title}`, method || '(the method of this lesson is not written yet: answer only from its key points above)', guide && `The lesson's worksheet asks:\n${guide}`].filter(Boolean).join('\n')
  })
  return `## Lesson material for this conversation (Yarin and Oren's method, as taught in the lessons)\n${parts.join('\n\n')}`
}

// ---------- Meetings with Yarin and Oren ----------

const WITH: Record<string, string> = { yarin: 'Yarin', oren: 'Oren', both: 'Yarin and Oren' }
const dayOf = (d: Date | null | undefined) => (d ? israelTime(new Date(d)).date : '')
const clockOf = (d: Date) => {
  const t = israelTime(d)
  return `${String(Math.floor(t.minutes / 60)).padStart(2, '0')}:${String(t.minutes % 60).padStart(2, '0')}`
}
export const meetingWith = (key: string | null | undefined) => WITH[key ?? ''] ?? 'Yarin and Oren'

/** The open tasks of the meeting summaries, newest meeting first: Adi refers to them by these numbers. */
export function openMeetingTasks(meetings: AdiMeetingDoc[]) {
  return meetings.flatMap((m) => m.tasks.filter((t) => !t.doneAt).map((task) => ({ meeting: m, task })))
}

/** The summaries of the last meetings, the open tasks, and the next meeting. */
export function meetingsText(meetings: AdiMeetingDoc[], thread: AdiThreadDoc | null): string {
  const parts: string[] = []
  if (meetings.length === 0) parts.push('## Meeting summaries\nNone written yet.')
  else {
    const blocks = meetings.map((m) => {
      const tasks = m.tasks.map((t) => `${t.text}${t.doneAt ? ` (done ${dayOf(t.doneAt)})` : ''}`)
      return [
        `### The meeting with ${meetingWith(m.with)} on ${dayOf(m.at)}`,
        m.workedOn && `- What we worked on: ${m.workedOn}`,
        m.problem && `- The main problem: ${m.problem}`,
        tasks.length && `- The tasks they got${m.due ? ` (due ${dayOf(m.due)})` : ''}: ${tasks.join(' | ')}`,
        m.goal && `- The goal until the next meeting: ${m.goal}`,
        m.personal && `- Personal and mental points (for you: let them guide your tone and your encouragement; never quote them back or name them as a diagnosis): ${m.personal}`,
      ]
        .filter(Boolean)
        .join('\n')
    })
    parts.push(`## Meeting summaries (Yarin and Oren wrote them after each meeting; the newest first). Never ask what they already answer.\n${blocks.join('\n\n')}`)
    const open = openMeetingTasks(meetings)
    const now = Date.now()
    parts.push(
      open.length
        ? `## Open tasks from the meetings (numbered)\n${open
            .map(({ meeting, task }, i) => {
              const late = meeting.due && meeting.due.getTime() < now ? `, ${Math.floor((now - meeting.due.getTime()) / DAY)} days late` : ''
              return `${i + 1}. ${task.text} (meeting of ${dayOf(meeting.at)}${meeting.due ? `, due ${dayOf(meeting.due)}${late}` : ''})`
            })
            .join('\n')}`
        : '## Open tasks from the meetings\nNone.',
    )
  }
  const next = thread?.nextMeetingAt && thread.nextMeetingAt.getTime() > Date.now() - 2 * 3_600_000 ? thread.nextMeetingAt : null
  parts.push(
    next
      ? `## The next meeting\n${WEEKDAYS[israelTime(next).weekday]} ${dayOf(next)} at ${clockOf(next)} (Israel time), with ${meetingWith(thread?.nextMeetingWith)}.`
      : '## The next meeting\nNot set in the system. Never promise or change a date: Yarin and Oren set meetings.',
  )
  return parts.join('\n\n')
}

/** What the system measured, for a status that follows what the participant really does. */
export async function statusSignals(c: CustomerDoc, thread: AdiThreadDoc | null, meetings: AdiMeetingDoc[], unanswered: number): Promise<string> {
  const days = (d: Date | null | undefined) => (d ? `${Math.floor((Date.now() - new Date(d).getTime()) / DAY)} days ago` : 'never')
  const [progress, activity] = await Promise.all([lastProgress(c), lastActivity(c)])
  const tasks = meetings.flatMap((m) => m.tasks.map((t) => ({ done: Boolean(t.doneAt), late: !t.doneAt && Boolean(m.due && m.due.getTime() < Date.now()) })))
  const blocks = (thread?.blocks ?? []).filter((b) => !b.resolvedAt)
  return [
    '## Signals for the status (measured by the system)',
    `- Last progress in the program (a mission step or points): ${days(progress)}.`,
    `- Last activity of any kind in the system: ${days(activity)}. Last login: ${days(c.lastLoginAt)}.`,
    `- Last message they wrote to you: ${days(thread?.lastHeardAt)}; your messages since then without an answer: ${unanswered}.`,
    tasks.length ? `- Meeting tasks: ${tasks.filter((t) => t.done).length} of ${tasks.length} done, ${tasks.filter((t) => t.late).length} late.` : '- Meeting tasks: none recorded.',
    blocks.length ? `- Tasks that do not move: ${blocks.length} (see below).` : '',
  ]
    .filter(Boolean)
    .join('\n')
}

export async function planOfCustomer(c: CustomerDoc): Promise<PlanDoc | null> {
  return c.planId ? Plan.findById(c.planId) : null
}
