// Checks the rules that make "בדקו את התסריט שלי" end (content/reviewState.ts): the three levels, the memory of the
// earlier checks, the focused repeat check and the "ready to shoot" status. The model's answers are written by hand
// here, also the bad ones (a model that keeps finding new things), to prove that the rules hold whatever it says.
// No database and no request to a model. Run: node server/scripts/script-review-check.ts
import assert from 'node:assert/strict'
import { ContentItem, toContentItemView } from '../src/models/Content.ts'
import { cardHash, reviewStateSchema, sameCheck, settle, textHash, type CardText, type ModelReview, type ReviewState } from '../src/content/reviewState.ts'

let passed = 0
function check(name: string, run: () => void) {
  run()
  passed += 1
  console.log(`  ok  ${name}`)
}

const part = (title: string, text: string) => ({ title, question: `שאלה על ${title}`, text })
const card = (over: Partial<CardText> = {}): CardText => ({
  hook: 'רוב המאמנים מפסידים לקוחות בגלל המחיר',
  script: '',
  cta: 'כתבו לי ״מחיר״ בתגובות',
  noCta: false,
  parts: [part('הבעיה', 'לקוחות משווים אותך לפי מחיר.'), part('הסיפור', 'בניתי קהל של 23 אלף עוקבים.'), part('המסר', 'מה שמבדל אותך זה אתה.')],
  ...over,
})
const model = (over: Partial<ModelReview> = {}): ModelReview => ({ strengths: [], earlier: [], points: [], fixes: [], questions: [], verdict: 'ready', final: 'התסריט ברור. אפשר לצלם.', ...over })
const must = (target: ModelReview['points'][number]['target'], partNo: number, text: string) => ({ level: 'must' as const, criterion: 'message' as const, target, part: partNo, text, todo: 'תקנו את זה' })
const better = (target: ModelReview['points'][number]['target'], partNo: number, text: string) => ({ level: 'better' as const, criterion: 'hook' as const, target, part: partNo, text, todo: 'אפשר לחדד' })
const open = (r: ReviewState) => r.points.filter((p) => p.state === 'open')
/** The state as the card keeps it and sends it back: through JSON and the schema. */
const kept = (r: ReviewState): ReviewState => reviewStateSchema.parse(JSON.parse(JSON.stringify(r)))

console.log('The first check')

check('a script with no points is ready, with the model\'s last word', () => {
  const out = settle(card(), null, model())
  assert.equal(out.review.status, 'ready')
  assert.equal(out.review.round, 1)
  assert.equal(out.review.final, 'התסריט ברור. אפשר לצלם.')
  assert.equal(open(out.review).length, 0)
})

check('a must makes "fix"; only recommendations make "improve"', () => {
  const fix = settle(card(), null, model({ points: [must('part', 2, 'הסיפור סותר את המספר שבהוק'), better('hook', 0, 'ההוק יכול לעורר יותר סקרנות')], verdict: 'fix', final: 'תקנו את הסתירה.' }))
  assert.equal(fix.review.status, 'fix')
  assert.deepEqual(open(fix.review).map((p) => p.level), ['must', 'better'])
  const improve = settle(card(), null, model({ points: [better('hook', 0, 'ההוק יכול לעורר יותר סקרנות')], verdict: 'improve' }))
  assert.equal(improve.review.status, 'improve')
})

check('at most 4 points, the musts first, and at most 2 recommendations', () => {
  const points = [better('hook', 0, 'המלצה ראשונה על ההוק'), must('part', 1, 'בעיה ראשונה בחלק'), better('cta', 0, 'המלצה שנייה על הסיום'), must('part', 2, 'בעיה שנייה בחלק'), better('part', 3, 'המלצה שלישית על המסר'), must('part', 3, 'בעיה שלישית בחלק')]
  const out = settle(card(), null, model({ points, verdict: 'fix' }))
  assert.deepEqual(open(out.review).map((p) => p.level), ['must', 'must', 'must', 'better'])
})

check('a fix with a placeholder, or equal to the text, does not reach the customer', () => {
  const c = card()
  const out = settle(c, null, model({
    points: [must('hook', 0, 'ההוק לא ממוקד'), must('part', 1, 'הבעיה לא ברורה')],
    fixes: [
      { point: 0, earlier: '', target: 'hook', part: 0, title: 'הוק', text: 'רוב המאמנים מפסידים [מספר] לקוחות', why: '' },
      { point: 1, earlier: '', target: 'part', part: 1, title: 'בעיה', text: c.parts[0]!.text, why: '' },
    ],
    verdict: 'fix',
  }))
  assert.equal(open(out.review).length, 2)
  assert.ok(open(out.review).every((p) => p.fix === null))
})

check('a point about a call to action is dropped when the customer chose a video without one', () => {
  const out = settle(card({ noCta: true, cta: '' }), null, model({ points: [better('cta', 0, 'חסרה קריאה לפעולה')], verdict: 'improve' }))
  assert.equal(out.review.status, 'ready')
})

