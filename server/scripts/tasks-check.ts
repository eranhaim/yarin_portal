// Checks the rules of the task system (Yarin, 15 Dec): the level of importance of a task, the joining of duplicate
// lines, and the choice of the day's tasks. The rules are pure, so no database is needed.
// Run: node server/scripts/tasks-check.ts
import assert from 'node:assert/strict'
import { autoLevel, byImportance, defaultMinutes, levelOf, levelOfText, mergeDuplicates, pickDay, sameTask, trackOf, type Level, type Mergeable, type Pickable } from '../src/tasks/priority.ts'
import type { ReadinessFacts } from '../src/tasks/readiness.ts'
import type { GoalFacts } from '../src/tasks/goal.ts'
import type { TemplateFacts } from '../src/tasks/templates.ts'
import { lessonWaitsOnTeam, waitingOf } from '../src/tasks/waiting.ts'

// The modules of wave 2 read the settings when they load. The checks never open the database, so stand-in values do.
process.env.MONGO_URI ??= 'mongodb://127.0.0.1:1/tasks-check'
process.env.ADMIN_PASSWORD ??= 'tasks-check-only'
process.env.SESSION_SECRET ??= 'tasks-check-only-not-a-secret-0000000000'
const { checksOf, proposeReadiness } = await import('../src/tasks/readiness.ts')
const { DEFAULT_CALL_RATE, DEFAULT_CLOSE_RATE, proposeGoal } = await import('../src/tasks/goal.ts')
const { DEFAULT_TEMPLATES, TEMPLATE_KEYS, templateLines } = await import('../src/tasks/templates.ts')
const { needsApprovalOf } = await import('../src/models/FollowTask.ts')

let n = 0
const ok = (name: string, fn: () => void) => {
  fn()
  n += 1
  console.log(`  ok  ${name}`)
}

// ---------- The level ----------
ok('income words give P1', () => {
  for (const t of ['בצע 10 פניות יזומות ללקוחות פוטנציאליים', 'בצע פולואפ ל-5 לידים קיימים', 'לקבוע 3 שיחות מכירה', 'גבייה מלקוח קיים', 'לשלוח הצעת מחיר לדנה']) assert.equal(levelOfText(t), 1, t)
})
ok('blocker words give P2', () => {
  for (const t of ['השלם את הגדרת קהל היעד שלך', 'בניית ההצעה הראשונית', 'תמחור החבילה', 'האווטאר שלי']) assert.equal(levelOfText(t), 2, t)
})
ok('polish words give P4, and anything else P3', () => {
  assert.equal(levelOfText('דיוק ניסוחים בדף הנחיתה'), 4)
  assert.equal(levelOfText('לצלם סרטון על הסיפור האישי'), 3)
})
ok('"ליד" as "next to" is not a lead', () => assert.equal(levelOfText('לכתוב הערה ליד כל שורה בטבלה'), 3))
ok('the running work of the business has fixed levels', () => {
  assert.equal(autoLevel({ kind: 'crm-followups', title: 'פולואפ ל־3 לידים' }), 1)
  assert.equal(autoLevel({ kind: 'sales-week', title: 'יעד השבוע' }), 1)
  assert.equal(autoLevel({ kind: 'numbers', title: 'עדכון המספרים של דצמבר' }), 3)
  assert.equal(autoLevel({ kind: 'content-shoot', title: 'יום צילום: מכירה בלי לחץ' }), 3)
})
ok('a lesson is never P4, and a lesson about the audience is a blocker', () => {
  assert.equal(autoLevel({ kind: 'lesson', title: 'דיוק המסר שלי' }), 3)
  assert.equal(autoLevel({ kind: 'lesson', title: 'מי הקהל שלי: האווטאר' }), 2)
})
ok('urgent or required from the team is at least a blocker', () => {
  assert.equal(autoLevel({ kind: 'team', title: 'לסדר את התיקייה', urgent: true }), 2)
  assert.equal(autoLevel({ kind: 'team', title: 'לסדר את התיקייה', required: true }), 2)
  assert.equal(autoLevel({ kind: 'team', title: 'לבצע 10 פניות', urgent: true }), 1)
})
ok('a level set by hand always wins', () => {
  const l = levelOf({ kind: 'team', title: 'לבצע 10 פניות', manual: 4 })
  assert.deepEqual(l, { level: 4, auto: 1, manual: true })
  assert.deepEqual(levelOf({ kind: 'team', title: 'לבצע 10 פניות', manual: null }), { level: 1, auto: 1, manual: false })
})
ok('P1 is the income track, the rest build the business', () => {
  assert.equal(trackOf(1), 'income')
  for (const l of [2, 3, 4] as Level[]) assert.equal(trackOf(l), 'build')
})
ok('the time of follow-ups grows with their number, inside limits', () => {
  assert.equal(defaultMinutes('crm-followups', 1), 10)
  assert.equal(defaultMinutes('crm-followups', 5), 25)
  assert.equal(defaultMinutes('crm-followups', 40), 45)
})

