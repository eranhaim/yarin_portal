import { z } from 'zod'
import type { CustomerDoc } from '../models/Customer.ts'
import { BusinessReport, getSetting, Lead, putSetting, type ClaimStatus, type RewardDeliveryDoc } from '../models/Game.ts'
import { levelState, type PlanDoc } from '../models/Plan.ts'
import { conditionLabel, conditionProgress, REWARDS, type RewardCondition, type RewardFacts } from './rules.ts'

// The prize catalog and who may get what (PDF task 65). Yarin edits the catalog; the first catalog is the old pyramid.
// A prize counts only checked facts: friends that the team marked as joined (and paid), and revenue that the team verified.

export const REWARD_CATEGORIES = ['program', 'business', 'digital', 'referral'] as const
export type RewardCategory = (typeof REWARD_CATEGORIES)[number]

const conditionSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('referrals'), value: z.number().int().min(1).max(100) }),
  z.object({ type: z.literal('revenue'), value: z.number().int().min(1000).max(10_000_000) }),
  z.object({ type: z.literal('levels'), value: z.number().int().min(1).max(50) }),
  z.object({ type: z.literal('allTasks') }),
])

export const rewardItemSchema = z.object({
  key: z.string().regex(/^[a-z0-9-]{2,40}$/, 'מזהה פרס לא תקין'),
  title: z.string().trim().min(2, 'לפרס חסר שם').max(80),
  description: z.string().trim().max(400).default(''),
  category: z.enum(REWARD_CATEGORIES),
  tier: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]),
  conditions: z.array(conditionSchema).min(1, 'לכל פרס צריך תנאי אחד לפחות').max(4),
  /** "any": one condition is enough. "all": every condition. */
  match: z.enum(['any', 'all']).default('any'),
  /** The team approves the prize before it is given (physical or expensive prizes). */
  approval: z.boolean().default(true),
  /** A digital prize: the customer gets this link when the prize opens (and is approved). */
  link: z.union([z.literal(''), z.url().max(500)]).default(''),
  active: z.boolean().default(true),
})
export type RewardItem = z.infer<typeof rewardItemSchema>

export const rewardCatalogSchema = z
  .array(rewardItemSchema)
  .min(1, 'בקטלוג צריך פרס אחד לפחות')
  .max(40)
  .refine((list) => new Set(list.map((r) => r.key)).size === list.length, 'שני פרסים עם אותו מזהה')

const DEFAULT_CATEGORY: Record<string, RewardCategory> = {
  airpods: 'referral',
  headphones: 'program',
  lighting: 'referral',
  camera: 'business',
  photoshoot: 'program',
  vacation: 'business',
}

/** The first catalog: the prizes and conditions that customers already know. All of them are physical, so all need approval. */
export const DEFAULT_CATALOG: RewardItem[] = REWARDS.map((r) => ({
  key: r.key,
  title: r.title,
  description: '',
  category: DEFAULT_CATEGORY[r.key] ?? 'program',
  tier: r.tier,
  conditions: r.conditions,
  match: 'any',
  approval: true,
  link: '',
  active: true,
}))

const CATALOG_KEY = 'rewardCatalog'

export async function rewardCatalog(): Promise<RewardItem[]> {
  const saved = rewardCatalogSchema.safeParse(await getSetting<unknown>(CATALOG_KEY, null))
  return saved.success ? saved.data : DEFAULT_CATALOG
}

export async function saveRewardCatalog(catalog: RewardItem[]): Promise<void> {
  await putSetting(CATALOG_KEY, catalog)
}

/** The facts with their sources. "reportedRevenue" is the best month as typed; only "bestRevenue" (verified) counts. */
export type PrizeFacts = RewardFacts & { reportedRevenue: number }

type ReportLike = { amount: number; verifiedAt?: Date | null }

