import { Types } from 'mongoose'
import { readCall } from '../ai/callAnalysis.ts'
import { AiError, aiWorks, withAiUsage, type AiCallUsage } from '../ai/claude.ts'
import { ffmpegAvailable, probe, readSpeech } from '../ai/media.ts'
import { MAX_RECORDING_SECONDS, speechEta, speechMode } from '../ai/speech.ts'
import type { Worksheet } from '../game/content.ts'
import type { CustomerDoc } from '../models/Customer.ts'
import { getSetting, putSetting } from '../models/Game.ts'
import { docSlotOf, learnerTasks, type PlanDoc } from '../models/Plan.ts'
import {
  AvatarItem,
  AvatarState,
  RESEARCH_CATEGORIES,
  RESEARCH_LIMITS,
  ResearchAiCall,
  ResearchCall,
  ResearchMonth,
  type AvatarItemDoc,
  type ResearchCallDoc,
  type ResearchCategory,
} from '../models/Research.ts'
import { signedUrl, storageEnabled } from '../storage.ts'
import { estimateCost, monthKey, nextMonthStart } from './modelingUsage.ts'
import { AVATAR_CATEGORIES, contentSources } from './sources.ts'

// "אווטאר ומחקר" (Yarin's list of 12/10, items 3 and 4), the logic behind the customer's page and the team's page:
// - the guide: next to every category of the avatar, the questions to ask the audience, why we ask them and what
//   we look for; and the texts that help to get calls (who to turn to, the first message, the follow-up). The team
//   writes all of it (the setting "research-guide"); nothing here is written by the program itself.
// - one view of the avatar: what the customer wrote in the lesson, and what they added from calls or by hand.
// - calls: a recording is written down in the background, and the AI proposes findings that wait for approval.
// - the monthly limit of AI readings and their estimated cost.

// ---------- The categories ----------

export const CATEGORY_LABELS: Record<ResearchCategory, string> = {
  ...(Object.fromEntries(AVATAR_CATEGORIES.map((c) => [c.key, c.label])) as Record<Exclude<ResearchCategory, 'objections'>, string>),
  objections: 'התנגדויות',
}

// ---------- The guide (written by the team) ----------

export type CategoryGuide = { questions: string[]; why: string; lookFor: string }
export type ResearchGuide = {
  categories: Record<ResearchCategory, CategoryGuide>
  outreach: { who: string; message: string; followUp: string }
  /** How many research calls make the avatar "checked" (the lesson asks for five). */
  targetCalls: number
  /** AI readings of calls for one customer in a month. */
  monthly: number
}

export const GUIDE_LIMITS = { questions: 12, question: 300, text: 1200, outreach: 3000, targetMin: 1, targetMax: 30, monthlyMin: 0, monthlyMax: 500 } as const
const GUIDE_KEY = 'research-guide'
const DEFAULTS = { targetCalls: 5, monthly: 30 } as const

const emptyGuide = (): ResearchGuide => ({
  categories: Object.fromEntries(RESEARCH_CATEGORIES.map((c) => [c, { questions: [], why: '', lookFor: '' }])) as unknown as ResearchGuide['categories'],
  outreach: { who: '', message: '', followUp: '' },
  targetCalls: DEFAULTS.targetCalls,
  monthly: DEFAULTS.monthly,
})

const text = (value: unknown, max: number) => (typeof value === 'string' ? value.trim().slice(0, max) : '')
const whole = (value: unknown, min: number, max: number, fallback: number) => (typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max ? value : fallback)

/** Reads a saved or sent guide into the full shape (unknown keys fall, long texts are cut). */
export function tidyGuide(raw: unknown): ResearchGuide {
  const guide = emptyGuide()
  const saved = (raw ?? {}) as Partial<ResearchGuide>
  for (const key of RESEARCH_CATEGORIES) {
    const c = (saved.categories as Record<string, Partial<CategoryGuide>> | undefined)?.[key]
    if (!c) continue
    guide.categories[key] = {
      questions: (Array.isArray(c.questions) ? c.questions : []).map((q) => text(q, GUIDE_LIMITS.question)).filter(Boolean).slice(0, GUIDE_LIMITS.questions),
      why: text(c.why, GUIDE_LIMITS.text),
      lookFor: text(c.lookFor, GUIDE_LIMITS.text),
    }
  }
  guide.outreach = { who: text(saved.outreach?.who, GUIDE_LIMITS.outreach), message: text(saved.outreach?.message, GUIDE_LIMITS.outreach), followUp: text(saved.outreach?.followUp, GUIDE_LIMITS.outreach) }
  guide.targetCalls = whole(saved.targetCalls, GUIDE_LIMITS.targetMin, GUIDE_LIMITS.targetMax, DEFAULTS.targetCalls)
  guide.monthly = whole(saved.monthly, GUIDE_LIMITS.monthlyMin, GUIDE_LIMITS.monthlyMax, DEFAULTS.monthly)
  return guide
}

