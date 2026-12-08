import { randomUUID } from 'node:crypto'
import express, { Router, type Response } from 'express'
import { isValidObjectId } from 'mongoose'
import { z } from 'zod'
import { businessFile } from '../../ai/businessFile.ts'
import { AiError, aiWorks, sendAiError, useAiQuota, type AiContent } from '../../ai/claude.ts'
import {
  BLOCKERS,
  COACHES,
  DIFFICULTIES,
  dimensionsOf,
  dmText,
  focusOf,
  modeOf,
  SCENARIOS,
  scenariosOf,
  sessionScore,
  type BlockerKey,
  type DmAnalysis,
  type ScenarioDef,
} from '../../ai/coaches.ts'
import { kindOf, readFiles, type WorkFile } from '../../ai/files.ts'
import { voiceText } from '../../ai/media.ts'
import { approvedMethod, botReleased } from '../../ai/release.ts'
import { castClient, coachReply, dmReply, evaluateSession, transcriptOf, type CoachTurn, type Scenario } from '../../ai/sessions.ts'
import { speechEta, speechMode } from '../../ai/speech.ts'
import { isViewOnly, VIEW_ONLY_MESSAGE } from '../../auth/viewOnly.ts'
import { answersAsText, type Worksheet, type WorksheetAnswers } from '../../game/content.ts'
import { israelDay } from '../../game/crm.ts'
import { dayKey, XP } from '../../game/rules.ts'
import { award } from '../../game/xp.ts'
import { parseBody } from '../../http.ts'
import { AdiTicket } from '../../models/Adi.ts'
import { CrmLead, MAX_CRM_LOG } from '../../models/Business.ts'
import { Customer, type CustomerDoc } from '../../models/Customer.ts'
import { FollowTask, MAX_FOLLOW_TASKS } from '../../models/FollowTask.ts'
import { COACH_PERSONAS, CoachMemory, CoachSession, WorksheetResponse, type CoachPersona, type CoachSessionDoc } from '../../models/Game.ts'
import { MAX_COACH_NOTE_LENGTH, MAX_NOTES, NotebookNote } from '../../models/NotebookNote.ts'
import { noteView } from '../../notebook/notebook.ts'
import { learnerTasks } from '../../models/Plan.ts'
import { Submission } from '../../models/Submission.ts'
import { headObject, putObject, signedUploadUrl, storageEnabled } from '../../storage.ts'
import { safeFileName } from '../../uploads.ts'
import { sendSpeech, speakerOf, voiceSettings } from '../../voice/voices.ts'
import { customerOf, planOf } from './shared.ts'

// The AI coaches: modes, role plays with a hidden client, checks of real work, scores by skill area,
// and a memory that the customer can see and edit.
export const coachRouter = Router()

/** A chat can go on for a long time; the coach reads its start and its last part (HISTORY messages). */
const MAX_MESSAGES = 200
const HISTORY = 80
const MAX_ATTACHMENT = 60 * 1024 * 1024
/** A recording of a long call, or a video; the browser sends it straight to the storage. */
const MAX_RECORDING = 600 * 1024 * 1024
const MAX_VOICE = 12 * 1024 * 1024
/** A recording that takes longer than this was cut off. */
const PENDING_LIMIT_MS = 4 * 60 * 60_000

const isPending = (session: CoachSessionDoc) => Boolean(session.pending?.since && Date.now() - session.pending.since.getTime() < PENDING_LIMIT_MS)

type StoredScenario = Scenario & { label: string; difficultyLabel: string; focusLabel?: string }

function sessionView(session: CoachSessionDoc, saved: number[] = []) {
  const scenario = session.scenario as StoredScenario | null
  return {
    id: session.id as string,
    persona: session.persona,
    mode: session.mode || COACHES[session.persona].modes[0]!.key,
    title: session.title,
    // The client's hidden details show only after the session is scored.
    scenario: scenario
      ? { label: scenario.label, difficulty: scenario.difficultyLabel, focus: scenario.focusLabel ?? null, clientName: scenario.card.name, card: session.evaluation ? scenario.card : null }
      : null,
    messages: session.messages.map((m) => ({
      role: m.role,
      text: m.text,
      at: m.at,
      attachments: m.attachments.map((a) => ({ id: a.id ?? '', name: a.name ?? '' })),
      dm: (m.dm as DmAnalysis | undefined) ?? null,
      crm: m.crm?.leadId ? { leadId: m.crm.leadId.toString(), name: m.crm.name ?? '', at: m.crm.at } : null,
    })),
    scored: dimensionsOf(session.persona, session.mode).length > 0,
    pending: isPending(session) ? { since: session.pending!.since, progress: session.pending!.progress, eta: session.pending!.eta } : null,
    failed: session.failed || null,
    // Whose cloned voice reads the answers (null = the device's Hebrew voice).
    speaker: speakerOf(session.persona),
    evaluation: session.evaluation ?? null,
    // PDF task 20: the practice task from this session, the question to Yarin and Oran, and the answers kept in the notebook.
    practiceTaskId: session.practiceTaskId?.toString() ?? null,
    handoff: session.handoff?.at ? { at: session.handoff.at } : null,
    saved,
    updatedAt: session.updatedAt,
  }
}

/** The view with the answers that the customer kept in the notebook (by their place in the session). */
async function viewOf(session: CoachSessionDoc) {
  const notes = await NotebookNote.find({ customerId: session.customerId, coachSessionId: session._id }).select('coachIndex')
  return sessionView(
    session,
    notes.flatMap((n) => (typeof n.coachIndex === 'number' ? [n.coachIndex] : [])),
  )
}

