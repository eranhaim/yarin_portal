import { Types } from 'mongoose'
import { israelDay } from '../game/crm.ts'
import { mirrorToMeeting } from '../meetingTasks.ts'
import { CrmLead, FinanceSheet, OtherIncome } from '../models/Business.ts'
import { FollowTask, needsApprovalOf, type CloseOn, type FollowTaskDoc } from '../models/FollowTask.ts'

// Action tasks close by themselves (Yarin, 15 Dec): a task of outreach, follow-ups, calls, collection or a data
// update is done when the work is recorded in the system, not when the customer says so. The team picks what closes
// the task (FollowTask.closeOn) and how many of it (closeCount); only what was recorded after the task was given
// counts. A task that needs Yarin and Oran's approval goes to them with an automatic note; the rest is closed.
//
// It runs when the task list is read (tasks/overview.ts): no timer, and nothing changes for a customer who is away.

export const CLOSE_LABEL: Record<CloseOn, { what: string; unit: string }> = {
  lead: { what: 'פניות חדשות שנרשמו ב־CRM', unit: 'פניות' },
  followup: { what: 'פולואפים או הודעות שנרשמו ב־CRM', unit: 'פולואפים' },
  call: { what: 'שיחות מכירה או פגישות שנרשמו ב־CRM', unit: 'שיחות' },
  payment: { what: 'תשלומים שנרשמו ב־CRM או בהכנסות', unit: 'תשלומים' },
  finance: { what: 'עדכון של טבלת הכספים', unit: 'עדכונים' },
}

/** How much of the work was recorded since `since`. */
export async function recordedSince(customerId: Types.ObjectId, on: CloseOn, since: Date): Promise<number> {
  // The entries of the log and the payments have ids of their own: their time says when they were written.
  const after = Types.ObjectId.createFromTime(Math.floor(since.getTime() / 1000))
  const logged = async (kinds: string[]) => {
    const [row] = await CrmLead.aggregate<{ n: number }>([
      { $match: { customerId, 'log._id': { $gt: after } } },
      { $unwind: '$log' },
      { $match: { 'log._id': { $gt: after }, 'log.kind': { $in: kinds } } },
      { $count: 'n' },
    ])
    return row?.n ?? 0
  }
  switch (on) {
    case 'lead':
      return CrmLead.countDocuments({ customerId, createdAt: { $gt: since } })
    case 'followup':
      return logged(['followup', 'message'])
    case 'call': {
      // A call written in the log, or a meeting day set on a lead since then (a lead with a log entry counts once).
      const [log, booked] = await Promise.all([
        logged(['call', 'meeting']),
        CrmLead.countDocuments({ customerId, meetingOn: { $gte: israelDay(since) }, updatedAt: { $gt: since }, 'log._id': { $not: { $gt: after } } }),
      ])
      return log + booked
    }
    case 'payment': {
      const [paid] = await CrmLead.aggregate<{ n: number }>([
        { $match: { customerId, 'payments._id': { $gt: after } } },
        { $unwind: '$payments' },
        { $match: { 'payments._id': { $gt: after } } },
        { $count: 'n' },
      ])
      return (paid?.n ?? 0) + (await OtherIncome.countDocuments({ customerId, createdAt: { $gt: since } }))
    }
    case 'finance':
      return (await FinanceSheet.exists({ customerId, updatedAt: { $gt: since } })) ? 1 : 0
  }
}

/** Closes (or hands in) the open action tasks of a customer whose work was recorded. Returns the tasks it changed. */
export async function autoCloseActions(customerId: Types.ObjectId): Promise<FollowTaskDoc[]> {
  const open = await FollowTask.find({ customerId, closeOn: { $ne: null }, status: { $in: ['open', 'returned'] } }).limit(30)
  const changed: FollowTaskDoc[] = []
  for (const task of open) {
    const on = task.closeOn as CloseOn
    // A task that came back for a fix counts from the moment it came back.
    const since = task.status === 'returned' ? (task.handIns.at(-1)?.feedbackAt ?? task.createdAt) : task.createdAt
    const need = Math.max(1, task.closeCount ?? 1)
    const count = await recordedSince(customerId, on, since)
    if (count < need) continue
    const note = `נרשם במערכת: ${count} ${CLOSE_LABEL[on].unit} (${CLOSE_LABEL[on].what}). המשימה נסגרה לבד.`
    const now = new Date()
    if (needsApprovalOf(task)) {
      task.handIns.push({ number: task.handIns.length + 1, note: note.replace('המשימה נסגרה לבד.', 'מחכה לאישור של ירין ואורן.'), files: [], at: now })
      task.status = 'submitted'
      task.submittedAt = now
    } else {
      task.handIns.push({ number: task.handIns.length + 1, note, files: [], at: now, verdict: 'approved', feedback: '', feedbackBy: 'המערכת', feedbackAt: now })
      task.status = 'done'
      task.doneAt = now
      task.closedBy = 'system'
    }
    await task.save()
    await mirrorToMeeting(task)
    changed.push(task)
  }
  return changed
}
