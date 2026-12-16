import { randomUUID } from 'node:crypto'
import { israelAt } from '../adi/engine.ts'
import { businessFile } from '../ai/businessFile.ts'
import { methodOfTask, standardOfTask } from '../ai/knowledge.ts'
import { checkAsText, draftReview } from '../ai/reviewDraft.ts'
import { env } from '../env.ts'
import { changesAsText, checkBefore, checkHistory, compareAnswers, MAX_CHECKS, type FieldChange } from '../game/compare.ts'
import { answersAsText, fieldAnswerText, type Worksheet, type WorksheetAnswers } from '../game/content.ts'
import { approvedNow, approveFields, CLOSED, RESULT_LABEL, type ApprovedField, type PointStatus, type Result } from '../game/verdict.ts'
import type { CustomerDoc } from '../models/Customer.ts'
import { FollowTask, MAX_FOLLOW_TASKS } from '../models/FollowTask.ts'
import type { WorksheetResponseDoc } from '../models/Game.ts'
import type { PlanDoc, TaskDoc } from '../models/Plan.ts'
import { ReviewExample, trimExamples } from '../models/ReviewStyle.ts'
import { Submission } from '../models/Submission.ts'
import { afterApproval, draftWorkText, fieldsOf as worksheetFields, hasAnswers, workVersion } from '../routes/admin/works.ts'
import { CoachReview, logEvent, MAX_REVIEW_TASKS, SOURCE_KEYS, type CoachReviewDoc, type SourceKey } from './models.ts'
import { instructionOf, toInstructionView } from './rules.ts'

// The coach review centre (Yarin, 15 Dec; the flow is Dor's document of the same day). One review = one version of
// one work. The coach sees what changed first, decides on each finding of the examiner, gives one instruction, and
// publishes once: the same decision reaches the task page, the review page, the business documents and the notebook
// (they read `human` and the examiner's open points through game/verdict.ts, openAdvice: an approval wins everywhere).
// WhatsApp is a draft only. Nothing here sends a message.

export type Work = { response: WorksheetResponseDoc; customer: CustomerDoc; plan: PlanDoc; task: TaskDoc }

export const SOURCE_LABEL: Record<SourceKey, string> = {
  answers: 'התשובות של הגרסה הזו',
  previous: 'הגרסה הקודמת ומה השתנה',
  examiner: 'הבדיקה של הבוחן',
  checks: 'הבדיקה הקודמת של המלווה',
  instructions: 'הוראות הבדיקה של השיעור',
  business: 'תיק העסק של הלקוח',
  files: 'הקבצים שהלקוח העלה',
}

const clip = (s: string | null | undefined, n: number) => (s ?? '').replace(/[ \t]{2,}/g, ' ').trim().slice(0, n)
const site = () => env.APP_URL?.replace(/\/+$/, '') ?? ''

/** The examiner's check of this version ('null' = none, or it is about an older version). */
function reviewOf(response: WorksheetResponseDoc) {
  const version = workVersion(response)
  return response.review && (response.review.attempt ?? 1) >= version ? response.review : null
}

/** The findings that a new review starts from: the examiner's points, or the criteria it did not find met (an old check). */
function seedFindings(response: WorksheetResponseDoc) {
  const review = reviewOf(response)
  if (!review) return []
  if (review.result) {
    return (review.points ?? []).map((p) => ({
      pointId: p.id,
      level: p.level === 'must' ? 'must' : 'nice',
      fieldId: p.fieldId ?? '',
      label: p.label ?? '',
      text: clip([p.missing, p.now, p.how].filter(Boolean).join('\n'), 2400),
      action: null,
      edited: '',
      example: false,
    }))
  }
  return (review.criteria ?? [])
    .filter((c) => c.status && c.status !== 'met')
    .slice(0, 8)
    .map((c, i) => ({ pointId: `c${i}`, level: 'must', fieldId: '', label: '', text: clip(`${c.criterion ?? ''}${c.fix ? `\n${c.fix}` : ''}`, 2400), action: null, edited: '', example: false }))
}

