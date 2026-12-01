// Writes the Word file of one task's worksheet to a path (to look at it). Usage: node --env-file=../.env scripts/worksheet-docx-try.ts <out.docx>
import { writeFileSync } from 'node:fs'
import { connectDb, disconnectDb } from '../src/db.ts'
import type { Worksheet } from '../src/game/content.ts'
import { worksheetDocx } from '../src/game/worksheetDocx.ts'
import { Plan } from '../src/models/Plan.ts'

await connectDb()
const tasks = (await Plan.find()).flatMap((p) => p.chapters.flatMap((c) => c.tasks)).filter((t) => t.worksheet)
const task = tasks.find((t) => (t.worksheet as Worksheet).sections.some((s) => s.fields.some((f) => f.type === 'table'))) ?? tasks[0]
if (!task) throw new Error('no task with a worksheet')
writeFileSync(process.argv[2]!, worksheetDocx(task.title, task.worksheet as Worksheet))
console.log('wrote', task.title)
await disconnectDb()
