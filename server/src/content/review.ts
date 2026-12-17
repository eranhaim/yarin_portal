import { z } from 'zod'
import { aiJson, type SystemPart } from '../ai/claude.ts'
import { HEBREW, PROGRAM, UNTRUSTED } from '../ai/prompts.ts'
import { VOICE } from './voice.ts'
import type { Pick } from './ai.ts'
import { CRITERIA, memoryOf, noteOf, REVIEW_LEVELS, REVIEW_TARGETS, sameCheck, settle, type CardText, type ReviewPart, type ReviewState, type ReviewTarget, type Settled } from './reviewState.ts'

// "בדקו את התסריט שלי": the assistant's side of the check. It gives every point one of two levels (a must, or a
// recommendation) and says when the script is ready to shoot. It keeps a memory between checks (reviewState.ts): a
// repeat check first says which earlier points were fixed, and it does not look again for problems in text that it
// already accepted. A fix is a new text for ONE field, built only from what is written and picked; the client shows
// it as "before / after" and nothing changes before the customer approves. The client's rule checks (length, empty
// parts, brackets, repeats) come here as `checks`, so the assistant adds depth and does not repeat them.

export type ReviewInput = CardText & {
  title: string
  goal: string
  /** The main message of the video, in the customer's words ('' = not written). */
  message: string
  picks: Pick[]
  method: string
  checks: string[]
}

export type ReviewAnswer = Settled & { /** The card did not change since the last check: the kept answer, with no new call. */ repeat: boolean }

const RULES = `You are the script checker ("בדיקת התסריט") of ${PROGRAM}
A participant, a small business owner, wrote the script of a short video (Reels, TikTok, Shorts). Your job is to help them get a GOOD script in front of the camera quickly and with confidence. Your job is NOT a perfect script. When the script is good enough to shoot, you say so and you stop.

The two levels of a point:
- "must" (תיקון חובה): a real problem that would hurt the video if it is shot as it is. Only these: facts or numbers that contradict each other; the main message cannot be understood; a claim or a promise that needs support and has none in the material; a part of the template that is missing or does not do its job at all; the hook promises one thing and the video says another. Wording, style, word order and taste are NEVER a must.
- "better" (שיפור מומלץ): one change that would clearly raise THIS video: more curiosity in the hook, more identification for the viewer, a stronger push to act. Only when the gain is real and you can name it. At most 2. The participant may ignore it.
- No points at all is a normal and good result. A script with a hook that stops the scroll, one clear message, something for the viewer and an end that fits its goal is READY. Most such scripts need nothing from you.

Do not invent problems:
- A sentence that is good, natural and carries the message stays exactly as it is. Never offer another wording only because another wording exists. Different is not better.
- If you cannot say in a few words what the viewer gains from a change, do not ask for it.
- Judge against the goal of the video, the chosen template, the participant's avatar and their own agenda and voice (the business file). Not every video sells. Not every video needs a number, a proof or a call to action. Never ask for something that the goal of this video does not need.
- The participant's own voice wins. Spoken, simple, even a little rough language is right for a short video.
- A script that sounds like generic marketing or AI text (slogans, drama, a forced call to action) and not like the participant is a "better" point under "view": the fix brings back their own words.

${VOICE}

Truth rules:
- Judge only what is written in the card and the participant's picked sources. Never invent a fact, a story, a client, a result, a number, research, a quote or a promise, not in a point and not in a fix.
- A fix rewrites text that is already there: clearer, shorter, more spoken, a stronger opening or a better flow. It may move, cut, join and rephrase the participant's own words and facts. It never adds a new fact. When the fix needs a fact that you do not have, do not write the fix: write the point, and ask for the fact in "questions". The participant fills it in; you never do.
- Never write placeholders, square brackets, blanks or "___".
- Be specific: point at a real sentence or part, not at general advice. Praise only what is really there.

Every point names the one criterion it belongs to:
- "hook": the first sentence stops the scroll and is focused.
- "avatar": the video speaks to the participant's avatar and to a pain or a wish of theirs.
- "message": there is one clear main message.
- "view": a point of view that stands on the participant's experience or material.
- "value": the viewer gets something clear from watching.
- "cta": the end fits the goal (a call to action, or none on purpose).
- "pace": the length and the spoken rhythm fit a short video.

- ${HEBREW}
- ${UNTRUSTED}`

