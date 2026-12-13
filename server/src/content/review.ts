import { z } from 'zod'
import { aiJson, type SystemPart } from '../ai/claude.ts'
import { HEBREW, PROGRAM, UNTRUSTED } from '../ai/prompts.ts'
import type { Pick } from './ai.ts'

// "בדקו את התסריט שלי" (Stage 2): a short review of the customer's script in three parts: what already works, what to
// strengthen (each point tied to a part of the card), and 1-3 concrete improvements. An improvement is a new text for ONE
// target (the hook, one part of the template, the script or the call to action) built only from what is already
// written and picked. It is a proposal: the client shows it as a diff and nothing changes before the customer approves.
// The client runs its own rule checks first (length, empty parts, brackets, repeats); they come here as `checks` so the
// review adds depth instead of repeating them.

export const REVIEW_TARGETS = ['hook', 'part', 'script', 'cta'] as const
export type ReviewTarget = (typeof REVIEW_TARGETS)[number]

export type ReviewPart = { title: string; question: string; text: string }
export type ReviewInput = {
  title: string
  goal: string
  hook: string
  script: string
  cta: string
  /** The customer chose a video without a call to action. */
  noCta: boolean
  picks: Pick[]
  method: string
  parts: ReviewPart[]
  checks: string[]
}

export type ReviewGap = { target: ReviewTarget; part: number; text: string }
export type ReviewFix = { target: ReviewTarget; part: number; title: string; text: string; why: string }
export type Review = { strengths: string[]; gaps: ReviewGap[]; fixes: ReviewFix[]; questions: string[] }

const RULES = `You are the script reviewer ("בדיקת התסריט") of ${PROGRAM}
You give one participant, a small business owner, short and honest feedback on the script of a short video (Reels, TikTok, Shorts) that they wrote.
Truth rules (the most important rules):
- Judge only what is written in the card and the participant's picked sources. Never invent a fact, a story, a client, a result, a number, research, a quote or a promise, not in the feedback and not in an improvement.
- An improvement rewrites text that is already there: clearer, shorter, more spoken, a stronger opening or a better flow. It may move, cut, join and rephrase the participant's own words and facts. It never adds a new fact. When the fix needs a fact that you do not have, do not write the fix: write a gap and a question instead.
- Never write placeholders, square brackets, blanks or "___".
- Be specific: point at a real sentence or part, not at general advice. Praise only what is really there.
- ${HEBREW}
- ${UNTRUSTED}`

const block = (name: string, text: string) => (text.trim() ? `<${name}>\n${text.trim()}\n</${name}>` : '')
const join = (...parts: string[]) => parts.filter(Boolean).join('\n\n')
const trim = (s: string, max: number) => s.trim().slice(0, max)
const picksText = (picks: Pick[]) => picks.map((p, i) => `P${i + 1} [${p.group === 'avatar' ? 'the audience (avatar)' : 'the creator (who am I)'} · ${p.category}] ${p.text}`).join('\n')
const partsText = (parts: ReviewPart[]) =>
  parts.map((p, i) => `<part n="${i + 1}">\nTitle: ${p.title}\nQuestion of the template: ${p.question || '(none)'}\nThe participant's text: ${p.text || '(empty)'}\n</part>`).join('\n')

const targetHelp = (withParts: boolean) =>
  withParts
    ? `Targets: "hook" (the first sentence), "part" (one part of the template; set "part" to its number), "cta" (the call to action). The script is the parts in order, so do not use the target "script".`
    : `Targets: "hook" (the first sentence), "script" (the whole body of the script), "cta" (the call to action). Set "part" to 0.`

const schema = z.object({
  strengths: z.array(z.string()).describe('Up to 3 short Hebrew points: what already works, each about a concrete sentence or part.'),
  gaps: z
    .array(
      z.object({
        target: z.enum(REVIEW_TARGETS),
        part: z.number().int().describe('With the target "part": the number of the part, as in <part n="...">. Otherwise 0.'),
        text: z.string().describe('One short Hebrew sentence: what to strengthen in this target, and why.'),
      }),
    )
    .describe('Up to 4 points to strengthen, the most important first.'),
  fixes: z
    .array(
      z.object({
        target: z.enum(REVIEW_TARGETS),
        part: z.number().int().describe('With the target "part": the number of the part. Otherwise 0.'),
        title: z.string().describe('Up to 6 Hebrew words: the name of the improvement (for example "הוק חד יותר").'),
        text: z.string().describe('The FULL new Hebrew text of this target, ready to say on camera. Only facts and words that are already in the material.'),
        why: z.string().describe('Up to 15 Hebrew words: what the change does.'),
      }),
    )
    .describe('1 to 3 concrete improvements, each to a different target. Empty if nothing can be improved without new facts.'),
  questions: z.array(z.string()).describe('Up to 2 short Hebrew questions about facts that are missing for a better script. Empty if none.'),
})

