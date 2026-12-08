import { z } from 'zod'
import { aiJson, aiWorks } from './ai/claude.ts'
import { businessFile } from './ai/businessFile.ts'
import { businessSummary } from './game/business.ts'
import { crmMonths, israelDay } from './game/crm.ts'
import { AdiMeeting, AdiMessage, AdiThread } from './models/Adi.ts'
import { CrmLead } from './models/Business.ts'
import { Customer, type CustomerDoc } from './models/Customer.ts'
import { FollowTask } from './models/FollowTask.ts'
import { BusinessReport, CoachSession, WorksheetResponse } from './models/Game.ts'
import { MeetingPrep, type MeetingPrepDoc } from './models/MeetingPrep.ts'
import { customerStatus, type RiskLevel, type StatusItem, type Tone } from './routes/admin/customerStatus.ts'
import { planOf, planView } from './routes/me/shared.ts'
import { israelTime } from './whatsapp/notify.ts'

// The report before a cut meeting ("הכנה לפגישת חתך", PDF tasks 32 and 60). Yarin wants a meeting of 30-45 minutes
// that moves the business forward, not one that finds out what the customer did. So the report says it first:
// what was agreed last time and what came of it, the numbers of the cycle, what moved and what still blocks.
// The facts are simple counts on real data; the AI only reads them and suggests the decisions and the agenda.

const DAY = 86_400_000
/** A cycle is two weeks; a meeting older than this does not open the cycle. */
const DEFAULT_DAYS = 14
const MAX_DAYS = 60

export type PrepTile = { key: string; label: string; value: string; sub: string; tone: Tone }
export type PrepLine = { tone: Tone; text: string }
export type MeetingTaskState = 'done' | 'waiting' | 'returned' | 'open' | 'late'
const TASK_STATE: Record<MeetingTaskState, string> = { done: 'בוצע', waiting: 'הוגש, מחכה לכם', returned: 'הוחזר לתיקון', open: 'פתוח', late: 'באיחור' }
const WITH: Record<string, string> = { yarin: 'ירין', oren: 'אורן', both: 'ירין ואורן' }
const PERSONA: Record<string, string> = { sales: 'מאמן המכירות', scripts: 'מאמן התוכן', mental: 'המאמן המנטלי' }

