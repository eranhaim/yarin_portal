// Draft review instructions for the lessons (Yarin, 15 Dec: the 8 fields of "how we check this lesson"). The AI
// reads each lesson's content FROM THE DATABASE (the task, its worksheet questions, the lesson's summary, method and
// checking standard) and writes a DRAFT. A draft never reaches the examiner: Yarin or Oran read it, change it and
// approve it in the lesson's "הוראות בדיקה" tab. Course content stays in the database: the repository is public.
//
// Usage (from server/):
//   node --env-file=../.env scripts/review-instructions-draft.ts                    dry run: the lessons and the cost estimate
//   node --env-file=../.env scripts/review-instructions-draft.ts --apply            writes the drafts (AI)
// Options:
//   --lesson=<taskId>  only this lesson          --limit=<n>   at most n lessons
//   --confirm=<db>     needed with --apply when the database is not on this computer: its name, typed by hand
//
// It never writes over a draft that a person wrote or over approved instructions, never deletes, and sends nothing.
import mongoose from 'mongoose'
import { z } from 'zod'
import { aiJson, withAiUsage, type AiCallUsage } from '../src/ai/claude.ts'
import { HEBREW, PROGRAM } from '../src/ai/prompts.ts'
import { estimateCost } from '../src/content/modelingUsage.ts'
import { connectDb, disconnectDb } from '../src/db.ts'
import type { Worksheet } from '../src/game/content.ts'
import { LessonNote } from '../src/models/Game.ts'
import { Plan } from '../src/models/Plan.ts'
import { INSTRUCTION_KEYS, ReviewInstruction, type InstructionKey } from '../src/review/models.ts'
import { INSTRUCTION_FIELDS } from '../src/review/rules.ts'

const args = process.argv.slice(2)
const flag = (name: string) => args.includes(`--${name}`)
const value = (name: string) => args.find((a) => a.startsWith(`--${name}=`))?.split('=')[1] ?? ''
const apply = flag('apply')
const only = value('lesson')
const limit = Number(value('limit')) || Infinity

/** About 2.5 characters per token in Hebrew text; the answer is about 2,500 tokens. */
const CHARS_PER_TOKEN = 2.5
const OUTPUT_TOKENS = 2500
const SYSTEM = `You draft the review instructions of one lesson of ${PROGRAM}
Yarin and Oran (the coaches) check every work that a participant hands in. Write, for this one lesson, how they check it, so that an examiner and a coach check the same way. They will read your draft, change it and approve it.
Write each field in Hebrew, 1-6 short lines, concrete and specific to this lesson (never general advice that fits every lesson). Use the lesson's own words and examples. When the material does not say something, write the most likely rule and mark it with "(לבדוק)". ${HEBREW}
The fields:
${INSTRUCTION_KEYS.map((k) => `- ${k}: ${INSTRUCTION_FIELDS[k].en} (${INSTRUCTION_FIELDS[k].hint})`).join('\n')}
The examples field: one short good answer for the main question, and the feedback the coach would send on a weaker one.`

const schema = z.object(Object.fromEntries(INSTRUCTION_KEYS.map((k) => [k, z.string().describe(INSTRUCTION_FIELDS[k].en)])) as Record<InstructionKey, z.ZodString>)

await connectDb()
const local = ['localhost', '127.0.0.1', '::1'].includes(mongoose.connection.host)
if (apply && !local && value('confirm') !== mongoose.connection.name) {
  console.error(`This database is not on this computer. To write to it, add --confirm=${mongoose.connection.name} (after a dry run, and with the owner's approval).`)
  await disconnectDb()
  process.exit(1)
}
console.log(apply ? 'APPLY: the AI writes drafts.' : 'DRY RUN: nothing is written and no AI is called. Add --apply to write.')

