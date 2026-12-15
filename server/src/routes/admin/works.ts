import { Router } from 'express'
import { isValidObjectId } from 'mongoose'
import { z } from 'zod'
import { adiTalksTo, israelAt } from '../../adi/engine.ts'
import { businessFile } from '../../ai/businessFile.ts'
import { sendAiError } from '../../ai/claude.ts'
import { methodOfTask, standardOfTask } from '../../ai/knowledge.ts'
import { checkAsText, draftReview } from '../../ai/reviewDraft.ts'
import { avatarApproved } from '../../content/avatarEvents.ts'
import { changesAsText, checkBefore, checkHistory, compareAnswers, MAX_CHECKS, type CheckEntry, type FieldChange } from '../../game/compare.ts'
import { answersAsText, fieldAnswerText, worksheetGuide, type Worksheet, type WorksheetAnswers } from '../../game/content.ts'
import { checkStateOf, finalScoreOf, passScoreOf, versionOf } from '../../game/flow.ts'
import { adminOf } from '../../auth/admin.ts'
import { parseBody } from '../../http.ts'
import { AdiThread } from '../../models/Adi.ts'
import { Admin } from '../../models/Admin.ts'
import { Customer, toCustomerView, type CustomerDoc } from '../../models/Customer.ts'
import { FollowTask, MAX_FOLLOW_TASKS } from '../../models/FollowTask.ts'
import { COMMENT_LEVELS, WorksheetResponse, type WorksheetResponseDoc } from '../../models/Game.ts'
import { docSlotOf, Plan, toPlanProgressView, toTaskView, type PlanDoc, type TaskDoc } from '../../models/Plan.ts'
import { ReviewExample, trimExamples } from '../../models/ReviewStyle.ts'
import { Submission, toSubmissionView } from '../../models/Submission.ts'
import { TeamTask } from '../../models/TeamTask.ts'
import { WhatsAppMessage } from '../../models/WhatsApp.ts'
import { tellDecision } from '../../whatsapp/notify.ts'
import { syncTask } from '../me/shared.ts'
import { starterOnApproval } from '../../content/starter.ts'

// The review queue: work that customers handed in, with the AI's check, for Yarin and Oren's own decision.
// A human decision always wins over the AI.
export const worksRouter = Router()

/** Waiting for a person: asked for, or handed in and not opened yet. */
export const OPEN_WORKS: Record<string, object> = { submittedAt: { $ne: null }, $or: [{ 'human.status': 'requested' }, { seenAt: null, 'human.status': { $in: ['none', null] } }] }

worksRouter.get('/works/summary', async (_req, res) => {
  const [open, requested, follow] = await Promise.all([
    WorksheetResponse.countDocuments(OPEN_WORKS),
    WorksheetResponse.countDocuments({ 'human.status': 'requested' }),
    // Follow-up tasks that a customer handed in and nobody answered yet.
    FollowTask.countDocuments({ status: 'submitted' }),
  ])
  res.json({ open, requested, follow })
})

async function worksOf(responses: WorksheetResponseDoc[]) {
  const [customers, plans] = await Promise.all([
    Customer.find({ _id: { $in: responses.map((r) => r.customerId) } }),
    Plan.find({ _id: { $in: responses.map((r) => r.planId) } }),
  ])
  const views = new Map(await Promise.all(customers.map(async (c) => [c.id as string, await toCustomerView(c)] as const)))
  const tasks = new Map(plans.flatMap((p) => p.chapters.flatMap((c) => c.tasks.map((t) => [t._id.toString(), { task: t, chapter: c.title }] as const))))
  return responses.flatMap((r) => {
    const customer = views.get(r.customerId.toString())
    const found = tasks.get(r.taskId.toString())
    if (!customer || !found) return []
    return [
      {
        id: r.id as string,
        customer: { id: customer.id, name: customer.name, company: customer.company, avatarUrl: customer.avatarUrl },
        taskId: r.taskId.toString(),
        taskTitle: found.task.title,
        chapterTitle: found.chapter,
        submittedAt: r.submittedAt,
        version: versionOf(r),
        score: finalScoreOf(r),
        check: checkStateOf(toTaskView(found.task), { response: r, files: 1, examinerOn: true }),
        human: r.human ?? null,
        /** The customer passed the work to a personal check after two rounds that the examiner did not pass. */
        stuck: Boolean(r.stuck?.at && r.human?.status === 'requested'),
        seen: Boolean(r.seenAt),
      },
    ]
  })
}