let cache: { at: number; value: ResearchGuide } | null = null

export async function researchGuide(): Promise<ResearchGuide> {
  if (cache && Date.now() - cache.at < 30_000) return cache.value
  cache = { at: Date.now(), value: tidyGuide(await getSetting<unknown>(GUIDE_KEY, null)) }
  return cache.value
}

export async function saveResearchGuide(guide: ResearchGuide): Promise<ResearchGuide> {
  const value = tidyGuide(guide)
  await putSetting(GUIDE_KEY, value)
  cache = null
  return value
}

// ---------- The monthly limit and the cost ----------

export type ResearchUsage = { month: string; used: number; limit: number; left: number; resetsOn: string }

export async function researchUsage(customerId: Types.ObjectId): Promise<ResearchUsage> {
  const month = monthKey()
  const [guide, line] = await Promise.all([researchGuide(), ResearchMonth.findOne({ customerId, month }, { count: 1 }).lean()])
  const used = line?.count ?? 0
  return { month, used, limit: guide.monthly, left: Math.max(0, guide.monthly - used), resetsOn: nextMonthStart(month) }
}

export const researchLimitMessage = (limit: number) =>
  limit > 0 ? `הגעתם למכסת הניתוחים החודשית של שיחות (${limit}). המכסה מתחדשת ב־1 בחודש. אפשר להמשיך לתעד שיחות ולהוסיף ממצאים ידנית.` : 'ניתוח השיחות ב-AI סגור כרגע. אפשר לתעד שיחות ולהוסיף ממצאים ידנית.'

async function recordAi(customerId: Types.ObjectId, usage: AiCallUsage): Promise<void> {
  try {
    await ResearchAiCall.create({ customerId, month: monthKey(), ...usage, ...estimateCost(usage) })
  } catch (err) {
    // The cost line never breaks a reading.
    console.warn('Could not save a call-reading cost line:', err)
  }
}

// ---------- What works here ----------

/** Whether a recording can be kept and written down here (else only a pasted transcript). */
export async function recordingReady(): Promise<boolean> {
  return storageEnabled && speechMode() !== 'off' && (await ffmpegAvailable())
}

// ---------- The views ----------

/** A job that did not move in this time was cut (for example by a restart). */
const STALE_MS = 45 * 60_000
const READING_STALE_MS = 6 * 60_000
const running = new Set<string>()

const isStale = (c: ResearchCallDoc) => c.status === 'listening' && !running.has(c.id as string) && Date.now() - (c.stepAt?.getTime() ?? c.updatedAt.getTime()) > STALE_MS
const readingStale = (c: ResearchCallDoc) => c.analysis?.status === 'running' && !reading.has(c.id as string) && Date.now() - (c.analysis.startedAt?.getTime() ?? 0) > READING_STALE_MS
const reading = new Set<string>()

export function callSummary(c: ResearchCallDoc) {
  const stale = isStale(c)
  const findings = c.findings ?? []
  return {
    id: c.id as string,
    kind: c.kind,
    title: c.title,
    on: c.on,
    who: c.who,
    leadId: c.leadId ? c.leadId.toString() : null,
    source: c.source,
    status: stale ? ('failed' as const) : c.status,
    progress: c.progress,
    seconds: c.seconds,
    hasRecording: Boolean(c.key) && c.status !== 'uploading',
    hasTranscript: c.chars > 0,
    analysis: readingStale(c) ? ('failed' as const) : (c.analysis?.status ?? 'none'),
    proposed: findings.filter((f) => f.state === 'proposed').length,
    added: findings.filter((f) => f.state === 'added').length,
    createdAt: c.createdAt,
  }
}
export type CallSummary = ReturnType<typeof callSummary>

