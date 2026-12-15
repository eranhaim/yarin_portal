import { meetingGiver } from '../meetingTasks.ts'
import { AdiMeeting } from '../models/Adi.ts'
import { BusinessDoc, toBusinessDocView, type BusinessDocView, type DocSlotKey } from '../models/BusinessDoc.ts'
import type { CustomerDoc } from '../models/Customer.ts'
import { FollowTask, type FollowStatus, type FollowTaskDoc } from '../models/FollowTask.ts'
import { WorksheetResponse, type WorksheetResponseDoc } from '../models/Game.ts'
import { docSlotOf, Plan, toTaskView } from '../models/Plan.ts'
import { Submission, type SubmissionDoc } from '../models/Submission.ts'
import { botReleased } from '../ai/release.ts'
import { checkStateOf, type CheckState } from '../game/flow.ts'
import { openAdvice } from '../game/verdict.ts'
import { signedUrl } from '../storage.ts'
import type { Worksheet } from '../game/content.ts'
import { DOC_SLOTS } from './slots.ts'

// "מסמכי העסק" (PDF task 13): every slot with its documents. Three kinds come in by themselves:
//   lesson   the work of a lesson (the worksheet and its files), with every version and its check
//   follow   a follow-up task that the customer handed in, with every hand-in and Yarin's answer
//   meeting  the summary of a meeting (in "סיכומי פגישות")
// and one kind is added by hand: a file or a link from the customer or the team (models/BusinessDoc.ts).
// The customer and the team see the same page.

export type Viewer = 'customer' | 'team'

type FileRef = { name: string; url: string | null; downloadUrl: string | null; size: number | null }
type Feedback = {
  from: 'team' | 'examiner'
  by: string
  verdict: 'approved' | 'returned' | 'passed' | 'fix' | null
  text: string
  points: string[]
  score: number | null
  at: Date | null
}
type Answer = { label: string; text: string }
type Version = { number: number; at: Date | null; note: string; answers: Answer[]; files: FileRef[]; feedback: Feedback | null }

const fileRef = async (name: string, key: string | null, size: number | null): Promise<FileRef> => {
  if (!key) return { name, url: null, downloadUrl: null, size }
  const [url, downloadUrl] = await Promise.all([signedUrl(key).catch(() => null), signedUrl(key, { downloadName: name }).catch(() => null)])
  return { name, url, downloadUrl, size }
}

const clean = (list: (string | null | undefined)[] | null | undefined, max: number) =>
  (list ?? []).map((s) => (s ?? '').trim()).filter(Boolean).slice(0, max)

// ---------- Lesson work ----------

/** The filled answers of a worksheet version, as text (the empty ones are left out). */
function answersOf(ws: Worksheet | null | undefined, answers: unknown): Answer[] {
  if (!ws || !answers || typeof answers !== 'object') return []
  const values = answers as Record<string, unknown>
  return ws.sections.flatMap((section) =>
    section.fields.flatMap((field) => {
      const value = values[field.id]
      const text = Array.isArray(value)
        ? value
            .map((row) => (Array.isArray(row) ? field.columns.map((c, j) => (row[j] ? `${c}: ${row[j]}` : '')).filter(Boolean).join(' · ') : String(row ?? '').trim()))
            .filter(Boolean)
            .map((line) => `• ${line}`)
            .join('\n')
        : value === undefined || value === null
          ? ''
          : String(value).trim()
      return text ? [{ label: field.label, text }] : []
    }),
  )
}

/** The files of one version: the uploads with those names, as they were when the version was handed in. */
function filesAt(names: string[], uploads: SubmissionDoc[], at: Date | null): Promise<FileRef[]> {
  const limit = (at?.getTime() ?? Date.now()) + 60_000
  return Promise.all(
    names.map((name) => {
      const match = uploads.filter((s) => s.fileName === name && s.createdAt.getTime() <= limit).at(-1) ?? uploads.filter((s) => s.fileName === name).at(-1)
      return fileRef(name, match?.key ?? null, match?.size ?? null)
    }),
  )
}

