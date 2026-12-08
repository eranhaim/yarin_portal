import type { BoostLimits, BoostStatus, BoostTier } from './types'

// The words and the math of the boost analysis (Yarin, 7 Dec), for the customer's page and the team's panel.

export const BOOST_STATUS_LABEL: Record<BoostStatus, string> = { active: 'פעילה', test: 'טסט', stopped: 'נעצרה', check: 'לבדיקה' }
export const TIER_LABEL: Record<BoostTier, string> = { good: 'טוב', fair: 'סביר', high: 'יקר, כדאי לבדוק' }

/** ₪ a follower with agorot: "₪5.43". */
export const perFollower = (cost: number) => `₪${cost.toLocaleString('he-IL', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

/** The limit a price of a follower falls in; null when there is no price. */
export const tierOf = (cost: number | null, limits: BoostLimits): BoostTier | null => (cost === null ? null : cost <= limits.good ? 'good' : cost <= limits.fair ? 'fair' : 'high')
