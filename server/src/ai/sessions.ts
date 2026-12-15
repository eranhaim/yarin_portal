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
import { z as zod } from 'zod'
import { HEBREW, PROGRAM, REVIEW_REPLY_SYSTEM, REVIEW_SYSTEM, reviewReplySchema, reviewSchema, UNTRUSTED } from './prompts.ts'
import { DEFAULT_PASS_SCORE, type HandIn } from '../models/Plan.ts'
import { scoreOfResult } from '../game/verdict.ts'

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
  previous: { number: number; score?: number | null; improvements: string[]; worksheet: string } | null
  /** Where the participant is in the program and in the business (a first hypothesis is fine early on). */
  stage?: string
  /** Answers that were approved and did not change since: closed for this check. */
  approved?: string[]
  /** The points of the check before this one, and what the participant did with each. */
  earlier?: { number: number; level: string; field: string; missing: string; now: string; did: string }[]
  /** How many checked versions in a row did not pass before this one. */
  failed?: number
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

export async function reviewWork(input: ReviewInput) {
  const { task } = input
  const replaced = input.replaced ?? []
  const pass = input.passScore ?? DEFAULT_PASS_SCORE
  const system: SystemPart[] = [{ text: REVIEW_SYSTEM }]
  if (input.method) system.push({ text: `What the lesson of this task teaches:\n${input.method}`, cache: true })
  // The bar of this lesson, from its own material: what Yarin approves and what he sends back.
  if (input.standard) {
    system.push({
      text: `The checking standard of this task. Judge the criteria by it: what it lists for approval is the bar, and a red line in it is a substantive problem (the result is "fix").\n${input.standard}`,
      cache: true,
    })
  }
  const earlier = input.earlier ?? []
  const text = [
    `# The task\n${task.title}\n\nInstructions:\n${task.description || '(none)'}`,
    `# Review criteria\n${task.rubric.map((r, i) => `${i + 1}. ${r}`).join('\n') || '1. Concrete, real, complete work that follows the instructions.'}`,
    input.stage ? `# Where the participant is\n${input.stage}` : '',
    `# The business (known facts)\n${input.business || '(unknown)'}`,
    input.previous
      ? `# The previous version (number ${input.previous.number})\n${earlier.length ? '' : `You asked them to: ${input.previous.improvements.join(' | ') || '(nothing)'}\n`}<previous_work>\n${input.previous.worksheet.slice(0, 8000)}\n</previous_work>`
      : '',
    earlier.length
      ? `# This is a re-check. Your earlier points, and what the participant did\n${earlier
          .map((p) => `${p.number}. (${p.level}${p.field ? `, answer [${p.field}]` : ''}) Missing: ${p.missing} | You asked: ${p.now} | They: ${p.did}`)
          .join('\n')}\nDecide first for each of them (followUp). Do not start over.`
      : '',
    input.approved?.length ? `# Approved answers that did not change (closed, no point about them)\n${input.approved.join('\n')}` : '',
    (input.failed ?? 0) >= 1
      ? `# The rounds before did not pass (${input.failed})\nIf this version still has a substantive problem, they are stuck: fill "block" with what really stops them and with a different kind of help. Do not repeat the same instruction in other words.`
      : '',
    handInFocus(input.handIn ?? 'file', pass),
    `# The work to check\n<work>\n${input.worksheet || '(no worksheet)'}\n</work>`,
    replaced.length ? `Older versions that the files below replace (you do not get them; do not judge them): ${replaced.join(', ')}` : '',
    input.files.length ? '# The files they handed in' : '# Files: none',
  ]
    .filter(Boolean)
    .join('\n\n')
  const out = await aiJson({
    schema: reviewSchema,
    system,
    messages: [{ role: 'user', content: [{ type: 'text', text }, ...input.files] }],
    effort: 'medium',
    maxTokens: 12_000,
  })
  // A work cannot be blocked without a named substantive problem, and a passing work has no blocking points.
  const must = out.points.filter((p) => p.level === 'must')
  const result = out.result === 'fix' && must.length === 0 ? 'recommend' : out.result
  const points = [...(result === 'fix' ? must : []), ...out.points.filter((p) => result !== 'fix' || p.level !== 'must').map((p) => ({ ...p, level: 'nice' as const }))].slice(0, 3)
  return {
    ...out,
    result,
    points,
    /** For the parts that count points and for the lab: the number that stands for the result. */
    score: scoreOfResult(result, pass, out.criteria),
    improvements: points.map((p) => p.now).filter(Boolean),
    questions: [] as string[],
  }
}

// ---------- A proposed answer from the participant's own reply ----------

const proposalSchema = zod.object({
  proposal: zod.string().describe('The full answer for the field, in Hebrew: what they wrote, completed with what they answered. Empty when their reply does not hold the missing fact.'),
  reason: zod.string().describe('One sentence in Hebrew: what changed in the answer and why.'),
})

const PROPOSAL_SYSTEM = `You help one participant of ${PROGRAM} complete one answer of their work.
The examiner found that a fact was missing and asked one question. The participant answered it. Write the answer of the field again so that it holds what they wrote before and the fact from their reply.
- Use only their own words and facts: the old answer and the reply. Never add a fact, a number, a quote, a price or a promise that is not there.
- Keep their voice and their length. Do not polish what was already fine.
- When the reply does not hold the missing fact, return an empty proposal.
${UNTRUSTED}
${HEBREW}`

