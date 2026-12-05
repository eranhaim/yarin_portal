import { businessFile } from '../ai/businessFile.ts'
import { env } from '../env.ts'
import type { CustomerDoc } from '../models/Customer.ts'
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
- "עכשיו" (the map): a street in a 3D city. At every moment there is one clear mission: watch the lesson, a short quiz, then the work on their own business: for the lessons, download the lesson's Word worksheet (the task file), fill it in and upload it in the step "ממלאים ומגישים" (screenshots and PDFs are fine too); the personal-route tasks are answered on an in-app work screen ("מסך העבודה"). Camera lessons are handed in as a video (marked in the list of lessons below): some need only the video (the worksheet only helps to prepare), some need the worksheet and the video.
- "הבוחן" (an AI examiner) reads the uploaded file (or the work screen) and watches uploaded videos, against what the lesson teaches, gives a score and asks to fix what is missing; they fix it, upload the new version and ask for a check again ("בדיקה של גרסה 2"). After two checked versions they may usually move on and improve later, except in lessons marked "must pass". A participant can ask Yarin and Oren for a personal check; their decision always wins.
- "מאמנים": three AI coaches that know the participant's business. The sales simulator (in Oren's voice): practice a sales call with a simulated client, or upload a real call recording for analysis. The marketer "המשווק" (in Yarin's voice): hooks, video scripts, a content plan, messages. The mental coach (in Yarin's voice): fear of selling or of the camera, consistency, setbacks. They can talk by voice too.
- "העסק": the monthly numbers (leads, sales calls, new customers, revenue, expenses) and the business rank. "הלמידה": learning points and levels. "פרסים": prizes for progress. "ספרייה": all the lesson videos. A "bring a friend" link.
- Yarin and Oren see everything in their admin panel, including Adi's reports.`,
  ]
  if (plan) {
    const notes = new Map((await LessonNote.find({ planId: plan._id }, { taskId: 1, summary: 1 })).map((n) => [n.taskId.toString(), n.summary ?? '']))
    const levels = plan.chapters.map((chapter, i) => {
      const lessons = chapter.tasks.map((t) => {
        const summary = (notes.get(t._id.toString()) ?? '').replace(/\s+/g, ' ').trim().slice(0, 240)
        const handIn = t.handIn === 'video' ? 'a video only' : t.handIn === 'both' ? 'the worksheet and a video' : ''
        const marks = [handIn && `hand in: ${handIn}`, t.mustPass && 'must pass the check'].filter(Boolean).join('; ')
        return `  - ${t.title}${marks ? ` [${marks}]` : ''}${summary ? `: ${summary}` : ''}`
      })
      return `Level ${i + 1}: ${chapter.title}\n${lessons.join('\n')}`
    })
    parts.push(`## The program "${plan.title}": levels and lessons\nSome lessons appear only on certain personal routes (solo, local business, products, team).\n${levels.join('\n')}`)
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
  const [file, last, sessions, works] = await Promise.all([
    businessFile(c, { plan }),
    lastActivity(c),
    CoachSession.find({ customerId: c._id, updatedAt: { $gte: since } }).select('persona title evaluation updatedAt').sort({ updatedAt: -1 }).limit(8),
    WorksheetResponse.find({ customerId: c._id, $or: [{ 'human.status': 'requested' }, { 'human.at': { $gte: since } }] }).select('taskId human'),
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
      .map((w) => `- ${tasks.get(w.taskId.toString()) ?? 'a task'}: ${w.human!.status === 'approved' ? 'approved' : 'returned with notes'} by ${w.human!.by || 'Yarin or Oren'} on ${day(w.human!.at)}${w.human!.note ? `: "${w.human!.note.slice(0, 300)}"` : ''}`)
    const waiting = works.filter((w) => w.human?.status === 'requested').map((w) => `- ${tasks.get(w.taskId.toString()) ?? 'a task'}${w.human?.request ? `: "${w.human.request.slice(0, 200)}"` : ''}`)
    if (decided.length) lines.push(`Yarin's and Oren's checks of their work (14 days):\n${decided.join('\n')}`)
    if (waiting.length) lines.push(`Work waiting for Yarin's or Oren's personal check:\n${waiting.join('\n')}`)
    parts.push(`## In the program\n${lines.join('\n')}`)
  } else {
    parts.push('## In the program\nNo plan is assigned yet.')
  }
  if (sessions.length) {
    const lines = sessions.map((s) => `- ${day(s.updatedAt)}: ${PERSONA_LABEL[s.persona] ?? s.persona}${s.title ? `, "${s.title}"` : ''}${typeof s.evaluation?.score === 'number' ? `, score ${s.evaluation.score}` : ''}`)
    parts.push(`## Sessions with the AI coaches (14 days)\n${lines.join('\n')}`)
  }
  parts.push(`## Activity\nLast activity in the system: ${day(last)} (${Math.floor((Date.now() - last.getTime()) / DAY)} days ago). Last login: ${day(c.lastLoginAt)}.`)
  return parts.join('\n\n')
}

export async function planOfCustomer(c: CustomerDoc): Promise<PlanDoc | null> {
  return c.planId ? Plan.findById(c.planId) : null
}