/** The review of the newest version: made the first time somebody opens it. */
export async function openReview(work: Work, by: string, byId: string): Promise<CoachReviewDoc> {
  const { response, customer, plan, task } = work
  const version = workVersion(response)
  const existing = await CoachReview.findOne({ workId: response._id, version })
  if (existing) return existing
  const instruction = await instructionOf(task._id.toString(), task.title)
  const created = await CoachReview.findOneAndUpdate(
    { workId: response._id, version },
    {
      $setOnInsert: {
        customerId: customer._id,
        planId: plan._id,
        taskId: task._id,
        coach: by,
        coachId: byId,
        findings: seedFindings(response),
        instructionVersion: instruction?.approved?.version ?? null,
        events: [{ at: new Date(), by, action: 'opened', detail: `גרסה ${version}` }],
      },
    },
    { upsert: true, new: true },
  )
  return created!
}

// ---------- What the customer gets ----------

type Feedback = { fieldId: string; label: string; section: string; text: string; level: 'must' | 'nice'; from: 'coach' | 'examiner' | 'answer' }

function sectionOfField(ws: Worksheet | null) {
  const map = new Map<string, { label: string; section: string }>()
  for (const s of ws?.sections ?? []) for (const f of s.fields) map.set(f.id, { label: f.label, section: s.title })
  return map
}

/**
 * The feedback that goes to the customer, from the coach's choices: approved findings (in the examiner's words),
 * edited findings (in the coach's words), the coach's draft findings, and the coach's versions of answers. Internal
 * notes, skipped findings and findings that became tasks are not in it.
 */
export function feedbackOf(review: CoachReviewDoc, ws: Worksheet | null): Feedback[] {
  const fields = sectionOfField(ws)
  const out: Feedback[] = []
  for (const f of review.findings) {
    const level = f.level === 'must' ? 'must' : 'nice'
    const field = f.fieldId ? fields.get(f.fieldId) : undefined
    const base = { fieldId: field ? f.fieldId : '', label: field?.label ?? f.label ?? '', section: field?.section ?? '' }
    if (f.action === 'approve' && f.text.trim()) out.push({ ...base, text: f.text, level, from: f.pointId && !f.pointId.startsWith('c') ? 'examiner' : 'coach' })
    if (f.action === 'edit' && (f.edited || f.text).trim()) out.push({ ...base, text: (f.edited || f.text).trim(), level, from: 'coach' })
  }
  for (const e of review.answerEdits) {
    const field = fields.get(e.fieldId)
    out.push({ fieldId: e.fieldId, label: field?.label ?? e.label, section: field?.section ?? '', text: e.text, level: 'nice', from: 'answer' })
  }
  // "שיפור עבודה באמצעות AI": the approved changes say what changed in their answer; the approved questions ask.
  for (const i of review.improve?.fields ?? []) {
    if (i.state !== 'applied') continue
    const field = fields.get(i.fieldId)
    const base = { fieldId: field ? i.fieldId : '', label: field?.label ?? i.label ?? '', section: field?.section ?? '' }
    if (i.action === 'ask' && i.question.trim()) out.push({ ...base, text: [i.question.trim(), i.note.trim()].filter(Boolean).join('\n'), level: 'must', from: 'coach' })
    else if ((i.action === 'add' || i.action === 'replace') && i.note.trim()) out.push({ ...base, text: i.note.trim(), level: 'nice', from: 'answer' })
  }
  // What blocks approval first.
  return out.sort((a, b) => Number(b.level === 'must') - Number(a.level === 'must'))
}

