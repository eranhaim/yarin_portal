import { Router } from 'express'
import { isValidObjectId } from 'mongoose'
import { z } from 'zod'
import { adminOf } from '../../auth/admin.ts'
import { parseBody } from '../../http.ts'
import { getStyleGuide, MAX_PASTED_EXAMPLES, putStyleGuide, ReviewExample, toReviewExampleView } from '../../models/ReviewStyle.ts'

// "Yarin's style": what teaches the AI drafts of his checks. His own words about how he checks, and examples of
// checks he wrote (pasted from the past, or sent in the app).
export const reviewStyleRouter = Router()

reviewStyleRouter.get('/review-style', async (_req, res) => {
  const [guide, examples, counts] = await Promise.all([
    getStyleGuide(),
    ReviewExample.find().sort({ createdAt: -1 }).limit(100),
    ReviewExample.aggregate<{ _id: string; n: number }>([{ $group: { _id: '$source', n: { $sum: 1 } } }]),
  ])
  const count = (source: string) => counts.find((c) => c._id === source)?.n ?? 0
  res.json({ guide, examples: examples.map(toReviewExampleView), counts: { pasted: count('pasted'), sent: count('sent') } })
})

const guideBody = z.object({ guide: z.string().trim().max(6000, 'הטקסט ארוך מדי') })

reviewStyleRouter.put('/review-style', async (req, res) => {
  const body = parseBody(guideBody, req, res)
  if (!body) return
  await putStyleGuide(body.guide)
  res.json({ guide: body.guide })
})

const exampleBody = z.object({
  taskTitle: z.string().trim().max(200, 'השם ארוך מדי').default(''),
  work: z.string().trim().max(4000, 'העבודה ארוכה מדי: הדביקו את החלק החשוב').default(''),
  final: z.string().trim().min(20, 'הדביקו בדיקה שלמה').max(8000, 'הבדיקה ארוכה מדי'),
})

reviewStyleRouter.post('/review-style/examples', async (req, res) => {
  const body = parseBody(exampleBody, req, res)
  if (!body) return
  if ((await ReviewExample.countDocuments({ source: 'pasted' })) >= MAX_PASTED_EXAMPLES) {
    res.status(409).json({ error: 'יש כבר הרבה דוגמאות. מחקו דוגמאות ישנות ונסו שוב.' })
    return
  }
  const admin = adminOf(res)
  const example = await ReviewExample.create({ source: 'pasted', ...body, edited: true, by: admin.owner ? 'ירין ואורן' : admin.name })
  res.status(201).json({ example: toReviewExampleView(example) })
})

reviewStyleRouter.delete('/review-style/examples/:id', async (req, res) => {
  const example = isValidObjectId(req.params.id) ? await ReviewExample.findByIdAndDelete(req.params.id) : null
  if (!example) {
    res.status(404).json({ error: 'הדוגמה לא נמצאה' })
    return
  }
  res.json({ ok: true })
})
