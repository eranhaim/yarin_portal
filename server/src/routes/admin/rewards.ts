import { Router } from 'express'
import { isValidObjectId } from 'mongoose'
import { z } from 'zod'
import { adminOf } from '../../auth/admin.ts'
import {
  conditionLabels,
  prizeFactsFor,
  prizeProgress,
  prizeStatuses,
  REWARD_CATEGORIES,
  rewardCatalog,
  rewardCatalogSchema,
  saveRewardCatalog,
  type PrizeFacts,
  type PrizeStatus,
  type RewardItem,
} from '../../game/rewards.ts'
import { parseBody } from '../../http.ts'
import { logAction } from '../../models/ActionLog.ts'
import { Customer, type CustomerDoc } from '../../models/Customer.ts'
import { RewardDelivery, type RewardDeliveryDoc } from '../../models/Game.ts'
import { Plan, type PlanDoc } from '../../models/Plan.ts'

// Prize management (PDF task 65): the catalog that Yarin edits, and the team's decisions.
// A prize that needs approval waits in "pending" until a team member approves or refuses it; then the delivery is tracked.
// The customer sees each decision in the app (no WhatsApp message for now).
export const adminRewardsRouter = Router()

async function plansOf(customers: CustomerDoc[]): Promise<Map<string, PlanDoc>> {
  const ids = [...new Set(customers.flatMap((c) => (c.planId ? [c.planId.toString()] : [])))]
  const plans = ids.length ? await Plan.find({ _id: { $in: ids } }) : []
  return new Map(plans.map((p) => [p.id as string, p]))
}

function recordView(r: RewardDeliveryDoc | null) {
  if (!r) return null
  return {
    status: r.status ?? 'delivered',
    approvedAt: r.approvedAt,
    approvedBy: r.approvedBy,
    deliveredAt: r.deliveredAt,
    deliveredBy: r.deliveredBy,
    rejectedAt: r.rejectedAt,
    rejectedBy: r.rejectedBy,
    reason: r.reason,
    at: r.updatedAt,
  }
}

function claimRow(customer: CustomerDoc, p: PrizeStatus, facts: PrizeFacts) {
  return {
    customer: { id: customer.id as string, name: customer.name },
    key: p.item.key,
    title: p.item.title,
    category: p.item.category,
    tier: p.item.tier,
    conditions: conditionLabels(p.item),
    match: p.item.match,
    state: p.state,
    progress: p.progress,
    unlocked: p.unlocked,
    /** A digital prize with a link is given by the link; the rest need a real delivery. */
    needsDelivery: !p.item.link,
    facts: { referrals: facts.referrals, verifiedRevenue: facts.bestRevenue, reportedRevenue: facts.reportedRevenue, levelsDone: facts.levelsDone },
    record: recordView(p.record),
  }
}

/** Every customer's prizes that are not locked, and the revenue that waits for a check before it opens a prize. */
async function claimBoard() {
  const [catalog, customers, records] = await Promise.all([rewardCatalog(), Customer.find(), RewardDelivery.find().sort({ updatedAt: -1 })])
  const facts = await prizeFactsFor(customers, await plansOf(customers))
  const recordsOf = new Map<string, RewardDeliveryDoc[]>()
  for (const r of records) {
    const key = r.customerId.toString()
    recordsOf.set(key, [...(recordsOf.get(key) ?? []), r])
  }
  const rows: ReturnType<typeof claimRow>[] = []
  const toVerify: { customer: { id: string; name: string }; key: string; title: string; reported: number; verified: number }[] = []
  for (const customer of customers) {
    const f = facts.get(customer.id as string)
    if (!f) continue
    for (const p of prizeStatuses(catalog, f, recordsOf.get(customer.id as string) ?? [])) {
      if (p.state !== 'locked') rows.push(claimRow(customer, p, f))
      // The typed revenue would open this prize, but it is not verified yet: the team checks the report first.
      else if (f.reportedRevenue > f.bestRevenue && prizeProgress(p.item, { ...f, bestRevenue: f.reportedRevenue }) >= 1) {
        toVerify.push({ customer: { id: customer.id as string, name: customer.name }, key: p.item.key, title: p.item.title, reported: f.reportedRevenue, verified: f.bestRevenue })
      }
    }
  }
  // Decisions on prizes that left the catalog stay in the history, by the name they had.
  const inCatalog = new Set(catalog.map((c) => c.key))
  const names = new Map(customers.map((c) => [c.id as string, c.name]))
  const orphans = records
    .filter((r) => !inCatalog.has(r.rewardKey) && names.has(r.customerId.toString()))
    .map((r) => ({ customer: { id: r.customerId.toString(), name: names.get(r.customerId.toString())! }, key: r.rewardKey, title: r.title || r.rewardKey, record: recordView(r) }))
  return { rows, toVerify, orphans }
}

/** How many prizes wait for the team's approval (for the badge in the menu). */
export async function pendingPrizes(): Promise<number> {
  const { rows } = await claimBoard()
  return rows.filter((r) => r.state === 'pending').length
}