/** The tasks of the review: the coach's own, and the findings that the coach made into tasks. */
function tasksOf(review: CoachReviewDoc) {
  const own = review.tasks.map((t) => ({ key: t.key, title: t.title, description: t.description ?? '', fieldId: t.fieldId ?? '', dueAt: t.dueAt ?? null, followTaskId: t.followTaskId ?? null }))
  const fromFindings = review.findings.flatMap((f, i) =>
    f.action === 'task' && !own.some((t) => t.key === `finding-${i}`)
      ? [{ key: `finding-${i}`, title: clip(f.edited || f.label || f.text, 300) || 'משימה מהבדיקה', description: f.edited && f.text ? clip(f.text, 8000) : '', fieldId: f.fieldId ?? '', dueAt: null, followTaskId: null }]
      : [],
  )
  return [...own, ...fromFindings]
}

const DECISION_LINE = { approve: 'העבודה אושרה', return: 'העבודה חזרה לתיקון', section: 'חלק אחד חזר לתיקון' } as const

/** The page that the customer sees, the same for the coach's preview and for the published review. */
export function customerView(review: CoachReviewDoc, work: { title: string; chapterId: string; taskId: string }, ws: Worksheet | null) {
  const published = review.status === 'published'
  const feedback = published ? review.feedback.map((f) => ({ fieldId: f.fieldId ?? '', label: f.label ?? '', section: f.section ?? '', text: f.text ?? '', level: f.level === 'must' ? 'must' : 'nice', from: f.from ?? 'coach' })) : feedbackOf(review, ws)
  const decision = (published ? review.published?.decision : review.decision) as keyof typeof DECISION_LINE | null
  return {
    id: review.id as string,
    title: work.title,
    taskLink: `/level/${work.chapterId}/task/${work.taskId}`,
    version: review.version,
    by: published ? (review.published?.by ?? review.coach) : review.coach,
    at: published ? (review.published?.at ?? null) : null,
    decision: decision ?? null,
    decisionLine: decision ? DECISION_LINE[decision] : '',
    section: (published ? review.published?.section : review.section) ?? '',
    worked: review.worked,
    decided: review.decided,
    goal: review.goal,
    feedback,
    tasks: tasksOf(review).map((t) => ({ title: t.title, description: t.description, dueAt: t.dueAt })),
  }
}

// ---------- The review screen ----------

