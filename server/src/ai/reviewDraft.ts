import { z } from 'zod'
import { ReviewExample, getStyleGuide, type ReviewExampleDoc } from '../models/ReviewStyle.ts'
import { aiJson, type SystemPart } from './claude.ts'
import { HEBREW, MOMENTUM, PROGRAM, UNTRUSTED } from './prompts.ts'

// The draft of Yarin's own check. The examiner ("הבוחן") scores the work against the rubric; this draft writes
// what Yarin would send: comments next to the answers, in his words, that say what to fix, why it matters to the
// business and what the fixed answer must contain. It learns his voice from his own checks (few-shot examples),
// not from training. Yarin edits the draft and sends it; nothing goes to the customer without him.

export const draftSchema = z.object({
  snapshot: z
    .string()
    .describe('For Yarin, not for the participant: a professional snapshot of this version in 1-2 short sentences in Hebrew. Where the work stands, what improved, and what still blocks approval. No greeting.'),
  fixes: z
    .array(
      z.object({
        item: z.string().describe('One thing the previous check asked for, shortened, in Hebrew.'),
        status: z.enum(['fixed', 'partly', 'open']),
        note: z.string().describe('One short sentence in Hebrew: what changed, or what is still missing.'),
      }),
    )
    .describe('Only when there is a previous check: one entry per thing it asked for. Otherwise empty.'),
  comments: z
    .array(
      z.object({
        fieldId: z.string().describe('The id in square brackets of the answer this comment is about, exactly as written in the work. An empty string for the work as a whole or its files.'),
        quote: z.string().describe('A few exact words of theirs from that answer, or an empty string when the answer is empty or the comment is about something missing.'),
        problem: z.string().describe('What is wrong or missing, in one or two sentences, in Hebrew.'),
        why: z.string().describe('Why it matters for their business (sales, customers, money, time), in one sentence, in Hebrew.'),
        fix: z.string().describe('Exactly what to do, as an instruction, with a short example from their own business, in Hebrew.'),
        output: z.string().describe('What the fixed answer must contain so that it is approved, in one sentence, in Hebrew.'),
        level: z.enum(['must', 'nice']).describe('"must" = without this fix the work is not approved. "nice" = a recommendation that makes good work better.'),
      }),
    )
    .describe('The comments, the most important first.'),
  verdict: z.enum(['approve', 'return']).describe('"return" when there is at least one "must" comment; otherwise "approve".'),
  note: z.string().describe('The general message to the participant, 3-6 sentences in Hebrew, in Yarin\'s voice. No signature.'),
  tasks: z
    .array(
      z.object({
        title: z.string().describe('A short action title in Hebrew.'),
        description: z.string().describe('What exactly to do and what to hand in, 1-3 sentences in Hebrew.'),
        priority: z.enum(['high', 'normal']),
        dueInDays: z.number().describe('In how many days it is due (1-14).'),
      }),
    )
    .describe('0-3 personal next steps for the business that go beyond this worksheet. Often empty.'),
})

export type ReviewDraftOutput = z.infer<typeof draftSchema>

const DRAFT_SYSTEM = `You write a draft of Yarin's personal check of one participant's work in ${PROGRAM}
Yarin reads the draft, changes what he wants and sends it under his name. Write it as he would: a mentor who reads every answer, cares about the business more than about the worksheet, and says exactly what to do next.

How Yarin checks
- The business comes first. An answer is good when it helps this business sell, get customers or make a decision. An answer that could belong to any business is generic, and generic is not approved.
- He comments next to the answers, like comments in a shared document. Each comment points at one answer (by its [id]), quotes a few of their words, says what is wrong or missing, why it matters for this business, exactly how to fix it (with a short example from their own business, never a ready answer to copy), and what the fixed answer must contain.
- "must" = without this fix the work is not approved. "nice" = a recommendation that makes good work better. Do not dress a recommendation as a must. At most 3 must comments and 2 nice comments: the ones that move the business most. Do not comment on answers that are fine.
- The verdict is "approve" only when there is no must comment. The examiner's score is background, not the decision: good work with a low score can be approved, and a high score with a generic core is returned.
- When there is a previous check: first check, item by item, whether this version fixed what it asked (fixes). Do not repeat a comment on an answer that was fixed. Do not reopen an answer that was approved before and did not change, unless it now contradicts a newer answer.
- When Yarin gave points for this check, they are the core of the check. Build the comments and the note around them, in his direction, even when you would choose differently.
- The note: start with one specific strength (name the answer by its question, in Hebrew), then the main fix and why it matters, then the next step. 3-6 sentences. No greeting line, no signature, no emojis, no lists.
- The [id] marks are for the fieldId only. The participant reads every text you write: never write an id or square brackets in the note, a comment, a fix or a task.
- Tasks: only next steps outside this worksheet that the business needs now (a call, a test with real customers, a number to measure). Most checks have none. Never repeat an open task.
- Never invent facts about their business. Use the business information only to judge fit; never quote it as their work.
- When a "style" section with examples follows, write like the "yarin_sent" parts: his words, his length, his directness. An "ai_draft" part next to it shows what he changed in a draft: learn from the difference.
${MOMENTUM}
${UNTRUSTED}
${HEBREW}`