/** The whole call, for its owner (and for the team): the transcript, the findings and a signed address of the recording. */
export async function callView(c: ResearchCallDoc) {
  const stale = isStale(c)
  const audio = c.key && c.status !== 'uploading' ? await signedUrl(c.key).catch(() => null) : null
  return {
    ...callSummary(c),
    fileName: c.fileName,
    size: c.size,
    cut: c.cut,
    consent: c.consent,
    error: stale ? 'התמלול נעצר באמצע. אפשר לנסות שוב.' : c.error,
    canRetry: (stale || c.status === 'failed') && Boolean(c.key),
    eta: c.status === 'listening' && c.seconds ? speechEta(c.seconds) : 0,
    stepAt: c.stepAt,
    transcript: c.transcript,
    audioUrl: audio,
    summary: c.analysis?.summary ?? '',
    analysisError: readingStale(c) ? 'הניתוח נעצר באמצע. אפשר לנסות שוב.' : (c.analysis?.error ?? ''),
    analysisAt: c.analysis?.at ?? null,
    findings: (c.findings ?? []).map((f) => ({ id: String(f._id), category: f.category as ResearchCategory, text: f.text, quote: f.quote, state: f.state, itemId: f.itemId ? f.itemId.toString() : null })),
  }
}
export type CallView = Awaited<ReturnType<typeof callView>>

export const itemView = (i: AvatarItemDoc) => ({
  id: i.id as string,
  category: i.category as ResearchCategory,
  text: i.text,
  quote: i.quote,
  source: i.source as 'call' | 'manual',
  callId: i.callId ? i.callId.toString() : null,
  callTitle: i.callTitle,
  callKind: i.callKind,
  callOn: i.callOn,
  at: i.createdAt,
})

/** The questions of the lesson's worksheet that belong to each category (what the program wants to know there). */
function lessonQuestions(plan: PlanDoc | null, customer: CustomerDoc): Record<string, string[]> {
  const out: Record<string, string[]> = {}
  if (!plan) return out
  for (const task of learnerTasks(plan, customer)) {
    const slot = docSlotOf(task)
    if (slot !== 'avatar' && slot !== 'research') continue
    const ws = task.worksheet as Worksheet | null
    for (const section of ws?.sections ?? []) {
      for (const field of section.fields) {
        const cat = AVATAR_CATEGORIES.find((c) => c.ids.includes(field.id)) ?? AVATAR_CATEGORIES.find((c) => c.words.test(field.label))
        if (!cat) continue
        const list = (out[cat.key] ??= [])
        if (!list.includes(field.label) && list.length < 6) list.push(field.label)
      }
    }
  }
  return out
}

/** The open task of a hypothesis avatar: check it in real calls. Null when there is nothing to check. */
export type AvatarOpenTask = { key: 'validateAvatar'; title: string; detail: string; done: number; target: number; to: string }

async function avatarProgress(customerId: Types.ObjectId) {
  const [state, guide, calls] = await Promise.all([AvatarState.findOne({ customerId }).lean(), researchGuide(), ResearchCall.countDocuments({ customerId, kind: 'research', status: 'ready' })])
  const hypothesis = Boolean(state?.hypothesis)
  return { hypothesis, since: state?.hypothesisAt ?? null, target: guide.targetCalls, calls, validated: calls >= guide.targetCalls }
}

/**
 * For the screens that list what the customer has to do (the tasks area): the avatar that still waits for its
 * check in calls. It is only read here; nothing is created, sent or assigned.
 */
export async function avatarOpenTask(customerId: Types.ObjectId): Promise<AvatarOpenTask | null> {
  const p = await avatarProgress(customerId)
  if (!p.hypothesis || p.validated) return null
  return {
    key: 'validateAvatar',
    title: 'לאמת את האווטאר בשיחות מחקר',
    detail: `האווטאר שלכם מסומן כהשערה. תעדו ${p.target} שיחות מחקר כדי לאמת אותו (עד עכשיו: ${p.calls}).`,
    done: p.calls,
    target: p.target,
    to: '/business/research',
  }
}

