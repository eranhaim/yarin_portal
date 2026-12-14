import { randomUUID } from 'node:crypto'
import { Router, type Response } from 'express'
import { isValidObjectId } from 'mongoose'
import { z } from 'zod'
import { aiWorks, sendAiError, useAiQuota } from '../../ai/claude.ts'
import { kindOf } from '../../ai/files.ts'
import { ffmpegAvailable } from '../../ai/media.ts'
import { CARD_FIELDS, cardPreview, fillCard, modelingSummary, modelingView, retryModeling, runModeling, upgradeModeling, usedToday } from '../../ai/modeling.ts'
import { ALTERNATIVE_LABELS, tidyPlan, writeAlternative, writePlan } from '../../ai/modelingDeep.ts'
import { speechMode } from '../../ai/speech.ts'
import { israelDay } from '../../game/crm.ts'
import { modelingGate } from '../../content/modelingUsage.ts'
import { parseBody } from '../../http.ts'
import { Customer } from '../../models/Customer.ts'
import { ALTERNATIVE_KINDS, Modeling, MODELING_LIMITS, PLAN_LIMITS, SEEN_KEYS } from '../../models/Modeling.ts'
import { deleteObject, headObject, signedUploadUrl, storageEnabled } from '../../storage.ts'
import { safeFileName } from '../../uploads.ts'
import { customerOf } from './shared.ts'

// "דוגמנות סרטון" (PDF task 13), the customer's side: bring a reference video (or its text), get the breakdown and
// a new script for the business, edit it, and save it as a content card. Every modeling belongs to the signed-in
// customer; one of someone else answers "not found".
export const modelingRouter = Router()
// The monthly limit and the cost lines (Stage 3): the logic is in content/modelingUsage.ts.
modelingRouter.use('/modeling', modelingGate)

const LIMIT_MESSAGE = `אפשר לדגמן עד ${MODELING_LIMITS.perDay} סרטונים ביום. מחר ממשיכים!`
const MB = 1024 ** 2
const URL_RE = /https?:\/\/\S+|www\.\S+/gi

const topic = z.string().trim().max(MODELING_LIMITS.topic, `עד ${MODELING_LIMITS.topic} תווים`).default('')
const createSchema = z.discriminatedUnion('source', [
  z.object({
    source: z.literal('text'),
    text: z.string().trim().min(1, 'הדביקו את הטקסט של הסרטון').max(MODELING_LIMITS.text, `הטקסט ארוך מדי (עד ${MODELING_LIMITS.text.toLocaleString('en-US')} תווים)`),
    topic,
  }),
  z.object({
    source: z.literal('video'),
    name: z.string().trim().min(1).max(200),
    contentType: z.string().max(200).default(''),
    size: z.number().int().positive().max(MODELING_LIMITS.bytes, `הסרטון גדול מדי (עד ${MODELING_LIMITS.bytes / MB}MB)`),
    /** The length that the browser read, when it could (the server checks it again). */
    seconds: z.number().min(0).max(100_000).optional(),
    topic,
  }),
])

const cell = z.string().trim().max(PLAN_LIMITS.cell, `עד ${PLAN_LIMITS.cell} תווים`)
const planList = z.array(z.string().trim().max(PLAN_LIMITS.line)).max(PLAN_LIMITS.list)
const planSchema = z.object({
  rows: z.array(z.object({ time: z.string().trim().max(20), say: cell, shoot: cell, screen: cell, edit: cell })).max(PLAN_LIMITS.rows, `עד ${PLAN_LIMITS.rows} שורות`),
  where: cell,
  opening: cell,
  editor: z.string().trim().max(800, 'עד 800 תווים'),
  prepare: planList,
  gear: planList,
  broll: planList,
  emphasize: planList,
  pauses: planList,
})

/** What the customer can change by hand: their script, its points, the shooting plan, and what they saw in the reference. */
const editSchema = z
  .object({
    title: z.string().trim().max(120, 'עד 120 תווים'),
    hook: z.string().trim().max(300, 'עד 300 תווים'),
    body: z.string().trim().max(6000, 'עד 6,000 תווים'),
    cta: z.string().trim().max(300, 'עד 300 תווים'),
    shots: z.string().trim().max(1000, 'עד 1,000 תווים'),
    points: z.string().trim().max(2000, 'עד 2,000 תווים'),
    mode: z.enum(['verbatim', 'points']),
    plan: planSchema,
    /** Only the known keys are kept. */
    seen: z.record(z.string().max(40), z.string().trim().max(300, 'עד 300 תווים')),
  })
  .partial()
