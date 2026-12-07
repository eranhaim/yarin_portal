import { Router } from 'express'
import { isValidObjectId } from 'mongoose'
import { lastActivity, lastProgress } from '../../adi/context.ts'
import { AdiMeeting, AdiMessage, AdiThread, AdiTicket, type AdiLevel } from '../../models/Adi.ts'
import { CoachUpdate } from '../../models/CoachUpdate.ts'
import { Customer, type CustomerDoc } from '../../models/Customer.ts'
import { FollowTask, sortFollowTasks } from '../../models/FollowTask.ts'
import { WorksheetResponse } from '../../models/Game.ts'
import { Submission } from '../../models/Submission.ts'
import { TeamTask } from '../../models/TeamTask.ts'
import { israelTime } from '../../whatsapp/notify.ts'
import { planOf, planView } from '../me/shared.ts'

// The customer's status at a glance, at the top of the admin customer page (Yarin, 2026-12-07): where they are in
// the program, whether they are at risk of dropping out and why, what they must work on now, and what waits for
// Yarin and Oren. Every line comes from a simple rule on real data, so Yarin can trust it and see why.
// The same rules feed the control center and the alerts (PDF tasks 34 and 61): see customerStatus() below.

export const customerStatusRouter = Router()

const DAY = 86_400_000
export type Tone = 'ok' | 'info' | 'warn' | 'danger'
export type RiskLevel = 'ok' | 'watch' | 'high'
type Reason = { tone: Tone; text: string }
export type TeamOwner = 'yarin' | 'oren' | 'both'
/**
 * One line in a list. `id` is the record behind it (a work, a follow-up task, a ticket); `at` is its date; `owner` is
 * who should handle it, when the record says so; `sub` is the ticket's kind.
 */
export type StatusItem = { kind: string; title: string; detail: string; tone: Tone; link: string | null; id?: string; at?: Date | null; owner?: TeamOwner; sub?: string }
type Item = StatusItem
/** A task with a due date that passed: a follow-up task, a task from a meeting summary, or a task in the plan. */
export type OverdueItem = { kind: 'follow' | 'meeting' | 'plan'; id: string | null; title: string; dueAt: Date }

const TICKET: Record<string, string> = {
  help: 'בקשת עזרה',
  question: 'שאלה מקצועית',
  negative: 'משוב שלילי',
  urgent: 'דחוף',
  win: 'הצלחה',
  leave: 'רוצה להפסיק',
  technical: 'בעיה טכנית',
  payment: 'תשלום',
}
const RISKY_TICKETS = new Set(['leave', 'payment', 'negative', 'urgent'])
const ADI: Record<AdiLevel, { label: string; tone: Tone }> = {
  green: { label: 'מתקדם', tone: 'ok' },
  yellow: { label: 'תקוע', tone: 'warn' },
  orange: { label: 'מתרחק', tone: 'warn' },
  red: { label: 'בסיכון עזיבה', tone: 'danger' },
}
const WITH: Record<string, string> = { yarin: 'ירין', oren: 'אורן', both: 'ירין ואורן' }
const BLOCK: Record<string, string> = {
  understanding: 'לא ברור לו מה או איך',
  time: 'אין זמן',
  ability: 'הביצוע קשה לו',
  motivation: 'מוטיבציה',
  other: 'סיבה אחרת',
}

