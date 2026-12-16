import { z } from 'zod'
import { businessFile } from '../ai/businessFile.ts'
import { aiJson } from '../ai/claude.ts'
import { methodOfTask, standardOfTask } from '../ai/knowledge.ts'
import { HEBREW, PROGRAM, UNTRUSTED } from '../ai/prompts.ts'
import { markEdits, runTeamEdit } from '../auth/teamEdit.ts'
import { answersAsText, fieldAnswerText, type Worksheet, type WorksheetAnswers, type WorksheetField } from '../game/content.ts'
import { AdiMeeting } from '../models/Adi.ts'
import { ResearchCall } from '../models/Research.ts'
import type { Work } from './center.ts'
import { logEvent, type CoachReviewDoc, type ImproveAction } from './models.ts'
import { INSTRUCTION_FIELDS, instructionOf } from './rules.ts'
import { INSTRUCTION_KEYS } from './models.ts'

// "שיפור עבודה באמצעות AI" (Yarin, 17 Dec). Yarin used to photograph a work, ask another AI what to keep, add,
// replace or ask, and type the result back into the portal. Here the AI reads everything the portal knows about the
// customer (the business file, the other lessons, the meeting summaries, the research calls) and decides per field:
//   keep     the answer is good for this lesson and this business: no change
//   add      the answer is right but misses something that the data holds: the full answer with the addition
//   replace  the data holds a clearly better answer: the full new answer
//   ask      a fact is missing that only the customer knows: one focused question, no answer
// The new answers are in the first person, ready to approve. Nothing reaches the customer's field until a coach
// approves it (applyImprovement). It never invents facts, and it fits the demand to the business stage.

const clip = (s: string | null | undefined, n: number) => (s ?? '').replace(/[ \t]{2,}/g, ' ').trim().slice(0, n)
const day = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : 'no date')

/** The fields the AI may write: text, number, list and table. Choices stay the customer's. */
const writable = (f: WorksheetField) => ['short', 'long', 'number', 'list', 'table'].includes(f.type)

const improveSchema = z.object({
  stage: z
    .string()
    .describe('For the coach, in Hebrew, one sentence: the business stage you see in the data (before launch / first customers / active and selling) and what it means for this work.'),
  summary: z.string().describe('For the coach, in Hebrew, 1-2 sentences: where the work stands and what the main change is. No praise.'),
  fields: z
    .array(
      z.object({
        fieldId: z.string().describe('The id in square brackets, exactly as written.'),
        action: z.enum(['keep', 'add', 'replace', 'ask']),
        text: z
          .string()
          .describe('add/replace for a short, long or number field: the full new answer, ready to put in the field, in Hebrew, in the first person (as the business owner writes). For "add": their text with the addition. Empty otherwise.'),
        rows: z
          .array(z.array(z.string()))
          .describe('add/replace for a list or table field: ALL the rows of the new answer, old rows that stay included. A list: one cell per row. A table: one cell per column, in the column order. Empty otherwise.'),
        note: z
          .string()
          .describe('To the participant, in Hebrew, plural, 1-2 short sentences: what changed and why it is better for their business. With "ask": why this fact is needed. Empty with "keep".'),
        question: z.string().describe('Only with "ask": one focused question in Hebrew that gets exactly the missing fact. Empty otherwise.'),
        sources: z
          .array(z.string())
          .describe('add/replace: where the facts of the new answer come from, short Hebrew labels such as "שיחת מחקר 12.12", "פגישה 10.12", "שיעור 02", "התשובה שלהם". Empty otherwise.'),
      }),
    )
    .describe('One entry for every field of the work, in the order of the work.'),
})

const SYSTEM = `You are the senior coach of ${PROGRAM}
You improve one participant's work, field by field, the way Yarin does by hand: you read everything the program knows about their business and make each answer as good as their real data allows.

For every field choose one action:
- "keep": the answer is good enough for this lesson and this business. Do not touch good answers, and do not polish wording for its own sake.
- "add": the answer is right but misses something that the data below already holds (a pain from a research call, a number from their money map, a decision from a meeting). Write the full answer: their text plus the addition.
- "replace": the data holds a clearly better answer (theirs is vague, generic, contradicts their own facts, or answers another question). Write the full new answer.
- "ask": the field needs a fact that only they know and that is not in the data. Ask one focused, concrete question that gets exactly that fact. Do not write an answer.

How to write a new answer:
- In the first person, as the business owner writes about their own business, in plain Hebrew. Concrete: names, numbers, words of real customers.
- Only facts that appear in the data below: their answers, other lessons, the business file, the meeting summaries, the research calls. Never invent a fact, a number, a price, a quote, a customer, a result or a promise. When the new answer needs a fact that is not there, choose "ask" instead.
- Keep what is already good in their answer, and keep their own words where they work.
- Quotes of customers come only from research calls or from their own answers.
- A list or table answer: write all its rows, in the column order given.

The business stage:
- Read the stage from the data (revenue, customers, sales calls, what they wrote). A business before launch or without customers cannot have real sales numbers, retention or testimonials: do not demand them and do not ask for them. Ask for what fits their stage (an estimate, a plan, a first test) and say so in the note.

The note to the participant: short, warm and practical, plural (אתם). It says what changed and why it helps their business. Never "deepen the answer" or "be more specific": either give the better answer or ask the exact question.

Follow the lesson's method and the review instructions below. Instructions marked as a draft are Yarin's draft: use them as guidance.
${UNTRUSTED}
${HEBREW}`

