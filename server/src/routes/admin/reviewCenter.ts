import { randomUUID } from 'node:crypto'
import { Router, type Response } from 'express'
import { isValidObjectId } from 'mongoose'
import { z } from 'zod'
import { sendAiError } from '../../ai/claude.ts'
import { adminOf } from '../../auth/admin.ts'
import { fieldAnswerText, type Worksheet, type WorksheetAnswers } from '../../game/content.ts'
import { parseBody } from '../../http.ts'
import { dueOf, draftOfReview, openReview, PublishError, publishReview, reviewView, type Work } from '../../review/center.ts'
import { ApprovedExample, CoachReview, DECISIONS, FINDING_ACTIONS, logEvent, MAX_REVIEW_TASKS, SOURCE_KEYS, type CoachReviewDoc } from '../../review/models.ts'
import { applyImprovement, ImproveError, improveReview, undoImprovement } from '../../review/improve.ts'
import { forgetReviewRules } from '../../review/rules.ts'
import { findWork, workVersion } from './works.ts'

// The coach review centre, the coach's side (review/center.ts). One screen per hand-in.
export const reviewCenterRouter = Router()

const whoOf = (res: Response) => {
  const admin = adminOf(res)
  return { by: admin.owner ? 'ירין ואורן' : admin.name, byId: String(admin.id ?? '') }
}

/**
 * The work and its review. A change names the review it was made on (?review=<id>): when the customer handed in a
 * newer version in the meantime, it never lands on the review of the new version.
 */
async function load(req: { params: { workId?: string }; query: Record<string, unknown> }, res: Response): Promise<{ work: Work; review: CoachReviewDoc } | null> {
  const work = await findWork(req.params.workId ?? '')
  if (!work) {
    res.status(404).json({ error: 'העבודה לא נמצאה' })
    return null
  }
  if (workVersion(work.response) === 0) {
    res.status(409).json({ error: 'הלקוח עוד לא הגיש את העבודה' })
    return null
  }
  const named = typeof req.query.review === 'string' ? req.query.review : ''
  if (named) {
    const review = isValidObjectId(named) ? await CoachReview.findOne({ _id: named, workId: work.response._id }) : null
    if (!review) {
      res.status(404).json({ error: 'הבדיקה לא נמצאה' })
      return null
    }
    return { work, review }
  }
  const { by, byId } = whoOf(res)
  const review = await openReview(work, by, byId)
  return { work, review }
}

const sendView = async (res: Response, work: Work, review: CoachReviewDoc) => res.json({ review: await reviewView(work, review) })

const isOpen = (review: CoachReviewDoc, res: Response) => {
  if (review.status === 'draft') return true
  res.status(409).json({ error: 'הבדיקה כבר פורסמה. כדי לשנות, הלקוח צריך להגיש גרסה חדשה או לפתוח בדיקה דרך מסך העבודות.' })
  return false
}

reviewCenterRouter.get('/reviews/:workId', async (req, res) => {
  const found = await load(req, res)
  if (!found) return
  found.work.response.seenAt = new Date()
  await found.work.response.save()
  await sendView(res, found.work, found.review)
})

const text = (max: number) => z.string().trim().max(max, 'הטקסט ארוך מדי')
const localDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'תאריך')

const saveBody = z.object({
  findings: z
    .array(z.object({ index: z.number().int().min(0), action: z.enum(FINDING_ACTIONS).nullable(), edited: text(2400).default('') }))
    .max(40)
    .optional(),
  instruction: text(6000).optional(),
  worked: text(4000).optional(),
  decided: text(4000).optional(),
  internal: text(4000).optional(),
  goal: text(2000).optional(),
  decision: z.enum(DECISIONS).nullable().optional(),
  section: text(300).optional(),
  sourcesOff: z.array(z.enum(SOURCE_KEYS)).max(SOURCE_KEYS.length).optional(),
  tasks: z
    .array(z.object({ key: z.string().max(40).default(''), title: text(300).min(1, 'כתבו כותרת למשימה'), description: text(8000).default(''), fieldId: z.string().max(80).default(''), dueAt: localDay.nullable().default(null) }))
    .max(MAX_REVIEW_TASKS, 'יותר מדי משימות')
    .optional(),
})