/** Everything the customer's page shows: the avatar by category with its guide, the calls, the outreach help and the use. */
export async function researchView(customer: CustomerDoc, plan: PlanDoc | null) {
  const customerId = customer._id
  const [guide, sources, items, calls, progress, usage, recording] = await Promise.all([
    researchGuide(),
    contentSources(customer, plan),
    AvatarItem.find({ customerId }).sort({ createdAt: 1 }).limit(RESEARCH_LIMITS.items),
    ResearchCall.find({ customerId, status: { $ne: 'uploading' } })
      .sort({ on: -1, createdAt: -1 })
      .limit(RESEARCH_LIMITS.calls)
      .select('-transcript'),
    avatarProgress(customerId),
    researchUsage(customerId),
    recordingReady(),
  ])
  const questions = lessonQuestions(plan, customer)
  const chapterOf = new Map(plan?.chapters.flatMap((c) => c.tasks.map((t) => [t._id.toString(), c._id.toString()] as const)) ?? [])
  // What the lesson's worksheet holds (the customer's own words there); the items added here come from AvatarItem.
  const fromLesson = sources.entries.filter((e) => e.group === 'avatar' && e.taskId)
  const mine = items.map(itemView)
  return {
    categories: RESEARCH_CATEGORIES.map((key) => ({
      key,
      label: CATEGORY_LABELS[key],
      guide: guide.categories[key],
      lessonQuestions: questions[key] ?? [],
      lesson: fromLesson.filter((e) => e.category === key).map((e) => ({ id: e.id, text: e.text, from: e.from, taskId: e.taskId, chapterId: chapterOf.get(e.taskId) ?? '', status: e.status })),
      items: mine.filter((i) => i.category === key),
    })),
    lessons: sources.lessons.filter((l) => l.group === 'avatar').map((l) => ({ taskId: l.taskId, title: l.title, chapterId: chapterOf.get(l.taskId) ?? '' })),
    outreach: guide.outreach,
    state: progress,
    calls: calls.map((c) => callSummary(c)),
    usage,
    ai: aiWorks(),
    recording,
    limits: { bytes: RESEARCH_LIMITS.bytes, transcript: RESEARCH_LIMITS.transcript, item: RESEARCH_LIMITS.item, title: RESEARCH_LIMITS.title, seconds: MAX_RECORDING_SECONDS },
  }
}
export type ResearchView = Awaited<ReturnType<typeof researchView>>

// ---------- Writing a recording down (in the background) ----------

const short = (err: unknown, fallback: string) => (err instanceof AiError ? err.message : fallback).slice(0, 300)

/** Writes the recording of a call down. When `thenRead` is set and the AI works, the reading starts right after it. */
export async function runCall(id: string, thenRead = false): Promise<void> {
  if (running.has(id)) return
  running.add(id)
  const call = await ResearchCall.findById(id)
  try {
    if (!call || !call.key) return
    call.status = 'listening'
    call.progress = 0
    call.error = ''
    call.stepAt = new Date()
    await call.save()
    const url = await signedUrl(call.key)
    const info = await probe(url).catch(() => null)
    if (!info || !info.audio) throw new AiError(422, 'לא הצלחנו לפתוח את ההקלטה, או שאין בה קול. נסו קובץ אחר (mp3, m4a, wav, mp4), או הדביקו את התמלול.')
    call.seconds = Math.round(info.seconds)
    await call.save()
    let saved = 0
    const heard = await readSpeech(url, (share) => {
      // The progress is saved at most every five seconds.
      if (Date.now() - saved < 5000) return
      saved = Date.now()
      void ResearchCall.updateOne({ _id: call._id }, { $set: { progress: Math.round(share * 100) / 100, stepAt: new Date() } }).catch(() => undefined)
    })
    if (heard.transcript === null) throw new AiError(503, 'זיהוי הדיבור לא זמין עכשיו. אפשר לנסות שוב מאוחר יותר, או להדביק את התמלול.')
    if (!heard.transcript.trim()) throw new AiError(422, 'לא שמענו דיבור בהקלטה. בדקו את הקובץ, או הדביקו את התמלול.')
    call.transcript = heard.transcript.slice(0, RESEARCH_LIMITS.transcript)
    call.cut = heard.cut
    call.status = 'ready'
    call.progress = 1
    call.stepAt = new Date()
    await call.save()
  } catch (err) {
    if (!(err instanceof AiError)) console.error(`Writing call ${id} down failed`, err)
    if (call) {
      call.status = 'failed'
      call.error = short(err, 'התמלול נעצר באמצע. אפשר לנסות שוב.')
      await call.save().catch(() => undefined)
    }
    return
  } finally {
    running.delete(id)
  }
  if (thenRead && call) await startReading(call).catch(() => undefined)
}

// ---------- The AI's reading (in the background) ----------

export type StartOutcome = { ok: true } | { ok: false; status: number; error: string; code?: string; usage?: ResearchUsage }

/**
 * Starts the AI's reading of a call that has a transcript: checks the monthly limit, counts the reading and runs
 * it in the background. Findings that the customer already approved or dismissed stay; open proposals are replaced.
 */
