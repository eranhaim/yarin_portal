import { randomUUID } from 'node:crypto'
import type { Response } from 'express'
import { isValidObjectId, type Types } from 'mongoose'
import { z } from 'zod'
import { BusinessDoc, businessDocKey, DOC_SLOT_KEYS, MAX_BUSINESS_DOCS, toBusinessDocView, type BusinessDocDoc } from '../models/BusinessDoc.ts'
import { deleteObject, deleteObjects, headObject, signedUploadUrl, storageEnabled } from '../storage.ts'
import { MAX_UPLOAD_BYTES, safeFileName, titleFromFileName } from '../uploads.ts'

// Documents that the customer or the team add to "מסמכי העסק" by hand, the same for both sides:
//   a link:  POST …/business-docs { kind: 'link', … }             -> the document
//   a file:  POST …/business-docs { kind: 'file', … }             -> a "pending" document and a signed upload URL
//            the browser PUTs the file straight to the bucket, then
//            POST …/business-docs/:id/complete                    -> checks the object exists and marks it "ready"

const httpUrl = z
  .string()
  .trim()
  .max(2000, 'הקישור ארוך מדי')
  .refine((value) => {
    try {
      return ['http:', 'https:'].includes(new URL(value).protocol)
    } catch {
      return false
    }
  }, 'הדביקו קישור מלא, שמתחיל ב-https://')

const base = {
  slot: z.enum(DOC_SLOT_KEYS),
  note: z.string().trim().max(1000, 'ההערה ארוכה מדי').default(''),
}

export const addDocBody = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('link'), ...base, title: z.string().trim().min(1, 'כתבו שם למסמך').max(200, 'השם ארוך מדי'), url: httpUrl }),
  z.object({
    kind: z.literal('file'),
    ...base,
    title: z.string().trim().max(200, 'השם ארוך מדי').default(''),
    fileName: z.string().trim().min(1).max(255),
    contentType: z.string().trim().max(200).default('application/octet-stream'),
    size: z.number().int().positive().max(MAX_UPLOAD_BYTES, 'גודל קובץ מקסימלי: 5GB'),
  }),
])

const DAY = 86_400_000

/** Removes uploads that never finished (a closed tab, a lost connection) after a day. */
async function dropStale(customerId: Types.ObjectId): Promise<void> {
  const stale = await BusinessDoc.find({ customerId, status: 'pending', createdAt: { $lt: new Date(Date.now() - DAY) } })
  if (stale.length === 0) return
  await deleteObjects(stale.map((d) => d.key).filter(Boolean)).catch((err) => console.warn('Could not delete stale document uploads', err))
  await BusinessDoc.deleteMany({ _id: { $in: stale.map((d) => d._id) } })
}

export async function addDoc(
  customerId: Types.ObjectId,
  who: { addedBy: 'customer' | 'team'; byName: string },
  body: z.infer<typeof addDocBody>,
  res: Response,
): Promise<void> {
  await dropStale(customerId)
  if ((await BusinessDoc.countDocuments({ customerId })) >= MAX_BUSINESS_DOCS) {
    res.status(409).json({ error: `אפשר לשמור עד ${MAX_BUSINESS_DOCS} מסמכים. מחקו מסמך ישן ונסו שוב.` })
    return
  }
  if (body.kind === 'link') {
    const doc = await BusinessDoc.create({ customerId, slot: body.slot, kind: 'link', title: body.title, note: body.note, url: body.url, status: 'ready', ...who })
    res.status(201).json({ doc: await toBusinessDocView(doc) })
    return
  }
  if (!storageEnabled) {
    res.status(503).json({ error: 'אחסון הקבצים לא מוגדר' })
    return
  }
  const key = businessDocKey(customerId, safeFileName(body.fileName), randomUUID())
  const doc = await BusinessDoc.create({
    customerId,
    slot: body.slot,
    kind: 'file',
    title: body.title || titleFromFileName(body.fileName),
    note: body.note,
    key,
    fileName: body.fileName,
    contentType: body.contentType,
    size: body.size,
    status: 'pending',
    ...who,
  })
  res.status(201).json({
    doc: { id: doc.id as string },
    upload: { url: await signedUploadUrl(key, body.contentType), method: 'PUT', headers: { 'Content-Type': body.contentType } },
  })
}

/** The document, when it belongs to the customer (any customer, for the team). Answers 404 otherwise. */
export async function findDoc(id: string, customerId: Types.ObjectId | null, res: Response): Promise<BusinessDocDoc | null> {
  const doc = isValidObjectId(id) ? await BusinessDoc.findOne(customerId ? { _id: id, customerId } : { _id: id }) : null
  if (!doc) res.status(404).json({ error: 'המסמך לא נמצא' })
  return doc
}

export async function completeDoc(doc: BusinessDocDoc, res: Response): Promise<void> {
  if (doc.status !== 'ready') {
    const head = await headObject(doc.key)
    if (!head) {
      res.status(409).json({ error: 'ההעלאה לא הגיעה לאחסון. נסו שוב.' })
      return
    }
    doc.size = head.size
    doc.status = 'ready'
    await doc.save()
  }
  res.json({ doc: await toBusinessDocView(doc) })
}

export async function removeDoc(doc: BusinessDocDoc, res: Response): Promise<void> {
  const key = doc.key
  await doc.deleteOne()
  if (key) await deleteObject(key).catch((err) => console.warn('Could not delete a business document file', err))
  res.json({ ok: true })
}
