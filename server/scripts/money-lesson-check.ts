// Checks the rules that bring the "money map" lesson into the money area, on cases that were worked out by hand:
// reading amounts and months, the lesson as lines, and the merge (one source for each number, no double count, the
// customer's own numbers are never written over).
// Run: node server/scripts/money-lesson-check.ts
import assert from 'node:assert/strict'
import type { Worksheet, WorksheetAnswers } from '../src/game/content.ts'
import {
  amountOf,
  applyPick,
  gapsOf,
  stampCells,
  stampLesson,
  BUSINESS_INCOME_NAME,
  fromLesson,
  leftOf,
  mergeDebts,
  mergeLines,
  moneyFields,
  monthOf,
  readLesson,
  threeMonths,
  wantedOf,
  withoutSeeds,
  type Debt,
  type Line,
  type MergeOptions,
  type Want,
} from '../src/game/lessonMoneyRules.ts'

let checks = 0
const eq = (actual: unknown, expected: unknown, what: string) => {
  assert.deepEqual(actual, expected, what)
  checks += 1
}

// ---------- 1. Amounts: nothing is guessed ----------
eq(amountOf('1,200 ₪'), 1200, 'a sum with a comma and the shekel sign')
eq(amountOf('12.500'), 12500, 'a dot between thousands')
eq(amountOf('12.5'), 12.5, 'a real fraction')
eq(amountOf('3k'), 3000, 'thousands as k')
eq(amountOf('3 אלף'), 3000, 'thousands in Hebrew')
eq(amountOf('כ-4000 ש"ח'), 4000, 'about, with the currency')
eq(amountOf('0'), 0, 'zero is a real answer')
eq(amountOf(''), null, 'empty')
eq(amountOf('חסר נתון'), null, 'words')
eq(amountOf('2,000-3,000'), null, 'a range is not one number')
eq(amountOf('2000 עד 3000'), null, 'a range in words')
eq(amountOf('-500'), null, 'a negative sum')
eq(amountOf('9000000'), null, 'more than the limit')
eq(amountOf('9000000', 50_000_000), 9000000, 'a debt has a higher limit')

// ---------- 2. Months ----------
eq(monthOf('אוקטובר', '2026-12'), '2026-10', 'a Hebrew name, this year')
eq(monthOf('דצמבר', '2026-11'), '2025-12', 'a month after the limit is of last year')
eq(monthOf('ינואר 2026', '2026-12'), '2026-01', 'a name with a year')
eq(monthOf('10/26', '2026-12'), '2026-10', 'month/year')
eq(monthOf('2026-09', '2026-12'), '2026-09', 'year-month')
eq(monthOf('nov', '2026-12'), '2026-11', 'an English name')
eq(monthOf('חודש 10', '2026-12'), '2026-10', 'a month number from 4 up')
eq(monthOf('חודש 1', '2026-12'), null, '"month 1" is a place, not January')
eq(monthOf('2', '2026-12'), null, '"2" is a place, not February')
eq(monthOf('', '2026-12'), null, 'empty')
eq(threeMonths('2026-01'), ['2025-11', '2025-12', '2026-01'], 'three months over a year end')

