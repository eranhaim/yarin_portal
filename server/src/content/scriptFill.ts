import { z } from 'zod'
import { aiJson, type SystemPart } from '../ai/claude.ts'
import { HEBREW, PROGRAM, UNTRUSTED } from '../ai/prompts.ts'
import { VOICE } from './voice.ts'
import type { Pick } from './ai.ts'

// The script system (Yarin, 2026-12-13, items 4 and 5): with a writing template, the script assistant does not write a
// separate draft. It proposes a text for each part of the template (the customer approves part by part), and marks each
// part: complete, needs work, or missing information, with one focused question instead of [square brackets].
// It never invents: a part without facts stays short or empty and gets a question.

export const PART_STATES = ['complete', 'needs', 'missing'] as const
export type PartState = (typeof PART_STATES)[number]

export const FILL_MODES = ['fill', 'improve'] as const
export type FillMode = (typeof FILL_MODES)[number]

export type FillPart = { title: string; question: string; text: string }
export type FilledPart = { index: number; text: string; status: PartState; question: string; why: string }

const RULES = `You are the script assistant ("עוזר התסריט") of ${PROGRAM}
You help one participant, a small business owner, write the script of a short video inside the parts of a writing template of the program.
Truth rules (the most important rules):
- Use only facts that appear in the material you get: the picked sources, the card, the participant's answers in the parts, their added facts, the method and the business file. Never invent a story, an event, a client, a result, a number, a percentage, research, a quote, a testimonial, a proof, scarcity, a deadline or a promise.
- Never write placeholders, square brackets, blanks or "___" in a text. When a part needs a fact that you do not have, write only what the material supports (or leave the text empty), set its status to "missing" or "needs", and ask ONE short, concrete question about exactly that fact.
- The participant's own words are gold: keep their phrases, their story and their facts.
- Never promise an outcome that the material does not support.
${VOICE}
- Follow the template: each part does the job that its title and its question describe, in the template's order, and the parts read together as one flowing spoken script.
- ${HEBREW}
- ${UNTRUSTED}`

const system = (business: string, task: string): SystemPart[] => [
  { text: RULES, cache: true },
  { text: `<business_file>\n${business || '(empty)'}\n</business_file>`, cache: true },
  { text: task },
]

const block = (name: string, text: string) => (text.trim() ? `<${name}>\n${text.trim()}\n</${name}>` : '')
const join = (...parts: string[]) => parts.filter(Boolean).join('\n\n')
const trim = (s: string, max: number) => s.trim().slice(0, max)
const picksText = (picks: Pick[]) => picks.map((p, i) => `P${i + 1} [${p.group === 'avatar' ? 'the audience (avatar)' : 'the creator (who am I)'} · ${p.category}] ${p.text}`).join('\n')
const partsText = (parts: FillPart[]) =>
  parts.map((p, i) => `<part n="${i + 1}">\nTitle: ${p.title}\nQuestion of the template: ${p.question || '(none)'}\nThe participant's text now: ${p.text || '(empty)'}\n</part>`).join('\n')

const STATUS_HELP = `Status of a part: "complete" = it does its job with real facts; "needs" = it has real material but is unclear, too general or too long, or misses one detail; "missing" = there is no material for it yet.`

const partOut = z.object({
  part: z.number().int().describe('The number of the part, as in <part n="...">.'),
  text: z.string().describe('The proposed Hebrew text for this part: spoken, short lines. No brackets or placeholders. Empty if there is no material at all.'),
  status: z.enum(PART_STATES),
  question: z.string().describe('When the status is "needs" or "missing": one short, concrete Hebrew question about the fact that is missing. Otherwise empty.'),
  why: z.string().describe('Up to 12 Hebrew words: what you changed and why. Empty if nothing changed.'),
})

const fillSchema = z.object({
  parts: z.array(partOut).describe('One entry for each part of the template, in order.'),
  notes: z.array(z.string()).describe('Up to 3 short Hebrew notes about the whole script. Empty if there is nothing to add.'),
})

const FILL_TASK: Record<FillMode, string> = {
  fill: `Task: fill the parts of the template from the material. A part that the participant already wrote keeps their text; change it only to fix a clear problem (an unclear sentence, a missing link to the next part), with the smallest change. An empty part gets a text built only from the material, or stays empty with status "missing" and a question. ${STATUS_HELP}`,
  improve: `Task: a light edit of every part that has text. Keep the participant's sentences, story, facts and words; most of the text stays word for word. Change a part only where it really hurts the video (unclear, too long, repeated, or no link to the next part), with the smallest change; a part that works keeps its text exactly and gets an empty "why". Do not add new facts. An empty part stays empty with status "missing" and a question. ${STATUS_HELP}`,
}