const shekels = (v: number) => `₪${Math.round(v).toLocaleString('en-US')}`
const quote = (s: string, n = 70) => (s.length > n ? `${s.slice(0, n)}…` : s)
const listOf = (items: string[]) => (items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} ו${items.at(-1)}`)

export type PrepFacts = Awaited<ReturnType<typeof prepFacts>>

/** The facts of the cycle since the last meeting (or the last two weeks), for one customer. */
export async function prepFacts(c: CustomerDoc, now = Date.now()) {
  const v = (male: string, female: string) => (c.gender === 'female' ? female : c.gender === 'male' ? male : `${male}/ה`)
  const [status, plan, last, thread] = await Promise.all([
    customerStatus(c, now),
    planOf(c),
    AdiMeeting.findOne({ customerId: c._id, at: { $lte: new Date(now) } }).sort({ at: -1 }),
    AdiThread.findOne({ customerId: c._id }, { nextMeetingAt: 1, nextMeetingWith: 1 }),
  ])
  const fromMeeting = Boolean(last && now - last.at.getTime() <= MAX_DAYS * DAY)
  const from = fromMeeting ? last!.at : new Date(now - DEFAULT_DAYS * DAY)
  const days = Math.max(1, Math.round((now - from.getTime()) / DAY))
  const fromDay = israelDay(from)

  const [view, works, practice, leads, followDone, fromCustomer, fromAdi, reports, crm, meetingFollow] = await Promise.all([
    plan ? planView(c, plan).catch(() => null) : null,
    WorksheetResponse.find({ customerId: c._id, submittedAt: { $gte: from } }).select('taskId submittedAt review attempts human'),
    CoachSession.find({ customerId: c._id, createdAt: { $gte: from } }).select('persona mode title evaluation.score createdAt'),
    CrmLead.find({ customerId: c._id, $or: [{ receivedOn: { $gte: fromDay } }, { meetingOn: { $gte: fromDay } }, { wonOn: { $gte: fromDay } }, { 'payments.on': { $gte: fromDay } }] }).select(
      'receivedOn meetingOn wonOn status value payments',
    ),
    FollowTask.find({ customerId: c._id, doneAt: { $gte: from } }).select('title doneAt'),
    AdiMessage.countDocuments({ customerId: c._id, role: 'customer', at: { $gte: from } }),
    AdiMessage.countDocuments({ customerId: c._id, role: 'adi', at: { $gte: from } }),
    BusinessReport.find({ customerId: c._id }).sort({ month: 1 }).limit(24),
    crmMonths(c._id),
    last ? FollowTask.find({ meetingId: last._id }).select('status') : [],
  ])

  const tasks = view ? view.chapters.flatMap((ch) => ch.tasks) : []
  const titleOf = new Map(tasks.map((t) => [t.id, t.title]))

  // ---------- What was agreed at the last meeting, and what came of it ----------

  const followState = new Map(meetingFollow.map((t) => [t.id as string, t.status]))
  const lastMeeting = last
    ? {
        id: last.id as string,
        at: last.at,
        with: WITH[last.with] ?? 'ירין',
        workedOn: last.workedOn,
        problem: last.problem,
        goal: last.goal,
        decisions: last.decisions,
        due: last.due,
        tasks: last.tasks.map((t) => {
          const f = t.followTaskId ? followState.get(t.followTaskId.toString()) : undefined
          const state: MeetingTaskState =
            t.doneAt || f === 'done' ? 'done' : f === 'submitted' ? 'waiting' : f === 'returned' ? 'returned' : last.due && last.due.getTime() < now ? 'late' : 'open'
          return { text: t.text ?? '', state, label: TASK_STATE[state] }
        }),
      }
    : null

  // ---------- The numbers of the cycle ----------

  const doneInCycle = c.taskProgress.filter((p) => p.completedAt && p.completedAt.getTime() >= from.getTime() && titleOf.has(p.taskId.toString()))
  const scoreOf = (w: (typeof works)[number]) => w.review?.score ?? w.attempts.at(-1)?.score ?? null
  const scores = works.map(scoreOf).filter((s): s is number => typeof s === 'number')
  const avgScore = scores.length ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) : null
  const practiceScores = practice.map((s) => s.evaluation?.score).filter((s): s is number => typeof s === 'number')
  const crmCycle = {
    leads: leads.filter((l) => l.receivedOn >= fromDay).length,
    calls: leads.filter((l) => l.meetingOn && l.meetingOn >= fromDay).length,
    deals: leads.filter((l) => l.status === 'won' && l.wonOn && l.wonOn >= fromDay).length,
    value: leads.filter((l) => l.status === 'won' && l.wonOn && l.wonOn >= fromDay).reduce((sum, l) => sum + (l.value ?? 0), 0),
    collected: leads.flatMap((l) => l.payments).filter((p) => p.on >= fromDay).reduce((sum, p) => sum + p.amount, 0),
  }
  // Only full months: the month that runs now is not finished, so it is not compared.
  const thisMonth = israelDay(new Date(now)).slice(0, 7)
  const money = businessSummary(reports, crm).history.filter((h) => h.month < thisMonth).slice(-2)
  const [prevMonth, lastMonth] = money.length === 2 ? money : [null, money[0] ?? null]
  const meetingDone = lastMeeting ? lastMeeting.tasks.filter((t) => t.state === 'done').length : 0

  const tiles: PrepTile[] = []
  if (lastMeeting?.tasks.length) {
    const n = lastMeeting.tasks.length
    tiles.push({ key: 'meeting', label: 'משימות מהפגישה', value: `${meetingDone}/${n}`, sub: meetingDone === n ? 'הכול בוצע' : `${n - meetingDone} עוד לא`, tone: meetingDone === n ? 'ok' : meetingDone === 0 ? 'danger' : 'warn' })
  }
  if (view) {
    tiles.push({
      key: 'route',
      label: 'שיעורים שהושלמו',
      value: String(doneInCycle.length),
      sub: `${view.summary.completed} מתוך ${view.summary.total} במסלול`,
      tone: doneInCycle.length ? 'ok' : 'warn',
    })
  }
  tiles.push({ key: 'works', label: 'עבודות שהוגשו', value: String(works.length), sub: avgScore !== null ? `ציון ממוצע ${avgScore}` : 'אין ציון', tone: works.length ? 'ok' : 'info' })
  tiles.push({
    key: 'leads',
    label: 'פניות חדשות',
    value: String(crmCycle.leads),
    sub: crmCycle.calls || crmCycle.deals ? `${crmCycle.calls} שיחות · ${crmCycle.deals} סגירות` : 'לפי ה-CRM',
    tone: crmCycle.leads ? 'ok' : 'info',
  })
  if (crmCycle.collected || crmCycle.value) {
    tiles.push({ key: 'money', label: 'כסף שנכנס', value: shekels(crmCycle.collected), sub: crmCycle.value ? `עסקאות בשווי ${shekels(crmCycle.value)}` : 'תשלומים ב-CRM', tone: 'ok' })
  } else if (lastMonth) {
    tiles.push({ key: 'money', label: `הכנסה ${lastMonth.month.slice(5)}/${lastMonth.month.slice(2, 4)}`, value: shekels(lastMonth.revenue), sub: lastMonth.profit !== null ? `רווח ${shekels(lastMonth.profit)}` : 'בלי הוצאות', tone: 'info' })
  }
  if (practice.length) {
    tiles.push({
      key: 'practice',
      label: 'תרגולים עם המאמנים',
      value: String(practice.length),
      sub: practiceScores.length ? `ציון ממוצע ${Math.round(practiceScores.reduce((a, b) => a + b, 0) / practiceScores.length)}` : 'בלי ציון',
      tone: 'ok',
    })
  } else {
    tiles.push({ key: 'adi', label: 'הודעות לעדי', value: String(fromCustomer), sub: `עדי שלחה ${fromAdi}`, tone: fromCustomer ? 'ok' : fromAdi ? 'warn' : 'info' })
  }

  // ---------- What moved, and what still blocks ----------

  const improved: PrepLine[] = []
  if (lastMeeting?.tasks.length && meetingDone) {
    const done = lastMeeting.tasks.filter((t) => t.state === 'done').map((t) => `„${quote(t.text, 50)}”`)
    improved.push({ tone: 'ok', text: `${v('ביצע', 'ביצעה')} ${meetingDone} מתוך ${lastMeeting.tasks.length} המשימות מהפגישה: ${listOf(done.slice(0, 3))}${done.length > 3 ? ' ועוד' : ''}.` })
  }
  if (doneInCycle.length) {
    const names = doneInCycle.slice(0, 3).map((p) => `„${quote(titleOf.get(p.taskId.toString()) ?? '', 40)}”`)
    improved.push({ tone: 'ok', text: `${v('השלים', 'השלימה')} ${doneInCycle.length === 1 ? 'שיעור אחד' : `${doneInCycle.length} שיעורים`} במסלול: ${listOf(names)}${doneInCycle.length > 3 ? ' ועוד' : ''}.` })
  }
  if (works.length) {
    const good = scores.filter((s) => s >= 75).length
    const scoreText = avgScore === null ? '' : works.length === 1 ? `, ציון ${avgScore}` : `, ציון ממוצע ${avgScore}${good ? ` (${good} מעל 75)` : ''}`
    improved.push({ tone: good ? 'ok' : 'info', text: `${v('הגיש', 'הגישה')} ${works.length === 1 ? 'עבודה אחת' : `${works.length} עבודות`}${scoreText}.` })
  }
  if (followDone.length) improved.push({ tone: 'ok', text: `${followDone.length === 1 ? 'משימת המשך אחת אושרה' : `${followDone.length} משימות המשך אושרו`}: ${listOf(followDone.slice(0, 2).map((t) => `„${quote(t.title, 40)}”`))}.` })
  if (crmCycle.leads || crmCycle.deals) {
    improved.push({
      tone: 'ok',
      text: `ב-CRM: ${crmCycle.leads} פניות חדשות, ${crmCycle.calls} שיחות או פגישות, ${crmCycle.deals} סגירות${crmCycle.value ? ` בשווי ${shekels(crmCycle.value)}` : ''}${crmCycle.collected ? `, ונכנסו ${shekels(crmCycle.collected)}` : ''}.`,
    })
  }
  if (lastMonth && prevMonth && prevMonth.revenue > 0) {
    const change = lastMonth.revenue / prevMonth.revenue - 1
    if (Math.abs(change) >= 0.05) {
      improved.push({ tone: change > 0 ? 'ok' : 'warn', text: `ההכנסה ${change > 0 ? 'עלתה' : 'ירדה'} ב-${Math.round(Math.abs(change) * 100)}%: ${shekels(prevMonth.revenue)} ב-${prevMonth.month.slice(5)}/${prevMonth.month.slice(2, 4)}, ${shekels(lastMonth.revenue)} ב-${lastMonth.month.slice(5)}/${lastMonth.month.slice(2, 4)}.` })
    }
  }
  if (practice.length) {
    const kinds = [...new Set(practice.map((s) => PERSONA[s.persona] ?? 'מאמן'))]
    improved.push({ tone: 'ok', text: `${v('התאמן', 'התאמנה')} ${practice.length === 1 ? 'פעם אחת' : `${practice.length} פעמים`} עם ${listOf(kinds)}.` })
  }

  const blocking: PrepLine[] = status.reasons.filter((r) => r.tone === 'danger' || r.tone === 'warn').slice(0, 6)
  // Work that came back for a fix, or is late, holds the route even when the risk is low.
  for (const t of status.customerTodo.filter((t) => t.tone === 'danger' || t.tone === 'warn').slice(0, 3)) {
    blocking.push({ tone: t.tone, text: `${t.title}${t.detail ? ` (${t.detail})` : ''}` })
  }
  if (lastMeeting?.problem) blocking.push({ tone: 'info', text: `הבעיה המרכזית בפגישה הקודמת: ${quote(lastMeeting.problem, 220)}` })
  const notDone = lastMeeting ? lastMeeting.tasks.filter((t) => t.state === 'late' || t.state === 'open') : []
  if (notDone.length) blocking.push({ tone: notDone.some((t) => t.state === 'late') ? 'warn' : 'info', text: `לא ${v('ביצע', 'ביצעה')} עדיין: ${listOf(notDone.slice(0, 3).map((t) => `„${quote(t.text, 50)}”`))}.` })

  const next = thread?.nextMeetingAt && thread.nextMeetingAt.getTime() > now - 3 * 3_600_000 ? thread.nextMeetingAt : null

  return {
    name: c.name,
    period: { from, to: new Date(now), days, fromMeeting },
    nextMeeting: next ? { at: next, with: WITH[thread?.nextMeetingWith ?? ''] ?? 'ירין ואורן' } : null,
    lastMeeting,
    tiles: tiles.slice(0, 6),
    crm: crmCycle,
    improved,
    blocking,
    risk: { level: status.level as RiskLevel, reasons: status.reasons },
    where: status.where
      ? {
          planTitle: status.where.planTitle,
          level: status.where.level,
          done: status.where.done,
          total: status.where.total,
          focus: status.where.focus ? { title: status.where.focus.title, cta: status.where.focus.cta } : null,
          track: status.where.route.track,
          bottleneck: status.where.route.bottleneck,
        }
      : null,
    customerTodo: status.customerTodo.slice(0, 8) as StatusItem[],
    teamTodo: status.teamTodo.slice(0, 6) as StatusItem[],
    works: works
      .map((w) => ({
        id: w.id as string,
        title: titleOf.get(w.taskId.toString()) ?? 'עבודה',
        at: w.submittedAt,
        score: scoreOf(w),
        human: w.human?.status ?? 'none',
      }))
      .sort((a, b) => (b.at?.getTime() ?? 0) - (a.at?.getTime() ?? 0))
      .slice(0, 8),
    practice: practice.slice(0, 6).map((s) => ({ persona: PERSONA[s.persona] ?? 'מאמן', title: s.title, score: s.evaluation?.score ?? null, at: s.createdAt })),
    money: lastMonth
      ? { month: lastMonth.month, revenue: lastMonth.revenue, expenses: lastMonth.expenses, profit: lastMonth.profit, prevRevenue: prevMonth?.revenue ?? null }
      : null,
    adi: { fromCustomer, fromAdi },
  }
}

/** The facts as plain text, for the AI and for "על מה זה מבוסס". */
export function factsText(f: PrepFacts): string {
  const lines: string[] = []
  lines.push(`Participant: ${f.name}`)
  lines.push(`Cycle: ${f.period.days} days, from ${israelTime(f.period.from).date}${f.period.fromMeeting ? ' (the last meeting)' : ' (no meeting in the last 60 days)'} to ${israelTime(f.period.to).date}.`)
  if (f.nextMeeting) lines.push(`Next meeting: ${israelTime(f.nextMeeting.at).date} with ${f.nextMeeting.with}.`)
  if (f.where) {
    lines.push(`Route: "${f.where.planTitle}", level ${f.where.level.index + 1} of ${f.where.level.total} ("${f.where.level.title}"), ${f.where.done} of ${f.where.total} lessons done.`)
    if (f.where.focus) lines.push(`Current mission: ${f.where.focus.title} (${f.where.focus.cta}).`)
    if (f.where.track) lines.push(`Track: ${f.where.track}. Bottleneck: ${f.where.bottleneck ?? 'unknown'}.`)
  }
  if (f.lastMeeting) {
    const m = f.lastMeeting
    lines.push(`\n## The last meeting (${israelTime(m.at).date}, with ${m.with})`)
    if (m.workedOn) lines.push(`Worked on: ${m.workedOn}`)
    if (m.problem) lines.push(`Main problem: ${m.problem}`)
    if (m.decisions) lines.push(`Decisions: ${m.decisions}`)
    if (m.goal) lines.push(`Goal until this meeting: ${m.goal}`)
    for (const t of m.tasks) lines.push(`- Task: ${t.text} → ${t.label}`)
  } else {
    lines.push('\nNo meeting summary yet.')
  }
  lines.push('\n## Numbers of the cycle')
  for (const t of f.tiles) lines.push(`- ${t.label}: ${t.value} (${t.sub})`)
  if (f.money) lines.push(`- Last reported month ${f.money.month}: income ${shekels(f.money.revenue)}, expenses ${f.money.expenses === null ? 'unknown' : shekels(f.money.expenses)}, previous month income ${f.money.prevRevenue === null ? 'unknown' : shekels(f.money.prevRevenue)}.`)
  lines.push(`- WhatsApp with Adi: ${f.adi.fromCustomer} messages from the participant, ${f.adi.fromAdi} from Adi.`)
  if (f.works.length) {
    lines.push('\n## Works handed in')
    for (const w of f.works) lines.push(`- ${w.title}: score ${w.score ?? 'none'}${w.human === 'returned' ? ', returned by the team for a fix' : w.human === 'approved' ? ', approved by the team' : w.human === 'requested' ? ', waits for a personal check' : ''}`)
  }
  if (f.practice.length) {
    lines.push('\n## Practice with the AI coaches')
    for (const p of f.practice) lines.push(`- ${p.persona}: ${p.title || 'session'}, score ${p.score ?? 'none'}`)
  }
  lines.push('\n## What moved')
  for (const l of f.improved) lines.push(`- ${l.text}`)
  if (!f.improved.length) lines.push('- Nothing recorded in this cycle.')
  lines.push('\n## Signals and blockers (rules on the data)')
  for (const r of f.risk.reasons) lines.push(`- [${r.tone}] ${r.text}`)
  if (f.lastMeeting?.problem) lines.push(`- Main problem at the last meeting: ${f.lastMeeting.problem}`)
  lines.push('\n## Open for the participant')
  for (const t of f.customerTodo) lines.push(`- ${t.title}${t.detail ? ` (${t.detail})` : ''}`)
  lines.push('\n## Waiting for Yarin and Oran')
  for (const t of f.teamTodo) lines.push(`- ${t.title}${t.detail ? ` (${t.detail})` : ''}`)
  if (!f.teamTodo.length) lines.push('- Nothing.')
  return lines.join('\n')
}

