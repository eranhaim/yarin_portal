import { z } from 'zod'
import { aiJson, type SystemPart } from '../ai/claude.ts'
import { HEBREW, PROGRAM, UNTRUSTED } from '../ai/prompts.ts'
import { VOICE } from './voice.ts'

// The AI of the content studio (Yarin, items 6, 7 and 10): it connects the customer's real material (the avatar and
// "who am I"), suggests ideas with their source, and sharpens hooks. The rule above all: it never invents a story,
// a result, a number, a proof, research or a promise. What is missing becomes a question or a [placeholder].

const TRUTH = `Truth rules (the most important rules):
- Use only facts that appear in the material you get: the picked sources, the card, the participant's own notes and answers, the method and the business file. Never invent a story, an event, a client, a result, a number, a percentage, research, a quote, a testimonial, a proof, scarcity, a deadline or a promise.
- When a strong text needs a fact that you do not have (a real moment, a number, a result), do not fill it in. Write a placeholder in square brackets, such as [כאן: הרגע שבו הבנתם ש...], and ask about it in "questions".
- Never promise an outcome that the material does not support ("תכפילו את ההכנסות" is forbidden unless their own data says exactly that).
- If the material is too thin for the task, say so in "questions" and do less, not more.`

const BASE = `You are the content assistant ("עוזר התוכן") of ${PROGRAM}
You help one participant, a small business owner, create organic content (reels, stories and posts) by the program's method, inside their content card.
${TRUTH}
${VOICE}
- Build on the method items you get (templates, video types, hook families): follow their structure and their words. Do not replace them with generic formulas. When no template was chosen, choose the shape by the goal of the video.
- The participant's own words are gold: keep their phrases from the sources when you can.
- ${HEBREW}
- ${UNTRUSTED}`

export type StudioContext = {
  /** The business file (ai/businessFile.ts), already filtered by the privacy settings. */
  business: string
}

const system = (ctx: StudioContext, task: string): SystemPart[] => [
  { text: BASE, cache: true },
  { text: `<business_file>\n${ctx.business || '(empty)'}\n</business_file>`, cache: true },
  { text: task },
]

const block = (name: string, text: string) => (text.trim() ? `<${name}>\n${text.trim()}\n</${name}>` : '')
const join = (...parts: string[]) => parts.filter(Boolean).join('\n\n')

export type Pick = { group: 'avatar' | 'me'; category: string; text: string }
const picksText = (picks: Pick[]) => picks.map((p, i) => `P${i + 1} [${p.group === 'avatar' ? 'the audience (avatar)' : 'the creator (who am I)'} · ${p.category}] ${p.text}`).join('\n')

const trim = (s: string, max: number) => s.trim().slice(0, max)

// ---------- Script help (item 6) ----------

export const SCRIPT_MODES = ['connect', 'draft', 'improve'] as const
export type ScriptHelpMode = (typeof SCRIPT_MODES)[number]

const scriptSchema = z.object({
  connections: z
    .array(
      z.object({
        title: z.string().describe('The angle in Hebrew, up to 10 words.'),
        uses: z.array(z.string()).describe('The ids of the picked sources it combines, such as "P1" and "P3".'),
        why: z.string().describe('One Hebrew sentence: why this combination works for this audience.'),
        hook: z.string().describe('A possible first line in Hebrew, built only on these sources.'),
      }),
    )
    .describe('Only in "connect" mode: 2-4 ways to combine an audience item with a personal item. Otherwise empty.'),
  script: z.string().describe('In "draft" and "improve" modes: the script in Hebrew, spoken language. No square brackets: where a fact is missing, write «חסר: ...» with a few words about what is missing, and ask about it in "questions". Otherwise empty.'),
  notes: z.array(z.string()).describe('Up to 4 short Hebrew notes: what you did and why, or what to check.'),
  questions: z.array(z.string()).describe('Up to 4 short Hebrew questions about facts that are missing. Empty when nothing is missing.'),
})
export type ScriptHelp = z.infer<typeof scriptSchema>

