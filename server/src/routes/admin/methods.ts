import { Router } from 'express'
import { isValidObjectId } from 'mongoose'
import { z } from 'zod'
import { adminOf } from '../../auth/admin.ts'
import { cardGuide, GUIDE_VIDEO_MAX, isGuideVideo, saveCardGuide } from '../../content/cardGuide.ts'
import { parseBody } from '../../http.ts'
import { SOURCE_KEYS } from '../../content/sources.ts'
import { logAction } from '../../models/ActionLog.ts'
import { HOOK_STYLES, MAX_METHOD_ITEMS, METHOD_CONCEPTS, METHOD_KINDS, METHOD_LIMITS as L, METHOD_TAGS, MethodItem, toMethodView } from '../../models/MethodItem.ts'

// The method library in the admin: Yarin and Oran add, edit, order and publish the material of the content tools.
export const methodsRouter = Router()

const objectId = z.string().regex(/^[a-f\d]{24}$/i, 'מזהה לא תקין')
const text = (max: number) => z.string().trim().max(max, `עד ${max.toLocaleString('en-US')} תווים`)

const fields = {
  title: z.string().trim().min(1, 'כתבו שם').max(L.title, `עד ${L.title} תווים`),
  summary: text(L.summary),
  category: text(L.category),
  note: text(L.note),
  body: text(L.body),
  steps: z
    .array(z.object({ title: text(L.stepTitle), text: text(L.stepText), sources: z.array(z.string().trim().max(30)).max(L.stepSources).default([]) }))
    .max(L.steps, `עד ${L.steps} חלקים`),
  examples: z.array(text(L.example)).max(L.examples, `עד ${L.examples} דוגמאות`),
  pros: z.array(text(L.point)).max(L.points),
  cons: z.array(text(L.point)).max(L.points),
  concept: z.enum(METHOD_CONCEPTS),
  parentId: objectId.nullable(),
  links: z.array(objectId).max(L.links),
  tags: z.array(z.enum(METHOD_TAGS)).max(METHOD_TAGS.length),
  style: z.enum(HOOK_STYLES),
  lesson: text(10),
  published: z.boolean(),
}
const createSchema = z.object({ kind: z.enum(METHOD_KINDS), ...fields }).partial().required({ kind: true, title: true })
const updateSchema = z.object(fields).partial()
const orderSchema = z.object({ kind: z.enum(METHOD_KINDS), ids: z.array(objectId).max(MAX_METHOD_ITEMS) })

/** Empty rows of a list are left out. */
function tidy<T extends Partial<z.infer<typeof updateSchema>>>(body: T): T {
  const out = { ...body }
  // A question's sources: only the known kinds, each once.
  if (out.steps) out.steps = out.steps.filter((s) => s.title || s.text).map((s) => ({ ...s, sources: [...new Set(s.sources.filter((k) => SOURCE_KEYS.includes(k)))] }))
  if (out.examples) out.examples = out.examples.filter(Boolean)
  if (out.pros) out.pros = out.pros.filter(Boolean)
  if (out.cons) out.cons = out.cons.filter(Boolean)
  if (out.links) out.links = [...new Set(out.links)]
  if (out.tags) out.tags = [...new Set(out.tags)]
  return out
}

// The guide video of the content card (Yarin's video in the card's help panel). Empty: the panel shows no video.
const guideSchema = z.object({
  video: z
    .string()
    .trim()
    .max(GUIDE_VIDEO_MAX, `עד ${GUIDE_VIDEO_MAX} תווים`)
    .refine((v) => v === '' || isGuideVideo(v), 'הדביקו קישור https מיוטיוב, מווימאו, או קובץ וידאו מהאחסון שלנו'),
})

methodsRouter.get('/methods/guide', async (_req, res) => {
  res.json(await cardGuide())
})

