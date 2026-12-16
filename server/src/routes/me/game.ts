import { randomBytes, randomUUID } from 'node:crypto'
import { Router } from 'express'
import { z } from 'zod'
import { businessFile } from '../../ai/businessFile.ts'
import { AiError, aiWorks, sendAiError, useAiQuota } from '../../ai/claude.ts'
import { readFiles, type WorkFile } from '../../ai/files.ts'
import { methodOfTask, standardOfTask } from '../../ai/knowledge.ts'
import { verdictFor } from '../../ai/prompts.ts'
import { defendWork, importWork, proposeFromAnswer, reviewWork, secondWay } from '../../ai/sessions.ts'
import { checkHistory } from '../../game/compare.ts'
import { answersAsText, fieldAnswerText, worksheetAnswersSchema, worksheetGuide, type Quiz, type Worksheet, type WorksheetAnswers, type WorksheetField } from '../../game/content.ts'
import { handInOf, passScoreOf, TRIES_BEFORE_MOVING_ON, versionOf, workModeOf } from '../../game/flow.ts'
import { moneyLessonSaved } from '../../game/lessonMoney.ts'
import { XP } from '../../game/rules.ts'
import { answerHash, approvedNow, approveFields, blocking, canHandOver, failedRounds, resultOf, reviewPassed, ROUNDS_BEFORE_HELP, scoreOfResult, type ApprovedField, type Point, type Result } from '../../game/verdict.ts'
import { coachLabel, coachOf, NO_COACH_LABEL } from '../../game/coach.ts'
import { stageLabel } from '../../game/tracks.ts'
import { isMediaFile, splitWork } from '../../game/work.ts'
import { award, gameSummary } from '../../game/xp.ts'
import { parseBody } from '../../http.ts'
import { Customer, type CustomerDoc } from '../../models/Customer.ts'
import { Lead, QuizAttempt, RewardDelivery, WORK_WAYS, WorksheetResponse, type WorksheetResponseDoc } from '../../models/Game.ts'
import { sendDocx, worksheetDocx } from '../../game/worksheetDocx.ts'
import { DEFAULT_PASS_SCORE, type PlanDoc, type TaskView } from '../../models/Plan.ts'
import { Submission, type SubmissionDoc } from '../../models/Submission.ts'
import { botReleased } from '../../ai/release.ts'
import { avatarApproved } from '../../content/avatarEvents.ts'
import { researchNote } from '../../content/research.ts'
import { changedKeys, markEdits, teamEditor } from '../../auth/teamEdit.ts'
import { isViewOnly } from '../../auth/viewOnly.ts'
import { tellAdminsRequest } from '../../whatsapp/notify.ts'
import { customerOf, findTask, openTask, planOf, planView, skillOf, syncTask, worksInFile } from './shared.ts'

// The learning loop for customers: the work (a filled Word file, or the in-app work screen of tasks without one)
// with versions, the AI examiner, quizzes, the summary of both metrics, and "bring a friend".
export const gameRouter = Router()

/** Every customer gets a short, unguessable referral code the first time it is needed. */
async function ensureReferralCode(customer: CustomerDoc): Promise<string> {
  if (customer.referralCode) return customer.referralCode
  // An admin's view as the customer makes no code (it shows none yet).
  if (isViewOnly()) return ''
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = randomBytes(5).toString('base64url').replace(/[-_]/g, '').slice(0, 7).toUpperCase()
    if (code.length < 6 || (await Customer.exists({ referralCode: code }))) continue
    customer.referralCode = code
    await customer.save()
    return code
  }
  throw new Error('Could not create a referral code')
}

gameRouter.get('/game', async (_req, res) => {
  const customer = customerOf(res)
  await ensureReferralCode(customer)
  res.json({ game: await gameSummary(customer, await planOf(customer)) })
})

// ---------- Worksheet ----------

/** A check that takes longer than this was cut off (a video of five minutes takes about four). */
const REVIEW_LIMIT_MS = 12 * 60_000

const isReviewing = (response: WorksheetResponseDoc | null) => Boolean(response?.reviewingSince && Date.now() - response.reviewingSince.getTime() < REVIEW_LIMIT_MS)

const fieldsOf = (ws: Worksheet | null): WorksheetField[] => (ws ? ws.sections.flatMap((s) => s.fields) : [])
const isTextField = (field: WorksheetField | undefined): field is WorksheetField => Boolean(field) && (field!.type === 'short' || field!.type === 'long')

/** What the view needs to know about the task: its worksheet (which answers are approved) and its pass score. */
type TaskOf = { worksheet?: unknown; passScore?: number | null } | null

type StoredPoint = Omit<Point, 'resolvedAt'> & { resolvedAt?: Date | null }

/**
 * The examiner's review as the customer reads it: a result and points, never a number. A review from before the three
 * results (2026-12-15) is read the same way: its result comes from its score, and its fixes become points.
 */
function reviewView(response: WorksheetResponseDoc, pass: number) {
  const review = response.review
  if (!review) return null
  const result = resultOf(review, pass) ?? 'fix'
  const stored = (review.points ?? []) as unknown as StoredPoint[]
  const points = review.result
    ? stored.map((p) => ({ id: p.id, level: p.level, fieldId: p.fieldId, label: p.label, missing: p.missing, now: p.now, how: p.how, why: p.why, proposal: p.proposal, reason: p.reason, question: p.question, status: p.status, answer: p.answer }))
    : (review.improvements ?? []).slice(0, 3).map((text, i) => ({ id: `old${i + 1}`, level: result === 'fix' ? 'must' : 'nice', fieldId: '', label: '', missing: '', now: text, how: '', why: '', proposal: '', reason: '', question: '', status: 'open', answer: '' }))
  return {
    attempt: review.attempt ?? 1,
    result,
    /** Made before the three results: no proposals and no questions, the fix is a new version. */
    old: !review.result,
    headline: review.headline ?? '',
    summary: review.summary ?? '',
    next: review.next ?? '',
    strengths: review.strengths ?? [],
    points,
    followUp: (review.followUp ?? []).map((f) => ({ item: f.item ?? '', status: f.status ?? 'open', note: f.note ?? '' })),
    block: review.block?.what || review.block?.help ? { what: review.block.what ?? '', help: review.block.help ?? '' } : null,
    /** The system tried another way after the rounds that did not pass (ready fixes, one question, or move on). */
    second: Boolean(review.second?.at),
    criteria: (review.criteria ?? []).map((c) => ({ criterion: c.criterion ?? '', status: c.status ?? 'missing', evidence: c.evidence ?? '', fix: c.fix ?? '' })),
    progress: review.progress ?? '',
    filesRead: review.filesRead ?? [],
    filesSkipped: review.filesSkipped ?? [],
    finalNote: review.finalNote ?? '',
    reviewedAt: review.reviewedAt ?? null,
    finishedAt: review.finishedAt ?? null,
  }
}

