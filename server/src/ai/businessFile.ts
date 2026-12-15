import { checkBefore } from '../game/compare.ts'
import { openAdvice } from '../game/verdict.ts'
import { answersAsText, type Worksheet, type WorksheetAnswers } from '../game/content.ts'
import { businessSummary, currentMonth, monthBefore } from '../game/business.ts'
import { crmMonths, israelDay } from '../game/crm.ts'
import { goalFor } from '../game/finance.ts'
import { profitFacts } from '../game/profitSources.ts'
import { Boost, boostLimits, BoostReview, boostSummary, nextReviewOn } from '../models/Boost.ts'
import { CRM_OPEN_STATUSES, CrmLead, FinanceSheet, SalesPlan, salesPlanNumbers } from '../models/Business.ts'
import { bottleneckLabel, diagnosisAsText, stageLabel, trackLabel, type DiagnosisAnswers } from '../game/tracks.ts'
import type { CustomerDoc } from '../models/Customer.ts'
import { FollowTask, sortFollowTasks } from '../models/FollowTask.ts'
import { BusinessReport, CoachMemory, Diagnosis, WorksheetResponse, type CoachPersona } from '../models/Game.ts'
import { HistoryItem } from '../models/HistoryItem.ts'
import { learnerTasks, levelState, Plan, type PlanDoc } from '../models/Plan.ts'
import { WorkPlan } from '../models/WorkPlan.ts'
import { privacySettings } from '../privacy.ts'
import { readinessText, salesReadiness } from '../tasks/readiness.ts'

// The "business file" (תיק העסק): everything the AI may know about one customer, in one text.
// It comes from what the customer told us: the diagnosis, the monthly numbers, the worksheets, what the
// coaches remember, and the history from before the portal that the team imported and let the AI read (task 70). The customer sees the same facts on their business page.

const MAX = 14_000
const shekels = (value: number | null) => (value === null ? 'unknown' : `₪${Math.round(value).toLocaleString('en-US')}`)
const percent = (value: number | null) => (value === null ? 'unknown' : `${Math.round(value * 100)}%`)

