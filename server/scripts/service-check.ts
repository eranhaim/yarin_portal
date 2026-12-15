// Checks the rules of the service centre (Yarin, 15 Dec, answer 5): the working days, the day rules, the alarm words
// and the classes of customers. The rules are pure, so no database is needed.
// Run: node server/scripts/service-check.ts
import assert from 'node:assert/strict'
import { alarmOf, classify, isWorkingDay, needsTeam, saysAway, stepOf, workingDaysBetween, type ServiceFacts } from '../src/service/rules.ts'

let n = 0
const ok = (name: string, fn: () => void) => {
  fn()
  n += 1
  console.log(`  ok  ${name}`)
}

// Tuesday 15 Dec 2026.
const TODAY = '2026-12-15'
const facts = (more: Partial<ServiceFacts> = {}): ServiceFacts => ({
  today: TODAY,
  lastExecDay: '2026-12-14',
  lastHeardDay: '2026-12-14',
  startDay: '2026-11-01',
  away: [],
  openTodo: 3,
  waitingTeam: 0,
  nextTask: 'לבנות את ההצעה',
  stuckPicks: [],
  stuckWorks: [],
  blocks: [],
  techOpen: [],
  calls14: null,
  deals14: null,
  lessons14: 1,
  business14: 1,
  signals: [],
  awayHint: null,
  ...more,
})

// ---------- Working days ----------
ok('Friday, Saturday and the holidays are rest days', () => {
  assert.equal(isWorkingDay('2026-12-18'), false)
  assert.equal(isWorkingDay('2026-12-19'), false)
  assert.equal(isWorkingDay('2026-12-20'), true)
  assert.equal(isWorkingDay('2026-09-21'), false, 'Yom Kippur')
  assert.equal(isWorkingDay('2027-04-22'), false, 'Pesach')
})
ok('a vacation that the team marked is not a working day', () => {
  assert.equal(isWorkingDay('2026-12-14', [{ from: '2026-12-13', to: '2026-12-17' }]), false)
})
ok('the working days between: today is not over, the weekend does not count', () => {
  assert.equal(workingDaysBetween('2026-12-14', TODAY), 0)
  assert.equal(workingDaysBetween('2026-12-13', TODAY), 1)
  assert.equal(workingDaysBetween('2026-12-10', TODAY), 2, 'Thursday → Tuesday: only Sunday and Monday')
  assert.equal(workingDaysBetween('2026-12-08', TODAY), 4)
  assert.equal(workingDaysBetween('2026-12-08', TODAY, [{ from: '2026-12-09', to: '2026-12-14' }]), 0)
})
ok('the steps of the day rules', () => {
  assert.deepEqual([0, 1, 2, 3, 6].map((d) => stepOf(d, 0)), [0, 1, 2, 3, 3])
  assert.equal(stepOf(7, 7), 7)
  assert.equal(stepOf(7, 2), 3, 'they answer: not a dropout check')
})