/** Everything the coach sees on one review, in the order of the screen. */
export async function reviewView(work: Work, review: CoachReviewDoc) {
  const { response, customer, plan, task } = work
  const ws = (task.worksheet as Worksheet | null | undefined) ?? null
  const chapter = plan.chapters.find((c) => c.tasks.some((t) => t._id.equals(task._id)))
  const version = workVersion(response)
  const examiner = reviewOf(response)
  const [prev, last] = response.attempts.slice(-2)
  const changes: FieldChange[] | null = ws && prev && last ? compareAnswers(ws, (prev.answers ?? {}) as WorksheetAnswers, (last.answers ?? {}) as WorksheetAnswers) : null
  const previousCheck = checkBefore(response, last?.submittedAt ?? response.submittedAt)
  const answers = (response.answers ?? {}) as WorksheetAnswers
  const approved = approvedNow(ws, answers, (response.approvedFields ?? []) as unknown as ApprovedField[])
  const edits = new Map(review.answerEdits.map((e) => [e.fieldId, e]))
  const fieldTypes = new Map((ws?.sections ?? []).flatMap((s) => s.fields.map((f) => [f.id, f.type] as const)))
  const [instruction, files, others] = await Promise.all([
    instructionOf(task._id.toString(), task.title),
    Submission.find({ customerId: customer._id, taskId: task._id, status: 'ready' }).select('fileName').limit(20),
    CoachReview.find({ workId: response._id, _id: { $ne: review._id } })
      .select('version status coach published')
      .sort({ version: -1 })
      .limit(10),
  ])
  const instructionView = toInstructionView(instruction)
  const points = new Map((examiner?.points ?? []).map((p) => [p.id, p]))
  const available: Record<SourceKey, boolean> = {
    answers: hasAnswers(response.answers) || Boolean(response.fileText),
    previous: response.attempts.length > 1,
    examiner: Boolean(examiner),
    checks: checkHistory(response).length > 0,
    instructions: Boolean(instructionView.approved),
    business: true,
    files: files.length > 0 || Boolean(response.fileText),
  }
  return {
    id: review.id as string,
    status: review.status,
    version: review.version,
    newest: version,
    /** The customer handed in a newer version after this review started. */
    outdated: review.version !== version,
    work: {
      id: response.id as string,
      customer: { id: customer.id as string, name: customer.name },
      title: task.title,
      chapterTitle: chapter?.title ?? '',
      chapterId: chapter?._id.toString() ?? '',
      taskId: task._id.toString(),
      planId: plan._id.toString(),
      submittedAt: last?.submittedAt ?? response.submittedAt,
      stuck: Boolean(response.stuck?.at && response.human?.status === 'requested'),
      request: response.human?.status === 'requested' ? (response.human.request ?? '') : '',
      human: response.human?.status ?? 'none',
    },
    changes: changes ? { from: prev?.number ?? 1, to: last?.number ?? 2, fields: changes, filesBefore: prev?.files ?? [], filesAfter: last?.files ?? [], check: previousCheck } : null,
    previousCheck,
    sections: (ws?.sections ?? []).map((s) => ({
      title: s.title,
      fields: s.fields.map((f) => {
        const edit = edits.get(f.id)
        return { id: f.id, label: f.label, answer: fieldAnswerText(f, answers[f.id]), approved: approved.has(f.id), coachEdit: edit ? { text: edit.text, by: edit.by, at: edit.at } : null }
      }),
    })),
    fileText: response.fileText ? clip(response.fileText, 20000) : '',
    files: files.map((f) => f.fileName),
    examiner: examiner
      ? { result: (examiner.result ?? null) as Result | null, resultLabel: examiner.result ? RESULT_LABEL[examiner.result as Result] : '', headline: examiner.headline || examiner.summary || '', next: examiner.next ?? '' }
      : null,
    findings: review.findings.map((f, index) => ({
      index,
      pointId: f.pointId,
      from: !f.pointId ? 'draft' : 'examiner',
      level: f.level,
      fieldId: f.fieldId,
      label: f.label,
      text: f.text,
      action: f.action ?? null,
      edited: f.edited,
      example: f.example,
      /** What the customer already did with the examiner's point. */
      customerStatus: (points.get(f.pointId)?.status ?? null) as PointStatus | null,
    })),
    sources: SOURCE_KEYS.map((key) => ({ key, label: SOURCE_LABEL[key], available: available[key], on: available[key] && !review.sourcesOff.includes(key), required: key === 'answers' })),
    instruction: { status: instructionView.status, version: instructionView.approved?.version ?? null, link: `/admin/lessons/${plan._id.toString()}/${task._id.toString()}?tab=review` },
    session: {
      instruction: review.instruction,
      worked: review.worked,
      decided: review.decided,
      internal: review.internal,
      goal: review.goal,
      decision: review.decision ?? null,
      section: review.section,
      tasks: review.tasks.map((t) => ({ key: t.key, title: t.title, description: t.description, fieldId: t.fieldId, dueAt: t.dueAt, created: Boolean(t.followTaskId) })),
      draftedAt: review.draftedAt,
    },
    preview: customerView(review, { title: task.title, chapterId: chapter?._id.toString() ?? '', taskId: task._id.toString() }, ws),
    whatsapp: review.whatsapp ? { text: review.whatsapp.text, status: review.whatsapp.status, at: review.whatsapp.at ?? null } : null,
    published: review.published ? { at: review.published.at, by: review.published.by, decision: review.published.decision, section: review.published.section, comments: review.published.comments, tasks: review.published.tasks } : null,
    improve: review.improve
      ? {
          at: review.improve.at ?? null,
          by: review.improve.by,
          stage: review.improve.stage,
          summary: review.improve.summary,
          fields: review.improve.fields.map((f) => ({ fieldId: f.fieldId, label: f.label, action: f.action, before: f.before, text: f.text, note: f.note, question: f.question, sources: f.sources, state: f.state, by: f.by, at: f.at ?? null, editable: ['short', 'long'].includes(fieldTypes.get(f.fieldId) ?? '') })),
        }
      : null,
    customerLink: `/reviews/${review.id as string}`,
    history: {
      reviews: others.map((r) => ({ id: r.id as string, version: r.version, status: r.status, coach: r.coach, publishedAt: r.published?.at ?? null, decision: r.published?.decision ?? null })),
      events: review.events.map((e) => ({ at: e.at, by: e.by, action: e.action, detail: e.detail })).reverse(),
    },
  }
}

