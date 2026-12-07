import { randomUUID } from 'node:crypto'
import { Router, type Response } from 'express'
import { isValidObjectId } from 'mongoose'
import { z } from 'zod'
import { knowledgeStatus, publishKnowledge, restoreKnowledge } from '../../ai/adiKnowledge.ts'
import { aiEnabled, sendAiError } from '../../ai/claude.ts'
import { COACHES } from '../../ai/coaches.ts'
import { ruleFromFeedback } from '../../ai/feedbackRule.ts'
import { kindOf } from '../../ai/files.ts'
import { brainSize, forgetKnowledge, keepVersion, personalDetails } from '../../ai/knowledge.ts'
import { isRunning } from '../../ai/lab/run.ts'
import { learn } from '../../ai/learn.ts'
import { botStatuses, forgetReleases } from '../../ai/release.ts'
import { speechMode } from '../../ai/speech.ts'
import { adminOf } from '../../auth/admin.ts'
import { parseBody } from '../../http.ts'
import { logAction } from '../../models/ActionLog.ts'
import { COACH_PERSONAS, KNOWLEDGE_AUDIENCES, KNOWLEDGE_CATEGORIES, KnowledgeItem, type CoachPersona, type KnowledgeItemDoc } from '../../models/Game.ts'
import { deleteObject, headObject, signedUploadUrl, storageEnabled } from '../../storage.ts'
import { safeFileName } from '../../uploads.ts'

// The brain: Yarin and Oren add what they know (text, documents, recordings, corrections), and the coaches and Adi
// learn it. New knowledge reaches customers only after a check: the coaches pass their fixed tests with it, and Adi's
// knowledge is published after the team tried it in her test chat (PDF tasks 56–59). Every item keeps its earlier
// versions, and so does Adi's knowledge.
export const brainRouter = Router()

const MAX_FILE = 600 * 1024 * 1024

const words = (text: string) => text.split(/\s+/).filter(Boolean).length

const view = (item: KnowledgeItemDoc) => ({
  id: item.id as string,
  title: item.title,
  category: item.category,
  audience: item.audience,
  personas: [...item.personas],
  source: item.source,
  fileName: item.fileName,
  status: item.status,
  progress: item.progress,
  error: item.error,
  enabled: item.enabled,
  method: item.method,
  raw: item.source === 'file' && !item.raw ? '' : item.raw.slice(0, 60_000),
  by: item.by,
  createdAt: item.createdAt,
  updatedAt: item.updatedAt,
  // Newest first; index is the place in the stored list (for "bring it back").
  versions: item.versions.map((v, index) => ({ index, title: v.title, category: v.category, at: v.at, by: v.by, why: v.why, words: words(v.method) })).reverse(),
})

brainRouter.get('/brain', async (_req, res) => {
  const [docs, size, statuses, adi] = await Promise.all([KnowledgeItem.find({ status: { $ne: 'uploading' } }).sort({ createdAt: -1 }).limit(300), brainSize(), botStatuses(), knowledgeStatus()])
  res.json({
    enabled: aiEnabled,
    speech: speechMode(),
    size,
    adi,
    items: docs.map(view),
    coaches: COACH_PERSONAS.map((persona) => {
      const s = statuses.find((x) => x.bot === persona)!
      return { key: persona, title: COACHES[persona].title, released: s.released, waiting: s.waiting, running: isRunning(persona) }
    }),
  })
})

const personas = z.array(z.enum(COACH_PERSONAS)).max(COACH_PERSONAS.length).default([])
const category = z.enum(KNOWLEDGE_CATEGORIES).default('knowledge')
const audience = z.enum(KNOWLEDGE_AUDIENCES).default('coaches')

/** What the coaches read changed: the caches and the coaches' versions follow. */
function changed() {
  forgetKnowledge()
  forgetReleases()
}

async function findItem(id: string, res: Response) {
  const item = isValidObjectId(id) ? await KnowledgeItem.findById(id) : null
  if (!item) res.status(404).json({ error: 'הפריט לא נמצא' })
  return item
}

brainRouter.post('/brain/text', async (req, res) => {
  const body = parseBody(
    z.object({ title: z.string().trim().max(200).default(''), text: z.string().trim().min(30, 'כתבו לפחות כמה משפטים').max(200_000, 'הטקסט ארוך מדי. חלקו אותו לשניים.'), personas, category, audience }),
    req,
    res,
  )
  if (!body) return
  if (!aiEnabled) {
    res.status(503).json({ error: 'הבינה המלאכותית לא מחוברת.' })
    return
  }
  const item = await KnowledgeItem.create({
    title: body.title || body.text.split('\n')[0]!.slice(0, 80),
    personas: body.personas,
    category: body.category,
    audience: body.audience,
    source: 'text',
    raw: body.text,
    by: adminOf(res).name,
  })
  void learn(item.id as string)
  res.status(201).json({ item: view(item) })
})

