import type { NextFunction, Request, Response } from 'express'
import { Types } from 'mongoose'
import { withAiUsage, type AiCallUsage } from '../ai/claude.ts'
import { env } from '../env.ts'
import { israelDay } from '../game/crm.ts'
import type { CustomerDoc } from '../models/Customer.ts'
import { getSetting, putSetting } from '../models/Game.ts'
import { deleteModelingMonths, ModelingCall, ModelingMonth, type ModelingCallKind } from '../models/ModelingUsage.ts'

// The use of "דוגמנות סרטון" (Stage 3 of the plan): the monthly limit of analyses for a customer, and the cost of
// every request to the model, for the team's cost view. The modeling routes stay as they are: one middleware
// (modelingGate) stands in front of them, checks the limit, counts an analysis that started, and listens to the
// requests to the model that the route starts (also the background job).

// ---------- The monthly limit ----------

export const MODELING_MONTHLY = { default: 30, min: 0, max: 500 } as const
const KEY = 'modeling-limits'

/** The limit for everyone, and a different limit for single customers (by customer id). */
export type ModelingLimits = { monthly: number; overrides: Record<string, number> }

const validLimit = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n >= MODELING_MONTHLY.min && n <= MODELING_MONTHLY.max

let cache: { at: number; value: ModelingLimits } | null = null

export async function modelingLimits(): Promise<ModelingLimits> {
  if (cache && Date.now() - cache.at < 30_000) return cache.value
  const saved = await getSetting<Partial<ModelingLimits> | null>(KEY, null)
  const overrides: Record<string, number> = {}
  for (const [id, n] of Object.entries(saved?.overrides ?? {})) if (/^[0-9a-f]{24}$/i.test(id) && validLimit(n)) overrides[id] = n
  cache = { at: Date.now(), value: { monthly: validLimit(saved?.monthly) ? saved.monthly : MODELING_MONTHLY.default, overrides } }
  return cache.value
}

async function saveLimits(value: ModelingLimits): Promise<void> {
  await putSetting(KEY, value)
  cache = null
}

export async function setMonthlyLimit(monthly: number): Promise<void> {
  const now = await modelingLimits()
  await saveLimits({ monthly, overrides: now.overrides })
}

/** A limit for one customer; null takes the customer back to the limit of everyone. */
export async function setCustomerLimit(customerId: string, monthly: number | null): Promise<void> {
  const now = await modelingLimits()
  const overrides = { ...now.overrides }
  if (monthly === null) delete overrides[customerId]
  else overrides[customerId] = monthly
  await saveLimits({ monthly: now.monthly, overrides })
}

/** A deleted customer: their monthly counts and their own limit go (the cost lines stay, without a name). */
export async function forgetModelingUse(customerId: string): Promise<void> {
  await deleteModelingMonths(new Types.ObjectId(customerId))
  if ((await modelingLimits()).overrides[customerId] !== undefined) await setCustomerLimit(customerId, null)
}

/** The month in Israel time (YYYY-MM): the limit starts again on the 1st. */
export const monthKey = (now = new Date()) => israelDay(now).slice(0, 7)