// ---------- Duplicates ----------
ok('the same title in other words is the same task', () => {
  assert.ok(sameTask('בצע 5 שיחות מחקר עם צעירים שחסכו כסף', 'לבצע 5 שיחות מחקר עם צעירים שחסכו כסף.'))
  assert.ok(sameTask('השלמת האווטאר: שיחות מחקר', 'השלמת האווטאר: שיחות מחקר וציטוטים'))
})
ok('different tasks stay apart, also when they share a word', () => {
  assert.ok(!sameTask('בצע 10 פניות יזומות', 'בצע פולואפ ל-5 לידים'))
  assert.ok(!sameTask('האווטאר', 'האווטאר שלי: שיחות מחקר'))
  assert.ok(!sameTask('', 'משהו'))
})

const line = (over: Partial<Mergeable> & { id: string; title: string }): Mergeable => ({ group: 'team', due: null, late: false, level: 3, levelManual: false, required: false, urgent: false, rank: 6, where: { label: 'לביצוע', path: `/focus/${over.id}` }, ...over })

ok('a personal task that repeats a lesson joins the lesson line', () => {
  const out = mergeDuplicates([
    line({ id: 'lesson:1', group: 'lesson', title: 'מי הקהל שלי: האווטאר והמחקר', level: 2, where: { label: 'לשיעור', path: '/level/a/task/1' } }),
    line({ id: 'follow:9', title: 'מי הקהל שלי - האווטאר והמחקר', level: 1, levelManual: true, due: '2026-12-20', required: true }),
  ])
  assert.equal(out.length, 1)
  assert.equal(out[0]!.id, 'lesson:1')
  assert.equal(out[0]!.level, 1, 'the level set by hand is kept')
  assert.equal(out[0]!.due, '2026-12-20')
  assert.equal(out[0]!.required, true)
  assert.equal(out[0]!.merged, 2)
  assert.deepEqual(out[0]!.also, [{ label: 'להנחיה של ירין ואורן', path: '/focus/follow:9' }])
})
ok('a task tied to a lesson by its link joins it, whatever its title', () => {
  const out = mergeDuplicates([line({ id: 'follow:2', title: 'לתקן לפי מה שדיברנו', link: '/level/a/task/1' }), line({ id: 'lesson:1', group: 'lesson', title: 'ההצעה שלי', where: { label: 'לשיעור', path: '/level/a/task/1' } })])
  assert.equal(out.length, 1)
  assert.equal(out[0]!.id, 'lesson:1')
})
ok('two tasks with the same title from two meetings are one line, with the higher level and the nearer date', () => {
  const out = mergeDuplicates([line({ id: 'meeting:a:1', title: 'לבצע 5 שיחות מחקר נוספות', level: 2, due: '2026-12-22' }), line({ id: 'meeting:b:1', title: 'לבצע 5 שיחות מחקר נוספות', level: 3, due: '2026-12-18', late: true })])
  assert.equal(out.length, 1)
  assert.equal(out[0]!.level, 2)
  assert.equal(out[0]!.due, '2026-12-18')
  assert.equal(out[0]!.late, true)
})
ok('practice tasks and the running work of the business never join', () => {
  const out = mergeDuplicates([line({ id: 'follow:1', title: 'תרגול שיחת מכירה עם התנגדות מחיר' }), line({ id: 'follow:2', group: 'practice', title: 'תרגול שיחת מכירה עם התנגדות מחיר' }), line({ id: 'business:x', group: 'business', title: 'תרגול שיחת מכירה עם התנגדות מחיר' })])
  assert.equal(out.length, 3)
})
ok('joining a list twice changes nothing more', () => {
  const list = [line({ id: 'a', title: 'לבצע 5 שיחות מחקר נוספות' }), line({ id: 'b', title: 'לבצע 5 שיחות מחקר נוספות' }), line({ id: 'c', title: 'לצלם סרטון ראשון לפי התבנית' })]
  const once = mergeDuplicates(list)
  assert.deepEqual(mergeDuplicates(once).map((t) => t.id), once.map((t) => t.id))
  assert.equal(once.length, 2)
})