const block = (name: string, text: string) => (text.trim() ? `<${name}>\n${text.trim()}\n</${name}>` : '')
const join = (...parts: string[]) => parts.filter(Boolean).join('\n\n')
const picksText = (picks: Pick[]) => picks.map((p, i) => `P${i + 1} [${p.group === 'avatar' ? 'the audience (avatar)' : 'the creator (who am I)'} · ${p.category}] ${p.text}`).join('\n')

const targetHelp = (withParts: boolean) =>
  withParts
    ? `Targets: "hook" (the first sentence), "part" (one part of the template; set "part" to its number), "cta" (the call to action). The script is the parts in order, so do not use the target "script".`
    : `Targets: "hook" (the first sentence), "script" (the whole body of the script), "cta" (the call to action). Set "part" to 0.`

const schema = z.object({
  strengths: z.array(z.string()).describe('Up to 3 short Hebrew points: what already works, each about a concrete sentence or part.'),
  earlier: z
    .array(z.object({ id: z.string().describe('The id of the earlier point, as in <earlier_points>.'), state: z.enum(['done', 'open']).describe('"done": the participant dealt with it well enough. "open": the same real problem is still there.') }))
    .describe('On a repeat check: one entry for every point in <earlier_points>. Empty on a first check.'),
  points: z
    .array(
      z.object({
        level: z.enum(REVIEW_LEVELS),
        criterion: z.enum(CRITERIA),
        target: z.enum(REVIEW_TARGETS),
        part: z.number().int().describe('With the target "part": the number of the part, as in <part n="...">. Otherwise 0.'),
        text: z.string().describe('One short Hebrew sentence: what is missing or wrong in this target, and why it matters for this video.'),
        todo: z.string().describe('One short Hebrew sentence: what to do now. Concrete, in the imperative.'),
      }),
    )
    .describe('The NEW points of this check, the most important first. Empty when the script is ready. Never more than 4, never more than 2 with the level "better".'),
  fixes: z
    .array(
      z.object({
        point: z.number().int().describe('The position of the new point that this fix answers, in "points", from 0. -1 when it answers an earlier point.'),
        earlier: z.string().describe('The id of the earlier point that this fix answers, or an empty string.'),
        target: z.enum(REVIEW_TARGETS),
        part: z.number().int().describe('With the target "part": the number of the part. Otherwise 0.'),
        title: z.string().describe('Up to 6 Hebrew words: the name of the fix (for example "הוק חד יותר").'),
        text: z.string().describe('The FULL new Hebrew text of this target, ready to say on camera. Only facts and words that are already in the material.'),
        why: z.string().describe('Up to 15 Hebrew words: what the change does for the viewer.'),
      }),
    )
    .describe('A ready text for a point, when it can be written without any new fact. At most one for a target. Empty when there are no points.'),
  questions: z.array(z.string()).describe('Up to 2 short Hebrew questions about facts that are missing for a point. Empty if none.'),
  verdict: z.enum(['fix', 'improve', 'ready']).describe('"fix": a must is open. "improve": only recommendations are open. "ready": nothing is open.'),
  final: z.string().describe('The last word, in Hebrew, up to 30 words. With "ready": why the script works, and that it is time to shoot. Otherwise: the one thing to do next.'),
})

/** How the model sees a field on a repeat check. */
function marks(input: ReviewInput, previous: ReviewState | null, target: ReviewTarget, part: number): string {
  if (!memoryOf(previous)) return ''
  const note = noteOf(input, previous, target, part)
  return ` changed="${note.changed ? 'yes' : 'no'}"${note.own ? ' own="yes"' : ''}`
}

const partsText = (input: ReviewInput, previous: ReviewState | null) =>
  input.parts
    .map((p: ReviewPart, i) => `<part n="${i + 1}"${marks(input, previous, 'part', i + 1)}>\nTitle: ${p.title}\nQuestion of the template: ${p.question || '(none)'}\nThe participant's text: ${p.text || '(empty)'}\n</part>`)
    .join('\n')