export function responseView(response: WorksheetResponseDoc | null, task: TaskOf = null, coach = NO_COACH_LABEL) {
  if (!response) {
    return { answers: {}, submittedAt: null, review: null, reviewing: false, reviewError: null, chat: [], attempts: [], accepted: false, human: null, checks: [], approved: [], failed: 0, canPass: false, stuck: null, coach, imported: null, fileText: '' }
  }
  const pass = task?.passScore ?? DEFAULT_PASS_SCORE
  const worksheet = (task?.worksheet ?? null) as Worksheet | null
  const answers = (response.answers ?? {}) as WorksheetAnswers
  const failed = failedRounds(response.rounds ?? [], response.attempts, pass)
  const noAnswers = Object.keys(answers).length === 0
  return {
    answers,
    submittedAt: response.submittedAt,
    review: reviewView(response, pass),
    reviewing: isReviewing(response),
    reviewError: response.reviewError || null,
    chat: response.chat.map((turn) => ({ role: turn.role, text: turn.text, at: turn.at })),
    // The result of every version, without a number.
    attempts: response.attempts.map((a) => ({
      number: a.number ?? 1,
      files: a.files,
      submittedAt: a.submittedAt,
      result: a.score === null || a.score === undefined ? null : resultOf({ score: a.score }, pass),
      summary: a.summary,
    })),
    accepted: Boolean(response.acceptedAt),
    human:
      response.human && response.human.status !== 'none'
        ? {
            status: response.human.status,
            request: response.human.request,
            note: response.human.note,
            comments: (response.human.comments ?? []).map((c) => ({ fieldId: c.fieldId, label: c.label, quote: c.quote, problem: c.problem, why: c.why, fix: c.fix, output: c.output, level: c.level })),
            by: response.human.by,
            at: response.human.at,
          }
        : null,
    // Every check of Yarin and Oran, newest first: a newer check never hides the older ones.
    checks: checkHistory(response).reverse(),
    /** The answers that were approved and did not change since: they stay approved. */
    approved: [...approvedNow(worksheet, answers, (response.approvedFields ?? []) as unknown as ApprovedField[])],
    /** Checked versions in a row that did not pass. */
    failed,
    /**
     * The work can go to the responsible coach: after two rounds that did not pass, and only when the second way
     * could not unblock it (see canHandOver).
     */
    canPass: canHandOver(response.review, failed, pass),
    stuck: response.stuck?.at && response.human?.status === 'requested' ? { at: response.stuck.at, rounds: response.stuck.rounds ?? failed } : null,
    /** The name the customer sees for the responsible coach (or "המלווה שלכם"). */
    coach,
    /** Answers found in the document that was handed in as a file; they wait for the customer's approval. */
    imported: response.imported?.at ? { answers: (response.imported.answers ?? {}) as Record<string, string>, files: response.imported.files ?? [], at: response.imported.at } : null,
    /** Work done in a file before all work moved into the portal: its text, to read next to the work screen. */
    fileText: noAnswers || response.way === 'file' ? (response.fileText ?? '') : '',
  }
}

/** The task of a response inside the plan (for its worksheet and pass score). */
function taskOfPlan(plan: PlanDoc, taskId: string): TaskOf {
  for (const chapter of plan.chapters) {
    const task = chapter.tasks.find((t) => String(t._id) === taskId)
    if (task) return { worksheet: task.worksheet, passScore: task.passScore }
  }
  return null
}

/** The worksheet state, and the plan (its steps, the focus and the level can change). */
async function withPlan(customer: CustomerDoc, plan: PlanDoc, response: WorksheetResponseDoc | null, completed = false) {
  return { view: responseView(response, response ? taskOfPlan(plan, response.taskId.toString()) : null, await coachLabel(customer)), plan: await planView(customer, plan), completed }
}

const findResponse = (customer: CustomerDoc, taskId: string) => WorksheetResponse.findOne({ customerId: customer._id, taskId })

gameRouter.get('/tasks/:taskId/worksheet', async (req, res) => {
  const customer = customerOf(res)
  const found = await openTask(customer, req.params.taskId, res)
  if (!found) return
  const response = await findResponse(customer, req.params.taskId)
  // The team sees that the customer opened the work after their check. "View as the customer" changes nothing.
  if (response?.human?.at && !isViewOnly() && !teamEditor() && (!response.customerSeenAt || response.customerSeenAt < response.human.at)) {
    await WorksheetResponse.updateOne({ _id: response._id }, { $set: { customerSeenAt: new Date() } })
  }
  res.json({ view: responseView(response, found.task, await coachLabel(customer)) })
})

const answersBody = z.object({ answers: worksheetAnswersSchema })

async function saveAnswers(customerId: CustomerDoc['_id'], planId: unknown, taskId: string, answers: WorksheetAnswers) {
  // The answers that really changed: a team member's edit gets a badge, the customer's own edit takes it away.
  const before = await WorksheetResponse.findOne({ customerId, taskId }).select('answers').lean()
  const changed = changedKeys(before?.answers as Record<string, unknown> | undefined, answers)
  const response = await WorksheetResponse.findOneAndUpdate({ customerId, taskId }, { $set: { answers, planId } }, { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true })
  // Writing in the portal is a choice: a later change of the default does not move this work to the Word file.
  if (!response.way) {
    await WorksheetResponse.updateOne({ _id: response._id, way: null }, { $set: { way: 'portal' } })
    response.way = 'portal'
  }
  // The money-map lesson builds the money area of the business (game/lessonMoney.ts). It runs beside the save.
  void moneyLessonSaved(customerId, planId, taskId)
  await markEdits(customerId, changed.map((fieldId) => `ws:${taskId}:${fieldId}`))
  return response
}

// Since 2026-12-15 every worksheet is done in the portal (Yarin: "הכל בתוך הפורטל"). Work that was done in a file
// before moves here: the file stays as reference material, and the answers come over with the customer's approval.
gameRouter.put('/tasks/:taskId/way', async (req, res) => {
  const body = parseBody(z.object({ way: z.enum(WORK_WAYS) }), req, res)
  if (!body) return
  const customer = customerOf(res)
  const found = await openTask(customer, req.params.taskId, res)
  if (!found) return
  const { task, plan } = found
  if (body.way !== 'portal' || !task.worksheet) {
    res.status(409).json({ error: 'את המשימות ממלאים כאן בפורטל. קבצים שהגשתם בעבר נשארים לצד העבודה.' })
    return
  }
  const response = await WorksheetResponse.findOneAndUpdate(
    { customerId: customer._id, taskId: task.id },
    { $set: { way: 'portal' }, $setOnInsert: { planId: plan._id, answers: {} } },
    { upsert: true, returnDocument: 'after' },
  )
  res.json(await withPlan(customer, plan, response))
})

/** The documents (not videos) that the customer handed in for a task, oldest first. */
const documentsOf = async (customer: CustomerDoc, taskId: string) =>
  (await Submission.find({ customerId: customer._id, taskId, status: 'ready' }).sort({ createdAt: 1 })).filter((f) => !isMediaFile(f))

/** The text of the newest documents that the customer handed in (no AI: the files are only opened and read). */
export async function fileTextOf(files: SubmissionDoc[], limit = 30_000): Promise<{ text: string; read: string[]; skipped: string[] }> {
  const read = await readFiles(files.slice(-3).map((f) => workFile(f)))
  return { text: textOf(read.content as { type: string; text?: string }[], limit), read: read.read, skipped: read.skipped }
}

/**
 * Reads the document that the customer handed in as a file and finds their answers in it, by question. The answers
 * wait in `imported`: nothing is written into the work until the customer approves (see the next route).
 */
export async function importFromFiles(response: WorksheetResponseDoc, worksheet: Worksheet, files: SubmissionDoc[]): Promise<number> {
  const read = await fileTextOf(files)
  const fileText = read.text
  if (!fileText) return 0
  if (!response.fileText) response.fileText = fileText.slice(0, 8000)
  const out = await importWork({ guide: worksheetGuide(worksheet, { ids: true }), fileText })
  const fields = new Map(fieldsOf(worksheet).map((f) => [f.id, f]))
  const answers: Record<string, string> = {}
  for (const entry of out.answers) {
    const field = fields.get(entry.field.replace(/[[\]]/g, '').trim())
    const text = entry.text.trim()
    // Only plain text answers and lists come over; a table or a choice is filled in by the customer.
    if (!field || !text || !['short', 'long', 'list'].includes(field.type)) continue
    answers[field.id] = text.slice(0, 8000)
  }
  response.set('imported', { answers, files: read.read, at: new Date() })
  return Object.keys(answers).length
}

