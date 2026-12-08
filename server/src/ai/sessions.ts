import type { z } from 'zod'
import type { CoachPersona } from '../models/Game.ts'
import { aiJson, aiText, type AiContent, type AiMessage, type SystemPart } from './claude.ts'
import {
  coachBase,
  coachSession,
  dmSchema,
  evaluationSchema,
  evaluationSystem,
  focusOf,
  SCENARIO_SYSTEM,
  scenarioSchema,
  scenariosOf,
  DIFFICULTIES,
  type ClientCard,
  type DmAnalysis,
  type SessionScenario,
} from './coaches.ts'
import { REVIEW_REPLY_SYSTEM, REVIEW_SYSTEM, reviewReplySchema, reviewSchema } from './prompts.ts'
import { DEFAULT_PASS_SCORE, type HandIn } from '../models/Plan.ts'

// The calls behind the examiner and the coaches. The routes and the lab's tests use the same functions,
// so a test checks exactly what a customer gets.

// ---------- The examiner ----------

export type ReviewInput = {
  task: { title: string; description: string; rubric: string[] }
  /** What the work is handed in as: the worksheet, a video, or both (see HAND_INS). */
  handIn?: HandIn
  passScore?: number
  /** Names of older files that the files of this version replace (they are not given to the examiner). */
  replaced?: string[]
  /** What the lesson teaches (Yarin and Oran's method). */
  method: string
  /** How Yarin checks the work of this lesson ('' = not written yet). */
  standard?: string
  business: string
  worksheet: string
  files: AiContent
  previous: { number: number; score: number | null; improvements: string[]; worksheet: string } | null
}

/** What the examiner checks in camera tasks (Yarin, 2026-12-06): the skill on camera, not only that a file came. */
function handInFocus(handIn: HandIn, pass: number): string {
  if (handIn === 'video') {
    return `# What is checked in this task
A camera task. The video is the work, and the score is about the video only: can they speak to the camera and get the message across clearly and naturally. Judge it from the frames, the transcript and the measurements: the first seconds (do they start at once, with a hook, or with silence and "hi everyone"), one clear message, everyday words and not formal or read-out sentences, eyes to the lens, a face and energy that fit the message, fluency (silences, filler words, pace), light, sound and frame. You do not hear the voice, so do not judge its tone; when a measurement shows a problem (a late first word, long silences, a very fast or slow pace, weak or noisy sound), name it with its number. The worksheet only helps them prepare: no score and no improvement about it. When no video was handed in, nothing was handed in, and every criterion is missing.`
  }
  if (handIn === 'both') {
    return `# What is checked in this task
Two parts, and both are scored: the plan (the filled worksheet: what they understood and planned) and the execution (the video: how the plan came out on camera). Check that the video carries out the plan. In the summary, say one thing about each part, and in each improvement, say which part it is about. A part that is missing or weak keeps the score under ${pass}, even when the other part is very good.`
  }
  return ''
}

export function reviewWork(input: ReviewInput) {
  const { task } = input
  const replaced = input.replaced ?? []
  const system: SystemPart[] = [{ text: REVIEW_SYSTEM }]
  if (input.method) system.push({ text: `What the lesson of this task teaches:\n${input.method}`, cache: true })
  // The bar of this lesson, from its own material: what Yarin approves and what he sends back.
  if (input.standard) {
    system.push({
      text: `The checking standard of this task. Judge the criteria by it: what it lists for approval is the bar, and a red line in it keeps the score under the pass score.\n${input.standard}`,
      cache: true,
    })
  }
  const text = [
    `# The task\n${task.title}\n\nInstructions:\n${task.description || '(none)'}`,
    `# Review criteria\n${task.rubric.map((r, i) => `${i + 1}. ${r}`).join('\n') || '1. Concrete, real, complete work that follows the instructions.'}`,
    `# The business (known facts)\n${input.business || '(unknown)'}`,
    input.previous
      ? `# The previous version (number ${input.previous.number}, score ${input.previous.score ?? 'none'})\nYou asked them to: ${input.previous.improvements.join(' | ') || '(nothing)'}\n<previous_work>\n${input.previous.worksheet.slice(0, 8000)}\n</previous_work>`
      : '',
    handInFocus(input.handIn ?? 'file', input.passScore ?? DEFAULT_PASS_SCORE),
    `# The work to check\n<work>\n${input.worksheet || '(no worksheet)'}\n</work>`,
    replaced.length ? `Older versions that the files below replace (you do not get them; do not judge them): ${replaced.join(', ')}` : '',
    input.files.length ? '# The files they handed in' : '# Files: none',
  ]
    .filter(Boolean)
    .join('\n\n')
  return aiJson({
    schema: reviewSchema,
    system,
    messages: [{ role: 'user', content: [{ type: 'text', text }, ...input.files] }],
    effort: 'medium',
    maxTokens: 12_000,
  })
}