// ---------- The AI draft ----------

/** The coach's choices as the "points" of the draft: they lead it, in the coach's direction. */
function pointsOf(review: CoachReviewDoc): string {
  const lines: string[] = []
  if (review.instruction.trim()) lines.push(`The coach's instruction for this check: ${review.instruction.trim()}`)
  for (const f of review.findings) {
    const about = f.label ? ` (${f.label})` : ''
    if (f.action === 'approve') lines.push(`- Keep${about}: ${f.text}`)
    else if (f.action === 'edit') lines.push(`- Keep, in the coach's words${about}: ${f.edited || f.text}`)
    else if (f.action === 'skip' || f.action === 'internal') lines.push(`- Do not raise${about}: ${f.text}`)
    else if (f.action === 'task') lines.push(`- This becomes a separate task, do not repeat it as a comment${about}: ${f.text}`)
  }
  return lines.join('\n').slice(0, 6000)
}

/**
 * The AI writes the areas of the review from the coach's instruction and choices. It fills only what is empty and
 * adds its findings as new ones (the coach decides on them like on the examiner's). The coach's text stays.
 */
export async function draftOfReview(work: Work, review: CoachReviewDoc): Promise<void> {
  const { response, customer, plan, task } = work
  const off = new Set(review.sourcesOff)
  const examiner = reviewOf(response)
  const ws = (task.worksheet as Worksheet | null | undefined) ?? null
  const [before, latest] = response.attempts.length > 1 ? response.attempts.slice(-2) : [null, null]
  const newest = latest?.submittedAt ?? response.submittedAt
  const last = off.has('checks') ? null : checkBefore(response, null)
  const [method, standard, business] = await Promise.all([
    methodOfTask(task._id.toString()),
    off.has('instructions') ? Promise.resolve('') : standardOfTask(task._id.toString()),
    off.has('business') ? Promise.resolve('') : businessFile(customer, { plan, skipTaskId: task._id.toString() }),
  ])
  const draft = await draftReview({
    task: { title: task.title, description: task.description, rubric: task.rubric },
    method,
    standard,
    business,
    examiner:
      examiner && !off.has('examiner')
        ? [examiner.headline || examiner.summary || '', ...(examiner.points ?? []).map((p) => `- [${p.level}] ${p.label || 'the work'}: ${p.missing || p.now}`), ...(examiner.criteria ?? []).map((c) => `- ${c.criterion}: ${c.status}`)].filter(Boolean).join('\n')
        : '',
    previousCheck: last
      ? {
          about: newest && last.at.getTime() >= newest.getTime() ? 'this' : 'earlier',
          verdict: last.status === 'approved' ? 'approved' : last.status === 'returned' ? 'returned for a fix' : 'note only',
          note: last.note,
          comments: last.comments.map((c) => ({ label: c.label, problem: c.problem, fix: c.fix, level: c.level })),
        }
      : null,
    changes: ws && before && latest && !off.has('previous') ? changesAsText(compareAnswers(ws, (before.answers ?? {}) as WorksheetAnswers, (latest.answers ?? {}) as WorksheetAnswers)) : '',
    openTasks: (await FollowTask.find({ customerId: customer._id, status: { $ne: 'done' } }).select('title').limit(30)).map((t) => t.title),
    points: pointsOf(review),
    work: draftWorkText(task, response.answers),
    fileText: off.has('files') ? '' : (response.fileText ?? ''),
    fields: worksheetFields(task),
  })
  if (!review.worked.trim()) review.worked = clip(draft.note, 4000)
  if (!review.decided.trim()) {
    const must = draft.comments.filter((c) => c.level === 'must')
    review.decided = clip(must.length ? must.map((c) => `${c.label ? `${c.label}: ` : ''}${c.output || c.fix}`).join('\n') : 'העבודה עומדת ברף של השיעור.', 4000)
  }
  if (!review.decision) review.decision = draft.verdict === 'approve' ? 'approve' : 'return'
  // A new draft replaces the findings of the previous draft that the coach did not touch.
  review.findings = review.findings.filter((f) => f.pointId || f.action || f.edited) as typeof review.findings
  for (const c of draft.comments) {
    review.findings.push({
      pointId: '',
      level: c.level,
      fieldId: c.fieldId,
      label: c.label,
      text: clip([c.problem, c.fix && `איך לתקן: ${c.fix}`, c.output && `כדי שיאושר: ${c.output}`].filter(Boolean).join('\n'), 2400),
      action: null,
      edited: '',
      example: false,
    })
  }
  if (!review.tasks.length) {
    for (const t of draft.tasks.slice(0, 3)) review.tasks.push({ key: randomUUID().slice(0, 8), title: clip(t.title, 300), description: clip(t.description, 8000), fieldId: '', dueAt: null, followTaskId: null })
  }
  review.draftedAt = new Date()
}