/** The meetings with Yarin or Oran, newest first. */
async function meetingsText(customerId: Work['customer']['_id']): Promise<string> {
  const meetings = await AdiMeeting.find({ customerId }).sort({ at: -1 }).limit(8).lean()
  if (!meetings.length) return ''
  let budget = 7000
  const lines: string[] = []
  for (const m of meetings) {
    const tasks = (m.tasks ?? []).map((t) => `  - ${clip(t.text, 300)}${t.doneAt ? ' (done)' : ''}`).join('\n')
    const line = [`## Meeting ${day(m.at)} with ${m.with}`, m.workedOn && `What we worked on: ${clip(m.workedOn, 1200)}`, m.problem && `The main problem: ${clip(m.problem, 800)}`, tasks && `Tasks:\n${tasks}`, m.goal && `Goal until the next meeting: ${clip(m.goal, 600)}`]
      .filter(Boolean)
      .join('\n')
    if (line.length > budget) break
    budget -= line.length
    lines.push(line)
  }
  return lines.join('\n\n')
}

/** The research and sales calls: what was learned, the findings with quotes, and a part of the transcript. */
async function callsText(customerId: Work['customer']['_id']): Promise<string> {
  const calls = await ResearchCall.find({ customerId, status: 'ready' }).sort({ on: -1 }).limit(12).select('kind title on who analysis findings transcript').lean()
  if (!calls.length) return ''
  const WHO: Record<string, string> = { current: 'a current customer', past: 'a past customer', potential: 'a potential customer', '': 'unknown' }
  let budget = 16000
  const parts: string[] = []
  for (const c of calls) {
    const findings = (c.findings ?? [])
      .filter((f) => f.state !== 'dismissed')
      .slice(0, 15)
      .map((f) => `  - [${f.category}] ${clip(f.text, 300)}${f.quote ? ` ("${clip(f.quote, 200)}")` : ''}`)
      .join('\n')
    const part = [
      `## ${c.kind === 'sales' ? 'Sales call' : 'Research call'} ${c.on}: ${clip(c.title, 120)} (with ${WHO[c.who ?? ''] ?? 'unknown'})`,
      c.analysis?.summary && `What was learned: ${clip(c.analysis.summary, 1200)}`,
      findings && `Findings:\n${findings}`,
      !findings && c.transcript && `Part of the transcript:\n${clip(c.transcript, 2500)}`,
    ]
      .filter(Boolean)
      .join('\n')
    if (part.length > budget) break
    budget -= part.length
    parts.push(part)
  }
  return parts.join('\n\n')
}

/** The lesson's review instructions: the approved version is already in the standard; a draft comes in marked. */
async function draftInstructions(task: Work['task']): Promise<string> {
  const doc = await instructionOf(task._id.toString(), task.title)
  if (!doc || doc.approved) return ''
  const fields = (doc.draft ?? {}) as Record<string, string>
  const text = INSTRUCTION_KEYS.filter((k) => fields[k]?.trim())
    .map((k) => `## ${INSTRUCTION_FIELDS[k].en}\n${clip(fields[k], 2000)}`)
    .join('\n\n')
  return text ? `# Review instructions of this lesson (DRAFT, not approved yet)\n${text}` : ''
}

function fieldsGuide(ws: Worksheet): string {
  return ws.sections
    .flatMap((s) => s.fields.map((f) => `- [${f.id}] (${s.title}) ${f.label} · type ${f.type}${f.type === 'table' ? ` · columns: ${f.columns.join(' | ')}` : ''}${!writable(f) ? ' · choice field: keep or ask only' : ''}${f.help ? ` · hint: ${clip(f.help, 200)}` : ''}`))
    .join('\n')
}

