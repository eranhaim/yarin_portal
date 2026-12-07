import { model, Schema, type HydratedDocument, type InferSchemaType, type Types } from 'mongoose'
import { deleteObjects, signedUrl } from '../storage.ts'

// "מסמכי העסק" (PDF task 13): one place for the business documents of a customer, in fixed slots (avatar, offer,
// messages, ...). Lesson work and follow-up hand-ins come in by themselves (see docs/center.ts). This model holds
// only the documents that the customer or the team added by hand: a file in the bucket or a link.
//
// Files live in the bucket under docs/<customerId>/…

// The 16 folders of the plan (PDF task 13, "מסמכי העסק שלי"), in its order, and "other".
export const DOC_SLOT_KEYS = [
  'startMap',
  'moneyMap',
  'diagnosisMap',
  'avatar',
  'research',
  'offer',
  'brand',
  'messages',
  'scripts',
  'ideas',
  'hooks',
  'modeling',
  'salesScripts',
  'objections',
  'meetings',
  'workPlans',
  'other',
] as const
export type DocSlotKey = (typeof DOC_SLOT_KEYS)[number]
export const isDocSlot = (value: unknown): value is DocSlotKey => typeof value === 'string' && (DOC_SLOT_KEYS as readonly string[]).includes(value)

const businessDocSchema = new Schema(
  {
    customerId: { type: Schema.Types.ObjectId, ref: 'Customer', required: true },
    slot: { type: String, enum: DOC_SLOT_KEYS, required: true },
    kind: { type: String, enum: ['file', 'link'], required: true },
    title: { type: String, required: true, trim: true, maxlength: 200 },
    note: { type: String, trim: true, default: '', maxlength: 1000 },
    // A link: its address.
    url: { type: String, default: '', maxlength: 2000 },
    // A file: its object in the bucket.
    key: { type: String, default: '' },
    fileName: { type: String, default: '', maxlength: 255 },
    contentType: { type: String, default: '', maxlength: 200 },
    size: { type: Number, default: 0 },
    // "pending" until the browser finishes the upload to the bucket. Links are "ready" at once.
    status: { type: String, enum: ['pending', 'ready'], default: 'ready' },
    // Who added it: the customer, or Yarin and the team.
    addedBy: { type: String, enum: ['customer', 'team'], required: true },
    byName: { type: String, default: '', maxlength: 120 },
  },
  { timestamps: true },
)

businessDocSchema.index({ customerId: 1, createdAt: -1 })

export type BusinessDocDoc = HydratedDocument<InferSchemaType<typeof businessDocSchema>>

export const BusinessDoc = model('BusinessDoc', businessDocSchema)

/** At most this many added documents per customer. */
export const MAX_BUSINESS_DOCS = 300

export const businessDocKey = (customerId: Types.ObjectId | string, safeName: string, id: string) => `docs/${customerId.toString()}/${id}-${safeName}`

export async function toBusinessDocView(d: BusinessDocDoc) {
  const file =
    d.kind === 'file' && d.key
      ? await Promise.all([signedUrl(d.key).catch(() => null), signedUrl(d.key, { downloadName: d.fileName }).catch(() => null)])
      : null
  return {
    id: d.id as string,
    slot: d.slot as DocSlotKey,
    kind: d.kind as 'file' | 'link',
    title: d.title,
    note: d.note,
    url: d.kind === 'link' ? d.url : (file?.[0] ?? null),
    downloadUrl: file?.[1] ?? null,
    fileName: d.fileName,
    contentType: d.contentType,
    size: d.size,
    addedBy: d.addedBy as 'customer' | 'team',
    byName: d.byName,
    at: d.createdAt,
  }
}

export type BusinessDocView = Awaited<ReturnType<typeof toBusinessDocView>>

/** Deletes the documents and their files in the bucket. */
export async function deleteBusinessDocs(docs: BusinessDocDoc[]): Promise<void> {
  if (docs.length === 0) return
  const keys = docs.map((d) => d.key).filter(Boolean)
  if (keys.length) await deleteObjects(keys).catch((err) => console.warn('Could not delete business document files', err))
  await BusinessDoc.deleteMany({ _id: { $in: docs.map((d) => d._id) } })
}
