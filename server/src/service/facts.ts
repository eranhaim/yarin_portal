import { Types } from 'mongoose'
import { planOfCustomer } from '../adi/context.ts'
import { adiSettings } from '../adi/settings.ts'
import { israelDay } from '../game/crm.ts'
import { AdiMessage, AdiThread, AdiTicket } from '../models/Adi.ts'
import { CrmLead, OtherIncome } from '../models/Business.ts'
import { ChatMessage } from '../models/Chat.ts'
import { Complaint, kindOf } from '../models/Complaint.ts'
import { Customer, type CustomerDoc } from '../models/Customer.ts'
import { FollowTask } from '../models/FollowTask.ts'
import { BusinessReport, CoachSession, getSetting, WatchProgress, WorksheetResponse, XpEvent } from '../models/Game.ts'
import { learnerTasks } from '../models/Plan.ts'
import { ServiceState, type ServiceStateDoc } from '../models/Service.ts'
import { dayRecords } from '../tasks/daily.ts'
import { weekNumbers, weekOf } from '../tasks/goal.ts'
import { tasksOverview } from '../tasks/overview.ts'
import { alarmOf, classify, needsTeam, saysAway, SERVICE_LABEL, type AwayRange, type ServiceFacts, type ServiceKind, type ServiceResult, type Signal } from './rules.ts'

// What the service centre knows about each customer, read from the records the portal already keeps.

const DAY = 86_400_000
const dayOf = (d: Date | null | undefined) => (d ? israelDay(new Date(d)) : null)
const latestDay = (dates: (Date | null | undefined)[]) => {
  const times = dates.map((d) => (d ? new Date(d).getTime() : 0)).filter((t) => t > 0)
  return times.length ? dayOf(new Date(Math.max(...times))) : null
}
const at = (doc: unknown, field: 'updatedAt' | 'createdAt' | 'submittedAt' = 'updatedAt') => (doc as Record<string, Date | undefined> | null)?.[field] ?? null

/** The coach responsible for the customer (wave 2B adds Customer.coachId); null: all the admins. */
export function coachIdOf(c: CustomerDoc): string | null {
  const raw = (c.toObject() as { coachId?: unknown }).coachId
  return raw ? String(raw) : null
}

/** "Waiting on us" (wave 2B adds it to the verdicts): here, from the one task list, with the works that wait for a personal check. */
function waitingOnTeam(overview: Awaited<ReturnType<typeof tasksOverview>> | null, requested: number): number {
  return Math.max(overview?.counts.waiting ?? 0, requested)
}

export type CustomerService = { c: CustomerDoc; facts: ServiceFacts; result: ServiceResult; coachId: string; state: ServiceStateDoc | null }