const SCRIPT_FIELDS = ['title', 'hook', 'body', 'cta', 'shots', 'points', 'mode'] as const

const AI_OFF = 'הבינה המלאכותית לא זמינה כרגע. נסו שוב מאוחר יותר.'

/** Whether the video option works here (else only the text option is shown). */
async function videoReady(): Promise<boolean> {
  return storageEnabled && speechMode() !== 'off' && (await ffmpegAvailable())
}

async function findModeling(id: string, res: Response) {
  const m = isValidObjectId(id) ? await Modeling.findOne({ _id: id, customerId: customerOf(res)._id }) : null
  if (!m) res.status(404).json({ error: 'הדוגמנות לא נמצאה' })
  return m
}

/** The latest modelings, what is left for today, and which options work. */
modelingRouter.get('/modeling', async (_req, res) => {
  const customerId = customerOf(res)._id
  const [list, used, video] = await Promise.all([
    Modeling.find({ customerId, status: { $ne: 'uploading' } })
      .sort({ createdAt: -1 })
      .limit(30),
    usedToday(customerId),
    videoReady(),
  ])
  res.json({
    items: list.map(modelingSummary),
    left: Math.max(0, MODELING_LIMITS.perDay - used),
    ai: aiWorks(),
    video,
    limits: { perDay: MODELING_LIMITS.perDay, seconds: MODELING_LIMITS.seconds, bytes: MODELING_LIMITS.bytes, text: MODELING_LIMITS.text, topic: MODELING_LIMITS.topic },
  })
})

modelingRouter.post('/modeling', async (req, res) => {
  const body = parseBody(createSchema, req, res)
  if (!body) return
  const customer = customerOf(res)
  if (!aiWorks()) {
    res.status(503).json({ error: AI_OFF })
    return
  }
  if ((await usedToday(customer._id)) >= MODELING_LIMITS.perDay) {
    res.status(429).json({ error: LIMIT_MESSAGE })
    return
  }
  // An upload that never finished leaves a file behind: it is removed after a day.
  const stale = await Modeling.find({ status: 'uploading', createdAt: { $lt: new Date(Date.now() - 86_400_000) } }).limit(20)
  for (const old of stale) {
    if (old.key) await deleteObject(old.key).catch(() => undefined)
    await old.deleteOne()
  }
  const common = { customerId: customer._id, day: israelDay(), topic: body.topic }

  if (body.source === 'text') {
    // We cannot open links (Instagram and TikTok do not let servers read their videos): only the words count.
    if (body.text.replace(URL_RE, ' ').replace(/\s+/g, ' ').trim().length < 60) {
      res.status(400).json({ error: 'אנחנו לא יכולים לפתוח קישורים. הדביקו את מה שנאמר בסרטון (התמלול או הכיתוב שלו), או העלו את הסרטון עצמו.', fields: { text: 'צריך את הטקסט עצמו' } })
      return
    }
    try {
      await useAiQuota(customer._id)
    } catch (err) {
      if (sendAiError(err, res)) return
      throw err
    }
    const m = await Modeling.create({ ...common, source: 'text', transcript: body.text, status: 'writing' })
    void runModeling(m.id as string)
    res.status(202).json({ modeling: modelingView(m) })
    return
  }

  if (!(await videoReady())) {
    res.status(503).json({ error: 'אי אפשר לקרוא סרטונים כאן כרגע. הדביקו את הטקסט של הסרטון במקום.' })
    return
  }
  if (body.seconds && body.seconds > MODELING_LIMITS.seconds + 1) {
    res.status(400).json({ error: 'הסרטון ארוך מ־3 דקות. דוגמנים סרטון קצר: חתכו אותו, או הדביקו את הטקסט שלו.' })
    return
  }
  const contentType = body.contentType || 'application/octet-stream'
  if (kindOf({ name: body.name, contentType }) !== 'media') {
    res.status(415).json({ error: 'אפשר להעלות סרטון (mp4, mov או webm).' })
    return
  }
  const key = `modeling-videos/${customer.id as string}/${randomUUID()}-${safeFileName(body.name)}`
  const m = await Modeling.create({ ...common, source: 'video', fileName: body.name.slice(0, 200), size: body.size, key, status: 'uploading' })
  res.status(201).json({ modeling: modelingView(m), upload: { url: await signedUploadUrl(key, contentType), headers: { 'Content-Type': contentType } } })
})