// ---------- The order ----------
ok('the list goes by level, then by what presses inside the level; what waits for the team is last', () => {
  const list = [
    { id: 'p3-late', level: 3 as Level, rank: 2, due: '2026-12-01', state: 'todo' },
    { id: 'p1', level: 1 as Level, rank: 7, due: null, state: 'todo' },
    { id: 'p1-wait', level: 1 as Level, rank: 10, due: null, state: 'waiting' },
    { id: 'p2-fix', level: 2 as Level, rank: 0, due: null, state: 'fix' },
    { id: 'p2', level: 2 as Level, rank: 6, due: null, state: 'todo' },
  ]
  assert.deepEqual(list.sort(byImportance).map((t) => t.id), ['p1', 'p2-fix', 'p2', 'p3-late', 'p1-wait'])
})

// ---------- The day ----------
const t = (id: string, level: Level, over: Partial<Pickable> = {}): Pickable => ({ id, level, track: trackOf(level), minutes: 30, state: 'todo', group: 'team', ...over })

ok('the day has at most three tasks, the most important first', () => {
  const picks = pickDay([t('a', 3), t('b', 1), t('c', 2), t('d', 4), t('e', 3)])
  assert.deepEqual(picks.map((p) => p.id), ['b', 'c', 'a'])
})
ok('both tracks get a place: two income tasks and one that builds the business', () => {
  const picks = pickDay([t('i1', 1), t('i2', 1), t('i3', 1), t('i4', 1), t('b1', 3)])
  assert.deepEqual(picks.map((p) => p.id), ['i1', 'i2', 'b1'])
})
ok('with one track only, the day is simply the first three', () => {
  assert.deepEqual(pickDay([t('b1', 2), t('b2', 3), t('b3', 3), t('b4', 4)]).map((p) => p.id), ['b1', 'b2', 'b3'])
})
ok('what waits for the team and the practice tasks are not in the day', () => {
  const picks = pickDay([t('w', 1, { state: 'waiting' }), t('p', 1, { group: 'practice' }), t('a', 3)])
  assert.deepEqual(picks.map((p) => p.id), ['a'])
})
ok('a task that was not done yesterday comes first inside its level, and the day still has three places', () => {
  const open = [t('new1', 3), t('new2', 3), t('old', 3), t('new3', 3)]
  const picks = pickDay(open, { carried: new Set(['old']) })
  assert.equal(picks.length, 3)
  assert.equal(picks[0]!.id, 'old')
  // It does not jump over a more important task.
  assert.deepEqual(pickDay([t('p1', 1), ...open], { carried: new Set(['old']) }).map((p) => p.id), ['p1', 'old', 'new1'])
})
ok('a short day takes fewer tasks, and never zero', () => {
  // 24 minutes a day (two hours a week): only the first task fits.
  assert.deepEqual(pickDay([t('a', 1, { minutes: 30 }), t('b', 2, { minutes: 30 })], { budget: 24 }).map((p) => p.id), ['a'])
  // 48 minutes: 30 + 25 fits inside the budget and a quarter; a third task does not.
  assert.deepEqual(pickDay([t('a', 1, { minutes: 30 }), t('b', 2, { minutes: 25 }), t('c', 3, { minutes: 20 })], { budget: 48 }).map((p) => p.id), ['a', 'b'])
  // A long task is skipped for a short one that fits.
  assert.deepEqual(pickDay([t('a', 1, { minutes: 30 }), t('long', 2, { minutes: 60 }), t('short', 3, { minutes: 15 })], { budget: 48 }).map((p) => p.id), ['a', 'short'])
})
ok('an empty list gives an empty day', () => assert.deepEqual(pickDay([]), []))

