import { z } from 'zod'
import { aiJson, type SystemPart } from '../ai/claude.ts'
import { HEBREW, PROGRAM, UNTRUSTED } from '../ai/prompts.ts'
import { VOICE } from './voice.ts'
import type { ContentGoal } from '../models/Content.ts'
import type { Pick } from './ai.ts'
import { PART_STATES, type FillPart, type FilledPart } from './scriptFill.ts'

// Stage 2 of the script system: one action on one part of the template (shorten, expand, simplify, more emotion, more
// personal, an example from life), and call-to-action ideas that fit the video's goal and its script. The answer is a
// proposal only: the customer sees before and after, and approves (the client never writes it on its own).
// Nothing is invented: an action that needs a fact that the material does not hold asks one question instead.

export const REWRITE_ACTIONS = ['shorten', 'expand', 'simplify', 'emotion', 'personal', 'example'] as const
export type RewriteAction = (typeof REWRITE_ACTIONS)[number]

export const CTA_COUNT = 3

const RULES = `You are the script assistant ("עוזר התסריט") of ${PROGRAM}
You help one participant, a small business owner, with the script of a short video that they say to the camera.
Truth rules (the most important rules):
- Use only facts that appear in the material you get: the participant's text, the other parts of their script, the picked sources, the card, the method and the business file. Never invent a story, an event, a client, a result, a number, a percentage, research, a quote, a testimonial, a name, a place, a product, an offer, a gift, a price, a deadline or a promise.
- Never write placeholders, square brackets, blanks or "___".
- Keep the participant's voice: their words, their phrases, their way of speaking (first person, the same gender forms that they use).
${VOICE}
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

const ACTION_TASK: Record<RewriteAction, string> = {
  shorten: 'Make it shorter: about half of the words, or less. Keep the main point and the participant\'s strongest phrase. Remove repetition, filler and side points.',
  expand:
    'Make it fuller: add one or two sentences that explain, show or connect, but ONLY from facts that appear in the material (the other parts, the picked sources, the card, the business file). If the material has nothing to add, keep the text as it is, set the status to "needs" and ask one short question about what they could add.',
  simplify: 'Make it simpler: short spoken sentences, everyday words, no professional terms (or explain a term in a few plain words). The same meaning and the same facts.',
  emotion:
    'Make it touch the heart more: name the feeling of the audience or of the participant in plain words, and make the moment more vivid, using only what the material says. No drama that is not there, no invented pain, no exaggeration.',
  personal:
    'Make it more personal: first person, "I" and "you", the participant talking to one viewer. You may use their own story or their own facts from the material. Never add a personal detail that the material does not hold; if there is none, keep the text, set the status to "needs" and ask one short question about a real moment of theirs.',
  example:
    'Add one short example from life that shows the point. The example MUST come from the material (a moment, a client case or a situation that the participant or the sources describe). If the material has no such example, keep the text as it is, set the status to "missing" and ask one short question that asks them for a real example.',
}

const rewriteSchema = z.object({
  text: z.string().describe('The new Hebrew text of this part only: spoken, short lines. No brackets or placeholders. The same text as now when you have nothing true to change.'),
  status: z.enum(PART_STATES).describe('"complete" = the part does its job with real facts; "needs" = it lacks one detail; "missing" = there is no material for what was asked.'),
  question: z.string().describe('When the status is "needs" or "missing": one short, concrete Hebrew question about the fact that is missing. Otherwise empty.'),
  why: z.string().describe('Up to 12 Hebrew words: what you changed. Empty if nothing changed.'),
})

const BRACKETS = /\[[^\]\n]{0,120}\]|_{3,}/g
/** The same, without the global flag (safe for .test). */
const HOLE = /\[[^\]\n]{0,120}\]|_{3,}/

export type RewriteInput = { action: RewriteAction; title: string; hook: string; picks: Pick[]; method: string; parts: FillPart[]; index: number }

/** One action on one part. The other parts are context only. */
export async function rewritePart(business: string, input: RewriteInput): Promise<FilledPart> {
  const target = input.parts[input.index]!
  const task = `Task: change only part ${input.index + 1} ("${target.title}") of the template, as asked below. Do not change the other parts; they are context, and the part must still do the job of its title and question and flow into the next part.\nWhat to do: ${ACTION_TASK[input.action]}`
  const content = join(
    block('idea', input.title),
    block('picked_sources', picksText(input.picks)),
    block('method', input.method),
    block('hook', input.hook),
    block('template_parts', partsText(input.parts)),
  )
  const out = await aiJson({ schema: rewriteSchema, system: system(business, task), messages: [{ role: 'user', content }], effort: 'low', maxTokens: 2500 })
  let text = trim(out.text, 2000)
  let status = out.status
  let question = trim(out.question, 300)
  // A leftover placeholder means a fact is missing: keep the customer's text and ask instead.
  if (HOLE.test(text)) {
    text = target.text
    status = 'needs'
    question ||= 'איזה פרט אמיתי חסר כאן?'
  }
  if (!text.trim()) text = target.text
  return { index: input.index, text, status, question: status === 'complete' ? '' : question, why: trim(out.why, 200) }
}

// ---------- Call to action ----------

const GOAL_TEXT: Record<Exclude<ContentGoal, ''>, string> = {
  reach: 'reach new people (shares, saves, follows)',
  trust: 'build trust and show expertise (saves, questions in the comments)',
  connect: 'personal connection (comments, replies, a talk in private messages)',
  leads: 'get inquiries (a private message, a comment that starts a conversation)',
  sale: 'a sale (a clear next step to buy or to ask about the offer that the material names)',
}

const ctaSchema = z.object({
  options: z
    .array(
      z.object({
        text: z.string().describe('One Hebrew call to action, said to the camera at the end: up to 18 words, spoken, one clear action.'),
        why: z.string().describe('Up to 10 Hebrew words: why it fits this video.'),
      }),
    )
    .describe(`Exactly ${CTA_COUNT} different options.`),
})

export type CtaInput = { goal: ContentGoal; title: string; hook: string; script: string; cta: string; method: string }

/** Calls to action for the end of the video, from its goal and its script. */
export async function ctaIdeas(business: string, input: CtaInput): Promise<{ text: string; why: string }[]> {
  const task = `Task: write ${CTA_COUNT} different calls to action for the end of this video. Each asks for ONE simple action that fits the goal of the video and follows naturally from the script.
Never promise or offer something that the material does not name (no invented guide, gift, free call, discount, product, link or price). Without such an offer in the material, ask for a simple action: a comment with a word, a save, a share, a follow, or a private message to talk.
${input.goal ? `The goal of the video: ${GOAL_TEXT[input.goal]}.` : 'The video has no set goal: mix one soft option (save or share) with one that starts a conversation.'}
${input.cta ? 'The participant already has a call to action; write options that are different from it.' : ''}`
  const content = join(block('idea', input.title), block('method', input.method), block('hook', input.hook), block('script', input.script), block('current_call_to_action', input.cta))
  const out = await aiJson({ schema: ctaSchema, system: system(business, task), messages: [{ role: 'user', content }], effort: 'low', maxTokens: 1500 })
  const seen = new Set<string>()
  return out.options
    .map((o) => ({ text: trim(o.text, 300).replace(BRACKETS, '').trim(), why: trim(o.why, 160) }))
    .filter((o) => {
      const key = o.text.replace(/\s+/g, ' ')
      if (!key || seen.has(key) || key === input.cta.trim()) return false
      seen.add(key)
      return true
    })
    .slice(0, CTA_COUNT)
}