/** The first day of the month after `month` (YYYY-MM-DD). */
export function nextMonthStart(month: string): string {
  const [y, m] = month.split('-').map(Number) as [number, number]
  return m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`
}

export type ModelingUsageView = { month: string; used: number; limit: number; left: number; resetsOn: string }

/** How many analyses the customer started this month, and how many are left. Reads only. */
export async function monthUsage(customerId: Types.ObjectId): Promise<ModelingUsageView> {
  const month = monthKey()
  const [limits, line] = await Promise.all([modelingLimits(), ModelingMonth.findOne({ customerId, month }, { count: 1 }).lean()])
  const limit = limits.overrides[customerId.toString()] ?? limits.monthly
  const used = line?.count ?? 0
  return { month, used, limit, left: Math.max(0, limit - used), resetsOn: nextMonthStart(month) }
}

export const monthlyLimitMessage = (limit: number) =>
  limit > 0
    ? `הגעתם למכסת הניתוחים החודשית (${limit === 1 ? 'ניתוח אחד' : `${limit} ניתוחים`}). המכסה מתחדשת ב־1 בחודש.`
    : 'הדוגמנות סגורה בחשבון שלכם כרגע. פנו לצוות כדי לפתוח אותה.'

async function countAnalysis(customerId: Types.ObjectId): Promise<void> {
  await ModelingMonth.updateOne({ customerId, month: monthKey() }, { $inc: { count: 1 } }, { upsert: true })
}

// ---------- The estimated cost ----------

/** List prices in USD for a million tokens. An estimate: the real bill can differ (discounts, long prompts, batches). */
type Price = { input: number; output: number; cacheRead: number; cacheWrite: number }
const PRICES: Record<string, Price> = {
  'claude-fable-5-2': { input: 8, output: 40, cacheRead: 0.2, cacheWrite: 10 },
  'claude-fable-5-1': { input: 10, output: 50, cacheRead: 0.25, cacheWrite: 12.5 },
  'claude-fable-5': { input: 10, output: 50, cacheRead: 1, cacheWrite: 12.5 },
  'claude-opus-5-5': { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
  'claude-opus-5': { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 },
  'claude-opus-4-8': { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 },
  'claude-sonnet-5-5': { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  'claude-sonnet-5': { input: 2, output: 10, cacheRead: 0.2, cacheWrite: 2.5 },
  'claude-haiku-5-5': { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },
}
/** The longest names first, so "claude-opus-5-5-2026…" does not take the price of "claude-opus-5". */
const PRICED = Object.keys(PRICES).sort((a, b) => b.length - a.length)

const priceOf = (model: string): Price | null => {
  const name = PRICED.find((known) => model === known || model.startsWith(`${known}-`))
  return name ? PRICES[name]! : null
}

/** The estimated price of one request (USD). A model without a known price takes the price of the default model. */
export function estimateCost(usage: AiCallUsage): { costUsd: number; priced: boolean } {
  const known = priceOf(usage.model)
  const price = known ?? priceOf(env.AI_MODEL) ?? PRICES['claude-opus-5-5']!
  const usd = (usage.inputTokens * price.input + usage.outputTokens * price.output + usage.cacheReadTokens * price.cacheRead + usage.cacheWriteTokens * price.cacheWrite) / 1_000_000
  return { costUsd: Math.round(usd * 1_000_000) / 1_000_000, priced: known !== null }
}

async function recordCall(customerId: Types.ObjectId, kind: ModelingCallKind, usage: AiCallUsage): Promise<void> {
  try {
    await ModelingCall.create({ customerId, month: monthKey(), kind, ...usage, ...estimateCost(usage) })
  } catch (err) {
    // The cost line never breaks a modeling.
    console.warn('Could not save a modeling cost line:', err)
  }
}

// ---------- The gate in front of the modeling routes ----------

const ID = '[0-9a-f]{24}'
const START = new RegExp(`^/${ID}/start/?$`, 'i')
const RETRY = new RegExp(`^/${ID}/retry/?$`, 'i')

/**
 * Stands in front of "/modeling" (mounted with that path, so `req.path` is what comes after it).
 * - A new analysis (the create request, and the start of an uploaded video) needs room in the monthly limit.
 * - An analysis that really started (the route answered 202) counts in the month. A second try of a failed
 *   analysis does not count again.
 * - Every request to the model that the route starts is saved as a cost line.
 */
export async function modelingGate(req: Request, res: Response, next: NextFunction): Promise<void> {
  const customer = res.locals.customer as CustomerDoc | undefined
  // Reads start no work and cost nothing.
  if (!customer || req.method !== 'POST') {
    next()
    return
  }
  const starts = req.path === '/' || START.test(req.path)
  const kind: ModelingCallKind = starts ? 'analysis' : RETRY.test(req.path) ? 'retry' : 'other'
  if (starts) {
    const usage = await monthUsage(customer._id)
    if (usage.left <= 0) {
      res.status(429).json({ error: monthlyLimitMessage(usage.limit), code: 'modelingMonth', usage })
      return
    }
    res.on('finish', () => {
      if (res.statusCode === 202) void countAnalysis(customer._id).catch((err) => console.warn('Could not count a modeling:', err))
    })
  }
  withAiUsage((usage) => void recordCall(customer._id, kind, usage), next)
}