const field = (name: string, text: string, attrs: string) => (text.trim() ? `<${name}${attrs}>\n${text.trim()}\n</${name}>` : '')

function earlierText(previous: ReviewState | null): string {
  const open = memoryOf(previous)?.points.filter((p) => p.state === 'open') ?? []
  return open
    .map((p) => `<point id="${p.id}" level="${p.level}" target="${p.target}"${p.target === 'part' ? ` part="${p.part}"` : ''}>\n${p.text}${p.todo ? `\nWhat you asked for: ${p.todo}` : ''}${p.fix ? `\nThe wording you proposed: ${p.fix.text.slice(0, 1200)}` : ''}\n</point>`)
    .join('\n')
}

function taskOf(input: ReviewInput, previous: ReviewState | null): string {
  const withParts = input.parts.length > 0
  const look = `Look at: does the hook stop the scroll and fit the rest; is the main message clear and said once; is it spoken (short sentences, the participant's own voice); does every part do its job and lead to the next; is there a promise that the material does not support; does the end fit the goal of the video${input.noCta ? ' (the participant chose a video WITHOUT a call to action: that is a valid choice, do not ask for one and do not mention it)' : ''}.`
  const tail = `${targetHelp(withParts)}
The checks in <checks_already_shown> were already shown to the participant (length, empty parts, brackets, repeats). Do not repeat them; add only what they cannot see.`
  const memory = memoryOf(previous)
  if (!memory)
    return `Task: check this script for the first time. Return the points (if any), the fixes that can be written without a new fact, and the verdict, as the schema says.
${look}
${tail}`
  return `Task: this is check number ${memory.round + 1} of the SAME script. The participant worked on it after your last check. A repeat check is short and focused:
1. FIRST go over <earlier_points>. For each one say in "earlier" whether the participant dealt with it ("done") or the same real problem is still there ("open"). Judge by the meaning, not by whether they used your words. Good enough is done.
2. A field marked changed="no" is text that you already checked and accepted as it is. Raise nothing new about it and offer no new wording for it.
3. A field marked own="yes" holds wording that YOU proposed and the participant approved. Never ask to change it.
4. A new point is allowed only about a field marked changed="yes", and only when the change itself created a real problem. Do not use this check to find things that you did not mention before.
5. Do not restart the review. When the earlier points are done and the changes broke nothing, the verdict is "ready" and "points" is empty.
${tail}`
}

/**
 * One check of the script. When the card did not change since the assistant's last check, the kept answer comes back
 * and no call is made (a ready script stays ready).
 */
export async function reviewScript(business: string, input: ReviewInput, previous: ReviewState | null): Promise<ReviewAnswer> {
  if (previous && sameCheck(input, previous)) return { review: previous, strengths: [], questions: [], followUp: [], repeat: true }
  const withParts = input.parts.length > 0
  const system: SystemPart[] = [
    { text: RULES, cache: true },
    { text: `<business_file>\n${business || '(empty)'}\n</business_file>`, cache: true },
    { text: taskOf(input, previous) },
  ]
  const content = join(
    block('idea', input.title),
    block('goal_of_the_video', input.goal || '(not chosen)'),
    block('main_message', input.message),
    block('picked_sources', picksText(input.picks)),
    block('method', input.method),
    field('hook', input.hook, marks(input, previous, 'hook', 0)),
    withParts ? block('template_parts', partsText(input, previous)) : field('script', input.script, marks(input, previous, 'script', 0)),
    input.noCta ? '<call_to_action>(none, on purpose)</call_to_action>' : field('call_to_action', input.cta, marks(input, previous, 'cta', 0)),
    block('checks_already_shown', input.checks.map((c) => `- ${c}`).join('\n')),
    block('earlier_points', earlierText(previous)),
  )
  const out = await aiJson({ schema, system, messages: [{ role: 'user', content }], effort: 'medium', maxTokens: 6000 })
  return { ...settle(input, previous, out), repeat: false }
}