// ---------- 3. The lesson's fields ----------
const table = (id: string, label: string, columns: string[]) => ({ id, type: 'table', label, columns, rows: 3 })
const worksheet = {
  sections: [
    {
      title: 'הכנסות',
      fields: [
        table('personal_income', 'הכנסות אישיות', ['מקור הכנסה', 'חודש 1', 'חודש 2', 'חודש 3']),
        table('business_income', 'הכנסות עסקיות', ['חודש', 'שווי עסקאות שנסגרו', 'כסף שהתקבל בפועל', 'הערות']),
      ],
    },
    {
      title: 'הוצאות',
      fields: [
        table('personal_expenses', 'הוצאות אישיות', ['הוצאה', 'סכום חודשי ממוצע', 'קבועה או משתנה']),
        table('business_expenses', 'הוצאות עסקיות', ['הוצאה', 'סכום חודשי ממוצע', 'קבועה או משתנה']),
        { id: 'unclear_expenses', type: 'list', label: 'הוצאות שלא ברור אם הן אישיות או עסקיות', columns: [], rows: 3 },
        { id: 'available_balance', type: 'short', label: 'יתרה זמינה', columns: [] },
        { id: 'liquid_savings', type: 'number', label: 'חסכונות נזילים', columns: [] },
        table('liabilities', 'התחייבויות', ['התחייבות', 'אישית או עסקית', 'יתרת חוב משוערת', 'החזר חודשי']),
      ],
    },
  ],
} as unknown as Worksheet
const fields = moneyFields(worksheet)!
assert.ok(fields, 'the money map is found')
eq(Object.keys(fields).sort(), ['balance', 'businessExpenses', 'businessIncome', 'liabilities', 'personalExpenses', 'personalIncome', 'savings', 'unclear'], 'every money field has its role')
eq(moneyFields({ sections: [{ title: 'x', fields: [table('offers', 'ההצעות שלי', ['הצעה', 'מחיר'])] }] } as unknown as Worksheet), null, 'another lesson is not the money map')
// The same lesson with other field ids is found by its labels and columns.
const renamed = JSON.parse(JSON.stringify(worksheet).replace(/"id":"(\w+)"/g, (_m, id) => `"id":"f_${id.length}_${id.slice(0, 3)}${id.slice(-3)}"`)) as Worksheet
eq(Object.keys(moneyFields(renamed) ?? {}).sort(), ['balance', 'businessExpenses', 'businessIncome', 'liabilities', 'personalExpenses', 'personalIncome', 'savings', 'unclear'], 'roles by label when the ids differ')

// ---------- 4. Reading the lesson ----------
// The customer started the lesson in December 2026 and wrote no month names: the three months are Sep, Oct, Nov.
const answers = {
  personal_income: [
    ['משכורת', '8,000', '8000', '8,500'],
    ['קצבת ילדים', '300', '', '300'],
    ['', '', '', ''],
  ],
  business_income: [
    ['חודש 1', '10,000', '6,000', 'לקוח אחד שילם בתשלומים'],
    ['חודש 2', '4000', '5,500', ''],
    ['חודש 3', '12000', 'עוד לא יודע', ''],
  ],
  personal_expenses: [
    ['שכר דירה', '4,000', 'קבועה'],
    ['אוכל', '2500', 'משתנה'],
    ['בילויים', '500-900', 'משתנה'],
  ],
  business_expenses: [
    ['תוכנות', '350', 'קבועה'],
    ['פרסום', '1,200', 'משתנה'],
    ['רואה חשבון', '400', ''],
  ],
  unclear_expenses: ['דלק', 'טלפון', ''],
  available_balance: 'בערך 3,000 בעו"ש',
  liquid_savings: 15000,
  liabilities: [
    ['הלוואה לרכב', 'אישית', '40,000', '1,100'],
    ['הלוואה לציוד', 'עסקית', '18,000', '900'],
    ['כרטיס אשראי', '', '6,000', '500'],
    ['חוב לספק', 'עסקי', '2,000', ''],
  ],
} as unknown as WorksheetAnswers