gameRouter.post('/tasks/:taskId/worksheet/import', async (req, res) => {
  const customer = customerOf(res)
  const found = await openTask(customer, req.params.taskId, res)
  if (!found) return
  const { task, plan } = found
  const worksheet = task.worksheet as Worksheet | null
  const files = worksheet ? await documentsOf(customer, task.id) : []
  if (!worksheet || files.length === 0) {
    res.status(409).json({ error: 'אין קובץ שהגשתם למשימה הזו.' })
    return
  }
  if (!aiWorks()) {
    res.status(503).json({ error: 'ההעברה האוטומטית לא זמינה כרגע. הקובץ שלכם מופיע כאן, ואפשר להעתיק ממנו.' })
    return
  }
  try {
    await useAiQuota(customer._id)
    const response = (await findResponse(customer, task.id)) ?? (await WorksheetResponse.create({ customerId: customer._id, planId: plan._id, taskId: task.id, answers: {} }))
    const count = await importFromFiles(response, worksheet, files)
    if (count === 0) {
      res.status(409).json({ error: 'לא מצאנו בקובץ תשובות שאפשר להעביר. הקובץ נשאר כאן, ואפשר להעתיק ממנו.' })
      return
    }
    await response.save()
    res.json(await withPlan(customer, plan, response))
  } catch (err) {
    if (!sendAiError(err, res)) throw err
  }
})

/** The customer approved the answers found in their file: they go into the empty questions only. */
gameRouter.post('/tasks/:taskId/worksheet/import/accept', async (req, res) => {
  const body = parseBody(z.object({ accept: z.boolean().default(true) }), req, res)
  if (!body) return
  const customer = customerOf(res)
  const found = await openTask(customer, req.params.taskId, res)
  if (!found) return
  const { task, plan } = found
  const worksheet = task.worksheet as Worksheet | null
  const response = await findResponse(customer, task.id)
  if (!worksheet || !response?.imported?.at) {
    res.status(409).json({ error: 'אין תשובות שמחכות להעברה.' })
    return
  }
  if (body.accept) {
    const answers = { ...((response.answers ?? {}) as WorksheetAnswers) }
    const found = (response.imported.answers ?? {}) as Record<string, string>
    for (const field of fieldsOf(worksheet)) {
      const text = found[field.id]
      // What the customer already wrote in the portal is never written over.
      if (!text || fieldAnswerText(field, answers[field.id])) continue
      answers[field.id] = field.type === 'list' ? text.split('\n').map((line) => line.replace(/^\s*(?:[-•*]|\d+[.)])\s*/, '').trim()).filter(Boolean) : text
    }
    response.answers = answers
    response.markModified('answers')
    // The mark "this work came from a file" stays, so the document keeps showing next to the work screen.
    if (!response.way) response.way = 'file'
  }
  response.set('imported', null)
  await response.save()
  res.json(await withPlan(customer, plan, response))
})

// The in-portal document as a Word file (right to left), with the customer's answers: to keep, print or send.
gameRouter.get('/tasks/:taskId/worksheet/docx', async (req, res) => {
  const customer = customerOf(res)
  const found = await openTask(customer, req.params.taskId, res)
  if (!found) return
  const worksheet = found.task.worksheet as Worksheet | null
  if (!worksheet) {
    res.status(404).json({ error: 'אין מסך עבודה למשימה הזו' })
    return
  }
  const response = await findResponse(customer, found.task.id)
  const answers = (response?.answers ?? {}) as WorksheetAnswers
  const file = worksheetDocx(found.task.title, worksheet, { answers, byline: `${customer.name} · ${new Date().toLocaleDateString('he-IL', { timeZone: 'Asia/Jerusalem' })}` })
  sendDocx(res, found.task.title, file)
})

// A draft. It saves by itself while the customer writes.
gameRouter.put('/tasks/:taskId/worksheet', async (req, res) => {
  const body = parseBody(answersBody, req, res)
  if (!body) return
  const customer = customerOf(res)
  const found = await openTask(customer, req.params.taskId, res)
  if (!found) return
  const response = await saveAnswers(customer._id, found.plan._id, req.params.taskId, body.answers)
  res.json({ view: responseView(response, found.task, await coachLabel(customer)) })
})

function filledFields(ws: Worksheet, answers: WorksheetAnswers): number {
  return ws.sections
    .flatMap((s) => s.fields)
    .filter((field) => {
      const value = answers[field.id]
      if (Array.isArray(value)) return value.some((row) => (Array.isArray(row) ? row.some((c) => c.trim()) : String(row).trim()))
      return value !== undefined && String(value).trim() !== ''
    }).length
}

// Handing in makes a new version. Earlier versions stay, so the customer sees how the work improves.
gameRouter.post('/tasks/:taskId/worksheet/submit', async (req, res) => {
  const body = parseBody(answersBody, req, res)
  if (!body) return
  const customer = customerOf(res)
  const found = await openTask(customer, req.params.taskId, res)
  if (!found) return
  const { task, plan } = found
  const worksheet = task.worksheet as Worksheet | null
  if (!worksheet) {
    res.status(404).json({ error: 'אין מסך עבודה למשימה הזו' })
    return
  }
  if (isReviewing(await findResponse(customer, task.id))) {
    res.status(409).json({ error: 'הבוחן קורא עכשיו את הגרסה הקודמת. חכו לתשובה, ואז הגישו.' })
    return
  }
  const files = await Submission.find({ customerId: customer._id, taskId: task.id, status: 'ready' }).sort({ createdAt: 1 })
  if (filledFields(worksheet, body.answers) === 0 && files.length === 0) {
    res.status(409).json({ error: 'מסך העבודה ריק. מלאו לפחות חלק ממנו, או צרפו קובץ.' })
    return
  }
  const response = await saveAnswers(customer._id, plan._id, task.id, body.answers)
  const work = splitWork(files, versionTimes(response))
  response.submittedAt = new Date()
  response.acceptedAt = null
  response.seenAt = null
  response.attempts.push({
    number: versionOf(response) + 1,
    answers: body.answers,
    files: [...work.kept, ...work.fresh].map((f) => f.fileName),
    submittedAt: new Date(),
    score: null,
    summary: '',
  })
  // Keep the first version and the newest ones; the documents stay small.
  if (response.attempts.length > 12) response.attempts.splice(1, 1)
  await response.save()
  await award(customer._id, { skill: skillOf(task), points: XP.worksheet, refKey: `worksheet:${task.id}`, label: `מסך עבודה הוגש: ${task.title}` })
  const completed = await syncTask(customer, plan, task)
  res.json(await withPlan(customer, plan, response, completed))
})

// ---------- The AI examiner ("הבוחן") ----------

/** When the versions of the work were made, oldest first. */
const versionTimes = (response: WorksheetResponseDoc) => response.attempts.flatMap((a) => (a.submittedAt ? [a.submittedAt] : []))

const workFile = (f: SubmissionDoc, tag = ''): WorkFile => ({ name: f.fileName, contentType: f.contentType, size: f.size, key: f.key, note: f.note, tag })

const reviewPoints = (score: number) => Math.round((Math.max(0, Math.min(100, score)) / 100) * XP.reviewMax)

async function awardReview(customer: CustomerDoc, task: TaskView, score: number, label: string) {
  await award(customer._id, { skill: skillOf(task), points: reviewPoints(score), refKey: `review:${task.id}`, label, mode: 'best' })
}

const hasAnswers = (answers: unknown) => Boolean(answers && typeof answers === 'object' && Object.keys(answers).length > 0)

/**
 * What the examiner gets besides the files: the answers of the work screen, each with the id of its question (so a
 * point can name its answer). Work that was done in a file has no answers here: then this is the list of questions
 * that the file should answer.
 */
