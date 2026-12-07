import { Router, type Response } from 'express'
import { isValidObjectId, type Types } from 'mongoose'
import { z } from 'zod'
import { israelDay } from '../../game/crm.ts'
import { parseBody } from '../../http.ts'
import {
  CONTENT_FORMATS,
  CONTENT_PLATFORMS,
  CONTENT_STAGES,
  CONTENT_STATS,
  ContentHook,
  ContentItem,
  MAX_CONTENT_HOOKS,
  MAX_CONTENT_ITEMS,
  MAX_STAT,
  toContentHookView,
  toContentItemView,
  type ContentItemDoc,
  type ContentStage,
} from '../../models/Content.ts'
import { customerOf } from './shared.ts'

// The customer's content board: ideas, hooks, scripts, shoot days, editing, publishing and the numbers of each post.
// Every item and hook belongs to the signed-in customer; one of someone else answers "not found".
export const contentRouter = Router()

const DAY = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/
const day = z.string().regex(DAY, 'תאריך לא תקין')

const stat = z.number().int('מספר שלם').min(0, 'לא פחות מאפס').max(MAX_STAT, 'המספר גבוה מדי').nullable()

const fields = {
  title: z.string().trim().min(1, 'מה הרעיון?').max(120, 'עד 120 תווים'),
  stage: z.enum(CONTENT_STAGES),
  format: z.enum(CONTENT_FORMATS),
  platform: z.enum(CONTENT_PLATFORMS),
  hook: z.string().trim().max(300, 'עד 300 תווים'),
  script: z.string().trim().max(6000, 'עד 6,000 תווים'),
  cta: z.string().trim().max(300, 'עד 300 תווים'),
  shootOn: day.nullable(),
  publishOn: day.nullable(),
  link: z
    .string()
    .trim()
    .max(500, 'הקישור ארוך מדי')
    .regex(/^(https?:\/\/\S+)?$/i, 'הדביקו קישור מלא, שמתחיל ב־https://'),
  stats: z.object(Object.fromEntries(CONTENT_STATS.map((key) => [key, stat])) as Record<(typeof CONTENT_STATS)[number], typeof stat>).partial(),
  notes: z.string().trim().max(2000, 'עד 2,000 תווים'),
}

const createSchema = z.object(fields).partial().required({ title: true })
const updateSchema = z
  .object({
    ...fields,
    /** A board drop: the item goes to the top of its column. */
    toTop: z.boolean(),
  })
  .partial()

const hookSchema = z.object({ text: z.string().trim().min(1, 'כתבו את ההוק').max(200, 'עד 200 תווים') })

async function findItem(id: string, res: Response): Promise<ContentItemDoc | null> {
  const item = isValidObjectId(id) ? await ContentItem.findOne({ _id: id, customerId: customerOf(res)._id }) : null
  if (!item) res.status(404).json({ error: 'הפריט לא נמצא' })
  return item
}

async function topRank(customerId: Types.ObjectId, stage: ContentStage): Promise<number> {
  const first = await ContentItem.findOne({ customerId, stage }, { rank: 1 }).sort({ rank: 1 })
  return (first?.rank ?? 0) - 1
}

/** A post that went out has the day it went out: today, unless a day that already passed was written. */
const publishedOn = (publishOn: string | null | undefined, today: string) => (publishOn && publishOn <= today ? publishOn : today)

contentRouter.get('/content', async (_req, res) => {
  const customerId = customerOf(res)._id
  const [items, hooks] = await Promise.all([
    ContentItem.find({ customerId }).sort({ rank: 1, createdAt: -1 }).limit(MAX_CONTENT_ITEMS),
    ContentHook.find({ customerId }).sort({ createdAt: -1 }).limit(MAX_CONTENT_HOOKS),
  ])
  res.json({ items: items.map(toContentItemView), hooks: hooks.map(toContentHookView), today: israelDay(), max: { items: MAX_CONTENT_ITEMS, hooks: MAX_CONTENT_HOOKS } })
})