// ---------- The classes ----------
ok('worked yesterday: fine', () => assert.equal(classify(facts()).kind, 'fine'))
ok('1 working day with no execution: Adi reminds', () => {
  const r = classify(facts({ lastExecDay: '2026-12-13' }))
  assert.equal(r.kind, 'notExecuting')
  assert.equal(r.step, 1)
  assert.equal(needsTeam(r), false)
})
ok('2 working days: Adi looks for the block', () => {
  const r = classify(facts({ lastExecDay: '2026-12-10', lastHeardDay: '2026-12-10' }))
  assert.equal(r.step, 2)
  assert.equal(needsTeam(r), false)
})
ok('3 working days with no progress: the coach', () => {
  const r = classify(facts({ lastExecDay: '2026-12-08', lastHeardDay: '2026-12-14' }))
  assert.equal(r.step, 3)
  assert.equal(r.tone, 'danger')
  assert.equal(needsTeam(r), true)
  assert.equal(r.advice, 'בירור חסם ובניית תוכנית ביצוע')
})
ok('7 working days with no word and no activity: a personal dropout check', () => {
  const r = classify(facts({ lastExecDay: '2026-11-30', lastHeardDay: '2026-11-30' }))
  assert.equal(r.kind, 'dropout')
  assert.equal(r.step, 7)
})
ok('answers but does not execute for 7 days: the coach, not a dropout', () => {
  const r = classify(facts({ lastExecDay: '2026-11-30', lastHeardDay: '2026-12-14' }))
  assert.equal(r.kind, 'notExecuting')
  assert.equal(r.step, 3)
})
ok('does not answer Adi but executes: not at risk', () => {
  const r = classify(facts({ lastExecDay: '2026-12-14', lastHeardDay: '2026-11-20' }))
  assert.equal(r.kind, 'fine')
  assert.equal(r.step, 0)
})
ok('a vacation holds the count', () => {
  const r = classify(facts({ lastExecDay: '2026-12-03', lastHeardDay: '2026-12-03', away: [{ from: '2026-12-04', to: '2026-12-14' }] }))
  assert.equal(r.step, 0)
})
ok('they told Adi they are away: no coach alert yet', () => {
  const r = classify(facts({ lastExecDay: '2026-12-01', lastHeardDay: '2026-12-01', awayHint: 'אני בחו"ל עד שבוע הבא' }))
  assert.ok(r.step <= 2)
})
ok('only work that waits for us: never "not executing"', () => {
  const r = classify(facts({ lastExecDay: '2026-12-01', openTodo: 0, waitingTeam: 2 }))
  assert.equal(r.kind, 'waitingTeam')
  assert.equal(r.idleDays, 0)
  assert.equal(needsTeam(r), false)
})
ok('frustration goes to the team at once, even for a customer who works', () => {
  const r = classify(facts({ signals: [{ key: 'adi:1', alarm: 'frustration', source: 'adi', text: 'אני ממש מתוסכלת', at: new Date() }] }))
  assert.equal(r.kind, 'dropout')
  assert.equal(r.urgent, true)
  assert.equal(needsTeam(r), true)
})
ok('calls with no deal: stuck professionally, a sales-call analysis', () => {
  const r = classify(facts({ lastExecDay: '2026-12-10', calls14: 8, deals14: 0 }))
  assert.equal(r.kind, 'stuckPro')
  assert.equal(r.advice, 'ניתוח שיחות מכירה')
  assert.match(r.reason, /8 שיחות/)
})
ok('Adi found that it is not clear to them: stuck professionally', () => {
  assert.equal(classify(facts({ lastExecDay: '2026-12-10', blocks: [{ task: 'תמחור', reason: 'understanding' }] })).kind, 'stuckPro')
  assert.equal(classify(facts({ lastExecDay: '2026-12-10', blocks: [{ task: 'תמחור', reason: 'time' }] })).kind, 'notExecuting')
})
ok('an open technical problem: stuck technically, ours to fix', () => {
  const r = classify(facts({ lastExecDay: '2026-12-08', techOpen: ['המסמך לא נשמר'] }))
  assert.equal(r.kind, 'stuckTech')
  assert.equal(needsTeam(r), true)
})
ok('many lessons and no business activity: flagged', () => {
  const r = classify(facts({ lessons14: 7, business14: 0 }))
  assert.equal(r.kind, 'fine')
  assert.equal(r.learningOnly, true)
  assert.equal(needsTeam(r), true)
  assert.equal(classify(facts({ lessons14: 7, business14: 2 })).learningOnly, false)
})
ok('a new customer counts from the day the plan was given', () => {
  assert.equal(classify(facts({ lastExecDay: null, lastHeardDay: null, startDay: '2026-12-14' })).step, 0)
})

// ---------- The words ----------
ok('alarm words', () => {
  assert.equal(alarmOf('אני רוצה לעזוב את התוכנית'), 'leave')
  assert.equal(alarmOf('אני ממש מתוסכלת מזה'), 'frustration')
  assert.equal(alarmOf('יש לי תלונה על השירות'), 'complaint')
  assert.equal(alarmOf('אפשר לבטל את הפגישה של מחר?'), null)
  assert.equal(alarmOf('סיימתי את המשימה, תודה!'), null)
  assert.equal(alarmOf('מתוסכלת וגם רוצה להפסיק'), 'leave', 'the wish to stop wins')
})
ok('away words', () => {
  assert.equal(saysAway('אני בחו"ל עד יום ראשון'), true)
  assert.equal(saysAway('הייתי במילואים'), true)
  assert.equal(saysAway('עשיתי את המשימה'), false)
})

console.log(`\n${n} checks passed`)