export async function customerService(c: CustomerDoc, state: ServiceStateDoc | null, now = new Date()): Promise<CustomerService> {
  const id = c._id
  const since14 = new Date(now.getTime() - 14 * DAY)
  const since3 = new Date(now.getTime() - 3 * DAY)
  const since7 = new Date(now.getTime() - 7 * DAY)
  const plan = await planOfCustomer(c)
  const [overview, records, xp, works, follow, coach, report, lead, income, thread, chat, lessons14, leads14, income14, stuck, requested, adiSaid, chats, complaints, tickets, techTickets] = await Promise.all([
    tasksOverview(c, plan).catch(() => null),
    dayRecords(id, 7),
    XpEvent.findOne({ customerId: id }).sort({ createdAt: -1 }).select('createdAt').lean(),
    WorksheetResponse.findOne({ customerId: id }).sort({ updatedAt: -1 }).select('updatedAt').lean(),
    FollowTask.findOne({ customerId: id, submittedAt: { $ne: null } }).sort({ submittedAt: -1 }).select('submittedAt').lean(),
    CoachSession.findOne({ customerId: id }).sort({ updatedAt: -1 }).select('updatedAt').lean(),
    BusinessReport.findOne({ customerId: id }).sort({ updatedAt: -1 }).select('updatedAt').lean(),
    CrmLead.findOne({ customerId: id }).sort({ updatedAt: -1 }).select('updatedAt').lean(),
    OtherIncome.findOne({ customerId: id }).sort({ createdAt: -1 }).select('createdAt').lean(),
    AdiThread.findOne({ customerId: id }).select('lastHeardAt lastInboundAt blocks').lean(),
    ChatMessage.findOne({ authorKind: 'customer', authorId: String(id) }).sort({ _id: -1 }).select('_id').lean(),
    WatchProgress.countDocuments({ customerId: id, doneAt: { $gte: since14 } }),
    CrmLead.countDocuments({ customerId: id, updatedAt: { $gte: since14 } }),
    OtherIncome.countDocuments({ customerId: id, createdAt: { $gte: since14 } }),
    WorksheetResponse.find({ customerId: id, 'stuck.at': { $gte: since14 }, 'human.status': { $ne: 'approved' } }).select('taskId').limit(3).lean(),
    WorksheetResponse.countDocuments({ customerId: id, 'human.status': 'requested' }),
    AdiMessage.find({ customerId: id, role: 'customer', at: { $gte: since7 } }).sort({ at: -1 }).select('text at').limit(40).lean(),
    ChatMessage.find({ authorKind: 'customer', authorId: String(id), _id: { $gte: Types.ObjectId.createFromTime(Math.floor(since3.getTime() / 1000)) } }).select('text').limit(40).lean(),
    Complaint.find({ side: 'customer', customerId: id, createdAt: { $gte: since14 } }).select('text kind status createdAt').limit(20).lean(),
    AdiTicket.find({ customerId: id, kind: { $in: ['leave', 'negative'] }, status: 'open', createdAt: { $gte: since3 } }).select('kind text createdAt').lean(),
    AdiTicket.find({ customerId: id, kind: 'technical', status: 'open' }).select('text').limit(3).lean(),
  ])
  const today = israelDay(now)

  // Real execution: a task, a work, a practice, a hand-in, the CRM, income, or a task of the day plan marked done.
  const doneDays = records.filter((r) => r.done > 0).map((r) => r.day)
  const lastExecDay =
    [
      latestDay([
        ...c.taskProgress.map((p) => p.completedAt),
        at(xp, 'createdAt'),
        at(works),
        at(follow, 'submittedAt'),
        at(coach),
        at(report),
        at(lead),
        at(income, 'createdAt'),
      ]),
      ...doneDays,
    ]
      .filter((d): d is string => Boolean(d))
      .sort()
      .at(-1) ?? null
  const lastHeardDay = latestDay([thread?.lastHeardAt, thread?.lastInboundAt, chat ? (chat._id as Types.ObjectId).getTimestamp() : null, c.lastLoginAt])

  // The days of the program: a vacation the team marked, and the customer's own word that they are away.
  const away: AwayRange[] = (state?.away ?? []).map((a) => ({ from: a.from, to: a.to }))
  const awayMessage = adiSaid.find((m) => saysAway(m.text))

  // Alarm words in the last 3 days: Adi's chat, the community chat, the reports, and Adi's own alarm tickets.
  const signals: Signal[] = []
  for (const m of adiSaid) {
    const alarm = m.at >= since3 ? alarmOf(m.text) : null
    if (alarm) signals.push({ key: `adi:${String(m._id)}`, alarm, source: 'adi', text: m.text, at: m.at })
  }
  for (const m of chats) {
    const alarm = alarmOf(m.text ?? '')
    if (alarm) signals.push({ key: `chat:${String(m._id)}`, alarm, source: 'chat', text: m.text ?? '', at: (m._id as Types.ObjectId).getTimestamp() })
  }
  for (const r of complaints) {
    const alarm = r.createdAt && r.createdAt >= since3 ? alarmOf(r.text) : null
    if (alarm) signals.push({ key: `complaint:${String(r._id)}`, alarm, source: 'complaint', text: r.text, at: r.createdAt })
  }
  for (const t of tickets) signals.push({ key: `ticket:${String(t._id)}`, alarm: t.kind === 'leave' ? 'leave' : 'frustration', source: 'ticket', text: t.text, at: t.createdAt })

  const titles = plan ? new Map(learnerTasks(plan, c).map((t) => [t._id.toString(), t.title])) : new Map<string, string>()
  const techOpen = [
    ...techTickets.map((t) => t.text),
    ...complaints.filter((r) => kindOf(r) === 'bug' && ['open', 'in_progress', 'needs_human'].includes(r.status ?? 'open')).map((r) => r.text),
  ]
  const open = overview?.tasks.filter((t) => t.state === 'todo' || t.state === 'fix') ?? []
  const businessDone = overview?.done.filter((d) => d.group === 'business').length ?? 0

  // The sales of the last 14 days: this week and the week before.
  const week = weekOf(today)
  const before = weekOf(new Date(new Date(`${week.from}T12:00:00Z`).getTime() - 7 * DAY).toISOString().slice(0, 10))
  const [w1, w2] = await Promise.all([weekNumbers(id, week), weekNumbers(id, before)])
  const sum = (a: number | null, b: number | null) => (a === null && b === null ? null : (a ?? 0) + (b ?? 0))

  const facts: ServiceFacts = {
    today,
    lastExecDay,
    lastHeardDay,
    startDay: dayOf(c.planAssignedAt ?? c.createdAt) ?? today,
    away,
    openTodo: open.length,
    waitingTeam: waitingOnTeam(overview, requested),
    nextTask: open[0]?.title ?? null,
    stuckPicks: records[0]?.stuck ?? [],
    stuckWorks: stuck.map((w) => titles.get(String(w.taskId)) ?? 'עבודה'),
    blocks: ((thread?.blocks ?? []) as { task?: string; reason?: string; resolvedAt?: Date | null }[]).filter((b) => !b.resolvedAt).map((b) => ({ task: b.task ?? '', reason: b.reason ?? 'other' })),
    techOpen,
    calls14: sum(w1.calls, w2.calls),
    deals14: sum(w1.deals, w2.deals),
    lessons14,
    business14: leads14 + income14 + businessDone,
    signals,
    awayHint: awayMessage ? awayMessage.text.slice(0, 120) : null,
  }
  return { c, facts, result: classify(facts), coachId: coachIdOf(c) ?? '', state }
}