worksRouter.get('/works', async (req, res) => {
  const filter: Record<string, object> = req.query.filter === 'all' ? { submittedAt: { $ne: null } } : OPEN_WORKS
  const responses: WorksheetResponseDoc[] = await WorksheetResponse.find(filter).sort({ submittedAt: -1 }).limit(200)
  const works = await worksOf(responses)
  // Requests of customers come first.
  works.sort((a, b) => Number(b.human?.status === 'requested') - Number(a.human?.status === 'requested'))
  res.json({ works })
})

/**
 * The package of a work that went to the responsible coach after the rounds and the second way (Yarin, 15 Dec):
 * the latest answers of the open points, the fix history, why the customer is stuck and a recommended solution.
 */
async function handOverOf(response: WorksheetResponseDoc) {
  const stuck = response.stuck
  if (!stuck?.at || response.human?.status !== 'requested') return null
  const coach = stuck.coachId ? await Admin.findById(stuck.coachId).select('name') : null
  const pack = stuck.package
  return {
    at: stuck.at,
    rounds: stuck.rounds ?? 0,
    coach: coach?.name ?? null,
    answers: (pack?.answers ?? []).map((a) => ({ fieldId: a.fieldId ?? '', label: a.label ?? '', answer: a.answer ?? '', point: a.point ?? '' })),
    history: (pack?.history ?? []).map((h) => ({ attempt: h.attempt ?? 0, result: h.result ?? '', points: h.points ?? [], at: h.at ?? null })),
    why: pack?.why ?? '',
    recommend: pack?.recommend ?? '',
    message: pack?.message ?? '',
  }
}

worksRouter.get('/works/:id', async (req, res) => {
  const response = isValidObjectId(req.params.id) ? await WorksheetResponse.findById(req.params.id) : null
  const [item] = response ? await worksOf([response]) : []
  if (!response || !item) {
    res.status(404).json({ error: 'העבודה לא נמצאה' })
    return
  }
  const [plan, customer] = await Promise.all([Plan.findById(response.planId), Customer.findById(response.customerId)])
  const chapter = plan?.chapters.find((c) => c.tasks.some((t) => t._id.equals(response.taskId)))
  const task = chapter?.tasks.find((t) => t._id.equals(response.taskId))
  const files = await Submission.find({ customerId: response.customerId, taskId: response.taskId, status: 'ready' }).sort({ createdAt: 1 })
  response.seenAt = new Date()
  await response.save()
  const draft = response.draft && response.draft.attempt === workVersion(response) ? response.draft : null
  const text = (answers: unknown) => (task?.worksheet ? answersAsText(task.worksheet as Worksheet, (answers ?? {}) as WorksheetAnswers) : '')
  // The newest version against the one before it, answer by answer, with the check the customer had when they made it.
  const [prev, last] = response.attempts.slice(-2)
  const compare =
    prev && last
      ? {
          from: prev.number ?? 1,
          to: last.number ?? 2,
          fields: task?.worksheet ? compareAnswers(task.worksheet as Worksheet, (prev.answers ?? {}) as WorksheetAnswers, (last.answers ?? {}) as WorksheetAnswers) : [],
          filesBefore: prev.files,
          filesAfter: last.files,
          check: checkBefore(response, last.submittedAt),
        }
      : null
  res.json({
    work: {
      ...item,
      description: task?.description ?? '',
      rubric: task?.rubric ?? [],
      // Each answer of the newest version: Yarin marks a sentence in one and comments on it (his chat, 7 Dec).
      fields: task ? answerFields(task, response.answers) : [],
      chapterId: chapter?._id.toString() ?? null,
      // A draft belongs to one version: a newer version needs a new draft.
      draft,
      text: text(response.answers),
      review: response.review ?? null,
      chat: response.chat.map((t) => ({ role: t.role, text: t.text, at: t.at })),
      attempts: response.attempts.map((a) => ({ number: a.number ?? 1, files: a.files, submittedAt: a.submittedAt, score: a.score ?? null, summary: a.summary, text: text(a.answers) })),
      files: await Promise.all(files.map(toSubmissionView)),
      compare,
      // Newest first.
      checks: checkHistory(response).reverse(),
      summary: customer && task ? await workSummary(response, task, customer, draft, compare?.fields ?? null) : null,
      handOver: await handOverOf(response),
    },
  })
})