// ---------- Wave 2 (Yarin, 15 Dec): sales readiness, the weekly goal, the P1 templates, approval and who waits ----------
const facts = (over: Partial<ReadinessFacts> = {}): ReadinessFacts => ({
  diagnosis: null,
  crm: { leads: 0, won: 0, withValue: 0 },
  income: 0,
  salesPlanDeal: null,
  lessons: { customer: null, offer: null },
  researchCalls: 0,
  ...over,
})
const diag = (over: Partial<NonNullable<ReadinessFacts['diagnosis']>> = {}): NonNullable<ReadinessFacts['diagnosis']> => ({
  what: '', revenue: null, leads: null, calls: null, deals: null, price: null, sources: [], selling: null, hours: null, goalRevenue: null, ...over,
})
const valuesOf = (f: ReadinessFacts) => Object.fromEntries(Object.entries(checksOf(f)).map(([k, v]) => [k, v.value])) as Parameters<typeof proposeReadiness>[0]

ok('no data gives "unknown" on every check, never a guess', () => {
  for (const v of Object.values(checksOf(facts()))) assert.equal(v.value, 'unknown')
  assert.equal(proposeReadiness(valuesOf(facts()), false).ready, 'research')
})
ok('a business that already sells is sales-ready from day one', () => {
  const f = facts({ crm: { leads: 12, won: 3, withValue: 5 } })
  const v = valuesOf(f)
  assert.equal(v.service, 'yes')
  assert.equal(v.deliver, 'yes')
  assert.equal(proposeReadiness(v, true).ready, 'selling')
})
ok('an existing business with a clear "no" is still in outreach, not research', () => {
  const v = valuesOf(facts({ income: 4000, diagnosis: diag({ price: 0 }) }))
  assert.equal(v.offer, 'no')
  assert.equal(proposeReadiness(v, true).ready, 'outreach')
})
ok('an audience and an offer without a sale give outreach; a diagnosis of "nothing yet" gives research', () => {
  const v = valuesOf(facts({ crm: { leads: 4, won: 0, withValue: 0 }, diagnosis: diag({ price: 900, revenue: 0, deals: 0 }) }))
  assert.equal(v.service, 'no')
  assert.equal(proposeReadiness(v, false).ready, 'outreach')
  const r = proposeReadiness(valuesOf(facts({ diagnosis: diag({ revenue: 0, deals: 0, sources: ['none'], price: 0 }) })), false)
  assert.equal(r.ready, 'research')
  assert.match(r.why, /חסר/)
})

const goalFacts = (over: Partial<GoalFacts> = {}): GoalFacts => ({
  readiness: 'selling',
  price: null,
  income: null,
  callRate: { value: DEFAULT_CALL_RATE, from: 'נקודת התחלה', isDefault: true },
  closeRate: { value: DEFAULT_CLOSE_RATE, from: 'נקודת התחלה', isDefault: true },
  hours: null,
  followUpsDue: null,
  ...over,
})
ok('without their data the goal is the starting point 50 → 5 → 1, and it says so', () => {
  const g = proposeGoal(goalFacts())
  assert.equal(g.targets.leads, 50)
  assert.equal(g.targets.calls, 5)
  assert.equal(g.targets.deals, 1)
  assert.equal(g.targets.income, null, 'no price and no income target: no income number is invented')
  assert.ok(g.defaults)
  assert.notEqual(g.note, '')
})
ok('their own conversion rates drive the funnel, and then there is no note', () => {
  const g = proposeGoal(goalFacts({ price: { value: 2000, from: 'CRM' }, income: { value: 6000, from: 'יעד' }, callRate: { value: 0.25, from: 'CRM', isDefault: false }, closeRate: { value: 0.5, from: 'CRM', isDefault: false } }))
  assert.equal(g.targets.deals, 3)
  assert.equal(g.targets.calls, 6)
  assert.equal(g.targets.leads, 24)
  assert.equal(g.targets.income, 6000)
  assert.equal(g.defaults, false)
  assert.equal(g.note, '')
})
ok('the free time caps the deals of the week, and the income follows the cap', () => {
  const g = proposeGoal(goalFacts({ hours: '2', price: { value: 1000, from: 'אבחון' }, income: { value: 5000, from: 'יעד' } }))
  assert.equal(g.targets.deals, 1)
  assert.equal(g.targets.income, 1000)
  assert.match(g.how.deals, /מוגבל/)
})
ok('at the research step there is no sales target, only the follow-ups that are due', () => {
  const g = proposeGoal(goalFacts({ readiness: 'research', followUpsDue: 2 }))
  assert.equal(g.targets.leads, null)
  assert.equal(g.targets.deals, null)
  assert.equal(g.targets.income, null)
  assert.equal(g.targets.followUps, 2)
})
ok('at the outreach step the funnel aims at one deal, and there is no deals target', () => {
  const g = proposeGoal(goalFacts({ readiness: 'outreach' }))
  assert.equal(g.targets.deals, null)
  assert.equal(g.targets.calls, 5)
})