// ---------- The screen ----------

export type ServiceRow = {
  id: string
  name: string
  kind: ServiceKind
  label: string
  step: number
  tone: ServiceResult['tone']
  reason: string
  advice: string
  idleDays: number
  urgent: boolean
  learningOnly: boolean
  /** The last step that the system or Adi took, in words. */
  last: { at: Date; text: string } | null
  away: { from: string; to: string; note: string }[]
}

export type ServiceSnapshot = {
  builtAt: number
  week: { from: string; to: string }
  tiles: { income: number; closed: number; active: number; outreach: number; needYou: number }
  rows: ServiceRow[]
  adi: ServiceRow[]
  waiting: ServiceRow[]
  learning: ServiceRow[]
  fine: number
  solved: { id: string; name: string; what: string; by: 'adi' | 'system' | 'self'; at: Date }[]
  adiAnswered: number
  modes: { serviceRemind: string; serviceAdapt: string; alerts: ServiceAlertMode }
}

export type ServiceAlertMode = 'rehearsal' | 'live'
/** The WhatsApp side of the service alerts to the team: a rehearsal (only the automation log and the bell) until Yarin turns it on. */
export async function serviceAlertMode(): Promise<ServiceAlertMode> {
  const v = await getSetting<{ alerts?: string }>('service', {})
  return v.alerts === 'live' ? 'live' : 'rehearsal'
}

const TONE_ORDER = { danger: 0, warn: 1, info: 2, ok: 3 } as const

