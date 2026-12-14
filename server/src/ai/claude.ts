import { AsyncLocalStorage } from 'node:async_hooks'
import Anthropic from '@anthropic-ai/sdk'
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod'
import type { Response } from 'express'
import type { Types } from 'mongoose'
import type { z } from 'zod'
import { env } from '../env.ts'
import { dayKey } from '../game/rules.ts'
import { AiUsage } from '../models/Game.ts'

// Claude for the AI features. Two kinds of calls:
//   aiJson: structured output, validated against a Zod schema (reviews, quizzes, evaluations).
//   aiText: a plain reply (coach and simulator chats).
// Both enable server-side refusal fallbacks, so a declined request is retried on a fallback model.

export const aiEnabled = Boolean(env.ANTHROPIC_API_KEY)
const client = aiEnabled ? new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, maxRetries: 2, timeout: 300_000 }) : null

/** Server-side refusal fallback: the API re-runs a declined request on a suitable fallback model. */
const fallback = (): { betas: Anthropic.Beta.AnthropicBeta[]; fallbacks: 'default' } => ({
  betas: ['server-side-fallback-2026-07-01'],
  fallbacks: 'default',
})

type Effort = 'low' | 'medium' | 'high'

/** Content of a message: text, images and PDF documents. */
export type AiContent = Anthropic.Beta.BetaContentBlockParam[]
export type AiMessage = Anthropic.Beta.BetaMessageParam

/**
 * A system prompt in parts. Parts that repeat between requests (the playbook, the lessons) come first
 * with cache: true, so a conversation reads them from the prompt cache; the customer's own data follows.
 */
export type SystemPart = { text: string; cache?: boolean }

function systemBlocks(system: string | SystemPart[]): string | Anthropic.Beta.BetaTextBlockParam[] {
  if (typeof system === 'string') return system
  return system
    .filter((part) => part.text.trim())
    .map((part) => ({ type: 'text', text: part.text, ...(part.cache ? { cache_control: { type: 'ephemeral' as const } } : {}) }))
}

/** What one request to the model used: the model that answered, and its tokens. */
export type AiCallUsage = { model: string; inputTokens: number; outputTokens: number; cacheReadTokens: number; cacheWriteTokens: number }

const usageScope = new AsyncLocalStorage<(usage: AiCallUsage) => void>()

/**
 * Runs `fn` so that every request to the model that it starts (also work that goes on in the background after it
 * returns) reports its tokens to `report`. Calls outside such a scope report nothing, as before.
 */
export const withAiUsage = <T>(report: (usage: AiCallUsage) => void, fn: () => T): T => usageScope.run(report, fn)

function reportUsage(response: { model: string; usage: Anthropic.Beta.BetaUsage }): void {
  const report = usageScope.getStore()
  if (!report) return
  try {
    const u = response.usage
    report({
      model: response.model,
      inputTokens: u.input_tokens ?? 0,
      outputTokens: u.output_tokens ?? 0,
      cacheReadTokens: u.cache_read_input_tokens ?? 0,
      cacheWriteTokens: u.cache_creation_input_tokens ?? 0,
    })
  } catch (err) {
    // The count never breaks the answer.
    console.warn('AI usage report failed:', err)
  }
}

export class AiError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

function requireClient(): Anthropic {
  if (!client) throw new AiError(503, 'הבינה המלאכותית עוד לא מחוברת. פנו לירין.')
  if (outage) throw new AiError(503, PAUSED)
  return client
}

// The account can run out of credit, or its key can stop working. Then nothing of the AI works until a person fixes
// it, so the rest of the program is told: the examiner's work goes to people, and the coaches are paused.
type Outage = { since: Date; reason: 'credit' | 'key' }
let outage: Outage | null = null

export const aiWorks = () => aiEnabled && outage === null
export const aiHealth = () => ({ enabled: aiEnabled, ok: aiWorks(), reason: outage?.reason ?? null, since: outage?.since ?? null })