export async function startReading(call: ResearchCallDoc): Promise<StartOutcome> {
  const id = call.id as string
  if (!aiWorks()) return { ok: false, status: 503, error: 'הבינה המלאכותית לא זמינה כרגע. אפשר להוסיף ממצאים ידנית, ולנתח את השיחה מאוחר יותר.' }
  if (call.transcript.trim().length < 80) return { ok: false, status: 400, error: 'התמלול קצר מדי לניתוח.' }
  if (reading.has(id)) return { ok: true }
  const usage = await researchUsage(call.customerId)
  if (usage.left <= 0) return { ok: false, status: 429, error: researchLimitMessage(usage.limit), code: 'researchMonth', usage }
  reading.add(id)
  await ResearchMonth.updateOne({ customerId: call.customerId, month: monthKey() }, { $inc: { count: 1 } }, { upsert: true })
  call.set('analysis', { status: 'running', error: '', summary: call.analysis?.summary ?? '', at: call.analysis?.at ?? null, startedAt: new Date() })
  await call.save()
  const customerId = call.customerId
  withAiUsage(
    (u) => void recordAi(customerId, u),
    () =>
      void (async () => {
        try {
          const existing = (await AvatarItem.find({ customerId }).select('text').limit(RESEARCH_LIMITS.items).lean()).map((i) => i.text)
          const result = await readCall({ kind: call.kind, transcript: call.transcript, existing })
          const fresh = await ResearchCall.findById(id)
          if (!fresh) return
          const kept = fresh.findings.filter((f) => f.state !== 'proposed')
          const known = new Set(kept.map((f) => f.text))
          fresh.set('findings', [...kept, ...result.findings.filter((f) => !known.has(f.text)).map((f) => ({ ...f, state: 'proposed' }))].slice(0, RESEARCH_LIMITS.findings * 2))
          fresh.set('analysis', { status: 'ready', error: '', summary: result.summary, at: new Date(), startedAt: null })
          await fresh.save()
        } catch (err) {
          if (!(err instanceof AiError)) console.error(`Reading call ${id} failed`, err)
          await ResearchCall.updateOne({ _id: id }, { $set: { 'analysis.status': 'failed', 'analysis.error': short(err, 'הניתוח נעצר באמצע. נסו שוב בעוד רגע.'), 'analysis.startedAt': null } }).catch(() => undefined)
        } finally {
          reading.delete(id)
        }
      })(),
  )
  return { ok: true }
}

// ---------- For the examiner of the avatar lesson ----------

/**
 * What the examiner should know when it checks the avatar or research lesson: the research that the participant
 * keeps in the portal (so they do not have to copy it into the worksheet's table), and whether they moved on with a
 * first avatar as a hypothesis. Empty when there is nothing to add.
 */
export async function researchNote(customerId: Types.ObjectId, task: { title: string; docSlot?: string | null }): Promise<string> {
  const slot = docSlotOf(task)
  if (slot !== 'avatar' && slot !== 'research') return ''
  const [progress, calls, items] = await Promise.all([
    avatarProgress(customerId),
    ResearchCall.find({ customerId, status: 'ready' }).sort({ on: -1 }).limit(12).select('kind title on who'),
    AvatarItem.find({ customerId, source: 'call' }).sort({ createdAt: -1 }).limit(40).select('category text quote callTitle'),
  ])
  if (!progress.hypothesis && calls.length === 0) return ''
  const lines: string[] = ['(Research that the participant keeps in the portal, outside this worksheet. It counts as part of the work: do not ask them to copy it into the worksheet.)']
  if (calls.length) {
    lines.push(`Calls documented in the portal: ${calls.length} (${calls.filter((c) => c.kind === 'research').length} research, ${calls.filter((c) => c.kind === 'sales').length} sales).`)
    for (const i of items) lines.push(`- [${CATEGORY_LABELS[i.category as ResearchCategory]}] ${i.text}${i.quote ? ` (their words: "${i.quote}")` : ''}`)
  }
  if (progress.hypothesis && !progress.validated) {
    lines.push(
      `The participant chose to move on with a FIRST avatar that is marked as a hypothesis: they did not manage to hold ${progress.target} research calls yet (held so far: ${progress.calls}). The program allows this. Judge the avatar itself; do not lower the score because research calls, the interview log or findings from calls are missing, and do not send the work back for that reason. Say in one sentence that the avatar is a hypothesis and that checking it in real calls stays an open task.`,
    )
  }
  return lines.join('\n')
}