export async function businessFile(
  customer: CustomerDoc,
  options: {
    plan?: PlanDoc | null
    persona?: CoachPersona
    skipTaskId?: string
    /** Only for texts that the team alone reads: then the internal notes may come in (when that is allowed). */
    forTeam?: boolean
  } = {},
): Promise<string> {
  const plan = options.plan !== undefined ? options.plan : customer.planId ? await Plan.findById(customer.planId) : null
  // What the AI may read (PDF task 67): the team turns sources off on the permissions page.
  const { ai } = await privacySettings()
  // The coaches (PDF task 20) also see the personal tasks from Yarin and Oran, in their order, and their last feedback.
  const forCoach = Boolean(options.persona) && ai.works
  const weekAgo = israelDay(new Date(Date.now() - 7 * 86_400_000))
  const [diagnosis, reports, responses, memories, crm, sheet, openLeads, history, follow, week, boosts] = await Promise.all([
    Diagnosis.findOne({ customerId: customer._id, submittedAt: { $ne: null } }).sort({ submittedAt: -1 }),
    BusinessReport.find({ customerId: customer._id }).sort({ month: 1 }).limit(24),
    plan && ai.works ? WorksheetResponse.find({ customerId: customer._id, planId: plan._id, submittedAt: { $ne: null } }) : [],
    ai.coachMemory ? CoachMemory.find({ customerId: customer._id, ...(options.persona ? { persona: options.persona } : {}) }) : [],
    crmMonths(customer._id),
    ai.finance ? FinanceSheet.findOne({ customerId: customer._id }) : null,
    ai.crm
      ? CrmLead.aggregate<{ _id: string; n: number; value: number }>([
          { $match: { customerId: customer._id, status: { $in: CRM_OPEN_STATUSES } } },
          { $group: { _id: '$status', n: { $sum: 1 }, value: { $sum: { $ifNull: ['$value', 0] } } } },
        ])
      : [],
    ai.history ? HistoryItem.find({ customerId: customer._id, aiUse: true }).sort({ at: -1, createdAt: -1 }).limit(16) : [],
    forCoach ? FollowTask.find({ customerId: customer._id }).sort({ updatedAt: -1 }).limit(30) : [],
    // The work of the last 7 days in the CRM (Yarin: Adi compares the contacts and follow-ups with the tasks).
    ai.crm ? crmWeek(customer, weekAgo) : null,
    // Their paid boosts are marketing money: they follow the finance permission.
    ai.finance ? boostsFacts(customer) : null,
  ])

  const parts: string[] = [`Name: ${customer.name.split(' ')[0]}\nBusiness name: ${customer.company || 'not given'}`]
  if (customer.track) {
    parts.push(`Route: ${trackLabel(customer.track)}, stage: ${stageLabel(customer.stage)}, main bottleneck: ${bottleneckLabel(customer.bottleneck)}`)
  }
  if (diagnosis) parts.push(`## Opening diagnosis (${diagnosis.submittedAt!.toISOString().slice(0, 10)})\n${diagnosisAsText((diagnosis.answers ?? {}) as DiagnosisAnswers)}`)

  const business = businessSummary(reports, crm)
  if (business.history.length > 0) {
    const lines = business.history
      .slice(-4)
      .map(
        (h) =>
          `- ${h.month}${h.baseline ? ' (starting point)' : ''}: revenue ${shekels(h.revenue)}, profit ${shekels(h.profit)} (${percent(h.margin)}), leads ${h.leads ?? 'unknown'}, sales calls ${h.calls ?? 'unknown'}, new customers ${h.deals ?? 'unknown'}, leads to calls ${percent(h.leadToCall)}, calls to customers ${percent(h.callToDeal)}${h.fromCrm.length ? ` (${h.fromCrm.join(', ')} counted by their CRM)` : ''}`,
      )
    parts.push(`## Business numbers by month\n${lines.join('\n')}`)
  }

  // Their finance table: where the money goes, line by line, in the last three months.
  // Debt repayments are cash going out, not an expense: they are not part of the profit.
  const KIND_LABEL: Record<string, string> = { income: 'Income', fixed: 'Fixed expense', expense: 'Variable expense', debt: 'Debt repayment (cash flow, not profit)' }
  if (sheet && sheet.lines.length > 0) {
    const months = [monthBefore(monthBefore(currentMonth())), monthBefore(currentMonth()), currentMonth()]
    const lines = sheet.lines.flatMap((line) => {
      const values = months.map((m) => line.values?.get(m)).map((v) => (typeof v === 'number' ? shekels(v) : '-'))
      return values.every((v) => v === '-') ? [] : [`- ${KIND_LABEL[line.kind] ?? 'Expense'}: ${line.name || 'no name'}: ${values.join(' | ')}`]
    })
    if (lines.length) parts.push(`## Finance table (${months.join(' | ')})\n${lines.slice(0, 20).join('\n')}`)
  }
  if (sheet) {
    const goal = goalFor(sheet.goals ?? new Map(), currentMonth())
    const debts = sheet.debts.filter((d) => d.left > 0)
    const facts = [
      ...(goal ? [`Monthly income goal: ${shekels(goal)}`] : []),
      ...(debts.length
        ? [`Debts and loans: ${shekels(debts.reduce((sum, d) => sum + d.left, 0))} left, ${shekels(debts.reduce((sum, d) => sum + (d.monthly ?? 0), 0))} a month in repayments`]
        : []),
    ]
    if (facts.length) parts.push(`## Money goals and debts\n${facts.map((f) => `- ${f}`).join('\n')}`)
  }

  // Their CRM: the open deals right now (never names or phones).
  if (openLeads.length > 0) {
    const label: Record<string, string> = { new: 'new', talking: 'in the DM conversation', fit: 'a fit, call not booked yet', meeting: 'sales call booked', followup: 'follow-up after the price' }
    const open = openLeads.map((o) => `${o.n} ${label[o._id] ?? o._id}${o.value > 0 ? ` (${shekels(o.value)})` : ''}`)
    parts.push(`## Open leads in their CRM\n${open.join(', ')}`)
  }
  if (week && (week.leads > 0 || week.contacts > 0 || week.due > 0)) {
    parts.push(
      `## Their CRM work in the last 7 days\nNew leads: ${week.leads}. Contacts logged: ${week.contacts} (follow-ups: ${week.followups}, calls: ${week.calls}, meetings: ${week.meetings}, messages: ${week.messages}). Sales calls booked: ${week.booked}. New clients: ${week.won}. Follow-ups due today or late: ${week.due}. Open leads by heat: ${week.heat}. Leads who asked not to be contacted are not counted, and nobody writes to them.`,
    )
  }
  // The weekly activity goal they set in the conversion calculator (Yarin: Adi checks the work against the goal).
  if (week?.plan) {
    const p = week.plan
    const n = salesPlanNumbers(p)
    parts.push(
      `## Their weekly activity goal (from the conversion calculator in their CRM)\nMonthly goal: ${shekels(p.income)} in deals (the value of the deals, not money received and not profit), average deal ${shekels(p.deal)}, ${p.closeRate}% of sales calls close, ${p.callRate}% of leads become sales calls, ${p.weeks} work weeks a month. So each month: ${n.month.leads} leads, ${n.month.calls} sales calls, ${n.month.clients} new clients. Each week: ${n.week.leads} leads, ${n.week.calls} sales calls, ${n.week.clients} new clients. In the last 7 days: ${week.leads} leads, ${week.booked} sales calls booked, ${week.won} new clients. When the work is behind the weekly goal, say so kindly and name the one action that closes the gap. The rates are their own assumptions: when the real numbers differ a lot, suggest they update the calculator.`,
    )
  }

  if (boosts) parts.push(boosts)
  // Their profit calculator (Yarin, 10 Dec, item 6): money facts, so they follow the finance permission.
  const profit = ai.finance ? await profitFacts(customer._id) : null
  if (profit) parts.push(profit)

  // The history from before the portal, newest first: what Yarin and Oran already said and decided with them.
  if (history.length > 0) {
    const KIND: Record<string, string> = { meeting: 'meeting summary', feedback: 'feedback', decision: 'decision', progress: 'progress', note: 'note' }
    const lines: string[] = []
    let budget = 3500
    for (const item of history) {
      const line = `- ${item.at ? item.at.toISOString().slice(0, 10) : 'no date'} · ${KIND[item.kind] ?? item.kind} · ${item.title}: ${item.text.replace(/\s+/g, ' ').slice(0, 500)}`
      if (line.length > budget) break
      budget -= line.length
      lines.push(line)
    }
    if (lines.length) parts.push(`## History from before the portal (imported by the team)\n${lines.join('\n')}`)
  }

  if (plan) {
    const level = levelState(plan, customer)
    const tasks = learnerTasks(plan, customer)
    parts.push(`## Program\nLevel ${Math.min(level.index + 1, level.total)} of ${level.total}.`)
    // Their own worksheets. Customer, offer and brand work comes first: it is the best context for a coach.
    const order = ['customer', 'offer', 'brand', 'business', 'sales', 'hooks', 'writing', 'ideas', 'camera', 'mindset']
    const rank = (skill: unknown) => {
      const index = order.indexOf(String(skill))
      return index === -1 ? order.length : index
    }
    const done = responses
      .flatMap((response) => {
        const task = tasks.find((t) => t._id.equals(response.taskId))
        return task && task.worksheet && task._id.toString() !== options.skipTaskId ? [{ task, response }] : []
      })
      .sort((a, b) => rank(a.task.skill) - rank(b.task.skill))
    for (const { task, response } of done.slice(0, 7)) {
      // Work handed in as a file is kept as the text the examiner read; older work came from the in-app screen.
      const answers = (response.answers ?? {}) as WorksheetAnswers
      const text = Object.keys(answers).length
        ? answersAsText(task.worksheet as Worksheet, answers)
            .split('\n')
            .filter((line) => !line.includes('(ריק)'))
            .join('\n')
        : (response.fileText ?? '')
      if (!text.trim()) continue
      // Yarin and Oran's own check wins over the examiner (PDF task 45: one approval updates every place).
      const check = checkBefore(response, null)
      const must = check?.comments.filter((c) => c.level === 'must') ?? []
      const human = check
        ? `\nYarin and Oran's check (${check.at.toISOString().slice(0, 10)}, version ${check.attempt}): ${check.status === 'approved' ? 'APPROVED' : check.status === 'returned' ? 'RETURNED FOR A FIX' : 'a note'}.${check.note ? ` ${check.note.replace(/\s+/g, ' ').slice(0, 400)}` : ''}${
            check.status !== 'approved' && must.length ? `\nTo fix: ${must.slice(0, 4).map((c) => `${c.label ? `${c.label.slice(0, 80)}: ` : ''}${c.problem.replace(/\s+/g, ' ').slice(0, 160)}${c.fix ? ` → ${c.fix.replace(/\s+/g, ' ').slice(0, 160)}` : ''}`).join(' | ')}` : ''
          }${(response.attempts.at(-1)?.number ?? 0) > check.attempt ? `\nThey handed in a newer version (${response.attempts.at(-1)!.number}) after this check; it waits for a check.` : ''}`
        : ''
      const open = openAdvice(response)
      const advice = check ? [] : open.points
      const toFix = advice.length ? `\nThe examiner asked to improve: ${advice.join(' | ')}` : ''
      const waiting = open.waitingOnTeam ? '\nThis work waits for a coach\'s personal check: the next step is with the team, not with the customer.' : ''
      parts.push(`## Their work: ${task.title}\n${text.slice(0, 1700)}${human}${toFix}${waiting}`)
    }
  }

  if (follow.length > 0) {
    const STATE: Record<string, string> = { open: 'open', returned: 'returned for a fix', submitted: 'handed in, waiting for Yarin or Oran' }
    const own = follow.filter((t) => t.source !== 'coach')
    const open = sortFollowTasks(own.filter((t) => t.status !== 'done')).slice(0, 6)
    const practice = follow.filter((t) => t.source === 'coach' && t.status !== 'done').slice(0, 3)
    const lines = open.map((t, i) => `${i + 1}. "${t.title}"${t.required ? ' (required)' : ''}${t.priority === 'high' ? ' (high priority)' : ''}: ${STATE[t.status] ?? t.status}${t.dueAt ? `, due ${t.dueAt.toISOString().slice(0, 10)}` : ''}${t.description ? `. ${t.description.replace(/\s+/g, ' ').slice(0, 220)}` : ''}`)
    if (lines.length) parts.push(`## Personal tasks from Yarin and Oran (in their order; do not change it)\n${lines.join('\n')}`)
    if (practice.length) parts.push(`## Open practice tasks from the AI coaches (do not give them again)\n${practice.map((t) => `- "${t.title}"`).join('\n')}`)
    const feedback = own
      .flatMap((t) => t.handIns.filter((h) => h.feedback && (h.verdict === 'approved' || h.verdict === 'returned')).map((h) => ({ t, h })))
      .sort((a, b) => (b.h.feedbackAt?.getTime() ?? 0) - (a.h.feedbackAt?.getTime() ?? 0))
      .slice(0, 3)
      .map(({ t, h }) => `- ${h.feedbackAt?.toISOString().slice(0, 10) ?? ''} on "${t.title}" (${h.verdict === 'approved' ? 'approved' : 'returned for a fix'}): ${h.feedback.replace(/\s+/g, ' ').slice(0, 300)}`)
    if (feedback.length) parts.push(`## The last personal feedback from Yarin and Oran (theirs, not automatic)\n${feedback.join('\n')}`)
  }

  // The coaches are open from day one (Yarin, 15 Dec, answer 10): they never wait for a lesson. They see what is known
  // of the sales readiness, and ask one focused question when a fact they need is missing.
  if (forCoach) {
    const readiness = await WorkPlan.findOne({ customerId: customer._id })
      .then((wp) => salesReadiness(customer._id, wp))
      .catch(() => null)
    // Near the top, so the length limit of the file never cuts it.
    parts.splice(
      1,
      0,
      ...(readiness ? [readinessText(readiness)] : []),
      [
        '## Open from day one (rule of Yarin and Oran)',
        'Help them now, whatever lesson or stage they are in. Never tell them to finish a lesson, the diagnosis or a stage before you help, and never refuse because data is missing.',
        'When a fact you need is missing (what they sell, to whom, the price, the offer, their numbers), ask ONE short, focused question about it, then work with their answer. Never invent a number or a fact about their business.',
      ].join('\n'),
    )
  }

  for (const memory of memories) {
    const notes = memory.notes.slice(-12).map((n) => `- ${n.text}`)
    const open = memory.commitments.filter((c) => !c.doneAt).slice(-3)
    if (notes.length) parts.push(`## What the ${memory.persona} coach remembers\n${notes.join('\n')}`)
    if (open.length) parts.push(`## Open commitments (${memory.persona} coach)\n${open.map((c) => `- ${c.text} (from ${c.at?.toISOString().slice(0, 10) ?? ''})`).join('\n')}`)
  }

  // The team's internal notes: never in a text for a customer or for an AI that talks to customers.
  if (options.forTeam && ai.teamNotes && customer.notes?.trim()) {
    parts.push(`## Internal team notes (for Yarin and Oran only: never quote them, never pass them to the customer)\n${customer.notes.trim().slice(0, 1500)}`)
  }

  return parts.join('\n\n').slice(0, MAX)
}

