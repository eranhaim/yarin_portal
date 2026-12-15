// Checks the rules of the task system (Yarin, 15 Dec): the level of importance of a task, the joining of duplicate
// lines, and the choice of the day's tasks. The rules are pure, so no database is needed.
// Run: node server/scripts/tasks-check.ts
import assert from 'node:assert/strict'
import { autoLevel, byImportance, defaultMinutes, levelOf, levelOfText, mergeDuplicates, pickDay, sameTask, trackOf, type Level, type Mergeable, type Pickable } from '../src/tasks/priority.ts'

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

console.log(`task rules: all ${n} checks pass`)