export function prizeFactsOf(customer: CustomerDoc, plan: PlanDoc | null, joined: number, reports: ReportLike[]): PrizeFacts {
  const levels = plan ? levelState(plan, customer) : null
  return {
    referrals: joined,
    bestRevenue: reports.reduce((max, r) => (r.verifiedAt ? Math.max(max, r.amount) : max), 0),
    reportedRevenue: reports.reduce((max, r) => Math.max(max, r.amount), 0),
    levelsDone: levels ? levels.chapters.filter((c) => c.state === 'completed').length : 0,
    allTasksDone: Boolean(levels?.finished),
  }
}

/** The facts of many customers at once, for the team's approval list. */
export async function prizeFactsFor(customers: CustomerDoc[], plans: Map<string, PlanDoc>): Promise<Map<string, PrizeFacts>> {
  const ids = customers.map((c) => c._id)
  const [joined, reports] = await Promise.all([
    Lead.aggregate<{ _id: string; n: number }>([
      { $match: { referrerId: { $in: ids }, status: 'joined' } },
      { $group: { _id: { $toString: '$referrerId' }, n: { $sum: 1 } } },
    ]),
    BusinessReport.find({ customerId: { $in: ids } }, { customerId: 1, amount: 1, verifiedAt: 1 }),
  ])
  const joinedOf = new Map(joined.map((j) => [j._id, j.n]))
  const reportsOf = new Map<string, ReportLike[]>()
  for (const r of reports) {
    const key = r.customerId.toString()
    reportsOf.set(key, [...(reportsOf.get(key) ?? []), r])
  }
  return new Map(
    customers.map((c) => {
      const id = c.id as string
      const plan = c.planId ? (plans.get(c.planId.toString()) ?? null) : null
      return [id, prizeFactsOf(c, plan, joinedOf.get(id) ?? 0, reportsOf.get(id) ?? [])]
    }),
  )
}

/** Where one prize is for one customer. "pending": open and waiting for the team. "approved": ready to give. */
export type PrizeState = 'locked' | 'pending' | ClaimStatus

export type PrizeStatus = { item: RewardItem; progress: number; unlocked: boolean; state: PrizeState; record: RewardDeliveryDoc | null }

export function prizeProgress(item: RewardItem, facts: RewardFacts): number {
  const each = item.conditions.map((c: RewardCondition) => conditionProgress(c, facts))
  return item.match === 'all' ? Math.min(...each) : Math.max(...each)
}

/** Every prize of the catalog for one customer. A hidden prize still shows when the team already decided on it. */
export function prizeStatuses(catalog: RewardItem[], facts: RewardFacts, records: RewardDeliveryDoc[]): PrizeStatus[] {
  const byKey = new Map(records.map((r) => [r.rewardKey, r]))
  return catalog.flatMap((item) => {
    const record = byKey.get(item.key) ?? null
    if (!item.active && !record) return []
    const progress = prizeProgress(item, facts)
    const unlocked = progress >= 1
    const state: PrizeState = record ? ((record.status ?? 'delivered') as ClaimStatus) : !unlocked ? 'locked' : item.approval ? 'pending' : 'approved'
    return [{ item, progress, unlocked, state, record }]
  })
}

export const conditionLabels = (item: RewardItem) => item.conditions.map(conditionLabel)

/** The customer's view of a prize. The link of a digital prize shows only once the prize is theirs. */
export function prizeView(p: PrizeStatus) {
  const given = p.state === 'approved' || p.state === 'delivered'
  return {
    key: p.item.key,
    title: p.item.title,
    description: p.item.description,
    category: p.item.category,
    tier: p.item.tier,
    conditions: conditionLabels(p.item),
    match: p.item.match,
    progress: p.progress,
    unlocked: p.unlocked,
    state: p.state,
    delivered: p.state === 'delivered',
    link: given ? p.item.link : '',
    reason: p.state === 'rejected' ? (p.record?.reason ?? '') : '',
    usesRevenue: p.item.conditions.some((c) => c.type === 'revenue'),
  }
}
