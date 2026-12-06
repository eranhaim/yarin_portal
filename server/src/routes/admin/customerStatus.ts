import { Router } from 'express'
import { isValidObjectId } from 'mongoose'
import { lastActivity, lastProgress } from '../../adi/context.ts'
import { AdiMeeting, AdiMessage, AdiThread, AdiTicket, type AdiLevel } from '../../models/Adi.ts'
import { Customer, type CustomerDoc } from '../../models/Customer.ts'
import { FollowTask, sortFollowTasks } from '../../models/FollowTask.ts'
import { WorksheetResponse } from '../../models/Game.ts'
import { Submission } from '../../models/Submission.ts'
import { israelTime } from '../../whatsapp/notify.ts'
import { planOf, planView } from '../me/shared.ts'

// The customer's status at a glance, at the top of the admin customer page (Yarin, 2026-12-07): where they are in
// the program, whether they are at risk of dropping out and why, what they must work on now, and what waits for
// Yarin and Oren. Every line comes from a simple rule on real data, so Yarin can trust it and see why.

export const customerStatusRouter = Router()

const DAY = 86_400_000
type Tone = 'ok' | 'info' | 'warn' | 'danger'
type Reason = { tone: Tone; text: string }
type Item = { kind: string; title: string; detail: string; tone: Tone; link: string | null }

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
  const c = customer
  const v = verbFor(c)
  const now = Date.now()
  const plan = await planOf(c)
  const [view, activity, progress, thread, meetings, tickets, follow, responses, unseenFiles] = await Promise.all([
    plan ? planView(c, plan).catch(() => null) : null,
    lastActivity(c),
    lastProgress(c),
    AdiThread.findOne({ customerId: c._id }),
    AdiMeeting.find({ customerId: c._id }).sort({ at: -1 }).limit(6),
    AdiTicket.find({ customerId: c._id, status: 'open' }).sort({ createdAt: -1 }).limit(10),
    FollowTask.find({ customerId: c._id, status: { $ne: 'done' } }).limit(40),
    WorksheetResponse.find({ customerId: c._id, 'human.status': { $in: ['requested', 'returned'] } }).select('taskId human submittedAt attempts updatedAt'),
    Submission.countDocuments({ customerId: c._id, status: 'ready', seenAt: null }),
  ])
  const unanswered = thread?.introducedAt
    ? await AdiMessage.countDocuments({ customerId: c._id, role: 'adi', at: { $gt: thread.lastHeardAt ?? thread.introducedAt } })
    : 0

  const reasons: Reason[] = []
  const customerTodo: Item[] = []
  const teamTodo: Item[] = []
  const tasks = view ? view.chapters.flatMap((ch) => ch.tasks.map((t) => ({ ...t, chapterId: ch.id, chapterTitle: ch.title, locked: ch.state === 'locked' }))) : []
  const titleOf = new Map(tasks.map((t) => [t.id, t.title]))

  // ---------- Risk: the reasons, the worst first ----------

  if (!c.active) reasons.push({ tone: 'info', text: 'החשבון כבוי: הלקוח לא יכול להיכנס לאפליקציה.' })
  if (!plan) reasons.push({ tone: 'warn', text: 'לא שויכה תוכנית, ולכן אין לו מה לעשות באפליקציה.' })

  const sinceJoin = daysSince(c.planAssignedAt ?? c.createdAt, now) ?? 0
  const idle = daysSince(activity, now) ?? 0
  if (!c.lastLoginAt) {
    reasons.push({ tone: sinceJoin >= 3 ? 'danger' : 'warn', text: `עוד לא ${v('נכנס', 'נכנסה')} לאפליקציה (${v('נוסף', 'נוספה')} ${ago(sinceJoin)}).` })
  } else if (idle >= 14) {
    reasons.push({ tone: 'danger', text: `אין פעילות במערכת ${span(idle)}.` })
  } else if (idle >= 7) {
    reasons.push({ tone: 'warn', text: `אין פעילות במערכת ${span(idle)}.` })
  } else {
    reasons.push({ tone: 'ok', text: `${v('פעיל', 'פעילה')} במערכת ${ago(idle)}.` })
  }

  if (plan && c.lastLoginAt) {
    const still = daysSince(progress ?? c.planAssignedAt ?? c.createdAt, now) ?? 0
    const what = progress ? `לא ${v('התקדם', 'התקדמה')} במסלול ${span(still)}` : `עוד לא ${v('התחיל', 'התחילה')} את המסלול (${ago(still)} ${v('קיבל', 'קיבלה')} אותו)`
    if (still >= 21) reasons.push({ tone: 'danger', text: `${what}.` })
    else if (still >= 10) reasons.push({ tone: 'warn', text: `${what}.` })
    else if (progress) reasons.push({ tone: 'ok', text: `${v('התקדם', 'התקדמה')} במסלול ${ago(still)}.` })
  }

  if (thread?.status) {
    const adi = ADI[thread.status as AdiLevel]
    reasons.push({ tone: adi.tone, text: `הסטטוס של עדי: ${adi.label}${thread.statusReason ? `. ${quote(thread.statusReason, 160)}` : '.'}` })
  }
  if (unanswered >= 3) reasons.push({ tone: unanswered >= 5 ? 'danger' : 'warn', text: `לא ${v('ענה', 'ענתה', 'ענה/תה')} ל-${unanswered} הודעות של עדי בוואטסאפ.` })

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
  if (lateTasks.length) reasons.push({ tone: 'warn', text: lateTasks.length === 1 ? `משימה במסלול עברה את תאריך היעד: „${quote(lateTasks[0]!.title, 60)}”.` : `${lateTasks.length} משימות במסלול עברו את תאריך היעד.` })

  // A meeting task with a follow-up task is counted there (one task, not two).
  const meetingTasks = meetings.flatMap((m) => m.tasks.filter((t) => !t.doneAt && !t.followTaskId).map((t) => ({ meeting: m, text: t.text ?? '', late: Boolean(m.due && m.due.getTime() < now) })))
  const lateMeeting = meetingTasks.filter((t) => t.late)
  if (lateMeeting.length) reasons.push({ tone: 'warn', text: lateMeeting.length === 1 ? 'משימה אחת מהפגישה באיחור.' : `${lateMeeting.length} משימות מהפגישות באיחור.` })

  const blocks = (thread?.blocks ?? []).filter((b) => !b.resolvedAt)
  if (blocks.length) reasons.push({ tone: 'warn', text: blocks.length === 1 ? `${v('תקוע', 'תקועה')} במשימה אחת (עדי בירר למה, ראו למטה).` : `${v('תקוע', 'תקועה')} ב-${blocks.length} משימות (עדי בירר למה, ראו למטה).` })

  const recentDone = c.taskProgress.filter((p) => p.completedAt && now - p.completedAt.getTime() < 14 * DAY && titleOf.has(p.taskId.toString())).length
  if (recentDone) reasons.push({ tone: 'ok', text: recentDone === 1 ? `${v('השלים', 'השלימה')} משימה אחת בשבועיים האחרונים.` : `${v('השלים', 'השלימה')} ${recentDone} משימות בשבועיים האחרונים.` })

  reasons.sort((a, b) => TONE_ORDER[a.tone] - TONE_ORDER[b.tone])
  const level = reasons.some((r) => r.tone === 'danger') ? 'high' : reasons.some((r) => r.tone === 'warn') ? 'watch' : 'ok'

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
    })
  }
  for (const t of sortFollowTasks(openFollow).slice(0, 5)) {
    const late = t.dueAt && t.dueAt.getTime() < now ? daysSince(t.dueAt, now) : null
    customerTodo.push({
      kind: 'follow',
      title: t.title,
      detail: [
        t.source === 'meeting' ? `מ${t.sourceTitle || 'פגישה'}` : 'משימת המשך',
        t.status === 'returned' ? 'החזרתם לתיקון' : '',
        t.priority === 'high' ? 'דחוף' : '',
        late !== null ? `באיחור של ${span(Math.max(1, late))}` : t.dueAt ? `עד ${dayMonth(t.dueAt)}` : '',
      ]
        .filter(Boolean)
        .join(' · '),
      tone: late !== null ? 'danger' : t.status === 'returned' || t.priority === 'high' ? 'warn' : 'info',
      link: '#follow',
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
    })
  }
  for (const t of follow.filter((t) => t.status === 'submitted')) {
    const at = daysSince(t.submittedAt, now) ?? 0
    teamTodo.push({ kind: 'handin', title: `לאשר או להחזיר: „${t.title}”`, detail: `${v('הגיש', 'הגישה')} ${ago(at)}`, tone: at >= 3 ? 'danger' : 'warn', link: '#follow' })
  }
  for (const t of tickets) {
    const at = daysSince(t.createdAt, now) ?? 0
    teamTodo.push({ kind: 'ticket', title: `${TICKET[t.kind] ?? 'פנייה'}: ${quote(t.text, 140)}`, detail: `עדי פתחה ${ago(at)}`, tone: RISKY_TICKETS.has(t.kind) ? 'danger' : 'warn', link: '/admin/adi' })
  }
  if (unseenFiles) teamTodo.push({ kind: 'files', title: unseenFiles === 1 ? 'קובץ חדש שעוד לא נפתח' : `${unseenFiles} קבצים חדשים שעוד לא נפתחו`, detail: 'ברשימת המשימות וההגשות למטה', tone: 'info', link: '#tasks' })
  const next = thread?.nextMeetingAt && thread.nextMeetingAt.getTime() > now - 2 * 3_600_000 ? thread.nextMeetingAt : null
  if (next) {
    teamTodo.push({ kind: 'meeting', title: `פגישה עם ${WITH[thread?.nextMeetingWith ?? ''] ?? 'ירין ואורן'}`, detail: `${dayMonth(next)} בשעה ${clock(next)}`, tone: 'info', link: '#adi' })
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

  res.json({
    status: {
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
      customerTodo: customerTodo.slice(0, 9),
      teamTodo: teamTodo.slice(0, 8),
    },
  })
})