const money = readLesson(fields, answers, { started: '2026-12' })
eq(money.months, ['2026-09', '2026-10', '2026-11'], 'the three months before the lesson was started')
eq(money.monthsFrom, 'date', 'the months come from the date')
eq(money.business, {
  '2026-09': { deals: 10000, received: 6000, note: 'לקוח אחד שילם בתשלומים' },
  '2026-10': { deals: 4000, received: 5500, note: '' },
  '2026-11': { deals: 12000, received: null, note: '' },
}, 'the value of the deals and the money that came in stay apart')
eq(money.personalIncome, [
  { name: 'משכורת', values: { '2026-09': 8000, '2026-10': 8000, '2026-11': 8500 } },
  { name: 'קצבת ילדים', values: { '2026-09': 300, '2026-11': 300 } },
], 'personal income by month; an empty cell is not zero')
eq(money.personalExpenses.map((e) => [e.name, e.amount, e.kind]), [['שכר דירה', 4000, 'fixed'], ['אוכל', 2500, 'expense'], ['בילויים', null, 'expense']], 'a range gives no amount')
eq(money.businessExpenses.map((e) => [e.name, e.amount, e.kind]), [['תוכנות', 350, 'fixed'], ['פרסום', 1200, 'expense'], ['רואה חשבון', 400, 'expense']], 'no "fixed" written: a variable expense')
eq(money.liabilities.map((l) => [l.name, l.scope, l.left, l.monthly]), [
  ['הלוואה לרכב', 'personal', 40000, 1100],
  ['הלוואה לציוד', 'business', 18000, 900],
  ['כרטיס אשראי', 'unknown', 6000, 500],
  ['חוב לספק', 'business', 2000, null],
], 'liabilities by scope')
eq(money.unclear, ['דלק', 'טלפון'], 'expenses that are not placed')
eq(money.balance, { text: 'בערך 3,000 בעו"ש', savings: 15000 }, 'the balance and the savings')
eq(money.unread.map((u) => u.text), ['עוד לא יודע', '500-900'], 'the two cells that are not amounts are listed, not guessed')

// Month names written by the customer win over the date; rows from the newest month down are read that way.
const named = readLesson(fields, { ...answers, business_income: [['נובמבר', '100', '90', ''], ['אוקטובר', '80', '70', ''], ['ספטמבר', '60', '50', '']] } as unknown as WorksheetAnswers, { started: '2027-02' })
eq(named.months, ['2026-09', '2026-10', '2026-11'], 'the months that the customer wrote')
eq(named.monthsFrom, 'answers', 'the months come from the answers')
eq(named.business['2026-11']!.received, 90, 'November is the first row')
eq(named.personalIncome[0]!.values, { '2026-11': 8000, '2026-10': 8000, '2026-09': 8500 }, '"month 1" is the newest when the rows go down')
// A row with no month beside rows with months is not placed by a guess.
const mixed = readLesson(fields, { ...answers, business_income: [['אוקטובר', '80', '70', ''], ['', '60', '50', '']] } as unknown as WorksheetAnswers, { started: '2026-12' })
eq(Object.keys(mixed.business), ['2026-10'], 'only the named row is used')
eq(mixed.unread.some((u) => u.where.includes('חודש לא ברור')), true, 'the other row is listed')
// The customer sets the months in the money area.
eq(readLesson(fields, answers, { started: '2026-12', anchor: '2026-08' }).months, ['2026-06', '2026-07', '2026-08'], 'the months that the customer set')

// ---------- 5. The lesson as lines ----------
const wanted = wantedOf(money)
const M = ['2026-09', '2026-10', '2026-11'] as const
const all = (n: number) => ({ [M[0]]: n, [M[1]]: n, [M[2]]: n })
eq(wanted.business, [
  { origin: 'l02:bi', kind: 'income', name: BUSINESS_INCOME_NAME, values: { [M[0]]: 6000, [M[1]]: 5500 } },
  { origin: 'l02:be:תוכנות', kind: 'fixed', name: 'תוכנות', values: all(350) },
  { origin: 'l02:be:פרסום', kind: 'expense', name: 'פרסום', values: all(1200) },
  { origin: 'l02:be:רואה חשבון', kind: 'expense', name: 'רואה חשבון', values: all(400) },
  { origin: 'l02:br:הלוואה לציוד', kind: 'debt', name: 'הלוואה לציוד', values: all(900) },
], 'the business lines: money that came in (not the value of the deals), each expense, the repayment')
eq(wanted.personal.map((w) => [w.origin, w.kind, Object.keys(w.values).length]), [
  ['l02:pi:משכורת', 'income', 3],
  ['l02:pi:קצבת ילדים', 'income', 2],
  ['l02:pe:שכר דירה', 'fixed', 3],
  ['l02:pe:אוכל', 'expense', 3],
  ['l02:pe:בילויים', 'expense', 0],
  ['l02:pr:הלוואה לרכב', 'debt', 3],
], 'the personal lines')
eq(wanted.businessDebts, [
  { origin: 'l02:bd:הלוואה לציוד', name: 'הלוואה לציוד', left: 18000, monthly: 900 },
  { origin: 'l02:bd:חוב לספק', name: 'חוב לספק', left: 2000, monthly: null },
], 'the business debts')
eq(wanted.personalDebts, [{ origin: 'l02:pd:הלוואה לרכב', name: 'הלוואה לרכב', left: 40000, monthly: 1100 }], 'the personal debts')
eq(wanted.unplaced, ['כרטיס אשראי'], 'a liability with no scope is in no table')
// Two rows with one name stay two lines.
const twice = wantedOf({ ...money, businessExpenses: [{ name: 'ביטוח', amount: 100, kind: 'fixed' }, { name: 'ביטוח', amount: 200, kind: 'fixed' }] })
eq(twice.business.filter((w) => w.kind === 'fixed').map((w) => w.origin), ['l02:be:ביטוח', 'l02:be:ביטוח~2'], 'rows with one name')

