import type { Types } from 'mongoose'
import { z } from 'zod'
import type { Worksheet } from '../game/content.ts'
import { LessonNote } from '../models/Game.ts'
import { aiJson } from './claude.ts'
import { HEBREW, PROGRAM } from './prompts.ts'

// How Yarin checks the work of one lesson: the bar for approval, what sends a work back, the usual mistakes and how
// he steers them, what is too early at this stage, and lines in his own words. Written once per lesson from the
// lesson's own material (the recording, the slides and the Word worksheet, and the method note), so the examiner and
// the draft of his check judge each lesson by its own goal and not by a general idea of "good work".
// It is the program's content, so it lives in the database only, like the lesson note. An admin can edit it; a text
// that an admin edited is never written over by the caretaker.

export const reviewStandardSchema = z.object({
  goal: z.string().describe('What this task must give the business, in 1-2 sentences, in Hebrew.'),
  approveWhen: z.array(z.string()).describe('4-8 concrete, checkable things an approved work contains, in Hebrew. The bar, not the ideal.'),
  returnWhen: z.array(z.string()).describe('3-6 red lines that send the work back even when the rest is good, in Hebrew.'),
  mistakes: z
    .array(z.object({ mistake: z.string().describe('A typical mistake in this task, in Hebrew.'), steer: z.string().describe('How the teachers steer it: what to ask or do instead, in Hebrew.') }))
    .describe('3-6 typical mistakes, the most common first.'),
  byStage: z.string().describe('2-4 sentences in Hebrew: how the bar changes for a beginner without paying customers and for a business that already sells.'),
  notYet: z.array(z.string()).describe('0-4 things the lesson says not to do yet at this stage, in Hebrew. Empty when the lesson says nothing about it.'),
  voice: z.array(z.string()).describe('2-5 short lines in the teachers\' own words from the recording that fit a check of this task, in Hebrew, cleaned of recognition mistakes. Their meaning, never invented.'),
  nextUse: z.string().describe('One sentence in Hebrew: what the next lessons build on this work, so a weak answer here costs later.'),
})

export type ReviewStandard = z.infer<typeof reviewStandardSchema>

export const STANDARD_SYSTEM = `You write the checking standard of one lesson's task in ${PROGRAM}
The examiner and the draft of Yarin's personal check read it before they judge a participant's work on this task. It must say what Yarin himself would look for, so take everything from the lesson's material: the recording (their words, their examples, the mistakes they warn about), the slides and the Word worksheet (its checklist, its examples, its notes such as "do not invent data" or "what we do not do yet"), and the method note.
- The goal is the business result of the task, not "fill the worksheet".
- "approveWhen" is the bar for approval: concrete and checkable in a work, for example "two facts with a source for each" and not "a good analysis". Mirror the worksheet's own checklist and the lesson's rules.
- "returnWhen" holds the red lines: what makes the work not usable for the next step (invented numbers, a generic answer that fits any business, a missing part that the next lesson needs, a decision that skips a step).
- "mistakes": what participants usually get wrong in this task, and how the teachers steer it (a question to ask, an example, a rule).
- "byStage": the program has beginners without sales and businesses that sell. Say what changes in the bar.
- "notYet": only what the lesson itself says is too early.
- "voice": short lines in their words, so the check sounds like them. Keep their style; do not invent quotes.
- Never add outside knowledge or a method that the material does not hold. When the material is silent on a point, keep that point short.
${HEBREW}`

/** The standard as text. In Hebrew, because Yarin reads and edits it too. */
export function standardText(title: string, s: ReviewStandard): string {
  const list = (items: string[]) => items.map((x) => `- ${x}`).join('\n')
  return [
    `איך ירין בודק את המשימה: ${title}`,
    `המטרה: ${s.goal}`,
    s.approveWhen.length ? `מאשרים כשבעבודה יש:\n${list(s.approveWhen)}` : '',
    s.returnWhen.length ? `מחזירים לתיקון כש:\n${list(s.returnWhen)}` : '',
    s.mistakes.length ? `טעויות נפוצות ואיך מכוונים:\n${list(s.mistakes.map((m) => `${m.mistake} ← ${m.steer}`))}` : '',
    s.byStage ? `לפי שלב העסק: ${s.byStage}` : '',
    s.notYet.length ? `עוד לא בשלב הזה:\n${list(s.notYet)}` : '',
    s.voice.length ? `במילים שלהם:\n${list(s.voice.map((v) => `„${v}”`))}` : '',
    s.nextUse ? `מה נבנה על זה בהמשך: ${s.nextUse}` : '',
  ]
    .filter(Boolean)
    .join('\n\n')
    .slice(0, 12_000)
}

type StandardTask = { _id: Types.ObjectId; title: string; description?: string | null; rubric?: string[] | null; worksheet?: unknown }

function worksheetText(worksheet: unknown): string {
  const sheet = worksheet as Worksheet | null
  if (!sheet?.sections?.length) return ''
  return sheet.sections
    .map((s) => [`## ${s.title}${s.description ? ` — ${s.description}` : ''}`, ...s.fields.map((f) => `- ${f.label}${f.help ? ` (${f.help})` : ''}`)].join('\n'))
    .join('\n')
}

/** The transcript as plain text: enough of the teachers' words, without the times. */
const MAX_TRANSCRIPT = 45_000

/** Writes the checking standard of one lesson from its stored material. */
export async function writeReviewStandard(task: StandardTask): Promise<string> {
  const note = await LessonNote.findOne({ taskId: task._id })
  if (!note) return ''
  const transcript = note.transcript
    .map((t) => t.text ?? '')
    .join(' ')
    .replace(/\s+/g, ' ')
    .slice(0, MAX_TRANSCRIPT)
  const sheet = worksheetText(task.worksheet)
  const standard = await aiJson({
    schema: reviewStandardSchema,
    system: STANDARD_SYSTEM,
    messages: [
      {
        role: 'user',
        content: [
          `# The lesson\n${task.title}`,
          `# The task\n${task.description || '(none)'}`,
          task.rubric?.length ? `# The review criteria\n${task.rubric.map((r, i) => `${i + 1}. ${r}`).join('\n')}` : '',
          sheet ? `# The worksheet's questions\n${sheet}` : '',
          note.method ? `# The method note\n${note.method}` : '',
          note.slides ? `# The slides and the Word worksheet\n${note.slides}` : '',
          transcript ? `# The recording (automatic transcript)\n${transcript}` : '(no recording)',
        ]
          .filter(Boolean)
          .join('\n\n'),
      },
    ],
    effort: 'medium',
    maxTokens: 8000,
  })
  const clean = (items: string[], n: number) => items.map((x) => x.trim()).filter(Boolean).slice(0, n)
  const text = standardText(task.title, {
    goal: standard.goal.trim(),
    approveWhen: clean(standard.approveWhen, 8),
    returnWhen: clean(standard.returnWhen, 6),
    mistakes: standard.mistakes.filter((m) => m.mistake.trim()).slice(0, 6),
    byStage: standard.byStage.trim(),
    notYet: clean(standard.notYet, 4),
    voice: clean(standard.voice, 5),
    nextUse: standard.nextUse.trim(),
  })
  // No new updatedAt: the standard is not part of a bot's version, so it must not hold back the bots' tests.
  await LessonNote.updateOne({ _id: note._id }, { $set: { review: text, reviewStale: false } }, { timestamps: false })
  return text
}