/** Saves the coach's choices (autosave of the screen). Only while the review is not published. */
reviewCenterRouter.put('/reviews/:workId', async (req, res) => {
  const body = parseBody(saveBody, req, res)
  if (!body) return
  const found = await load(req, res)
  if (!found) return
  const { review } = found
  if (!isOpen(review, res)) return
  const { by } = whoOf(res)
  const changed: string[] = []
  for (const f of body.findings ?? []) {
    const finding = review.findings[f.index]
    if (!finding) continue
    if (finding.action !== f.action) changed.push(`ממצא ${f.index + 1}: ${f.action ?? 'ללא החלטה'}`)
    finding.action = f.action
    finding.edited = f.edited
  }
  for (const key of ['instruction', 'worked', 'decided', 'internal', 'goal', 'section'] as const) {
    if (body[key] !== undefined && body[key] !== review[key]) {
      review[key] = body[key]!
      if (key === 'instruction') changed.push('הנחיה')
    }
  }
  if (body.decision !== undefined && body.decision !== review.decision) {
    review.decision = body.decision
    changed.push(`החלטה: ${body.decision ?? 'ללא'}`)
  }
  if (body.sourcesOff) review.sourcesOff = body.sourcesOff
  if (body.tasks) {
    const before = new Map(review.tasks.map((t) => [t.key, t]))
    review.tasks = body.tasks.map((t) => ({ key: t.key || randomUUID().slice(0, 8), title: t.title, description: t.description, fieldId: t.fieldId, dueAt: dueOf(t.dueAt), followTaskId: before.get(t.key)?.followTaskId ?? null })) as typeof review.tasks
  }
  if (changed.length) logEvent(review, by, 'saved', changed.join(' · '))
  await review.save()
  await sendView(res, found.work, review)
})

const answerEditBody = z.object({ fieldId: z.string().min(1).max(80), text: text(8000) })

/** The coach's version of one answer. The customer's answer never changes: the customer adopts it or not. */
reviewCenterRouter.post('/reviews/:workId/answer-edit', async (req, res) => {
  const body = parseBody(answerEditBody, req, res)
  if (!body) return
  const found = await load(req, res)
  if (!found) return
  const { work, review } = found
  if (!isOpen(review, res)) return
  const ws = (work.task.worksheet as Worksheet | null | undefined) ?? null
  const field = ws?.sections.flatMap((s) => s.fields).find((f) => f.id === body.fieldId)
  if (!field) {
    res.status(400).json({ error: 'השאלה לא נמצאה בדף העבודה' })
    return
  }
  const { by } = whoOf(res)
  review.answerEdits = review.answerEdits.filter((e) => e.fieldId !== body.fieldId) as typeof review.answerEdits
  if (body.text) {
    const before = fieldAnswerText(field, ((work.response.answers ?? {}) as WorksheetAnswers)[field.id])
    review.answerEdits.push({ fieldId: field.id, label: field.label.slice(0, 300), before: before.slice(0, 8000), text: body.text, by, at: new Date() })
  }
  logEvent(review, by, body.text ? 'answer-edit' : 'answer-edit-removed', field.label)
  await review.save()
  await sendView(res, work, review)
})

/** The AI's draft of the areas, from the coach's instruction and choices. */
reviewCenterRouter.post('/reviews/:workId/draft', async (req, res) => {
  const found = await load(req, res)
  if (!found) return
  const { work, review } = found
  if (!isOpen(review, res)) return
  try {
    await draftOfReview(work, review)
  } catch (err) {
    if (!sendAiError(err, res)) throw err
    return
  }
  logEvent(review, whoOf(res).by, 'drafted', review.sourcesOff.length ? `בלי: ${review.sourcesOff.join(', ')}` : '')
  await review.save()
  await sendView(res, work, review)
})

/** "שיפור עבודה באמצעות AI": the AI reads all the customer's data and proposes, per field, keep / add / replace / ask. */
reviewCenterRouter.post('/reviews/:workId/improve', async (req, res) => {
  const found = await load(req, res)
  if (!found) return
  const { work, review } = found
  if (!isOpen(review, res)) return
  if (!work.task.worksheet) {
    res.status(400).json({ error: 'לשיעור הזה אין דף עבודה' })
    return
  }
  try {
    await improveReview(work, review, whoOf(res).by)
  } catch (err) {
    if (!sendAiError(err, res)) throw err
    return
  }
  await review.save()
  await sendView(res, work, review)
})

const improveBody = z.object({
  /** apply: the new answer goes into the customer's field (or the question goes to them); reject; undo. */
  op: z.enum(['apply', 'reject', 'undo']),
  fieldIds: z.array(z.string().min(1).max(80)).min(1).max(60),
  /** The coach's edit of a proposal before it goes in (text fields only). */
  texts: z.record(z.string().max(80), text(6000)).optional(),
})