const workText = (task: TaskView, answers: unknown) => {
  if (!task.worksheet) return '(this task has no worksheet; judge the files)'
  if (hasAnswers(answers)) return answersAsText(task.worksheet as Worksheet, answers as WorksheetAnswers, { ids: true })
  const guide = worksheetGuide(task.worksheet as Worksheet)
  const handIn = handInOf(task)
  if (handIn === 'video') return `(A camera task: the work is the video in the files below. The worksheet only helps them prepare, so it is not scored; if they handed it in too, read it only to understand what they meant to say. It asks:)\n${guide}`
  if (handIn === 'both') return `(The participant filled in the task's worksheet file (the plan) and filmed a video (the execution); both are in the files below. The worksheet asks:)\n${guide}`
  return `(The work is in the files below. The worksheet asks:)\n${guide}`
}

/** The work as the examiner's defense reads it: the answers, or the text of the handed-in files. */
const defenseText = (task: TaskView, response: WorksheetResponseDoc) =>
  !hasAnswers(response.answers) && response.fileText ? `(The text of the files they handed in:)\n${response.fileText}` : workText(task, response.answers)

/** The text of the handed-in files, kept for the business file (what the coaches and Adi know). */
function textOf(content: { type: string; text?: string }[], limit = 8000): string {
  return content
    .flatMap((block) => (block.type === 'text' && block.text ? [block.text] : []))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, limit)
}

/** A file that could not be opened is a technical fault, never a judgment of the work (Yarin, 2026-12-15). */
class FileFault extends Error {
  constructor(names: string[]) {
    super(
      `לא הצלחנו לפתוח את ${names.length === 1 ? `הקובץ "${names[0]}"` : 'הקבצים שהעליתם'}. זו תקלה טכנית ולא הערכה של העבודה: לא נרשמה בדיקה. העלו שוב כ-PDF, Word, תמונה או MP4, או בקשו מירין ואורן להסתכל.`,
    )
  }
}

/** What the participant did with an earlier point, in words the examiner reads on the re-check. */
function didWith(point: StoredPoint, changed: boolean): string {
  if (point.status === 'accepted') return 'accepted your proposed answer as it is (closed)'
  if (point.status === 'dismissed') return 'skipped this recommendation'
  if (point.status === 'answered') return `answered your question: "${point.answer.replace(/\s+/g, ' ').slice(0, 500)}"${changed ? ' and the answer changed' : ''}`
  if (point.status === 'edited') return 'rewrote the answer themselves'
  return changed ? 'changed the answer' : 'did not change the answer'
}

/** Where the participant is: the place in the program and the state of the business. */
function stageOf(customer: CustomerDoc, plan: PlanDoc, taskId: string): string {
  const chapters = plan.chapters
  const index = chapters.findIndex((c) => c.tasks.some((t) => String(t._id) === taskId))
  const chapter = chapters[index]
  const number = chapters.slice(0, Math.max(0, index)).reduce((n, c) => n + c.tasks.length, 0) + (chapter?.tasks.findIndex((t) => String(t._id) === taskId) ?? 0) + 1
  const total = chapters.reduce((n, c) => n + c.tasks.length, 0)
  return [
    chapter ? `Task ${number} of ${total} in the program, in level ${index + 1} of ${chapters.length} ("${chapter.title}").` : '',
    customer.stage ? `Business stage: ${stageLabel(customer.stage)}.` : '',
    number <= Math.ceil(total / 3) ? 'This is early in the program: a first hypothesis is a full answer here.' : '',
  ]
    .filter(Boolean)
    .join(' ')
}

type RoundLike = { attempt?: number | null; result?: string | null; points?: { level?: string | null; now?: string | null; missing?: string | null }[] | null; at?: Date | null }

/** The fix history of a work, for the second way and for the coach's package: one line per round. */
function historyOf(rounds: RoundLike[]): { attempt: number; result: string; points: string[]; at: Date | null }[] {
  return rounds.slice(-6).map((r) => ({
    attempt: r.attempt ?? 0,
    result: r.result ?? '',
    points: (r.points ?? []).filter((p) => p.level === 'must').map((p) => (p.now || p.missing || '').replace(/\s+/g, ' ').slice(0, 220)).filter(Boolean),
    at: r.at ?? null,
  }))
}

/**
 * The second way for the open must points (Yarin, 15 Dec). It changes the points in place: a ready fix, one question,
 * a recommendation instead of a must (not substantive), or 'coach'. Returns why the customer is stuck and the
 * recommended solution, or null when it could not run (then the work may go to the coach as before).
 */
async function tryAnotherWay(input: {
  task: TaskView
  method: string
  business: string
  points: StoredPoint[]
  answers: WorksheetAnswers
  fields: Map<string, WorksheetField>
  rounds: RoundLike[]
}): Promise<{ why: string; recommend: string } | null> {
  const must = input.points.filter((p) => p.level === 'must')
  if (!must.length || !aiWorks()) return null
  try {
    const history = historyOf(input.rounds)
      .map((r) => `Version ${r.attempt}: ${r.result}${r.points.length ? `. Asked: ${r.points.join(' | ')}` : ''}`)
      .join('\n')
    const out = await secondWay({
      task: input.task.title,
      lesson: input.method,
      business: input.business,
      history: history || '(the rounds before this one)',
      points: must.map((p, i) => {
        const field = input.fields.get(p.fieldId)
        return { number: i + 1, field: p.fieldId, label: p.label, answer: field ? fieldAnswerText(field, input.answers[p.fieldId]) : '', missing: p.missing, now: p.now, textField: isTextField(field) }
      }),
    })
    for (const [i, p] of must.entries()) {
      const way = out.points.find((w) => w.number === i + 1)
      if (!way) {
        p.way = 'coach'
        continue
      }
      p.way = way.way
      if (way.way === 'proposal' && isTextField(input.fields.get(p.fieldId)) && way.proposal.trim()) {
        p.proposal = way.proposal.trim().slice(0, 8000)
        p.reason = way.reason.trim().slice(0, 800)
        p.question = ''
      } else if (way.way === 'question' && way.question.trim()) {
        p.question = way.question.trim().slice(0, 800)
        p.proposal = ''
        p.reason = ''
      } else if (way.way === 'minor') {
        p.level = 'nice'
      } else {
        // A proposal or a question without text, or a decision: it goes to the coach.
        p.way = 'coach'
        if (way.decision.trim()) p.why = [p.why, `ההחלטה המקצועית שנדרשת: ${way.decision.trim()}`].filter(Boolean).join('\n').slice(0, 2000)
      }
    }
    return { why: out.why.trim(), recommend: out.recommend.trim() }
  } catch (err) {
    if (!(err instanceof AiError)) console.error('The second way failed', err)
    return null
  }
}

