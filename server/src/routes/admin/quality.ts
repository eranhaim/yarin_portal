import { Router } from 'express'
import { isValidObjectId, type Types } from 'mongoose'
import { z } from 'zod'
import { adminOf } from '../../auth/admin.ts'
import { TRACKS, trackLabel } from '../../game/tracks.ts'
import { parseBody } from '../../http.ts'
import { ActionLog } from '../../models/ActionLog.ts'
import { AdiMeeting, AdiMessage, AdiReport, AdiTicket } from '../../models/Adi.ts'
import { Admin } from '../../models/Admin.ts'
import { Customer } from '../../models/Customer.ts'
import { FollowTask } from '../../models/FollowTask.ts'
import { BusinessReport, getSetting, putSetting, WorksheetResponse } from '../../models/Game.ts'
import { Plan, progressSummary, type PlanDoc } from '../../models/Plan.ts'
import { israelTime } from '../../whatsapp/notify.ts'

// The management report of the service (PDF task 62): how well and how fast the team and Adi serve the participants,
// how much time Yarin and Oran put into the service and where it goes, and how the participants progress, with the
// learning apart from the real business results. A number that is not known is null (the page shows "אין נתונים"),
// never 0. Business numbers that the participant reported stay "self-reported" until Yarin or Oran mark them as
// checked; a change by the participant clears the mark.

export const qualityRouter = Router()

const DAY = 86_400_000
const HOUR = 3_600_000
const PERIODS = [30, 90, 180, 365] as const

type Person = 'yarin' | 'oren' | 'other'
const PEOPLE: { key: Person; label: string }[] = [
  { key: 'yarin', label: 'ירין' },
  { key: 'oren', label: 'אורן' },
  { key: 'other', label: 'אחרים' },
]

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

/** The minutes that one action of the team takes, on average. Yarin can change them on the page. */
export const DEFAULT_MINUTES = { work: 15, handIn: 8, meeting: 45, ticket: 10, message: 3 }
export type ServiceMinutes = typeof DEFAULT_MINUTES
const MINUTES_KEY = 'serviceMinutes'
const ACTIONS: { key: keyof ServiceMinutes; label: string }[] = [
  { key: 'work', label: 'בדיקת עבודות' },
  { key: 'handIn', label: 'משוב על משימות המשך' },
  { key: 'meeting', label: 'פגישות וסיכומים' },
  { key: 'ticket', label: 'טיפול בפניות לצוות' },
  { key: 'message', label: 'הודעות ידניות למשתתפים' },
]

async function serviceMinutes(): Promise<ServiceMinutes> {
  const saved = await getSetting<Partial<ServiceMinutes> | null>(MINUTES_KEY, null)
  const out = { ...DEFAULT_MINUTES }
  for (const key of Object.keys(out) as (keyof ServiceMinutes)[]) {
    const v = saved?.[key]
    if (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 240) out[key] = v
  }
  return out
}

const median = (values: number[]): number | null => {
  if (values.length === 0) return null
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2
}
const round1 = (n: number | null) => (n === null ? null : Math.round(n * 10) / 10)
const share = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 1000) / 10 : null)
const dayOf = (d: Date) => israelTime(d).date
const currentMonth = () => israelTime(new Date()).month

const query = z.object({
  days: z.coerce
    .number()
    .refine((n) => (PERIODS as readonly number[]).includes(n))
    .default(30),
  track: z.string().max(40).default(''),
  customerId: z.string().max(40).default(''),
})