function lessonFeedback(response: WorksheetResponseDoc, check: CheckState, latest: number): Feedback | null {
  const human = response.human
  const newest = response.submittedAt?.getTime() ?? 0
  if (human && (human.status === 'approved' || human.status === 'returned') && (human.at?.getTime() ?? 0) >= newest) {
    const comments = human.comments ?? []
    return {
      from: 'team',
      by: human.by || 'ירין ואורן',
      verdict: human.status,
      text: human.note ?? '',
      points: clean(
        comments.filter((c) => c.level !== 'nice').map((c) => c.fix || c.problem),
        8,
      ),
      score: null,
      at: human.at ?? null,
    }
  }
  const review = response.review
  if (review && (review.attempt ?? 1) >= latest) {
    return {
      from: 'examiner',
      by: 'הבוחן',
      verdict: check === 'passed' || check === 'approved' ? 'passed' : check === 'fix' || check === 'defense' ? 'fix' : null,
      text: review.summary ?? '',
      points: clean(openAdvice(response).points, 6),
      // Practical work has no number for the customer (2026-12-15).
      score: null,
      at: review.reviewedAt ?? null,
    }
  }
  return null
}

async function lessonVersions(
  ws: Worksheet | null,
  response: WorksheetResponseDoc | null,
  uploads: SubmissionDoc[],
  check: CheckState,
): Promise<{ latest: Version; older: Version[] }> {
  const attempts = response?.attempts ?? []
  const lastAt = attempts.at(-1)?.submittedAt ?? null
  const fresh = uploads.filter((s) => !lastAt || s.createdAt.getTime() > lastAt.getTime() + 60_000)
  const versions: Version[] = await Promise.all(
    attempts.map(async (a, i) => ({
      number: a.number ?? i + 1,
      at: a.submittedAt ?? null,
      note: '',
      answers: answersOf(ws, a.answers),
      files: await filesAt(a.files ?? [], uploads, a.submittedAt ?? null),
      feedback:
        a.score !== null && a.score !== undefined
          ? { from: 'examiner' as const, by: 'הבוחן', verdict: null, text: a.summary ?? '', points: [], score: a.score, at: null }
          : null,
    })),
  )
  if (response && versions.length) versions[versions.length - 1]!.feedback = lessonFeedback(response, check, versions.length) ?? versions[versions.length - 1]!.feedback
  // Files that came after the newest version (or work handed in as files only): the newest version, not checked yet.
  if (fresh.length) {
    versions.push({
      number: versions.length + 1,
      at: fresh.at(-1)!.createdAt,
      note: clean(fresh.map((s) => s.note), 1)[0] ?? '',
      answers: [],
      files: await Promise.all(fresh.map((s) => fileRef(s.fileName, s.key, s.size))),
      feedback: response && !attempts.length ? lessonFeedback(response, check, 1) : null,
    })
  }
  // Yarin checked work that has no saved versions (an old answer): one version with the check.
  const latest = versions.pop() ?? {
    number: 1,
    at: response?.submittedAt ?? response?.human?.at ?? null,
    note: '',
    answers: answersOf(ws, response?.answers),
    files: [],
    feedback: response ? lessonFeedback(response, check, 1) : null,
  }
  return { latest, older: versions.reverse() }
}

// ---------- Follow-up tasks ----------

type HandIn = FollowTaskDoc['handIns'][number]

async function handInVersion(h: HandIn): Promise<Version> {
  const verdict = h.verdict === 'approved' || h.verdict === 'returned' ? h.verdict : null
  return {
    number: h.number,
    at: h.at ?? null,
    note: h.note ?? '',
    answers: [],
    files: await Promise.all(h.files.filter((f) => f.status === 'ready').map((f) => fileRef(f.fileName, f.key, f.size))),
    feedback: verdict || h.feedback ? { from: 'team', by: h.feedbackBy || 'ירין ואורן', verdict, text: h.feedback ?? '', points: [], score: null, at: h.feedbackAt ?? null } : null,
  }
}

// ---------- The page ----------

