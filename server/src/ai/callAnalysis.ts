import { z } from 'zod'
import { RESEARCH_CATEGORIES, RESEARCH_LIMITS, type CallKind, type ResearchCategory } from '../models/Research.ts'
import { aiJson } from './claude.ts'
import { HEBREW, PROGRAM, UNTRUSTED } from './prompts.ts'

// The AI's reading of a research or sales call (Yarin's list of 12/10, item 4): what the OTHER person said about
// their pains, beliefs, attempts, wishes and objections, each with their exact words. It only proposes: the customer
// approves every item before it enters the avatar. A quote that is not in the transcript, word for word, is dropped
// on the server (see keepFindings), so nothing that was not said can come in as "they said".

export type CallFinding = { category: ResearchCategory; text: string; quote: string }
export type CallReading = { summary: string; findings: CallFinding[] }

const CATEGORY_HELP: Record<ResearchCategory, string> = {
  pains: 'a pain: what they do not manage to do, what troubles them, what the problem costs them',
  situations: 'a real situation: a concrete moment from their day (when, where, what they tried, what happened)',
  limiting: 'a limiting belief or a fear: what they think stops them, what worries them before they take help',
  mistakes: 'an attempt or a mistake: what they already tried and how it ended',
  bridges: 'a bridge: how they connect their problem to a solution (what they think would help, which product or service)',
  advancing: 'an advancing belief: an understanding or a proof that makes them see they can act',
  desires: 'a wish: the result they ask for in their own words, the sign that things changed',
  goals: 'a goal: the deep "why", the day after the change',
  objections: 'an objection: a reason they give for not buying or not starting now (price, time, trust, "I need to think")',
}

const RULES = (kind: CallKind) => `You read the written record of a ${kind === 'sales' ? 'sales call' : 'customer research call'} for ${PROGRAM}
A participant of the program, a small business owner, spoke with ${kind === 'sales' ? 'a lead (a possible customer)' : 'a person from their target audience'}. The participant wants to learn about their audience from what the OTHER person said, to update the document of their ideal customer (the "avatar").
Your job: find what the other person said, and sort it into the categories of the avatar.
Categories:
${RESEARCH_CATEGORIES.map((c) => `- "${c}": ${CATEGORY_HELP[c]}`).join('\n')}
Truth rules (the most important rules):
- Take only what the other person really said in this call. Never add a fact, a feeling, a number or a wish that is not in the transcript, and never guess what they "probably" feel.
- What the business owner said (their questions, their pitch, their own opinions) is not a finding. When you cannot tell who speaks, take only sentences that clearly describe the speaker's own problem, attempt, wish or doubt.
- "quote" is copied from the transcript character for character: one sentence or part of a sentence, up to about 25 words, with no changes, no fixes of grammar and no "...". If there is no clear sentence to copy, leave "quote" empty.
- "text" is one short sentence in Hebrew in the third person that says what we learn ("מרגישה שאין לה זמן לצלם"). It only restates the quote; it adds nothing.
- One finding per idea. Do not repeat an idea in different words, and skip anything that is already in <already-in-the-avatar>.
- A short or empty call gives few findings or none. That is a correct answer.
- Names, phone numbers and other personal details of the people in the call never go into "text" or "summary".
- ${HEBREW}
- ${UNTRUSTED}`

const schema = z.object({
  summary: z.string().describe('2-3 short Hebrew sentences: who the other person is (no names) and the main things we learn from the call. Empty if the transcript holds no real conversation.'),
  findings: z
    .array(
      z.object({
        category: z.enum(RESEARCH_CATEGORIES),
        text: z.string().describe('One short Hebrew sentence: what we learn.'),
        quote: z.string().describe('The exact words from the transcript, or an empty string.'),
      }),
    )
    .describe(`Up to ${RESEARCH_LIMITS.findings - 10} findings, the strongest first.`),
})

/** Letters and digits only: the transcript and a quote are compared without spaces, punctuation and Hebrew points. */
const bare = (s: string) => s.normalize('NFKC').replace(/[֑-ׇ]/g, '').replace(/[^\p{L}\p{N}]+/gu, '')

/** Times and voice labels of a written-down recording ("[1:05] דובר 2: ") are not part of what was said. */
const spoken = (transcript: string) => transcript.replace(/^\s*\[\d+:\d{2}(?::\d{2})?\]\s*/gm, '').replace(/^\s*דובר \d+:\s*/gm, '')

/**
 * Keeps what can be trusted: a quote stays only when it is in the transcript word for word, an empty text falls,
 * and doubles (the same category and the same words) fall.
 */
export function keepFindings(transcript: string, raw: CallFinding[], existing: string[] = []): CallFinding[] {
  const hay = bare(spoken(transcript))
  const seen = new Set(existing.map(bare))
  const out: CallFinding[] = []
  for (const f of raw) {
    const text = f.text.replace(/\s+/g, ' ').trim().slice(0, RESEARCH_LIMITS.item)
    if (text.length < 4) continue
    let quote = f.quote.replace(/\s+/g, ' ').trim().replace(/^["'״“”]+|["'״“”]+$/g, '').slice(0, RESEARCH_LIMITS.quote)
    const needle = bare(spoken(quote))
    if (needle.length < 6 || !hay.includes(needle)) quote = ''
    const key = bare(text)
    if (seen.has(key)) continue
    seen.add(key)
    out.push({ category: f.category, text, quote })
    if (out.length >= RESEARCH_LIMITS.findings) break
  }
  return out
}

const block = (name: string, text: string) => (text.trim() ? `<${name}>\n${text.trim()}\n</${name}>` : '')

/** Reads one call. `existing` are the avatar items the customer already has, so the reading does not repeat them. */
export async function readCall(input: { kind: CallKind; transcript: string; existing: string[] }): Promise<CallReading> {
  const answer = await aiJson({
    schema,
    system: RULES(input.kind),
    messages: [
      {
        role: 'user',
        content: [
          block('already-in-the-avatar', input.existing.slice(0, 120).map((t) => `- ${t.slice(0, 200)}`).join('\n')),
          block('transcript', input.transcript),
          'Read the transcript and give the findings.',
        ]
          .filter(Boolean)
          .join('\n\n'),
      },
    ],
    effort: 'medium',
    maxTokens: 12000,
  })
  return { summary: answer.summary.replace(/\s+/g, ' ').trim().slice(0, 1200), findings: keepFindings(input.transcript, answer.findings, input.existing) }
}
