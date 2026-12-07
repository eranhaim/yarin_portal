import { randomUUID } from 'node:crypto'
import { Router, type Response } from 'express'
import { isValidObjectId } from 'mongoose'
import { z } from 'zod'
import { aiEnabled } from '../../ai/claude.ts'
import { kindOf } from '../../ai/files.ts'
import { speechEta, speechMode } from '../../ai/speech.ts'
import { adminOf } from '../../auth/admin.ts'
import { israelDay } from '../../game/crm.ts'
import { parseBody } from '../../http.ts'
import { draftView, MAX_TRANSCRIPT, runDraft } from '../../meetingDraft.ts'
import { Customer } from '../../models/Customer.ts'
import { MeetingDraft } from '../../models/MeetingDraft.ts'
import { deleteObject, headObject, signedUploadUrl, storageEnabled } from '../../storage.ts'
import { safeFileName } from '../../uploads.ts'

// The AI meeting summary (PDF task 48): the mentor pastes a transcript or uploads a recording, confirms that the
// participant agreed, and gets a draft of the summary form to check and save. Nothing reaches the participant here.
// The mentor can also record their own feedback in the browser (PDF task 44); it becomes the same draft.
export const meetingDraftRouter = Router()

/** A long Zoom recording with video. */
const MAX_RECORDING = 2 * 1024 ** 3

const base = {
  day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'תאריך'),
  with: z.enum(['yarin', 'oren', 'both']),
  /** "feedback": the mentor records their own feedback (PDF task 44); there is no other voice, so no consent. */
  kind: z.enum(['meeting', 'feedback']).default('meeting'),
  consent: z.boolean().default(false),
}
const draftBody = z.discriminatedUnion('source', [
  z.object({ ...base, source: z.literal('text'), transcript: z.string().trim().min(200, 'התמלול קצר מדי לסיכום').max(MAX_TRANSCRIPT, 'התמלול ארוך מדי') }),
  z.object({
    ...base,
    source: z.literal('recording'),
    name: z.string().trim().min(1).max(200),
    contentType: z.string().max(200).default(''),
    size: z.number().int().positive().max(MAX_RECORDING, 'גודל מקסימלי להקלטה: 2GB'),
  }),
])

/** Whether drafts can be written here, and how. */
meetingDraftRouter.get('/adi/meeting-drafts/status', (_req, res) => {
  res.json({ ai: aiEnabled, recordings: aiEnabled && storageEnabled && speechMode() !== 'off', etaPerHour: speechEta(3600) })
})

meetingDraftRouter.post('/adi/customers/:id/meeting-drafts', async (req, res) => {
  const body = parseBody(draftBody, req, res)
  if (!body) return
  const customer = isValidObjectId(req.params.id) ? await Customer.findById(req.params.id) : null
  if (!customer) {
    res.status(404).json({ error: 'הלקוח לא נמצא' })
    return
  }
  if (!aiEnabled) {
    res.status(503).json({ error: 'ה-AI לא מחובר בשרת הזה.' })
    return
  }
  if (body.kind === 'meeting' && !body.consent) {
    res.status(400).json({ error: 'צריך לאשר שהמשתתף/ת הסכים/ה להקלטה ולסיכום' })
    return
  }
  if (body.day > israelDay(new Date())) {
    res.status(400).json({ error: 'תאריך הפגישה עוד לא הגיע.' })
    return
  }
  // An upload that never finished leaves a file behind: it is removed after a day.
  const stale = await MeetingDraft.find({ status: 'uploading', createdAt: { $lt: new Date(Date.now() - 86_400_000) } }).limit(20)
  for (const old of stale) {
    if (old.key) await deleteObject(old.key).catch(() => undefined)
    await old.deleteOne()
  }
  const by = adminOf(res).name
  const common = { customerId: customer._id, day: body.day, with: body.with, kind: body.kind, consentBy: by, consentAt: new Date(), by }
  if (body.source === 'text') {
    const draft = await MeetingDraft.create({ ...common, source: 'text', transcript: body.transcript, status: 'writing' })
    void runDraft(draft.id as string)
    res.status(202).json({ draft: draftView(draft) })
    return
  }
  if (!storageEnabled || speechMode() === 'off') {
    res.status(503).json({ error: 'אין כאן זיהוי דיבור או אחסון להקלטות. אפשר להדביק תמלול במקום.' })
    return
  }
  const contentType = body.contentType || 'application/octet-stream'
  if (kindOf({ name: body.name, contentType }) !== 'media') {
    res.status(415).json({ error: 'אפשר להעלות הקלטה או סרטון (למשל mp3, m4a, mp4 של זום).' })
    return
  }
  const key = `meeting-recordings/${customer.id as string}/${randomUUID()}-${safeFileName(body.name)}`
  const draft = await MeetingDraft.create({ ...common, source: 'recording', fileName: body.name, size: body.size, key, status: 'uploading' })
  res.status(201).json({ draft: draftView(draft), upload: { url: await signedUploadUrl(key, contentType), headers: { 'Content-Type': contentType } } })
})

async function findDraft(id: string, res: Response) {
  const draft = isValidObjectId(id) ? await MeetingDraft.findById(id) : null
  if (!draft) res.status(404).json({ error: 'הטיוטה לא נמצאה' })
  return draft
}

/** The upload of the recording finished: write it down and summarize it. */
meetingDraftRouter.post('/adi/meeting-drafts/:id/start', async (req, res) => {
  const draft = await findDraft(req.params.id, res)
  if (!draft) return
  if (draft.status !== 'uploading') {
    res.json({ draft: draftView(draft) })
    return
  }
  if (!(await headObject(draft.key))) {
    res.status(409).json({ error: 'ההקלטה לא הגיעה לאחסון. נסו שוב.' })
    return
  }
  draft.status = 'listening'
  await draft.save()
  void runDraft(draft.id as string)
  res.status(202).json({ draft: draftView(draft) })
})

meetingDraftRouter.get('/adi/meeting-drafts/:id', async (req, res) => {
  const draft = await findDraft(req.params.id, res)
  if (draft) res.json({ draft: draftView(draft) })
})

/** The latest drafts of a participant (to come back to a draft after the page was closed). */
meetingDraftRouter.get('/adi/customers/:id/meeting-drafts', async (req, res) => {
  if (!isValidObjectId(req.params.id)) {
    res.status(404).json({ error: 'הלקוח לא נמצא' })
    return
  }
  const drafts = await MeetingDraft.find({ customerId: req.params.id, status: { $ne: 'uploading' } })
    .sort({ createdAt: -1 })
    .limit(5)
  res.json({ drafts: drafts.map(draftView) })
})
