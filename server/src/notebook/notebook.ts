import { COACHES } from '../ai/coaches.ts'
import { openAdvice } from '../game/verdict.ts'
import { meetingGiver } from '../meetingTasks.ts'
import { AdiMeeting } from '../models/Adi.ts'
import type { CustomerDoc } from '../models/Customer.ts'
import { FollowTask } from '../models/FollowTask.ts'
import { HistoryItem } from '../models/HistoryItem.ts'
import { CoachSession, WorksheetResponse, type CoachPersona } from '../models/Game.ts'
import { NotebookNote, type NotebookNoteDoc } from '../models/NotebookNote.ts'
import { learnerTasks, Plan, type PlanDoc } from '../models/Plan.ts'

// "מחברת למידה אישית" (PDF task 14): the customer's learning notebook, read by the customer and by the team.
//   mine      the insights and the lesson summaries the customer wrote (models/NotebookNote.ts)
//   feedback  what the examiner, Yarin and Oran and the coaches said about the work, with what to improve
//   meeting   the summaries of the meetings with the team (the shared ones)
//   history   what the team imported from before the portal and shared with the customer (task 70)
// and "practice": the points to keep practicing, from the newest feedback.

type Lesson = { id: string; title: string; chapterId: string; chapterTitle: string; done: boolean }
type LessonRef = Pick<Lesson, 'id' | 'title' | 'chapterId'>
type Source =
  | { kind: 'lesson'; id: string; chapterId: string; workId: string }
  | { kind: 'follow'; id: string }
  | { kind: 'coach'; id: string }

type Feedback = {
  kind: 'feedback'
  id: string
  from: 'examiner' | 'team' | 'coach'
  by: string
  /** What the feedback is about: the lesson, the follow-up task or the practice session. */
  title: string
  verdict: 'approved' | 'returned' | null
  text: string
  /** What to improve. */
  points: string[]
  /** What was good (to keep doing). */
  keep: string[]
  next: string
  score: number | null
  at: Date | null
  source: Source
}

const clean = (list: (string | null | undefined)[] | null | undefined, max: number) =>
  [...new Set((list ?? []).map((s) => (s ?? '').trim()).filter(Boolean))].slice(0, max)

const COACH_TITLE: Record<CoachPersona, string> = {
  sales: COACHES.sales.title,
  scripts: COACHES.scripts.title,
  mental: COACHES.mental.title,
}

function lessonsOf(plan: PlanDoc | null, customer: CustomerDoc): Lesson[] {
  if (!plan) return []
  const done = new Set(customer.taskProgress.filter((p) => p.completedAt).map((p) => p.taskId.toString()))
  const mine = new Set(learnerTasks(plan, customer).map((t) => t._id.toString()))
  return plan.chapters.flatMap((chapter) =>
    chapter.tasks
      .filter((task) => mine.has(task._id.toString()))
      .map((task) => ({ id: task._id.toString(), title: task.title, chapterId: chapter._id.toString(), chapterTitle: chapter.title, done: done.has(task._id.toString()) })),
  )
}

/** Every lesson of the plan (also of other tracks), for the notes and the feedback that point at one. */
export function allLessons(plan: PlanDoc | null): Map<string, LessonRef> {
  return new Map(
    (plan?.chapters ?? []).flatMap((chapter) => chapter.tasks.map((task) => [task._id.toString(), { id: task._id.toString(), title: task.title, chapterId: chapter._id.toString() }] as const)),
  )
}

export function noteView(note: NotebookNoteDoc, lessons: Map<string, LessonRef>) {
  const taskId = note.taskId?.toString() ?? null
  return {
    kind: note.kind,
    id: note.id as string,
    text: note.text,
    taskId,
    lesson: taskId ? (lessons.get(taskId) ?? null) : null,
    title: note.title ?? '',
    coachSessionId: note.coachSessionId?.toString() ?? null,
    at: note.createdAt,
    updatedAt: note.updatedAt,
  }
}