const PAUSED = 'הבוטים בהפסקה קצרה. כל השאר עובד, ועבודות שמגישים מגיעות לירין ולאורן.'

function stopped(reason: Outage['reason']): AiError {
  if (!outage) console.error(`The AI is paused: ${reason === 'credit' ? 'the account is out of credit' : 'the key does not work'}`)
  outage = { since: outage?.since ?? new Date(), reason }
  return new AiError(503, PAUSED)
}

/** Asks if the AI works (one token): at the start, and during an outage. */
export async function probeAi(): Promise<boolean> {
  if (!client) return false
  try {
    await client.messages.create({ model: env.AI_MODEL, max_tokens: 1, messages: [{ role: 'user', content: 'ok' }] })
    if (outage) console.log('The AI works again.')
    outage = null
  } catch (err) {
    if (err instanceof Anthropic.BadRequestError && /credit balance/i.test(err.message)) stopped('credit')
    else if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) stopped('key')
    else outage = null // Busy or offline: the next real call will say.
  }
  return outage === null
}

function translateError(err: unknown): never {
  if (err instanceof AiError) throw err
  if (err instanceof Anthropic.BadRequestError && /credit balance/i.test(err.message)) throw stopped('credit')
  if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) throw stopped('key')
  if (err instanceof Anthropic.RateLimitError) throw new AiError(503, 'יש עומס על הבוט. נסו שוב בעוד דקה.')
  if (err instanceof Anthropic.BadRequestError) {
    console.error('Claude request rejected:', err.message)
    throw new AiError(502, 'הבוט לא הצליח לענות על הבקשה הזו.')
  }
  if (err instanceof Anthropic.APIConnectionError) throw new AiError(503, 'אין חיבור לבוט כרגע. נסו שוב בעוד רגע.')
  if (err instanceof Anthropic.APIError) {
    console.error(`Claude API error ${err.status}:`, err.message)
    throw new AiError(502, 'הבוט לא זמין כרגע. נסו שוב בעוד רגע.')
  }
  throw err
}

export async function aiJson<S extends z.ZodType>(options: {
  schema: S
  system: string | SystemPart[]
  messages: AiMessage[]
  effort: Effort
  maxTokens?: number
}): Promise<z.infer<S>> {
  const api = requireClient()
  try {
    const response = await api.beta.messages.parse({
      model: env.AI_MODEL,
      max_tokens: options.maxTokens ?? 16000,
      ...fallback(),
      system: systemBlocks(options.system),
      messages: options.messages,
      output_config: { format: betaZodOutputFormat(options.schema), effort: options.effort },
    })
    reportUsage(response)
    if (response.stop_reason === 'refusal') throw new AiError(422, 'הבוט לא יכול לעזור בבקשה הזו. נסו לנסח אחרת.')
    if (response.stop_reason === 'max_tokens' || !response.parsed_output) throw new AiError(502, 'הבוט לא סיים את התשובה. נסו שוב.')
    return response.parsed_output as z.infer<S>
  } catch (err) {
    translateError(err)
  }
}

export async function aiText(options: {
  system: string | SystemPart[]
  messages: AiMessage[]
  effort: Effort
  maxTokens?: number
}): Promise<string> {
  const api = requireClient()
  try {
    const response = await api.beta.messages.create({
      model: env.AI_MODEL,
      max_tokens: options.maxTokens ?? 4000,
      ...fallback(),
      system: systemBlocks(options.system),
      messages: options.messages,
      output_config: { effort: options.effort },
    })
    reportUsage(response)
    if (response.stop_reason === 'refusal') throw new AiError(422, 'הבוט לא יכול לעזור בבקשה הזו. נסו לנסח אחרת.')
    const text = response.content
      .flatMap((block) => (block.type === 'text' ? [block.text] : []))
      .join('\n')
      .trim()
    if (!text) throw new AiError(502, 'הבוט לא החזיר תשובה. נסו שוב.')
    return text
  } catch (err) {
    translateError(err)
  }
}

