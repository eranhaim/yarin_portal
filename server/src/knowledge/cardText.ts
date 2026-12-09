import { createHash } from 'node:crypto'
import { z } from 'zod'
import { CARD_LISTS, CARD_TEXTS } from '../models/LessonCard.ts'

// The knowledge card of a lesson as data and as text for the AI parts. No AI and no database here, so the prompts'
// builders (ai/knowledge.ts, ai/adiKnowledge.ts) can read it without import cycles. See knowledge/cards.ts.

export type CardContent = {
  goal: string
  principles: string[]
  methods: string[]
  templates: string[]
  mistakes: string[]
  applyTasks: string[]
  questions: string[]
  needs: string[]
  facts: string[]
  forTeacher: string
  forExaminer: string
  forAdi: string
}

export const MAX_FOR_ADI = 800

const line = z.string().trim().max(1200)
const list = z.array(line).max(20)
export const cardContentBody = z.object({
  goal: z.string().trim().max(1500).default(''),
  principles: list.default([]),
  methods: list.default([]),
  templates: list.default([]),
  mistakes: list.default([]),
  applyTasks: list.default([]),
  questions: list.default([]),
  needs: list.default([]),
  facts: z.array(z.string().trim().max(40)).max(30).default([]),
  forTeacher: z.string().trim().max(3000).default(''),
  forExaminer: z.string().trim().max(3000).default(''),
  forAdi: z.string().trim().max(MAX_FOR_ADI).default(''),
})

export const emptyContent = (): CardContent => cardContentBody.parse({})

export const strings = (v: unknown) => (Array.isArray(v) ? v.map((x) => String(x ?? '').trim()).filter(Boolean) : [])

/** A stored card (or anything like it) as clean content: no empty lines. */
export function cleanContent(raw: unknown): CardContent {
  const r = (raw ?? {}) as Record<string, unknown>
  const out = emptyContent()
  for (const k of CARD_TEXTS) out[k] = String(r[k] ?? '').trim()
  for (const k of CARD_LISTS) out[k] = strings(r[k])
  out.facts = strings(r.facts)
  return out
}

export const cardHash = (c: CardContent) => createHash('sha256').update(JSON.stringify(cleanContent(c))).digest('hex').slice(0, 12)

export const cardIsEmpty = (c: CardContent) => !c.goal && !c.forTeacher && !c.forExaminer && !c.forAdi && CARD_LISTS.every((k) => c[k].length === 0)

// ---------- The card as text, for each AI part ----------

export const bullets = (title: string, items: string[]) => (items.length ? `${title}:\n${items.map((x) => `- ${x}`).join('\n')}` : '')

/** What the lesson teaches: for the examiner, its reply, the personal briefing and the coaches. */
export function cardMethodText(c: CardContent): string {
  const parts = [
    c.goal ? `Goal of the lesson: ${c.goal}` : '',
    bullets('Principles', c.principles),
    bullets('Methods and steps', c.methods),
    bullets('Templates and formulas', c.templates),
    bullets('Common mistakes', c.mistakes),
    bullets('Application tasks', c.applyTasks),
    bullets('Guiding questions to ask the participant', c.questions),
    bullets('What the participant brings from earlier lessons', c.needs),
  ].filter(Boolean)
  return parts.length ? `### The lesson card (approved by Yarin and Oran)\n${parts.join('\n\n')}` : ''
}

/** For the coaches: the card and the team's word to them. */
export function cardCoachText(c: CardContent): string {
  return [cardMethodText(c), c.forTeacher ? `Instructions for the coach in this lesson:\n${c.forTeacher}` : ''].filter(Boolean).join('\n\n')
}

/** For the examiner's standard: the team's word to the examiner (the criteria are in the checking bar). */
export function cardStandardText(c: CardContent): string {
  return c.forExaminer ? `Instructions for the examiner in this lesson (the lesson card):\n${c.forExaminer}` : ''
}

/** Parts of a prompt text, with the empty ones left out. */
export const joinParts = (...parts: string[]) => parts.filter((p) => p.trim()).join('\n\n')