async function findSession(customer: CustomerDoc, id: string, res: Response): Promise<CoachSessionDoc | null> {
  const session = isValidObjectId(id) ? await CoachSession.findOne({ _id: id, customerId: customer._id }) : null
  if (!session) res.status(404).json({ error: 'השיחה לא נמצאה' })
  return session
}

async function requireReleased(persona: CoachPersona, res: Response): Promise<boolean> {
  if (await botReleased(persona)) return true
  res.status(503).json({ error: aiWorks() ? 'המאמן הזה בבדיקות איכות וייפתח בקרוב.' : 'המאמנים בהפסקה קצרה. נסו שוב מאוחר יותר.' })
  return false
}

async function memoryOf(customer: CustomerDoc, persona: CoachPersona) {
  return CoachMemory.findOneAndUpdate({ customerId: customer._id, persona }, {}, { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true })
}

// ---------- The coaches and the customer's progress with each ----------

/** The first words the customer wrote in a chat, so they recognize it in the list. */
const previewOf = (session: CoachSessionDoc) =>
  (session.messages.find((m) => m.role === 'user')?.text ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 110)
const chatItem = (s: CoachSessionDoc) => ({
  id: s.id as string,
  persona: s.persona,
  title: s.title,
  preview: previewOf(s),
  turns: s.messages.length,
  score: s.evaluation?.score ?? null,
  updatedAt: s.updatedAt,
})

/** The average of each area over some scored sessions (null = no score in it yet). */
const averagesOf = (dimensions: { key: string; label: string }[], sessions: CoachSessionDoc[]) =>
  dimensions.map((d) => {
    const values = sessions.flatMap((s) => s.evaluation!.dimensions.filter((x) => x.key === d.key && (x.score ?? -1) >= 0).map((x) => x.score!))
    return { key: d.key, label: d.label, score: values.length ? Math.round(values.reduce((a, b) => a + b, 0) / values.length) : null }
  })
const trendOf = (sessions: CoachSessionDoc[]) => sessions.slice(-12).map((s) => ({ id: s.id as string, score: s.evaluation!.score!, at: s.evaluation!.at ?? s.updatedAt }))

coachRouter.get('/coach', async (_req, res) => {
  const customer = customerOf(res)
  const [all, memories] = await Promise.all([
    CoachSession.find({ customerId: customer._id }).sort({ updatedAt: -1 }).limit(150),
    CoachMemory.find({ customerId: customer._id }),
  ])
  // Every chat is kept; the list shows the chats where the customer wrote something, newest first.
  const sessions = all.filter((s) => s.messages.some((m) => m.role === 'user'))
  const coaches = await Promise.all(
    COACH_PERSONAS.map(async (persona) => {
      const coach = COACHES[persona]
      const own = sessions.filter((s) => s.persona === persona)
      const scored = own.filter((s) => typeof s.evaluation?.score === 'number').reverse()
      // A mode with its own areas (the DM simulation) has its own track, apart from the coach's main progress.
      const main = scored.filter((s) => !modeOf(persona, s.mode).dimensions)
      const memory = memories.find((m) => m.persona === persona)
      return {
        persona,
        title: coach.title,
        available: await botReleased(persona),
        paused: !aiWorks(),
        modes: coach.modes.map((m) => ({
          key: m.key,
          label: m.label,
          description: m.description,
          roleplay: Boolean(m.roleplay),
          needsWork: Boolean(m.needsWork),
          scored: dimensionsOf(persona, m.key).length > 0,
          more: Boolean(m.more),
          ...(m.roleplay ? { scenarios: scenariosOf(persona, m.key).map((s) => ({ key: s.key, label: s.label })) } : {}),
          ...(m.focuses ? { focuses: m.focuses.map((f) => ({ key: f.key, label: f.label })) } : {}),
        })),
        sessions: own.length,
        last: own[0] ? chatItem(own[0]) : null,
        scores: trendOf(main),
        dimensions: averagesOf(coach.dimensions, main.slice(-5)),
        tracks: coach.modes.flatMap((m) => {
          const done = m.dimensions ? scored.filter((s) => s.mode === m.key) : []
          return m.dimensions && done.length ? [{ key: m.key, label: m.label, scores: trendOf(done), dimensions: averagesOf(m.dimensions, done.slice(-5)) }] : []
        }),
        notes: (memory?.notes ?? []).map((n) => ({ id: n._id.toString(), text: n.text ?? '', at: n.at })),
        commitments: (memory?.commitments ?? []).slice(-10).map((c) => ({ id: c._id.toString(), text: c.text ?? '', at: c.at, done: Boolean(c.doneAt) })),
        // The mental coach: what blocked the customer in the last talks (PDF task 20).
        blockers: persona === 'mental' ? blockersOf(own) : [],
      }
    }),
  )
  res.json({
    coaches,
    voice: speechMode() !== 'off',
    scenarios: SCENARIOS.map((s) => ({ key: s.key, label: s.label })),
    difficulties: DIFFICULTIES.map((d) => ({ key: d.key, label: d.label })),
    sessions: sessions.slice(0, 80).map(chatItem),
  })
})

/** The blockers that the mental coach named in the last ten summed-up talks, the most frequent first. */
function blockersOf(sessions: CoachSessionDoc[]) {
  const counts = new Map<BlockerKey, number>()
  for (const s of sessions.filter((x) => x.evaluation).slice(0, 10)) {
    const key = s.evaluation?.blocker
    if (key && key in BLOCKERS) counts.set(key as BlockerKey, (counts.get(key as BlockerKey) ?? 0) + 1)
  }
  return [...counts].sort((a, b) => b[1] - a[1]).map(([key, count]) => ({ key, label: BLOCKERS[key], count }))
}