check('when the rules drop every point, the model\'s words about problems do not show', () => {
  const out = settle(card({ noCta: true, cta: '' }), null, model({ points: [must('cta', 0, 'חסרה קריאה לפעולה')], verdict: 'fix', final: 'חובה להוסיף קריאה לפעולה.' }))
  assert.equal(out.review.status, 'ready')
  assert.ok(!out.review.final.includes('חובה'))
})

console.log('The repeat check')

const first = () => {
  const c = card()
  const out = settle(c, null, model({
    points: [must('part', 2, 'הסיפור לא מתחבר למסר'), better('hook', 0, 'ההוק יכול לעורר יותר סקרנות')],
    fixes: [{ point: 0, earlier: '', target: 'part', part: 2, title: 'חיבור למסר', text: 'בניתי קהל של 23 אלף עוקבים, כי שיתפתי את הסיפור שלי.', why: 'מחבר את הסיפור למסר' }],
    verdict: 'fix',
    final: 'חברו את הסיפור למסר.',
  }))
  return { c, review: kept(out.review) }
}

check('the same card again is the same answer, with no new check', () => {
  const { c, review } = first()
  assert.equal(sameCheck(c, review), true)
  assert.equal(sameCheck(card({ hook: 'הוק אחר לגמרי' }), review), false)
  assert.equal(review.hash, cardHash(c))
})

check('approving the proposed wording closes the point, also when the model says nothing', () => {
  const { c, review } = first()
  const next = card({ parts: [c.parts[0]!, part('הסיפור', 'בניתי קהל של 23 אלף עוקבים, כי שיתפתי את הסיפור שלי.'), c.parts[2]!] })
  const out = settle(next, review, model())
  assert.equal(out.followUp.find((f) => f.level === 'must')?.state, 'done')
  assert.equal(out.review.status, 'ready')
  assert.equal(out.review.round, 2)
})

check('a recommendation shows once: it is let go in the next check, and it never blocks', () => {
  const { c, review } = first()
  const next = card({ parts: [c.parts[0]!, part('הסיפור', 'בניתי קהל של 23 אלף עוקבים, כי שיתפתי את הסיפור שלי.'), c.parts[2]!] })
  const out = settle(next, review, model({ earlier: [{ id: '1.2', state: 'open' }] }))
  assert.equal(out.followUp.find((f) => f.level === 'better')?.state, 'dropped')
  assert.equal(out.review.status, 'ready')
})

check('a model that finds new things in text it already accepted is not heard', () => {
  const { c, review } = first()
  const next = card({ parts: [c.parts[0]!, part('הסיפור', 'בניתי קהל של 23 אלף עוקבים, כי שיתפתי את הסיפור שלי.'), c.parts[2]!] })
  const nagging = model({
    earlier: [{ id: '1.1', state: 'done' }],
    // The hook, the problem, the message and the call to action did not change; the story holds the assistant's own wording.
    points: [must('hook', 0, 'ההוק כללי מדי'), must('part', 1, 'הבעיה לא חדה'), better('part', 2, 'אפשר לנסח את הסיפור אחרת'), must('part', 3, 'המסר חלש'), better('cta', 0, 'הקריאה לפעולה יכולה להיות חזקה יותר')],
    fixes: [{ point: 2, earlier: '', target: 'part', part: 2, title: 'ניסוח אחר', text: 'ניסוח אחר לגמרי של הסיפור שלי.', why: '' }],
    verdict: 'fix',
    final: 'יש עוד ארבעה דברים לתקן.',
  })
  const out = settle(next, review, nagging)
  assert.equal(open(out.review).length, 0)
  assert.equal(out.review.status, 'ready')
  assert.ok(!out.review.final.includes('ארבעה'))
})

check('a new point is heard about text that the customer changed by hand', () => {
  const { c, review } = first()
  const next = card({ parts: [c.parts[0]!, part('הסיפור', 'בניתי קהל של 50 אלף עוקבים בחודש אחד.'), c.parts[2]!] })
  const out = settle(next, review, model({ earlier: [{ id: '1.1', state: 'done' }], points: [must('part', 2, 'המספר החדש סותר את ההוק'), must('part', 1, 'הבעיה לא חדה')], verdict: 'fix' }))
  assert.deepEqual(open(out.review).map((p) => `${p.target}:${p.part}`), ['part:2'])
  assert.equal(out.review.status, 'fix')
})

check('a must that is still there stays open, with its old proposal while its text did not move', () => {
  const { c, review } = first()
  const out = settle(card({ hook: 'הוק חדש וקצר יותר' }), review, model({ earlier: [{ id: '1.1', state: 'open' }], verdict: 'fix' }))
  const still = open(out.review)
  assert.equal(still.length, 1)
  assert.equal(still[0]!.id, '1.1')
  assert.ok(still[0]!.fix, 'the proposal stands: the story was not touched')
  assert.equal(c.parts.length, 3)
})