export function defendWork(input: { title: string; method: string; score: number; summary: string; improvements: string[]; worksheet: string; chat: { role: 'user' | 'assistant'; text: string }[]; message: string }) {
  const context = [
    `Task: ${input.title}`,
    `Your review: score ${input.score}. ${input.summary}`,
    `Improvements you asked for: ${input.improvements.join(' | ') || '(none)'}`,
    `<work>\n${input.worksheet.slice(0, 10_000)}\n</work>`,
  ].join('\n')
  return aiJson({
    schema: reviewReplySchema,
    system: [{ text: REVIEW_REPLY_SYSTEM }, { text: input.method ? `What the lesson teaches:\n${input.method}` : '', cache: Boolean(input.method) }, { text: context }],
    messages: [...startWithUser(input.chat.map((t) => ({ role: t.role, content: t.text }))), { role: 'user', content: input.message }],
    effort: 'medium',
    maxTokens: 6000,
  })
}

/** The API wants the first message from the user; a conversation that the bot opened gets a short lead-in. */
function startWithUser(messages: AiMessage[]): AiMessage[] {
  return messages[0]?.role === 'assistant' ? [{ role: 'user', content: '(The session starts.)' }, ...messages] : messages
}

// ---------- The coaches ----------

export type Scenario = SessionScenario

export function castClient(input: { persona: CoachPersona; mode: string; scenario: string; difficulty: string; business: string }): Promise<ClientCard> {
  const list = scenariosOf(input.persona, input.mode)
  const s = list.find((x) => x.key === input.scenario) ?? list[0]!
  const d = DIFFICULTIES.find((x) => x.key === input.difficulty) ?? DIFFICULTIES[1]
  const where = input.mode === 'dmsim' ? '\nThe talk happens in Instagram direct messages; "first" is their first DM.' : ''
  return aiJson({
    schema: scenarioSchema,
    system: SCENARIO_SYSTEM,
    messages: [{ role: 'user', content: `Scenario: ${s.brief}${where}\nDifficulty: ${d.brief}\n\nThe participant's business:\n${input.business || '(unknown: choose a common small service business)'}` }],
    effort: 'low',
    maxTokens: 3000,
  })
}

export type CoachTurn = { role: 'user' | 'assistant'; content: string | AiContent }

export function coachReply(input: {
  persona: CoachPersona
  mode: string
  scenario: Scenario | null
  method: string
  business: string
  history: CoachTurn[]
}): Promise<string> {
  const session = coachSession(input.persona, input.mode, input.scenario)
  const roleplay = Boolean(input.scenario)
  const system: SystemPart[] = [
    // In a role play the model is the client: it does not need the trainer's method, which would leak into its answers.
    ...(roleplay ? [] : [{ text: coachBase(input.persona, input.method), cache: true }]),
    ...(session ? [{ text: session }] : []),
    { text: roleplay ? `The seller's business, as you would know it from their page and the first messages:\n${input.business.slice(0, 2500)}` : `# What you know about this participant and their business\n${input.business}` },
  ]
  return aiText({ system, messages: startWithUser(input.history), effort: roleplay ? 'low' : 'medium', maxTokens: 8000 })
}

/** The DM coach (Yarin, 7 Dec): a structured analysis of a real DM conversation, with the next message by ללל. */
export async function dmReply(input: { method: string; business: string; history: CoachTurn[] }): Promise<DmAnalysis> {
  const a = await aiJson({
    schema: dmSchema,
    system: [
      { text: coachBase('sales', input.method), cache: true },
      { text: coachSession('sales', 'dm', null) },
      { text: `# What you know about this participant and their business\n${input.business}` },
    ],
    messages: startWithUser(input.history),
    effort: 'medium',
    maxTokens: 8000,
  })
  // The model keeps to the shape; the heat and the order of the five questions are made sure here.
  const order = ['challenge', 'goal', 'current', 'readiness', 'investment'] as const
  return {
    ...a,
    heat: [1, 2, 3, 4].includes(Math.round(a.heat)) ? Math.round(a.heat) : 0,
    questions: order.map((key) => a.questions.find((q) => q.key === key) ?? { key, status: 'missing' as const, note: '' }),
    known: a.known.slice(0, 6),
    good: a.good.slice(0, 2),
    fix: a.fix.slice(0, 2),
    summary: a.summary.slice(0, 220),
  }
}

export type Evaluation = z.infer<typeof evaluationSchema>

export function evaluateSession(input: { persona: CoachPersona; mode: string; scenario: Scenario | null; business: string; transcript: string; work?: AiContent }): Promise<Evaluation> {
  const card = input.scenario ? `The simulated client (the participant did not see this):\n${JSON.stringify(input.scenario.card)}\n\n` : ''
  return aiJson({
    schema: evaluationSchema,
    system: evaluationSystem(input.persona, input.mode, focusOf(input.persona, input.mode, input.scenario?.focus)),
    messages: [
      {
        role: 'user',
        content: [
          { type: 'text', text: `${card}The business:\n${input.business.slice(0, 3000)}\n\n<session>\n${input.transcript}\n</session>` },
          ...(input.work ?? []),
        ],
      },
    ],
    effort: 'medium',
    maxTokens: 8000,
  })
}

export function transcriptOf(persona: CoachPersona, roleplay: boolean, messages: { role: string; text: string }[]): string {
  const other = roleplay ? 'CLIENT (simulated)' : 'COACH'
  return messages.map((m) => `${m.role === 'user' ? (persona === 'sales' ? 'SELLER (participant)' : 'PARTICIPANT') : other}: ${m.text}`).join('\n\n')
}
