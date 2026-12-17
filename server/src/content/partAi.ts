import { z } from 'zod'
import { aiJson, type SystemPart } from '../ai/claude.ts'
import { HEBREW, PROGRAM, UNTRUSTED } from '../ai/prompts.ts'
import { VOICE } from './voice.ts'

// The help under one question of a writing template (Yarin's script system, items 1-3): options from the customer's
// own material for this question, help to phrase the customer's own answer, and more options. The rule above all:
// it never invents a fact. Every option names the material it stands on; an option without real material is dropped,
// and when the material is missing the answer says what is missing instead of making it up.

export const PART_MODES = ['suggest', 'phrase', 'more'] as const
export type PartMode = (typeof PART_MODES)[number]

export type PartSource = { id: string; label: string; text: string; picked: boolean }

const BASE = `You are the writing helper ("עוזר הכתיבה") of ${PROGRAM}
You help one participant, a small business owner, answer ONE question of a writing template for a short video (a reel), inside their content card.
Truth rules (the most important rules):
- Use only facts that appear in the material you get: the numbered sources (S1, S2…), the participant's answers to the other questions (A1, A2…), the idea of the video (IDEA) and the business file (BIZ). Never invent a story, an event, a client, a result, a number, research, a quote, a proof or a promise.
- Every option must stand on at least one id of that material, and you list those ids in "uses". If you cannot build an option on real material, give fewer options; zero options is allowed.
- When the material is too thin for this question, say in "missing" what is missing, in the participant's terms (for example: "אין לנו עדיין רגע אמיתי שבו לקוח הרגיש את הכאב הזה").
- Answers must fit together: an option must not contradict the answers that the participant already gave to the other questions, and should continue them.
- The participant's own words are gold: keep their phrases from the sources when you can.
${VOICE}
- The ids (S1, A1, IDEA, BIZ) are only for "uses". Never write an id in a text that the participant reads; name the material in words (for example: "בתשובה על ההוק", "בדף האווטאר").
- ${HEBREW}
- ${UNTRUSTED}`

const schema = z.object({
  options: z
    .array(
      z.object({
        text: z.string().describe('One possible answer to the question, in Hebrew, spoken, 1-2 short sentences (up to 35 words).'),
        uses: z.array(z.string()).describe('The ids of the material it stands on, such as "S2", "A1", "IDEA" or "BIZ". At least one.'),
      }),
    )
    .describe('In "suggest" and "more" modes: 3-5 different answers, each from a different angle or source. In "phrase" mode: empty.'),
  rewrite: z.string().describe('Only in "phrase" mode: the participant\'s answer, phrased clearer and more spoken, with the same facts and meaning. Otherwise empty.'),
  notes: z.array(z.string()).describe('In "phrase" mode: up to 2 short Hebrew notes on what you changed. Otherwise empty.'),
  missing: z.array(z.string()).describe('Up to 2 short Hebrew sentences: what material is missing to answer this question well. Empty when nothing is missing.'),
})

const TASK: Record<PartMode, string> = {
  suggest: 'Task: suggest 3-5 different answers to the question, built on the material. Prefer the sources that the participant picked (marked "picked") and the sources that the team mapped to this question.',
  more: 'Task: suggest 3-5 NEW answers to the question, different in angle and wording from the answers in <already_shown>. Do not repeat or rephrase them. Use other sources when you can.',
  phrase:
    'Task: phrase the participant\'s own answer to the question: clearer, shorter, more spoken, in their voice. Keep every fact and the meaning; do not add any fact, number or story. If the answer does not answer the question, keep it and say so in "notes".',
}

const block = (name: string, text: string) => (text.trim() ? `<${name}>\n${text.trim()}\n</${name}>` : '')
const trim = (s: string, max: number) => s.trim().slice(0, max)

export type PartInput = {
  mode: PartMode
  idea: string
  videoType: string
  template: string
  question: { title: string; text: string }
  answer: string
  others: { title: string; text: string }[]
  sources: PartSource[]
  shown: string[]
}

/** An option, with the material it stands on in the customer's words ("האווטאר · כאבים", the title of another question…). */
export type PartHelpOut = { options: { text: string; from: string[] }[]; rewrite: string; notes: string[]; missing: string[] }

export async function partHelp(business: string, input: PartInput): Promise<PartHelpOut> {
  const system: SystemPart[] = [
    { text: BASE, cache: true },
    { text: `<business_file>\n${business || '(empty)'}\n</business_file>`, cache: true },
    { text: TASK[input.mode] },
  ]
  const others = input.others.map((o, i) => `A${i + 1} [${o.title}] ${o.text}`).join('\n')
  const content = [
    block('the_question', `${input.question.title}${input.question.text ? `\n${input.question.text}` : ''}`),
    block('IDEA', input.idea),
    block('video_type', input.videoType),
    block('writing_template', input.template),
    block('sources', input.sources.map((s) => `${s.id} [${s.label}${s.picked ? ' · picked' : ''}] ${s.text}`).join('\n')),
    block('answers_to_other_questions', others),
    block('participant_answer', input.answer),
    block('already_shown', input.shown.join('\n')),
  ]
    .filter(Boolean)
    .join('\n\n')
  const out = await aiJson({ schema, system, messages: [{ role: 'user', content }], effort: 'low', maxTokens: 2500 })

  // Only ids that exist count; an option that stands on nothing is left out (no invented answers).
  const names = new Map<string, string>([
    ...input.sources.map((s): [string, string] => [s.id, s.label]),
    ...input.others.map((o, i): [string, string] => [`A${i + 1}`, o.title ? `„${o.title}”` : 'תשובה אחרת שלכם']),
    ...(input.idea.trim() ? [['IDEA', 'הרעיון'] as [string, string]] : []),
    ...(business.trim() ? [['BIZ', 'תיק העסק'] as [string, string]] : []),
  ])
  // An id that slips into a text that the customer reads becomes the name of its material.
  const plain = (text: string, max: number) => trim(text.replace(/\b(?:[SA]\d{1,2}|IDEA|BIZ)\b/g, (id) => names.get(id) ?? id), max)
  const shown = new Set(input.shown.map((s) => s.trim()))
  const options =
    input.mode === 'phrase'
      ? []
      : out.options
          .map((o) => ({ text: plain(o.text, 400), uses: [...new Set(o.uses.map((u) => u.trim().toUpperCase()).filter((u) => names.has(u)))].slice(0, 4) }))
          .filter((o) => o.text && o.uses.length && !shown.has(o.text))
          .slice(0, 5)
          .map((o) => ({ text: o.text, from: [...new Set(o.uses.map((u) => names.get(u)!))] }))
  return {
    options,
    // The rewrite is the customer's own answer: no change to it here (an "A4" in it stays).
    rewrite: input.mode === 'phrase' ? trim(out.rewrite, 2000) : '',
    notes: input.mode === 'phrase' ? out.notes.slice(0, 2).map((n) => plain(n, 300)) : [],
    missing: out.missing.slice(0, 2).map((m) => plain(m, 300)),
  }
}