/** The upload of the video finished: read it, break it down and write the script. */
modelingRouter.post('/modeling/:id/start', async (req, res) => {
  const m = await findModeling(req.params.id, res)
  if (!m) return
  if (m.status !== 'uploading') {
    res.json({ modeling: modelingView(m) })
    return
  }
  const head = await headObject(m.key)
  if (!head) {
    res.status(409).json({ error: 'הסרטון לא הגיע עד הסוף. נסו להעלות שוב.' })
    return
  }
  // The signed address does not limit the size, so the file is checked here.
  if (head.size > MODELING_LIMITS.bytes) {
    await deleteObject(m.key).catch(() => undefined)
    await m.deleteOne()
    res.status(413).json({ error: `הסרטון גדול מדי (עד ${MODELING_LIMITS.bytes / MB}MB).` })
    return
  }
  if ((await usedToday(m.customerId)) >= MODELING_LIMITS.perDay) {
    await deleteObject(m.key).catch(() => undefined)
    await m.deleteOne()
    res.status(429).json({ error: LIMIT_MESSAGE })
    return
  }
  try {
    await useAiQuota(m.customerId)
  } catch (err) {
    await deleteObject(m.key).catch(() => undefined)
    await m.deleteOne()
    if (sendAiError(err, res)) return
    throw err
  }
  m.status = 'listening'
  m.stepAt = new Date()
  await m.save()
  void runModeling(m.id as string)
  res.status(202).json({ modeling: modelingView(m) })
})

modelingRouter.get('/modeling/:id', async (req, res) => {
  const m = await findModeling(req.params.id, res)
  if (m) res.json({ modeling: modelingView(m) })
})

/** The customer's changes: the script, its points, the shooting plan, and what they saw in the reference. */
modelingRouter.patch('/modeling/:id', async (req, res) => {
  const body = parseBody(editSchema, req, res)
  if (!body) return
  const m = await findModeling(req.params.id, res)
  if (!m) return
  if (m.status !== 'ready' || !m.script) {
    res.status(409).json({ error: 'התסריט עוד לא מוכן.' })
    return
  }
  for (const field of SCRIPT_FIELDS) if (body[field] !== undefined) m.set(`script.${field}`, body[field])
  if (body.plan) m.set('plan', body.plan)
  if (body.seen) {
    for (const [key, value] of Object.entries(body.seen)) {
      if (!SEEN_KEYS.includes(key)) continue
      if (value) m.set(`seen.${key}`, value)
      else m.set(`seen.${key}`, undefined)
    }
  }
  await m.save()
  res.json({ modeling: modelingView(m) })
})

/** Counts one AI request and finds the customer; answers the error itself when the AI is off or the quota is used up. */
async function aiFor(m: { customerId: Parameters<typeof useAiQuota>[0] }, res: Response) {
  if (!aiWorks()) {
    res.status(503).json({ error: AI_OFF })
    return null
  }
  try {
    await useAiQuota(m.customerId)
  } catch (err) {
    if (sendAiError(err, res)) return null
    throw err
  }
  const customer = await Customer.findById(m.customerId)
  if (!customer) res.status(404).json({ error: 'החשבון לא נמצא' })
  return customer
}

/** One of the thirteen alternatives to the customer's script. It is kept next to the script; the script itself changes only when the customer takes it. */
modelingRouter.post('/modeling/:id/alternatives', async (req, res) => {
  const body = parseBody(z.object({ kind: z.enum(ALTERNATIVE_KINDS) }), req, res)
  if (!body) return
  const m = await findModeling(req.params.id, res)
  if (!m) return
  if (m.status !== 'ready' || !m.script?.body.trim()) {
    res.status(409).json({ error: 'כדי לקבל חלופה צריך קודם תסריט.' })
    return
  }
  const customer = await aiFor(m, res)
  if (!customer) return
  try {
    const items = await writeAlternative(m, customer, body.kind)
    if (items.length === 0) {
      res.status(502).json({ error: `לא הצלחנו לכתוב את "${ALTERNATIVE_LABELS[body.kind]}". נסו שוב.` })
      return
    }
    // The script may have been edited while the AI wrote: only the alternatives are saved here.
    const kept = (m.alternatives ?? []).filter((alt) => alt.kind !== body.kind).map((alt) => alt.toObject())
    const fresh = await Modeling.findOneAndUpdate({ _id: m._id }, { $set: { alternatives: [...kept, { kind: body.kind, items, at: new Date() }] } }, { new: true })
    res.json({ modeling: modelingView(fresh ?? m) })
  } catch (err) {
    if (sendAiError(err, res)) return
    throw err
  }
})