// ---------- The summary at the top of a work (Yarin, 7 Dec) ----------
// In 10 seconds: where the work stands, what the customer already fixed, what still blocks approval, which feedback
// went out and on which channel, whether the customer opened it, whether Adi follows the fixes, and what to do now.

type SummaryItem = { text: string; note: string }
type Recommend = 'approve' | 'return' | 'note' | 'meeting'
type Draft = NonNullable<WorksheetResponseDoc['draft']>

const ADI_FOLLOWS_DAYS = 14
const DAY_MS = 86_400_000
const short = (s: string | null | undefined, max = 300) => {
  const t = (s ?? '').replace(/\s+/g, ' ').trim()
  return t.length > max ? `${t.slice(0, max - 1)}…` : t
}
const commentItem = (c: { label?: string | null; problem?: string | null; fix?: string | null }): SummaryItem => ({
  text: short(c.label ? `${c.label}: ${c.problem ?? ''}` : c.problem),
  note: short(c.fix),
})

async function workSummary(response: WorksheetResponseDoc, task: TaskDoc, customer: CustomerDoc, draft: Draft | null, changes: FieldChange[] | null) {
  const version = workVersion(response)
  const checks = checkHistory(response)
  const last: CheckEntry | null = checks.at(-1) ?? null
  // The examiner's check of this version (an older check is about an older version).
  const review = response.review && (response.review.attempt ?? 1) >= version ? response.review : null
  const score = finalScoreOf(response) ?? review?.score ?? null
  const pass = passScoreOf(task)
  const decided = Boolean(last && last.attempt >= version && last.status !== 'note')

  // What the customer fixed, and what still blocks approval: from the draft when there is one, else from the check
  // that was sent on this version, else from the examiner.
  let fixed: SummaryItem[] = []
  let open: SummaryItem[] = []
  let source: 'draft' | 'check' | 'examiner' | 'none' = 'none'
  if (draft) {
    source = 'draft'
    fixed = draft.fixes.filter((f) => f.status === 'fixed').map((f) => ({ text: short(f.item), note: short(f.note) }))
    const must = draft.comments.filter((c) => c.level === 'must').map(commentItem)
    open = must.length ? must : draft.fixes.filter((f) => f.status !== 'fixed').map((f) => ({ text: short(f.item), note: short(f.note) }))
  } else if (last && last.attempt >= version && last.status !== 'approved') {
    source = 'check'
    open = last.comments.filter((c) => c.level === 'must').map(commentItem)
  } else if (review && !(last && last.attempt >= version && last.status === 'approved')) {
    source = 'examiner'
    open = (review.criteria ?? []).filter((c) => c.status && c.status !== 'met').map((c) => ({ text: short(c.criterion), note: short(c.fix) }))
  }

  // The feedback that went out: the portal always, WhatsApp when the message was queued.
  const [messages, thread, follow, talks] = await Promise.all([
    WhatsAppMessage.find({ key: { $regex: `^decision:${response.id as string}:` } })
      .select('key status sentAt createdAt')
      .sort({ createdAt: 1 })
      .limit(40),
    AdiThread.findOne({ customerId: customer._id }).select('paused nextMeetingAt'),
    FollowTask.find({ workId: response._id }).select('title status createdAt doneAt').sort({ createdAt: 1 }).limit(20),
    adiTalksTo(customer).catch(() => false),
  ])
  const messageOf = (at: Date) => messages.find((m) => m.key === `decision:${response.id as string}:${at.getTime()}`) ?? null
  const lastMessage = last ? messageOf(last.at) : null
  const seenAt = last && response.customerSeenAt && response.customerSeenAt.getTime() >= last.at.getTime() ? response.customerSeenAt : null
  const adiOn = talks && !thread?.paused
  const adi: 'following' | 'on' | 'paused' | 'off' = !talks ? 'off' : thread?.paused ? 'paused' : last?.status === 'returned' && Date.now() - last.at.getTime() < ADI_FOLLOWS_DAYS * DAY_MS ? 'following' : 'on'

  // What the system recommends.
  const returnedTimes = checks.filter((c) => c.status === 'returned').length
  const mustOpen = open.length
  let recommend: Recommend
  let why: string
  if (draft?.verdict === 'approve' || (!draft && score !== null && score >= pass && mustOpen === 0)) {
    recommend = 'approve'
    why = score !== null ? `הציון ${score} עובר את רף המעבר (${pass}) ואין תיקוני חובה פתוחים.` : 'אין תיקוני חובה פתוחים.'
  } else if (returnedTimes >= 2 && mustOpen > 0) {
    recommend = 'meeting'
    why = `העבודה כבר חזרה לתיקון ${returnedTimes} פעמים ועדיין יש ${mustOpen} תיקוני חובה. שיחה קצרה תקדם יותר מעוד סבב הערות.`
  } else if (mustOpen > 0 || draft?.verdict === 'return') {
    recommend = 'return'
    why = mustOpen === 1 ? 'תיקון חובה אחד עדיין פתוח.' : `${mustOpen} תיקוני חובה עדיין פתוחים.`
  } else {
    recommend = 'note'
    why = score !== null && score < pass ? `הציון ${score} מתחת לרף (${pass}), אבל אין תיקון חובה ברור. כדאי להוסיף הערה אישית.` : 'אין תיקוני חובה. אפשר לאשר או להוסיף הערה אישית.'
  }

  // The way of the work, from the first version to the final approval.
  type Event = { at: Date; kind: string; text: string; by: string; tone: 'info' | 'success' | 'warn' | 'danger' | 'neutral' }
  const events: Event[] = []
  for (const a of response.attempts) {
    if (!a.submittedAt) continue
    events.push({ at: a.submittedAt, kind: 'submitted', text: `גרסה ${a.number ?? 1} הוגשה${typeof a.score === 'number' ? ` · ציון הבוחן ${a.score}` : ''}`, by: '', tone: 'info' })
  }
  if (!response.attempts.length && response.submittedAt) events.push({ at: response.submittedAt, kind: 'submitted', text: 'העבודה הוגשה', by: '', tone: 'info' })
  const CHECK_TEXT = { approved: 'העבודה אושרה', returned: 'הוחזרה לתיקון', note: 'נשלחה הערה' } as const
  const CHECK_TONE = { approved: 'success', returned: 'warn', note: 'neutral' } as const
  for (const c of checks) {
    const must = c.comments.filter((x) => x.level === 'must').length
    events.push({ at: c.at, kind: 'check', text: `${CHECK_TEXT[c.status]} (גרסה ${c.attempt})${must ? ` · ${must} תיקוני חובה` : ''}`, by: c.by, tone: CHECK_TONE[c.status] })
  }
  for (const m of messages) {
    events.push({ at: m.sentAt ?? m.createdAt, kind: 'whatsapp', text: m.status === 'sent' ? 'הפידבק נשלח בוואטסאפ' : m.status === 'failed' ? 'שליחת הוואטסאפ נכשלה' : 'הפידבק ממתין לשליחה בוואטסאפ', by: '', tone: m.status === 'failed' ? 'danger' : 'neutral' })
  }
  if (response.customerSeenAt) events.push({ at: response.customerSeenAt, kind: 'seen', text: 'הלקוח פתח את הפידבק בפורטל', by: '', tone: 'neutral' })
  for (const t of follow) {
    events.push({ at: t.createdAt, kind: 'task', text: `משימת המשך נפתחה: ${short(t.title, 120)}`, by: '', tone: 'neutral' })
    if (t.doneAt) events.push({ at: t.doneAt, kind: 'task', text: `משימת המשך הושלמה: ${short(t.title, 120)}`, by: '', tone: 'success' })
  }
  if (response.acceptedAt) events.push({ at: response.acceptedAt, kind: 'accepted', text: 'הלקוח המשיך הלאה עם הגרסה הזו', by: '', tone: 'warn' })
  if (response.human?.status === 'requested') events.push({ at: response.submittedAt ?? new Date(), kind: 'request', text: 'הלקוח ביקש בדיקה אישית', by: '', tone: 'danger' })
  events.sort((a, b) => a.at.getTime() - b.at.getTime())

  return {
    version,
    score,
    pass,
    changed: changes ? changes.filter((c) => c.status !== 'same').length : null,
    mustFix: mustOpen,
    snapshot: short(draft?.snapshot || review?.summary || '', 600),
    snapshotFrom: draft?.snapshot ? 'draft' : review?.summary ? 'examiner' : 'none',
    source,
    fixed: fixed.slice(0, 10),
    open: open.slice(0, 10),
    feedback: last
      ? {
          status: last.status,
          at: last.at,
          by: last.by,
          attempt: last.attempt,
          whatsapp: lastMessage ? lastMessage.status : 'none',
          whatsappAt: lastMessage?.sentAt ?? null,
        }
      : null,
    seenAt,
    adi,
    adiOn,
    nextMeetingAt: thread?.nextMeetingAt ?? null,
    decided,
    recommend,
    why,
    timeline: events.slice(-40),
  }
}