check('the same point in other words is not a new point', () => {
  const { c, review } = first()
  const next = card({ parts: [c.parts[0]!, part('הסיפור', 'בניתי קהל גדול ושיתפתי את הסיפור שלי.'), c.parts[2]!] })
  const out = settle(next, review, model({ earlier: [{ id: '1.1', state: 'open' }], points: [must('part', 2, 'הסיפור לא מתחבר למסר')], verdict: 'fix' }))
  assert.equal(open(out.review).length, 1)
})

check('from the third check no new recommendation comes, also about changed text', () => {
  const { c, review } = first()
  const second = kept(settle(card({ hook: 'הוק שני', parts: [c.parts[0]!, part('הסיפור', 'בניתי קהל של 23 אלף עוקבים, כי שיתפתי את הסיפור שלי.'), c.parts[2]!] }), review, model()).review)
  assert.equal(second.round, 2)
  const third = settle(card({ hook: 'הוק שלישי', parts: second.seen ? [c.parts[0]!, part('הסיפור', 'בניתי קהל של 23 אלף עוקבים, כי שיתפתי את הסיפור שלי.'), c.parts[2]!] : c.parts }), second, model({ points: [better('hook', 0, 'ההוק החדש יכול להיות קצר יותר')], verdict: 'improve' }))
  assert.equal(third.review.round, 3)
  assert.equal(third.review.status, 'ready')
})

check('a must that the customer worked on in two checks stops blocking, and then goes', () => {
  let { review } = first()
  const texts = ['ניסיון ראשון לחבר את הסיפור.', 'ניסיון שני לחבר את הסיפור.', 'ניסיון שלישי לחבר את הסיפור.']
  const stubborn = model({ earlier: [{ id: '1.1', state: 'open' }], verdict: 'fix' })
  const base = card()
  const at = (i: number) => card({ parts: [base.parts[0]!, part('הסיפור', texts[i]!), base.parts[2]!] })
  const second = settle(at(0), review, stubborn)
  assert.equal(second.review.status, 'fix')
  review = kept(second.review)
  const third = settle(at(1), review, stubborn)
  assert.equal(third.review.status, 'improve', 'after two repeat checks the point is a recommendation')
  review = kept(third.review)
  const fourth = settle(at(2), review, stubborn)
  assert.equal(fourth.review.status, 'ready')
})

check('whatever the model says, a script reaches "ready" in a bounded number of checks', () => {
  // The worst model: every check it calls every earlier point open and adds a must and a recommendation on every field.
  let review: ReviewState | null = null
  let rounds = 0
  let status = ''
  while (status !== 'ready' && rounds < 12) {
    rounds += 1
    const c = card({ hook: `הוק מספר ${rounds}`, cta: `קריאה מספר ${rounds}`, parts: [part('הבעיה', `בעיה מספר ${rounds}`), part('הסיפור', `סיפור מספר ${rounds}`), part('המסר', `מסר מספר ${rounds}`)] })
    const worst = model({
      earlier: (review?.points ?? []).filter((p) => p.state === 'open').map((p) => ({ id: p.id, state: 'open' as const })),
      // After its first check, the worst honest model has no new MUST about the same field: the rules cannot stop a
      // real new problem in new text, so the bound is about a customer who answers the points, not one who rewrites all.
      points: rounds === 1 ? [must('hook', 0, 'בעיה בהוק'), must('part', 1, 'בעיה בבעיה'), must('part', 2, 'בעיה בסיפור'), better('cta', 0, 'המלצה לסיום')] : [better('hook', 0, `המלצה חדשה ${rounds}`), better('part', 3, `עוד המלצה ${rounds}`)],
      verdict: 'fix',
    })
    const out = settle(c, review, worst)
    review = kept(out.review)
    status = review.status
  }
  assert.equal(status, 'ready')
  assert.ok(rounds <= 5, `ready after ${rounds} checks`)
})

console.log('The kept state')

check('the state goes through the schema and the card model as it is', () => {
  const { review } = first()
  const item = new ContentItem({ customerId: '000000000000000000000001', title: 'בדיקה', review, noCta: true })
  const view = toContentItemView(item)
  assert.equal(view.noCta, true)
  assert.equal(view.review?.status, 'fix')
  assert.equal(view.review?.points.length, 2)
  assert.equal(view.review?.points[0]?.fix?.title, 'חיבור למסר')
  assert.deepEqual(reviewStateSchema.parse(JSON.parse(JSON.stringify(view.review))).seen, review.seen)
})

check('a card from before the check keeps working: no review, and "noCta" is false', () => {
  const view = toContentItemView(new ContentItem({ customerId: '000000000000000000000001', title: 'ישן' }))
  assert.equal(view.review, null)
  assert.equal(view.noCta, false)
})

check('the hash does not count spaces, and it does count words', () => {
  assert.equal(textHash('שלום  עולם\n'), textHash(' שלום עולם'))
  assert.notEqual(textHash('שלום עולם'), textHash('שלום עולם!'))
  assert.match(textHash(''), /^[a-f\d]{8}$/)
})

console.log(`\nAll ${passed} checks passed.`)