// ---------- Memory: the customer sees what a coach knows, and can correct it ----------

const personaParam = z.enum(COACH_PERSONAS)

coachRouter.delete('/coach-memory/:persona/notes/:id', async (req, res) => {
  const persona = personaParam.safeParse(req.params.persona)
  if (!persona.success || !isValidObjectId(req.params.id)) {
    res.status(404).json({ error: 'השורה לא נמצאה' })
    return
  }
  await CoachMemory.updateOne({ customerId: customerOf(res)._id, persona: persona.data }, { $pull: { notes: { _id: req.params.id } } })
  res.json({ ok: true })
})

coachRouter.patch('/coach-memory/:persona/commitments/:id', async (req, res) => {
  const body = parseBody(z.object({ done: z.boolean() }), req, res)
  if (!body) return
  const persona = personaParam.safeParse(req.params.persona)
  if (!persona.success || !isValidObjectId(req.params.id)) {
    res.status(404).json({ error: 'השורה לא נמצאה' })
    return
  }
  await CoachMemory.updateOne(
    { customerId: customerOf(res)._id, persona: persona.data, 'commitments._id': req.params.id },
    { $set: { 'commitments.$.doneAt': body.done ? new Date() : null } },
  )
  res.json({ ok: true })
})

// ---------- Sessions ----------

const startBody = z.object({
  persona: personaParam,
  mode: z.string().max(40).default(''),
  scenario: z.string().max(40).default('dm'),
  difficulty: z.string().max(40).default('medium'),
  /** A practice of one part of the talk (for example only the questions), or 'all'. */
  focus: z.string().max(40).default('all'),
})

/** In a DM simulation where the seller writes first, the chat opens with a note of the app and not with the lead's words. */
function stageNote(s: ScenarioDef, name: string): string {
  return s.key === 'cold'
    ? `(${name} לא מכיר/ה אתכם, ועוד לא היה ביניכם קשר. כתבו את ההודעה הראשונה.)`
    : `(${name} הגיב/ה לסטורי שלכם ועוד לא כתב/ה לכם. כתבו את ההודעה הראשונה.)`
}

coachRouter.post('/coach', async (req, res) => {
  const body = parseBody(startBody, req, res)
  if (!body) return
  const customer = customerOf(res)
  if (!(await requireReleased(body.persona, res))) return
  const coach = COACHES[body.persona]
  const mode = modeOf(body.persona, body.mode)
  try {
    let opener = mode.opener ?? ''
    let scenario: StoredScenario | null = null
    let title = mode.label
    if (mode.roleplay) {
      // The simulated client gets a full, hidden identity and opens the conversation.
      await useAiQuota(customer._id)
      const list = scenariosOf(body.persona, mode.key)
      const s = list.find((x) => x.key === body.scenario) ?? list[0]!
      const d = DIFFICULTIES.find((x) => x.key === body.difficulty) ?? DIFFICULTIES[1]
      const found = focusOf(body.persona, mode.key, body.focus)
      const focus = found?.dimensions.length ? found : null
      const card = await castClient({ persona: body.persona, mode: mode.key, scenario: s.key, difficulty: d.key, business: await businessFile(customer, { persona: body.persona }) })
      scenario = { key: s.key, difficulty: d.key, card, label: s.label, difficultyLabel: d.label, ...(focus ? { focus: focus.key, focusLabel: focus.label } : {}) }
      opener = s.writesFirst ? stageNote(s, card.name) : card.first
      title = `${mode.label}: ${s.label}${focus ? ` · ${focus.label}` : ''}`
    } else {
      // Opening a coach again does not pile up empty chats: an empty chat of the same kind from the last week opens again.
      const empty = await CoachSession.findOne({
        customerId: customer._id,
        persona: body.persona,
        mode: mode.key,
        scenario: null,
        'messages.1': { $exists: false },
        createdAt: { $gte: new Date(Date.now() - 7 * 86_400_000) },
      }).sort({ createdAt: -1 })
      if (empty) {
        res.status(201).json({ session: await viewOf(empty) })
        return
      }
      const memory = await memoryOf(customer, body.persona)
      const open = memory.commitments.filter((c) => !c.doneAt).at(-1)
      if (open?.text) opener = `${opener}\n\nבפעם הקודמת סיכמנו: ${open.text}. איך הלך?`
    }
    const session = await CoachSession.create({
      customerId: customer._id,
      persona: body.persona,
      mode: mode.key,
      title: title || coach.title,
      scenario,
      messages: [{ role: 'assistant', text: opener }],
    })
    res.status(201).json({ session: sessionView(session) })
  } catch (err) {
    if (!sendAiError(err, res)) throw err
  }
})

coachRouter.get('/coach/:id', async (req, res) => {
  const session = await findSession(customerOf(res), req.params.id, res)
  if (session) res.json({ session: await viewOf(session) })
})

/** One answer of the coach (?at = its place in the session) in Yarin's or Oren's own voice. Only words that the coach
 * really wrote in this customer's session are spoken, so nobody can make the voice say anything else. */
coachRouter.get('/coach/:id/speech', async (req, res) => {
  // A voice costs money and is kept: not in an admin's view as the customer.
  if (isViewOnly()) {
    res.status(403).json({ error: VIEW_ONLY_MESSAGE, code: 'viewOnly' })
    return
  }
  const session = await findSession(customerOf(res), req.params.id, res)
  if (!session) return
  const at = Number(req.query.at)
  const message = Number.isInteger(at) && at >= 0 ? session.messages[at] : undefined
  const host = speakerOf(session.persona)
  const voice = host ? voiceSettings().voices[host] : null
  if (!message || message.role !== 'assistant' || !voice) {
    res.status(404).json({ error: 'אין כאן מה להשמיע' })
    return
  }
  await sendSpeech(req, res, voice.id, message.text ?? '')
})