// ---------- 6. The merge into an empty table ----------
let n = 0
const options = (over: Partial<MergeOptions> = {}): MergeOptions => ({ removed: new Set(), choices: {}, hold: true, max: 80, newId: () => `id${++n}`, ...over })
const first = mergeLines([], wanted.business, options())
eq(first.lines.length, 5, 'five business lines')
eq(first.held, [], 'nothing waits')
// September by hand: 6,000 in; 350 + 1,200 + 400 = 1,950 expenses; 900 repayment. Left: 6,000 - 1,950 - 900 = 3,150.
eq(leftOf(first.lines, '2026-09'), 3150, 'what is left in September')
// October: 5,500 - 1,950 - 900 = 2,650. November: the money that came in is not known, so nothing is claimed.
eq(leftOf(first.lines, '2026-10'), 2650, 'what is left in October')
eq(leftOf(first.lines, '2026-11'), null, 'November has no income yet: unknown, not a loss')

// Running it again changes nothing (no duplicates).
const again = mergeLines(first.lines, wanted.business, options())
eq(again.lines, first.lines, 'a second run is the same table')

// ---------- 7. A correction in the lesson updates; a number typed in the money area is kept ----------
const typed: Line[] = first.lines.map((l) => (l.name === 'פרסום' ? { ...l, values: { ...l.values, '2026-10': 1500 } } : l))
const fixedLesson: Want[] = wanted.business.map((w) => (w.name === 'פרסום' ? { ...w, values: all(1000) } : w.name === 'תוכנות' ? { ...w, values: all(380), name: 'תוכנות ומנויים' } : w))
const second = mergeLines(typed, fixedLesson, options())
const ads = second.lines.find((l) => l.origin === 'l02:be:פרסום')!
eq(ads.values, { '2026-09': 1000, '2026-10': 1500, '2026-11': 1000 }, 'the typed cell stays at 1,500; the other two follow the fix to 1,000')
const tools = second.lines.find((l) => l.origin === 'l02:be:תוכנות')!
eq([tools.name, tools.values], ['תוכנות ומנויים', all(380)], 'a line that was not touched follows the lesson, the name too (one line, not two)')
eq(second.lines.length, 5, 'still five lines')
// The lesson is fixed again: the typed cell is still the customer's.
const third = mergeLines(second.lines, fixedLesson.map((w) => (w.name === 'פרסום' ? { ...w, values: all(900) } : w)), options())
eq(third.lines.find((l) => l.origin === 'l02:be:פרסום')!.values, { '2026-09': 900, '2026-10': 1500, '2026-11': 900 }, 'and it stays theirs after the next fix')
// A cell that the customer cleared in the money area stays clear.
const cleared = mergeLines(first.lines.map((l) => (l.name === 'רואה חשבון' ? { ...l, values: { '2026-09': 400, '2026-10': 400 } } : l)), wanted.business, options())
eq(cleared.lines.find((l) => l.name === 'רואה חשבון')!.values, { '2026-09': 400, '2026-10': 400 }, 'a cleared cell is not filled again')
// A renamed line keeps its name and still follows the numbers.
const renamedLine = mergeLines(first.lines.map((l) => (l.name === 'תוכנות' ? { ...l, name: 'מנויים' } : l)), fixedLesson, options())
const kept = renamedLine.lines.find((l) => l.origin === 'l02:be:תוכנות')!
eq([kept.name, kept.values], ['מנויים', all(380)], 'the customer\'s name stays; the numbers follow')

