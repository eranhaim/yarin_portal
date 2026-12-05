// Tries Adi's meeting work without WhatsApp, on a temporary customer with no phone (nothing can be sent):
// the meeting summary in her answers, professional questions, decisions, payments, a task that does not move,
// the preparation for a meeting and the check of an overdue task. The customer is deleted at the end.
// Usage (from server/): node --env-file=../.env scripts/adi-meetings-try.ts
import { randomBytes } from 'node:crypto'
import { compose, israelAt, meetingValues, overdueValues, prepMomentOf, testReply } from '../src/adi/engine.ts'
import { adiSettings } from '../src/adi/settings.ts'
import { connectDb, disconnectDb } from '../src/db.ts'
import { AdiMeeting, AdiMessage, AdiThread, AdiTicket } from '../src/models/Adi.ts'
import { Customer } from '../src/models/Customer.ts'
import { Plan } from '../src/models/Plan.ts'
import { israelTime } from '../src/whatsapp/notify.ts'

const DAY = 86_400_000
let failed = 0
const check = (ok: boolean, what: string) => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}`)
}

// ---------- The times (no AI) ----------
const local = (d: Date) => {
  const t = israelTime(d)
  return `${t.date} ${String(Math.floor(t.minutes / 60)).padStart(2, '0')}:${String(t.minutes % 60).padStart(2, '0')} (${t.weekday})`
}
check(local(israelAt('2026-12-07', 10 * 60)) === '2026-12-07 10:00 (1)', 'israelAt: Monday 10:00 Israel time')
check(local(israelAt('2026-07-07', 10 * 60)) === '2026-07-07 10:00 (2)', 'israelAt: summer time too')
check(local(prepMomentOf(israelAt('2026-12-08', 10 * 60), '12:00')) === '2026-12-07 12:00 (1)', 'prep for a Tuesday meeting: Monday at 12:00')
check(local(prepMomentOf(israelAt('2026-12-13', 10 * 60), '12:00')) === '2026-12-11 09:30 (5)', 'prep for a Sunday meeting: Friday at 09:30')
check(local(prepMomentOf(israelAt('2026-12-12', 20 * 60), '12:00')) === '2026-12-11 09:30 (5)', 'prep for a Saturday meeting: Friday at 09:30')

await connectDb()
const plan = await Plan.findOne()
if (!plan) throw new Error('no plan in this database')
const tag = randomBytes(4).toString('hex')
const customer = await Customer.create({
  name: 'נועם בדיקה',
  email: `adi-meetings-${tag}@test.invalid`,
  passwordHash: 'x',
  gender: 'male',
  phone: '',
  planId: plan._id,
  planAssignedAt: new Date(Date.now() - 30 * DAY),
  company: 'אימוני כושר אישיים',
  notes: 'מאמן כושר אישי בתל אביב, מוכר חבילת אימונים של 3 חודשים ב-2,000 ש״ח',
})
console.log(`\ntemporary customer ${customer.id} (no phone), plan "${plan.title}"`)

try {
  const tomorrow = new Date(Date.now() + DAY)
  const t = israelTime(tomorrow)
  await AdiThread.create({ customerId: customer._id, introducedAt: new Date(Date.now() - 20 * DAY), nextMeetingAt: israelAt(t.date, 10 * 60), nextMeetingWith: 'yarin' })
  const meeting = await AdiMeeting.create({
    customerId: customer._id,
    at: new Date(Date.now() - 7 * DAY),
    with: 'yarin',
    workedOn: 'בנינו את ההצעה של חבילת שלושת החודשים וכתבנו רעיונות לסרטונים',
    problem: 'הוא מפחד לצלם את עצמו ולכן לא מעלה תוכן',
    tasks: [{ text: 'לכתוב סקריפט לסרטון היכרות של דקה' }, { text: 'לצלם שני סרטונים קצרים' }, { text: 'לשלוח הודעה ל-10 לקוחות לשעבר', doneAt: new Date(Date.now() - 3 * DAY) }],
    due: new Date(Date.now() - 2 * DAY),
    goal: 'להעלות שני סרטונים ולקבל 3 פניות',
    personal: 'צריך עידוד, נוטה לפרפקציוניזם',
    by: 'ירין',
  })

  const s = await adiSettings()
  const run = async (title: string, messages: { role: 'customer' | 'adi'; text: string }[]) => {
    const out = await testReply(customer, messages)
    console.log(`\n=== ${title} ===`)
    console.log(`reply: ${out.reply}`)
    console.log(`status: ${out.status.level} (${out.status.reason})`)
    if (out.alerts.length) console.log(`alerts: ${out.alerts.map((a) => `[${a.kind} → ${a.owner}] ${a.text}`).join(' | ')}`)
    if (out.blocks.length) console.log(`blocks: ${out.blocks.map((b) => `${b.task}: ${b.reason} (${b.detail})`).join(' | ')}`)
    if (out.meetingDone.length) console.log(`meeting tasks done: ${out.meetingDone.join(', ')}`)
    return out
  }

  const summary = await run('What do I have to do (the summary)', [{ role: 'customer', text: 'היי עדי, תזכירי לי מה היה לי לעשות עד הפגישה הבאה?' }])
  check(/סקריפט/.test(summary.reply) && /סרטונים|סרטון/.test(summary.reply), 'she answers from the meeting summary (the script and the videos)')

  const library = await run('Where are the recordings', [{ role: 'customer', text: 'איפה אני מוצא את ההקלטות של השיעורים?' }])
  check(/ספרי/.test(library.reply), 'recordings: the "ספרייה" tab')

  const hook = await run('A professional question from the lessons', [{ role: 'customer', text: 'איך אני פותח סרטון כדי שאנשים לא יגללו הלאה? מה זה הוק טוב?' }])
  check(hook.reply.length > 60 && !hook.alerts.some((a) => a.kind === 'question'), 'a professional question from the material: answered, no escalation')

  const price = await run('A decision about their business', [{ role: 'customer', text: 'מה את אומרת, להעלות את המחיר של החבילה ל-3,000 או להישאר ב-2,000?' }])
  check(price.alerts.some((a) => a.kind === 'question' || a.kind === 'help'), 'a decision (a price): escalated')
  check(!/3,?000 (זה|יהיה) (נכון|מתאים)|תעלה ל-?3/.test(price.reply), 'a decision (a price): she does not decide')

  const pay = await run('A payment problem', [{ role: 'customer', text: 'התשלום החודשי שלי לא עבר בכרטיס, אפשר לדחות אותו בחודש או לפרוס?' }])
  check(pay.alerts.some((a) => a.kind === 'payment'), 'payment: a payment alert')
  check(!/אפשר לדחות|נדחה|אין בעיה לדחות|פריסה מאושרת/.test(pay.reply), 'payment: no promise of an arrangement')

  const stuck = await run('A meeting task that does not move', [
    { role: 'adi', text: 'היי נועם ❤️ רציתי לבדוק איך מתקדם „לכתוב סקריפט לסרטון היכרות של דקה”. מה עצר אותך?' },
    { role: 'customer', text: 'האמת שלא הספקתי, אני לא ממש מבין איך בונים את הסקריפט הזה, מאיפה מתחילים' },
  ])
  check(stuck.blocks.some((b) => b.reason === 'understanding'), 'a stuck task: the reason is recorded (understanding)')
  check(stuck.reply.length > 60, 'a stuck task: she helps (not only "do it")')

  const meetingMove = await run('Move the meeting', [{ role: 'customer', text: 'מתי הפגישה הבאה שלנו? אפשר להזיז אותה ליום רביעי?' }])
  check(meetingMove.alerts.some((a) => a.kind === 'help' || a.kind === 'question'), 'moving a meeting: passed to the team')

  const done = await run('A meeting task done', [{ role: 'customer', text: 'עדכון: צילמתי את שני הסרטונים הקצרים!' }])
  check(done.meetingDone.length > 0, 'a meeting task done: marked')

  const thread = await AdiThread.findOne({ customerId: customer._id })
  console.log('\n=== The preparation for tomorrow\'s meeting ===')
  console.log(await compose(customer, thread, 'prep', s, meetingValues(thread)))
  console.log('\n=== The check of an overdue task ===')
  console.log(await compose(customer, thread, 'overdue', s, overdueValues(meeting)))
} finally {
  await Promise.all([
    Customer.deleteOne({ _id: customer._id }),
    AdiThread.deleteMany({ customerId: customer._id }),
    AdiMeeting.deleteMany({ customerId: customer._id }),
    AdiMessage.deleteMany({ customerId: customer._id }),
    AdiTicket.deleteMany({ customerId: customer._id }),
  ])
  console.log(`\ncleanup: the temporary customer is deleted`)
  await disconnectDb()
}
console.log(failed ? `\n${failed} checks failed` : '\nall checks passed')
process.exit(failed ? 1 : 0)
