import { Router } from 'express'
import { isValidObjectId, type Types } from 'mongoose'
import { z } from 'zod'
import { monthKey } from '../../content/modelingUsage.ts'
import { callSummary, callView, CATEGORY_LABELS, GUIDE_LIMITS, itemView, researchGuide, saveResearchGuide, tidyGuide } from '../../content/research.ts'
import { parseBody } from '../../http.ts'
import { Customer } from '../../models/Customer.ts'
import { AvatarItem, AvatarState, RESEARCH_CATEGORIES, ResearchAiCall, ResearchCall, ResearchMonth } from '../../models/Research.ts'

// "אווטאר ומחקר" for the team (Yarin's list of 12/10, items 3 and 4):
// - the guide that the customers see next to every category of the avatar (questions to ask, why, what we look
//   for), the texts that help to get calls, the number of calls that checks an avatar, and the monthly limit;
// - what the AI readings of calls cost in a month (an estimate from list prices, never a bill);
// - the calls of one customer, for the mentor who prepares a meeting. A call can hold what a third person said,
//   so it opens only here, for a signed-in admin, and never in a list.
export const adminResearchRouter = Router()

const categoryGuide = z.object({
  questions: z.array(z.string().trim().max(GUIDE_LIMITS.question, `שאלה: עד ${GUIDE_LIMITS.question} תווים`)).max(GUIDE_LIMITS.questions, `עד ${GUIDE_LIMITS.questions} שאלות לקטגוריה`),
  why: z.string().trim().max(GUIDE_LIMITS.text, `עד ${GUIDE_LIMITS.text} תווים`),
  lookFor: z.string().trim().max(GUIDE_LIMITS.text, `עד ${GUIDE_LIMITS.text} תווים`),
})
const guideSchema = z.object({
  categories: z.object(Object.fromEntries(RESEARCH_CATEGORIES.map((c) => [c, categoryGuide])) as Record<(typeof RESEARCH_CATEGORIES)[number], typeof categoryGuide>),
  outreach: z.object({
    who: z.string().trim().max(GUIDE_LIMITS.outreach, `עד ${GUIDE_LIMITS.outreach} תווים`),
    message: z.string().trim().max(GUIDE_LIMITS.outreach, `עד ${GUIDE_LIMITS.outreach} תווים`),
    followUp: z.string().trim().max(GUIDE_LIMITS.outreach, `עד ${GUIDE_LIMITS.outreach} תווים`),
  }),
  targetCalls: z.number().int().min(GUIDE_LIMITS.targetMin).max(GUIDE_LIMITS.targetMax),
  monthly: z.number().int().min(GUIDE_LIMITS.monthlyMin).max(GUIDE_LIMITS.monthlyMax),
})

const labels = () => RESEARCH_CATEGORIES.map((key) => ({ key, label: CATEGORY_LABELS[key] }))

adminResearchRouter.get('/research-guide', async (_req, res) => {
  res.json({ guide: await researchGuide(), categories: labels(), limits: GUIDE_LIMITS })
})

adminResearchRouter.put('/research-guide', async (req, res) => {
  const body = parseBody(guideSchema, req, res)
  if (!body) return
  res.json({ guide: await saveResearchGuide(tidyGuide(body)), categories: labels(), limits: GUIDE_LIMITS })
})

// ---------- The use of a month ----------

const money = (usd: number) => Math.round(usd * 10_000) / 10_000