/** A file or a recording: first a place to upload it, then "learn". */
brainRouter.post('/brain/files', async (req, res) => {
  const body = parseBody(
    z.object({
      title: z.string().trim().max(200).default(''),
      name: z.string().trim().min(1).max(200),
      contentType: z.string().max(200).default(''),
      size: z.number().int().positive().max(MAX_FILE, 'גודל קובץ מקסימלי: 600MB'),
      voice: z.boolean().default(false),
      personas,
      category,
      audience,
    }),
    req,
    res,
  )
  if (!body) return
  if (!storageEnabled || !aiEnabled) {
    res.status(503).json({ error: 'האחסון או הבינה המלאכותית לא מחוברים.' })
    return
  }
  const contentType = body.contentType || 'application/octet-stream'
  if (kindOf({ name: body.name, contentType }) === 'other') {
    res.status(415).json({ error: 'אפשר להעלות PDF, Word, מצגת, טבלה, טקסט, תמונה, הקלטה או סרטון.' })
    return
  }
  const key = `brain/${randomUUID()}-${safeFileName(body.name)}`
  const item = await KnowledgeItem.create({
    title: body.title || body.name,
    personas: body.personas,
    category: body.category,
    audience: body.audience,
    source: body.voice ? 'voice' : 'file',
    fileName: body.name,
    contentType,
    size: body.size,
    key,
    status: 'uploading',
    by: adminOf(res).name,
  })
  res.status(201).json({ item: view(item), upload: { url: await signedUploadUrl(key, contentType), headers: { 'Content-Type': contentType } } })
})

// ---------- Corrections and professional feedback become approved knowledge (PDF tasks 56, 58) ----------

const situation = z.string().trim().max(4000).default('')

/** The AI proposes a general item from a correction; nothing is saved until the team approves the wording. */
brainRouter.post('/brain/feedback', async (req, res) => {
  const body = parseBody(
    z.object({ situation, answer: z.string().trim().max(4000).default(''), correction: z.string().trim().min(5, 'כתבו מה הנכון').max(4000), audience: audience.default('adi') }),
    req,
    res,
  )
  if (!body) return
  if (!aiEnabled) {
    res.status(503).json({ error: 'הבינה המלאכותית לא מחוברת. אפשר לכתוב את הכלל בעצמכם.' })
    return
  }
  try {
    res.json({ rule: await ruleFromFeedback(body) })
  } catch (err) {
    if (!sendAiError(err, res)) throw err
  }
})

/** An approved rule or piece of knowledge, written (or approved) by the team: ready at once, no learning step. */
brainRouter.post('/brain/rules', async (req, res) => {
  const body = parseBody(
    z.object({
      title: z.string().trim().min(2, 'כתבו כותרת').max(200),
      text: z.string().trim().min(10, 'כתבו את הכלל').max(6000, 'הכלל ארוך מדי'),
      category: category.default('procedure'),
      audience: audience.default('adi'),
      personas,
    }),
    req,
    res,
  )
  if (!body) return
  // General knowledge never holds a customer's details; those stay in the customer's file.
  const found = personalDetails(`${body.title}\n${body.text}`)
  if (found.length) {
    res.status(422).json({ error: `יש כאן פרטים אישיים (${found.join(', ')}). ידע כללי לא כולל פרטים של לקוח: הם נשארים בתיק הלקוח.` })
    return
  }
  const admin = adminOf(res)
  const item = await KnowledgeItem.create({
    title: body.title,
    category: body.category,
    audience: body.audience,
    personas: body.personas,
    source: 'feedback',
    method: body.text,
    status: 'ready',
    progress: 1,
    by: admin.name,
  })
  changed()
  await logAction({ kind: 'knowledge', actor: admin.name, actorId: admin.id, text: `כלל חדש: ${body.title}`, result: 'done', detail: body.audience })
  res.status(201).json({ item: view(item) })
})

// ---------- Adi's knowledge: publish after a test, and go back (PDF task 59) ----------

brainRouter.post('/brain/adi/publish', async (req, res) => {
  const body = parseBody(z.object({ note: z.string().trim().max(200).default('') }), req, res)
  if (!body) return
  const admin = adminOf(res)
  const out = await publishKnowledge(admin.name, body.note)
  if ('error' in out) {
    res.status(out.status).json({ error: out.error })
    return
  }
  await logAction({ kind: 'knowledge', actor: admin.name, actorId: admin.id, text: `הידע של עדי, גרסה ${out.release.number} (${out.release.items.length} פריטים)${out.release.note ? `: ${out.release.note}` : ''}`, result: 'done', detail: 'publish' })
  res.json({ adi: await knowledgeStatus() })
})

brainRouter.post('/brain/adi/restore', async (req, res) => {
  const body = parseBody(z.object({ number: z.number().int().positive() }), req, res)
  if (!body) return
  const admin = adminOf(res)
  const out = await restoreKnowledge(body.number, admin.name)
  if ('error' in out) {
    res.status(out.status).json({ error: out.error })
    return
  }
  await logAction({ kind: 'knowledge', actor: admin.name, actorId: admin.id, text: `הידע של עדי חזר לגרסה ${body.number} (עכשיו גרסה ${out.release.number})`, result: 'done', detail: 'restore' })
  res.json({ adi: await knowledgeStatus() })
})