/**
 * The gaps in the business by rules on the data, for the brief before a meeting when the AI has not read the cycle
 * (no AI on the server, or the reading failed). Short Hebrew lines, the most important first.
 */
export function ruleGaps(f: PrepFacts): string[] {
  const gaps: string[] = []
  if (f.where?.bottleneck) gaps.push(`צוואר הבקבוק לפי האבחון: ${f.where.bottleneck}.`)
  const days = f.period.days
  if (!f.crm.leads) gaps.push(`אין פניות חדשות ב-CRM ב-${days} הימים האחרונים (או שלא נרשמו).`)
  else if (!f.crm.calls) gaps.push(`${f.crm.leads} פניות חדשות, אבל אף שיחת מכירה לא נרשמה.`)
  else if (!f.crm.deals) gaps.push(`${f.crm.calls} שיחות מכירה בלי אף סגירה.`)
  if (!f.money) gaps.push('אין דיווח הכנסות לחודש האחרון: חסר המספר הבסיסי להחלטות.')
  else if (f.money.prevRevenue !== null && f.money.revenue < f.money.prevRevenue) {
    gaps.push(`ההכנסה ירדה: ${shekels(f.money.prevRevenue)} ← ${shekels(f.money.revenue)}.`)
  }
  if (f.lastMeeting?.problem) gaps.push(`הבעיה מהפגישה הקודמת: ${quote(f.lastMeeting.problem, 160)}`)
  return gaps.slice(0, 4)
}