const BRACKETS = /\[[^\]\n]{0,120}\]|_{3,}/g

/** A text from the model as it may go on the card: no placeholders (a leftover one turns the part into "needs" with a question). */
function clean(raw: FilledPart, fallbackQuestion: string): FilledPart {
  const holes = raw.text.match(BRACKETS) ?? []
  if (!holes.length) return raw
  const text = raw.text.replace(BRACKETS, '…').replace(/[ \t]{2,}/g, ' ').trim()
  const inner = holes[0]!.replace(/^\[|\]$/g, '').replace(/^כאן:\s*/, '').trim()
  return {
    ...raw,
    text,
    status: raw.status === 'complete' ? 'needs' : raw.status,
    question: raw.question || (inner && !/^_+$/.test(inner) ? `מה לכתוב כאן: ${inner}?` : fallbackQuestion),
  }
}

function shape(parts: FillPart[], list: z.infer<typeof partOut>[]): FilledPart[] {
  return parts.map((p, i) => {
    const got = list.find((x) => x.part === i + 1)
    if (!got) return { index: i, text: p.text, status: p.text.trim() ? 'complete' : 'missing', question: '', why: '' }
    const status = got.text.trim() ? got.status : 'missing'
    return clean(
      { index: i, text: trim(got.text, 2000), status, question: status === 'complete' ? '' : trim(got.question, 300), why: trim(got.why, 200) },
      p.question ? trim(p.question, 300) : 'מה תרצו להגיד בחלק הזה?',
    )
  })
}

export type FillInput = {
  mode: FillMode
  title: string
  hook: string
  cta: string
  note: string
  picks: Pick[]
  method: string
  parts: FillPart[]
}

export async function fillParts(business: string, input: FillInput): Promise<{ parts: FilledPart[]; notes: string[] }> {
  const content = join(
    block('idea', input.title),
    block('picked_sources', picksText(input.picks)),
    block('method', input.method),
    block('hook', input.hook),
    block('call_to_action', input.cta),
    block('added_facts', input.note),
    block('template_parts', partsText(input.parts)),
  )
  const out = await aiJson({ schema: fillSchema, system: system(business, FILL_TASK[input.mode]), messages: [{ role: 'user', content }], effort: 'medium', maxTokens: 6000 })
  return { parts: shape(input.parts, out.parts), notes: out.notes.slice(0, 3).map((n) => trim(n, 300)) }
}

const mergeSchema = z.object({
  text: z.string().describe('The new Hebrew text of the part, with the answer woven in. No brackets or placeholders.'),
  status: z.enum(PART_STATES),
  question: z.string().describe('When something is still missing: one short Hebrew question about it. Otherwise empty.'),
  why: z.string().describe('Up to 12 Hebrew words: what changed.'),
})

export type MergeInput = { title: string; hook: string; picks: Pick[]; method: string; parts: FillPart[]; index: number; question: string; answer: string }

/** "שלב בתסריט": weaves the customer's answer to a focused question into one part. The other parts are context only. */
export async function mergeAnswer(business: string, input: MergeInput): Promise<FilledPart> {
  const target = input.parts[input.index]!
  const task = `Task: the participant answered a question about part ${input.index + 1} ("${target.title}"). Rewrite only this part so that it includes their answer, in their words as much as you can, and keeps everything that was already true in it. Do not change the other parts; they are context. ${STATUS_HELP}`
  const content = join(
    block('idea', input.title),
    block('picked_sources', picksText(input.picks)),
    block('method', input.method),
    block('hook', input.hook),
    block('template_parts', partsText(input.parts)),
    block('the_question', input.question),
    block('the_participant_answer', input.answer),
  )
  const out = await aiJson({ schema: mergeSchema, system: system(business, task), messages: [{ role: 'user', content }], effort: 'low', maxTokens: 2500 })
  const status = out.text.trim() ? out.status : 'missing'
  return clean(
    { index: input.index, text: trim(out.text, 2000), status, question: status === 'complete' ? '' : trim(out.question, 300), why: trim(out.why, 200) },
    target.question ? trim(target.question, 300) : 'מה עוד חסר בחלק הזה?',
  )
}