// ---------- One item ----------

brainRouter.post('/brain/:id/learn', async (req, res) => {
  const item = await findItem(req.params.id, res)
  if (!item) return
  if (item.source === 'feedback') {
    res.status(409).json({ error: 'כלל שנכתב בידי הצוות לא נלמד מחדש. אפשר לערוך אותו.' })
    return
  }
  if (item.status === 'processing' && Date.now() - item.updatedAt.getTime() < 60_000) {
    res.json({ item: view(item) })
    return
  }
  if (item.source !== 'text' && !(await headObject(item.key))) {
    res.status(409).json({ error: 'ההעלאה לא הגיעה לאחסון. נסו שוב.' })
    return
  }
  item.status = 'processing'
  item.progress = 0
  item.error = ''
  await item.save()
  void learn(item.id as string)
  res.status(202).json({ item: view(item) })
})

brainRouter.patch('/brain/:id', async (req, res) => {
  const body = parseBody(
    z.object({
      title: z.string().trim().min(1).max(200).optional(),
      personas: z.array(z.enum(COACH_PERSONAS)).optional(),
      category: z.enum(KNOWLEDGE_CATEGORIES).optional(),
      audience: z.enum(KNOWLEDGE_AUDIENCES).optional(),
      method: z.string().trim().max(28_000, 'הטקסט ארוך מדי').optional(),
      enabled: z.boolean().optional(),
    }),
    req,
    res,
  )
  if (!body) return
  const item = await findItem(req.params.id, res)
  if (!item) return
  const admin = adminOf(res)
  if (item.source === 'feedback' && body.method !== undefined) {
    const found = personalDetails(body.method)
    if (found.length) {
      res.status(422).json({ error: `יש כאן פרטים אישיים (${found.join(', ')}). ידע כללי לא כולל פרטים של לקוח.` })
      return
    }
  }
  // What changes, in the words of the version list.
  const why = [
    body.method !== undefined && body.method !== item.method && 'עריכת הטקסט',
    body.title !== undefined && body.title !== item.title && 'שינוי כותרת',
    body.category !== undefined && body.category !== item.category && 'שינוי סוג',
    body.audience !== undefined && body.audience !== item.audience && 'שינוי מי לומד',
    body.personas !== undefined && [...body.personas].sort().join() !== [...item.personas].sort().join() && 'שינוי מאמנים',
  ].filter((x): x is string => typeof x === 'string')
  if (why.length) keepVersion(item, admin.name, why.join(', '))
  if (body.title !== undefined) item.title = body.title
  if (body.personas !== undefined) item.set('personas', body.personas as CoachPersona[])
  if (body.category !== undefined) item.category = body.category
  if (body.audience !== undefined) item.audience = body.audience
  if (body.method !== undefined) item.method = body.method
  if (body.enabled !== undefined) item.enabled = body.enabled
  await item.save()
  changed()
  res.json({ item: view(item) })
})

/** The full text of the earlier versions of one item. */
brainRouter.get('/brain/:id/versions', async (req, res) => {
  const item = await findItem(req.params.id, res)
  if (!item) return
  res.json({ versions: item.versions.map((v, index) => ({ index, title: v.title, category: v.category, audience: v.audience, personas: [...v.personas], method: v.method, at: v.at, by: v.by, why: v.why })).reverse() })
})

/** An earlier version comes back; the current one is kept as a version too, so nothing is lost. */
brainRouter.post('/brain/:id/versions/:index/restore', async (req, res) => {
  const item = await findItem(req.params.id, res)
  if (!item) return
  const index = Number(req.params.index)
  const old = Number.isInteger(index) ? item.versions[index] : undefined
  if (!old) {
    res.status(404).json({ error: 'הגרסה לא נמצאה' })
    return
  }
  const admin = adminOf(res)
  const back = { title: old.title, method: old.method, category: old.category, audience: old.audience, personas: [...old.personas] as CoachPersona[], at: old.at }
  keepVersion(item, admin.name, 'חזרה לגרסה קודמת')
  item.title = back.title
  item.method = back.method
  item.category = back.category
  item.audience = back.audience
  item.set('personas', back.personas)
  if (item.status !== 'ready') {
    item.status = 'ready'
    item.error = ''
    item.progress = 1
  }
  await item.save()
  changed()
  await logAction({ kind: 'knowledge', actor: admin.name, actorId: admin.id, text: `„${item.title}” חזר לגרסה מ-${back.at.toISOString().slice(0, 10)}`, result: 'done', detail: 'item' })
  res.json({ item: view(item) })
})

brainRouter.delete('/brain/:id', async (req, res) => {
  const item = await findItem(req.params.id, res)
  if (!item) return
  if (item.key) await deleteObject(item.key).catch(() => undefined)
  await item.deleteOne()
  changed()
  res.json({ ok: true })
})