// ---------- Real work: a file, a screenshot, or a worksheet from the plan ----------

/** Files wait here (by id) until a message uses them. They belong to the session's customer. */
coachRouter.post('/coach/:id/attachments', express.raw({ type: () => true, limit: MAX_ATTACHMENT }), async (req, res) => {
  const customer = customerOf(res)
  const session = await findSession(customer, req.params.id, res)
  if (!session) return
  if (!storageEnabled) {
    res.status(503).json({ error: 'אחסון הקבצים לא מוגדר' })
    return
  }
  const data: unknown = req.body
  const name = decodeURIComponent(String(req.headers['x-file-name'] ?? '')).trim().slice(0, 200)
  const contentType = String(req.headers['content-type'] ?? 'application/octet-stream').slice(0, 200)
  if (!Buffer.isBuffer(data) || data.length === 0 || !name) {
    res.status(400).json({ error: 'הקובץ ריק' })
    return
  }
  if (kindOf({ name, contentType }) === 'other') {
    res.status(415).json({ error: 'אפשר לצרף תמונה, PDF, Word, מצגת, טבלה, טקסט, סרטון או הקלטה.' })
    return
  }
  const id = randomUUID()
  // The key holds the customer and the session, so an id from another session finds nothing.
  const key = `coach/${customer.id as string}/${session.id as string}/${id}-${safeFileName(name)}`
  await putObject(key, data, contentType)
  res.status(201).json({ attachment: { id, name, contentType, size: data.length, key } })
})

/** A place for a large file (a call recording): the browser uploads it straight to the storage. */
coachRouter.post('/coach/:id/uploads', async (req, res) => {
  const body = parseBody(z.object({ name: z.string().trim().min(1).max(200), contentType: z.string().max(200).default(''), size: z.number().int().positive().max(MAX_RECORDING, 'אפשר להעלות הקלטה עד 600MB') }), req, res)
  if (!body) return
  const customer = customerOf(res)
  const session = await findSession(customer, req.params.id, res)
  if (!session) return
  if (!storageEnabled) {
    res.status(503).json({ error: 'אחסון הקבצים לא מוגדר' })
    return
  }
  const contentType = body.contentType || 'application/octet-stream'
  if (kindOf({ name: body.name, contentType }) !== 'media') {
    res.status(415).json({ error: 'קובץ גדול יכול להיות רק הקלטה או סרטון.' })
    return
  }
  const id = randomUUID()
  const key = `coach/${customer.id as string}/${session.id as string}/${id}-${safeFileName(body.name)}`
  res.status(201).json({
    attachment: { id, name: body.name, contentType, size: body.size, key },
    upload: { url: await signedUploadUrl(key, contentType), headers: { 'Content-Type': contentType } },
  })
})

/** Speech to text for the message box: the customer talks instead of typing. */
coachRouter.post('/voice', express.raw({ type: () => true, limit: MAX_VOICE }), async (req, res) => {
  const customer = customerOf(res)
  const data: unknown = req.body
  if (!Buffer.isBuffer(data) || data.length < 500) {
    res.status(400).json({ error: 'ההקלטה ריקה. נסו שוב.' })
    return
  }
  if (speechMode() === 'off') {
    res.status(503).json({ error: 'זיהוי הדיבור לא פעיל בשרת. אפשר להקליד.' })
    return
  }
  try {
    await useAiQuota(customer._id)
    const text = await voiceText(data)
    if (text === null) throw new AiError(502, 'לא הצלחנו לפענח את ההקלטה. נסו שוב או הקלידו.')
    res.json({ text })
  } catch (err) {
    if (!sendAiError(err, res)) throw err
  }
})

/** The customer's own work that a coach can open: handed-in worksheets and files. */
coachRouter.get('/coach-work', async (_req, res) => {
  const customer = customerOf(res)
  const plan = await planOf(customer)
  if (!plan) {
    res.json({ work: [] })
    return
  }
  const tasks = new Map(learnerTasks(plan, customer).map((t) => [t._id.toString(), t]))
  const [responses, files] = await Promise.all([
    WorksheetResponse.find({ customerId: customer._id, planId: plan._id, submittedAt: { $ne: null } }, { attempts: 0, chat: 0 }).sort({ submittedAt: -1 }),
    Submission.find({ customerId: customer._id, planId: plan._id, status: 'ready' }).sort({ createdAt: -1 }).limit(30),
  ])
  res.json({
    work: [
      ...responses.flatMap((r) => {
        const task = tasks.get(r.taskId.toString())
        return task ? [{ kind: 'worksheet' as const, id: task._id.toString(), title: task.title, at: r.submittedAt }] : []
      }),
      ...files.map((f) => ({ kind: 'file' as const, id: f.id as string, title: f.fileName, at: f.createdAt })),
    ],
  })
})

const messageBody = z.object({
  text: z.string().trim().max(8000, 'ההודעה ארוכה מדי').default(''),
  attachments: z
    .array(z.object({ id: z.uuid(), name: z.string().max(200), contentType: z.string().max(200), size: z.number().int().positive().max(MAX_RECORDING), key: z.string().max(500) }))
    .max(4, 'עד ארבעה קבצים בהודעה')
    .default([]),
  work: z
    .array(z.object({ kind: z.enum(['worksheet', 'file']), id: z.string().refine(isValidObjectId) }))
    .max(3, 'עד שלוש עבודות בהודעה')
    .default([]),
})