const SCRIPT_TASK: Record<ScriptHelpMode, string> = {
  connect:
    'Task: suggest 2-4 connections between the picked sources, as content angles. The strongest connections combine something of the audience (a pain, a belief, a mistake, a desire) with something of the creator (an experience, a failure, a turning point, a value). Use only the picked sources. If only one side was picked, suggest angles from it and ask in "questions" for the other side.',
  draft:
    'Task: write a first script draft for a short video (about 30-60 seconds spoken, unless the card says otherwise), built on the picked sources, the idea, the hook, and the parts of the writing template when there are any (keep their order and what the participant wrote in them). Spoken Hebrew, short lines. In this task, do not use the square-bracket placeholders of the truth rules: where a fact is missing, write «חסר: ...» with a few words about what is missing, and ask about it in "questions".',
  improve:
    'Task: a light edit of the participant\'s OWN script. They want their script, a little more precise, not a new one. Keep their sentences, their order, their examples, their humour and their words; most of the text stays word for word. Change only what really hurts the video: a sentence that cannot be understood, a long or repeated passage, an opening that hides the point, a promise the material does not support. Do not add a call to action, a hook formula or a message that they did not have. If the script is already good enough to shoot, return it as it is and say so in "notes". In "notes", name only the changes you made (at most 3).',
}

export async function scriptHelp(
  ctx: StudioContext,
  input: { mode: ScriptHelpMode; title: string; hook: string; script: string; cta: string; note: string; picks: Pick[]; method: string; parts: { title: string; text: string }[] },
): Promise<ScriptHelp> {
  const content = join(
    block('idea', input.title),
    block('picked_sources', picksText(input.picks)),
    block('method', input.method),
    block('template_parts', input.parts.map((p) => `${p.title}: ${p.text || '(empty)'}`).join('\n')),
    block('hook', input.hook),
    block('script', input.script),
    block('call_to_action', input.cta),
    block('participant_answers', input.note),
  )
  const out = await aiJson({ schema: scriptSchema, system: system(ctx, SCRIPT_TASK[input.mode]), messages: [{ role: 'user', content: content || '(the card is empty)' }], effort: 'medium', maxTokens: 5000 })
  return {
    connections:
      input.mode === 'connect'
        ? out.connections.slice(0, 4).map((c) => ({ title: trim(c.title, 120), uses: c.uses.filter((u) => /^P\d+$/.test(u)).slice(0, 6), why: trim(c.why, 400), hook: trim(c.hook, 300) }))
        : [],
    script: input.mode === 'connect' ? '' : trim(out.script, 6000),
    notes: out.notes.slice(0, 4).map((n) => trim(n, 300)),
    questions: out.questions.slice(0, 4).map((q) => trim(q, 300)),
  }
}

// ---------- Ideas (item 7) ----------

const ideasSchema = z.object({
  ideas: z
    .array(
      z.object({
        title: z.string().describe('The idea in Hebrew, one sentence of up to 15 words.'),
        source: z.string().describe('The id of the source it comes from, exactly as given ("S4"), or "NOTE" when it comes from what the participant wrote now.'),
        why: z.string().describe('One short Hebrew sentence: why this idea fits their audience.'),
        trust: z.string().describe('Hebrew, up to 12 words: how it makes the audience trust them more. Empty if it does not.'),
        connect: z.string().describe('Hebrew, up to 12 words: how it connects the audience to them. Empty if it does not.'),
        share: z.string().describe('Hebrew, up to 12 words: why a viewer would share or save it. Empty if they would not.'),
      }),
    )
    .describe('5-8 ideas, each from a different angle.'),
  questions: z.array(z.string()).describe('2-3 short Hebrew questions that help the participant find ideas of their own.'),
})
export type IdeaHelp = { ideas: { title: string; source: string; why: string; trust: string; connect: string; share: string }[]; questions: string[] }

export async function ideaHelp(
  ctx: StudioContext,
  input: { method: string; note: string; sources: { id: string; label: string; text: string }[]; taken: string[] },
): Promise<IdeaHelp> {
  const task = `Task: suggest content ideas for this participant, by the idea method below. Every idea must come from one source: one of the numbered sources, or the participant's note. Ideas that could fit any business are not wanted. Do not repeat or rephrase the ideas that are already in their bank. Answer the three relevance questions of the program for each idea (trust, connection, share or save) honestly: leave a field empty when the idea does not do it.`
  const content = join(
    block('idea_method', input.method),
    block('sources', input.sources.map((s) => `${s.id} [${s.label}] ${s.text}`).join('\n')),
    block('participant_note', input.note),
    block('already_in_the_bank', input.taken.slice(0, 120).join('\n')),
  )
  const out = await aiJson({ schema: ideasSchema, system: system(ctx, task), messages: [{ role: 'user', content: content || '(no material)' }], effort: 'medium', maxTokens: 4000 })
  return {
    ideas: out.ideas.slice(0, 8).map((i) => ({
      title: trim(i.title, 120),
      source: trim(i.source, 20),
      why: trim(i.why, 300),
      trust: trim(i.trust, 160),
      connect: trim(i.connect, 160),
      share: trim(i.share, 160),
    })),
    questions: out.questions.slice(0, 3).map((q) => trim(q, 300)),
  }
}

