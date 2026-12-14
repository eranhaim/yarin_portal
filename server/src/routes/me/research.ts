import { randomUUID } from 'node:crypto'
import { Router, type Response } from 'express'
import { isValidObjectId } from 'mongoose'
import { z } from 'zod'
import { aiWorks, sendAiError, useAiQuota } from '../../ai/claude.ts'
import { kindOf } from '../../ai/files.ts'
import { callSummary, callView, itemView, recordingReady, researchView, runCall, startReading } from '../../content/research.ts'
import { israelDay } from '../../game/crm.ts'
import { parseBody } from '../../http.ts'
import { CrmLead } from '../../models/Business.ts'
import {
  AvatarItem,
  AvatarState,
  CALL_KINDS,
  CALL_WHO,
  callKey,
  RESEARCH_CATEGORIES,
  RESEARCH_LIMITS,
  ResearchCall,
  type ResearchCallDoc,
} from '../../models/Research.ts'
import { deleteObject, headObject, signedUploadUrl } from '../../storage.ts'
import { safeFileName } from '../../uploads.ts'
import { customerOf, planOf } from './shared.ts'

// "אווטאר ומחקר" (Yarin's list of 12/10, items 3 and 4), the customer's side: one view of the avatar with the
// questions to ask the audience next to every category, the research and sales calls (a recording made here, an
// uploaded file or a pasted transcript), and the findings that the customer approves into the avatar.
// Everything belongs to the signed-in customer; a call or an item of someone else answers "not found".
// Nothing enters the avatar without the customer: the AI only proposes.
export const researchRouter = Router()

const MB = 1024 ** 2
const DAY = /^\d{4}-\d{2}-\d{2}$/

const title = z.string().trim().min(1, 'תנו שם לשיחה').max(RESEARCH_LIMITS.title, `עד ${RESEARCH_LIMITS.title} תווים`)
const day = z.string().regex(DAY, 'תאריך לא תקין')
const leadId = z
  .string()
  .refine((v) => isValidObjectId(v), 'ליד לא תקין')
  .nullable()
const common = {
  kind: z.enum(CALL_KINDS),
  title,
  on: day.optional(),
  who: z.enum(CALL_WHO).default(''),
  leadId: leadId.default(null),
  /** Start the AI's reading as soon as there is a transcript. */
  analyze: z.boolean().default(true),
}
const CONSENT = 'סמנו שהמשתתפים יודעים שהשיחה מוקלטת ומסכימים לכך'
const consent = z.literal(true, { error: CONSENT })

const createSchema = z.discriminatedUnion('source', [
  z.object({
    ...common,
    source: z.literal('text'),
    transcript: z.string().trim().min(40, 'הדביקו את התמלול של השיחה, או סיכום מפורט שלה').max(RESEARCH_LIMITS.transcript, 'התמלול ארוך מדי'),
  }),
  z.object({
    ...common,
    source: z.enum(['record', 'upload']),
    consent,
    name: z.string().trim().min(1).max(200),
    contentType: z.string().max(200).default(''),
    size: z.number().int().positive().max(RESEARCH_LIMITS.bytes, `ההקלטה גדולה מדי (עד ${RESEARCH_LIMITS.bytes / MB}MB)`),
  }),
])

const editSchema = z
  .object({
    title,
    on: day,
    who: z.enum(CALL_WHO),
    kind: z.enum(CALL_KINDS),
    leadId,
    /** The customer may fix what the speech recognition heard, or what they pasted. */
    transcript: z.string().trim().max(RESEARCH_LIMITS.transcript, 'התמלול ארוך מדי'),
  })
  .partial()

const itemText = z.string().trim().min(2, 'כתבו את הממצא').max(RESEARCH_LIMITS.item, `עד ${RESEARCH_LIMITS.item} תווים`)
const quoteText = z.string().trim().max(RESEARCH_LIMITS.quote, `עד ${RESEARCH_LIMITS.quote} תווים`).default('')
const itemSchema = z.object({ category: z.enum(RESEARCH_CATEGORIES), text: itemText, quote: quoteText, callId: z.string().optional() })
const itemEditSchema = z.object({ category: z.enum(RESEARCH_CATEGORIES), text: itemText, quote: quoteText }).partial()
const findingSchema = z.object({
  action: z.enum(['add', 'dismiss', 'reopen']),
  /** The customer may fix the wording, or move it to another category, before it enters the avatar. */
  text: itemText.optional(),
  category: z.enum(RESEARCH_CATEGORIES).optional(),
})

async function findCall(id: string, res: Response): Promise<ResearchCallDoc | null> {
  const call = isValidObjectId(id) ? await ResearchCall.findOne({ _id: id, customerId: customerOf(res)._id }) : null
  if (!call) res.status(404).json({ error: 'השיחה לא נמצאה' })
  return call
}