const daysSince = (d: Date | null | undefined, now: number) => (d ? Math.max(0, Math.floor((now - new Date(d).getTime()) / DAY)) : null)
const ago = (days: number) => (days === 0 ? 'היום' : days === 1 ? 'אתמול' : days === 2 ? 'לפני יומיים' : `לפני ${days} ימים`)
const span = (days: number) => (days === 1 ? 'יום' : days === 2 ? 'יומיים' : `${days} ימים`)
const dayMonth = (d: Date) => {
  const [, m, day] = israelTime(d).date.split('-')
  return `${Number(day)}.${Number(m)}`
}
const clock = (d: Date) => {
  const { minutes } = israelTime(d)
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`
}
/** Who gave a follow-up task ("ירין", "אורן", "ירין ואורן") as an owner. */
const ownerOfName = (by: string | null | undefined): TeamOwner => {
  const yarin = Boolean(by?.includes('ירין'))
  const oren = Boolean(by?.includes('אורן'))
  return yarin === oren ? 'both' : yarin ? 'yarin' : 'oren'
}
const asOwner = (v: string | null | undefined): TeamOwner => (v === 'yarin' || v === 'oren' ? v : 'both')
const quote = (s: string, n = 80) => (s.length > n ? `${s.slice(0, n)}…` : s)
const TONE_ORDER: Record<Tone, number> = { danger: 0, warn: 1, info: 2, ok: 3 }

/** A verb in the customer's gender ("נכנס", "נכנסה", or "נכנס/ה" when it is not known). */
const verbFor = (c: CustomerDoc) => (male: string, female: string, either = `${male}/ה`) => (c.gender === 'female' ? female : c.gender === 'male' ? male : either)

customerStatusRouter.get('/customers/:id/status', async (req, res) => {
  const customer = isValidObjectId(req.params.id) ? await Customer.findById(req.params.id) : null
  if (!customer) {
    res.status(404).json({ error: 'הלקוח לא נמצא' })
    return
  }
  const [s, history] = await Promise.all([customerStatus(customer), serviceHistory(customer)])
  res.json({
    status: {
      level: s.level,
      reasons: s.reasons,
      where: s.where,
      activity: s.activity,
      adi: s.adi,
      coach: s.coach,
      openTasks: s.openTasks,
      customerTodo: s.customerTodo.slice(0, 9),
      teamTodo: s.teamTodo.slice(0, 8),
      history,
    },
  })
})

/**
 * The service history at a glance (Yarin, 2026-12-07): the mentor's updates, the meetings, and Adi's alerts: the
 * handled ones with a check mark, the open ones with "!". The newest first.
 */
async function serviceHistory(c: CustomerDoc) {
  const since = new Date(Date.now() - 45 * DAY)
  const [updates, meetings, tickets] = await Promise.all([
    CoachUpdate.find({ customerId: c._id, status: 'approved', approvedAt: { $gt: since } }).sort({ approvedAt: -1 }).limit(4).select('approvedAt approvedBy approved.headline'),
    AdiMeeting.find({ customerId: c._id, at: { $gt: since, $lt: new Date() } }).sort({ at: -1 }).limit(3).select('at with'),
    AdiTicket.find({ customerId: c._id, $or: [{ status: 'open' }, { doneAt: { $gt: since } }] }).sort({ createdAt: -1 }).limit(6).select('kind text status doneAt doneBy createdAt'),
  ])
  const items: { at: Date; done: boolean; text: string; by: string }[] = [
    ...updates.map((u) => ({ at: u.approvedAt ?? u.createdAt, done: true, text: u.approved?.headline || 'עדכון מהמלווה', by: u.approvedBy ?? '' })),
    ...meetings.map((m) => ({ at: m.at, done: true, text: `פגישה עם ${WITH[m.with ?? ''] ?? 'ירין ואורן'}`, by: '' })),
    ...tickets.map((t) =>
      t.status === 'open'
        ? { at: t.createdAt, done: false, text: `${TICKET[t.kind] ?? 'פנייה'}: ${quote(t.text, 90)}`, by: 'עדי' }
        : { at: t.doneAt ?? t.createdAt, done: true, text: `טופל: ${TICKET[t.kind] ?? 'פנייה'}: ${quote(t.text, 70)}`, by: t.doneBy ?? '' },
    ),
  ]
  return items.sort((a, b) => b.at.getTime() - a.at.getTime()).slice(0, 6)
}

export type CustomerStatus = Awaited<ReturnType<typeof customerStatus>>

/**
 * The customer's status from simple rules on real data: the drop-out risk and its reasons, where they are, what they
 * must do and what waits for the team. The customer page shows it whole; the control center and the alerts use the
 * same answer for every active customer, so the three never disagree.
 */
export async function customerStatus(c: CustomerDoc, now = Date.now()) {
  const v = verbFor(c)
  const plan = await planOf(c)
  const [view, activity, progress, thread, meetings, tickets, follow, responses, unseenFiles, team] = await Promise.all([
    plan ? planView(c, plan).catch(() => null) : null,
    lastActivity(c),
    lastProgress(c),
    AdiThread.findOne({ customerId: c._id }),
    AdiMeeting.find({ customerId: c._id }).sort({ at: -1 }).limit(6),
    AdiTicket.find({ customerId: c._id, status: 'open' }).sort({ createdAt: -1 }).limit(10),
    FollowTask.find({ customerId: c._id, status: { $ne: 'done' } }).limit(40),
    WorksheetResponse.find({ customerId: c._id, 'human.status': { $in: ['requested', 'returned'] } }).select('taskId human submittedAt attempts updatedAt'),
    Submission.countDocuments({ customerId: c._id, status: 'ready', seenAt: null }),
    TeamTask.find({ customerId: c._id, status: { $ne: 'done' } }).sort({ dueAt: 1, createdAt: 1 }).limit(10),
  ])
  const [unanswered, adiSent14] = thread?.introducedAt
    ? await Promise.all([
        AdiMessage.countDocuments({ customerId: c._id, role: 'adi', at: { $gt: thread.lastHeardAt ?? thread.introducedAt } }),
        AdiMessage.countDocuments({ customerId: c._id, role: 'adi', at: { $gt: new Date(now - 14 * DAY) } }),
      ])
    : [0, 0]

  // The mentor's last quick update (Yarin, 2026-12-07). It is newer than what the system sees: when the mentor talked
  // with the customer in the last two weeks, the signs of silence and delay are only information, not a risk.
  const coach = thread?.coach?.at && now - new Date(thread.coach.at).getTime() < 14 * DAY ? thread.coach : null
  const coachDays = coach ? (daysSince(coach.at, now) ?? 0) : 0
  const soft = (tone: Tone): Tone => (coach && (tone === 'danger' || tone === 'warn') ? 'info' : tone)
  const talked = coach ? ` (אבל ${coach.by || 'המלווה'} ${coach.by?.includes(' ו') ? 'דיברו' : 'דיבר'} ${c.gender === 'female' ? 'איתה' : 'איתו'} ${ago(coachDays)})` : ''

  const reasons: Reason[] = []
  const customerTodo: Item[] = []
  const teamTodo: Item[] = []
  const tasks = view ? view.chapters.flatMap((ch) => ch.tasks.map((t) => ({ ...t, chapterId: ch.id, chapterTitle: ch.title, locked: ch.state === 'locked' }))) : []
  const titleOf = new Map(tasks.map((t) => [t.id, t.title]))

  // ---------- Risk: the reasons, the worst first ----------

  if (coach) reasons.push({ tone: 'ok', text: `עדכון מ${coach.by || 'המלווה'} ${ago(coachDays)}: ${coach.headline || quote(coach.snapshot ?? '', 120)}` })
  if (!c.active) reasons.push({ tone: 'info', text: 'החשבון כבוי: הלקוח לא יכול להיכנס לאפליקציה.' })
  if (!plan) reasons.push({ tone: 'warn', text: 'לא שויכה תוכנית, ולכן אין לו מה לעשות באפליקציה.' })

  const sinceJoin = daysSince(c.planAssignedAt ?? c.createdAt, now) ?? 0
  const idle = daysSince(activity, now) ?? 0
  if (!c.lastLoginAt) {
    reasons.push({ tone: sinceJoin >= 3 ? 'danger' : 'warn', text: `עוד לא ${v('נכנס', 'נכנסה')} לאפליקציה (${v('נוסף', 'נוספה')} ${ago(sinceJoin)}).` })
  } else if (idle >= 14) {
    reasons.push({ tone: soft('danger'), text: `אין פעילות במערכת ${span(idle)}${talked}.` })
  } else if (idle >= 7) {
    reasons.push({ tone: soft('warn'), text: `אין פעילות במערכת ${span(idle)}${talked}.` })
  } else {
    reasons.push({ tone: 'ok', text: `${v('פעיל', 'פעילה')} במערכת ${ago(idle)}.` })
  }

  if (plan && c.lastLoginAt) {
    const still = daysSince(progress ?? c.planAssignedAt ?? c.createdAt, now) ?? 0
    const what = progress ? `לא ${v('התקדם', 'התקדמה')} במסלול ${span(still)}` : `עוד לא ${v('התחיל', 'התחילה')} את המסלול (${ago(still)} ${v('קיבל', 'קיבלה')} אותו)`
    if (still >= 21) reasons.push({ tone: soft('danger'), text: `${what}${talked}.` })
    else if (still >= 10) reasons.push({ tone: soft('warn'), text: `${what}${talked}.` })
    else if (progress) reasons.push({ tone: 'ok', text: `${v('התקדם', 'התקדמה')} במסלול ${ago(still)}.` })
  }

  if (thread?.status) {
    const adi = ADI[thread.status as AdiLevel]
    reasons.push({ tone: adi.tone, text: `הסטטוס של עדי: ${adi.label}${thread.statusReason ? `. ${quote(thread.statusReason, 160)}` : '.'}` })
  }
  if (unanswered >= 3) reasons.push({ tone: soft(unanswered >= 5 ? 'danger' : 'warn'), text: `לא ${v('ענה', 'ענתה', 'ענה/תה')} ל-${unanswered} הודעות של עדי בוואטסאפ.` })

  for (const t of tickets.filter((t) => RISKY_TICKETS.has(t.kind))) {
    reasons.push({ tone: 'danger', text: `עדי פתחה פנייה (${TICKET[t.kind]}): „${quote(t.text, 140)}”` })
  }

  const openFollow = follow.filter((t) => t.status === 'open' || t.status === 'returned')
  const lateFollow = openFollow.filter((t) => t.dueAt && t.dueAt.getTime() < now)
  if (lateFollow.length) reasons.push({ tone: lateFollow.length >= 3 ? 'danger' : 'warn', text: lateFollow.length === 1 ? 'משימת המשך אחת באיחור.' : `${lateFollow.length} משימות המשך באיחור.` })

  // Returned work that has no newer version yet (the task's check still says "returned").
  const returnedOpen = responses.filter((r) => r.human?.status === 'returned' && tasks.find((t) => t.id === r.taskId.toString())?.flow.check === 'returned')
  const oldestReturn = Math.max(0, ...returnedOpen.map((r) => daysSince(r.human?.at, now) ?? 0))
  if (returnedOpen.length && oldestReturn >= 7) reasons.push({ tone: 'warn', text: `עבודה שהחזרתם מחכה לתיקון ${span(oldestReturn)}.` })

  const lateTasks = tasks.filter((t) => !t.completed && !t.locked && t.dueAt && new Date(t.dueAt).getTime() < now)
  if (lateTasks.length) reasons.push({ tone: soft('warn'), text: lateTasks.length === 1 ? `משימה במסלול עברה את תאריך היעד: „${quote(lateTasks[0]!.title, 60)}”.` : `${lateTasks.length} משימות במסלול עברו את תאריך היעד.` })

  // A meeting task with a follow-up task is counted there (one task, not two).
  const meetingTasks = meetings.flatMap((m) => m.tasks.filter((t) => !t.doneAt && !t.followTaskId).map((t) => ({ meeting: m, text: t.text ?? '', late: Boolean(m.due && m.due.getTime() < now) })))
  const lateMeeting = meetingTasks.filter((t) => t.late)
  if (lateMeeting.length) reasons.push({ tone: 'warn', text: lateMeeting.length === 1 ? 'משימה אחת מהפגישה באיחור.' : `${lateMeeting.length} משימות מהפגישות באיחור.` })

  const blocks = (thread?.blocks ?? []).filter((b) => !b.resolvedAt)
  if (blocks.length) reasons.push({ tone: 'warn', text: blocks.length === 1 ? `${v('תקוע', 'תקועה')} במשימה אחת (עדי בירר למה, ראו למטה).` : `${v('תקוע', 'תקועה')} ב-${blocks.length} משימות (עדי בירר למה, ראו למטה).` })

  const recentDone = c.taskProgress.filter((p) => p.completedAt && now - p.completedAt.getTime() < 14 * DAY && titleOf.has(p.taskId.toString())).length
  if (recentDone) reasons.push({ tone: 'ok', text: recentDone === 1 ? `${v('השלים', 'השלימה')} משימה אחת בשבועיים האחרונים.` : `${v('השלים', 'השלימה')} ${recentDone} משימות בשבועיים האחרונים.` })

  reasons.sort((a, b) => TONE_ORDER[a.tone] - TONE_ORDER[b.tone])
  const level: RiskLevel = reasons.some((r) => r.tone === 'danger') ? 'high' : reasons.some((r) => r.tone === 'warn') ? 'watch' : 'ok'

  const overdue: OverdueItem[] = [
    ...lateFollow.map((t) => ({ kind: 'follow' as const, id: t.id as string, title: t.title, dueAt: t.dueAt! })),
    ...lateMeeting.map((t) => ({ kind: 'meeting' as const, id: t.meeting.id as string, title: t.text, dueAt: t.meeting.due! })),
    ...lateTasks.map((t) => ({ kind: 'plan' as const, id: t.id, title: t.title, dueAt: new Date(t.dueAt!) })),
  ]

  // ---------- What the customer must work on now ----------

  for (const r of returnedOpen) {
    const must = (r.human?.comments ?? []).filter((x) => x.level === 'must').length
    const at = daysSince(r.human?.at, now)
    customerTodo.push({
      kind: 'returned',
      title: `לתקן ולהגיש שוב: „${titleOf.get(r.taskId.toString())}”`,
      detail: [must ? `${must} ${must === 1 ? 'הערת חובה' : 'הערות חובה'}` : '', at !== null ? `החזרתם ${ago(at)}` : ''].filter(Boolean).join(' · '),
      tone: 'warn',
      link: `/admin/works?work=${r.id as string}`,
      id: r.id as string,
      at: r.human?.at ?? null,
    })
  }
  for (const t of sortFollowTasks(openFollow).slice(0, 5)) {
    const late = t.dueAt && t.dueAt.getTime() < now ? daysSince(t.dueAt, now) : null
    customerTodo.push({
      kind: 'follow',
      title: t.title,
      detail: [
        t.source === 'meeting' ? `מ${t.sourceTitle || 'פגישה'}` : t.source === 'coach' ? 'תרגול שהמאמן הציע (אוטומטי)' : t.source === 'manual' && t.sourceTitle ? `מ${t.sourceTitle}` : 'משימת המשך',
        t.status === 'returned' ? 'החזרתם לתיקון' : '',
        t.priority === 'high' ? 'דחוף' : '',
        late !== null ? `באיחור של ${span(Math.max(1, late))}` : t.dueAt ? `עד ${dayMonth(t.dueAt)}` : '',
      ]
        .filter(Boolean)
        .join(' · '),
      tone: late !== null ? 'danger' : t.status === 'returned' || t.priority === 'high' ? 'warn' : 'info',
      link: '#follow',
      id: t.id as string,
      at: t.dueAt ?? null,
    })
  }
  const focus = view?.focus
  if (focus && focus.kind !== 'finished') {
    const chapter = view.chapters.find((ch) => ch.id === focus.chapterId)
    customerTodo.push({
      kind: 'mission',
      title: focus.kind === 'diagnosis' ? 'אבחון העסק (פותח את המסלול האישי)' : `המשימה במסלול: „${focus.title}”`,
      detail: [focus.kind === 'task' && focus.total ? `שלב ${Math.min(focus.done + 1, focus.total)} מתוך ${focus.total}: ${focus.cta}` : focus.cta, chapter ? chapter.title : ''].filter(Boolean).join(' · '),
      tone: 'info',
      link: null,
    })
  } else if (focus?.kind === 'finished') {
    customerTodo.push({ kind: 'mission', title: `${v('סיים', 'סיימה')} את כל המסלול`, detail: 'עכשיו מגדילים את העסק: מספרים כל חודש, ומשימות המשך אישיות.', tone: 'ok', link: null })
  }
  for (const t of meetingTasks.slice(0, 4)) {
    const due = t.meeting.due
    customerTodo.push({
      kind: 'meeting',
      title: t.text,
      detail: [`מהפגישה ב-${dayMonth(t.meeting.at)}`, due ? (t.late ? `באיחור של ${span(Math.max(1, daysSince(due, now) ?? 1))}` : `עד ${dayMonth(due)}`) : ''].filter(Boolean).join(' · '),
      tone: t.late ? 'danger' : 'info',
      link: '#adi',
    })
  }
  for (const b of blocks.slice(0, 3)) {
    customerTodo.push({ kind: 'block', title: `${v('תקוע', 'תקועה')}: ${b.task ?? ''}`, detail: [BLOCK[b.reason ?? 'other'], b.detail ? quote(b.detail, 120) : ''].filter(Boolean).join(' · '), tone: 'warn', link: '#adi' })
  }
  const commitments = (thread?.commitments ?? []).filter((x) => !x.doneAt && x.at && now - new Date(x.at).getTime() < 21 * DAY)
  for (const x of commitments.slice(-3)) {
    customerTodo.push({ kind: 'commitment', title: x.text ?? '', detail: [`${v('התחייב', 'התחייבה')} מול עדי`, x.due ? `עד ${dayMonth(x.due)}` : ''].filter(Boolean).join(' · '), tone: 'info', link: '#adi' })
  }

  // ---------- What waits for Yarin and Oren ----------

  for (const r of responses.filter((r) => r.human?.status === 'requested')) {
    const at = daysSince(r.human?.at ?? r.updatedAt, now) ?? 0
    teamTodo.push({
      kind: 'check',
      title: `לבדוק את „${titleOf.get(r.taskId.toString()) ?? 'העבודה'}”`,
      detail: [`${v('ביקש', 'ביקשה')} בדיקה אישית ${ago(at)}`, r.human?.request ? `„${quote(r.human.request, 100)}”` : ''].filter(Boolean).join(' · '),
      tone: at >= 3 ? 'danger' : 'warn',
      link: `/admin/works?work=${r.id as string}`,
      id: r.id as string,
      at: r.human?.at ?? r.updatedAt,
    })
  }
  for (const t of follow.filter((t) => t.status === 'submitted')) {
    const at = daysSince(t.submittedAt, now) ?? 0
    teamTodo.push({ kind: 'handin', title: `לאשר או להחזיר: „${t.title}”`, detail: `${v('הגיש', 'הגישה')} ${ago(at)}`, tone: at >= 3 ? 'danger' : 'warn', link: '#follow', id: t.id as string, at: t.submittedAt ?? null, owner: ownerOfName(t.by) })
  }
  for (const t of tickets) {
    const at = daysSince(t.createdAt, now) ?? 0
    teamTodo.push({ kind: 'ticket', title: `${TICKET[t.kind] ?? 'פנייה'}: ${quote(t.text, 140)}`, detail: `עדי פתחה ${ago(at)}`, tone: RISKY_TICKETS.has(t.kind) ? 'danger' : 'warn', link: '/admin/adi', id: t.id as string, at: t.createdAt, owner: asOwner(t.owner), sub: t.kind })
  }
  // The team's own tasks on this customer (from the team tasks list, or from an approved quick update).
  for (const t of team) {
    const late = t.dueAt && t.dueAt.getTime() < now ? (daysSince(t.dueAt, now) ?? 0) : null
    const soon = t.dueAt && !late && t.dueAt.getTime() - now < 2 * DAY
    teamTodo.push({
      kind: 'team',
      title: t.title,
      detail: [WITH[t.owner ?? 'both'], late !== null ? `באיחור של ${span(Math.max(1, late))}` : t.dueAt ? `עד ${dayMonth(t.dueAt)}` : '', t.status === 'doing' ? 'בטיפול' : ''].filter(Boolean).join(' · '),
      tone: late !== null ? 'danger' : soon ? 'warn' : 'info',
      link: '#team',
      id: t.id as string,
      at: t.dueAt ?? null,
      owner: asOwner(t.owner),
    })
  }
  if (unseenFiles) teamTodo.push({ kind: 'files', title: unseenFiles === 1 ? 'קובץ חדש שעוד לא נפתח' : `${unseenFiles} קבצים חדשים שעוד לא נפתחו`, detail: 'ברשימת המשימות וההגשות למטה', tone: 'info', link: '#tasks' })
  const next = thread?.nextMeetingAt && thread.nextMeetingAt.getTime() > now - 2 * 3_600_000 ? thread.nextMeetingAt : null
  if (next) {
    teamTodo.push({ kind: 'meeting', title: `פגישה עם ${WITH[thread?.nextMeetingWith ?? ''] ?? 'ירין ואורן'}`, detail: `${dayMonth(next)} בשעה ${clock(next)}`, tone: 'info', link: '#adi', at: next, owner: asOwner(thread?.nextMeetingWith) })
  } else if (level === 'high') {
    teamTodo.push({ kind: 'call', title: `להרים טלפון ${c.gender === 'female' ? 'אליה' : c.gender === 'male' ? 'אליו' : 'ללקוח'}, או לקבוע פגישה`, detail: 'אין פגישה קבועה, והסימנים מראים סיכון נשירה.', tone: 'danger', link: '#adi' })
  }
  if (thread?.paused) teamTodo.push({ kind: 'paused', title: 'עדי מושהית ללקוח הזה', detail: 'היא רק רושמת את ההודעות שלו ולא כותבת לו.', tone: 'info', link: '#adi' })
  teamTodo.sort((a, b) => TONE_ORDER[a.tone] - TONE_ORDER[b.tone])

  // ---------- Where they are ----------

  const where = view
    ? {
        planTitle: view.title,
        level: { index: view.level.index, total: view.level.total, title: view.level.title, finished: view.level.finished },
        done: view.summary.completed,
        total: view.summary.total,
        started: view.summary.started,
        chapters: view.chapters.map((ch) => ({ id: ch.id, title: ch.title, state: ch.state, done: ch.completedCount, total: ch.tasks.length })),
        focus: focus ? { kind: focus.kind, title: focus.title, cta: focus.cta, why: focus.why, done: focus.done, total: focus.total, chapterId: focus.chapterId } : null,
        route: { diagnosed: view.route.diagnosed, track: view.route.track?.label ?? null, stage: view.route.stage, bottleneck: view.route.bottleneck },
      }
    : null

  return {
    level,
    reasons,
    where,
    activity: {
      lastActivityAt: activity,
      lastProgressAt: progress,
      lastLoginAt: c.lastLoginAt ?? null,
      lastHeardAt: thread?.lastHeardAt ?? null,
    },
    adi: thread?.status ? { status: thread.status, reason: thread.statusReason, at: thread.statusAt } : null,
    /** The mentor's last approved quick update, when it is from the last two weeks. */
    coach: coach
      ? { at: coach.at, by: coach.by ?? '', headline: coach.headline ?? '', snapshot: coach.snapshot ?? '', outside: coach.outside ?? [], focus: coach.focus ?? '', guidance: coach.guidance ?? '' }
      : null,
    /** The customer's open tasks: follow-up tasks and tasks from the meetings. */
    openTasks: openFollow.length + meetingTasks.length,
    customerTodo,
    teamTodo,
    overdue,
    nextMeeting: next ? { at: next, with: WITH[thread?.nextMeetingWith ?? ''] ?? 'ירין ואורן', owner: asOwner(thread?.nextMeetingWith) } : null,
    /** What Adi already tried: her messages in the last 14 days, and how many of hers wait for an answer. */
    adiTried: { sent14: adiSent14, unanswered, paused: Boolean(thread?.paused), blocks: blocks.length },
  }
}