/** A tool the model can call during aiAgent. run() returns the text the model reads back. */
export type AiTool = {
  name: string
  description: string
  input_schema: Anthropic.Beta.BetaTool.InputSchema
  run: (input: Record<string, unknown>) => string | Promise<string>
}

/**
 * A short tool loop: the model calls our tools (search, read) and then answers in text.
 * After maxRounds the tools are switched off (tool_choice none), so the model answers with what it has.
 * Forced tool_choice (any/tool) is not used: current models reject it.
 */
export async function aiAgent(options: {
  system: string | SystemPart[]
  messages: AiMessage[]
  tools: AiTool[]
  effort: Effort
  maxTokens?: number
  maxRounds?: number
}): Promise<{ text: string; toolCalls: { name: string; input: Record<string, unknown> }[] }> {
  const api = requireClient()
  const byName = new Map(options.tools.map((tool) => [tool.name, tool]))
  const tools: Anthropic.Beta.BetaToolUnion[] = options.tools.map(({ name, description, input_schema }) => ({ name, description, input_schema }))
  const messages: AiMessage[] = [...options.messages]
  const toolCalls: { name: string; input: Record<string, unknown> }[] = []
  const maxRounds = options.maxRounds ?? 3
  try {
    for (let round = 0; round <= maxRounds; round++) {
      const response = await api.beta.messages.create({
        model: env.AI_MODEL,
        max_tokens: options.maxTokens ?? 4000,
        ...fallback(),
        system: systemBlocks(options.system),
        messages,
        tools,
        tool_choice: round < maxRounds ? { type: 'auto' } : { type: 'none' },
        output_config: { effort: options.effort },
      })
      reportUsage(response)
      if (response.stop_reason === 'refusal') throw new AiError(422, 'הבוט לא יכול לעזור בבקשה הזו. נסו לנסח אחרת.')
      const uses = response.content.filter((block): block is Anthropic.Beta.BetaToolUseBlock => block.type === 'tool_use')
      if (response.stop_reason !== 'tool_use' || uses.length === 0) {
        const text = response.content
          .flatMap((block) => (block.type === 'text' ? [block.text] : []))
          .join('\n')
          .trim()
        if (!text) throw new AiError(502, 'הבוט לא החזיר תשובה. נסו שוב.')
        return { text, toolCalls }
      }
      messages.push({ role: 'assistant', content: response.content })
      const results: Anthropic.Beta.BetaToolResultBlockParam[] = await Promise.all(
        uses.map(async (use) => {
          const input = (use.input ?? {}) as Record<string, unknown>
          toolCalls.push({ name: use.name, input })
          const tool = byName.get(use.name)
          if (!tool) return { type: 'tool_result' as const, tool_use_id: use.id, content: `Unknown tool: ${use.name}`, is_error: true }
          try {
            return { type: 'tool_result' as const, tool_use_id: use.id, content: (await tool.run(input)) || '(no results)' }
          } catch (err) {
            return { type: 'tool_result' as const, tool_use_id: use.id, content: err instanceof Error ? err.message : 'Tool failed', is_error: true }
          }
        }),
      )
      messages.push({ role: 'user', content: results })
    }
    throw new AiError(502, 'הבוט לא סיים את התשובה. נסו שוב.')
  } catch (err) {
    translateError(err)
  }
}

/** Counts one AI request for the customer; throws when today's cap is used up. */
export async function useAiQuota(customerId: Types.ObjectId): Promise<void> {
  const usage = await AiUsage.findOneAndUpdate(
    { customerId, day: dayKey() },
    { $inc: { count: 1 } },
    { upsert: true, returnDocument: 'after' },
  )
  if (usage.count > env.AI_DAILY_LIMIT) {
    throw new AiError(429, 'הגעתם למכסת השיחות עם הבוטים להיום. מחר ממשיכים!')
  }
}

/** Sends an AiError as a JSON response; other errors go to the app's error handler. */
export function sendAiError(err: unknown, res: Response): boolean {
  if (err instanceof AiError) {
    res.status(err.status).json({ error: err.message })
    return true
  }
  return false
}
