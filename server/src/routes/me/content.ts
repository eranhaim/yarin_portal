import { Router, type Response } from 'express'
import { isValidObjectId, type Types } from 'mongoose'
import { z } from 'zod'
import { israelDay } from '../../game/crm.ts'
import { reviewStateSchema } from '../../content/reviewState.ts'
import { parseBody } from '../../http.ts'
import { changedKeys, dropEdits, markEdits } from '../../auth/teamEdit.ts'
import {
  CONTENT_CONCEPTS,
  CONTENT_FORMATS,
  CONTENT_HOOK_ORIGINS,
  CONTENT_GOALS,
  CONTENT_PLATFORMS,
  CONTENT_STAGES,
  CONTENT_STATS,
  ContentHook,
  ContentItem,
  FIT_KEYS,
  ideaKey,
  IDEA_SOURCES,
  logStage,
  MAX_CONTENT_HOOKS,
  MAX_CONTENT_ITEMS,
  MAX_PARTS,
  MAX_SAVED_TEMPLATES,
  MAX_PICKS,
  MAX_SCRIPT_VERSIONS,
  MAX_STAT,
  setStat,
  PICK_GROUPS,
  PREP_KEYS,
  SCRIPT_MODES,
  toContentHookView,
  toContentItemView,
  toScriptVersionView,
  type ContentItemDoc,
  type ContentStage,
} from '../../models/Content.ts'
import { starterRemoved } from '../../content/starter.ts'
import { customerOf } from './shared.ts'

// The customer's content board: ideas, hooks, scripts, shoot days, editing, publishing and the numbers of each post.
// Every item and hook belongs to the signed-in customer; one of someone else answers "not found".
export const contentRouter = Router()

const DAY = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/
const day = z.string().regex(DAY, 'תאריך לא תקין')

const objectId = z.string().regex(/^[a-f\d]{24}$/i, 'מזהה לא תקין')

const stat = z.number().int('מספר שלם').min(0, 'לא פחות מאפס').max(MAX_STAT, 'המספר גבוה מדי').nullable()

const part = z.object({ title: z.string().trim().max(120), question: z.string().trim().max(1500), text: z.string().trim().max(2000, 'עד 2,000 תווים בחלק') })

const fields = {
  title: z.string().trim().min(1, 'מה הרעיון?').max(120, 'עד 120 תווים'),
  stage: z.enum(CONTENT_STAGES),
  format: z.enum(CONTENT_FORMATS),
  platform: z.enum(CONTENT_PLATFORMS),
  hook: z.string().trim().max(300, 'עד 300 תווים'),
  script: z.string().trim().max(6000, 'עד 6,000 תווים'),
  cta: z.string().trim().max(300, 'עד 300 תווים'),
  /** A video that ends without a call to action, on purpose. */
  noCta: z.boolean(),
  /** The card's script check and its memory (content/reviewState.ts). */
  review: reviewStateSchema.nullable(),
  shootOn: day.nullable(),
  publishOn: day.nullable(),
  link: z
    .string()
    .trim()
    .max(500, 'הקישור ארוך מדי')
    .regex(/^(https?:\/\/\S+)?$/i, 'הדביקו קישור מלא, שמתחיל ב־https://'),
  stats: z.object(Object.fromEntries(CONTENT_STATS.map((key) => [key, stat])) as Record<(typeof CONTENT_STATS)[number], typeof stat>).partial(),
  notes: z.string().trim().max(2000, 'עד 2,000 תווים'),
  // The studio card (Yarin, items 5-12).
  goal: z.enum(CONTENT_GOALS),
  source: z.object({ kind: z.enum(IDEA_SOURCES), label: z.string().trim().max(200, 'עד 200 תווים') }),
  fit: z.object(Object.fromEntries(FIT_KEYS.map((key) => [key, z.boolean().nullable()])) as Record<(typeof FIT_KEYS)[number], z.ZodNullable<z.ZodBoolean>>).partial(),
  concept: z.enum(CONTENT_CONCEPTS),
  videoTypeId: objectId.nullable(),
  templateId: objectId.nullable(),
  hookTemplateId: objectId.nullable(),
  visualId: objectId.nullable(),
  parts: z
    .array(part)
    .max(MAX_PARTS, `עד ${MAX_PARTS} חלקים`),
  savedParts: z.array(z.object({ templateId: objectId, parts: z.array(part).max(MAX_PARTS) })).max(MAX_SAVED_TEMPLATES),
  picks: z
    .array(z.object({ group: z.enum(PICK_GROUPS), category: z.string().trim().max(40), text: z.string().trim().min(1).max(600) }))
    .max(MAX_PICKS, `עד ${MAX_PICKS} מקורות לתסריט אחד`),
  scriptMode: z.enum(SCRIPT_MODES),
  prep: z.array(z.enum(PREP_KEYS)).max(PREP_KEYS.length),
  editNotes: z.string().trim().max(2000, 'עד 2,000 תווים'),
  message: z.string().trim().max(300, 'עד 300 תווים'),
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
/** A new hook can say where it came from (the warehouse: a library template as it is, or the customer's own words). */
const newHookSchema = hookSchema.extend({
  origin: z.enum(CONTENT_HOOK_ORIGINS).optional(),
  templateId: z.string().regex(/^[a-f\d]{24}$/i).nullable().optional(),
})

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
    ContentItem.find({ customerId }).select('-scriptVersions').sort({ rank: 1, createdAt: -1 }).limit(MAX_CONTENT_ITEMS),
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
  // The idea bank has no duplicates (Yarin, item 7): the same idea again opens the one that exists.
  const key = ideaKey(body.title)
  const same = (await ContentItem.find({ customerId }).select('title').limit(MAX_CONTENT_ITEMS)).find((i) => ideaKey(i.title) === key)
  if (same) {
    const existing = await ContentItem.findById(same._id)
    if (existing) {
      res.json({ item: toContentItemView(existing), existed: true })
      return
    }
  }
  const today = israelDay()
  const stage = body.stage ?? 'idea'
  const statsWritten = Object.values(body.stats ?? {}).some((v) => v !== null && v !== undefined)
  const item = await ContentItem.create({
    ...body,
    statsFrom: Object.fromEntries(CONTENT_STATS.map((key) => [key, (body.stats?.[key] ?? null) === null ? null : 'manual'])),
    stage,
    publishOn: stage === 'published' ? publishedOn(body.publishOn, today) : (body.publishOn ?? null),
    statsOn: statsWritten ? today : null,
    customerId,
    rank: await topRank(customerId, stage),
  })
  if (stage !== 'idea') {
    logStage(item, stage)
    await item.save()
  }
  await markEdits(customerId, [`content:${item._id}:title`])
  res.status(201).json({ item: toContentItemView(item) })
})

