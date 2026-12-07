import express, { Router, type Response } from 'express'
import { isValidObjectId, Types } from 'mongoose'
import { z } from 'zod'
import { sendAiError } from '../../ai/claude.ts'
import { adminOf } from '../../auth/admin.ts'
import { fileText, googleDocText, ImportError, MAX_IMPORT_TEXT, splitHistory, SPLIT_MODES } from '../../history/import.ts'
import { parseBody } from '../../http.ts'
import { logAction } from '../../models/ActionLog.ts'
import { Customer } from '../../models/Customer.ts'
import { HISTORY_KINDS, HISTORY_SOURCES, HistoryItem, MAX_HISTORY_ITEMS, MAX_HISTORY_TEXT, type HistoryItemDoc } from '../../models/HistoryItem.ts'

// "ייבוא היסטוריית לקוחות קיימים" (PDF task 70), the team's side. Reading and splitting save nothing: the team
// sees the items, changes them, and only then saves them in the customer's file.
export const historyRouter = Router()

const MAX_FILE = 20 * 1024 * 1024

async function findCustomer(id: string, res: Response) {
  const customer = isValidObjectId(id) ? await Customer.findById(id) : null
  if (!customer) res.status(404).json({ error: 'הלקוח לא נמצא' })
  return customer
}

/** Sends the error of a reading or a split; other errors go to the app's error handler. */
function sendImportError(err: unknown, res: Response): void {
  if (err instanceof ImportError) {
    res.status(err.status).json({ error: err.message })
    return
  }
  if (sendAiError(err, res)) return
  throw err
}

const byName = (res: Response) => {
  const admin = adminOf(res)
  return admin.owner ? 'ירין ואורן' : admin.name
}

const dayDate = (day: string) => (day ? new Date(`${day}T12:00:00Z`) : null)

function view(item: HistoryItemDoc) {
  return {
    id: item.id as string,
    importId: item.importId.toString(),
    kind: item.kind,
    day: item.at ? item.at.toISOString().slice(0, 10) : '',
    title: item.title,
    text: item.text,
    source: item.source,
    sourceName: item.sourceName,
    shared: item.shared,
    aiUse: item.aiUse,
    by: item.by,
    createdAt: item.createdAt,
  }
}

historyRouter.get('/customers/:id/history', async (req, res) => {
  const customer = await findCustomer(req.params.id, res)
  if (!customer) return
  const items = await HistoryItem.find({ customerId: customer._id }).sort({ at: -1, createdAt: -1 }).limit(MAX_HISTORY_ITEMS)
  // Items without a day come last, in the order they were saved.
  const dated = items.filter((i) => i.at)
  const undated = items.filter((i) => !i.at)
  const imports = new Map<string, { id: string; at: Date; by: string; sourceName: string; count: number }>()
  for (const item of items) {
    const key = item.importId.toString()
    const entry = imports.get(key) ?? { id: key, at: item.createdAt, by: item.by, sourceName: item.sourceName, count: 0 }
    entry.count += 1
    if (item.createdAt < entry.at) entry.at = item.createdAt
    imports.set(key, entry)
  }
  res.json({
    items: [...dated, ...undated].map(view),
    imports: [...imports.values()].sort((a, b) => b.at.getTime() - a.at.getTime()),
  })
})

// ---------- Reading (nothing is saved) ----------

historyRouter.post('/customers/:id/history/read-file', express.raw({ type: () => true, limit: MAX_FILE }), async (req, res) => {
  const customer = await findCustomer(req.params.id, res)
  if (!customer) return
  const name = typeof req.query.name === 'string' ? req.query.name.trim().slice(0, 200) : ''
  const type = typeof req.query.type === 'string' ? req.query.type.slice(0, 200) : ''
  if (!name || !Buffer.isBuffer(req.body) || req.body.length === 0) {
    res.status(400).json({ error: 'לא התקבל קובץ' })
    return
  }
  try {
    res.json({ name, text: (await fileText(req.body, name, type)).slice(0, MAX_IMPORT_TEXT) })
  } catch (err) {
    sendImportError(err, res)
  }
})

const linkSchema = z.object({ url: z.string().trim().min(1, 'הדביקו קישור').max(2000) })

historyRouter.post('/customers/:id/history/read-link', async (req, res) => {
  const body = parseBody(linkSchema, req, res)
  if (!body) return
  const customer = await findCustomer(req.params.id, res)
  if (!customer) return
  try {
    const doc = await googleDocText(body.url)
    res.json({ name: doc.name, text: doc.text.slice(0, MAX_IMPORT_TEXT) })
  } catch (err) {
    sendImportError(err, res)
  }
})