methodsRouter.put('/methods/guide', async (req, res) => {
  const body = parseBody(guideSchema, req, res)
  if (!body) return
  const admin = adminOf(res)
  await saveCardGuide({ video: body.video })
  await logAction({ kind: 'knowledge', actor: admin.name, actorId: admin.id, text: body.video ? 'כרטיס התוכן: עודכן סרטון ההדרכה' : 'כרטיס התוכן: הוסר סרטון ההדרכה', result: 'done', detail: '' })
  res.json(await cardGuide())
})

methodsRouter.get('/methods', async (_req, res) => {
  const items = await MethodItem.find().sort({ kind: 1, order: 1, createdAt: 1 }).limit(MAX_METHOD_ITEMS)
  res.json({ items: items.map((item) => toMethodView(item, true)) })
})

methodsRouter.post('/methods', async (req, res) => {
  const body = parseBody(createSchema, req, res)
  if (!body) return
  if ((await MethodItem.estimatedDocumentCount()) >= MAX_METHOD_ITEMS) {
    res.status(400).json({ error: `אפשר לשמור עד ${MAX_METHOD_ITEMS.toLocaleString('en-US')} פריטים בספרייה` })
    return
  }
  const last = await MethodItem.findOne({ kind: body.kind }, { order: 1 }).sort({ order: -1 })
  const admin = adminOf(res)
  const item = await MethodItem.create({ ...tidy(body), order: (last?.order ?? -1) + 1, starter: false, updatedBy: admin.name })
  await logAction({ kind: 'knowledge', actor: admin.name, actorId: admin.id, text: `ספריית השיטות: נוסף „${item.title}”`, result: 'done', detail: '' })
  res.status(201).json({ item: toMethodView(item, true) })
})

methodsRouter.patch('/methods/:id', async (req, res) => {
  const body = parseBody(updateSchema, req, res)
  if (!body) return
  const id = String(req.params.id)
  const item = isValidObjectId(id) ? await MethodItem.findById(id) : null
  if (!item) {
    res.status(404).json({ error: 'הפריט לא נמצא' })
    return
  }
  const admin = adminOf(res)
  const wasPublished = item.published
  item.set(tidy(body))
  // A text that the team wrote is not a starter any more (publishing alone does not change that).
  if (Object.keys(body).some((key) => key !== 'published')) item.starter = false
  item.updatedBy = admin.name
  await item.save()
  if (wasPublished !== item.published) {
    await logAction({ kind: 'knowledge', actor: admin.name, actorId: admin.id, text: `ספריית השיטות: „${item.title}” ${item.published ? 'פורסם ללקוחות' : 'הוסתר מהלקוחות'}`, result: 'done', detail: '' })
  }
  res.json({ item: toMethodView(item, true) })
})

methodsRouter.delete('/methods/:id', async (req, res) => {
  const id = String(req.params.id)
  const item = isValidObjectId(id) ? await MethodItem.findById(id) : null
  if (!item) {
    res.status(404).json({ error: 'הפריט לא נמצא' })
    return
  }
  if (item.key) {
    // A fixed tool reads it (an idea method, a camera difficulty, a concept): it can be hidden, not deleted.
    res.status(400).json({ error: 'כלי קבוע קורא את הפריט הזה. אפשר לשנות את הטקסט או להסתיר אותו (ביטול פרסום), אבל לא למחוק.' })
    return
  }
  await item.deleteOne()
  // What pointed to it stops pointing: the templates of a family stay, without a family.
  await Promise.all([MethodItem.updateMany({ links: item._id }, { $pull: { links: item._id } }), MethodItem.updateMany({ parentId: item._id }, { $set: { parentId: null } })])
  const admin = adminOf(res)
  await logAction({ kind: 'knowledge', actor: admin.name, actorId: admin.id, text: `ספריית השיטות: נמחק „${item.title}”`, result: 'done', detail: '' })
  res.json({ ok: true })
})

methodsRouter.put('/methods/order', async (req, res) => {
  const body = parseBody(orderSchema, req, res)
  if (!body) return
  await MethodItem.bulkWrite(body.ids.map((id, order) => ({ updateOne: { filter: { _id: id, kind: body.kind }, update: { $set: { order } } } })))
  res.json({ ok: true })
})