/** The lead must be the customer's own. Returns undefined (after a 400) when it is not. */
async function ownLead(id: string | null, res: Response): Promise<string | null | undefined> {
  if (!id) return null
  const lead = await CrmLead.exists({ _id: id, customerId: customerOf(res)._id })
  if (!lead) {
    res.status(400).json({ error: 'הליד לא נמצא ב-CRM שלכם', fields: { leadId: 'ליד לא נמצא' } })
    return undefined
  }
  return id
}

const room = async (res: Response) => {
  if ((await AvatarItem.countDocuments({ customerId: customerOf(res)._id })) < RESEARCH_LIMITS.items) return true
  res.status(409).json({ error: 'האווטאר מלא. מחקו ממצאים ישנים כדי להוסיף חדשים.' })
  return false
}

// ---------- The page ----------

researchRouter.get('/research', async (_req, res) => {
  const customer = customerOf(res)
  const [view, leads] = await Promise.all([
    researchView(customer, await planOf(customer)),
    CrmLead.find({ customerId: customer._id }).sort({ updatedAt: -1 }).limit(300).select('name status'),
  ])
  res.json({ ...view, leads: leads.map((l) => ({ id: l.id as string, name: l.name, status: l.status })) })
})

/** "I move on with a first avatar": it is marked as a hypothesis until enough calls are documented. */
researchRouter.put('/research/hypothesis', async (req, res) => {
  const body = parseBody(z.object({ on: z.boolean() }), req, res)
  if (!body) return
  await AvatarState.updateOne({ customerId: customerOf(res)._id }, { $set: { hypothesis: body.on, hypothesisAt: body.on ? new Date() : null } }, { upsert: true })
  res.json({ ok: true })
})

// ---------- Avatar items ----------

researchRouter.post('/research/items', async (req, res) => {
  const body = parseBody(itemSchema, req, res)
  if (!body) return
  const customerId = customerOf(res)._id
  // From a call (typed by hand while reading its transcript), or with no call at all.
  let call: ResearchCallDoc | null = null
  if (body.callId) {
    call = await findCall(body.callId, res)
    if (!call) return
  }
  if (!(await room(res))) return
  const item = await AvatarItem.create({
    customerId,
    category: body.category,
    text: body.text,
    quote: body.quote,
    source: call ? 'call' : 'manual',
    callId: call?._id ?? null,
    callTitle: call?.title ?? '',
    callKind: call?.kind ?? '',
    callOn: call?.on ?? '',
  })
  // Written while reading a call: the call lists it with the findings that are already in the avatar.
  if (call) {
    call.findings.push({ category: body.category, text: body.text, quote: body.quote, state: 'added', itemId: item._id })
    await call.save()
  }
  res.status(201).json({ item: itemView(item) })
})

researchRouter.patch('/research/items/:id', async (req, res) => {
  const body = parseBody(itemEditSchema, req, res)
  if (!body) return
  const item = isValidObjectId(req.params.id) ? await AvatarItem.findOne({ _id: req.params.id, customerId: customerOf(res)._id }) : null
  if (!item) {
    res.status(404).json({ error: 'הממצא לא נמצא' })
    return
  }
  if (body.category) item.category = body.category
  if (body.text !== undefined) item.text = body.text
  if (body.quote !== undefined) item.quote = body.quote
  await item.save()
  res.json({ item: itemView(item) })
})

researchRouter.delete('/research/items/:id', async (req, res) => {
  const customerId = customerOf(res)._id
  const item = isValidObjectId(req.params.id) ? await AvatarItem.findOneAndDelete({ _id: req.params.id, customerId }) : null
  if (!item) {
    res.status(404).json({ error: 'הממצא לא נמצא' })
    return
  }
  // The finding it came from can be approved again.
  if (item.callId) await ResearchCall.updateOne({ _id: item.callId, customerId, 'findings.itemId': item._id }, { $set: { 'findings.$.state': 'proposed', 'findings.$.itemId': null } })
  res.json({ ok: true })
})

// ---------- Calls ----------