const splitSchema = z.object({
  text: z.string().trim().min(1, 'אין טקסט לחלק').max(MAX_IMPORT_TEXT, 'הטקסט ארוך מדי. חלקו אותו לכמה ייבואים.'),
  mode: z.enum(SPLIT_MODES),
})

historyRouter.post('/customers/:id/history/split', async (req, res) => {
  const body = parseBody(splitSchema, req, res)
  if (!body) return
  const customer = await findCustomer(req.params.id, res)
  if (!customer) return
  try {
    res.json({ items: await splitHistory(body.text, body.mode) })
  } catch (err) {
    sendImportError(err, res)
  }
})

// ---------- Saving ----------

const day = z.union([z.literal(''), z.iso.date('תאריך לא תקין')])
const itemSchema = z.object({
  kind: z.enum(HISTORY_KINDS),
  day,
  title: z.string().trim().min(1, 'לכל פריט צריך כותרת').max(200),
  text: z.string().trim().min(1, 'פריט בלי טקסט').max(MAX_HISTORY_TEXT, 'פריט ארוך מדי'),
  shared: z.boolean(),
  aiUse: z.boolean(),
})
const saveSchema = z.object({
  source: z.enum(HISTORY_SOURCES),
  sourceName: z.string().trim().max(300).default(''),
  items: z.array(itemSchema).min(1, 'אין פריטים לשמור').max(200, 'עד 200 פריטים בייבוא אחד'),
})

historyRouter.post('/customers/:id/history', async (req, res) => {
  const body = parseBody(saveSchema, req, res)
  if (!body) return
  const customer = await findCustomer(req.params.id, res)
  if (!customer) return
  const have = await HistoryItem.countDocuments({ customerId: customer._id })
  if (have + body.items.length > MAX_HISTORY_ITEMS) {
    res.status(409).json({ error: `בתיק יש כבר ${have} פריטים. אפשר עד ${MAX_HISTORY_ITEMS}.` })
    return
  }
  const importId = new Types.ObjectId()
  const by = byName(res)
  await HistoryItem.insertMany(
    body.items.map((item) => ({
      customerId: customer._id,
      importId,
      kind: item.kind,
      at: dayDate(item.day),
      title: item.title,
      text: item.text,
      source: body.source,
      sourceName: body.sourceName,
      shared: item.shared,
      aiUse: item.aiUse,
      by,
    })),
  )
  const admin = adminOf(res)
  const shared = body.items.filter((i) => i.shared).length
  await logAction({
    kind: 'historyImport',
    actor: admin.name,
    actorId: admin.id,
    customerId: customer._id,
    to: customer.name,
    text: `ייבוא היסטוריה: ${body.items.length} פריטים${body.sourceName ? ` (${body.sourceName})` : ''}. הלקוח רואה ${shared} מהם.`,
    result: 'done',
  })
  res.status(201).json({ importId: importId.toString(), saved: body.items.length })
})

const patchSchema = itemSchema.partial().refine((v) => Object.keys(v).length > 0, 'אין מה לעדכן')

async function findItem(id: string, res: Response) {
  const item = isValidObjectId(id) ? await HistoryItem.findById(id) : null
  if (!item) res.status(404).json({ error: 'הפריט לא נמצא' })
  return item
}

historyRouter.patch('/history/:id', async (req, res) => {
  const body = parseBody(patchSchema, req, res)
  if (!body) return
  const item = await findItem(req.params.id, res)
  if (!item) return
  const { day: newDay, ...rest } = body
  item.set(rest)
  if (newDay !== undefined) item.at = dayDate(newDay)
  await item.save()
  res.json({ item: view(item) })
})

historyRouter.delete('/history/:id', async (req, res) => {
  const item = await findItem(req.params.id, res)
  if (!item) return
  await item.deleteOne()
  res.json({ ok: true })
})

/** Takes a whole import back (for an import that went wrong). */
historyRouter.delete('/customers/:id/history/imports/:importId', async (req, res) => {
  const customer = await findCustomer(req.params.id, res)
  if (!customer) return
  if (!isValidObjectId(req.params.importId)) {
    res.status(404).json({ error: 'הייבוא לא נמצא' })
    return
  }
  const { deletedCount } = await HistoryItem.deleteMany({ customerId: customer._id, importId: req.params.importId })
  if (deletedCount === 0) {
    res.status(404).json({ error: 'הייבוא לא נמצא' })
    return
  }
  const admin = adminOf(res)
  await logAction({
    kind: 'historyImport',
    actor: admin.name,
    actorId: admin.id,
    customerId: customer._id,
    to: customer.name,
    text: `ביטול ייבוא היסטוריה: ${deletedCount} פריטים נמחקו מהתיק.`,
    result: 'done',
  })
  res.json({ deleted: deletedCount })
})