/** The worksheet's answers by id → label (a comment points at one of them). */
export function fieldsOf(task: TaskDoc): Map<string, string> {
  const ws = task.worksheet as Worksheet | null | undefined
  return new Map((ws?.sections ?? []).flatMap((s) => s.fields.map((f) => [f.id, f.label] as const)))
}

/** The worksheet's questions with the customer's answers, in the order of the worksheet. */
export function answerFields(task: TaskDoc, answers: unknown): { id: string; label: string; section: string; answer: string }[] {
  const ws = task.worksheet as Worksheet | null | undefined
  const values = (answers ?? {}) as WorksheetAnswers
  return (ws?.sections ?? []).flatMap((s) => s.fields.map((f) => ({ id: f.id, label: f.label, section: s.title, answer: fieldAnswerText(f, values[f.id]) })))
}

export const hasAnswers = (answers: unknown) => Boolean(answers && typeof answers === 'object' && Object.keys(answers).length > 0)

/** The work as the draft reads it: the answers with their ids, or (for work done in a file) what the file asks. */
export function draftWorkText(task: TaskDoc, answers: unknown): string {
  const ws = task.worksheet as Worksheet | null | undefined
  if (!ws) return '(this task has no worksheet; the work is in the files)'
  if (hasAnswers(answers)) return answersAsText(ws, answers as WorksheetAnswers, { ids: true })
  return `(The participant did the work in the task's file; its text is in the files part. The file asks:)\n${worksheetGuide(ws, { ids: true })}`
}