// ---------- Hooks (item 10) ----------

export const HOOK_PRINCIPLES = [
  { key: 'attention', label: 'לגרום לקהל להקשיב', hint: 'Does the first line make this audience stop and listen (their problem, their words)?' },
  { key: 'contrast', label: 'ניגודיות', hint: 'Is there a contrast (expected vs. real, before vs. after, common belief vs. truth)?' },
  { key: 'twist', label: 'שינוי בעלילה', hint: 'Is there a turn that makes them want the rest (only when it fits)?' },
  { key: 'clarity', label: 'בהירות', hint: 'Is it understood at once, on first hearing?' },
  { key: 'speed', label: 'מהירות לערך', hint: 'Does the value or the promise of the video come within the first seconds?' },
  { key: 'body', label: 'התאמה לגוף הסרטון', hint: 'Does the video really give what the hook opens (no clickbait)?' },
  { key: 'short', label: 'קיצור', hint: 'Is it short enough to say in about 3 seconds?' },
  { key: 'visual', label: 'התאמה להוק ויזואלי', hint: 'Can a picture or an action on screen back it up in the first second?' },
] as const
export type HookPrincipleKey = (typeof HOOK_PRINCIPLES)[number]['key']
const PRINCIPLE_KEYS = HOOK_PRINCIPLES.map((p) => p.key) as [HookPrincipleKey, ...HookPrincipleKey[]]

const hookSchema = z.object({
  checks: z
    .array(z.object({ principle: z.enum(PRINCIPLE_KEYS), ok: z.enum(['yes', 'partly', 'no']), note: z.string().describe('One short Hebrew sentence.') }))
    .describe('In "sharpen" mode: one check for each principle. In "adapt" mode: empty.'),
  options: z
    .array(
      z.object({
        text: z.string().describe('The hook in Hebrew, spoken, short.'),
        why: z.string().describe('One Hebrew sentence: why it fits this idea and this audience.'),
        change: z.string().describe('One short Hebrew sentence: how it differs from the original (in "sharpen") or what was adapted in the template (in "adapt").'),
      }),
    )
    .describe('3 options. In "variations" mode: 5 options.'),
  visual: z.string().describe('One Hebrew sentence: a visual hook for the first second (what is seen on screen), built on the idea. Empty if nothing fits.'),
  questions: z.array(z.string()).describe('Up to 2 Hebrew questions about facts that would make the hook stronger and are missing.'),
})
export type HookHelp = z.infer<typeof hookSchema>

export const HOOK_MODES = ['sharpen', 'adapt', 'variations'] as const
export type HookHelpMode = (typeof HOOK_MODES)[number]
export const HOOK_VARIATIONS = 5