/** Opens the attached work. The text of worksheets goes into the message, so it stays in the conversation. */
async function collectWork(customer: CustomerDoc, session: CoachSessionDoc, body: z.infer<typeof messageBody>) {
  const prefix = `coach/${customer.id as string}/${session.id as string}/`
  const files: (WorkFile & { id: string })[] = body.attachments
    .filter((a) => a.key.startsWith(prefix) && a.key.includes(a.id))
    .map((a) => ({ id: a.id, name: a.name, contentType: a.contentType, size: a.size, key: a.key }))
  let text = ''
  const plan = body.work.length ? await planOf(customer) : null
  for (const item of body.work) {
    if (item.kind === 'file') {
      const file = await Submission.findOne({ _id: item.id, customerId: customer._id, status: 'ready' })
      if (file) files.push({ id: file.id as string, name: file.fileName, contentType: file.contentType, size: file.size, key: file.key, note: file.note })
    } else {
      const response = await WorksheetResponse.findOne({ customerId: customer._id, taskId: item.id })
      const task = plan ? learnerTasks(plan, customer).find((t) => t._id.toString() === item.id) : null
      if (response && task?.worksheet) {
        // Work from the old in-app screen has answers; work handed in as a file has the text the examiner read.
        const answers = (response.answers ?? {}) as WorksheetAnswers
        const body = Object.keys(answers).length ? answersAsText(task.worksheet as Worksheet, answers) : (response.fileText ?? '')
        if (body.trim()) text += `\n\n[העבודה במשימה: ${task.title}]\n${body.slice(0, 6000)}`
      }
    }
  }
  return { files, text }
}

/** Texts of recordings from earlier in the session, so the coach can come back to them. */
const recordingsOf = (m: CoachSessionDoc['messages'][number], limit: number) =>
  m.attachments.flatMap((x) => (x.text ? [`[תמלול של "${x.name}"]\n${x.text.slice(0, limit)}`] : [])).join('\n\n')

/**
 * Answers the last message of a session (the customer's). A recording is heard first, which can take minutes, so
 * the caller decides if to wait for this.
 */
async function answer(customer: CustomerDoc, sessionId: string, files: (WorkFile & { id: string })[]): Promise<{ skipped: string[] }> {
  const session = (await CoachSession.findById(sessionId))!
  const persona = session.persona
  const scenario = session.scenario as StoredScenario | null
  const last = session.messages.at(-1)!
  let shown = 0
  const opened = files.length
    ? await readFiles(files, {
        long: true,
        onProgress: (share) => {
          if (share - shown < 0.04) return
          shown = share
          void CoachSession.updateOne({ _id: sessionId, pending: { $ne: null } }, { $set: { 'pending.progress': share } }).catch(() => undefined)
        },
      })
    : null
  const content: string | AiContent = opened ? [{ type: 'text', text: last.text }, ...opened.content] : last.text
  const earlier: CoachTurn[] = session.messages.slice(0, -1).map((m) => ({
    role: m.role as 'user' | 'assistant',
    // Files of earlier messages are not sent again; their names and the texts of recordings stay.
    content: m.attachments.length ? `${m.text}\n[צורפו: ${m.attachments.map((x) => x.name).join(', ')}]${recordingsOf(m, 24_000) ? `\n\n${recordingsOf(m, 24_000)}` : ''}` : m.text,
  }))
  // A long chat that the customer continues: its opening, a mark, and its last part (from an answer of the coach).
  let history = earlier
  if (earlier.length > HISTORY) {
    let from = earlier.length - HISTORY
    while (from < earlier.length - 1 && earlier[from]!.role !== 'assistant') from++
    history = [earlier[0]!, { role: 'user', content: '(חלק מוקדם של השיחה לא מוצג כאן. ממשיכים מאיפה שעצרנו.)' }, ...earlier.slice(from)]
  }
  const [method, business] = await Promise.all([scenario ? '' : approvedMethod(persona), businessFile(customer, { persona })])
  const turns: CoachTurn[] = [...history, { role: 'user', content }]
  // The DM coach answers with a structured analysis (stage, heat, the five questions, the next message); the text is its rendering.
  let analysis: DmAnalysis | null = null
  let reply: string
  if (modeOf(persona, session.mode).dm) {
    const a = await dmReply({ method, business, history: turns })
    analysis = a.analyzed ? a : null
    reply = dmText(a).trim() || 'לא הצלחתי לקרוא את השיחה. הדביקו אותה שוב כטקסט, או צרפו צילום מסך ברור.'
  } else {
    reply = await coachReply({ persona, mode: session.mode, scenario, method, business, history: turns })
  }
  if (opened) {
    for (const file of last.attachments) {
      const text = opened.transcripts[file.name ?? '']
      if (text) file.text = text.slice(0, 78_000)
    }
    session.markModified('messages')
  }
  session.messages.push({ role: 'assistant', text: reply.slice(0, 12_000), attachments: [], at: new Date(), ...(analysis ? { dm: analysis } : {}) })
  session.pending = null
  session.failed = ''
  await session.save()
  if (persona === 'mental') {
    await award(customer._id, { skill: 'mindset', points: XP.mentalSession, refKey: `mental:${dayKey()}`, label: 'שיחה עם המאמן המנטלי' })
  }
  return { skipped: opened?.skipped ?? [] }
}

