// Works that wait for a fix under the old score (Yarin, 15 Dec): before the three results (2026-12-15) a work under the
// pass score (70) waited for a fix, even when the answer was good enough. This script checks them again with the
// examiner of today:
//   - an answer that is good enough is approved, and every status, task and XP is updated (the same path as a check
//     that the customer asks for);
//   - otherwise only the substantive fix stays, as points with a ready answer or one question.
// It never touches work that a coach approved or returned (the coach's decision wins), and never a work that is being
// checked now or that has a newer version waiting for a check.
//
// Usage (from server/):
//   node --env-file=../.env scripts/recheck-stuck-works.ts                dry run: counts, ids and a cost estimate
//   node --env-file=../.env scripts/recheck-stuck-works.ts --apply        checks them again (AI)
// Options:
//   --customer=<id>   only this customer        --limit=<n>   at most n works (default: all)
//   --confirm=<db>    needed with --apply when the database is not on this computer: the database name, typed by hand
//
// It sends no message to anybody. Run it on production only after a dry run and the owner's approval.
import mongoose from 'mongoose'
import { aiWorks } from '../src/ai/claude.ts'
import { botReleased } from '../src/ai/release.ts'
import { connectDb, disconnectDb } from '../src/db.ts'
import { resultOf } from '../src/game/verdict.ts'
import { Customer } from '../src/models/Customer.ts'
import { WorksheetResponse } from '../src/models/Game.ts'
import { DEFAULT_PASS_SCORE, Plan, toTaskView } from '../src/models/Plan.ts'
import { recheckWork } from '../src/routes/me/game.ts'
import { findTask } from '../src/routes/me/shared.ts'

const args = process.argv.slice(2)
const flag = (name: string) => args.includes(`--${name}`)
const value = (name: string) => args.find((a) => a.startsWith(`--${name}=`))?.split('=')[1] ?? ''
const apply = flag('apply')
const only = value('customer')
const limit = Number(value('limit')) || Infinity

/** A rough cost of one check (the examiner reads the lesson, the business file and the work): US dollars. */
const COST_PER_CHECK = { low: 0.05, high: 0.15 }

await connectDb()
const local = ['localhost', '127.0.0.1', '::1'].includes(mongoose.connection.host)
if (apply && !local && value('confirm') !== mongoose.connection.name) {
  console.error(`This database is not on this computer. To write to it, add --confirm=${mongoose.connection.name} (after a dry run, and with the owner's approval).`)
  await disconnectDb()
  process.exit(1)
}
console.log(`${apply ? 'APPLY (AI)' : 'DRY RUN: nothing is written. Add --apply to check again.'} | database: ${mongoose.connection.name} on ${local ? 'this computer' : mongoose.connection.host}`)

const plans = await Plan.find()
const tasks = new Map(plans.flatMap((plan) => plan.chapters.flatMap((chapter) => chapter.tasks.map((task) => [String(task._id), toTaskView(task)] as const))))

// Old reviews (no result, only a score) of works that a coach did not decide on.
const candidates = await WorksheetResponse.find({
  'review.score': { $ne: null },
  'review.result': null,
  'human.status': { $nin: ['approved', 'returned'] },
  ...(only ? { customerId: only } : {}),
}).sort({ updatedAt: 1 })

const count = { found: 0, skipped: 0, approved: 0, recommend: 0, fix: 0, failed: 0 }
const skips: Record<string, number> = {}
const skip = (why: string) => {
  count.skipped++
  skips[why] = (skips[why] ?? 0) + 1
}
const names = new Map((await Customer.find({ _id: { $in: [...new Set(candidates.map((c) => c.customerId))] } }).select('name')).map((c) => [c.id as string, c.name]))
const picked: { id: string; customerId: string; taskId: string; title: string; score: number }[] = []

for (const response of candidates) {
  const task = tasks.get(response.taskId.toString())
  if (!task) {
    skip('the task is not in any plan')
    continue
  }
  const pass = task.passScore ?? DEFAULT_PASS_SCORE
  const review = response.review!
  if (resultOf(review, pass) !== 'fix') continue
  const last = response.attempts.at(-1)
  if (response.reviewingSince) {
    skip('being checked now')
    continue
  }
  if (!last || (last.number ?? response.attempts.length) !== (review.attempt ?? 1)) {
    skip('a newer version waits for a check')
    continue
  }
  if (picked.length >= limit) {
    skip('over --limit')
    continue
  }
  picked.push({ id: response.id as string, customerId: response.customerId.toString(), taskId: task.id, title: task.title, score: review.finalScore ?? review.score ?? 0 })
}
count.found = picked.length

for (const p of picked) console.log(`  ${p.id} | ${names.get(p.customerId) ?? p.customerId} | ${p.title} | old score ${p.score}`)
console.log(`\nFound ${count.found} work(s) to check again. Skipped: ${count.skipped}${count.skipped ? ` (${Object.entries(skips).map(([k, v]) => `${k}: ${v}`).join(', ')})` : ''}.`)
console.log(`Cost estimate: $${(count.found * COST_PER_CHECK.low).toFixed(2)}–$${(count.found * COST_PER_CHECK.high).toFixed(2)} (about $${COST_PER_CHECK.low}–$${COST_PER_CHECK.high} a check; a video costs more).`)

if (apply && count.found > 0) {
  if (!aiWorks() || !(await botReleased('reviewer'))) {
    console.error('The examiner is not open (no AI, or the lab did not pass). Nothing was checked.')
    await disconnectDb()
    process.exit(1)
  }
  for (const p of picked) {
    const customer = await Customer.findById(p.customerId)
    // The examiner checks a task of the customer's active plan; a work of another plan waits for that plan.
    if (!customer || !(await findTask(customer, p.taskId))) {
      count.failed++
      console.log(`  ${p.id}: skipped (the task is not in the customer's active plan)`)
      continue
    }
    try {
      await recheckWork(p.customerId, p.taskId)
      const after = await WorksheetResponse.findById(p.id)
      const result = after?.review?.result ?? 'fix'
      count[result as 'approved' | 'recommend' | 'fix']++
      console.log(`  ${p.id}: ${result}`)
    } catch (err) {
      count.failed++
      console.log(`  ${p.id}: failed (${err instanceof Error ? err.message.slice(0, 160) : 'error'})`)
    }
  }
  console.log(`\nApproved: ${count.approved} | approved with a recommendation: ${count.recommend} | still a substantive fix: ${count.fix} | failed: ${count.failed}`)
}

await disconnectDb()