/** The coach decides on the AI's proposals: one, or "all the suitable ones" at once. */
reviewCenterRouter.post('/reviews/:workId/improve/decide', async (req, res) => {
  const body = parseBody(improveBody, req, res)
  if (!body) return
  const found = await load(req, res)
  if (!found) return
  const { work, review } = found
  if (!isOpen(review, res)) return
  if (!review.improve) {
    res.status(400).json({ error: 'עוד אין הצעות שיפור לעבודה הזו' })
    return
  }
  const editor = whoOf(res)
  try {
    for (const fieldId of body.fieldIds) {
      if (body.op === 'apply') await applyImprovement(work, review, fieldId, editor, body.texts?.[fieldId])
      else if (body.op === 'undo') await undoImprovement(work, review, fieldId, editor.by)
      else {
        const item = review.improve.fields.find((f) => f.fieldId === fieldId)
        if (item && item.state === 'open') {
          item.state = 'rejected'
          item.by = editor.by
          item.at = new Date()
          logEvent(review, editor.by, 'improve-rejected', item.label)
        }
      }
    }
  } catch (err) {
    if (!(err instanceof ImproveError)) throw err
    await review.save()
    res.status(400).json({ error: err.message })
    return
  }
  review.markModified('improve')
  await review.save()
  await sendView(res, work, review)
})

/** "Save as an approved example": the coach's corrected feedback becomes the right feedback for this lesson. */
reviewCenterRouter.post('/reviews/:workId/findings/:index/example', async (req, res) => {
  const found = await load(req, res)
  if (!found) return
  const { work, review } = found
  const finding = review.findings[Number(req.params.index)]
  if (!finding) {
    res.status(404).json({ error: 'הממצא לא נמצא' })
    return
  }
  const corrected = (finding.action === 'edit' ? finding.edited : '').trim()
  if (!corrected) {
    res.status(400).json({ error: 'קודם תקנו את הממצא ("עריכה"), ואז שמרו אותו כדוגמה' })
    return
  }
  if (!finding.example) {
    const { by } = whoOf(res)
    const ws = (work.task.worksheet as Worksheet | null | undefined) ?? null
    const field = finding.fieldId ? ws?.sections.flatMap((s) => s.fields).find((f) => f.id === finding.fieldId) : undefined
    const answer = field ? fieldAnswerText(field, ((work.response.answers ?? {}) as WorksheetAnswers)[field.id]) : ''
    await ApprovedExample.create({
      taskId: work.task._id,
      title: work.task.title.slice(0, 300),
      fieldLabel: (field?.label ?? finding.label ?? '').slice(0, 300),
      answer: answer.slice(0, 1500),
      examiner: finding.text.slice(0, 2000),
      corrected: corrected.slice(0, 2000),
      by,
      workId: work.response._id,
    })
    forgetReviewRules()
    finding.example = true
    logEvent(review, by, 'example', finding.label || 'ממצא כללי')
    await review.save()
  }
  await sendView(res, work, review)
})

reviewCenterRouter.post('/reviews/:workId/publish', async (req, res) => {
  const found = await load(req, res)
  if (!found) return
  const { by, byId } = whoOf(res)
  try {
    const review = await publishReview(found.work, found.review.id as string, by, byId)
    // The work changed: read it again for the screen.
    const work = (await findWork(req.params.workId)) ?? found.work
    await sendView(res, work, review)
  } catch (err) {
    if (!(err instanceof PublishError)) throw err
    res.status(err.status).json({ error: err.message, code: err.code })
  }
})

const whatsappBody = z.object({ text: text(2000).optional(), status: z.enum(['draft', 'copied']).optional() })

/** WhatsApp is a draft: the coach edits it and copies it. This screen never sends, so it never says "sent". */
reviewCenterRouter.post('/reviews/:workId/whatsapp', async (req, res) => {
  const body = parseBody(whatsappBody, req, res)
  if (!body) return
  const found = await load(req, res)
  if (!found) return
  const { work, review } = found
  if (!review.whatsapp) {
    res.status(409).json({ error: 'טיוטת הוואטסאפ נוצרת אחרי הפרסום' })
    return
  }
  if (body.text !== undefined) review.whatsapp.text = body.text
  if (body.status) {
    review.whatsapp.status = body.status
    review.whatsapp.at = new Date()
    logEvent(review, whoOf(res).by, body.status === 'copied' ? 'whatsapp-copied' : 'whatsapp-edited')
  }
  await review.save()
  await sendView(res, work, review)
})