contentRouter.post('/content', async (req, res) => {
  const body = parseBody(createSchema, req, res)
  if (!body) return
  const customerId = customerOf(res)._id
  if ((await ContentItem.countDocuments({ customerId })) >= MAX_CONTENT_ITEMS) {
    res.status(400).json({ error: `אפשר לשמור עד ${MAX_CONTENT_ITEMS.toLocaleString('en-US')} פריטים. מחקו ישנים כדי להוסיף חדשים.` })
    return
  }
  const today = israelDay()
  const stage = body.stage ?? 'idea'
  const statsWritten = Object.values(body.stats ?? {}).some((v) => v !== null && v !== undefined)
  const item = await ContentItem.create({
    ...body,
    stage,
    publishOn: stage === 'published' ? publishedOn(body.publishOn, today) : (body.publishOn ?? null),
    statsOn: statsWritten ? today : null,
    customerId,
    rank: await topRank(customerId, stage),
  })
  res.status(201).json({ item: toContentItemView(item) })
})

contentRouter.patch('/content/:id', async (req, res) => {
  const body = parseBody(updateSchema, req, res)
  if (!body) return
  const item = await findItem(String(req.params.id), res)
  if (!item) return
  const { toTop, stats, stage, ...rest } = body
  const today = israelDay()
  item.set(rest)
  if (stage && stage !== item.stage) {
    item.stage = stage
    if (stage === 'published') item.publishOn = publishedOn(rest.publishOn ?? item.publishOn, today)
  }
  if (stats) {
    let changed = false
    for (const key of CONTENT_STATS) {
      const value = stats[key]
      if (value === undefined || value === (item.stats?.[key] ?? null)) continue
      item.set(`stats.${key}`, value)
      changed = true
    }
    if (changed) item.statsOn = today
  }
  if (toTop) item.rank = await topRank(item.customerId, item.stage as ContentStage)
  await item.save()
  res.json({ item: toContentItemView(item) })
})

contentRouter.delete('/content/:id', async (req, res) => {
  const item = await findItem(String(req.params.id), res)
  if (!item) return
  await item.deleteOne()
  res.json({ ok: true })
})

// ---------- The hook bank ----------

contentRouter.post('/content/hooks', async (req, res) => {
  const body = parseBody(hookSchema, req, res)
  if (!body) return
  const customerId = customerOf(res)._id
  // The same hook twice is one hook.
  const same = await ContentHook.findOne({ customerId, text: body.text })
  if (same) {
    res.json({ hook: toContentHookView(same) })
    return
  }
  if ((await ContentHook.countDocuments({ customerId })) >= MAX_CONTENT_HOOKS) {
    res.status(400).json({ error: `אפשר לשמור עד ${MAX_CONTENT_HOOKS} הוקים. מחקו ישנים כדי להוסיף חדשים.` })
    return
  }
  const hook = await ContentHook.create({ customerId, text: body.text })
  res.status(201).json({ hook: toContentHookView(hook) })
})

contentRouter.patch('/content/hooks/:id', async (req, res) => {
  const body = parseBody(hookSchema, req, res)
  if (!body) return
  const id = String(req.params.id)
  const hook = isValidObjectId(id) ? await ContentHook.findOneAndUpdate({ _id: id, customerId: customerOf(res)._id }, { text: body.text }, { new: true }) : null
  if (!hook) {
    res.status(404).json({ error: 'ההוק לא נמצא' })
    return
  }
  res.json({ hook: toContentHookView(hook) })
})

contentRouter.delete('/content/hooks/:id', async (req, res) => {
  const id = String(req.params.id)
  const gone = isValidObjectId(id) ? await ContentHook.deleteOne({ _id: id, customerId: customerOf(res)._id }) : null
  if (!gone?.deletedCount) {
    res.status(404).json({ error: 'ההוק לא נמצא' })
    return
  }
  res.json({ ok: true })
})