const noFacts = (): TemplateFacts => Object.fromEntries(TEMPLATE_KEYS.map((k) => [k, { count: 0, doneToday: false, detail: '' }])) as TemplateFacts
const allNo = { service: 'no', audience: 'no', problem: 'no', offer: 'no', deliver: 'no' } as const
const allYes = { service: 'yes', audience: 'yes', problem: 'yes', offer: 'yes', deliver: 'yes' } as const
ok('a sales-ready customer gets sales templates only; a CRM line shows only when there is work for it', () => {
  const f = noFacts()
  f['open-quotes'] = { count: 2, doneToday: false, detail: '2 הצעות פתוחות' }
  const keys = templateLines(DEFAULT_TEMPLATES, 'selling', allYes, f).map((t) => t.key)
  assert.deepEqual(keys, ['open-quotes', 'outreach'], 'money that is close comes first, by the order of the team')
})
ok('a customer who is not ready gets the build templates, by the checks that failed', () => {
  const keys = templateLines(DEFAULT_TEMPLATES, 'research', allNo, noFacts()).map((t) => t.key)
  assert.deepEqual(keys, ['direction', 'research-calls', 'demand-check', 'first-offer'])
  const some = templateLines(DEFAULT_TEMPLATES, 'research', { ...allNo, service: 'yes', problem: 'yes', offer: 'yes' }, noFacts()).map((t) => t.key)
  assert.deepEqual(some, ['research-calls', 'demand-check'])
})
ok('a template turned off by the team never shows, and the max holds', () => {
  const off = DEFAULT_TEMPLATES.map((t) => (t.key === 'outreach' ? { ...t, active: false } : t))
  assert.ok(!templateLines(off, 'selling', allYes, noFacts()).some((t) => t.key === 'outreach'))
  assert.equal(templateLines(DEFAULT_TEMPLATES, 'outreach', allNo, noFacts(), 2).length, 2)
})
ok('who waits: a work in Yarin and Oran\'s check or a new version for the examiner waits on us; a fix waits on them', () => {
  assert.equal(lessonWaitsOnTeam({ check: 'waiting' }), true)
  assert.equal(lessonWaitsOnTeam({ check: 'none', fresh: true }), true)
  assert.equal(lessonWaitsOnTeam({ check: 'fix', fresh: true }), false)
  assert.equal(lessonWaitsOnTeam({ check: 'returned' }), false)
  assert.equal(lessonWaitsOnTeam({ check: 'none' }), false)
  assert.equal(waitingOf('waiting'), 'team')
  assert.equal(waitingOf('fix'), 'customer')
})
ok('every task says if it needs our approval: the team\'s choice wins, else team tasks yes, practice and self-closing tasks no', () => {
  assert.equal(needsApprovalOf({ source: 'team' }), true)
  assert.equal(needsApprovalOf({ source: 'coach' }), false)
  assert.equal(needsApprovalOf({ source: 'team', closeOn: 'lead' }), false)
  assert.equal(needsApprovalOf({ source: 'team', closeOn: 'lead', needsApproval: true }), true)
  assert.equal(needsApprovalOf({ source: 'team', needsApproval: false }), false)
})
ok('a task from a meeting summary that repeats a lesson still joins the lesson line', () => {
  const out = mergeDuplicates([
    line({ id: 'meeting:m1:0', title: 'ההצעה הראשונה שלי', level: 1, due: '2026-12-19' }),
    line({ id: 'lesson:7', group: 'lesson', title: 'ההצעה הראשונה שלי', level: 2, where: { label: 'לשיעור', path: '/level/b/task/2' } }),
    line({ id: 'meeting:m2:3', title: 'ההצעה הראשונה שלי', level: 3 }),
    line({ id: 'meeting:m2:4', title: 'לתקן לפי מה שדיברנו', link: '/level/b/task/2' }),
  ])
  assert.deepEqual(out.map((t) => t.id), ['lesson:7'])
  assert.equal(out[0]!.level, 1, 'the higher level of the meeting is kept')
  assert.equal(out[0]!.due, '2026-12-19')
  assert.equal(out[0]!.merged, 4)
})

console.log(`task rules: all ${n} checks pass`)