const plans = await Plan.find()
const [notes, existing] = await Promise.all([LessonNote.find(), ReviewInstruction.find()])
const noteOf = new Map(notes.map((n) => [n.taskId.toString(), n]))
// Copies of a plan share instructions by the lesson's title: one draft per title.
const taken = new Set(existing.filter((d) => d.approved || d.draftSource === 'team' || d.draftAt).map((d) => d.title))
// A copied plan keeps the task ids of its source: one lesson id is drafted once.
const seen = new Set<string>()
const seenIds = new Set<string>()
const lessons = plans.flatMap((plan) =>
  plan.chapters.flatMap((chapter) =>
    chapter.tasks.flatMap((task) => {
      const id = task._id.toString()
      if (only && id !== only) return []
      if (seenIds.has(id) || (!only && (seen.has(task.title) || taken.has(task.title)))) return []
      seen.add(task.title)
      seenIds.add(id)
      const note = noteOf.get(id)
      const ws = task.worksheet as Worksheet | null | undefined
      const material = [
        `# The lesson: ${task.title}`,
        `Chapter: ${chapter.title}`,
        task.description ? `## The task\n${task.description}` : '',
        task.rubric?.length ? `## The checking criteria\n${task.rubric.map((r) => `- ${r}`).join('\n')}` : '',
        ws?.sections.length ? `## The worksheet questions\n${ws.sections.map((s) => `### ${s.title}\n${s.fields.map((f) => `- ${f.label}`).join('\n')}`).join('\n')}` : '',
        note?.summary ? `## The lesson's summary\n${note.summary}` : '',
        note?.method ? `## The method (as Yarin and Oran teach it)\n${note.method.slice(0, 12000)}` : '',
        note?.review ? `## The checking standard so far\n${note.review.slice(0, 8000)}` : '',
      ]
        .filter(Boolean)
        .join('\n\n')
      // A lesson with no content beyond its title gives a general draft: skip it.
      if (!task.description && !ws?.sections.length && !note?.summary && !note?.method) return []
      return [{ plan, task, id, material }]
    }),
  ),
)
const chosen = lessons.slice(0, limit)
const estimate = (chars: number) => estimateCost({ model: '', inputTokens: Math.ceil((chars + SYSTEM.length) / CHARS_PER_TOKEN), outputTokens: OUTPUT_TOKENS, cacheReadTokens: 0, cacheWriteTokens: 0 }).costUsd
const total = chosen.reduce((sum, l) => sum + estimate(l.material.length), 0)
console.log(`${chosen.length} lessons to draft (of ${lessons.length}; ${taken.size} titles already have instructions). Estimated cost: about $${total.toFixed(2)}.`)
for (const l of chosen) console.log(`- ${l.id}  ${l.task.title.slice(0, 60)}  (~$${estimate(l.material.length).toFixed(3)})`)

let spent = 0
if (apply) {
  for (const l of chosen) {
    // Read again: a person may have written a draft since the script started.
    const doc = await ReviewInstruction.findOne({ taskId: l.task._id })
    if (doc && (doc.approved || doc.draftSource === 'team')) {
      console.log(`  skip ${l.id}: a person already wrote instructions`)
      continue
    }
    const usages: AiCallUsage[] = []
    try {
      const fields = await withAiUsage(
        (u) => usages.push(u),
        () => aiJson({ schema, system: SYSTEM, messages: [{ role: 'user', content: `${l.material}\n\nDraft the 8 fields for this lesson.` }], effort: 'medium', maxTokens: 6000 }),
      )
      const clean = Object.fromEntries(INSTRUCTION_KEYS.map((k) => [k, fields[k].trim().slice(0, 4000)]))
      await ReviewInstruction.findOneAndUpdate(
        { taskId: l.task._id, approved: null, draftSource: { $ne: 'team' } },
        { $set: { planId: l.plan._id, title: l.task.title.slice(0, 300), draft: clean, draftBy: 'טיוטת AI', draftSource: 'ai', draftAt: new Date() } },
        { upsert: true },
      ).catch((err: { code?: number }) => {
        // A person saved the lesson in the meantime (the filter missed it and the insert hit the unique taskId).
        if (err.code !== 11000) throw err
      })
      const cost = usages.reduce((sum, u) => sum + estimateCost(u).costUsd, 0)
      spent += cost
      console.log(`  drafted ${l.id} ($${cost.toFixed(3)})`)
    } catch (err) {
      console.error(`  failed ${l.id}: ${(err as Error).message}`)
    }
  }
  console.log(`Done. AI cost: $${spent.toFixed(3)}.`)
}
await disconnectDb()