// ---------- 8. Removed lines and rows that leave the lesson ----------
const removedRun = mergeLines(first.lines.filter((l) => l.name !== 'פרסום'), wanted.business, options({ removed: new Set(['l02:be:פרסום']) }))
eq(removedRun.lines.some((l) => l.name === 'פרסום'), false, 'a line that the customer removed does not come back')
const withoutRow = wanted.business.filter((w) => w.name !== 'פרסום' && w.name !== 'רואה חשבון')
const gone = mergeLines(typed, withoutRow, options())
eq(gone.lines.some((l) => l.name === 'רואה חשבון'), false, 'a row that left the lesson takes its untouched line with it')
const stayed = gone.lines.find((l) => l.name === 'פרסום')!
eq([stayed.origin.startsWith('l02:gone:'), fromLesson(stayed.origin), stayed.values['2026-10']], [true, false, 1500], 'a line that the customer changed stays as theirs')
// It is theirs now: if the row comes back to the lesson, the month waits (no double count).
const back = mergeLines(gone.lines, wanted.business, options())
eq(back.held.map((h) => [h.key, h.lesson]), [['expenses:2026-09', 1600], ['expenses:2026-10', 1600], ['expenses:2026-11', 1600]], 'the returned rows wait beside the customer\'s own line')

// ---------- 9. A month that already has the customer's own numbers ----------
const own: Line[] = [
  { id: 'a', kind: 'income', name: 'מכירות', values: { '2026-10': 7000 }, origin: '', synced: null },
  { id: 'b', kind: 'expense', name: 'ספקים', values: { '2026-09': 800 }, origin: '', synced: null },
]
const held = mergeLines(own, wanted.business, options())
eq(held.held, [
  { key: 'expenses:2026-09', group: 'expenses', month: '2026-09', lesson: 1950, table: 800 },
  { key: 'income:2026-10', group: 'income', month: '2026-10', lesson: 5500, table: 7000 },
], 'the lesson\'s numbers wait in the two months that have the customer\'s own')
eq(held.lines.find((l) => l.id === 'a')!.values, { '2026-10': 7000 }, 'the customer\'s income is as it was')
eq(held.lines.find((l) => l.origin === 'l02:bi')!.values, { '2026-09': 6000 }, 'the lesson\'s income is in the free month only')
// October income: 7,000, not 12,500. September expenses: 800, not 2,750.
const sum = (lines: Line[], kinds: string[], month: string) => lines.reduce((s, l) => s + (kinds.includes(l.kind) ? (l.values[month] ?? 0) : 0), 0)
eq(sum(held.lines, ['income'], '2026-10'), 7000, 'October income is not counted twice')
eq(sum(held.lines, ['fixed', 'expense'], '2026-09'), 800, 'September expenses are not counted twice')
eq(sum(held.lines, ['fixed', 'expense'], '2026-10'), 1950, 'October expenses come from the lesson')
// "Add them": the lesson's numbers come in beside the customer's.
const added = mergeLines(held.lines, wanted.business, options({ choices: { 'income:2026-10': 'add' } }))
eq(sum(added.lines, ['income'], '2026-10'), 12500, 'after "add": 7,000 + 5,500')
eq(added.held.map((h) => h.key), ['expenses:2026-09'], 'the other month still waits')
// "They are already in my numbers": nothing is added, and nothing waits.
const skipped = mergeLines(held.lines, wanted.business, options({ choices: { 'income:2026-10': 'skip', 'expenses:2026-09': 'skip' } }))
eq([sum(skipped.lines, ['income'], '2026-10'), sum(skipped.lines, ['fixed', 'expense'], '2026-09'), skipped.held], [7000, 800, []], 'after "skip": the customer\'s numbers only')
// The personal table has no hold: it holds only what the lesson and the customer put there.
eq(mergeLines([{ id: 'p', kind: 'income', name: 'שכר', values: { '2026-10': 1 }, origin: '', synced: null }], wanted.personal, options({ hold: false })).held, [], 'no hold in the personal table')

