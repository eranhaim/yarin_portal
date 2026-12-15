// Work that customers did in a file (the Word worksheet or a Google Docs copy) before all work moved into the
// portal (Yarin, 2026-12-15). The files themselves are never touched: they stay with the work as reference
// material, with their history. This script only helps the answers reach the in-portal work screen.
//
// Usage (from server/):
//   node --env-file=../.env scripts/migrate-file-work.ts                 dry run: only lists what it found
//   node --env-file=../.env scripts/migrate-file-work.ts --apply         reads each document and keeps its text next to
//                                                                        the work (no AI, nothing the customer wrote changes)
//   node --env-file=../.env scripts/migrate-file-work.ts --apply --fill  also finds the answers in the document (AI) and
//                                                                        keeps them as a proposal; they go into the EMPTY
//                                                                        questions only after the customer approves in
//                                                                        the portal ("אישור והעברה לשאלות")
// Options:
//   --customer=<id>   only this customer        --limit=<n>   at most n works (default: all)
//   --confirm=<db>    needed with --apply when the database is not on this computer: the database name, typed by hand
//
// It never writes answers, versions, checks or files, never deletes, and sends no message to anybody.
import mongoose from 'mongoose'
import { connectDb, disconnectDb } from '../src/db.ts'
import { checkStateOf, handInOf } from '../src/game/flow.ts'
import type { Worksheet } from '../src/game/content.ts'
import { isMediaFile } from '../src/game/work.ts'
import { Customer } from '../src/models/Customer.ts'
import { WorksheetResponse } from '../src/models/Game.ts'
import { Plan, toTaskView } from '../src/models/Plan.ts'
import { Submission } from '../src/models/Submission.ts'
import { fileTextOf, importFromFiles } from '../src/routes/me/game.ts'

const args = process.argv.slice(2)
const flag = (name: string) => args.includes(`--${name}`)
const value = (name: string) => args.find((a) => a.startsWith(`--${name}=`))?.split('=')[1] ?? ''
const apply = flag('apply')
const fill = flag('fill')
const only = value('customer')
const limit = Number(value('limit')) || Infinity

if (fill && !apply) {
  console.error('--fill works only with --apply.')
  process.exit(1)
}

await connectDb()
const local = ['localhost', '127.0.0.1', '::1'].includes(mongoose.connection.host)
if (apply && !local && value('confirm') !== mongoose.connection.name) {
  console.error(`This database is not on this computer. To write to it, add --confirm=${mongoose.connection.name} (after a dry run, and with the owner's approval).`)
  await disconnectDb()
  process.exit(1)
}
console.log(apply ? `APPLY${fill ? ' + FILL (AI)' : ''}` : 'DRY RUN: nothing is written. Add --apply to write.')

const plans = await Plan.find()
const tasks = new Map(plans.flatMap((plan) => plan.chapters.flatMap((chapter) => chapter.tasks.map((task) => [String(task._id), toTaskView(task)] as const))))
const uploads = await Submission.find({ status: 'ready', ...(only ? { customerId: only } : {}) }).sort({ createdAt: 1 })
const byWork = new Map<string, typeof uploads>()
for (const file of uploads) {
  if (isMediaFile(file)) continue
  const task = tasks.get(file.taskId.toString())
  // Only a worksheet that is answered in the portal now; a camera lesson is handed in as a video like before.
  if (!task?.worksheet || handInOf(task) === 'video') continue
  const key = `${file.customerId.toString()}:${file.taskId.toString()}`
  byWork.set(key, [...(byWork.get(key) ?? []), file])
}

const names = new Map((await Customer.find({ _id: { $in: [...new Set(uploads.map((u) => u.customerId))] } }).select('name')).map((c) => [c.id as string, c.name]))
const count = { found: 0, text: 0, proposals: 0, skipped: 0, failed: 0 }
for (const [key, files] of byWork) {
  if (count.found >= limit) break
  const [customerId, taskId] = key.split(':') as [string, string]
  const task = tasks.get(taskId)!
  const response = await WorksheetResponse.findOne({ customerId, taskId })
  const answered = Object.keys((response?.answers ?? {}) as object).length
  // The work lives in the file: the customer chose the file, or wrote nothing in the portal.
  if (response?.way !== 'file' && answered > 0) continue
  count.found++
  const state = checkStateOf(task, { response, files: files.length, examinerOn: true })
  console.log(
    [
      `\n${names.get(customerId) ?? customerId} | ${task.title}`,
      `  files: ${files.map((f) => f.fileName).join(', ')}`,
      `  state: ${state} | versions: ${response?.attempts.length ?? 0} | answers in the portal: ${answered} | text kept: ${response?.fileText ? 'yes' : 'no'} | proposal waits: ${response?.imported?.at ? 'yes' : 'no'}`,
    ].join('\n'),
  )
  if (!apply) continue
  try {
    const doc = response ?? new WorksheetResponse({ customerId, planId: files[0]!.planId, taskId, answers: {} })
    if (fill && !doc.imported?.at) {
      const found = await importFromFiles(doc, task.worksheet as Worksheet, files)
      if (found > 0) count.proposals++
      console.log(found > 0 ? `  -> ${found} answers found; they wait for the customer's approval` : '  -> no answers could be read from the document; it stays as reference')
    } else if (!doc.fileText) {
      const read = await fileTextOf(files, 8000)
      if (read.text) doc.fileText = read.text
      console.log(read.text ? `  -> text kept (${read.text.length} characters)` : `  -> the document has no text to read (${read.skipped.join(', ') || 'a scan or a picture'}); it stays as a file`)
    } else {
      count.skipped++
      console.log('  -> already done')
      continue
    }
    // The mark that this work came from a file: the portal shows the document next to the work screen.
    if (!doc.way) doc.way = 'file'
    if (doc.fileText) count.text++
    await doc.save()
  } catch (err) {
    count.failed++
    console.log(`  -> failed: ${err instanceof Error ? err.message : String(err)}`)
  }
}

console.log(`\nWorks done in a file: ${count.found}${apply ? ` | with text kept: ${count.text} | with a proposal: ${count.proposals} | already done: ${count.skipped} | failed: ${count.failed}` : ''}`)
await disconnectDb()
