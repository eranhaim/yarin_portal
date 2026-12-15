// Brings the "money map" lesson (lesson 02) of customers who filled it before the sync existed into their money area.
//
// It is not required: the same thing happens by itself when such a customer opens the money page or saves the lesson.
// Run it when the team should see the numbers (the business metric, the customer's file) before the customer's next
// visit.
//
// It uses the same rules as the live sync (src/game/lessonMoney.ts): nothing that the customer typed in the money
// area is changed, and a month that already has their own numbers is left alone (the lesson's numbers wait for the
// customer's choice on the money page).
//
// Usage (from server/):
//   node --env-file=../.env scripts/money-lesson-backfill.ts                 dry run: prints what would change
//   node --env-file=../.env scripts/money-lesson-backfill.ts --apply         writes
//   node --env-file=../.env scripts/money-lesson-backfill.ts --customer <id> one customer only
// The output holds ids and counts only (no names, no amounts).
import { connectDb, disconnectDb } from '../src/db.ts'
import { findMoneyLesson, syncLessonMoney } from '../src/game/lessonMoney.ts'
import { Customer } from '../src/models/Customer.ts'
import { WorksheetResponse } from '../src/models/Game.ts'
import { Plan, type PlanDoc } from '../src/models/Plan.ts'

const apply = process.argv.includes('--apply')
const only = process.argv.includes('--customer') ? process.argv[process.argv.indexOf('--customer') + 1] : null

await connectDb()
console.log(apply ? 'APPLY: the money areas are written' : 'DRY RUN: nothing is written (add --apply to write)')

const plans = new Map<string, PlanDoc | null>()
const planOf = async (id: string) => {
  if (!plans.has(id)) plans.set(id, await Plan.findById(id))
  return plans.get(id) ?? null
}

const count = { customers: 0, noLesson: 0, empty: 0, same: 0, changed: 0, held: 0, failed: 0 }
const customers = Customer.find(only ? { _id: only } : { planId: { $ne: null } }).cursor()
for await (const customer of customers) {
  count.customers += 1
  try {
    const plan = customer.planId ? await planOf(customer.planId.toString()) : null
    const lesson = findMoneyLesson(plan, customer)
    if (!lesson) {
      count.noLesson += 1
      continue
    }
    // Only customers who wrote something in the lesson: the others have nothing to bring.
    if (!(await WorksheetResponse.exists({ customerId: customer._id, taskId: lesson.task._id }))) {
      count.empty += 1
      continue
    }
    const result = await syncLessonMoney(customer, plan, { dryRun: !apply })
    if (!result || !result.view.filled) {
      count.empty += 1
      continue
    }
    const differs = result.differs.business || result.differs.personal
    if (differs) count.changed += 1
    else count.same += 1
    if (result.view.held.length) count.held += 1
    console.log(
      `${customer.id}  ${differs ? (apply ? 'written' : 'would write') : 'already the same'}  business:${result.differs.business ? 'yes' : 'no'} personal:${result.differs.personal ? 'yes' : 'no'}  lines from the lesson:${result.view.linked}  months that wait for the customer:${result.view.held.length}  cells not read:${result.view.unread.length}`,
    )
  } catch (err) {
    count.failed += 1
    console.log(`${customer.id}  FAILED  ${(err as Error).message}`)
  }
}

console.log(
  `\n${count.customers} customers. No money-map lesson in the plan: ${count.noLesson}. Lesson not filled: ${count.empty}. Already the same: ${count.same}. ${apply ? 'Written' : 'Would write'}: ${count.changed} (of them with months that wait for the customer: ${count.held}). Failed: ${count.failed}.`,
)
await disconnectDb()
process.exit(count.failed ? 1 : 0)