adminRewardsRouter.get('/rewards/claims', async (_req, res) => {
  const { rows, toVerify, orphans } = await claimBoard()
  const byTime = (a: ReturnType<typeof claimRow>, b: ReturnType<typeof claimRow>) =>
    new Date(b.record?.at ?? 0).getTime() - new Date(a.record?.at ?? 0).getTime()
  res.json({
    pending: rows.filter((r) => r.state === 'pending').sort((a, b) => b.tier - a.tier || a.customer.name.localeCompare(b.customer.name, 'he')),
    approved: rows.filter((r) => r.state === 'approved').sort(byTime),
    done: rows
      .filter((r) => r.state === 'delivered' || r.state === 'rejected')
      .sort(byTime)
      .slice(0, 200),
    orphans,
    toVerify,
  })
})

const actionSchema = z.object({
  action: z.enum(['approve', 'reject', 'deliver', 'reset']),
  reason: z.string().trim().max(400).optional(),
})

const ACTION_TEXT = { approve: 'אישור פרס', reject: 'דחיית פרס', deliver: 'מסירת פרס', reset: 'ביטול ההחלטה על פרס' } as const

adminRewardsRouter.post('/rewards/claims/:customerId/:key', async (req, res) => {
  const body = parseBody(actionSchema, req, res)
  if (!body) return
  const customer = isValidObjectId(req.params.customerId) ? await Customer.findById(req.params.customerId) : null
  const catalog = await rewardCatalog()
  const item = catalog.find((c) => c.key === req.params.key)
  const record = customer ? await RewardDelivery.findOne({ customerId: customer._id, rewardKey: req.params.key }) : null
  if (!customer || (!item && !record)) {
    res.status(404).json({ error: 'הפרס לא נמצא' })
    return
  }
  const admin = adminOf(res)
  const now = new Date()

  if (body.action === 'reset') {
    // Nothing to undo (a prize that opened without an approval): no change, no line in the log.
    if (!record) {
      res.json({ ok: true })
      return
    }
    await record.deleteOne()
  } else {
    if (!item) {
      res.status(404).json({ error: 'הפרס כבר לא בקטלוג' })
      return
    }
    const facts = (await prizeFactsFor([customer], await plansOf([customer]))).get(customer.id as string)!
    const [status] = prizeStatuses([{ ...item, active: true }], facts, record ? [record] : [])
    const state = status!.state
    const doc = record ?? new RewardDelivery({ customerId: customer._id, rewardKey: item.key })
    doc.title = item.title
    doc.customerSeenAt = null
    if (body.action === 'reject') {
      if (!body.reason || body.reason.length < 2) {
        res.status(400).json({ error: 'כתבו סיבה קצרה. הלקוח יראה אותה.' })
        return
      }
      if (state === 'delivered') {
        res.status(409).json({ error: 'הפרס כבר נמסר. בטלו את המסירה קודם.' })
        return
      }
      Object.assign(doc, { status: 'rejected', rejectedAt: now, rejectedBy: admin.name, reason: body.reason })
    } else {
      // A prize opens only from checked facts. The team cannot approve a prize that the customer did not reach.
      const reached = status!.unlocked || state === 'approved' || state === 'delivered'
      if (!reached) {
        res.status(409).json({ error: 'הלקוח עדיין לא עומד בתנאי הפרס (חברים שהצטרפו ושילמו, או הכנסה מאומתת).' })
        return
      }
      if (body.action === 'approve') {
        if (state === 'delivered') {
          res.status(409).json({ error: 'הפרס כבר נמסר.' })
          return
        }
        Object.assign(doc, { status: 'approved', approvedAt: now, approvedBy: admin.name, reason: '', rejectedAt: null, rejectedBy: '' })
      } else {
        if (!doc.approvedAt) Object.assign(doc, { approvedAt: now, approvedBy: admin.name })
        Object.assign(doc, { status: 'delivered', deliveredAt: now, deliveredBy: admin.name, reason: '', rejectedAt: null, rejectedBy: '' })
      }
    }
    await doc.save()
  }

  const title = item?.title ?? record?.title ?? req.params.key
  await logAction({
    kind: 'rewardDecision',
    actor: admin.name,
    actorId: admin.id,
    customerId: customer._id,
    to: customer.name,
    text: `${ACTION_TEXT[body.action]}: ${title}${body.action === 'reject' && body.reason ? ` (${body.reason})` : ''}`,
    result: 'done',
  })
  res.json({ ok: true })
})

// ---------- The catalog ----------

adminRewardsRouter.get('/rewards/catalog', async (_req, res) => {
  const [catalog, used] = await Promise.all([
    rewardCatalog(),
    RewardDelivery.aggregate<{ _id: string; n: number }>([{ $group: { _id: '$rewardKey', n: { $sum: 1 } } }]),
  ])
  res.json({ catalog, categories: REWARD_CATEGORIES, used: Object.fromEntries(used.map((u) => [u._id, u.n])) })
})

adminRewardsRouter.put('/rewards/catalog', async (req, res) => {
  const body = parseBody(z.object({ catalog: rewardCatalogSchema }), req, res)
  if (!body) return
  const catalog: RewardItem[] = body.catalog
  await saveRewardCatalog(catalog)
  res.json({ catalog })
})