export async function notebookOf(customer: CustomerDoc) {
  const [plan, notes, responses, follows, sessions, meetings, history] = await Promise.all([
    customer.planId ? Plan.findById(customer.planId) : null,
    NotebookNote.find({ customerId: customer._id }).sort({ createdAt: -1 }),
    WorksheetResponse.find({ customerId: customer._id, $or: [{ review: { $ne: null } }, { 'human.status': { $in: ['approved', 'returned'] } }] }),
    FollowTask.find({ customerId: customer._id, 'handIns.0': { $exists: true } }),
    CoachSession.find({ customerId: customer._id, evaluation: { $ne: null } }).sort({ updatedAt: -1 }).limit(40),
    AdiMeeting.find({ customerId: customer._id, shared: { $ne: false } }).sort({ at: -1 }).limit(40),
    HistoryItem.find({ customerId: customer._id, shared: true }).sort({ at: -1, createdAt: -1 }).limit(200),
  ])
  const lessons = allLessons(plan)

  const feedback: Feedback[] = []
  for (const r of responses) {
    const lesson = lessons.get(r.taskId.toString())
    if (!lesson) continue
    const source: Source = { kind: 'lesson', id: lesson.id, chapterId: lesson.chapterId, workId: r.id as string }
    const review = r.review
    if (review && (review.summary || review.improvements?.length)) {
      feedback.push({
        kind: 'feedback',
        id: `review:${r.id as string}`,
        from: 'examiner',
        by: 'הבוחן',
        title: lesson.title,
        verdict: null,
        text: (review.finalNote || review.summary) ?? '',
        points: clean(openAdvice(r).points, 6),
        keep: clean(review.strengths, 3),
        next: '',
        // Practical work has no number for the customer (2026-12-15).
        score: null,
        at: review.finishedAt ?? review.reviewedAt ?? null,
        source,
      })
    }
    const human = r.human
    if (human && (human.status === 'approved' || human.status === 'returned')) {
      const comments = human.comments ?? []
      feedback.push({
        kind: 'feedback',
        id: `check:${r.id as string}`,
        from: 'team',
        by: human.by || 'ירין ואורן',
        title: lesson.title,
        verdict: human.status,
        text: human.note ?? '',
        // What blocks approval first, then the recommendations.
        points: clean(
          [...comments.filter((c) => c.level !== 'nice'), ...comments.filter((c) => c.level === 'nice')].map((c) => c.fix || c.problem),
          8,
        ),
        keep: [],
        next: '',
        score: null,
        at: human.at ?? null,
        source,
      })
    }
  }
  for (const t of follows) {
    const answered = t.handIns.filter((h) => h.feedback || h.verdict === 'approved' || h.verdict === 'returned').at(-1)
    if (!answered) continue
    feedback.push({
      kind: 'feedback',
      id: `follow:${t.id as string}`,
      from: 'team',
      by: answered.feedbackBy || 'ירין ואורן',
      title: t.title,
      verdict: answered.verdict === 'approved' || answered.verdict === 'returned' ? answered.verdict : null,
      text: answered.feedback ?? '',
      points: [],
      keep: [],
      next: '',
      score: null,
      at: answered.feedbackAt ?? answered.at ?? null,
      source: { kind: 'follow', id: t.id as string },
    })
  }
  for (const s of sessions) {
    const e = s.evaluation
    if (!e) continue
    feedback.push({
      kind: 'feedback',
      id: `coach:${s.id as string}`,
      from: 'coach',
      by: COACH_TITLE[s.persona as CoachPersona] ?? 'המאמן',
      title: s.title || 'תרגול',
      verdict: null,
      text: e.summary ?? '',
      points: clean(e.improvements, 3),
      keep: clean(e.strengths, 3),
      next: (e.nextStep ?? '').trim(),
      score: e.score ?? null,
      at: e.at ?? s.updatedAt,
      source: { kind: 'coach', id: s.id as string },
    })
  }

  const time = (at: Date | null | undefined) => (at ? new Date(at).getTime() : 0)
  feedback.sort((a, b) => time(b.at) - time(a.at))

  // "להמשיך לתרגל": the newest points to improve, two from each feedback at most, without repeats.
  const practice: { text: string; from: Feedback['from']; by: string; title: string; at: Date | null; source: Source }[] = []
  const seen = new Set<string>()
  for (const f of feedback) {
    for (const text of [...f.points.slice(0, 2), ...(f.next ? [f.next] : [])]) {
      if (practice.length >= 6 || seen.has(text)) continue
      seen.add(text)
      practice.push({ text, from: f.from, by: f.by, title: f.title, at: f.at, source: f.source })
    }
  }

  const meetingEntries = meetings.map((m) => ({
    kind: 'meeting' as const,
    id: m.id as string,
    title: `הפגישה עם ${meetingGiver(m)}`,
    at: m.at,
    workedOn: m.workedOn ?? '',
    decisions: m.decisions ?? '',
    goal: m.goal ?? '',
    tasks: clean(
      m.tasks.map((t) => t.text),
      12,
    ),
  }))
  const historyEntries = history.map((h) => ({
    kind: 'history' as const,
    id: h.id as string,
    type: h.kind,
    title: h.title,
    text: h.text,
    at: h.at,
  }))
  const mine = notes.map((n) => noteView(n, lessons))

  return {
    practice,
    lessons: lessonsOf(plan, customer),
    entries: [...mine, ...feedback, ...meetingEntries, ...historyEntries].sort((a, b) => time(b.at) - time(a.at)),
  }
}

export type Notebook = Awaited<ReturnType<typeof notebookOf>>