adminResearchRouter.get('/research-usage', async (req, res) => {
  const parsed = z.object({ month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).optional() }).safeParse(req.query)
  if (!parsed.success) {
    res.status(400).json({ error: 'חודש לא תקין' })
    return
  }
  const month = parsed.data.month ?? monthKey()
  const [guide, customers, costs, counts, calls] = await Promise.all([
    researchGuide(),
    Customer.find({}, { name: 1 }).lean(),
    ResearchAiCall.aggregate<{ _id: Types.ObjectId; requests: number; costUsd: number; tokens: number; unpriced: number }>([
      { $match: { month } },
      { $group: { _id: '$customerId', requests: { $sum: 1 }, costUsd: { $sum: '$costUsd' }, tokens: { $sum: { $add: ['$inputTokens', '$outputTokens', '$cacheReadTokens', '$cacheWriteTokens'] } }, unpriced: { $sum: { $cond: ['$priced', 0, 1] } } } },
    ]),
    ResearchMonth.find({ month }, { customerId: 1, count: 1 }).lean(),
    ResearchCall.aggregate<{ _id: Types.ObjectId; calls: number; seconds: number }>([{ $match: { status: { $ne: 'uploading' } } }, { $group: { _id: '$customerId', calls: { $sum: 1 }, seconds: { $sum: '$seconds' } } }]),
  ])
  const nameOf = new Map(customers.map((c) => [c._id.toString(), c.name]))
  const costOf = new Map(costs.map((c) => [c._id.toString(), c]))
  const countOf = new Map(counts.map((c) => [c.customerId.toString(), c.count]))
  const callsOf = new Map(calls.map((c) => [c._id.toString(), c]))
  const ids = new Set([...costOf.keys(), ...countOf.keys(), ...callsOf.keys()])
  // Only names: no phone, email or chat id leaves here.
  const rows = [...ids]
    .map((id) => ({
      customerId: nameOf.has(id) ? id : null,
      name: nameOf.get(id) ?? 'לקוח שנמחק',
      calls: callsOf.get(id)?.calls ?? 0,
      minutes: Math.round((callsOf.get(id)?.seconds ?? 0) / 60),
      readings: countOf.get(id) ?? 0,
      requests: costOf.get(id)?.requests ?? 0,
      tokens: costOf.get(id)?.tokens ?? 0,
      costUsd: money(costOf.get(id)?.costUsd ?? 0),
    }))
    .sort((a, b) => b.costUsd - a.costUsd || b.readings - a.readings || b.calls - a.calls || a.name.localeCompare(b.name, 'he'))
  res.json({
    month,
    limit: guide.monthly,
    rows,
    total: { readings: rows.reduce((n, r) => n + r.readings, 0), costUsd: money(rows.reduce((n, r) => n + r.costUsd, 0)), unpriced: costs.reduce((n, c) => n + c.unpriced, 0) },
  })
})

// ---------- The calls of one customer ----------

adminResearchRouter.get('/customers/:id/research', async (req, res) => {
  const customer = isValidObjectId(req.params.id) ? await Customer.findById(req.params.id).select('name') : null
  if (!customer) {
    res.status(404).json({ error: 'הלקוח לא נמצא' })
    return
  }
  const [calls, items, state, guide] = await Promise.all([
    ResearchCall.find({ customerId: customer._id, status: { $ne: 'uploading' } })
      .sort({ on: -1, createdAt: -1 })
      .limit(200)
      .select('-transcript'),
    AvatarItem.find({ customerId: customer._id }).sort({ createdAt: 1 }).limit(600),
    AvatarState.findOne({ customerId: customer._id }).lean(),
    researchGuide(),
  ])
  const research = calls.filter((c) => c.kind === 'research' && c.status === 'ready').length
  res.json({
    name: customer.name,
    calls: calls.map(callSummary),
    items: items.map(itemView),
    categories: labels(),
    state: { hypothesis: Boolean(state?.hypothesis), since: state?.hypothesisAt ?? null, target: guide.targetCalls, calls: research, validated: research >= guide.targetCalls },
  })
})

adminResearchRouter.get('/customers/:id/research/calls/:callId', async (req, res) => {
  const ok = isValidObjectId(req.params.id) && isValidObjectId(req.params.callId)
  const call = ok ? await ResearchCall.findOne({ _id: req.params.callId, customerId: req.params.id }) : null
  if (!call) {
    res.status(404).json({ error: 'השיחה לא נמצאה' })
    return
  }
  res.json({ call: await callView(call) })
})