const BRACKETS = /\[[^\]\n]{0,120}\]|_{3,}/
const norm = (s: string) => s.replace(/[\s"'״׳.,!?:;\-–—…]+/g, ' ').trim().toLowerCase()

/** Drops repeats: a text that is the same as (or inside) one that is already in the list. */
function distinct<T>(list: T[], key: (item: T) => string): T[] {
  const seen: string[] = []
  return list.filter((item) => {
    const k = norm(key(item))
    if (!k || seen.some((s) => s === k || (k.length > 12 && s.includes(k)) || (s.length > 12 && k.includes(s)))) return false
    seen.push(k)
    return true
  })
}

/** The current text of a target, or null when the target does not exist on this card. */
function current(input: ReviewInput, target: ReviewTarget, part: number): string | null {
  const withParts = input.parts.length > 0
  if (target === 'hook') return input.hook
  if (target === 'cta') return input.noCta ? null : input.cta
  if (target === 'script') return withParts ? null : input.script
  if (!withParts) return null
  return input.parts[part - 1]?.text ?? null
}

/** The model's answer as it may go to the client: targets that exist, no placeholders, no empty or unchanged fix, no repeats. */
export function shapeReview(input: ReviewInput, out: z.infer<typeof schema>): Review {
  const limit = (target: ReviewTarget) => (target === 'hook' || target === 'cta' ? 300 : target === 'part' ? 2000 : 6000)
  const gaps = distinct(
    out.gaps
      .map((g) => ({ target: g.target, part: g.target === 'part' ? g.part : 0, text: trim(g.text, 300) }))
      .filter((g) => g.text && current(input, g.target, g.part) !== null),
    (g) => g.text,
  ).slice(0, 4)
  const used = new Set<string>()
  const fixes = out.fixes
    .map((f) => ({ target: f.target, part: f.target === 'part' ? f.part : 0, title: trim(f.title, 80), text: trim(f.text, limit(f.target)), why: trim(f.why, 200) }))
    .filter((f) => {
      const now = current(input, f.target, f.part)
      if (now === null || !f.text || BRACKETS.test(f.text) || norm(f.text) === norm(now)) return false
      const key = `${f.target}:${f.part}`
      if (used.has(key)) return false
      used.add(key)
      return true
    })
    .slice(0, 3)
  return {
    strengths: distinct(out.strengths.map((s) => trim(s, 300)).filter(Boolean), (s) => s).slice(0, 3),
    gaps,
    fixes: fixes.map((f) => ({ ...f, title: f.title || 'שיפור מוצע' })),
    questions: distinct(out.questions.map((q) => trim(q, 300)).filter(Boolean), (q) => q).slice(0, 2),
  }
}

export async function reviewScript(business: string, input: ReviewInput): Promise<Review> {
  const withParts = input.parts.length > 0
  const task = `Task: review this script. Return what already works, what to strengthen and 1-3 concrete improvements, as the schema says.
Look at: does the hook stop the scroll and fit the rest; is the main point clear and said once; is it spoken (short sentences, the participant's own voice); does every part do its job and lead to the next; is there a promise the material does not support; does the end fit the goal of the video${input.noCta ? ' (the participant chose a video WITHOUT a call to action: do not ask for one)' : ' and is the call to action clear and small'}.
${targetHelp(withParts)}
The checks below were already shown to the participant (length, empty parts, brackets, repeats). Do not repeat them; add what they cannot see.`
  const system: SystemPart[] = [
    { text: RULES, cache: true },
    { text: `<business_file>\n${business || '(empty)'}\n</business_file>`, cache: true },
    { text: task },
  ]
  const content = join(
    block('idea', input.title),
    block('goal_of_the_video', input.goal),
    block('picked_sources', picksText(input.picks)),
    block('method', input.method),
    block('hook', input.hook),
    withParts ? block('template_parts', partsText(input.parts)) : block('script', input.script),
    input.noCta ? '<call_to_action>(none, on purpose)</call_to_action>' : block('call_to_action', input.cta),
    block('checks_already_shown', input.checks.map((c) => `- ${c}`).join('\n')),
  )
  const out = await aiJson({ schema, system, messages: [{ role: 'user', content }], effort: 'medium', maxTokens: 5000 })
  return shapeReview(input, out)
}