// ---------- Yarin's examples ----------

const EXAMPLES_BUDGET = 18_000
const MAX_EXAMPLES = 6

/** The examples for one draft: the same lesson first, then the ones Yarin pasted, then the newest that he changed. */
async function pickExamples(taskTitle: string): Promise<ReviewExampleDoc[]> {
  const [same, pasted, edited] = await Promise.all([
    taskTitle ? ReviewExample.find({ taskTitle }).sort({ createdAt: -1 }).limit(3) : [],
    ReviewExample.find({ source: 'pasted' }).sort({ createdAt: -1 }).limit(6),
    ReviewExample.find({ source: 'sent', edited: true }).sort({ createdAt: -1 }).limit(6),
  ])
  const picked: ReviewExampleDoc[] = []
  const seen = new Set<string>()
  let size = 0
  for (const e of [...same, ...pasted, ...edited]) {
    if (picked.length >= MAX_EXAMPLES || seen.has(e.id as string)) continue
    const length = e.final.length + Math.min(e.draft.length, 3000) + Math.min(e.work.length, 2000)
    if (size + length > EXAMPLES_BUDGET) continue
    seen.add(e.id as string)
    picked.push(e)
    size += length
  }
  return picked
}

function exampleText(e: ReviewExampleDoc): string {
  const parts = [`<example source="${e.source}" task="${e.taskTitle.replace(/"/g, "'")}">`]
  if (e.work) parts.push(`<work_excerpt>\n${e.work.slice(0, 2000)}\n</work_excerpt>`)
  if (e.draft && e.edited) parts.push(`<ai_draft>\n${e.draft.slice(0, 3000)}\n</ai_draft>`)
  parts.push(`<yarin_sent>\n${e.final}\n</yarin_sent>`, '</example>')
  return parts.join('\n')
}

async function styleText(taskTitle: string): Promise<string> {
  const [guide, examples] = await Promise.all([getStyleGuide(), pickExamples(taskTitle)])
  if (!guide.trim() && examples.length === 0) return ''
  return [
    '# Yarin\'s style',
    guide.trim() ? `In his own words, how he checks:\n<guide>\n${guide.trim()}\n</guide>` : '',
    examples.length ? `Checks he wrote:\n${examples.map(exampleText).join('\n\n')}` : '',
  ]
    .filter(Boolean)
    .join('\n\n')
}

// ---------- The draft ----------

export type DraftComment = Omit<ReviewDraftOutput['comments'][number], 'fieldId'> & { fieldId: string; label: string }

export type DraftInput = {
  task: { title: string; description: string; rubric: string[] }
  method: string
  /** How Yarin checks the work of this lesson ('' = not written yet). */
  standard: string
  business: string
  /** The examiner's check of this version, as text ('' = none). */
  examiner: string
  /** Yarin's check of an earlier version (or of this one, when he drafts again). */
  previousCheck: { about: 'earlier' | 'this'; verdict: string; note: string; comments: { label: string; problem: string; fix: string; level: string }[] } | null
  /** What changed from the previous version, answer by answer ('' = the first version, or work done in files). */
  changes: string
  openTasks: string[]
  points: string
  /** The work with [fieldId] marks. */
  work: string
  fileText: string
  /** fieldId → label of the worksheet, to check the AI's ids. */
  fields: Map<string, string>
}