/** The same, after the request ended. A failure is written on the session, and the customer can try again. */
async function answerLater(customerId: string, sessionId: string, files: (WorkFile & { id: string })[]): Promise<void> {
  try {
    const customer = await Customer.findById(customerId)
    if (customer) await answer(customer, sessionId, files)
  } catch (err) {
    if (!(err instanceof AiError)) console.error('A coach could not answer', err)
    const why = err instanceof AiError ? err.message : 'המאמן לא הצליח לענות. נסו שוב.'
    await CoachSession.updateOne({ _id: sessionId }, { $set: { pending: null, failed: why } }).catch(() => undefined)
  }
}

const hasRecording = (files: WorkFile[]) => files.some((f) => kindOf(f) === 'media')
/** Speech is usually 8-16 kB a second; a video is much heavier. A rough guess is enough for a waiting message. */
const secondsGuess = (files: WorkFile[]) =>
  files.filter((f) => kindOf(f) === 'media').reduce((sum, f) => sum + f.size / (f.contentType.startsWith('video/') ? 350_000 : 12_000), 0)

coachRouter.post('/coach/:id/message', async (req, res) => {
  const body = parseBody(messageBody.extend({ seconds: z.number().min(0).max(20_000).optional() }), req, res)
  if (!body) return
  const customer = customerOf(res)
  const session = await findSession(customer, req.params.id, res)
  if (!session) return
  if (!(await requireReleased(session.persona, res))) return
  if (!body.text && body.attachments.length === 0 && body.work.length === 0) {
    res.status(400).json({ error: 'כתבו הודעה או צרפו עבודה' })
    return
  }
  if (isPending(session)) {
    res.status(409).json({ error: 'המאמן עוד מקשיב להקלטה. התשובה תופיע כאן.' })
    return
  }
  if (session.messages.length >= MAX_MESSAGES) {
    res.status(409).json({ error: 'השיחה הזו ארוכה מדי. פתחו שיחה חדשה.' })
    return
  }
  try {
    await useAiQuota(customer._id)
    const { files, text } = await collectWork(customer, session, body)
    for (const file of files.filter((f) => f.size > MAX_ATTACHMENT)) {
      if (!(await headObject(file.key))) throw new AiError(409, 'ההעלאה לא הגיעה לאחסון. נסו שוב.')
    }
    const said = `${body.text}${text}`.trim() || (hasRecording(files) ? 'צירפתי הקלטה.' : 'צירפתי את העבודה.')
    session.messages.push({ role: 'user', text: said.slice(0, 12_000), attachments: files.map(({ id, name, contentType, size, key }) => ({ id, name, contentType, size, key })), at: new Date() })
    session.failed = ''
    if (hasRecording(files)) {
      session.pending = { since: new Date(), progress: 0, eta: speechEta(Math.min(7200, body.seconds ?? secondsGuess(files))) }
      await session.save()
      void answerLater(customer.id as string, session.id as string, files)
      res.status(202).json({ session: await viewOf(session), skipped: [] })
      return
    }
    await session.save()
    try {
      const { skipped } = await answer(customer, session.id as string, files)
      res.json({ session: await viewOf((await CoachSession.findById(session.id))!), skipped })
    } catch (err) {
      // The message comes back to the box, so it does not stay in the session without an answer.
      await CoachSession.updateOne({ _id: session._id }, { $pop: { messages: 1 } })
      throw err
    }
  } catch (err) {
    if (!sendAiError(err, res)) throw err
  }
})

/** Tries again to answer the last message (a recording that could not be heard, or a cut in the middle). */
coachRouter.post('/coach/:id/retry', async (req, res) => {
  const customer = customerOf(res)
  const session = await findSession(customer, req.params.id, res)
  if (!session) return
  if (!(await requireReleased(session.persona, res))) return
  const last = session.messages.at(-1)
  if (!last || last.role !== 'user' || isPending(session)) {
    res.status(409).json({ error: 'אין הודעה שמחכה לתשובה.' })
    return
  }
  try {
    await useAiQuota(customer._id)
    const files = last.attachments.map((x) => ({ id: x.id ?? '', name: x.name ?? '', contentType: x.contentType ?? '', size: x.size ?? 0, key: x.key ?? '' }))
    session.pending = { since: new Date(), progress: 0, eta: speechEta(Math.min(7200, secondsGuess(files))) }
    session.failed = ''
    await session.save()
    void answerLater(customer.id as string, session.id as string, files)
    res.status(202).json({ session: await viewOf(session), skipped: [] })
  } catch (err) {
    if (!sendAiError(err, res)) throw err
  }
})

