import { Router, type Response } from 'express'
import { isValidObjectId } from 'mongoose'
import { z } from 'zod'
import { aiWorks } from '../../ai/claude.ts'
import { adminOf } from '../../auth/admin.ts'
import { parseBody } from '../../http.ts'
import { editLines, lessonKnowledge, replaceTranscript, restoreTranscript, TRANSCRIPT_MAX_LINE, TRANSCRIPT_MAX_LINES } from '../../knowledge/lessonKnowledge.ts'
import { Plan } from '../../models/Plan.ts'

// "ידע מקצועי" of one lesson (Yarin, 12/10, item 20): one screen with the lesson's transcript, explanations, method,
// checking standard and the word to each AI part, and with the exact text that each AI part reads now. The texts
// are saved through the routes that already own them (the lesson note in routes/admin/lessons.ts, the knowledge card
// and the checking bar in routes/admin/lessonCenter.ts); only the transcript is managed here.
export const lessonKnowledgeRouter = Router()

const BASE = '/lesson-center/plans/:planId/tasks/:taskId/knowledge'

async function findLesson(planId: string, taskId: string, res: Response) {
  const plan = isValidObjectId(planId) ? await Plan.findById(planId) : null
  const task = plan?.chapters.flatMap((c) => c.tasks).find((t) => t._id.toString() === taskId)
  if (!plan || !task) {
    res.status(404).json({ error: 'השיעור לא נמצא' })
    return null
  }
  return { plan, task }
}

lessonKnowledgeRouter.get(BASE, async (req, res) => {
  const found = await findLesson(req.params.planId, req.params.taskId, res)
  if (!found) return
  res.json({ ...(await lessonKnowledge(found.plan, found.task)), ai: aiWorks() })
})

const line = z.object({ start: z.number().min(0).max(100_000), end: z.number().min(0).max(100_000), text: z.string().max(TRANSCRIPT_MAX_LINE) })

/** A new transcript for the lesson (from an SRT or VTT file). The one before it is kept, one step back. */
lessonKnowledgeRouter.put(`${BASE}/transcript`, async (req, res) => {
  const body = parseBody(z.object({ lines: z.array(line).min(1, 'אין שורות בתמלול').max(TRANSCRIPT_MAX_LINES, `עד ${TRANSCRIPT_MAX_LINES} שורות`) }), req, res)
  if (!body) return
  const found = await findLesson(req.params.planId, req.params.taskId, res)
  if (!found) return
  if (!body.lines.some((l) => l.text.trim())) {
    res.status(422).json({ error: 'אין טקסט בתמלול.' })
    return
  }
  await replaceTranscript(found.plan, found.task, body.lines, adminOf(res).name)
  res.json({ ...(await lessonKnowledge(found.plan, found.task)), ai: aiWorks() })
})

/** Corrections of words in some lines. */
lessonKnowledgeRouter.patch(`${BASE}/transcript`, async (req, res) => {
  const body = parseBody(
    z.object({ edits: z.array(z.object({ index: z.number().int().min(0).max(TRANSCRIPT_MAX_LINES), start: z.number().min(0), text: z.string().trim().max(TRANSCRIPT_MAX_LINE) })).min(1).max(TRANSCRIPT_MAX_LINES) }),
    req,
    res,
  )
  if (!body) return
  const found = await findLesson(req.params.planId, req.params.taskId, res)
  if (!found) return
  if (!(await editLines(found.task, body.edits))) {
    res.status(409).json({ error: 'התמלול השתנה בינתיים. רעננו את העמוד ותקנו שוב.' })
    return
  }
  res.json({ ...(await lessonKnowledge(found.plan, found.task)), ai: aiWorks() })
})

/** Back to the transcript from before the last replacement. */
lessonKnowledgeRouter.post(`${BASE}/transcript/restore`, async (req, res) => {
  const found = await findLesson(req.params.planId, req.params.taskId, res)
  if (!found) return
  if (!(await restoreTranscript(found.task, adminOf(res).name))) {
    res.status(404).json({ error: 'אין תמלול קודם לחזור אליו.' })
    return
  }
  res.json({ ...(await lessonKnowledge(found.plan, found.task)), ai: aiWorks() })
})