function rowOf(x: CustomerService): ServiceRow {
  const last = x.state?.steps?.at(-1)
  return {
    id: x.c.id as string,
    name: x.c.name,
    kind: x.result.kind,
    label: x.result.learningOnly && x.result.kind === 'fine' ? 'לומד בלי עשייה' : SERVICE_LABEL[x.result.kind],
    step: x.result.step,
    tone: x.result.tone,
    reason: x.result.reason,
    advice: x.result.advice,
    idleDays: x.result.idleDays,
    urgent: x.result.urgent,
    learningOnly: x.result.learningOnly,
    last: last?.text ? { at: last.at, text: last.text } : null,
    away: (x.state?.away ?? []).filter((a) => a.to >= x.facts.today).map((a) => ({ from: a.from, to: a.to, note: a.note ?? '' })),
  }
}

/** Customers checked at the same time: each check runs about 25 small queries. */
const BATCH = 12

/** All the active customers, a few at a time. */
export async function allServices(now = new Date()): Promise<CustomerService[]> {
  const customers = await Customer.find({ active: true })
  const states = new Map((await ServiceState.find({ customerId: { $in: customers.map((c) => c._id) } })).map((s) => [String(s.customerId), s]))
  const out: CustomerService[] = []
  for (let i = 0; i < customers.length; i += BATCH) {
    const batch = await Promise.all(
      customers.slice(i, i + BATCH).map((c) =>
        customerService(c, states.get(String(c._id)) ?? null, now).catch((err) => {
          console.error(`service ${c.id}`, err instanceof Error ? err.message : err)
          return null
        }),
      ),
    )
    for (const x of batch) if (x) out.push(x)
  }
  return out
}

let cached: ServiceSnapshot | null = null

export function invalidateService(): void {
  cached = null
}

export async function serviceSnapshot(fresh = false): Promise<ServiceSnapshot> {
  if (!fresh && cached && Date.now() - cached.builtAt < 5 * 60_000) return cached
  const now = new Date()
  const all = await allServices(now)
  const week = weekOf(israelDay(now))
  const numbers = await Promise.all(all.map((x) => weekNumbers(x.c._id, week)))
  const byTone = (a: ServiceRow, b: ServiceRow) => Number(b.urgent) - Number(a.urgent) || TONE_ORDER[a.tone] - TONE_ORDER[b.tone] || b.step - a.step || b.idleDays - a.idleDays
  const team = all.filter((x) => needsTeam(x.result))
  const rows = team.map(rowOf).sort(byTone)
  const adi = all.filter((x) => !needsTeam(x.result) && x.result.step >= 1 && x.result.kind !== 'waitingTeam').map(rowOf).sort(byTone)
  const waiting = all.filter((x) => x.result.kind === 'waitingTeam').map(rowOf)
  const learning = all.filter((x) => x.result.learningOnly).map(rowOf)
  const fine = all.length - rows.length - adi.length - waiting.length

  const solvedSince = now.getTime() - 14 * DAY
  const solved = all
    .flatMap((x) =>
      (x.state?.solved ?? [])
        .filter((s) => s.by && s.by !== 'team' && s.at && new Date(s.at).getTime() >= solvedSince)
        .map((s) => ({ id: x.c.id as string, name: x.c.name, what: s.what ?? '', by: s.by as 'adi' | 'system' | 'self', at: s.at })),
    )
    .sort((a, b) => b.at.getTime() - a.at.getTime())
  const [adiAnswered, s, alerts] = await Promise.all([
    AdiMessage.countDocuments({ role: 'adi', kind: 'reply', at: { $gte: new Date(now.getTime() - 7 * DAY) } }),
    adiSettings(),
    serviceAlertMode(),
  ])

  cached = {
    builtAt: now.getTime(),
    week,
    tiles: {
      income: numbers.reduce((t, n) => t + (n.income ?? 0), 0),
      closed: numbers.filter((n) => (n.deals ?? 0) > 0).length,
      active: all.length,
      outreach: numbers.reduce((t, n) => t + (n.leads ?? 0) + (n.followUps ?? 0) + (n.calls ?? 0), 0),
      needYou: rows.length,
    },
    rows,
    adi,
    waiting,
    learning,
    fine: Math.max(0, fine),
    solved,
    adiAnswered,
    modes: { serviceRemind: s.modes.serviceRemind, serviceAdapt: s.modes.serviceAdapt, alerts },
  }
  return cached
}