/** Reads the work and stores the review. It runs after the answer, because a video can take minutes. */
async function runReview(customerId: string, taskId: string): Promise<void> {
  const customer = await Customer.findById(customerId)
  const found = customer ? await findTask(customer, taskId) : null
  const doc = customer ? await findResponse(customer, taskId) : null
  if (!customer || !found || !doc) return
  const { task, plan } = found
  const files = await Submission.find({ customerId: customer._id, taskId, status: 'ready' }).sort({ createdAt: 1 })
  const attempt = doc.attempts[doc.attempts.length - 1]!
  const before = doc.attempts.length > 1 ? doc.attempts[doc.attempts.length - 2]! : null
  // The examiner checks this version: the files handed in for it, and earlier parts that it did not replace.
  // Older files that newer ones replace stay out, so it never checks the old version again.
  const earlierTimes = versionTimes(doc).slice(0, -1)
  const work = splitWork(files, earlierTimes)
  const handIn = handInOf(task)
  const [read, method, standard, business, research] = await Promise.all([
    readFiles(
      [
        ...work.kept.map((f) => workFile(f, 'handed in with an earlier version and not replaced, so still part of this work')),
        ...work.fresh.map((f) => workFile(f, earlierTimes.length ? 'new in this version' : '')),
      ],
      { camera: handIn !== 'file' },
    ),
    methodOfTask(task.id),
    standardOfTask(task.id),
    businessFile(customer, { plan, skipTaskId: task.id }),
    // The avatar lesson: the research that lives in the portal, and a first avatar that is still a hypothesis.
    researchNote(customer._id, task).catch(() => ''),
  ])
  // Nothing could be read, and nothing was written in the portal: there is no work to judge, only a fault to report.
  if (read.read.length === 0 && read.skipped.length > 0 && !hasAnswers(attempt.answers)) throw new FileFault(read.skipped)

  const pass = passScoreOf(task)
  const worksheet = (task.worksheet ?? null) as Worksheet | null
  const fields = new Map(fieldsOf(worksheet).map((f) => [f.id, f]))
  const answers = (attempt.answers ?? {}) as WorksheetAnswers
  const oldAnswers = (before?.answers ?? {}) as WorksheetAnswers
  const changed = (fieldId: string) => {
    const field = fields.get(fieldId)
    return Boolean(field && before && answerHash(field, answers[fieldId]) !== answerHash(field, oldAnswers[fieldId]))
  }
  // What the check before this one asked, and what the participant did with each point.
  const last = doc.review && (doc.review.attempt ?? 1) < (attempt.number ?? versionOf(doc)) ? doc.review : null
  const lastPoints = (last?.result ? ((last.points ?? []) as unknown as StoredPoint[]) : []).filter((p) => p.level === 'must' || p.status !== 'dismissed')
  const earlier = last?.result
    ? lastPoints.map((p, i) => ({ number: i + 1, level: p.level, field: p.fieldId, missing: p.missing, now: p.now, did: didWith(p, changed(p.fieldId)) }))
    : (last?.improvements ?? []).slice(0, 3).map((text, i) => ({ number: i + 1, level: 'must', field: '', missing: '', now: text, did: 'handed in a new version' }))
  const approvedBefore = (doc.approvedFields ?? []) as unknown as ApprovedField[]
  const closed = last ? approvedNow(worksheet, answers, approvedBefore) : new Set<string>()
  const failed = failedRounds(doc.rounds ?? [], doc.attempts.slice(0, -1), pass)

  const review = await reviewWork({
    task: { title: task.title, description: task.description, rubric: task.rubric },
    handIn,
    passScore: pass,
    replaced: work.replaced.map((f) => f.fileName),
    method,
    standard,
    business,
    stage: stageOf(customer, plan, task.id),
    worksheet: [workText(task, attempt.answers), research].filter(Boolean).join('\n\n'),
    files: read.content,
    previous: before ? { number: before.number ?? 1, improvements: last?.improvements ?? [], worksheet: workText(task, before.answers) } : null,
    earlier,
    approved: [...closed].map((id) => `[${id}] ${fields.get(id)?.label ?? ''}`),
    failed,
  })
  doc.fileText = textOf(read.content as { type: string; text?: string }[])

  // An answer that was approved and did not change is closed: a point about it is dropped, whatever the model said.
  const kept = review.points.filter((p) => !closed.has(p.field.replace(/[[\]]/g, '').trim()))
  let result: Result = review.result === 'fix' && !kept.some((p) => p.level === 'must') ? 'recommend' : review.result
  const points: StoredPoint[] = kept.slice(0, 3).map((p) => {
    const field = fields.get(p.field.replace(/[[\]]/g, '').trim())
    // A ready answer only where it can go into the field with one click; never together with a question.
    const proposal = isTextField(field) && !p.question.trim() ? p.proposal.trim() : ''
    return {
      id: randomUUID().slice(0, 8),
      level: result === 'fix' ? p.level : 'nice',
      fieldId: field?.id ?? '',
      label: field?.label ?? '',
      missing: p.missing.trim(),
      now: p.now.trim(),
      how: p.how.trim(),
      why: p.why.trim(),
      proposal,
      reason: proposal ? p.reason.trim() : '',
      question: proposal ? '' : p.question.trim(),
      status: 'open',
      answer: '',
      resolvedAt: null,
      way: '',
    }
  })
  // The second way (Yarin, 15 Dec): after two rounds that did not pass, the system first tries to unblock the customer
  // itself. Only a real professional decision is left for the responsible coach.
  const second = result === 'fix' && failed + 1 >= ROUNDS_BEFORE_HELP ? await tryAnotherWay({ task, method, business, points, answers, fields, rounds: doc.rounds ?? [] }) : null
  if (second && !points.some((p) => p.level === 'must')) {
    result = 'recommend'
    for (const p of points) p.level = 'nice'
  }
  const score = scoreOfResult(result, pass, review.criteria)
  const nowFailed = result === 'fix' ? failed + 1 : 0
  const number = attempt.number ?? versionOf(doc)
  doc.set('review', {
    attempt: number,
    result,
    headline: review.headline.slice(0, 300),
    next: review.next.slice(0, 800),
    points,
    followUp: review.followUp.slice(0, 6).map((f) => ({ item: earlier.find((e) => e.number === f.number)?.now ?? '', status: f.status, note: f.note })).filter((f) => f.item),
    // The different kind of help comes only after rounds that did not pass.
    block: nowFailed >= ROUNDS_BEFORE_HELP && (review.block.what.trim() || review.block.help.trim()) ? { what: review.block.what.trim(), help: review.block.help.trim() } : null,
    failed: nowFailed,
    second: second ? { at: new Date(), why: second.why.slice(0, 1200), recommend: second.recommend.slice(0, 2000) } : null,
    score,
    verdict: verdictFor(score, pass),
    summary: review.summary,
    strengths: review.strengths.slice(0, 3),
    improvements: points.map((p) => p.now).filter(Boolean),
    questions: [],
    criteria: review.criteria.slice(0, 12),
    progress: before ? review.progress : '',
    filesRead: read.read,
    filesSkipped: read.skipped,
    finalScore: null,
    finalNote: '',
    reviewedAt: new Date(),
    // The examiner asks its question inside the feedback, so there is no defense: the check is finished.
    finishedAt: new Date(),
  })
  doc.rounds.push({ attempt: number, result, points: points.map((p) => ({ fieldId: p.fieldId, level: p.level, missing: p.missing.slice(0, 600), now: p.now.slice(0, 600), status: p.status })), at: new Date() })
  if (doc.rounds.length > 12) doc.rounds.splice(0, doc.rounds.length - 12)
  // Parts that passed stay approved: the next check does not open them again.
  doc.set('approvedFields', approveFields(worksheet, answers, points, approvedBefore, number, 'examiner'))
  attempt.score = score
  attempt.summary = review.summary.slice(0, 600)
  doc.markModified('attempts')
  doc.set('chat', [])
  doc.reviewingSince = null
  doc.reviewError = ''
  // An error that another process wrote while this check ran must not stay beside the result.
  doc.markModified('reviewError')
  await doc.save()
  await awardReview(customer, task, score, `הבוחן בדק: ${task.title}`)
  if (result !== 'fix' && task.docSlot === 'avatar') avatarApproved({ customerId: customer._id, planId: plan._id, taskId: task.id, by: 'examiner' })
  // The customer may have done something else meanwhile, so the progress is read again before it changes.
  const fresh = await Customer.findById(customerId)
  if (fresh) await syncTask(fresh, plan, task)
}

/**
 * Checks the newest version of a work again with the examiner of today (scripts/recheck-stuck-works.ts). The same path
 * as a check that the customer asks for: the result, the points, the task and the XP are all updated.
 */
export const recheckWork = (customerId: string, taskId: string): Promise<void> => runReview(customerId, taskId)

/** Runs the check in the background. A file that could not be opened is reported as a fault, and no version is counted. */
function launchReview(customerId: string, taskId: string): void {
  void runReview(customerId, taskId).catch(async (err: unknown) => {
    if (!(err instanceof AiError) && !(err instanceof FileFault)) console.error(`Review of task ${taskId} failed`, err)
    const why = err instanceof AiError || err instanceof FileFault ? err.message : 'הבדיקה נעצרה באמצע. נסו שוב בעוד רגע.'
    await WorksheetResponse.updateOne({ customerId, taskId }, { $set: { reviewingSince: null, reviewError: why } }).catch(() => undefined)
  })
}