/**
 * Their boost analysis in short (Yarin, 7 Dec): the money, the followers, the weighted cost of a follower against the
 * team's limits, the boosts marked for a check, and the check every two weeks. null when they have no boosts.
 */
async function boostsFacts(customer: CustomerDoc): Promise<string | null> {
  const [boosts, last, limits] = await Promise.all([
    Boost.find({ customerId: customer._id }, { name: 1, spend: 1, followers: 1, status: 1, month: 1 }).sort({ month: -1, createdAt: -1 }).limit(200).lean(),
    BoostReview.findOne({ customerId: customer._id }).sort({ on: -1, createdAt: -1 }).lean(),
    boostLimits(),
  ])
  if (boosts.length === 0) return null
  const s = boostSummary(boosts)
  const today = israelDay()
  const running = boosts.some((b) => b.status === 'active' || b.status === 'test')
  const due = nextReviewOn(last?.on ?? null, today, running)
  const lines = [
    `${s.count} boosts: ${shekels(s.spend)} spent, ${s.followers} followers. Weighted cost of a follower: ${s.average === null ? 'not known yet' : `₪${s.average.toFixed(2)}`}${s.missing ? ` (${s.missing} boosts without both numbers are left out)` : ''}.`,
    `The team's limits: up to ₪${limits.good} a follower is good, up to ₪${limits.fair} is fair, above it is expensive.`,
    `Running: ${s.byStatus.active} active, ${s.byStatus.test} tests. Stopped: ${s.byStatus.stopped}. Marked "needs a check": ${s.byStatus.check}.`,
    last ? `Last check (${last.on}): changed "${last.change.slice(0, 200)}"; to check next "${last.next.slice(0, 200)}".` : 'They have not written a check of the boosts yet.',
    due && due <= today ? 'The check every two weeks is due now.' : '',
    'Never tell them to raise a budget or stop an ad as if it were done for them: it is always their own decision.',
  ]
  return `## Their paid boosts (boost analysis)\n${lines.filter(Boolean).join('\n')}`
}