export async function draftReview(input: DraftInput): Promise<{ snapshot: string; verdict: 'approve' | 'return'; note: string; comments: DraftComment[]; fixes: ReviewDraftOutput['fixes']; tasks: ReviewDraftOutput['tasks'] }> {
  const style = await styleText(input.task.title)
  const system: SystemPart[] = [{ text: DRAFT_SYSTEM }]
  if (style) system.push({ text: style, cache: true })
  if (input.method) system.push({ text: `What the lesson of this task teaches (Yarin and Oran's method):\n${input.method}`, cache: true })
  if (input.standard) {
    system.push({
      text: `# The checking standard of this task\nThe bar of this lesson, from its recording and its worksheet. Approve against it, return on its red lines, and steer the way it says. Use its lines in their words when they fit.\n${input.standard}`,
      cache: true,
    })
  }

  const previous = input.previousCheck
  const text = [
    `# The task\n${input.task.title}\n\nInstructions:\n${input.task.description || '(none)'}`,
    input.task.rubric.length ? `# The lesson's criteria\n${input.task.rubric.map((r, i) => `${i + 1}. ${r}`).join('\n')}` : '',
    `# The business (known facts)\n${input.business || '(unknown)'}`,
    input.examiner ? `# The examiner's check of this version (background)\n${input.examiner}` : '',
    previous
      ? `# Yarin's previous check (${previous.about === 'this' ? 'of this same version' : 'of the previous version'}, verdict: ${previous.verdict})\n${previous.note || '(no general note)'}${
          previous.comments.length ? `\nComments:\n${previous.comments.map((c) => `- [${c.level}] ${c.label || 'the work'}: ${c.problem} → ${c.fix}`).join('\n')}` : ''
        }`
      : '',
    input.changes ? `# What changed from the previous version (computed, exact)\nDo not comment again on an unchanged answer that was fine or approved before. A must comment of the previous check on an unchanged answer is not fixed.\n<changes>\n${input.changes.slice(0, 6000)}\n</changes>` : '',
    input.openTasks.length ? `# Open follow-up tasks of this participant (do not repeat them)\n${input.openTasks.map((t) => `- ${t}`).join('\n')}` : '',
    input.points.trim() ? `# Yarin's points for this check (the core of the check)\n<points>\n${input.points.trim()}\n</points>` : '',
    `# The work to check\n<work>\n${input.work || '(no worksheet answers)'}\n</work>`,
    input.fileText ? `# The text of the files they handed in\n<files>\n${input.fileText.slice(0, 10_000)}\n</files>` : '',
  ]
    .filter(Boolean)
    .join('\n\n')

  const out = await aiJson({ schema: draftSchema, system, messages: [{ role: 'user', content: text }], effort: 'medium', maxTokens: 10_000 })

  // Ids are for the fieldId only. One that slips into a text becomes the question's words, so the customer never sees it.
  const named = (s: string) =>
    s.replace(/\[([\w-]{1,60})\]/g, (whole, id: string) => {
      const label = input.fields.get(id)
      if (label) return `„${label.length > 60 ? `${label.slice(0, 60)}…` : label}”`
      return /^(?=.*[a-z_])[a-z0-9_-]+$/i.test(id) ? '' : whole
    })
  const clip = (s: string, n: number) => named(s).replace(/ {2,}/g, ' ').trim().slice(0, n)
  const comments: DraftComment[] = out.comments.slice(0, 9).map((c) => {
    const fieldId = input.fields.has(c.fieldId) ? c.fieldId : ''
    return {
      fieldId,
      label: fieldId ? clip(input.fields.get(fieldId)!, 300) : '',
      quote: clip(c.quote, 600),
      problem: clip(c.problem, 1200),
      why: clip(c.why, 1200),
      fix: clip(c.fix, 1200),
      output: clip(c.output, 1200),
      level: c.level,
    }
  })
  // The order on the screen: what blocks approval first.
  comments.sort((a, b) => Number(b.level === 'must') - Number(a.level === 'must'))
  return {
    snapshot: clip(out.snapshot, 600),
    // A must comment always means "return", whatever the model said.
    verdict: comments.some((c) => c.level === 'must') ? 'return' : out.verdict,
    note: clip(out.note, 4000),
    comments,
    fixes: previous ? out.fixes.slice(0, 12).map((f) => ({ item: clip(f.item, 600), status: f.status, note: clip(f.note, 600) })) : [],
    tasks: out.tasks.slice(0, 3).map((t) => ({
      title: clip(t.title, 200),
      description: clip(t.description, 4000),
      priority: t.priority,
      dueInDays: Math.min(30, Math.max(1, Math.round(t.dueInDays) || 3)),
    })),
  }
}

// ---------- The check as text (for the example bank) ----------

type CheckLike = { verdict: string; note: string; comments: { label: string; quote: string; problem: string; why: string; fix: string; output: string; level: string }[] }

export function checkAsText(check: CheckLike): string {
  const lines = [`Verdict: ${check.verdict === 'approve' ? 'approved' : check.verdict === 'return' ? 'returned for a fix' : 'note only'}`]
  if (check.note.trim()) lines.push('', check.note.trim())
  for (const c of check.comments) {
    lines.push('', `[${c.level === 'must' ? 'must' : 'nice'}] ${c.label || 'The work as a whole'}${c.quote ? ` — “${c.quote}”` : ''}`)
    if (c.problem) lines.push(`Problem: ${c.problem}`)
    if (c.why) lines.push(`Why: ${c.why}`)
    if (c.fix) lines.push(`Fix: ${c.fix}`)
    if (c.output) lines.push(`Approved when: ${c.output}`)
  }
  return lines.join('\n').slice(0, 8000)
}