/** The options without repeats (the same words up to spaces and punctuation), and without the original hook. */
function distinct<T extends { text: string }>(options: T[], original: string): T[] {
  const key = (t: string) => t.replace(/[\s.,!?״"'׳:;…-]+/g, '')
  const seen = new Set([key(original)].filter(Boolean))
  return options.filter((o) => {
    const k = key(o.text)
    if (!k || seen.has(k)) return false
    seen.add(k)
    return true
  })
}

export async function hookHelp(
  ctx: StudioContext,
  input: { mode: HookHelpMode; hook: string; template: string; style: string; title: string; script: string; videoType: string; picks: Pick[] },
): Promise<HookHelp> {
  const principles = HOOK_PRINCIPLES.map((p) => `- ${p.key} (${p.label}): ${p.hint}`).join('\n')
  const tasks: Record<HookHelpMode, string> = {
    sharpen: `Task: check the participant's hook by the program's principles, and suggest 3 sharper alternatives. Keep the meaning and their facts. A hook may not promise what the video does not give, and may not include a number, a result or a proof that is not in the material.\nThe principles:\n${principles}`,
    adapt: `Task: adapt the hook template from the program's hook warehouse to this participant's idea, message and audience. Give 3 adaptations that keep the structure of the template, and fill its [brackets] only with facts from the material; a bracket that has no fact stays as a [placeholder]. In "checks" return an empty list.\nThe principles to keep in mind:\n${principles}`,
    variations: `Task: write 5 variations of the hook in <hook>. Each variation keeps the same hook style${input.style ? ` (${input.style})` : ''} and the same promise, but uses different words, a different opening or a different rhythm, so that the 5 are clearly different from each other and from the original. Keep every [placeholder] of the original that the material does not fill; fill a bracket only with a fact from the material. Each variation is one short spoken Hebrew sentence (up to 25 words). In "why" say in one sentence what this variation does; in "change" say how it differs from the original. In "checks" return an empty list, and leave "visual" empty.\nThe principles to keep in mind:\n${principles}`,
  }
  const task = tasks[input.mode]
  const content = join(
    block('idea', input.title),
    block('video_type', input.videoType),
    block('hook_template', input.template),
    block('hook_style', input.style),
    block('hook', input.hook),
    block('picked_sources', picksText(input.picks)),
    block('script', input.script.slice(0, 2500)),
  )
  const out = await aiJson({ schema: hookSchema, system: system(ctx, task), messages: [{ role: 'user', content: content || '(empty)' }], effort: 'medium', maxTokens: 3000 })
  return {
    checks: input.mode === 'sharpen' ? out.checks.slice(0, HOOK_PRINCIPLES.length).map((c) => ({ ...c, note: trim(c.note, 300) })) : [],
    options: distinct(out.options.map((o) => ({ text: trim(o.text, 300), why: trim(o.why, 300), change: trim(o.change, 300) })), input.hook)
      .filter((o) => o.text)
      .slice(0, input.mode === 'variations' ? HOOK_VARIATIONS : 3),
    visual: input.mode === 'variations' ? '' : trim(out.visual, 300),
    questions: out.questions.slice(0, 2).map((q) => trim(q, 300)),
  }
}

// ---------- The first idea bank (Yarin's 12/10 list, item 9) ----------

export const STARTER_GOALS = ['reach', 'trust', 'connect', 'leads', 'sale'] as const
export type StarterGoal = (typeof STARTER_GOALS)[number]

const starterSchema = z.object({
  ideas: z.array(
    z.object({
      title: z.string().describe('The idea in Hebrew: one specific video, in one sentence of up to 15 words.'),
      source: z.string().describe('The id of the one source it comes from, exactly as given ("S4").'),
      message: z.string().describe('The main message of the video in Hebrew, one sentence of up to 20 words: what the viewer understands at the end.'),
      videoType: z.string().describe('The id of the video type that fits best, exactly as given ("V2"). Empty when no type was given or none fits.'),
      goal: z.enum(STARTER_GOALS).describe('What the video is for: reach = new audience, trust = trust and expertise, connect = personal connection, leads = messages from interested people, sale = a sale.'),
    }),
  ),
})
export type StarterIdea = { title: string; source: string; message: string; videoType: string; goal: StarterGoal }

/**
 * A bank of `count` ideas at once, each from one numbered source of the participant's own material. The caller
 * checks every idea (a real source, not in the bank) and drops the ones that fail.
 */
export async function starterIdeas(
  ctx: StudioContext,
  input: { count: number; sources: { id: string; label: string; text: string }[]; videoTypes: { id: string; title: string; summary: string }[]; taken: string[] },
): Promise<StarterIdea[]> {
  const task = `Task: build this participant's idea bank: ${input.count} ideas for short videos, all from the numbered sources below (their own avatar research, their "who am I" story and their offer).
- Every idea comes from exactly one source and says something that only this business could say. Ideas that could fit any business are not wanted.
- Spread the ideas over the sources and the categories: at most 3 ideas from one source, and use every category that has material (pains, real situations, limiting beliefs, mistakes, bridges, desires, goals, the creator's story).
- Vary the angles: a pain and its first step, a belief and why it is wrong, a mistake and what to do in its place, a real moment, a desire and what stands in the way, a personal story with a lesson, a question about the offer.
- Vary the goals too: do not give every idea the same goal.
- The idea is a title that the participant can film this week, in their words where possible. No hashtags, no emojis, no numbering.
- The main message is one plain sentence. It may not promise a result, a number or a proof that is not in the source.
- Do not repeat or rephrase the ideas that are already in their bank.`
  const content = join(
    block('sources', input.sources.map((s) => `${s.id} [${s.label}] ${s.text}`).join('\n')),
    block('video_types', input.videoTypes.map((v) => `${v.id} ${v.title}${v.summary ? `: ${v.summary}` : ''}`).join('\n')),
    block('already_in_the_bank', input.taken.slice(0, 150).join('\n')),
  )
  const out = await aiJson({ schema: starterSchema, system: system(ctx, task), messages: [{ role: 'user', content: content || '(no material)' }], effort: 'medium', maxTokens: 16000 })
  return out.ideas.slice(0, input.count + 10).map((i) => ({ title: trim(i.title, 120), source: trim(i.source, 20), message: trim(i.message, 300), videoType: trim(i.videoType, 20), goal: i.goal }))
}
