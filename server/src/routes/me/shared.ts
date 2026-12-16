import type { NextFunction, Request, Response } from 'express'
import type { Types } from 'mongoose'
import { botReleased } from '../../ai/release.ts'
import { adminOfSession } from '../../auth/admin.ts'
import { endSession, endViewSession, readSession, readViewSession, type ViewSession } from '../../auth/session.ts'
import { runTeamEdit } from '../../auth/teamEdit.ts'
import { runViewOnly, VIEW_ONLY_MESSAGE } from '../../auth/viewOnly.ts'
import type { Quiz } from '../../game/content.ts'
import { finalScoreOf, focusFor, handInOf, passScoreOf, taskFlow, versionOf, type Focus, type TaskFacts } from '../../game/flow.ts'
import { resultOf } from '../../game/verdict.ts'
import { isSkill, XP, type SkillKey } from '../../game/rules.ts'
import { isMediaFile } from '../../game/work.ts'
import { googleDocId } from '../../gdocs.ts'
import { bottleneckLabel, stageLabel, TRACKS } from '../../game/tracks.ts'
import { award, revoke } from '../../game/xp.ts'
import { Asset, toAssetView, type AssetView } from '../../models/Asset.ts'
import { assignedPlans, Customer, setTaskStatus, type CustomerDoc } from '../../models/Customer.ts'
import { Diagnosis, getSetting, LessonNote, QuizAttempt, WatchProgress, WorksheetResponse, type WorkWay } from '../../models/Game.ts'
import { Plan, toPlanProgressView, type PlanDoc, type TaskView } from '../../models/Plan.ts'
import { Submission, toSubmissionView, type SubmissionView } from '../../models/Submission.ts'

// Helpers shared by the customer routes ("/api/me/...").

/**
 * An admin's "view as the customer" session (PDF task 31), checked again on every request: the admin's own
 * session must still hold. Returns the customer, or null (and ends the view) when it does not.
 */
export async function viewOf(req: Request, res: Response): Promise<{ view: ViewSession; customer: CustomerDoc } | null> {
  const view = await readViewSession(req)
  if (!view) return null
  const [admin, customer] = await Promise.all([adminOfSession(view.adminId, view.adminFingerprint), Customer.findById(view.customerId)])
  if (!admin || !customer) {
    endViewSession(res)
    return null
  }
  return { view, customer }
}

const READS = new Set(['GET', 'HEAD', 'OPTIONS'])

export async function requireCustomer(req: Request, res: Response, next: NextFunction): Promise<void> {
  // An admin looks at the portal as this customer: reads only, and no write can happen while the request runs.
  const viewing = req.cookies?.yp_view ? await viewOf(req, res) : null
  // "Edit as the customer" (Yarin, 16 Dec): the admin may change everything; the routes mark each changed field.
  if (viewing?.view.edit) {
    res.locals.customer = viewing.customer
    res.locals.view = viewing.view
    runTeamEdit({ adminId: viewing.view.adminId, adminName: viewing.view.adminName, customerId: viewing.customer.id as string }, next)
    return
  }
  if (viewing) {
    if (!READS.has(req.method)) {
      res.status(403).json({ error: VIEW_ONLY_MESSAGE, code: 'viewOnly' })
      return
    }
    res.locals.customer = viewing.customer
    res.locals.view = viewing.view
    runViewOnly(next)
    return
  }

  const id = await readSession(req, 'customer')
  const customer = id ? await Customer.findById(id) : null
  if (!customer || !customer.active) {
    endSession(res, 'customer')
    res.status(401).json({ error: 'לא מחוברים' })
    return
  }
  // A temporary password: nothing else until the customer chooses their own.
  if (customer.mustChangePassword) {
    res.status(403).json({ error: 'קודם בוחרים סיסמה חדשה', code: 'password' })
    return
  }
  res.locals.customer = customer
  next()
}

export const customerOf = (res: Response) => res.locals.customer as CustomerDoc

export async function planOf(customer: CustomerDoc): Promise<PlanDoc | null> {
  return customer.planId ? Plan.findById(customer.planId) : null
}