/** The CRM work of the last 7 days, in numbers only: no names and no phone numbers. */
async function crmWeek(customer: CustomerDoc, from: string) {
  const today = israelDay()
  const [leads, log, due, heat, booked, won, plan] = await Promise.all([
    CrmLead.countDocuments({ customerId: customer._id, receivedOn: { $gte: from } }),
    CrmLead.aggregate<{ _id: string; n: number }>([
      { $match: { customerId: customer._id, 'log.on': { $gte: from } } },
      { $unwind: '$log' },
      { $match: { 'log.on': { $gte: from } } },
      { $group: { _id: '$log.kind', n: { $sum: 1 } } },
    ]),
    CrmLead.countDocuments({ customerId: customer._id, followUpOn: { $ne: null, $lte: today }, optOut: { $ne: true }, status: { $in: CRM_OPEN_STATUSES } }),
    CrmLead.aggregate<{ _id: number | null; n: number }>([
      { $match: { customerId: customer._id, status: { $in: CRM_OPEN_STATUSES }, optOut: { $ne: true } } },
      { $group: { _id: '$heat', n: { $sum: 1 } } },
    ]),
    CrmLead.countDocuments({ customerId: customer._id, meetingOn: { $gte: from } }),
    CrmLead.countDocuments({ customerId: customer._id, status: 'won', wonOn: { $gte: from } }),
    SalesPlan.findOne({ customerId: customer._id }).lean(),
  ])
  const kind = (k: string) => log.find((l) => l._id === k)?.n ?? 0
  const HEAT: Record<string, string> = { 1: 'contacted us', 2: 'answered a call to action', 3: 'warm after an interaction', 4: 'cold', null: 'heat not set' }
  return {
    leads,
    contacts: log.reduce((sum, l) => sum + l.n, 0),
    followups: kind('followup'),
    calls: kind('call'),
    meetings: kind('meeting'),
    messages: kind('message'),
    due,
    heat: heat.length ? heat.sort((a, b) => (a._id ?? 9) - (b._id ?? 9)).map((h) => `${h.n} ${HEAT[String(h._id)]}`).join(', ') : 'none',
    booked,
    won,
    plan,
  }
}