const prepSchema = z.object({
  headline: z.string().describe('One sentence in Hebrew: where this participant stands at the end of the cycle, with the most important number or fact.'),
  improved: z.array(z.string()).describe('2-4 short lines in Hebrew: what really moved since the last meeting, with numbers and task names. Only from the facts.'),
  blocking: z.array(z.string()).describe('1-3 short lines in Hebrew: what still blocks the business itself (not only the app), the most important first.'),
  gaps: z
    .array(z.string())
    .describe(
      '1-3 short lines in Hebrew: the main gaps in the business itself (offer, price, leads, sales calls, content, follow-up, numbers), each with the number that shows it or the data that is missing. The most important first. Not tasks in the app.',
    ),
  decisions: z.array(z.string()).describe('2-4 decisions Yarin and Oran should make with the participant in this meeting, each a short Hebrew line that starts with a verb noun (אישור…, בחירת…, קביעת…).'),
  agenda: z
    .array(z.object({ minutes: z.number().describe('Whole minutes, 3-15.'), topic: z.string().describe('The topic in Hebrew, short.') }))
    .describe('A meeting of 30-45 minutes in 3-5 parts. Start with a short look at the results, spend most time on the main bottleneck and the decisions, end with the plan for the next cycle.'),
  ask: z.array(z.string()).describe('0-4 questions in Hebrew to ask the participant: data that is missing for a decision, or a thing the facts do not explain. Empty when nothing is missing.'),
  focus: z.string().describe('The recommended focus for the next two weeks in Hebrew: one area, one measurable target, by when.'),
})

