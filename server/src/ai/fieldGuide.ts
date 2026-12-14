import { z } from 'zod'
import { worksheetGuide, type Worksheet } from '../game/content.ts'
import { LessonNote } from '../models/Game.ts'
import type { TaskDoc } from '../models/Plan.ts'
import { aiJson } from './claude.ts'
import { HEBREW, PROGRAM } from './prompts.ts'

// A first draft of the explanations next to the questions of a work screen (Yarin's list of 12/10, item 1), for
// Yarin and Oran to read, fix and save. It is written only from the lesson's own material (the method note, the
// summary, the slides and the worksheet text): a part that the material does not cover stays empty. Nothing is
// saved here, and the customer sees only what an admin saved.

const draftSchema = z.object({
  fields: z.array(
    z.object({
      id: z.string().describe('The id of the question, exactly as given in square brackets.'),
      what: z.string().describe('What to enter in this answer, in 1-2 short sentences in Hebrew. Empty when the material does not say.'),
      why: z.string().describe('Why the lesson asks this question, in 1-2 short sentences in Hebrew. Empty when the material does not say.'),
      how: z.string().describe('How to reach the answer, as the lesson teaches it, in 1-3 short sentences in Hebrew. Empty when the material does not say.'),
      example: z.string().describe('An example of a good answer that the lesson material itself gives, in Hebrew. Empty when the material gives none.'),
    }),
  ),
})

const SYSTEM = `You draft the short explanations that stand next to the questions of one lesson's work screen in ${PROGRAM}
Yarin and Oran read the draft, fix it and save it; the participant then sees it next to the question while they write.
For every question that matters, give four short parts: what to enter, why the lesson asks it, how to reach the answer, and an example of a good answer.
Rules:
- Use only the lesson material below (the method as the teachers teach it, the summary, the slides and the worksheet text). Never add outside knowledge, a method of your own, or an invented example.
- An example must be one that the material itself gives (the teachers' example, a line of the slides or of the worksheet). When the material gives none for this question, leave "example" empty.
- When the material does not cover a part, leave that part empty. An empty part is better than a general one.
- Skip technical questions (a date, a link, a checkbox list): return them with four empty parts.
- Short, plain and practical, in the teachers' own words where the material has them. No greetings and no praise.
${HEBREW}`

export type GuideDraft = { what: string; why: string; how: string; example: string }

/** The lesson has material to write from (a method note, a summary or slides). */
export async function hasLessonMaterial(task: TaskDoc): Promise<boolean> {
  const note = await LessonNote.findOne({ taskId: task._id }).select('method summary slides')
  return Boolean(note && (note.method.trim() || note.summary.trim() || note.slides.trim()))
}

/** Drafts for the questions of one lesson, by question id. Throws AiError; returns {} when there is no material. */
export async function draftFieldGuides(task: TaskDoc): Promise<Record<string, GuideDraft>> {
  const ws = task.worksheet as Worksheet | null
  const note = await LessonNote.findOne({ taskId: task._id }).select('method summary keyPoints slides')
  if (!ws?.sections?.length || !note || !(note.method.trim() || note.summary.trim() || note.slides.trim())) return {}
  const material = [
    `Lesson: ${task.title}`,
    note.summary.trim() ? `Summary:\n${note.summary.trim()}` : '',
    note.keyPoints.length ? `Key points:\n${note.keyPoints.map((k) => `- ${k}`).join('\n')}` : '',
    note.method.trim() ? `The method, as the teachers teach it:\n${note.method.trim()}` : '',
    note.slides.trim() ? `Slides and worksheet text:\n${note.slides.trim().slice(0, 30_000)}` : '',
  ]
    .filter(Boolean)
    .join('\n\n')
  const hints = ws.sections
    .flatMap((s) => s.fields)
    .filter((f) => f.help)
    .map((f) => `[${f.id}] ${f.help}`)
    .join('\n')
  const out = await aiJson({
    schema: draftSchema,
    system: SYSTEM,
    messages: [
      {
        role: 'user',
        content: `${material}\n\nThe questions of the work screen (the id of each is in square brackets):\n${worksheetGuide(ws, { ids: true })}${hints ? `\n\nThe short hint that already stands next to some questions:\n${hints}` : ''}`,
      },
    ],
    effort: 'medium',
    maxTokens: 16000,
  })
  const ids = new Set(ws.sections.flatMap((s) => s.fields.map((f) => f.id)))
  const drafts: Record<string, GuideDraft> = {}
  for (const f of out.fields) {
    const id = f.id.replace(/^\[|\]$/g, '').trim()
    if (!ids.has(id)) continue
    const draft = { what: f.what.trim().slice(0, 1500), why: f.why.trim().slice(0, 1500), how: f.how.trim().slice(0, 1500), example: f.example.trim().slice(0, 1500) }
    if (draft.what || draft.why || draft.how || draft.example) drafts[id] = draft
  }
  return drafts
}