researchRouter.post('/research/calls', async (req, res) => {
  const body = parseBody(createSchema, req, res)
  if (!body) return
  const customer = customerOf(res)
  if ((await ResearchCall.countDocuments({ customerId: customer._id })) >= RESEARCH_LIMITS.calls) {
    res.status(409).json({ error: 'יש לכם הרבה שיחות שמורות. מחקו שיחות ישנות כדי להוסיף חדשות.' })
    return
  }
  const lead = await ownLead(body.leadId, res)
  if (lead === undefined) return
  // An upload that never finished leaves a file behind: it is removed after a day.
  const stale = await ResearchCall.find({ status: 'uploading', createdAt: { $lt: new Date(Date.now() - 86_400_000) } }).limit(20)
  for (const old of stale) {
    if (old.key) await deleteObject(old.key).catch(() => undefined)
    await old.deleteOne()
  }
  const base = { customerId: customer._id, kind: body.kind, title: body.title, on: body.on ?? israelDay(), who: body.who, leadId: lead }

  if (body.source === 'text') {
    const call = await ResearchCall.create({ ...base, source: 'text', transcript: body.transcript, status: 'ready' })
    // The reading is a bonus: when it cannot start (no AI, the limit), the call is still saved.
    let note = ''
    if (body.analyze && aiWorks()) {
      try {
        await useAiQuota(customer._id)
        const started = await startReading(call)
        if (!started.ok) note = started.error
      } catch (err) {
        note = err instanceof Error ? err.message : ''
      }
    }
    res.status(201).json({ call: await callView(call), note })
    return
  }

  if (!(await recordingReady())) {
    res.status(503).json({ error: 'אי אפשר לשמור הקלטות כאן כרגע. הדביקו את התמלול של השיחה במקום.' })
    return
  }
  const today = await ResearchCall.countDocuments({ customerId: customer._id, source: { $ne: 'text' }, createdAt: { $gte: new Date(Date.now() - 86_400_000) } })
  if (today >= RESEARCH_LIMITS.recordingsPerDay) {
    res.status(429).json({ error: `אפשר להעלות עד ${RESEARCH_LIMITS.recordingsPerDay} הקלטות ביום. מחר ממשיכים, או הדביקו תמלול.` })
    return
  }
  const contentType = body.contentType || 'application/octet-stream'
  if (kindOf({ name: body.name, contentType }) !== 'media') {
    res.status(415).json({ error: 'אפשר להעלות הקלטת קול או וידאו (mp3, m4a, wav, ogg, webm, mp4, mov).' })
    return
  }
  const key = callKey(customer.id as string, safeFileName(body.name), randomUUID())
  const call = await ResearchCall.create({
    ...base,
    source: body.source,
    consent: true,
    consentAt: new Date(),
    key,
    fileName: body.name.slice(0, 200),
    contentType: contentType.slice(0, 200),
    size: body.size,
    status: 'uploading',
  })
  res.status(201).json({ call: await callView(call), upload: { url: await signedUploadUrl(key, contentType), headers: { 'Content-Type': contentType } }, analyze: body.analyze })
})

/** The upload finished (or a failed transcription is tried again): write the recording down. */
researchRouter.post('/research/calls/:id/start', async (req, res) => {
  const body = parseBody(z.object({ analyze: z.boolean().default(true) }), req, res)
  if (!body) return
  const call = await findCall(req.params.id, res)
  if (!call) return
  if (!call.key || call.status === 'ready' || (call.status === 'listening' && !(await callView(call)).canRetry)) {
    res.json({ call: await callView(call) })
    return
  }
  const head = await headObject(call.key)
  if (!head) {
    res.status(409).json({ error: 'ההקלטה לא הגיעה עד הסוף. נסו להעלות שוב.' })
    return
  }
  // The signed address does not limit the size, so the file is checked here.
  if (head.size > RESEARCH_LIMITS.bytes) {
    await deleteObject(call.key).catch(() => undefined)
    await call.deleteOne()
    res.status(413).json({ error: `ההקלטה גדולה מדי (עד ${RESEARCH_LIMITS.bytes / MB}MB).` })
    return
  }
  call.size = head.size
  call.status = 'listening'
  call.progress = 0
  call.error = ''
  call.stepAt = new Date()
  await call.save()
  void runCall(call.id as string, body.analyze)
  res.status(202).json({ call: await callView(call) })
})

researchRouter.get('/research/calls/:id', async (req, res) => {
  const call = await findCall(req.params.id, res)
  if (call) res.json({ call: await callView(call) })
})