/** Everything the AI reads for one work, as one text (also used by the test script). */
export async function improveInput(work: Work, review: CoachReviewDoc | null, answers?: WorksheetAnswers): Promise<{ text: string; ws: Worksheet }> {
  const { response, customer, plan, task } = work
  const ws = task.worksheet as Worksheet | null | undefined
  if (!ws) throw new Error('no worksheet')
  const values = answers ?? ((response.answers ?? {}) as WorksheetAnswers)
  const [method, standard, draft, business, meetings, calls] = await Promise.all([
    methodOfTask(task._id.toString()),
    standardOfTask(task._id.toString()),
    draftInstructions(task),
    businessFile(customer, { plan, skipTaskId: task._id.toString(), forTeam: true }),
    meetingsText(customer._id),
    callsText(customer._id),
  ])
  const examiner = response.review
  const parts = [
    `# The lesson: ${task.title}\n${clip(task.description, 2500)}${task.rubric?.length ? `\nWhat a good work shows:\n${task.rubric.map((r) => `- ${r}`).join('\n')}` : ''}`,
    method && `# The lesson's method\n${clip(method, 6000)}`,
    standard && clip(standard, 8000),
    draft,
    `# The fields of the work\n${fieldsGuide(ws)}`,
    `<their_work>\n${answersAsText(ws, values, { ids: true })}\n</their_work>`,
    response.fileText && `<their_file>\n${clip(response.fileText, 8000)}\n</their_file>`,
    examiner?.headline && `# The examiner's last check\n${clip(examiner.headline, 600)}\n${(examiner.points ?? []).map((p) => `- [${p.level}] ${p.label || 'the work'}: ${clip(p.missing || p.now, 500)}`).join('\n')}`,
    `# Their business file\n${business}`,
    meetings && `# Meeting summaries with Yarin or Oran (newest first)\n${meetings}`,
    calls && `# Their research and sales calls (newest first)\n${calls}`,
    review?.instruction.trim() && `# The coach's instruction for this check (it leads)\n${clip(review.instruction, 3000)}`,
  ]
  return { text: parts.filter(Boolean).join('\n\n'), ws }
}

type ImproveOut = z.infer<typeof improveSchema>

/** One AI call for the whole work. */
export async function runImprove(text: string): Promise<ImproveOut> {
  return aiJson({ schema: improveSchema, system: SYSTEM, messages: [{ role: 'user', content: text }], effort: 'high', maxTokens: 32000 })
}

/** The AI's rows or text as the value of the field, or null when it does not fit the field. */
function valueOf(field: WorksheetField, out: ImproveOut['fields'][number]): WorksheetAnswers[string] | null {
  if (field.type === 'list') {
    const rows = out.rows.map((r) => clip(r.join(' '), 2000)).filter(Boolean)
    return rows.length ? rows.slice(0, 40) : null
  }
  if (field.type === 'table') {
    const n = Math.max(1, field.columns.length)
    const rows = out.rows.map((r) => Array.from({ length: n }, (_, i) => clip(r[i] ?? '', 2000))).filter((r) => r.some(Boolean))
    return rows.length ? rows.slice(0, 40) : null
  }
  const t = out.text.trim() || out.rows.flat().join('\n').trim()
  if (!t) return null
  if (field.type === 'number') {
    const n = Number(t.replace(/[,₪\s]/g, ''))
    return Number.isFinite(n) ? n : null
  }
  return t.slice(0, 6000)
}

/** The proposals of the AI, ready for the coach's screen. */
export function proposalsOf(ws: Worksheet, answers: WorksheetAnswers, out: ImproveOut, by: string) {
  const fields = new Map(ws.sections.flatMap((s) => s.fields.map((f) => [f.id, f] as const)))
  const seen = new Set<string>()
  const list = []
  for (const o of out.fields) {
    const field = fields.get(o.fieldId)
    if (!field || seen.has(field.id)) continue
    seen.add(field.id)
    let action = o.action as ImproveAction
    let value: WorksheetAnswers[string] | null = null
    if (action === 'add' || action === 'replace') {
      value = writable(field) ? valueOf(field, o) : null
      // A new answer that does not fit the field is not offered: the coach sees the note only.
      if (value === null) action = o.question.trim() ? 'ask' : 'keep'
    }
    const before = fieldAnswerText(field, answers[field.id])
    list.push({
      fieldId: field.id,
      label: clip(field.label, 300),
      action,
      before: before.slice(0, 12000),
      value,
      text: value === null ? '' : fieldAnswerText(field, value).slice(0, 12000),
      note: action === 'keep' ? '' : clip(o.note, 1500),
      question: action === 'ask' ? clip(o.question, 800) : '',
      sources: action === 'add' || action === 'replace' ? o.sources.map((s) => clip(s, 200)).filter(Boolean).slice(0, 8) : [],
      state: 'open' as const,
      by: '',
      at: null,
    })
  }
  return { at: new Date(), by, stage: clip(out.stage, 1000), summary: clip(out.summary, 2000), fields: list }
}

