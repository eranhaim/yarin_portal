import { z } from 'zod'
import { aiJson, type SystemPart } from '../ai/claude.ts'
import { HEBREW, PROGRAM, UNTRUSTED } from '../ai/prompts.ts'
import { factsText, shapeSummary, type LearningSummary } from './performanceFacts.ts'
import type { PerfInsight, PerfPost } from './performanceRules.ts'

// The optional AI summary of "what works for me". The comparison is already counted by fixed rules
// (performanceRules.ts); the model only says it in plain words and proposes next steps. It gets the counted findings
// and the participant's own posts, nothing else, and its answer is checked: a line with a number that is not in the
// facts, or with a promise of a result, is dropped.

const RULES = `You are the content performance analyst of ${PROGRAM}
You explain to one participant, a small business owner, what their own published videos show, and what to do next.
Truth rules (the most important rules):
- Use only the facts in <facts>. They were counted by the system from this participant's own posts. Never add a number, a result, a benchmark, a statistic about the platform or the industry, or a comparison to other people.
- Every number that you write must appear in <facts> exactly. Do not calculate new numbers, do not round, do not turn a ratio into a percent.
- Never promise a result ("this will bring more leads"). Say what the numbers show so far and what is worth trying.
- A finding marked "early" stands on few posts: call it a direction to test ("כיוון ראשוני"), not a conclusion.
- If the facts show little, say so plainly and make the next steps about getting better data (write numbers for posts that miss them, choose a kind of video or a template on the card, repeat a format a few more times).
- The next steps are things the participant does in their content work in the coming two weeks: film more of what works, test one change at a time, reuse a hook family or a template that works on a new idea, record numbers. One concrete action each.
- Never write placeholders, square brackets or emojis.
- ${HEBREW}
- ${UNTRUSTED}`

const schema = z.object({
  headline: z.string().describe('One Hebrew sentence, up to 20 words: the most important thing the numbers show so far.'),
  working: z.array(z.string()).describe('Up to 3 short Hebrew points: what works, each standing on one finding from the facts. Empty when there are no findings.'),
  next: z
    .array(
      z.object({
        title: z.string().describe('Up to 10 Hebrew words: one concrete action for the coming two weeks.'),
        why: z.string().describe('One short Hebrew sentence: which fact this step stands on.'),
      }),
    )
    .describe('2 or 3 practical next steps.'),
  watch: z.string().describe('One short Hebrew sentence about what is still uncertain (few posts, missing numbers), or an empty string.'),
})

export async function summarizePerformance(insight: PerfInsight, posts: PerfPost[]): Promise<LearningSummary> {
  const facts = factsText(insight, posts)
  const system: SystemPart[] = [
    { text: RULES, cache: true },
    { text: 'Task: read the facts and write the summary as the schema says. Short and practical.' },
  ]
  const out = await aiJson({ schema, system, messages: [{ role: 'user', content: `<facts>\n${facts}\n</facts>` }], effort: 'medium', maxTokens: 3000 })
  return shapeSummary(out, facts)
}
