import { model, Schema, type HydratedDocument, type InferSchemaType, type Types } from 'mongoose'
import { getSetting } from './Game.ts'

// The boost analysis (Yarin, 7 Dec: "ניתוח בוסטים"): the customer's table of paid boosts, in the portal in place of a
// Google Sheet. Each boost has its content, link, month, kind, days, the money spent and the followers it brought.
// The cost of a follower is spent / followers; with no followers or missing numbers there is no price, never a
// misleading one. The admins set the cost limits (good, fair, expensive) for the method. Every two weeks the customer
// checks the boosts and writes what they change and what they check next. Nothing is raised or stopped by itself:
// the status is the customer's own mark.

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/
const DAY = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/

export const BOOST_STATUSES = ['active', 'test', 'stopped', 'check'] as const
export type BoostStatus = (typeof BOOST_STATUSES)[number]
export const BOOST_KINDS = ['reel', 'story', 'post', 'carousel', 'video', 'other'] as const
export type BoostKind = (typeof BOOST_KINDS)[number]

export const MAX_BOOSTS = 500
export const MAX_BOOST_REVIEWS = 200
/** The most money one boost can hold: above it is a typo. */
export const MAX_BOOST_SPEND = 1_000_000
export const MAX_BOOST_FOLLOWERS = 10_000_000
/** Days between two checks of the boosts (Yarin: a check every two weeks). */
export const REVIEW_EVERY_DAYS = 14

const boostSchema = new Schema(
  {
    customerId: { type: Schema.Types.ObjectId, ref: 'Customer', required: true, index: true },
    /** The name of the content that was boosted. */
    name: { type: String, required: true, trim: true, maxlength: 120 },
    link: { type: String, trim: true, maxlength: 500, default: '' },
    month: { type: String, required: true, match: MONTH },
    kind: { type: String, enum: BOOST_KINDS, default: 'reel' },
    startOn: { type: String, match: DAY, default: null },
    endOn: { type: String, match: DAY, default: null },
    /** ₪ spent; null = not written yet. */
    spend: { type: Number, min: 0, max: MAX_BOOST_SPEND, default: null },
    /** Followers the boost brought; null = not known yet (0 is a real result). */
    followers: { type: Number, min: 0, max: MAX_BOOST_FOLLOWERS, default: null },
    status: { type: String, enum: BOOST_STATUSES, default: 'active' },
    /** The day the numbers were last read from the ads screen. */
    updatedOn: { type: String, match: DAY, default: null },
    note: { type: String, trim: true, maxlength: 300, default: '' },
  },
  { timestamps: true },
)
export type BoostDoc = HydratedDocument<InferSchemaType<typeof boostSchema>>
export const Boost = model('Boost', boostSchema)

/** One check of the boosts: the day, what the customer changes and what they check next. */
const boostReviewSchema = new Schema(
  {
    customerId: { type: Schema.Types.ObjectId, ref: 'Customer', required: true, index: true },
    on: { type: String, required: true, match: DAY },
    change: { type: String, trim: true, maxlength: 600, default: '' },
    next: { type: String, trim: true, maxlength: 600, default: '' },
  },
  { timestamps: true },
)
export type BoostReviewDoc = HydratedDocument<InferSchemaType<typeof boostReviewSchema>>
export const BoostReview = model('BoostReview', boostReviewSchema)

// ---------- The cost limits (set by the admins) ----------

/** Up to `good` ₪ a follower is good, up to `fair` is fair, above it is expensive and worth a check. */
export type BoostLimits = { good: number; fair: number }
export const BOOST_LIMITS_KEY = 'boost-limits'
/** A start for the admins to change: not a market number. */
export const DEFAULT_BOOST_LIMITS: BoostLimits = { good: 5, fair: 8 }
export const MAX_BOOST_LIMIT = 1000

export async function boostLimits(): Promise<BoostLimits> {
  const saved = await getSetting<Partial<BoostLimits> | null>(BOOST_LIMITS_KEY, null)
  const good = typeof saved?.good === 'number' && saved.good > 0 ? saved.good : DEFAULT_BOOST_LIMITS.good
  const fair = typeof saved?.fair === 'number' && saved.fair >= good ? saved.fair : Math.max(good, DEFAULT_BOOST_LIMITS.fair)
  return { good, fair }
}

// ---------- The numbers ----------

/** ₪ a follower, or null when there is nothing honest to show (no money written, no followers known, or none came). */
export function costPerFollower(spend: number | null | undefined, followers: number | null | undefined): number | null {
  if (spend == null || followers == null || followers <= 0) return null
  return Math.round((spend / followers) * 100) / 100
}

export type BoostTier = 'good' | 'fair' | 'high'
export function boostTier(cost: number | null, limits: BoostLimits): BoostTier | null {
  if (cost === null) return null
  return cost <= limits.good ? 'good' : cost <= limits.fair ? 'fair' : 'high'
}

type Numbers = { spend?: number | null; followers?: number | null; status?: string | null }

/**
 * The summary: all the money written, all the followers written, and the weighted cost of a follower. The weighted
 * cost counts only boosts that have both numbers (0 followers counts: money that brought none), so a boost with no
 * followers written yet does not make the price look cheap or dear.
 */
export function boostSummary(boosts: Numbers[]) {
  const spend = boosts.reduce((sum, b) => sum + (b.spend ?? 0), 0)
  const followers = boosts.reduce((sum, b) => sum + (b.followers ?? 0), 0)
  const both = boosts.filter((b) => b.spend != null && b.followers != null)
  const bothSpend = both.reduce((sum, b) => sum + b.spend!, 0)
  const bothFollowers = both.reduce((sum, b) => sum + b.followers!, 0)
  return {
    count: boosts.length,
    spend: Math.round(spend * 100) / 100,
    followers,
    average: costPerFollower(bothSpend, bothFollowers),
    /** Boosts left out of the average: a number is missing. */
    missing: boosts.length - both.length,
    byStatus: Object.fromEntries(BOOST_STATUSES.map((s) => [s, boosts.filter((b) => (b.status ?? 'active') === s).length])) as Record<BoostStatus, number>,
  }
}

export function toBoostView(b: BoostDoc, limits: BoostLimits) {
  const cost = costPerFollower(b.spend, b.followers)
  return {
    id: String(b._id),
    name: b.name,
    link: b.link ?? '',
    month: b.month,
    kind: (b.kind ?? 'other') as BoostKind,
    startOn: b.startOn ?? null,
    endOn: b.endOn ?? null,
    spend: b.spend ?? null,
    followers: b.followers ?? null,
    status: (b.status ?? 'active') as BoostStatus,
    updatedOn: b.updatedOn ?? null,
    note: b.note ?? '',
    cost,
    tier: boostTier(cost, limits),
  }
}

export function toBoostReviewView(r: BoostReviewDoc) {
  return { id: String(r._id), on: r.on, change: r.change ?? '', next: r.next ?? '' }
}

/** The day the next check is due: two weeks after the last check, or today when boosts run and none was done. */
export function nextReviewOn(lastOn: string | null, today: string, hasBoosts: boolean): string | null {
  if (!hasBoosts) return null
  if (!lastOn) return today
  const d = new Date(`${lastOn}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + REVIEW_EVERY_DAYS)
  return d.toISOString().slice(0, 10)
}

export async function deleteBoosts(customerId: Types.ObjectId): Promise<void> {
  await Promise.all([Boost.deleteMany({ customerId }), BoostReview.deleteMany({ customerId })])
}