/** Starts the check. The customer's screen follows it with GET. */
gameRouter.post('/tasks/:taskId/review', async (req, res) => {
  const customer = customerOf(res)
  const found = await openTask(customer, req.params.taskId, res)
  if (!found) return
  const { task, plan } = found
  if (!(await botReleased('reviewer'))) {
    res.status(503).json({ error: aiWorks() ? 'הבוחן בבדיקות איכות. ירין ואורן יעברו על העבודה.' : 'הבוחן בהפסקה קצרה. ירין ואורן יעברו על העבודה.' })
    return
  }
  const response = await findResponse(customer, task.id)
  const files = await Submission.find({ customerId: customer._id, taskId: task.id, status: 'ready' }).sort({ createdAt: 1 })
  if (!response?.submittedAt && files.length === 0) {
    res.status(409).json({ error: 'הגישו קודם את העבודה (הקובץ שמילאתם, או מסך העבודה), ואז הבוחן יבדוק.' })
    return
  }
  const mode = workModeOf(task, await worksInFile(customer._id, task))
  const handIn = handInOf(task)
  const videos = files.filter(isMediaFile).length
  if (handIn !== 'file' && videos === 0) {
    res.status(409).json({ error: 'העלו קודם את הסרטון, ואז הבוחן יצפה בו.' })
    return
  }
  if (mode === 'files' && handIn === 'both' && files.length === videos && !hasAnswers(response?.answers)) {
    res.status(409).json({ error: 'העלו גם את דף העבודה שמילאתם. בשיעור הזה הבוחן בודק גם את התכנון וגם את הסרטון.' })
    return
  }
  // A second press (or a second tab) joins the check that already runs.
  if (isReviewing(response)) {
    res.status(202).json(await withPlan(customer, plan, response))
    return
  }

  try {
    await useAiQuota(customer._id)
    const doc =
      response ?? (await WorksheetResponse.create({ customerId: customer._id, planId: plan._id, taskId: task.id, answers: {} }))
    // Work done in files: a file uploaded after the last version makes a new version, so the customer sees the work
    // improve. (On the in-app screen, handing in makes the version.)
    const last = doc.attempts[doc.attempts.length - 1]
    const newer = mode === 'files' && files.some((f) => !last?.submittedAt || f.createdAt > last.submittedAt)
    if (versionOf(doc) === 0 || newer) {
      const work = splitWork(files, versionTimes(doc))
      doc.attempts.push({ number: versionOf(doc) + 1, answers: {}, files: [...work.kept, ...work.fresh].map((f) => f.fileName), submittedAt: new Date(), score: null, summary: '' })
      if (doc.attempts.length > 12) doc.attempts.splice(1, 1)
      doc.submittedAt = new Date()
      doc.acceptedAt = null
      doc.seenAt = null
    }
    doc.reviewingSince = new Date()
    doc.reviewError = ''
    await doc.save()
    launchReview(customer.id as string, task.id)
    res.status(202).json(await withPlan(customer, plan, doc))
  } catch (err) {
    if (!sendAiError(err, res)) throw err
  }
})

/** The work and the plan while a check runs, and after it ends. */
gameRouter.get('/tasks/:taskId/review', async (req, res) => {
  const customer = customerOf(res)
  const found = await openTask(customer, req.params.taskId, res)
  if (!found) return
  res.json(await withPlan(customer, found.plan, await findResponse(customer, found.task.id)))
})

gameRouter.post('/tasks/:taskId/review/reply', async (req, res) => {
  const body = parseBody(z.object({ message: z.string().trim().min(1, 'כתבו תשובה').max(4000, 'התשובה ארוכה מדי') }), req, res)
  if (!body) return
  const customer = customerOf(res)
  const found = await openTask(customer, req.params.taskId, res)
  if (!found) return
  const { task, plan } = found
  const response = await findResponse(customer, task.id)
  if (!response?.review) {
    res.status(409).json({ error: 'בקשו קודם בדיקה מהבוחן.' })
    return
  }
  if (response.review.finishedAt) {
    res.status(409).json({ error: 'הבדיקה הסתיימה. אפשר להגיש גרסה חדשה.' })
    return
  }

  const first = response.review
  try {
    await useAiQuota(customer._id)
    const out = await defendWork({
      title: task.title,
      method: await methodOfTask(task.id),
      score: first.score ?? 0,
      summary: first.summary ?? '',
      improvements: first.improvements ?? [],
      worksheet: defenseText(task, response),
      chat: response.chat.map((t) => ({ role: t.role as 'user' | 'assistant', text: t.text })),
      message: body.message,
    })
    response.chat.push({ role: 'user', text: body.message, at: new Date() }, { role: 'assistant', text: out.reply, at: new Date() })
    if (out.done || response.chat.length >= 5) {
      const start = first.score ?? 0
      const score = Math.round(Math.max(0, start - 15, Math.min(100, start + 15, out.finalScore)))
      response.review.finalScore = score
      response.review.finalNote = out.finalNote
      response.review.verdict = verdictFor(score, passScoreOf(task))
      response.review.finishedAt = new Date()
      const attempt = response.attempts[response.attempts.length - 1]
      if (attempt) {
        attempt.score = score
        response.markModified('attempts')
      }
      await awardReview(customer, task, score, `ציון סופי מהבוחן: ${task.title}`)
    }
    await response.save()
    const completed = await syncTask(customer, plan, task)
    res.json(await withPlan(customer, plan, response, completed))
  } catch (err) {
    if (!sendAiError(err, res)) throw err
  }
})

/** Nobody gets stuck: after a few checked versions the customer may go on, and Yarin and Oren see it. */
gameRouter.post('/tasks/:taskId/move-on', async (req, res) => {
  const customer = customerOf(res)
  const found = await openTask(customer, req.params.taskId, res)
  if (!found) return
  if (found.task.mustPass) {
    res.status(409).json({ error: 'במשימה הזו ממשיכים אחרי שהעבודה עוברת את הבדיקה. אפשר לבקש מירין ואורן להסתכל עליה.' })
    return
  }
  const response = await findResponse(customer, found.task.id)
  const tries = response?.attempts.filter((a) => a.score !== null && a.score !== undefined).length ?? 0
  if (!response || tries < TRIES_BEFORE_MOVING_ON) {
    res.status(409).json({ error: 'נסו עוד גרסה אחת לפני שממשיכים. אתם קרובים.' })
    return
  }
  response.acceptedAt = new Date()
  response.set('human', { status: 'requested', request: 'הלקוח המשיך הלאה עם עבודה שלא עברה את הבוחן.', note: '', comments: [], by: '', at: null })
  await response.save()
  tellAdminsRequest(customer.name, response.id as string, found.task.title, response.human.request ?? '')
  const completed = await syncTask(customer, found.plan, found.task)
  res.json(await withPlan(customer, found.plan, response, completed))
})

/** "I want Yarin or Oren to look at this." */
gameRouter.post('/tasks/:taskId/human-check', async (req, res) => {
  const body = parseBody(z.object({ message: z.string().trim().max(1000, 'ההודעה ארוכה מדי').default('') }), req, res)
  if (!body) return
  const customer = customerOf(res)
  const found = await openTask(customer, req.params.taskId, res)
  if (!found) return
  const response = await findResponse(customer, found.task.id)
  if (!response?.submittedAt) {
    res.status(409).json({ error: 'הגישו קודם את העבודה.' })
    return
  }
  response.human = { status: 'requested', request: body.message, note: response.human?.note ?? '', comments: response.human?.comments ?? [], by: '', at: null }
  response.seenAt = null
  await response.save()
  tellAdminsRequest(customer.name, response.id as string, found.task.title, body.message)
  res.json(await withPlan(customer, found.plan, response))
})

