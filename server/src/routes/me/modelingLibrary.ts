import { Router } from 'express'
import { isValidObjectId, type QueryFilter, type Types } from 'mongoose'
import { z } from 'zod'
import { aiWorks } from '../../ai/claude.ts'
import { modelingSummary } from '../../ai/modeling.ts'
import { monthUsage } from '../../content/modelingUsage.ts'
import { parseBody } from '../../http.ts'
import { ContentItem } from '../../models/Content.ts'
import { Modeling, VIDEO_TYPES, VISUAL_CONCEPTS, type ModelingDoc, type VideoType, type VisualConcept } from '../../models/Modeling.ts'
import { customerOf } from './shared.ts'

// The customer's modeling library (Stage 3): every saved analysis of the signed-in customer, with search and
// filters, the favorites, and what is left of the monthly limit. Every query here carries the customer's own id;
// the reads write nothing (so they also work in the team's "view as the customer").
export const modelingLibraryRouter = Router()

const DAY = 86_400_000
/** A job that did not move in this time was cut (the same time as the modeling page uses). */
const STALE_MS = 20 * 60_000
const PERIOD_DAYS = { week: 7, month: 30, quarter: 90 } as const

const listSchema = z.object({
  q: z.string().trim().max(80).default(''),
  type: z.enum(VIDEO_TYPES).optional(),
  visual: z.enum(VISUAL_CONCEPTS).optional(),
  source: z.enum(['video', 'text']).optional(),
  /** saved = became a content card; open = ready and not on the board yet. */
  state: z.enum(['all', 'saved', 'open', 'failed', 'running']).default('all'),
  period: z.enum(['all', 'week', 'month', 'quarter']).default('all'),
  fav: z.enum(['0', '1']).default('0'),
  /** The time of the last row of the page before (ISO), for "show more". */
  before: z.iso.datetime().optional(),
  limit: z.coerce.number().int().min(1).max(60).default(30),
})

const escapeRe = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

type Filter = QueryFilter<ModelingDoc>

const row = (m: ModelingDoc, cards: Set<string>) => {
  const summary = modelingSummary(m)
  const contentId = m.contentId && cards.has(m.contentId.toString()) ? m.contentId.toString() : null
  return {
    id: summary.id,
    status: summary.status,
    title: summary.title,
    topic: m.topic,
    source: m.source as 'video' | 'text',
    type: (m.analysis?.type ?? null) as VideoType | null,
    visual: (m.analysis?.visual ?? null) as VisualConcept | null,
    summary: m.analysis?.summary ?? '',
    hook: m.script?.hook ?? '',
    /** The content card made from it (null when there is none, or when the card was deleted). */
    contentId,
    saved: contentId !== null,
    favorite: Boolean(m.favorite),
    seconds: m.seconds,
    createdAt: m.createdAt,
  }
}

modelingLibraryRouter.get('/modeling-library', async (req, res) => {
  const parsed = listSchema.safeParse(req.query)
  if (!parsed.success) {
    res.status(400).json({ error: 'סינון לא תקין' })
    return
  }
  const query = parsed.data
  const customerId = customerOf(res)._id
  // The cards that still exist on the customer's board: a modeling whose card was deleted is "not used yet" again.
  const cardIds = (await ContentItem.distinct('_id', { customerId })) as Types.ObjectId[]
  const cards = new Set(cardIds.map(String))
  const now = Date.now()
  const stale = new Date(now - STALE_MS)

  const own: Filter = { customerId, status: { $ne: 'uploading' } }
  const and: Filter[] = [own]
  if (query.type) and.push({ 'analysis.type': query.type })
  if (query.visual) and.push({ 'analysis.visual': query.visual })
  if (query.source) and.push({ source: query.source })
  if (query.fav === '1') and.push({ favorite: true })
  if (query.period !== 'all') and.push({ createdAt: { $gte: new Date(now - PERIOD_DAYS[query.period] * DAY) } })
  if (query.state === 'saved') and.push({ contentId: { $in: cardIds } })
  if (query.state === 'open') and.push({ status: 'ready', contentId: { $nin: cardIds } })
  if (query.state === 'failed') and.push({ $or: [{ status: 'failed' }, { status: { $in: ['listening', 'writing'] }, updatedAt: { $lt: stale } }] })
  if (query.state === 'running') and.push({ status: { $in: ['listening', 'writing'] }, updatedAt: { $gte: stale } })
  if (query.q) {
    const re = new RegExp(escapeRe(query.q), 'i')
    and.push({ $or: [{ 'script.title': re }, { topic: re }, { fileName: re }, { 'script.hook': re }, { 'analysis.summary': re }, { transcript: re }] })
  }
  const filter: Filter = { $and: and }
  const page: Filter = query.before ? { $and: [...and, { createdAt: { $lt: new Date(query.before) } }] } : filter

  const [list, found, all, saved, open, favorites, usage] = await Promise.all([
    Modeling.find(page)
      .sort({ createdAt: -1 })
      .limit(query.limit + 1),
    Modeling.countDocuments(filter),
    Modeling.countDocuments(own),
    Modeling.countDocuments({ $and: [own, { contentId: { $in: cardIds } }] }),
    Modeling.countDocuments({ $and: [own, { status: 'ready', contentId: { $nin: cardIds } }] }),
    Modeling.countDocuments({ $and: [own, { favorite: true }] }),
    monthUsage(customerId),
  ])
  res.json({
    items: list.slice(0, query.limit).map((m) => row(m, cards)),
    more: list.length > query.limit,
    found,
    counts: { all, saved, open, favorites },
    usage,
    ai: aiWorks(),
  })
})

/** What is left of the monthly limit (for the modeling page). */
modelingLibraryRouter.get('/modeling-usage', async (_req, res) => {
  res.json({ usage: await monthUsage(customerOf(res)._id), ai: aiWorks() })
})

const favoriteSchema = z.object({ favorite: z.boolean() })

modelingLibraryRouter.put('/modeling-library/:id/favorite', async (req, res) => {
  const body = parseBody(favoriteSchema, req, res)
  if (!body) return
  // `timestamps: false`: a star must not look like progress of a running job.
  const done = isValidObjectId(req.params.id)
    ? await Modeling.updateOne({ _id: req.params.id, customerId: customerOf(res)._id }, { $set: { favorite: body.favorite } }, { timestamps: false })
    : null
  if (!done?.matchedCount) {
    res.status(404).json({ error: 'הדוגמנות לא נמצאה' })
    return
  }
  res.json({ ok: true, favorite: body.favorite })
})