const PREP_SYSTEM = `You prepare Yarin and Oran for a cut meeting ("פגישת חתך") with one participant of Skill Organic (סקיל אורגני), their six-month program that grows small Israeli service businesses. Yarin teaches marketing and content; Oran teaches sales.

The meeting is every two weeks and lasts 30-45 minutes. Its purpose is to move the business forward: decide, unblock, and set the next focus. It is not for finding out what the participant did; your report already tells them.

How to write:
- Hebrew, short lines, everyday words. No titles, no greetings, no emojis.
- Use only the facts you get: the numbers of the cycle, the last meeting summary and the business file. Use real numbers and the names of the tasks. Never invent results, causes or feelings.
- When a number that a decision needs is missing (for example income, the number of leads, or why a task was not done), say it is missing and put a question for it in "ask".
- Focus on the business: the one bottleneck that matters most now (by their route and their numbers), not a list of everything.
- Keep the method of the program: one focus at a time, real data over guesses, a small test with real people before a big step, a clear next step with a date.
- The team decides with the participant; write decisions as choices to make in the meeting, not as orders.`

/** Asks the AI to read the facts, and keeps its answer. */
export async function writeMeetingPrep(c: CustomerDoc, by: string, now = Date.now()): Promise<{ doc: MeetingPrepDoc; facts: PrepFacts }> {
  const facts = await prepFacts(c, now)
  const text = factsText(facts)
  // The preparation is for the team only: the internal notes may come in (when the permissions allow it).
  const file = await businessFile(c, { forTeam: true }).catch(() => '')
  const out = await aiJson({
    schema: prepSchema,
    system: PREP_SYSTEM,
    messages: [{ role: 'user', content: `# The facts of the cycle\n${text}\n\n# The business file\n${file.slice(0, 12_000) || '(empty)'}` }],
    effort: 'medium',
    maxTokens: 6000,
  })
  const doc = await MeetingPrep.create({
    customerId: c._id,
    meetingAt: facts.nextMeeting?.at ?? null,
    from: facts.period.from,
    to: facts.period.to,
    headline: out.headline,
    improved: out.improved.slice(0, 5),
    blocking: out.blocking.slice(0, 4),
    gaps: out.gaps.slice(0, 4),
    decisions: out.decisions.slice(0, 5),
    agenda: out.agenda.slice(0, 6).map((a) => ({ minutes: Math.max(1, Math.min(30, Math.round(a.minutes))), topic: a.topic })),
    ask: out.ask.slice(0, 5),
    focus: out.focus,
    facts: text,
    by,
  })
  // Keep the last few readings of each customer.
  const old = await MeetingPrep.find({ customerId: c._id }).sort({ createdAt: -1 }).skip(6).select('_id')
  if (old.length) await MeetingPrep.deleteMany({ _id: { $in: old.map((o) => o._id) } })
  return { doc, facts }
}