/** Ends a session: scores by area (or a summary), and what the coach keeps for the next time. */
coachRouter.post('/coach/:id/evaluate', async (req, res) => {
  const customer = customerOf(res)
  const session = await findSession(customer, req.params.id, res)
  if (!session) return
  const persona = session.persona
  if (!(await requireReleased(persona, res))) return
  // A recorded call is enough work for a score; a chat needs a few turns.
  const withRecording = session.messages.some((m) => m.attachments.some((x) => x.text))
  if (isPending(session) || session.messages.filter((m) => m.role === 'user').length < (withRecording ? 1 : 2)) {
    res.status(409).json({ error: isPending(session) ? 'המאמן עוד מקשיב להקלטה.' : 'כתבו לפחות שתי הודעות לפני שמסיימים.' })
    return
  }
  const coach = COACHES[persona]
  const scenario = session.scenario as StoredScenario | null
  try {
    await useAiQuota(customer._id)
    const recordings = session.messages.map((m) => recordingsOf(m, 60_000)).filter(Boolean).join('\n\n')
    const areas = dimensionsOf(persona, session.mode)
    const out = await evaluateSession({
      persona,
      mode: session.mode,
      scenario,
      business: await businessFile(customer, { persona }),
      ...(recordings ? { work: [{ type: 'text' as const, text: `The recordings they brought (automatic transcripts, without speaker names):\n<recordings>\n${recordings.slice(0, 80_000)}\n</recordings>` }] } : {}),
      transcript: transcriptOf(persona, Boolean(scenario), session.messages.map((m) => ({ role: m.role, text: m.text }))),
    })
    const dimensions = areas.flatMap((d) => {
      const found = out.dimensions.find((x) => x.key === d.key)
      return found ? [{ key: d.key, label: d.label, score: Math.max(-1, Math.min(100, Math.round(found.score))), evidence: found.evidence, better: found.better }] : []
    })
    const score = areas.length ? sessionScore(dimensions) : null
    const first = !session.evaluation
    session.set('evaluation', {
      score,
      summary: out.summary,
      strengths: out.strengths.slice(0, 3),
      improvements: out.improvements.slice(0, 3),
      nextStep: out.nextStep,
      dimensions,
      blocker: persona === 'mental' && out.blocker !== 'none' ? out.blocker : '',
      at: new Date(),
    })
    await session.save()
    // The analysis of a real sales call ends with a practice task (PDF task 20): the customer can remove it.
    if (first && persona === 'sales' && session.mode === 'review' && out.nextStep.trim()) {
      await practiceTask(customer, session).catch((err) => console.error('Coach practice task', err))
    }

    // Remember for next time (once per session).
    if (first) {
      const memory = await memoryOf(customer, persona)
      const known = new Set(memory.notes.map((n) => n.text))
      for (const text of out.memory.slice(0, 4)) if (!known.has(text)) memory.notes.push({ text: text.slice(0, 300), at: new Date() })
      while (memory.notes.length > 30) memory.notes.shift()
      if (out.nextStep) memory.commitments.push({ text: out.nextStep.slice(0, 400), at: new Date(), doneAt: null })
      while (memory.commitments.length > 20) memory.commitments.shift()
      await memory.save()
    }
    if (score !== null) {
      await award(customer._id, {
        skill: coach.skill,
        points: Math.round((score / 100) * XP.simulatorMax),
        refKey: `coach:${session.id as string}`,
        label: `${session.title}: ציון ${score}`,
        mode: 'best',
      })
    }
    res.json({ session: await viewOf(session) })
  } catch (err) {
    if (!sendAiError(err, res)) throw err
  }
})

// ---------- PDF task 20: a practice task, a question to Yarin and Oran, and an answer kept in the notebook ----------

/** At most this many open practice tasks from the coaches, so they do not hide the tasks from Yarin and Oran. */
const MAX_OPEN_PRACTICE = 3
/** At most this many open questions from the coaches to the team. */
const MAX_OPEN_HANDOFFS = 3

/** The start of a text, cut at a word, for a title. */
function shortText(text: string, max: number): string {
  const one = text.replace(/\s+/g, ' ').trim()
  if (one.length <= max) return one
  const cut = one.slice(0, max)
  return `${cut.slice(0, Math.max(cut.lastIndexOf(' '), max - 20)).trim()}…`
}

/** Makes the practice task of a scored session (once). Returns the task, or the reason why not. */
async function practiceTask(customer: CustomerDoc, session: CoachSessionDoc): Promise<{ taskId: string } | { status: number; error: string }> {
  if (session.practiceTaskId) {
    const existing = await FollowTask.findOne({ _id: session.practiceTaskId, customerId: customer._id }).select('_id')
    if (existing) return { taskId: existing.id as string }
  }
  const evaluation = session.evaluation
  if (!evaluation?.nextStep?.trim()) return { status: 409, error: 'סיימו את השיחה וקבלו משוב לפני שמוסיפים משימת תרגול.' }
  const [openPractice, all] = await Promise.all([
    FollowTask.countDocuments({ customerId: customer._id, source: 'coach', status: { $ne: 'done' } }),
    FollowTask.countDocuments({ customerId: customer._id }),
  ])
  if (openPractice >= MAX_OPEN_PRACTICE) return { status: 409, error: 'יש לכם כבר שלוש משימות תרגול פתוחות מהמאמנים. סמנו אחת כבוצעה או הסירו אותה, ואז הוסיפו.' }
  if (all >= MAX_FOLLOW_TASKS) return { status: 409, error: 'יש יותר מדי משימות. פנו לירין ואורן.' }
  const coach = COACHES[session.persona]
  const improvements = (evaluation.improvements ?? []).filter(Boolean).slice(0, 3)
  const description = [
    evaluation.nextStep.trim(),
    improvements.length ? `\nמה לשפר:\n${improvements.map((i) => `• ${i}`).join('\n')}` : '',
    `\nמתוך השיחה „${session.title || coach.title}” עם ${coach.title}. זו הצעה אוטומטית של המאמן, לא משימה מירין ואורן.`,
  ]
    .filter(Boolean)
    .join('\n')
  const task = await FollowTask.create({
    customerId: customer._id,
    title: `תרגול: ${shortText(evaluation.nextStep, 110)}`,
    description: description.slice(0, 4000),
    priority: 'normal',
    dueAt: null,
    source: 'coach',
    sourceTitle: (session.title || coach.title).slice(0, 200),
    coachSessionId: session._id,
    by: coach.title,
    // The customer chose it, so it is not new to them.
    customerSeenAt: new Date(),
  })
  session.practiceTaskId = task._id
  await session.save()
  return { taskId: task.id as string }
}

coachRouter.post('/coach/:id/practice-task', async (req, res) => {
  const customer = customerOf(res)
  const session = await findSession(customer, req.params.id, res)
  if (!session) return
  const out = await practiceTask(customer, session)
  if ('error' in out) {
    res.status(out.status).json({ error: out.error })
    return
  }
  res.json({ taskId: out.taskId, session: await viewOf(session) })
})

