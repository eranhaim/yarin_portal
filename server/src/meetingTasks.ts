import { AdiMeeting, type AdiMeetingDoc } from './models/Adi.ts'
import { deleteFollowTasks, FollowTask, MAX_FOLLOW_TASKS, type FollowTaskDoc } from './models/FollowTask.ts'

// The tasks of a meeting summary are the customer's follow-up tasks (PDF tasks 07, 08 and 47): each task that Yarin
// or Oren write in a summary becomes one follow-up task in the customer's task centre, with the same title and due
// date. The two stay one task: the customer hands it in there, Yarin approves it there, and the meeting shows it done.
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
 * After a summary is saved: a new task gets its follow-up task, a changed task changes it, and a task that was
 * removed from the summary takes its follow-up task with it (unless the customer already worked on it).
 */
export async function syncMeetingTasks(meeting: AdiMeetingDoc): Promise<void> {
  const linked = await FollowTask.find({ meetingId: meeting._id })
  const byId = new Map(linked.map((t) => [t.id as string, t]))
  const by = meetingGiver(meeting)
  const sourceTitle = meetingSource(meeting)
  let count = await FollowTask.countDocuments({ customerId: meeting.customerId })
  let meetingChanged = false
  const kept = new Set<string>()

  for (const sub of meeting.tasks) {
    const title = (sub.text ?? '').slice(0, 200)
    const existing = sub.followTaskId ? byId.get(sub.followTaskId.toString()) : undefined
    if (existing) {
      kept.add(existing.id as string)
      existing.title = title
      existing.dueAt = meeting.due ?? null
      existing.sourceTitle = sourceTitle
      existing.by = by
      if (existing.isModified()) await existing.save()
      continue
    }
    if (count >= MAX_FOLLOW_TASKS) continue
    const task = await FollowTask.create({
      customerId: meeting.customerId,
      title,
      dueAt: meeting.due ?? null,
      source: 'meeting',
      meetingId: meeting._id,
      sourceTitle,
      by,
      status: sub.doneAt ? 'done' : 'open',
      doneAt: sub.doneAt ?? null,
      // A task that is already done is not "new" for the customer.
      customerSeenAt: sub.doneAt ? new Date() : null,
    })
    count++
    sub.followTaskId = task._id
    kept.add(task.id as string)
    meetingChanged = true
  }
  if (meetingChanged) await meeting.save()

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
  if (sub.text !== task.title) sub.text = task.title
  if (meeting.isModified()) await meeting.save()
}

/** Yarin deleted the follow-up task: it leaves the summary too, so that the next save does not bring it back. */
export async function forgetMeetingTask(task: FollowTaskDoc): Promise<void> {
  if (!task.meetingId) return
  await AdiMeeting.updateOne({ _id: task.meetingId }, { $pull: { tasks: { followTaskId: task._id } } })
}

/** The meetings of the last 30 days, once: their tasks become follow-up tasks (older meetings stay as they are). */
export async function linkRecentMeetings(): Promise<number> {
  const since = new Date(Date.now() - 30 * 86_400_000)
  const meetings = await AdiMeeting.find({ at: { $gte: since }, 'tasks.0': { $exists: true } }).sort({ at: 1 })
  let created = 0
  for (const m of meetings) {
    const before = m.tasks.filter((t) => t.followTaskId).length
    await syncMeetingTasks(m)
    created += m.tasks.filter((t) => t.followTaskId).length - before
  }
  return created
}