/** Runs the AI on the review's work and keeps the proposals on the review (a new run replaces the open ones). */
export async function improveReview(work: Work, review: CoachReviewDoc, by: string): Promise<void> {
  const { text, ws } = await improveInput(work, review)
  const out = await runImprove(text)
  const answers = (work.response.answers ?? {}) as WorksheetAnswers
  const fresh = proposalsOf(ws, answers, out, by)
  // What the coach already decided stays; the new run fills the rest.
  const decided = new Map((review.improve?.fields ?? []).filter((f) => f.state !== 'open').map((f) => [f.fieldId, f]))
  fresh.fields = fresh.fields.map((f) => (decided.has(f.fieldId) ? (decided.get(f.fieldId)!.toObject() as typeof f) : f))
  review.improve = fresh as unknown as CoachReviewDoc['improve']
  logEvent(review, by, 'improved', `${fresh.fields.filter((f) => f.action !== 'keep').length} שדות לשינוי`)
}

export class ImproveError extends Error {}

/**
 * The coach approves one proposal. add/replace: the new answer goes into the customer's field, with the team badge
 * ("נערך ע״י …"); the answer before it stays in the proposal, so "undo" can put it back. ask: the question goes to
 * the customer with the review. `text` = the coach edited the proposal first (text fields only).
 */
export async function applyImprovement(work: Work, review: CoachReviewDoc, fieldId: string, editor: { by: string; byId: string }, text?: string): Promise<void> {
  const item = review.improve?.fields.find((f) => f.fieldId === fieldId)
  if (!item) throw new ImproveError('ההצעה לא נמצאה')
  if (item.state === 'applied') return
  const ws = work.task.worksheet as Worksheet | null | undefined
  const field = ws?.sections.flatMap((s) => s.fields).find((f) => f.id === fieldId)
  if (!field) throw new ImproveError('השאלה לא נמצאה בדף העבודה')
  if (item.action === 'add' || item.action === 'replace') {
    let value = item.value as WorksheetAnswers[string] | null
    if (text !== undefined && text.trim()) {
      if (field.type !== 'short' && field.type !== 'long') throw new ImproveError('אפשר לערוך כאן רק תשובה של טקסט')
      value = text.trim().slice(0, 6000)
      item.text = value
      item.value = value
    }
    if (value === null || value === undefined) throw new ImproveError('אין כאן תשובה לאישור')
    const current = (work.response.answers ?? {}) as WorksheetAnswers
    item.beforeValue = current[fieldId] ?? undefined
    const answers = { ...current, [fieldId]: value }
    work.response.answers = answers
    work.response.markModified('answers')
    await work.response.save()
    await runTeamEdit({ adminId: editor.byId, adminName: editor.by, customerId: String(work.customer._id) }, () => markEdits(work.customer._id, [`ws:${work.task._id.toString()}:${fieldId}`]))
  } else if (item.action !== 'ask') {
    throw new ImproveError('בשדה הזה אין שינוי')
  }
  item.state = 'applied'
  item.by = editor.by
  item.at = new Date()
  logEvent(review, editor.by, 'improve-applied', item.label)
}

/** Undo: the customer's answer from before goes back (only when nobody changed the field since). */
export async function undoImprovement(work: Work, review: CoachReviewDoc, fieldId: string, by: string): Promise<void> {
  const item = review.improve?.fields.find((f) => f.fieldId === fieldId)
  if (!item || item.state === 'open') return
  if (item.state === 'applied' && (item.action === 'add' || item.action === 'replace')) {
    const ws = work.task.worksheet as Worksheet | null | undefined
    const field = ws?.sections.flatMap((s) => s.fields).find((f) => f.id === fieldId)
    const answers = { ...((work.response.answers ?? {}) as WorksheetAnswers) }
    if (field && fieldAnswerText(field, answers[fieldId]) !== item.text) throw new ImproveError('השדה השתנה מאז האישור, ולכן אי אפשר להחזיר אותו אוטומטית')
    const before = item.beforeValue as WorksheetAnswers[string] | undefined
    if (before === undefined || before === null) delete answers[fieldId]
    else answers[fieldId] = before
    work.response.answers = answers
    work.response.markModified('answers')
    await work.response.save()
  }
  item.state = 'open'
  item.beforeValue = undefined
  item.by = ''
  item.at = null
  logEvent(review, by, 'improve-undone', item.label)
}