// ---------- Fixing inside the feedback (Yarin, 2026-12-15) ----------
// The customer does not hand in the whole task again: a proposed answer is accepted with one click, a missing fact
// is answered right in the feedback, and the right answer of the worksheet is updated.

/**
 * After the customer worked on a point: when no "must" point is left open, the work passes without another check
 * (they took the examiner's own proposals). Returns true when the work passed just now.
 */
function settleReview(doc: WorksheetResponseDoc, task: TaskView): boolean {
  const review = doc.review
  if (!review?.result) return false
  const pass = passScoreOf(task)
  const worksheet = (task.worksheet ?? null) as Worksheet | null
  const points = (review.points ?? []) as unknown as StoredPoint[]
  const answers = (doc.answers ?? {}) as WorksheetAnswers
  const number = review.attempt ?? versionOf(doc)
  const passedNow = review.result === 'fix' && blocking(points).open === 0
  if (passedNow) {
    review.result = points.some((p) => p.level === 'nice' && p.status === 'open') ? 'recommend' : 'approved'
    review.score = scoreOfResult(review.result as Result, pass, review.criteria ?? [])
    review.verdict = verdictFor(review.score, pass)
    review.headline = 'התיקון נסגר, והעבודה מאושרת'
    review.next = 'אפשר להתקדם לשלב הבא. אין צורך להגיש שוב.'
    review.failed = 0
    review.block = null
    const attempt = doc.attempts[doc.attempts.length - 1]
    if (attempt) {
      attempt.score = review.score
      doc.markModified('attempts')
    }
    const round = doc.rounds[doc.rounds.length - 1]
    if (round && round.attempt === number) round.result = review.result as Result
    doc.markModified('rounds')
  }
  if (review.result !== 'fix' || passedNow) doc.set('approvedFields', approveFields(worksheet, answers, points, (doc.approvedFields ?? []) as unknown as ApprovedField[], number, 'examiner'))
  doc.markModified('review')
  return passedNow
}

gameRouter.post('/tasks/:taskId/review/points/:pointId', async (req, res) => {
  const body = parseBody(z.object({ action: z.enum(['accept', 'edit', 'answer', 'dismiss']), text: z.string().trim().max(8000, 'הטקסט ארוך מדי').default('') }), req, res)
  if (!body) return
  const customer = customerOf(res)
  const found = await openTask(customer, req.params.taskId, res)
  if (!found) return
  const { task, plan } = found
  const response = await findResponse(customer, task.id)
  const point = ((response?.review?.points ?? []) as unknown as StoredPoint[]).find((p) => p.id === req.params.pointId)
  if (!response || !point) {
    res.status(404).json({ error: 'ההערה לא נמצאה. רעננו את המסך.' })
    return
  }
  if (isReviewing(response)) {
    res.status(409).json({ error: 'הבוחן בודק עכשיו. חכו לתשובה.' })
    return
  }
  const worksheet = (task.worksheet ?? null) as Worksheet | null
  const field = fieldsOf(worksheet).find((f) => f.id === point.fieldId)
  const answers = { ...((response.answers ?? {}) as WorksheetAnswers) }
  const write = (text: string) => {
    answers[field!.id] = text
    response.answers = answers
    response.markModified('answers')
  }

  if (body.action === 'accept') {
    if (!point.proposal || !isTextField(field)) {
      res.status(409).json({ error: 'אין כאן הצעה מוכנה לאישור.' })
      return
    }
    write(point.proposal)
    point.status = 'accepted'
  } else if (body.action === 'edit') {
    if (!body.text || !isTextField(field)) {
      res.status(409).json({ error: 'כתבו את התשובה המתוקנת.' })
      return
    }
    write(body.text)
    // Their own text: the next focused check looks at it. Taking the proposal word for word closes the point.
    point.status = point.proposal && body.text === point.proposal ? 'accepted' : 'edited'
  } else if (body.action === 'answer') {
    if (!body.text) {
      res.status(409).json({ error: 'כתבו תשובה לשאלה.' })
      return
    }
    point.answer = body.text.slice(0, 4000)
    point.status = 'answered'
    if (isTextField(field)) {
      const current = fieldAnswerText(field, answers[field.id])
      let proposal = ''
      // With their answer the examiner can write the full answer for the field; they approve it with one click.
      if (aiWorks() && (await botReleased('reviewer'))) {
        try {
          await useAiQuota(customer._id)
          const out = await proposeFromAnswer({ label: field.label, current, missing: point.missing, question: point.question, answer: body.text })
          proposal = out.proposal.trim()
          point.reason = out.reason.trim().slice(0, 800)
        } catch {
          proposal = ''
        }
      }
      if (proposal) point.proposal = proposal.slice(0, 8000)
      // Without the AI their own words go into the answer as they are, under what they wrote before.
      else if (!current.includes(body.text)) write([current, body.text].filter(Boolean).join('\n'))
    }
  } else {
    if (point.level === 'must') {
      res.status(409).json({ error: 'זה תיקון מהותי, אי אפשר לדלג עליו. אם נתקעתם, אפשר להעביר אותו למלווה שלכם.' })
      return
    }
    point.status = 'dismissed'
  }
  point.resolvedAt = new Date()
  const passed = settleReview(response, task)
  await response.save()
  if (passed) {
    await awardReview(customer, task, response.review!.score ?? 0, `הבוחן אישר: ${task.title}`)
    if (task.docSlot === 'avatar') avatarApproved({ customerId: customer._id, planId: plan._id, taskId: task.id, by: 'examiner' })
  }
  const completed = await syncTask(customer, plan, task)
  res.json(await withPlan(customer, plan, response, completed))
})

/**
 * A focused check of what the customer fixed inside the feedback: the answers as they are now become the next
 * version, and the examiner looks first at its earlier points. One button, no new hand-in of the task.
 */
gameRouter.post('/tasks/:taskId/review/recheck', async (req, res) => {
  const customer = customerOf(res)
  const found = await openTask(customer, req.params.taskId, res)
  if (!found) return
  const { task, plan } = found
  const response = await findResponse(customer, task.id)
  if (!response?.review) {
    res.status(409).json({ error: 'בקשו קודם בדיקה מהבוחן.' })
    return
  }
  if (!aiWorks() || !(await botReleased('reviewer'))) {
    res.status(503).json({ error: 'הבוחן לא פתוח כרגע. מה שעדכנתם נשמר, ואפשר לבקש מירין ואורן להסתכל על העבודה.' })
    return
  }
  if (isReviewing(response)) {
    res.status(202).json(await withPlan(customer, plan, response))
    return
  }
  try {
    await useAiQuota(customer._id)
    const files = await Submission.find({ customerId: customer._id, taskId: task.id, status: 'ready' }).sort({ createdAt: 1 })
    const work = splitWork(files, versionTimes(response))
    // A reply to the examiner's question whose ready answer was not approved: their own words go into the answer,
    // so that the check reads them. The examiner's text never goes in without their click.
    const worksheet = (task.worksheet ?? null) as Worksheet | null
    const answers = { ...((response.answers ?? {}) as WorksheetAnswers) }
    for (const point of (response.review.points ?? []) as unknown as StoredPoint[]) {
      const field = fieldsOf(worksheet).find((f) => f.id === point.fieldId)
      if (point.status !== 'answered' || !point.answer || !isTextField(field)) continue
      const current = fieldAnswerText(field, answers[field.id])
      if (!current.includes(point.answer)) answers[field.id] = [current, point.answer].filter(Boolean).join('\n')
    }
    response.answers = answers
    response.markModified('answers')
    // A check that stopped before it gave a result left its version without a review: that version is used again.
    const unchecked = response.attempts[response.attempts.length - 1]
    if (unchecked && response.review.result && unchecked.score == null && (unchecked.number ?? 0) > (response.review.attempt ?? 0)) {
      unchecked.answers = answers
      unchecked.submittedAt = new Date()
      response.markModified('attempts')
    } else {
      response.attempts.push({ number: versionOf(response) + 1, answers, files: [...work.kept, ...work.fresh].map((f) => f.fileName), submittedAt: new Date(), score: null, summary: '' })
      if (response.attempts.length > 12) response.attempts.splice(1, 1)
    }
    response.submittedAt = new Date()
    response.acceptedAt = null
    response.seenAt = null
    response.reviewingSince = new Date()
    response.reviewError = ''
    await response.save()
    launchReview(customer.id as string, task.id)
    res.status(202).json(await withPlan(customer, plan, response))
  } catch (err) {
    if (!sendAiError(err, res)) throw err
  }
})