// ---------- 10. The table's line limit ----------
const tight = mergeLines(own, wanted.business, options({ max: 4, choices: { 'income:2026-10': 'add', 'expenses:2026-09': 'add' } }))
eq([tight.lines.length, tight.full], [4, 3], 'two lines fit, three are reported as not fitting')

// ---------- 11. The starting table: the rough numbers step aside ----------
const start: Line[] = [
  { id: 's1', kind: 'income', name: 'הכנסות (מהעדכון החודשי)', values: { '2026-08': 2500, '2026-10': 3000 }, origin: '', synced: null },
  { id: 's2', kind: 'income', name: 'מכירות', values: {}, origin: '', synced: null },
  { id: 's3', kind: 'expense', name: 'הוצאות (מהעדכון החודשי)', values: { '2026-10': 200 }, origin: '', synced: null },
]
const stepped = withoutSeeds(start, { income: 'הכנסות (מהעדכון החודשי)', expenses: 'הוצאות (מהעדכון החודשי)' }, wanted.business)
eq(stepped.map((l) => [l.id, l.values]), [['s1', { '2026-08': 2500 }]], 'August (not in the lesson) stays; October is the lesson\'s; empty lines go')
const fromStart = mergeLines(stepped, wanted.business, options())
eq([fromStart.held, sum(fromStart.lines, ['income'], '2026-10'), sum(fromStart.lines, ['income'], '2026-08')], [[], 5500, 2500], 'October: 5,500 from the lesson, not 8,500')

// ---------- 12. Debts ----------
const debts1 = mergeDebts([], wanted.businessDebts, options())
eq(debts1.debts.map((d) => [d.name, d.left, d.monthly]), [['הלוואה לציוד', 18000, 900], ['חוב לספק', 2000, null]], 'the debts come in')
// The customer pays and updates what is left here; the lesson is fixed later (the repayment was 950).
const paid: Debt[] = debts1.debts.map((d) => (d.name === 'הלוואה לציוד' ? { ...d, left: 17100 } : d))
const debts2 = mergeDebts(paid, wanted.businessDebts.map((d) => (d.name === 'הלוואה לציוד' ? { ...d, monthly: 950, left: 18500 } : d)), options())
eq(debts2.debts.map((d) => [d.name, d.left, d.monthly]), [['הלוואה לציוד', 17100, 950], ['חוב לספק', 2000, null]], 'what is left stays as the customer set it; the repayment follows the lesson')
eq(mergeDebts(debts1.debts, [], options()).debts, [], 'a debt that left the lesson and was not touched goes')
eq(mergeDebts(paid, [], options()).debts.map((d) => [d.name, d.origin.startsWith('l02:gone:')]), [['הלוואה לציוד', true]], 'a debt that the customer updated stays')
eq(mergeDebts([], wanted.businessDebts, options({ removed: new Set(['l02:bd:חוב לספק']) })).debts.length, 1, 'a removed debt does not come back')

