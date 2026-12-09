import { Router, type Response } from 'express'
import { isValidObjectId, type Types } from 'mongoose'
import { z } from 'zod'
import { sendAiError } from '../ai/claude.ts'
import { parseBody } from '../http.ts'
import { HelpQuestion, type HelpSide } from '../models/Help.ts'
import { askHelp } from './agent.ts'
import { manualSections, searchManual } from './manual.ts'

// The routes of the help assistant that both sides share: "/api/me/help/..." for customers and
// "/api/admin/help/..." for the team. The team's own routes (questions without an answer, team answers) are in
// routes/admin/help.ts.

type Asker = { customerId: Types.ObjectId | null; adminName: string }

const askBody = z.object({
  question: z.string().trim().min(2, 'כתבו שאלה').max(1000, 'השאלה ארוכה מדי'),
  history: z
    .array(z.object({ role: z.enum(['user', 'assistant']), text: z.string().max(6000) }))
    .max(12)
    .default([]),
  path: z.string().max(200).default(''),
})

const feedbackBody = z.object({ helpful: z.boolean() })

export function helpRoutes(side: HelpSide, options: { asker: (res: Response) => Asker; beforeAsk?: (res: Response) => Promise<void> }): Router {
  const router = Router()

  router.get('/help/manual', async (_req, res) => {
    const sections = await manualSections(side)
    res.json({
      sections: sections.map((s) => ({ id: s.id, part: s.part, title: s.title, route: s.route, body: s.body, fromTeam: s.fromTeam })),
    })
  })

  router.get('/help/search', async (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q.slice(0, 200) : ''
    const hits = q.trim() ? await searchManual(q, { side, limit: 12 }) : []
    res.json({ ids: hits.map((h) => h.section.id) })
  })

  router.post('/help/ask', async (req, res) => {
    const body = parseBody(askBody, req, res)
    if (!body) return
    try {
      await options.beforeAsk?.(res)
      const result = await askHelp({ side, question: body.question, history: body.history, path: body.path })
      const asker = options.asker(res)
      const saved = await HelpQuestion.create({
        side,
        customerId: asker.customerId,
        adminName: asker.adminName,
        question: body.question,
        answer: result.answer.slice(0, 6000),
        path: body.path,
        sources: result.sources.map((s) => s.id),
        found: result.found,
        ai: result.ai,
      })
      res.json({ id: saved.id as string, ...result })
    } catch (err) {
      if (!sendAiError(err, res)) throw err
    }
  })

  router.post('/help/:id/feedback', async (req, res) => {
    const body = parseBody(feedbackBody, req, res)
    if (!body) return
    const id = String(req.params.id)
    const asker = options.asker(res)
    const question = isValidObjectId(id) ? await HelpQuestion.findById(id) : null
    const own = question && question.side === side && (side === 'admin' || String(question.customerId) === String(asker.customerId))
    if (!question || !own) {
      res.status(404).json({ error: 'השאלה לא נמצאה' })
      return
    }
    question.helpful = body.helpful
    await question.save()
    res.json({ ok: true })
  })

  return router
}