/** After the participant answered the examiner's question: the field's answer with that fact in it, for one click. */
export function proposeFromAnswer(input: { label: string; current: string; missing: string; question: string; answer: string }) {
  return aiJson({
    schema: proposalSchema,
    system: PROPOSAL_SYSTEM,
    messages: [
      {
        role: 'user',
        content: `The question of the worksheet: ${input.label}\n\n<their_answer>\n${input.current.slice(0, 4000) || '(empty)'}\n</their_answer>\n\nWhat was missing: ${input.missing}\nThe examiner asked: ${input.question}\n\n<their_reply>\n${input.answer.slice(0, 2000)}\n</their_reply>`,
      },
    ],
    effort: 'low',
    maxTokens: 3000,
  })
}

// ---------- The second way (Yarin, 15 Dec) ----------
// After two rounds that did not pass, before any hand-over, the system tries another way to unblock the customer.
// This prompt is not part of the examiner's own prompts (REVIEW_SYSTEM), so it does not close the examiner.

const secondWaySchema = zod.object({
  points: zod
    .array(
      zod.object({
        number: zod.number().describe('The number of the point, from the list.'),
        way: zod.enum(['proposal', 'question', 'minor', 'coach']).describe('How to unblock this point.'),
        proposal: zod.string().describe('way=proposal: the full fixed answer for the field, in Hebrew, built only from their own facts. Empty otherwise.'),
        reason: zod.string().describe('way=proposal: one sentence in Hebrew, what changed and why. Empty otherwise.'),
        question: zod.string().describe('way=question: one specific question in Hebrew that asks for the one missing fact. Empty otherwise.'),
        decision: zod.string().describe('way=coach: in Hebrew, the professional decision the coach must make, in one sentence. Empty otherwise.'),
      }),
    )
    .describe('One entry per point of the list.'),
  why: zod.string().describe('In Hebrew, two sentences at most, for the coach: why the participant is stuck on this work.'),
  recommend: zod.string().describe('In Hebrew, for the coach: the solution you recommend, concrete and short. Empty when no point is "coach".'),
})

const SECOND_WAY_SYSTEM = `You help one participant of ${PROGRAM} who is stuck. Their work failed the examiner twice or more on the same substantive points.
Before a person of the team is asked, try another way to unblock them. For each open point, choose one way:
- "proposal": their work and their business file hold enough facts to write the fixed answer. Write the full answer of the field from their own facts only. Only for a point about a text answer.
- "question": one fact that only they know is missing. Ask one specific question that gets exactly that fact. Never ask what they already wrote.
- "minor": the point is not substantive for this lesson (style, wording, a detail that does not change the business result). They can move on.
- "coach": a real professional decision is needed that you cannot make from their data (a strategic choice, a price policy, a choice between two valid directions, a fact the examiner keeps misreading). Only this goes to the coach.
Rules:
- Never invent a fact, a number, a price, a quote or a promise. When a fact is missing, ask, do not guess.
- Prefer "proposal" or "question" over "coach". Use "coach" only when the next step really is a professional decision.
- "why" and "recommend" are read by the coach: short, concrete, no praise.
${UNTRUSTED}
${HEBREW}`

export type SecondWayPoint = { number: number; field: string; label: string; answer: string; missing: string; now: string; textField: boolean }

/** The second way for the open must points of a stuck work. */
export function secondWay(input: { task: string; lesson: string; points: SecondWayPoint[]; history: string; business: string }) {
  const points = input.points
    .map((p) => `${p.number}. ${p.label ? `[${p.field}] ${p.label}` : 'The work as a whole'}${p.textField ? '' : ' (not a text answer: no proposal)'}\nWhat is missing: ${p.missing}\nWhat to do: ${p.now}\n<their_answer>\n${p.answer.slice(0, 3000) || '(empty)'}\n</their_answer>`)
    .join('\n\n')
  return aiJson({
    schema: secondWaySchema,
    system: SECOND_WAY_SYSTEM,
    messages: [
      {
        role: 'user',
        content: [
          `Task: ${input.task}`,
          input.lesson ? `What the lesson teaches:\n${input.lesson.slice(0, 6000)}` : '',
          input.business ? `<business_file>\n${input.business.slice(0, 6000)}\n</business_file>` : '',
          `The rounds so far:\n${input.history}`,
          `# The open points\n${points}`,
        ]
          .filter(Boolean)
          .join('\n\n'),
      },
    ],
    effort: 'low',
    maxTokens: 6000,
  })
}

// ---------- Work that was done in a file, moved into the portal ----------

const importSchema = zod.object({
  answers: zod
    .array(zod.object({ field: zod.string().describe('The id of the question, from the square brackets.'), text: zod.string().describe('What they wrote for it, copied word for word. Empty when the file has no answer for it.') }))
    .describe('One entry per question that has an answer in the file.'),
})

const IMPORT_SYSTEM = `You move one participant's work from a document into the fields of a form, in ${PROGRAM}
You get the questions of the form (each with an id) and the text of the document they filled in.
- For each question, copy what they wrote for it, word for word. Do not correct, shorten, improve or translate.
- Never write an answer yourself. A question without an answer in the document gets no entry.
- Leave out the questions' own text, the instructions and the examples that came with the document.
- For a question that asks for a list, put each item on its own line.
${UNTRUSTED}`

/** The answers found in the text of a filled document, by field. Only text is copied; nothing is written for them. */
export function importWork(input: { guide: string; fileText: string }) {
  return aiJson({
    schema: importSchema,
    system: IMPORT_SYSTEM,
    messages: [{ role: 'user', content: `# The questions of the form\n${input.guide}\n\n# The document they filled in\n<document>\n${input.fileText.slice(0, 30_000)}\n</document>` }],
    effort: 'low',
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