/**
 * The rounds and the second way did not unblock the work: it goes to the responsible coach (Yarin, 15 Dec) with a
 * package (the latest answers, the fix history, why the customer is stuck, a recommended solution). The customer is
 * not kept waiting: in a task that is not "must pass" they go on to the next task, and in a "must pass" task the next
 * chapter opens, so nothing that does not depend on this work waits for the coach. No message to the customer.
 */
gameRouter.post('/tasks/:taskId/review/escalate', async (req, res) => {
  const body = parseBody(z.object({ message: z.string().trim().max(600, 'ההודעה ארוכה מדי').default('') }), req, res)
  if (!body) return
  const customer = customerOf(res)
  const found = await openTask(customer, req.params.taskId, res)
  if (!found) return
  const { task, plan } = found
  const response = await findResponse(customer, task.id)
  const pass = passScoreOf(task)
  const rounds = response ? failedRounds(response.rounds ?? [], response.attempts, pass) : 0
  if (!response?.review || reviewPassed(response.review, pass) || rounds < ROUNDS_BEFORE_HELP) {
    res.status(409).json({ error: 'אפשר להעביר לבדיקה אישית אחרי שני סבבי תיקון שלא עברו.' })
    return
  }
  if (!canHandOver(response.review, rounds, pass)) {
    res.status(409).json({ error: 'יש בפידבק דרך להתקדם בלי לחכות: תשובה מוכנה או שאלה אחת. נסו אותה קודם.' })
    return
  }
  const worksheet = (task.worksheet ?? null) as Worksheet | null
  const answers = (response.answers ?? {}) as WorksheetAnswers
  const open = ((response.review.points ?? []) as unknown as StoredPoint[]).filter((p) => p.level === 'must' && p.status !== 'accepted' && p.status !== 'fixed')
  const left = (open.length ? open.map((p) => `${p.label ? `${p.label}: ` : ''}${p.missing || p.now}`) : (response.review.improvements ?? [])).map((x) => x.replace(/\s+/g, ' ').slice(0, 220))
  const second = response.review.second
  const why = second?.why || response.review.block?.what || ''
  const recommend = second?.recommend || response.review.block?.help || ''
  const coach = await coachOf(customer)
  const reason = [
    coach ? `למלווה האחראי/ת: ${coach.name}` : '',
    `${rounds} בדיקות ברצף לא עברו את הבוחן.`,
    left.length ? `מה נשאר פתוח: ${left.join(' | ')}` : '',
    why ? `למה הלקוח תקוע: ${why}` : '',
    recommend ? `הפתרון המומלץ: ${recommend}` : '',
    body.message ? `מהלקוח: ${body.message}` : '',
  ]
    .filter(Boolean)
    .join('\n')
  const fields = new Map(fieldsOf(worksheet).map((f) => [f.id, f]))
  const pack = {
    answers: open.slice(0, 6).map((p) => {
      const field = fields.get(p.fieldId)
      return { fieldId: p.fieldId, label: p.label.slice(0, 300), answer: field ? fieldAnswerText(field, answers[p.fieldId]).slice(0, 4000) : '', point: (p.now || p.missing).slice(0, 1200) }
    }),
    history: historyOf(response.rounds ?? []),
    why: why.slice(0, 1200),
    recommend: recommend.slice(0, 2000),
    message: body.message.slice(0, 1500),
  }
  response.set('stuck', { at: new Date(), rounds, reason: reason.slice(0, 2000), coachId: coach?._id ?? null, package: pack })
  response.human = { status: 'requested', request: reason.slice(0, 1000), note: response.human?.note ?? '', comments: response.human?.comments ?? [], by: '', at: null }
  response.seenAt = null
  if (!task.mustPass) response.acceptedAt = new Date()
  await response.save()
  if (task.mustPass) await openNextChapter(customer, plan, task.id)
  // The existing alert path of the team (the admin phones of the WhatsApp settings). Nothing goes to the customer.
  tellAdminsRequest(customer.name, response.id as string, task.title, reason.slice(0, 600))
  const completed = await syncTask(customer, plan, task)
  res.json(await withPlan(customer, plan, response, completed))
})

/**
 * A "must pass" work waits for the coach: the chapter after it opens, so the customer keeps working on the next
 * lessons meanwhile (Yarin, 15 Dec). The opening is marked, so the team sees why the chapter is open.
 */
async function openNextChapter(customer: CustomerDoc, plan: PlanDoc, taskId: string): Promise<void> {
  const at = plan.chapters.findIndex((c) => c.tasks.some((t) => String(t._id) === taskId))
  const next = at >= 0 ? plan.chapters[at + 1] : undefined
  if (!next || customer.openedChapters.some((o) => o.chapterId.toString() === next._id.toString())) return
  customer.openedChapters.push({ chapterId: next._id, by: WAITING_ON_TEAM_BY, at: new Date() })
  await customer.save()
}

/** The mark on a chapter that opened because a work waits for the coach. */
const WAITING_ON_TEAM_BY = 'waiting-on-team'

// ---------- Quiz ----------

gameRouter.post('/tasks/:taskId/quiz', async (req, res) => {
  const body = parseBody(z.object({ answers: z.array(z.number().int().min(-1).max(10)).max(20) }), req, res)
  if (!body) return
  const customer = customerOf(res)
  const found = await openTask(customer, req.params.taskId, res)
  if (!found) return
  const { task, plan } = found
  const quiz = task.quiz as Quiz | null
  if (!quiz) {
    res.status(404).json({ error: 'אין חידון למשימה הזו' })
    return
  }
  const results = quiz.questions.map((q, i) => ({ correct: body.answers[i] === q.answer, answer: q.answer, explanation: q.explanation }))
  const correct = results.filter((r) => r.correct).length
  await QuizAttempt.create({ customerId: customer._id, taskId: task.id, answers: body.answers, correct, total: quiz.questions.length })
  const gained = await award(customer._id, {
    skill: skillOf(task),
    points: correct * XP.quizPerCorrect,
    refKey: `quiz:${task.id}`,
    label: `חידון: ${task.title}`,
    mode: 'best',
  })
  const completed = await syncTask(customer, plan, task)
  res.json({ correct, total: quiz.questions.length, results, gained, plan: await planView(customer, plan), completed })
})

// ---------- Bring a friend ----------

gameRouter.get('/referrals', async (_req, res) => {
  const customer = customerOf(res)
  const code = await ensureReferralCode(customer)
  const leads = await Lead.find({ referrerId: customer._id }).sort({ createdAt: -1 }).limit(100)
  res.json({
    code,
    leads: leads.map((l) => ({ id: l.id as string, name: l.name, status: l.status, createdAt: l.createdAt })),
  })
})

/** The customer opened the prizes page: the team's new decisions are no longer news. */
gameRouter.post('/rewards/seen', async (_req, res) => {
  const customer = customerOf(res)
  if (!isViewOnly() && !teamEditor()) await RewardDelivery.updateMany({ customerId: customer._id, customerSeenAt: null }, { $set: { customerSeenAt: new Date() } })
  res.json({ ok: true })
})