// ---------- The WhatsApp draft ----------

export function whatsappDraft(review: CoachReviewDoc, customer: CustomerDoc, title: string): string {
  const first = (customer.name ?? '').trim().split(/\s+/)[0] ?? ''
  const decision = review.published?.decision ?? review.decision
  const line = decision === 'approve' ? `העבודה על "${title}" אושרה.` : decision === 'section' ? `עברנו על "${title}". חלק אחד חוזר לתיקון${review.section ? `: ${review.section}` : ''}.` : `עברנו על "${title}". יש כמה דברים לתקן לפני האישור.`
  const firstAction = tasksOf(review)[0]?.title || review.decided.split('\n').find((l) => l.trim()) || ''
  const link = `${site()}/reviews/${review.id as string}`
  return clip([`היי${first ? ` ${first}` : ''},`, line, firstAction ? `הצעד הבא: ${firstAction}` : '', `כל הפרטים כאן: ${link}`].filter(Boolean).join('\n'), 2000)
}

// ---------- Publish ----------

export class PublishError extends Error {
  status: number
  code: string
  constructor(message: string, status: number, code = '') {
    super(message)
    this.status = status
    this.code = code
  }
}

/** Throws a PublishError when the review cannot go out as it is. */
export function checkPublish(work: Work, review: CoachReviewDoc): void {
  if (review.version !== workVersion(work.response)) throw new PublishError('הלקוח הגיש גרסה חדשה אחרי שהבדיקה התחילה. פתחו את הבדיקה מחדש כדי לראות מה השתנה.', 409, 'newer')
  if (!review.decision) throw new PublishError('בחרו החלטה: לאשר, להחזיר את העבודה או להחזיר חלק אחד', 400)
  const ws = (work.task.worksheet as Worksheet | null | undefined) ?? null
  if (review.decision === 'section' && !(ws?.sections ?? []).some((s) => s.title === review.section)) throw new PublishError('בחרו את החלק שחוזר לתיקון', 400)
  if (review.decision !== 'approve' && !review.worked.trim() && !review.decided.trim() && !feedbackOf(review, ws).length) throw new PublishError('כתבו ללקוח מה לתקן לפני שמחזירים', 400)
}