qualityRouter.get('/quality', async (req, res) => {
  const parsed = query.safeParse(req.query)
  if (!parsed.success) {
    res.status(400).json({ error: 'סינון לא תקין' })
    return
  }
  const { days, track } = parsed.data
  const customerId = isValidObjectId(parsed.data.customerId) ? parsed.data.customerId : ''
  const now = new Date()
  const from = new Date(now.getTime() - days * DAY)

  // Which participants the report covers: all of them, one route, or one participant.
  let ids: Types.ObjectId[] | null = null
  if (track || customerId) {
    const scoped = await Customer.find({ ...(track ? { track } : {}), ...(customerId ? { _id: customerId } : {}) }).select('_id')
    ids = scoped.map((c) => c._id)
  }
  const cf = ids ? { customerId: { $in: ids } } : {}

  const [minutes, admins, dueTasks, handInTasks, waitingHandIns, checked, waitingWorks, ticketsOpened, ticketsDone, openTickets, messages, reports, meetings, held, customers] =
    await Promise.all([
      serviceMinutes(),
      Admin.find().select('name team').lean(),
      FollowTask.find({ ...cf, dueAt: { $gte: from, $lte: now } }).select('customerId dueAt status doneAt').lean(),
      FollowTask.find({ ...cf, 'handIns.feedbackAt': { $gte: from } }).select('handIns.at handIns.feedbackAt handIns.feedbackBy').lean(),
      FollowTask.find({ ...cf, status: 'submitted' }).select('submittedAt').lean(),
      WorksheetResponse.find({ ...cf, 'human.at': { $gte: from }, 'human.status': { $in: ['approved', 'returned'] } })
        .select('human.at human.by human.status attempts.submittedAt submittedAt draft.verdict')
        .lean(),
      WorksheetResponse.find({ ...cf, submittedAt: { $ne: null }, 'human.status': 'requested' }).select('submittedAt').lean(),
      AdiTicket.find({ ...cf, createdAt: { $gte: from } }).select('customerId kind createdAt').lean(),
      AdiTicket.find({ ...cf, status: 'done', doneAt: { $gte: from } }).select('createdAt doneAt doneBy').lean(),
      AdiTicket.countDocuments({ ...cf, status: 'open' }),
      AdiMessage.find({ ...cf, at: { $gte: from } }).select('customerId role kind by at').sort({ at: 1 }).lean(),
      AdiReport.find({ ...cf, createdAt: { $gte: from }, satisfaction: { $ne: null } }).select('satisfaction').lean(),
      AdiMeeting.find({ ...cf, at: { $gte: from, $lte: now } }).select('at with').lean(),
      ActionLog.countDocuments({ kind: 'adiHeld', at: { $gte: from }, ...(ids ? { customerId: { $in: ids } } : {}) }),
      Customer.find({ active: true, ...(ids ? { _id: { $in: ids } } : {}) }).sort({ name: 1 }),
    ])

  // ---------- Who did it ----------
  const teamByName = new Map(admins.filter((a) => a.team).map((a) => [a.name.trim(), a.team as Person]))
  const personOf = (name: string | null | undefined): Person => {
    const n = (name ?? '').trim()
    const team = teamByName.get(n)
    if (team === 'yarin' || team === 'oren') return team
    if (n.includes('ירין')) return 'yarin'
    if (n.includes('אורן')) return 'oren'
    return 'other'
  }

  // ---------- Tasks: done on time ----------
  let onTime = 0
  let late = 0
  let overdueOpen = 0
  for (const t of dueTasks) {
    if (!t.dueAt) continue
    if (t.status === 'done' && t.doneAt) {
      if (dayOf(t.doneAt) <= dayOf(t.dueAt)) onTime++
      else late++
    } else overdueOpen++
  }

  // ---------- Checks of works and of follow-up hand-ins ----------
  const events: { key: keyof ServiceMinutes; person: Person; at: Date }[] = []
  const workHours: number[] = []
  let aiDrafts = 0
  let aiChanged = 0
  for (const w of checked) {
    const at = w.human?.at
    if (!at) continue
    events.push({ key: 'work', person: personOf(w.human?.by), at })
    // The version that was checked: the newest one handed in before the check.
    const sent = (w.attempts ?? [])
      .map((a) => a.submittedAt)
      .filter((d): d is Date => Boolean(d) && d!.getTime() <= at.getTime())
      .sort((a, b) => b.getTime() - a.getTime())[0] ?? (w.submittedAt && w.submittedAt <= at ? w.submittedAt : null)
    if (sent) workHours.push((at.getTime() - sent.getTime()) / HOUR)
    if (w.draft?.verdict) {
      aiDrafts++
      const human = w.human?.status === 'approved' ? 'approve' : 'return'
      if (human !== w.draft.verdict) aiChanged++
    }
  }
  const handInHours: number[] = []
  for (const t of handInTasks) {
    for (const h of t.handIns ?? []) {
      if (!h.feedbackAt || h.feedbackAt < from) continue
      events.push({ key: 'handIn', person: personOf(h.feedbackBy), at: h.feedbackAt })
      if (h.at && h.feedbackAt >= h.at) handInHours.push((h.feedbackAt.getTime() - h.at.getTime()) / HOUR)
    }
  }
  const oldest = [...waitingWorks.map((w) => w.submittedAt), ...waitingHandIns.map((t) => t.submittedAt)]
    .filter((d): d is Date => Boolean(d))
    .reduce<Date | null>((min, d) => (!min || d < min ? d : min), null)

  // ---------- Tickets for the team ----------
  const ticketHours: number[] = []
  for (const t of ticketsDone) {
    if (t.doneAt) events.push({ key: 'ticket', person: personOf(t.doneBy), at: t.doneAt })
    if (t.doneAt && t.createdAt) ticketHours.push((t.doneAt.getTime() - t.createdAt.getTime()) / HOUR)
  }
  const kindCount = new Map<string, number>()
  for (const t of ticketsOpened) if (t.kind !== 'win') kindCount.set(t.kind, (kindCount.get(t.kind) ?? 0) + 1)
  const byKind = [...kindCount].map(([kind, count]) => ({ kind, label: TICKET[kind] ?? kind, count })).sort((a, b) => b.count - a.count)

  // ---------- Conversations: reply time, and what Adi solved without the team ----------
  // An inquiry is a day on which a participant wrote to Adi. It needed a person when, on that day, the team wrote to
  // the participant by hand or Adi opened a ticket for the team (a ticket about a success does not count).
  const inquiryDays = new Set<string>()
  const humanDays = new Set<string>()
  const replyMinutes: number[] = []
  const waitingSince = new Map<string, Date>()
  for (const m of messages) {
    const cid = m.customerId.toString()
    const key = `${cid}|${dayOf(m.at)}`
    if (m.role === 'customer') {
      inquiryDays.add(key)
      if (!waitingSince.has(cid)) waitingSince.set(cid, m.at)
      continue
    }
    if (m.role === 'team') {
      humanDays.add(key)
      events.push({ key: 'message', person: personOf(m.by), at: m.at })
    }
    const since = waitingSince.get(cid)
    if (since && (m.role === 'team' || m.kind === 'reply')) {
      replyMinutes.push((m.at.getTime() - since.getTime()) / 60_000)
      waitingSince.delete(cid)
    }
  }
  for (const t of ticketsOpened) if (t.kind !== 'win' && t.createdAt) humanDays.add(`${t.customerId.toString()}|${dayOf(t.createdAt)}`)
  const neededPerson = [...inquiryDays].filter((k) => humanDays.has(k)).length

  // ---------- Meetings ----------
  for (const m of meetings) {
    if (m.with === 'yarin' || m.with === 'both') events.push({ key: 'meeting', person: 'yarin', at: m.at })
    if (m.with === 'oren' || m.with === 'both') events.push({ key: 'meeting', person: 'oren', at: m.at })
  }

  // ---------- Team time (an estimate: actions × minutes) ----------
  const actions = ACTIONS.map(({ key, label }) => {
    const own = events.filter((e) => e.key === key)
    const byPerson = Object.fromEntries(PEOPLE.map((p) => [p.key, own.filter((e) => e.person === p.key).length * minutes[key]])) as Record<Person, number>
    return { key, label, count: own.length, minutes: own.length * minutes[key], byPerson }
  }).sort((a, b) => b.minutes - a.minutes)
  const totalMinutes = actions.reduce((sum, a) => sum + a.minutes, 0)
  const people = PEOPLE.map((p) => ({ ...p, minutes: actions.reduce((sum, a) => sum + a.byPerson[p.key], 0) }))
  // Weeks for up to three months, otherwise months (of 30 days), counted back from today.
  const bucket = days <= 90 ? 7 : 30
  const buckets = Math.ceil(days / bucket)
  const series = Array.from({ length: buckets }, (_, i) => {
    const start = new Date(now.getTime() - (buckets - i) * bucket * DAY)
    const [, m, d] = dayOf(start < from ? from : start).split('-')
    return { label: `${Number(d)}.${Number(m)}`, minutes: 0 }
  })
  for (const e of events) {
    const back = Math.floor((now.getTime() - e.at.getTime()) / (bucket * DAY))
    const i = buckets - 1 - back
    if (i >= 0 && i < buckets) series[i]!.minutes += minutes[e.key]
  }

  // ---------- Participants: learning apart from the business ----------
  const planIds = [...new Set(customers.flatMap((c) => (c.planId ? [c.planId.toString()] : [])))]
  const [plans, allReports] = await Promise.all([
    Plan.find({ _id: { $in: planIds } }),
    BusinessReport.find({ customerId: { $in: customers.map((c) => c._id) } }).sort({ month: 1 }).lean(),
  ])
  const planById = new Map<string, PlanDoc>(plans.map((p) => [p.id as string, p]))
  const reportsOf = new Map<string, typeof allReports>()
  for (const r of allReports) reportsOf.set(r.customerId.toString(), [...(reportsOf.get(r.customerId.toString()) ?? []), r])
  const dueOf = new Map<string, { due: number; onTime: number }>()
  for (const t of dueTasks) {
    const cid = t.customerId.toString()
    const row = dueOf.get(cid) ?? { due: 0, onTime: 0 }
    row.due++
    if (t.status === 'done' && t.doneAt && t.dueAt && dayOf(t.doneAt) <= dayOf(t.dueAt)) row.onTime++
    dueOf.set(cid, row)
  }
  const thisMonth = currentMonth()

  type Report = (typeof allReports)[number]
  const point = (r: Report | null) =>
    r
      ? {
          id: r._id.toString(),
          month: r.month,
          baseline: Boolean(r.baseline),
          partial: r.month === thisMonth,
          verified: r.verifiedAt ? { at: r.verifiedAt, by: r.verifiedBy ?? '' } : null,
          fromSheet: (r.sheet ?? []).length > 0,
        }
      : null
  const numbers = (r: Report | null) => ({
    revenue: r ? r.amount : null,
    profit: r && r.expenses !== null && r.expenses !== undefined ? r.amount - r.expenses : null,
    leads: r?.leads ?? null,
    calls: r?.calls ?? null,
    deals: r?.deals ?? null,
  })

  const rows = customers.map((c) => {
    const cid = c._id.toString()
    const plan = c.planId ? planById.get(c.planId.toString()) : undefined
    const summary = plan ? progressSummary(plan, c) : null
    const inPeriod = (c.taskProgress ?? []).filter((p) => p.completedAt && p.completedAt >= from).length
    const list = reportsOf.get(cid) ?? []
    const start = list.find((r) => r.baseline) ?? list[0] ?? null
    // The newest full month after the start; this month only when there is nothing else (it is not over yet).
    const later = list.filter((r) => start && r.month > start.month && !r.baseline)
    const latest = later.filter((r) => r.month < thisMonth).at(-1) ?? later.at(-1) ?? null
    const due = dueOf.get(cid)
    return {
      id: cid,
      name: c.name,
      track: trackLabel(c.track),
      learning: {
        completed: summary ? summary.completed : null,
        total: summary ? summary.total : null,
        inPeriod,
        due: due?.due ?? 0,
        onTime: due?.onTime ?? 0,
      },
      business: { start: point(start), latest: point(latest), from: numbers(start), now: numbers(latest) },
    }
  })

  const withBoth = rows.filter((r) => r.business.start && r.business.latest)
  const revenueUp = withBoth.filter((r) => (r.business.now.revenue ?? 0) > (r.business.from.revenue ?? 0)).length
  const actionKnown = withBoth.filter((r) => (['leads', 'calls', 'deals'] as const).some((k) => r.business.from[k] !== null && r.business.now[k] !== null))
  const actionsUp = actionKnown.filter((r) => (['leads', 'calls', 'deals'] as const).some((k) => r.business.from[k] !== null && r.business.now[k] !== null && r.business.now[k]! > r.business.from[k]!)).length
  const verifiedCount = rows.filter((r) => r.business.latest?.verified).length
  const learned = rows.filter((r) => r.learning.inPeriod > 0).length

  const satisfaction = reports.map((r) => r.satisfaction).filter((n): n is number => typeof n === 'number')
  const weeks = days / 7

  res.json({
    period: { days, from, to: now, bucket: bucket === 7 ? 'week' : 'month' },
    tracks: TRACKS.map((t) => ({ key: t.key, label: t.label })),
    service: {
      tasks: { due: onTime + late + overdueOpen, onTime, late, overdueOpen, rate: share(onTime, onTime + late + overdueOpen) },
      works: { checked: checked.length, medianHours: round1(median(workHours)), aiDrafts, aiChanged, aiChangedRate: share(aiChanged, aiDrafts) },
      handIns: { answered: handInHours.length, medianHours: round1(median(handInHours)) },
      waiting: { works: waitingWorks.length, handIns: waitingHandIns.length, oldestHours: oldest ? round1((now.getTime() - oldest.getTime()) / HOUR) : null },
      tickets: { opened: ticketsOpened.filter((t) => t.kind !== 'win').length, wins: ticketsOpened.filter((t) => t.kind === 'win').length, done: ticketsDone.length, open: openTickets, medianHours: round1(median(ticketHours)), byKind },
      replies: { count: replyMinutes.length, medianMinutes: round1(median(replyMinutes)) },
      ai: { inquiries: inquiryDays.size, neededPerson, solved: inquiryDays.size - neededPerson, rate: share(inquiryDays.size - neededPerson, inquiryDays.size) },
      satisfaction: { average: satisfaction.length ? round1(satisfaction.reduce((a, b) => a + b, 0) / satisfaction.length) : null, reports: satisfaction.length, scale: 10 },
      held,
    },
    team: {
      minutes,
      totalMinutes,
      perCustomerWeek: customers.length > 0 && totalMinutes > 0 ? Math.round((totalMinutes / customers.length / weeks) * 10) / 10 : null,
      actions,
      people,
      series,
    },
    customers: {
      rows,
      summary: {
        count: rows.length,
        learned,
        revenue: { up: revenueUp, known: withBoth.length },
        actions: { up: actionsUp, known: actionKnown.length },
        missing: rows.length - withBoth.length,
        verified: verifiedCount,
      },
    },
  })
})

const minutesBody = z.object(
  Object.fromEntries(Object.keys(DEFAULT_MINUTES).map((k) => [k, z.number().int('מספר שלם').min(0).max(240, 'עד 240 דקות')])) as Record<keyof ServiceMinutes, z.ZodNumber>,
)

qualityRouter.put('/quality/minutes', async (req, res) => {
  const body = parseBody(minutesBody, req, res)
  if (!body) return
  await putSetting(MINUTES_KEY, body)
  res.json({ minutes: await serviceMinutes() })
})

// Yarin or Oran checked the numbers of a month (from a document, a bank statement, a conversation).
qualityRouter.patch('/quality/reports/:id/verify', async (req, res) => {
  const body = parseBody(z.object({ verified: z.boolean() }), req, res)
  if (!body) return
  const report = isValidObjectId(req.params.id) ? await BusinessReport.findById(req.params.id) : null
  if (!report) {
    res.status(404).json({ error: 'הדיווח לא נמצא' })
    return
  }
  report.verifiedAt = body.verified ? new Date() : null
  report.verifiedBy = body.verified ? adminOf(res).name : ''
  await report.save()
  res.json({ verified: report.verifiedAt ? { at: report.verifiedAt, by: report.verifiedBy } : null })
})