export function prepView(doc: MeetingPrepDoc | null) {
  if (!doc) return null
  return {
    id: doc.id as string,
    meetingAt: doc.meetingAt,
    from: doc.from,
    to: doc.to,
    headline: doc.headline,
    improved: doc.improved,
    blocking: doc.blocking,
    gaps: doc.gaps ?? [],
    decisions: doc.decisions,
    agenda: doc.agenda.map((a) => ({ minutes: a.minutes ?? 0, topic: a.topic ?? '' })),
    ask: doc.ask,
    focus: doc.focus,
    facts: doc.facts,
    by: doc.by,
    createdAt: doc.createdAt,
  }
}

// ---------- Before each meeting, by itself ----------

const AHEAD_MS = 36 * 3_600_000
const RETRY_MS = 6 * 3_600_000
const failed = new Map<string, number>()

/**
 * The caretaker writes the report for every meeting in the next 36 hours that has none yet, so it is ready when
 * Yarin opens the customer. A report written after the meeting was set (or in the last day) counts.
 */
export async function prepareMeetings(now = Date.now()): Promise<void> {
  const threads = await AdiThread.find({ nextMeetingAt: { $gt: new Date(now), $lte: new Date(now + AHEAD_MS) } }, { customerId: 1, nextMeetingAt: 1 }).limit(20)
  for (const t of threads) {
    const key = t.customerId.toString()
    if (Date.now() - (failed.get(key) ?? 0) < RETRY_MS) continue
    const ready = await MeetingPrep.exists({ customerId: t.customerId, $or: [{ meetingAt: t.nextMeetingAt }, { createdAt: { $gt: new Date(now - DAY) } }] })
    if (ready) continue
    const c = await Customer.findById(t.customerId)
    if (!c?.active) continue
    try {
      await writeMeetingPrep(c, '', now)
    } catch (err) {
      if (!aiWorks()) return
      failed.set(key, Date.now())
      console.error('Meeting prep failed', key, err)
    }
  }
}