/**
 * Publishes the review once. A retry (a double click, a lost answer) never publishes twice: the review moves to
 * "publishing" with its time first; the work's check with that time is written once; each task keeps the id of the
 * follow-up task it made.
 */
export async function publishReview(work: Work, reviewId: string, by: string, byId: string): Promise<CoachReviewDoc> {
  const { response, customer, plan, task } = work
  let review = await CoachReview.findById(reviewId)
  if (!review) throw new PublishError('הבדיקה לא נמצאה', 404)
  if (review.status === 'published') return review
  if (review.status === 'draft') {
    checkPublish(work, review)
    const tasks = tasksOf(review).filter((t) => !t.followTaskId)
    if (tasks.length && (await FollowTask.countDocuments({ customerId: customer._id })) + tasks.length > MAX_FOLLOW_TASKS) throw new PublishError('ללקוח יש יותר מדי משימות המשך. מחקו משימות ישנות ונסו שוב.', 409)
    const claimed = await CoachReview.findOneAndUpdate(
      { _id: review._id, status: 'draft' },
      { $set: { status: 'publishing', published: { at: new Date(), by, decision: review.decision, section: review.decision === 'section' ? review.section : '', note: '', comments: 0, tasks: 0 } } },
      { new: true },
    )
    // Somebody else started the publish in the meantime: go on with theirs.
    review = claimed ?? (await CoachReview.findById(reviewId))
    if (!review) throw new PublishError('הבדיקה לא נמצאה', 404)
    if (review.status === 'published') return review
  }
  const at = review.published!.at!
  const decision = review.published!.decision as 'approve' | 'return' | 'section'
  const ws = (task.worksheet as Worksheet | null | undefined) ?? null
  const feedback = feedbackOf(review, ws)
  const fields = sectionOfField(ws)

  // The check on the work, once.
  if (!(response.checks ?? []).some((c) => c.at && c.at.getTime() === at.getTime())) {
    const before = response.human?.status ?? 'none'
    const note = [review.worked.trim(), review.decided.trim() && `מה החלטנו:\n${review.decided.trim()}`, review.goal.trim() && `המטרה: ${review.goal.trim()}`].filter(Boolean).join('\n\n').slice(0, 4000)
    // The examiner's points: approved ones stay open (they are part of the decision); the rest are closed, so no
    // screen asks for them any more (openAdvice).
    const kept = new Set(review.findings.filter((f) => f.action === 'approve' && f.pointId).map((f) => f.pointId))
    const comments = feedback
      .filter((f) => f.from !== 'examiner')
      .slice(0, 12)
      .map((f) =>
        f.from === 'answer'
          ? { fieldId: f.fieldId, label: clip(f.label, 300), quote: '', problem: clip(`${by} ניסח/ה את התשובה כך (אפשר לאמץ, לערוך או להשאיר את שלך):\n${f.text}`, 1200), why: '', fix: '', output: '', level: 'nice' as const }
          : { fieldId: f.fieldId, label: clip(f.label, 300), quote: '', problem: clip(f.text, 1200), why: '', fix: '', output: '', level: f.level },
      )
    if (decision === 'section') {
      const inSection = new Set((ws?.sections ?? []).find((s) => s.title === review!.section)?.fields.map((f) => f.id) ?? [])
      if (!comments.some((c) => inSection.has(c.fieldId))) comments.unshift({ fieldId: '', label: '', quote: '', problem: clip(`החלק "${review.section}" חוזר לתיקון. שאר העבודה מאושרת.`, 1200), why: '', fix: '', output: '', level: 'must' })
    }
    const status = decision === 'approve' ? 'approved' : 'returned'
    response.set('human', { status, request: '', note, comments, by, at })
    const seed = response.checks?.length ? [] : checkHistory({ checks: [], human: null, attempts: response.attempts })
    response.set('checks', [...(response.checks ?? []), ...seed, { attempt: review.version, status, note, comments, by, at }].slice(-MAX_CHECKS))
    if (response.review?.points?.length) {
      for (const p of response.review.points) {
        if (!kept.has(p.id) && !CLOSED.includes((p.status ?? 'open') as PointStatus)) {
          p.status = 'dismissed'
          p.resolvedAt = at
        }
      }
    }
    // The answers that the coach approved: every filled one on approval; on "one section", all but that section.
    const answers = (response.answers ?? {}) as WorksheetAnswers
    const approvedBefore = (response.approvedFields ?? []) as unknown as ApprovedField[]
    if (decision === 'approve') response.set('approvedFields', approveFields(ws, answers, [], approvedBefore, review.version, by))
    if (decision === 'section') {
      const back = (ws?.sections ?? []).find((s) => s.title === review!.section)?.fields ?? []
      const blocked = back.map((f) => ({ fieldId: f.id, level: 'must' as const, status: 'open' as const }))
      response.set('approvedFields', approveFields(ws, answers, blocked, approvedBefore.filter((a) => !back.some((f) => f.id === a.fieldId)), review.version, by))
    }
    if (decision !== 'approve') response.acceptedAt = null
    response.seenAt = new Date()
    response.draft = null
    await response.save()
    if (decision === 'approve') await afterApproval(customer, plan, task, response, before)
    // The coach's check teaches the drafts of the next checks (the style bank).
    if (comments.length || note.length >= 120) {
      const text = ws && hasAnswers(response.answers) ? answersAsText(ws, answers) : (response.fileText ?? '')
      await ReviewExample.create({ source: 'sent', taskTitle: task.title.slice(0, 200), work: text.slice(0, 4000), draft: '', final: checkAsText({ verdict: decision === 'approve' ? 'approve' : 'return', note, comments }), edited: true, by, workId: response._id })
      await trimExamples()
    }
  }

  // The tasks: one follow-up task each, created once.
  const all = tasksOf(review).slice(0, MAX_REVIEW_TASKS)
  const chapter = plan.chapters.find((c) => c.tasks.some((t) => t._id.equals(task._id)))
  for (const t of all) {
    if (t.followTaskId) continue
    const link = `/level/${chapter?._id.toString() ?? ''}/task/${task._id.toString()}${t.fieldId && fields.has(t.fieldId) ? `#field-${t.fieldId}` : ''}`
    const created = await FollowTask.create({
      customerId: customer._id,
      title: clip(t.title, 300),
      description: clip(t.description, 60000),
      priority: 'normal',
      dueAt: t.dueAt,
      link,
      source: 'review',
      workId: response._id,
      planTaskId: task._id,
      sourceTitle: task.title,
      by,
      byId,
    })
    const own = review.tasks.find((x) => x.key === t.key)
    if (own) own.followTaskId = created._id
    else review.tasks.push({ key: t.key, title: clip(t.title, 300), description: clip(t.description, 8000), fieldId: t.fieldId, dueAt: t.dueAt, followTaskId: created._id })
    await review.save()
  }

  review.feedback = feedback as typeof review.feedback
  review.status = 'published'
  review.published!.note = clip([review.worked, review.decided, review.goal].filter((s) => s.trim()).join('\n\n'), 8000)
  review.published!.comments = feedback.length
  review.published!.tasks = all.length
  if (!review.whatsapp || review.whatsapp.status === 'draft') review.whatsapp = { text: whatsappDraft(review, customer, task.title), status: 'draft', at: null } as typeof review.whatsapp
  logEvent(review, by, 'published', `${DECISION_LINE[decision]}${decision === 'section' ? `: ${review.section}` : ''} · ${feedback.length} הערות · ${all.length} משימות`)
  await review.save()
  return review
}

/** A due date from the screen (a local day) as the time in Israel. */
export const dueOf = (day: string | null) => (day ? israelAt(day, 20 * 60) : null)
