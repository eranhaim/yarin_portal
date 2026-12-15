import { AdiMeeting, type AdiMeetingDoc } from './models/Adi.ts'
import { deleteFollowTasks, FollowTask, MAX_TASK_TITLE, type FollowTaskDoc } from './models/FollowTask.ts'

// The tasks of a meeting summary and the customer's follow-up tasks (PDF tasks 07, 08 and 47).
// Since 2026-12-09 (Eran: "stop automatically giving continuation tasks to customers") a summary does NOT make new
// follow-up tasks. Its tasks show only inside the summary. The team gives a follow-up task by hand (/admin/follow,
// a work review or the quick update). Tasks that were linked before that day stay linked: the customer hands them in
// in the task centre, Yarin approves them there, and the meeting shows them done.
//
// A meeting task is "done" while its follow-up task is handed in or approved, so Adi does not ask about work that
// waits for Yarin. When Yarin returns it, the meeting task is open again.

type MeetingTask = AdiMeetingDoc['tasks'][number]

const WITH_HE: Record<string, string> = { yarin: 'ירין', oren: 'אורן', both: 'ירין ואורן' }
const dayMonth = (d: Date) => new Intl.DateTimeFormat('he-IL', { timeZone: 'Asia/Jerusalem', day: 'numeric', month: 'numeric' }).format(d)

/** Who gave the task, as the customer sees it. */
export const meetingGiver = (meeting: Pick<AdiMeetingDoc, 'with'>) => WITH_HE[meeting.with ?? 'both'] ?? 'ירין ואורן'
/** Where the task came from, for example "הפגישה עם ירין ב-7.12". */
export const meetingSource = (meeting: Pick<AdiMeetingDoc, 'with' | 'at'>) => `הפגישה עם ${meetingGiver(meeting)} ב-${dayMonth(meeting.at)}`

const handedIn = (t: FollowTaskDoc) => t.status === 'submitted' || t.status === 'done'
const hasWork = (t: FollowTaskDoc) => t.handIns.length > 0 || t.draft.length > 0 || t.files.length > 0

/**
 * After a summary is saved: a changed task changes its linked follow-up task, and a task that was removed from the
 * summary takes its follow-up task with it (unless the customer already worked on it). A new task gets no follow-up task.
 */
export async function syncMeetingTasks(meeting: AdiMeetingDoc): Promise<void> {
  const linked = await FollowTask.find({ meetingId: meeting._id })
  const byId = new Map(linked.map((t) => [t.id as string, t]))
  const by = meetingGiver(meeting)
  const sourceTitle = meetingSource(meeting)
  const kept = new Set<string>()

  for (const sub of meeting.tasks) {
    const title = (sub.text ?? '').slice(0, MAX_TASK_TITLE)
    const existing = sub.followTaskId ? byId.get(sub.followTaskId.toString()) : undefined
    if (existing) {
      kept.add(existing.id as string)
      existing.title = title
      existing.description = sub.details ?? ''
      existing.level = sub.level ?? null
      existing.dueAt = meeting.due ?? null
      existing.sourceTitle = sourceTitle
      existing.by = by
      if (existing.isModified()) await existing.save()
    }
  }

  const removed = linked.filter((t) => !kept.has(t.id as string))
  await deleteFollowTasks(removed.filter((t) => !hasWork(t)))
  for (const t of removed.filter(hasWork)) {
    t.meetingId = null
    await t.save()
  }
}

/** The summary is deleted: its follow-up tasks go too, except the ones the customer already worked on. */
export async function dropMeetingTasks(meeting: AdiMeetingDoc): Promise<void> {
  const linked = await FollowTask.find({ meetingId: meeting._id })
  await deleteFollowTasks(linked.filter((t) => !hasWork(t)))
  await FollowTask.updateMany({ _id: { $in: linked.filter(hasWork).map((t) => t._id) } }, { $set: { meetingId: null } })
}

/**
 * Yarin or Oren marked a meeting task done (or not done) in the summary: the same answer on the follow-up task.
 * Done from the summary is an approval.
 */
export async function teamMarkedMeetingTask(sub: MeetingTask, done: boolean, by: string): Promise<void> {
  const task = sub.followTaskId ? await FollowTask.findById(sub.followTaskId) : null
  if (!task) return
  if (done && task.status !== 'done') {
    const waiting = task.handIns.at(-1)
    if (waiting && !waiting.verdict) {
      waiting.verdict = 'approved'
      waiting.feedbackBy = by
      waiting.feedbackAt = new Date()
    }
    task.status = 'done'
    task.doneAt = new Date()
  } else if (!done && task.status === 'done') {
    task.status = task.handIns.length ? 'returned' : 'open'
    task.doneAt = null
  }
  if (task.isModified()) await task.save()
}