contentRouter.patch('/content/:id', async (req, res) => {
  const body = parseBody(updateSchema, req, res)
  if (!body) return
  const item = await findItem(String(req.params.id), res)
  if (!item) return
  const { toTop, stats, stage, fit, ...rest } = body
  const today = israelDay()
  const before = item.toObject() as Record<string, unknown>
  const textChanged = changedKeys(before, rest as Record<string, unknown>)
  if (stage && stage !== item.stage) textChanged.push('stage')
  item.set(rest)
  for (const key of FIT_KEYS) if (fit?.[key] !== undefined) item.set(`fit.${key}`, fit[key])
  if (stage && stage !== item.stage) {
    item.stage = stage
    logStage(item, stage)
    if (stage === 'published') item.publishOn = publishedOn(rest.publishOn ?? item.publishOn, today)
  }
  if (stats) {
    // A number that the customer types is theirs ('manual'), also over one that a connection wrote. The same number
    // again changes nothing, so a number from a connection keeps its mark.
    let changed = false
    for (const key of CONTENT_STATS) {
      const value = stats[key]
      if (value === undefined || value === (item.stats?.[key] ?? null)) continue
      if (setStat(item, key, value, 'manual')) changed = true
    }
    if (changed) item.statsOn = today
  }
  if (toTop) item.rank = await topRank(item.customerId, item.stage as ContentStage)
  await item.save()
  await markEdits(item.customerId, textChanged.map((f) => `content:${item._id}:${f}`))
  res.json({ item: toContentItemView(item) })
})

contentRouter.delete('/content/:id', async (req, res) => {
  const item = await findItem(String(req.params.id), res)
  if (!item) return
  await item.deleteOne()
  await dropEdits(item.customerId, `content:${item._id}:`)
  if (item.batch === 'starter') await starterRemoved(item.customerId, item.title)
  res.json({ ok: true })
})

// ---------- The hook bank ----------

contentRouter.post('/content/hooks', async (req, res) => {
  const body = parseBody(newHookSchema, req, res)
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
  const hook = await ContentHook.create({ customerId, text: body.text, origin: body.origin ?? 'own', templateId: body.templateId ?? null })
  res.status(201).json({ hook: toContentHookView(hook) })
})

contentRouter.patch('/content/hooks/:id', async (req, res) => {
  const body = parseBody(hookSchema, req, res)
  if (!body) return
  const id = String(req.params.id)
  const hook = isValidObjectId(id) ? await ContentHook.findOneAndUpdate({ _id: id, customerId: customerOf(res)._id }, { text: body.text, origin: 'own' }, { new: true }) : null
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

// ---------- Script versions (Yarin, the script system: "היסטוריית גרסאות") ----------

const versionSchema = z.object({
  label: z.string().trim().max(60).default(''),
  templateId: z.string().regex(/^[a-f\d]{24}$/i).nullable().default(null),
  parts: z.array(part).max(MAX_PARTS).default([]),
  script: z.string().trim().max(6000).default(''),
  hook: z.string().trim().max(300).default(''),
})

const versionsOf = (item: ContentItemDoc) => [...(item.scriptVersions ?? [])].reverse().map(toScriptVersionView)

contentRouter.get('/content/:id/versions', async (req, res) => {
  const item = await findItem(String(req.params.id), res)
  if (!item) return
  res.json({ versions: versionsOf(item) })
})

/** Keeps a snapshot (newest first in the answer). The same text as the newest version is not kept twice. */
contentRouter.post('/content/:id/versions', async (req, res) => {
  const body = parseBody(versionSchema, req, res)
  if (!body) return
  const item = await findItem(String(req.params.id), res)
  if (!item) return
  if (!body.script && !body.hook && !body.parts.some((p) => p.text)) {
    res.json({ versions: versionsOf(item), kept: false })
    return
  }
  const last = item.scriptVersions?.at(-1)
  const same =
    last &&
    last.script === body.script &&
    last.hook === body.hook &&
    (last.templateId?.toString() ?? null) === body.templateId &&
    JSON.stringify((last.parts ?? []).map((p) => [p.title, p.text])) === JSON.stringify(body.parts.map((p) => [p.title, p.text]))
  if (same) {
    res.json({ versions: versionsOf(item), kept: false })
    return
  }
  const updated = await ContentItem.findOneAndUpdate(
    { _id: item._id, customerId: item.customerId },
    { $push: { scriptVersions: { $each: [{ ...body, createdAt: new Date() }], $slice: -MAX_SCRIPT_VERSIONS } } },
    { new: true },
  )
  res.status(201).json({ versions: updated ? versionsOf(updated) : [], kept: true })
})