researchRouter.patch('/research/calls/:id', async (req, res) => {
  const body = parseBody(editSchema, req, res)
  if (!body) return
  const call = await findCall(req.params.id, res)
  if (!call) return
  if (body.leadId !== undefined) {
    const lead = await ownLead(body.leadId, res)
    if (lead === undefined) return
    call.set('leadId', lead)
  }
  if (body.title !== undefined) call.title = body.title
  if (body.on !== undefined) call.on = body.on
  if (body.who !== undefined) call.who = body.who
  if (body.kind !== undefined) call.kind = body.kind
  if (body.transcript !== undefined) {
    // A recording that could not be written down: the customer types or pastes the transcript, and the call is ready.
    if (callSummary(call).status === 'failed') {
      if (body.transcript.length < 40) {
        res.status(400).json({ error: 'הדביקו את התמלול של השיחה, או סיכום מפורט שלה', fields: { transcript: 'הדביקו את התמלול של השיחה, או סיכום מפורט שלה' } })
        return
      }
      call.status = 'ready'
      call.error = ''
      call.progress = 1
    } else if (call.status !== 'ready') {
      res.status(409).json({ error: 'אפשר לערוך את התמלול אחרי שהוא מוכן.' })
      return
    }
    call.transcript = body.transcript
  }
  await call.save()
  // The items that came from this call show its name.
  if (body.title !== undefined || body.on !== undefined || body.kind !== undefined) {
    await AvatarItem.updateMany({ customerId: call.customerId, callId: call._id }, { $set: { callTitle: call.title, callOn: call.on, callKind: call.kind } })
  }
  res.json({ call: await callView(call) })
})

/** Deletes only the recording; the transcript and the findings stay. */
researchRouter.delete('/research/calls/:id/recording', async (req, res) => {
  const call = await findCall(req.params.id, res)
  if (!call) return
  if (call.status === 'listening') {
    res.status(409).json({ error: 'ההקלטה מתומללת עכשיו. חכו שהתמלול יסתיים.' })
    return
  }
  if (call.key) await deleteObject(call.key)
  call.key = ''
  call.size = 0
  // A recording that was never written down leaves nothing behind.
  if (!call.transcript.trim()) {
    await call.deleteOne()
    res.json({ deleted: true })
    return
  }
  call.status = 'ready'
  await call.save()
  res.json({ call: await callView(call) })
})

/** Deletes the call with its recording and transcript. The items that already entered the avatar stay (with the call's name). */
researchRouter.delete('/research/calls/:id', async (req, res) => {
  const call = await findCall(req.params.id, res)
  if (!call) return
  if (call.key) await deleteObject(call.key)
  await call.deleteOne()
  await AvatarItem.updateMany({ customerId: call.customerId, callId: call._id }, { $set: { callId: null } })
  res.json({ ok: true })
})

/** Asks the AI to read the call. It runs in the background; the page follows it with GET. */
researchRouter.post('/research/calls/:id/analyze', async (req, res) => {
  const call = await findCall(req.params.id, res)
  if (!call) return
  if (call.status !== 'ready') {
    res.status(409).json({ error: 'התמלול עוד לא מוכן.' })
    return
  }
  try {
    await useAiQuota(call.customerId)
  } catch (err) {
    if (sendAiError(err, res)) return
    throw err
  }
  const started = await startReading(call)
  if (!started.ok) {
    res.status(started.status).json({ error: started.error, code: started.code, usage: started.usage })
    return
  }
  res.status(202).json({ call: await callView(call) })
})

/** The customer's decision on one proposed finding: into the avatar (as is, or fixed), not relevant, or back to open. */
researchRouter.post('/research/calls/:id/findings/:finding', async (req, res) => {
  const body = parseBody(findingSchema, req, res)
  if (!body) return
  const call = await findCall(req.params.id, res)
  if (!call) return
  const finding = call.findings.find((f) => String(f._id) === req.params.finding)
  if (!finding) {
    res.status(404).json({ error: 'הממצא לא נמצא' })
    return
  }
  if (body.action === 'add') {
    if (finding.state === 'added') {
      res.json({ call: await callView(call) })
      return
    }
    if (!(await room(res))) return
    if (body.text) finding.text = body.text
    if (body.category) finding.category = body.category
    const item = await AvatarItem.create({ customerId: call.customerId, category: finding.category, text: finding.text, quote: finding.quote, source: 'call', callId: call._id, callTitle: call.title, callKind: call.kind, callOn: call.on })
    finding.state = 'added'
    finding.itemId = item._id
  } else {
    // Dismissing (or reopening) a finding that is already in the avatar takes it out of the avatar.
    if (finding.itemId) await AvatarItem.deleteOne({ _id: finding.itemId, customerId: call.customerId })
    finding.itemId = null
    finding.state = body.action === 'dismiss' ? 'dismissed' : 'proposed'
  }
  await call.save()
  res.json({ call: await callView(call) })
})

/** The calls of one lead (for the CRM card). */
researchRouter.get('/research/leads/:leadId/calls', async (req, res) => {
  if (!isValidObjectId(req.params.leadId)) {
    res.json({ calls: [] })
    return
  }
  const calls = await ResearchCall.find({ customerId: customerOf(res)._id, leadId: req.params.leadId, status: { $ne: 'uploading' } })
    .sort({ on: -1, createdAt: -1 })
    .limit(50)
    .select('-transcript')
  res.json({ calls: calls.map(callSummary) })
})