/**
 * The participant told Adi that they did a meeting task: the follow-up task is handed in (without files), so it
 * waits for Yarin's approval like any other hand-in.
 */
export async function adiHeardMeetingTask(sub: MeetingTask): Promise<void> {
  const task = sub.followTaskId ? await FollowTask.findById(sub.followTaskId) : null
  if (!task || task.status === 'submitted' || task.status === 'done') return
  task.handIns.push({ number: task.handIns.length + 1, note: 'סיפרתי לעדי בוואטסאפ שהמשימה בוצעה.', files: [], at: new Date() })
  task.status = 'submitted'
  task.submittedAt = new Date()
  await task.save()
}

/** The follow-up task changed (handed in, approved, returned, renamed): the meeting task follows it. */
export async function mirrorToMeeting(task: FollowTaskDoc): Promise<void> {
  if (!task.meetingId) return
  const meeting = await AdiMeeting.findById(task.meetingId)
  const sub = meeting?.tasks.find((t) => t.followTaskId?.equals(task._id))
  if (!meeting || !sub) return
  if (handedIn(task) && !sub.doneAt) sub.doneAt = task.status === 'done' ? (task.doneAt ?? new Date()) : (task.submittedAt ?? new Date())
  if (!handedIn(task) && sub.doneAt) sub.doneAt = null
  if (sub.text !== task.title) sub.text = task.title.slice(0, 400)
  if ((sub.details ?? '') !== task.description) sub.details = task.description
  if ((sub.level ?? null) !== (task.level ?? null)) sub.level = task.level ?? null
  if (meeting.isModified()) await meeting.save()
}

/** Yarin deleted the follow-up task: it leaves the summary too, so that the next save does not bring it back. */
export async function forgetMeetingTask(task: FollowTaskDoc): Promise<void> {
  if (!task.meetingId) return
  await AdiMeeting.updateOne({ _id: task.meetingId }, { $pull: { tasks: { followTaskId: task._id } } })
}

/**
 * A task of a summary as a full task of the customer (Yarin, 15 Dec: the customer marks a meeting task done and hands
 * it in, Yarin and Oran approve it or return it with a note, and files can be added to it).
 *
 * A summary still does not GIVE tasks by itself (2026-12-09): the full task is made only when somebody acts on the
 * line: the customer opens it to do it, or Yarin and Oran open it to add files or to check it. Until then the line
 * lives in the summary and in "המשימות שלי". The call is safe to repeat: one meeting task has one full task.
 */
export async function openMeetingTask(meeting: AdiMeetingDoc, subId: string, opts: { seen: boolean }): Promise<FollowTaskDoc | null> {
  const sub = meeting.tasks.find((t) => t._id.toString() === subId)
  if (!sub || !sub.text?.trim()) return null
  if (sub.followTaskId) {
    const existing = await FollowTask.findById(sub.followTaskId)
    if (existing) return existing
  }
  const task = new FollowTask({
    customerId: meeting.customerId,
    title: sub.text.trim().slice(0, MAX_TASK_TITLE),
    description: sub.details ?? '',
    level: sub.level ?? null,
    dueAt: meeting.due ?? null,
    source: 'meeting',
    meetingId: meeting._id,
    sourceTitle: meetingSource(meeting),
    by: meetingGiver(meeting),
    customerSeenAt: opts.seen ? new Date() : null,
    // A task that Yarin and Oran already ticked in the summary stays closed.
    status: sub.doneAt ? 'done' : 'open',
    doneAt: sub.doneAt ?? null,
  })
  // Only one caller links the task: a second call at the same moment finds the link and uses the first task.
  const linked = await AdiMeeting.updateOne({ _id: meeting._id, tasks: { $elemMatch: { _id: sub._id, followTaskId: null } } }, { $set: { 'tasks.$.followTaskId': task._id } })
  if (linked.modifiedCount === 0) {
    const fresh = await AdiMeeting.findById(meeting._id).select('tasks')
    const id = fresh?.tasks.find((t) => t._id.equals(sub._id))?.followTaskId
    return id ? await FollowTask.findById(id) : null
  }
  await task.save()
  sub.followTaskId = task._id
  return task
}