export async function docsCenter(customer: CustomerDoc, viewer: Viewer) {
  const [plan, responses, uploads, follows, meetings, added, examinerOn] = await Promise.all([
    customer.planId ? Plan.findById(customer.planId) : null,
    WorksheetResponse.find({ customerId: customer._id, $or: [{ 'attempts.0': { $exists: true } }, { 'human.status': { $in: ['approved', 'returned'] } }] }),
    Submission.find({ customerId: customer._id, status: 'ready' }).sort({ createdAt: 1 }),
    FollowTask.find({ customerId: customer._id, 'handIns.0': { $exists: true } }),
    AdiMeeting.find({ customerId: customer._id, shared: { $ne: false } }).sort({ at: -1 }).limit(60),
    BusinessDoc.find({ customerId: customer._id, status: 'ready' }).sort({ createdAt: -1 }),
    botReleased('reviewer'),
  ])

  const responseByTask = new Map(responses.map((r) => [r.taskId.toString(), r]))
  const done = new Set(customer.taskProgress.filter((p) => p.completedAt).map((p) => p.taskId.toString()))
  const lessons = (plan?.chapters ?? []).flatMap((chapter) => chapter.tasks.map((task) => ({ chapter, task, id: task._id.toString() })))
  const slotOfLesson = new Map(lessons.map((l) => [l.id, docSlotOf(l.task)]))

  const lessonItems = await Promise.all(
    lessons.map(async ({ chapter, task, id }) => {
      const response = responseByTask.get(id) ?? null
      const files = uploads.filter((s) => s.taskId.toString() === id)
      if (!response && files.length === 0) return null
      const view = toTaskView(task)
      const check = checkStateOf(view, { response, files: files.length, examinerOn })
      const { latest, older } = await lessonVersions(view.worksheet, response, files, check)
      return {
        slot: slotOfLesson.get(id)!,
        item: {
          kind: 'lesson' as const,
          id,
          title: task.title,
          chapterId: chapter._id.toString(),
          chapterTitle: chapter.title,
          workId: response?.id ?? null,
          check,
          completed: done.has(id),
          at: latest.at,
          latest,
          older,
        },
      }
    }),
  )

  const followItems = await Promise.all(
    follows.map(async (t) => {
      const versions = await Promise.all(t.handIns.map(handInVersion))
      const latest = versions.pop()!
      const fromLesson = t.planTaskId ? slotOfLesson.get(t.planTaskId.toString()) : undefined
      const guessed = docSlotOf({ title: t.title })
      const slot: DocSlotKey = fromLesson ?? (guessed !== 'other' ? guessed : t.source === 'meeting' ? 'workPlans' : 'other')
      return {
        slot,
        item: {
          kind: 'follow' as const,
          id: t.id as string,
          title: t.title,
          sourceTitle: t.sourceTitle,
          status: t.status as FollowStatus,
          at: latest.at,
          latest,
          older: versions.reverse(),
        },
      }
    }),
  )

  const meetingItems = meetings.map((m) => ({
    slot: 'meetings' as DocSlotKey,
    item: {
      kind: 'meeting' as const,
      id: m.id as string,
      title: `הפגישה עם ${meetingGiver(m)}`,
      at: m.at,
      workedOn: m.workedOn,
      decisions: m.decisions,
      goal: m.goal,
      recordingUrl: m.recordingUrl,
      tasks: clean(
        m.tasks.map((t) => t.text),
        20,
      ),
    },
  }))

  const addedItems = await Promise.all(
    added.map(async (d) => {
      const view: BusinessDocView = await toBusinessDocView(d)
      return { slot: view.slot, item: { ...view, kind: 'added' as const, type: view.kind, canDelete: viewer === 'team' || view.addedBy === 'customer' } }
    }),
  )

  const all = [...lessonItems.filter((x) => x !== null), ...followItems, ...meetingItems, ...addedItems]
  const time = (at: Date | null | undefined) => (at ? new Date(at).getTime() : 0)
  return {
    slots: DOC_SLOTS.map((slot) => ({
      ...slot,
      items: all
        .filter((x) => x.slot === slot.key)
        .map((x) => x.item)
        .sort((a, b) => time(b.at) - time(a.at)),
    })),
  }
}

export type DocsCenter = Awaited<ReturnType<typeof docsCenter>>