// ---------- 13. Gaps between the lesson and the money area; source, date and history of each cell ----------
// Lesson 02 is the first input; after it the money area is the source of truth. The customer typed 1,500 for October
// advertising while the lesson says 1,000: one gap, and the customer picks the right number.
const gapsNow = gapsOf(second.lines, 'business')
eq(gapsNow.map((g) => [g.name, g.month, g.lesson, g.finance]), [['פרסום', '2026-10', 1000, 1500]], 'one gap: October advertising, 1,000 in the lesson and 1,500 here')
eq(gapsOf(first.lines, 'business'), [], 'no gap when the money area follows the lesson')
eq(gapsOf(gone.lines, 'business'), [], 'a line that left the lesson has no gap (it is the customer\'s now)')
// "The lesson is right": the cell takes the lesson's number and follows the lesson again. One cell; no line is added.
const pickLesson = second.lines.map((l) => ({ ...l, values: { ...l.values } }))
eq(applyPick(pickLesson, { table: 'business', line: ads.id, month: '2026-10', value: 'lesson' }, '2026-12-15T10:00:00.000Z'), true, 'the pick is applied')
const adsPicked = pickLesson.find((l) => l.id === ads.id)!
eq([adsPicked.values['2026-10'], pickLesson.length, gapsOf(pickLesson, 'business')], [1000, 5, []], 'October is 1,000, still five lines, no gap')
eq([adsPicked.cells?.['2026-10']?.s, adsPicked.cells?.['2026-10']?.h?.[0]?.v], ['lesson', 1500], 'the cell says "the lesson", and remembers the 1,500')
const followsAgain = mergeLines(pickLesson, fixedLesson.map((w) => (w.name === 'פרסום' ? { ...w, values: all(900) } : w)), options())
eq(followsAgain.lines.find((l) => l.id === ads.id)!.values['2026-10'], 900, 'after the pick, a fix in the lesson updates the cell again')
// "My number is right": the number stays and the gap goes, until the lesson itself changes.
const pickOwn = second.lines.map((l) => ({ ...l, values: { ...l.values } }))
applyPick(pickOwn, { table: 'business', line: ads.id, month: '2026-10', value: 'finance' }, '2026-12-15T10:00:00.000Z')
eq([pickOwn.find((l) => l.id === ads.id)!.values['2026-10'], gapsOf(pickOwn, 'business')], [1500, []], 'the 1,500 stays and no gap shows')
const lessonMoves = mergeLines(pickOwn, fixedLesson.map((w) => (w.name === 'פרסום' ? { ...w, values: all(1100) } : w)), options())
eq(gapsOf(lessonMoves.lines, 'business').map((g) => [g.month, g.lesson, g.finance]), [['2026-10', 1100, 1500]], 'the lesson changed to 1,100: the gap shows again')
eq(applyPick(pickOwn, { table: 'business', line: ads.id, month: '2026-09', value: 'lesson' }, 'x'), true, 'a pick on a month without a gap does no harm')
eq(applyPick(pickOwn, { table: 'business', line: 'no-such-line', month: '2026-10', value: 'lesson' }, 'x'), false, 'a pick on an unknown line does nothing')
// Each cell keeps its source, its date and its history (at most 4 earlier numbers).
let meta = stampCells({}, { '2026-10': 100 }, null, 'lesson', 't1')
eq(meta, { '2026-10': { s: 'lesson', at: 't1' } }, 'a new number: the source and the date')
meta = stampCells({ '2026-10': 100 }, { '2026-10': 150 }, meta, 'customer', 't2')
eq(meta?.['2026-10'], { s: 'customer', at: 't2', h: [{ v: 100, s: 'lesson', at: 't1' }] }, 'a change: the old number goes into the history')
for (let i = 3; i <= 8; i++) meta = stampCells({ '2026-10': i }, { '2026-10': i + 1 }, meta, 'customer', `t${i}`)
eq(meta?.['2026-10']?.h?.length, 4, 'the history keeps the last 4 numbers')
const same = { '2026-10': { s: 'lesson' as const, at: 't1' } }
eq(stampCells({ '2026-10': 5 }, { '2026-10': 5 }, same, 'customer', 't9') === same, true, 'no change: the same meta (nothing is written)')
// The lesson stamps the cells it writes; a run that changes nothing does not stamp.
const stamped = mergeLines([], wanted.business, options())
stampLesson([], stamped.lines, 't0')
eq(stamped.lines.every((l) => Object.values(l.cells ?? {}).every((c) => c.s === 'lesson' && c.at === 't0')), true, 'the first run: every cell says "the lesson"')
const rerun = mergeLines(stamped.lines, wanted.business, options())
stampLesson(stamped.lines, rerun.lines, 't1')
eq(rerun.lines, stamped.lines, 'a second run is the same table, with the same dates')

console.log(`money-lesson-check: ${checks} checks passed`)