export async function findWork(id: string) {
  const response = isValidObjectId(id) ? await WorksheetResponse.findById(id) : null
  const [customer, plan] = response ? await Promise.all([Customer.findById(response.customerId), Plan.findById(response.planId)]) : [null, null]
  const task = plan?.chapters.flatMap((c) => c.tasks).find((t) => t._id.equals(response!.taskId))
  return response && customer && plan && task ? { response, customer, plan, task } : null
}

const draftBody = z.object({ points: z.string().trim().max(6000, 'הנקודות ארוכות מדי').default('') })

/** The version a draft belongs to. A work handed in before versions were kept counts as version 1. */
export const workVersion = (response: WorksheetResponseDoc) => Math.max(versionOf(response), response.submittedAt ? 1 : 0)

/** The AI writes a draft of the check in Yarin's style; Yarin edits it and sends it himself. */
worksRouter.post('/works/:id/draft', async (req, res) => {
  const body = parseBody(draftBody, req, res)
  if (!body) return
  const found = await findWork(req.params.id)
  if (!found) {
    res.status(404).json({ error: 'העבודה לא נמצאה' })
    return
  }
  const { response, customer, plan, task } = found
  const version = workVersion(response)
  if (version === 0) {
    res.status(409).json({ error: 'הלקוח עוד לא הגיש את העבודה' })
    return
  }
  const review = response.review && (response.review.attempt ?? 1) >= version ? response.review : null
  const examiner = review
    ? [
        `Score ${finalScoreOf(response) ?? review.score}/100. ${review.summary}`,
        ...review.criteria.map((c) => `- ${c.criterion}: ${c.status}${c.fix ? ` (fix: ${c.fix})` : ''}`),
        review.improvements.length ? `It asked: ${review.improvements.join(' | ')}` : '',
      ]
        .filter(Boolean)
        .join('\n')
    : ''
  const last = checkBefore(response, null)
  const newest = response.attempts[response.attempts.length - 1]?.submittedAt ?? response.submittedAt
  const [before, latest] = response.attempts.length > 1 ? response.attempts.slice(-2) : [null, null]
  const ws = task.worksheet as Worksheet | null | undefined
  const changes = ws && before && latest && (hasAnswers(before.answers) || hasAnswers(latest.answers)) ? changesAsText(compareAnswers(ws, (before.answers ?? {}) as WorksheetAnswers, (latest.answers ?? {}) as WorksheetAnswers)) : ''
  try {
    const [method, standard, business, open] = await Promise.all([
      methodOfTask(task._id.toString()),
      standardOfTask(task._id.toString()),
      businessFile(customer, { plan, skipTaskId: task._id.toString() }),
      FollowTask.find({ customerId: customer._id, status: { $ne: 'done' } }).select('title').limit(30),
    ])
    const draft = await draftReview({
      task: { title: task.title, description: task.description, rubric: task.rubric },
      method,
      standard,
      business,
      examiner,
      previousCheck: last
        ? {
            about: newest && last.at.getTime() >= newest.getTime() ? 'this' : 'earlier',
            verdict: last.status === 'approved' ? 'approved' : last.status === 'returned' ? 'returned for a fix' : 'note only',
            note: last.note,
            comments: last.comments.map((c) => ({ label: c.label, problem: c.problem, fix: c.fix, level: c.level })),
          }
        : null,
      changes,
      openTasks: open.map((t) => t.title),
      points: body.points,
      work: draftWorkText(task, response.answers),
      fileText: response.fileText ?? '',
      fields: fieldsOf(task),
    })
    response.set('draft', { attempt: version, points: body.points, createdAt: new Date(), ...draft })
    await response.save()
    res.json({ draft: response.draft })
  } catch (err) {
    if (!sendAiError(err, res)) throw err
  }
})

const localDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'תאריך')
const text = (max: number) => z.string().trim().max(max, 'הטקסט ארוך מדי').default('')
const commentBody = z.object({
  fieldId: z.string().max(80).default(''),
  label: text(300),
  quote: text(600),
  problem: text(1200),
  why: text(1200),
  fix: text(1200),
  output: text(1200),
  level: z.enum(COMMENT_LEVELS).default('must'),
})
const newTaskBody = z.object({
  title: z.string().trim().min(1, 'כתבו כותרת למשימה').max(200, 'הכותרת ארוכה מדי'),
  description: text(4000),
  priority: z.enum(['high', 'normal']).default('normal'),
  dueAt: localDay.nullable().default(null),
})

/**
 * What an approval of Yarin or Oran does besides the work itself (the decision here and the publish of the review
 * centre, review/center.ts): the first idea bank after the avatar, the avatar event, and the plan's task.
 */
export async function afterApproval(customer: CustomerDoc, plan: PlanDoc, planTask: TaskDoc, response: WorksheetResponseDoc, before: string): Promise<void> {
  // The first idea bank is built when the avatar is approved (content/starter.ts): in the background, never holds the check.
  void starterOnApproval(customer._id, response.taskId)
  if (before !== 'approved' && docSlotOf(planTask) === 'avatar') avatarApproved({ customerId: customer._id, planId: plan._id, taskId: String(planTask._id), by: 'team' })
  // An approval closes the check, and maybe the task.
  if (customer.planId?.equals(plan._id)) {
    const view = toPlanProgressView(plan, customer.planAssignedAt, customer)
    const task = view.chapters.flatMap((c) => c.tasks).find((t) => t.id === response.taskId.toString())
    if (task) await syncTask(customer, plan, task)
  }
}

const decisionBody = z
  .object({
    action: z.enum(['approve', 'return', 'note']),
    note: z.string().trim().max(4000, 'ההערה ארוכה מדי').default(''),
    /** Comments next to the answers (like comments in a shared document). */
    comments: z.array(commentBody).max(12, 'יותר מדי הערות').default([]),
    /** Personal next steps that open as follow-up tasks with the decision. */
    tasks: z.array(newTaskBody).max(5, 'יותר מדי משימות').default([]),
    /** Talk about it in the next personal meeting: a team task for Yarin and Oran (the work stays as it is). */
    meeting: z.boolean().default(false),
  })
  .refine((b) => b.action === 'approve' || b.note.length > 0, { message: 'כתבו ללקוח מה לשפר', path: ['note'] })