/** A new shooting plan (and general points) for the script as it is now. Only a proposal: the customer approves it on the page. */
modelingRouter.post('/modeling/:id/plan', async (req, res) => {
  const m = await findModeling(req.params.id, res)
  if (!m) return
  if (m.status !== 'ready' || !m.script?.body.trim()) {
    res.status(409).json({ error: 'כדי לבנות תוכנית צילום צריך קודם תסריט.' })
    return
  }
  const customer = await aiFor(m, res)
  if (!customer) return
  try {
    const out = await writePlan(m, customer)
    res.json({ plan: tidyPlan(out.plan), points: out.points.trim().slice(0, 2000) })
  } catch (err) {
    if (sendAiError(err, res)) return
    throw err
  }
})

/** An older modeling gets the full breakdown and a shooting plan from its saved text. The customer's script stays as it is. */
modelingRouter.post('/modeling/:id/upgrade', async (req, res) => {
  const m = await findModeling(req.params.id, res)
  if (!m) return
  if (!modelingView(m).canUpgrade) {
    res.status(409).json({ error: 'אין מה לשדרג בדוגמנות הזו.' })
    return
  }
  if (!(await aiFor(m, res))) return
  await upgradeModeling(m)
  res.status(202).json({ modeling: modelingView(m) })
})

/** What "fill the card" would change, field by field, before anything is written. */
modelingRouter.get('/modeling/:id/card', async (req, res) => {
  const m = await findModeling(req.params.id, res)
  if (!m) return
  try {
    res.json(await cardPreview(m))
  } catch (err) {
    if (sendAiError(err, res)) return
    throw err
  }
})

/** Fills the content card with the fields that the customer approved (a new card in the "script" column when there is none). */
modelingRouter.post('/modeling/:id/content', async (req, res) => {
  const body = parseBody(z.object({ fields: z.array(z.enum(CARD_FIELDS)).max(CARD_FIELDS.length).optional() }), req, res)
  if (!body) return
  const m = await findModeling(req.params.id, res)
  if (!m) return
  try {
    const item = await fillCard(m, body.fields ?? null)
    res.json({ modeling: modelingView(m), item })
  } catch (err) {
    if (sendAiError(err, res)) return
    throw err
  }
})

/** Runs a failed modeling again from its text (the video is not kept). */
modelingRouter.post('/modeling/:id/retry', async (req, res) => {
  const m = await findModeling(req.params.id, res)
  if (!m) return
  if (modelingView(m).status !== 'failed') {
    res.json({ modeling: modelingView(m) })
    return
  }
  if (!aiWorks()) {
    res.status(503).json({ error: AI_OFF })
    return
  }
  try {
    await useAiQuota(m.customerId)
  } catch (err) {
    if (sendAiError(err, res)) return
    throw err
  }
  if (!(await retryModeling(m))) {
    res.status(409).json({ error: 'אי אפשר לנסות שוב את הדוגמנות הזו. התחילו דוגמנות חדשה.' })
    return
  }
  res.status(202).json({ modeling: modelingView(m) })
})

/** Deletes a modeling (a content card made from it stays on the board). */
modelingRouter.delete('/modeling/:id', async (req, res) => {
  const m = await findModeling(req.params.id, res)
  if (!m) return
  const status = modelingView(m).status
  if (status === 'listening' || status === 'writing') {
    res.status(409).json({ error: 'הדוגמנות עוד רצה. חכו שתסתיים.' })
    return
  }
  if (m.key) await deleteObject(m.key).catch(() => undefined)
  await m.deleteOne()
  res.json({ ok: true })
})