function groupBy<T>(items: T[], keyOf: (item: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>()
  for (const item of items) groups.set(keyOf(item), [...(groups.get(keyOf(item)) ?? []), item])
  return groups
}

/** The quiz without the answers (the server grades it). */
function publicQuiz(quiz: Quiz | null) {
  return quiz ? { questions: quiz.questions.map((q) => ({ question: q.question, options: q.options })) } : null
}

export const isWordFile = (name: string) => /\.docx?$/i.test(name)

/** The task has its own Word file, or Yarin's Google Docs document (the customer works in a personal copy). */
export async function hasOwnSheet(task: { id: string; docUrl?: string | null }): Promise<boolean> {
  if (googleDocId(task.docUrl ?? '')) return true
  const files = await Asset.find({ taskId: task.id, kind: 'file', status: 'ready' }).select('fileName')
  return files.some((f) => isWordFile(f.fileName))
}

/**
 * How a task with its own Word file is done when the customer did not choose (PDF tasks 29 and 37): Yarin's plan
 * asks for the document right in the portal; the admin can set it back to the Word file.
 */
export const defaultWorkWay = async (): Promise<WorkWay> => ((await getSetting<string>('work-way', 'portal')) === 'file' ? 'file' : 'portal')

export const wayOf = (response: { way?: string | null } | null | undefined, fallback: WorkWay): WorkWay =>
  response?.way === 'file' || response?.way === 'portal' ? response.way : fallback

/**
 * Whether the customer does this task in its Word file and not on the in-portal document. Since 2026-12-15 nobody
 * does: all work is done inside the portal (Yarin). A file handed in before stays as reference material.
 */
export async function worksInFile(_customerId: Types.ObjectId, _task: { id: string; docUrl?: string | null }): Promise<boolean> {
  return false
}

/** The files handed in for one task: how many, how many are videos, and when the newest came. */
function uploadsOf(files: { fileName: string; contentType: string; createdAt: Date }[]) {
  return {
    files: files.length,
    videoFiles: files.filter(isMediaFile).length,
    newestFileAt: files.reduce<Date | null>((newest, f) => (!newest || f.createdAt > newest ? f.createdAt : newest), null),
  }
}

/** What is known about the customer's work on every task (the input of the task flow). */
export async function loadFacts(customer: CustomerDoc, plan: PlanDoc, only?: string) {
  const taskFilter = only ? { taskId: only } : {}
  const [assets, submissions, responses, quizBest, watches, diagnosisDone, examinerOn] = await Promise.all([
    Asset.find({ planId: plan._id, status: 'ready', ...taskFilter }).sort({ order: 1, createdAt: 1 }),
    Submission.find({ customerId: customer._id, planId: plan._id, status: 'ready', ...taskFilter }).sort({ createdAt: 1 }),
    WorksheetResponse.find({ customerId: customer._id, planId: plan._id, ...taskFilter }),
    QuizAttempt.aggregate<{ _id: Types.ObjectId; best: number; total: number; tries: number }>([
      { $match: { customerId: customer._id } },
      { $group: { _id: '$taskId', best: { $max: '$correct' }, total: { $max: '$total' }, tries: { $sum: 1 } } },
    ]),
    WatchProgress.find({ customerId: customer._id }),
    Diagnosis.exists({ customerId: customer._id, submittedAt: { $ne: null } }),
    botReleased('reviewer'),
  ])
  const responseByTask = new Map(responses.map((r) => [r.taskId.toString(), r]))
  const quizByTask = new Map(quizBest.map((q) => [q._id.toString(), q]))
  const watchByAsset = new Map(watches.map((w) => [w.assetId.toString(), w]))
  const watched = new Set(watches.filter((w) => w.doneAt).map((w) => w.assetId.toString()))
  const wordTasks = new Set(assets.filter((a) => a.kind === 'file' && a.taskId && isWordFile(a.fileName)).map((a) => a.taskId!.toString()))
  // A task with Yarin's Google Docs document can also be done outside the portal: in a personal copy of it.
  for (const chapter of plan.chapters) for (const task of chapter.tasks) if (googleDocId(task.docUrl ?? '')) wordTasks.add(String(task._id))
  /** Every task with a worksheet is done in the portal; null = the task has no Word file or Google Doc of its own. */
  const wayFor = (taskId: string): WorkWay | null => (wordTasks.has(taskId) ? 'portal' : null)
  /** The customer did this task in a file before all work moved into the portal: the document is there, and the in-portal answers are not (or the file was their choice). */
  const fromFile = (taskId: string): boolean => {
    if (!submissions.some((s) => s.taskId.toString() === taskId && !isMediaFile(s))) return false
    const response = responseByTask.get(taskId)
    if (response?.way === 'file') return true
    const answers = response?.answers as Record<string, unknown> | undefined
    return wordTasks.has(taskId) && (!answers || Object.keys(answers).length === 0)
  }
  const factsOf = (taskId: string): TaskFacts => ({
    videos: assets.filter((a) => a.kind === 'video' && a.taskId?.toString() === taskId).map((a) => ({ id: a.id as string, seconds: a.durationSeconds ?? 0 })),
    watched,
    quizBest: quizByTask.get(taskId) ?? null,
    response: responseByTask.get(taskId) ?? null,
    ...uploadsOf(submissions.filter((s) => s.taskId.toString() === taskId)),
    diagnosisDone: Boolean(diagnosisDone),
    // Nobody hands in the filled Word file as the work any more: the worksheet is answered in the portal.
    sheet: false,
    examinerOn,
  })
  return { assets, submissions, responseByTask, quizByTask, watchByAsset, examinerOn, diagnosisDone: Boolean(diagnosisDone), factsOf, wayFor, fromFile }
}

/** The customer's plan: progress, media, homework and game state for every task, and the one thing to do now. */
export async function planView(customer: CustomerDoc, plan: PlanDoc) {
  const others = assignedPlans(customer).map((p) => p.planId)
  const [facts, notes, titles] = await Promise.all([
    loadFacts(customer, plan),
    LessonNote.find({ planId: plan._id }, { transcript: { $slice: 1 }, method: 0 }),
    others.length > 1 ? Plan.find({ _id: { $in: others } }, { title: 1 }) : Promise.resolve([plan]),
  ])
  // Every plan the customer has (the active one first): with more than one, the customer switches between them.
  const plans = others.flatMap((id) => {
    const p = titles.find((t) => t.id === id)
    return p ? [{ id, title: p.title, active: id === plan.id }] : []
  })
  const [assetViews, submissionViews] = await Promise.all([
    Promise.all(facts.assets.map(toAssetView)),
    Promise.all(facts.submissions.map(toSubmissionView)),
  ])
  const withWatch = (asset: AssetView) => {
    const watch = facts.watchByAsset.get(asset.id)
    return { ...asset, position: watch?.position ?? 0, watched: Boolean(watch?.doneAt) }
  }

  const mediaByTask = groupBy(
    assetViews.filter((a) => a.taskId),
    (a) => a.taskId!,
  )
  const submissionsByTask = groupBy<SubmissionView>(submissionViews, (s) => s.taskId)
  const noteByTask = new Map(notes.map((n) => [n.taskId.toString(), n]))
  // Several lessons can share one of Yarin's Google Docs (07–15, 16–18 …). The customer keeps one personal copy of
  // it: the newest copy handed in on any of those lessons is offered again on the next ones.
  const sourceOf = new Map<string, string>()
  for (const c of plan.chapters) for (const t of c.tasks) {
    const id = googleDocId(t.docUrl ?? '')
    if (id) sourceOf.set(String(t._id), id)
  }
  const copyBySource = new Map<string, string>()
  for (const s of facts.submissions) {
    const source = sourceOf.get(s.taskId.toString())
    const own = googleDocId(/הוגש מ-Google Docs: (\S+)/.exec(s.note ?? '')?.[1] ?? '')
    if (source && own) copyBySource.set(source, `https://docs.google.com/document/d/${own}/edit`)
  }

  const progress = toPlanProgressView(plan, customer.planAssignedAt, customer)
  const chapters = progress.chapters.map((chapter) => ({
    ...chapter,
    tasks: chapter.tasks.map((task) => {
      const media = mediaByTask.get(task.id) ?? []
      const videos = media.filter((a) => a.kind === 'video')
      const files = media.filter((a) => a.kind === 'file')
      // Locked levels show their tasks, but not their content yet.
      const locked = chapter.state === 'locked'
      const taskFacts = facts.factsOf(task.id)
      const flow = taskFlow(task, taskFacts)
      const response = taskFacts.response
      const review = response?.review
      const quiz = facts.quizByTask.get(task.id)
      const note = noteByTask.get(task.id)
      return {
        ...task,
        videoCount: videos.length,
        fileCount: files.length,
        videos: locked ? [] : videos.map(withWatch),
        files: locked ? [] : files,
        submissions: submissionsByTask.get(task.id) ?? [],
        hasWorksheet: Boolean(task.worksheet),
        hasQuiz: Boolean(task.quiz),
        worksheet: locked ? null : task.worksheet,
        /** A task with its own Word file and a worksheet: done in the portal or in the file. null = no choice. */
        workWay: task.worksheet && handInOf(task) !== 'video' ? facts.wayFor(task.id) : null,
        /** The customer has a document handed in as a file from before all work moved into the portal: it shows as reference. */
        fromFile: Boolean(task.worksheet) && handInOf(task) !== 'video' && facts.fromFile(task.id),
        /** Yarin's source document stays with the team. Working in a personal Google Docs copy ended on 2026-12-15. */
        docUrl: '',
        docCopyUrl: null as string | null,
        /** The customer's own copy of this lesson's document, from an earlier hand-in; null = none yet. */
        myDocUrl: !locked && sourceOf.has(task.id) ? (copyBySource.get(sourceOf.get(task.id)!) ?? null) : null,
        quiz: locked ? null : publicQuiz(task.quiz),
        rubric: locked ? [] : task.rubric,
        lesson: !locked && note ? { summary: note.summary, keyPoints: note.keyPoints, moments: note.moments.map((m) => ({ at: m.at ?? 0, title: m.title ?? '' })), captions: note.transcript.length > 0 } : null,
        flow,
        worksheetState: response
          ? {
              submitted: Boolean(response.submittedAt),
              versions: versionOf(response),
              reviewed: Boolean(review),
              finished: Boolean(review?.finishedAt),
              score: finalScoreOf(response),
              /** Practical work has no number for the customer: approved / recommend / fix. */
              // One source, the flow: an approval of Yarin or Oran wins over the examiner, and a review of an older
              // version (or of work the customer moved on from) is not the state of the work.
              result: flow.check === 'approved' ? ('approved' as const) : flow.check === 'passed' || flow.check === 'fix' ? resultOf(review, passScoreOf(task)) : null,
            }
          : null,
        quizBest: quiz ? { correct: quiz.best, total: quiz.total, tries: quiz.tries } : null,
      }
    }),
  }))

  // The one thing to do now: work that Yarin or Oren sent back (also of a closed task), and then the first
  // open task of the current level.
  const returned = chapters.find((c) => c.state !== 'locked' && c.tasks.some((t) => t.flow.check === 'returned'))
  const current = returned ?? chapters[progress.level.index]
  const open = returned ? returned.tasks.find((t) => t.flow.check === 'returned') : current?.tasks.find((t) => !t.completed)
  // The route opens with the diagnosis. Usually it is the practice of a task; without such a task it stands alone.
  const diagnosisTask = chapters.some((c) => c.state !== 'locked' && c.tasks.some((t) => t.practice === 'diagnosis' && !t.completed))
  const focus: Focus = !returned && !facts.diagnosisDone && !diagnosisTask && open
    ? { kind: 'diagnosis', chapterId: null, taskId: null, step: null, title: 'אבחון העסק', cta: 'מתחילים באבחון', why: 'התשובות שלכם קובעות את המסלול האישי ואת נקודת ההתחלה של העסק.', minutes: 8, done: 0, total: 1 }
    : open
    ? focusFor(open, current!.id)
    : { kind: 'finished', chapterId: null, taskId: null, step: null, title: 'סיימתם את כל המסלול', cta: 'לתוצאות העסק', why: 'עכשיו ממשיכים להגדיל את העסק.', minutes: 0, done: 0, total: 0 }

  // Every recorded lesson of the program, in order. Lessons of locked levels open with the plan's setting.
  const stateById = new Map(chapters.map((c) => [c.id, c.state]))
  const library = plan.chapters.map((chapter) => {
    const id = chapter._id.toString()
    const isOpen = plan.libraryOpen || stateById.get(id) !== 'locked'
    return {
      id,
      title: chapter.title,
      open: isOpen,
      lessons: chapter.tasks.flatMap((task) => {
        const videos = (mediaByTask.get(task._id.toString()) ?? []).filter((a) => a.kind === 'video')
        if (videos.length === 0) return []
        return [
          {
            taskId: task._id.toString(),
            title: task.title,
            seconds: videos.reduce((sum, v) => sum + (v.durationSeconds ?? 0), 0),
            watched: videos.every((v) => facts.watchByAsset.get(v.id)?.doneAt),
            posterUrl: videos[0]!.posterUrl,
            summary: noteByTask.get(task._id.toString())?.summary ?? '',
            captions: (noteByTask.get(task._id.toString())?.transcript.length ?? 0) > 0,
            videos: isOpen ? videos.map(withWatch) : [],
          },
        ]
      }),
    }
  })

  const track = TRACKS.find((t) => t.key === customer.track) ?? null
  return {
    ...progress,
    videos: assetViews.filter((a) => !a.taskId && a.kind === 'video').map(withWatch),
    files: assetViews.filter((a) => !a.taskId && a.kind === 'file'),
    chapters,
    library,
    focus,
    examinerOn: facts.examinerOn,
    plans,
    route: {
      diagnosed: facts.diagnosisDone,
      track: track ? { key: track.key, label: track.label, focus: track.focus } : null,
      stage: stageLabel(customer.stage),
      bottleneck: bottleneckLabel(customer.bottleneck),
    },
  }
}

/** The task and its level in the customer's own plan (also when the level is still locked). */
export async function findTask(customer: CustomerDoc, taskId: string) {
  const plan = await planOf(customer)
  const view = plan ? toPlanProgressView(plan, customer.planAssignedAt, customer) : null
  const chapter = view?.chapters.find((c) => c.tasks.some((t) => t.id === taskId))
  const task = chapter?.tasks.find((t) => t.id === taskId)
  return plan && chapter && task ? { plan, chapter, task, locked: chapter.state === 'locked' } : null
}

/** An open task; sends 404/403 and returns null when it cannot be used. */
export async function openTask(customer: CustomerDoc, taskId: string, res: Response) {
  const found = await findTask(customer, taskId)
  if (!found) {
    res.status(404).json({ error: 'המשימה לא נמצאה' })
    return null
  }
  if (found.locked) {
    res.status(403).json({ error: 'סיימו קודם את השלבים הקודמים' })
    return null
  }
  return found
}

/** Where the customer stands on one task. */
export async function flowOf(customer: CustomerDoc, plan: PlanDoc, task: TaskView) {
  const facts = await loadFacts(customer, plan, task.id)
  return taskFlow(task, facts.factsOf(task.id))
}

export const skillOf = (task: { skill?: unknown }): SkillKey => (isSkill(task.skill) ? task.skill : 'business')

/** Points for starting and finishing a task; finishing is taken back when the task is reopened. */
export async function syncTaskXp(
  customerId: Types.ObjectId,
  task: { id: string; title: string; skill?: unknown },
  status: 'not_started' | 'started' | 'completed',
): Promise<void> {
  const skill = skillOf(task)
  if (status !== 'not_started') {
    await award(customerId, { skill, points: XP.taskStarted, refKey: `task-start:${task.id}`, label: `התחלתם משימה: ${task.title}` })
  }
  if (status === 'completed') {
    await award(customerId, { skill, points: XP.taskCompleted, refKey: `task-complete:${task.id}`, label: `משימה הושלמה: ${task.title}` })
  } else {
    await revoke(customerId, `task-complete:${task.id}`)
  }
}

/**
 * Call after the customer did something on a task: marks it as started, and as completed when every step is done.
 * A completed task stays completed, so going back to improve old work never closes a level again.
 * Returns true when the task was completed just now.
 */
export async function syncTask(customer: CustomerDoc, plan: PlanDoc, task: TaskView): Promise<boolean> {
  const entry = customer.taskProgress.find((p) => p.taskId.toString() === task.id)
  if (entry?.completedAt) return false
  const flow = await flowOf(customer, plan, task)
  const status = flow.complete ? 'completed' : 'started'
  if (status === 'started' && entry?.startedAt) return false
  setTaskStatus(customer, task.id, status)
  await customer.save()
  await syncTaskXp(customer._id, task, status)
  return status === 'completed'
}