worksRouter.post('/works/:id/decision', async (req, res) => {
  const body = parseBody(decisionBody, req, res)
  if (!body) return
  const found = await findWork(req.params.id)
  if (!found) {
    res.status(404).json({ error: 'העבודה לא נמצאה' })
    return
  }
  const { response, customer, task: planTask } = found
  const plan: PlanDoc = found.plan
  if (body.tasks.length && (await FollowTask.countDocuments({ customerId: customer._id })) + body.tasks.length > MAX_FOLLOW_TASKS) {
    res.status(409).json({ error: 'ללקוח יש יותר מדי משימות המשך. מחקו משימות ישנות ונסו שוב.' })
    return
  }
  const admin = adminOf(res)
  const by = admin.owner ? 'ירין ואורן' : admin.name
  const fields = fieldsOf(planTask)
  // The label always comes from the worksheet; a comment on an answer that is not there is about the whole work.
  const comments = body.comments
    .filter((c) => c.problem || c.fix || c.output)
    .map((c) => {
      const fieldId = fields.has(c.fieldId) ? c.fieldId : ''
      return { ...c, fieldId, label: fieldId ? fields.get(fieldId)!.slice(0, 300) : '' }
    })
  const before = response.human?.status ?? 'none'
  const draft = response.draft && response.draft.attempt === workVersion(response) ? response.draft : null
  const at = new Date()
  // The history keeps every check. Work checked before the history was kept starts it with its last check.
  const seed = response.checks?.length ? [] : checkHistory({ checks: [], human: response.human, attempts: response.attempts })
  response.set('human', {
    // A note alone does not change a decision that was already made.
    status: body.action === 'approve' ? 'approved' : body.action === 'return' ? 'returned' : before === 'requested' ? 'none' : before,
    request: '',
    note: body.note,
    comments,
    by,
    at,
  })
  response.set('checks', [...(response.checks ?? []), ...seed, { attempt: workVersion(response), status: body.action === 'approve' ? 'approved' : body.action === 'return' ? 'returned' : 'note', note: body.note, comments, by, at }].slice(-MAX_CHECKS))
  if (body.action === 'return') response.acceptedAt = null
  response.seenAt = new Date()
  response.draft = null
  await response.save()
  if (body.action === 'approve') await afterApproval(customer, plan, planTask, response, before)

  // Personal next steps, from the same check.
  if (body.tasks.length) {
    await FollowTask.insertMany(
      body.tasks.map((t) => ({
        customerId: customer._id,
        title: t.title,
        description: t.description,
        priority: t.priority,
        dueAt: t.dueAt ? israelAt(t.dueAt, 20 * 60) : null,
        source: 'review',
        workId: response._id,
        planTaskId: response.taskId,
        sourceTitle: planTask.title,
        by,
        byId: admin.id,
      })),
    )
  }

  // "Move to a personal meeting": a team task, so it is on the list for the next meeting.
  if (body.meeting) {
    const thread = await AdiThread.findOne({ customerId: customer._id }).select('nextMeetingAt')
    const next = thread?.nextMeetingAt && thread.nextMeetingAt.getTime() > Date.now() ? thread.nextMeetingAt : null
    await TeamTask.create({
      customerId: customer._id,
      title: `לעבור בפגישה האישית על: ${planTask.title}`.slice(0, 200),
      note: body.note.slice(0, 1000),
      owner: 'both',
      dueAt: next,
      createdBy: by,
      createdById: admin.id,
    })
  }

  // Yarin's check teaches the next drafts: what he sent, and the draft he started from.
  const final = checkAsText({ verdict: body.action, note: body.note, comments })
  if (draft || body.note.length >= 120 || comments.length > 0) {
    const draftText = draft ? checkAsText({ verdict: draft.verdict, note: draft.note ?? '', comments: (draft.comments ?? []).map((c) => ({ label: c.label ?? '', quote: c.quote ?? '', problem: c.problem ?? '', why: c.why ?? '', fix: c.fix ?? '', output: c.output ?? '', level: c.level ?? 'must' })) }) : ''
    const work = planTask.worksheet && hasAnswers(response.answers) ? answersAsText(planTask.worksheet as Worksheet, response.answers as WorksheetAnswers) : response.fileText ?? ''
    await ReviewExample.create({ source: 'sent', taskTitle: planTask.title.slice(0, 200), work: work.slice(0, 4000), draft: draftText, final, edited: draftText !== final, by, workId: response._id })
    await trimExamples()
  }

  // The customer hears about it on WhatsApp (a note alone too).
  tellDecision(customer, response.id as string, response.human.at!, body.action, planTask.title || 'המשימה', body.note, by)
  const [work] = await worksOf([response])
  res.json({ work })
})