/** A question from a coach session to Yarin and Oran: it goes to the team's inbox with the background of the session. */
coachRouter.post('/coach/:id/handoff', async (req, res) => {
  const body = parseBody(z.object({ question: z.string().trim().min(5, 'כתבו את השאלה (לפחות כמה מילים)').max(1000, 'השאלה ארוכה מדי') }), req, res)
  if (!body) return
  const customer = customerOf(res)
  const session = await findSession(customer, req.params.id, res)
  if (!session) return
  if (session.handoff?.ticketId && (await AdiTicket.exists({ _id: session.handoff.ticketId, status: 'open' }))) {
    res.status(409).json({ error: 'כבר שלחתם שאלה מהשיחה הזו. ירין ואורן יחזרו אליכם.' })
    return
  }
  if ((await AdiTicket.countDocuments({ customerId: customer._id, source: 'coach', status: 'open' })) >= MAX_OPEN_HANDOFFS) {
    res.status(409).json({ error: 'יש לכם כבר שלוש שאלות פתוחות לירין ואורן. הם יחזרו אליכם בקרוב.' })
    return
  }
  const coach = COACHES[session.persona]
  const lastAnswer = session.messages.findLast((m) => m.role === 'assistant')?.text ?? ''
  const background = session.evaluation?.summary ? `סיכום המאמן: ${session.evaluation.summary}` : lastAnswer ? `התשובה האחרונה של המאמן: ${lastAnswer}` : ''
  const context = `מתוך שיחה עם ${coach.title} („${session.title || coach.title}”, ${session.messages.length} הודעות).${background ? ` ${background.replace(/\s+/g, ' ')}` : ''}`
  const ticket = await AdiTicket.create({
    customerId: customer._id,
    kind: 'question',
    owner: 'both',
    source: 'coach',
    coachSessionId: session._id,
    text: body.question,
    context: shortText(context, 990),
  })
  session.handoff = { ticketId: ticket._id, at: new Date() }
  await session.save()
  res.status(201).json({ session: await viewOf(session) })
})

/**
 * The DM coach: keeps the analysis of a DM (by its place in the session) in the log of a lead in the CRM, which the
 * customer picks. The heat goes on the lead only when it has none; the stage does not change (a message moves nothing).
 */
coachRouter.post('/coach/:id/messages/:index/crm', async (req, res) => {
  const body = parseBody(z.object({ leadId: z.string().refine(isValidObjectId, 'הליד לא נמצא') }), req, res)
  if (!body) return
  const customer = customerOf(res)
  const session = await findSession(customer, req.params.id, res)
  if (!session) return
  const index = Number(req.params.index)
  const message = Number.isInteger(index) && index >= 0 ? session.messages[index] : undefined
  const analysis = message?.dm as DmAnalysis | undefined
  if (!message || message.role !== 'assistant' || session.persona !== 'sales' || !analysis?.analyzed) {
    res.status(404).json({ error: 'אין כאן ניתוח לשמור' })
    return
  }
  const lead = await CrmLead.findOne({ _id: body.leadId, customerId: customer._id })
  if (!lead) {
    res.status(404).json({ error: 'הליד לא נמצא' })
    return
  }
  // Saving to the same lead again changes nothing.
  if (message.crm?.leadId?.toString() !== lead.id) {
    const note = `מאמן DM: ${analysis.summary} | הצעד הבא: ${analysis.nextAction}`
      .replace(/\s+/g, ' ')
      // A phone number does not go into the log, also when the model copied one.
      .replace(/\+?\d[\d\s-]{7,}\d/g, '[מספר]')
      .trim()
      .slice(0, 300)
    if (lead.log.length >= MAX_CRM_LOG) lead.log.shift()
    lead.log.push({ kind: 'message', on: israelDay(), note })
    if (!lead.heat && analysis.heat >= 1 && analysis.heat <= 4) lead.heat = analysis.heat
    await lead.save()
    message.crm = { leadId: lead._id, name: lead.name, at: new Date() }
    session.markModified('messages')
    await session.save()
  }
  res.json({ session: await viewOf(session) })
})

/** Keeps one answer of the coach (by its place in the session) in the notebook. Keeping it again changes nothing. */
coachRouter.post('/coach/:id/messages/:index/save', async (req, res) => {
  const customer = customerOf(res)
  const session = await findSession(customer, req.params.id, res)
  if (!session) return
  const index = Number(req.params.index)
  const message = Number.isInteger(index) && index >= 0 ? session.messages[index] : undefined
  if (!message || message.role !== 'assistant' || !message.text?.trim()) {
    res.status(404).json({ error: 'אין כאן מה לשמור' })
    return
  }
  let note = await NotebookNote.findOne({ customerId: customer._id, coachSessionId: session._id, coachIndex: index })
  if (!note) {
    if ((await NotebookNote.countDocuments({ customerId: customer._id })) >= MAX_NOTES) {
      res.status(409).json({ error: `המחברת מלאה (${MAX_NOTES} רשומות). מחקו רשומות ישנות כדי לשמור.` })
      return
    }
    const coach = COACHES[session.persona]
    note = await NotebookNote.create({
      customerId: customer._id,
      kind: 'coach',
      title: shortText(`${coach.title} · ${session.title || modeOf(session.persona, session.mode).label}`, 200),
      text: message.text.trim().slice(0, MAX_COACH_NOTE_LENGTH),
      coachSessionId: session._id,
      coachIndex: index,
    })
  }
  res.json({ note: noteView(note, new Map()), session: await viewOf(session) })
})
