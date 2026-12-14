import { Router } from 'express'
import { z } from 'zod'
import { applyPractice, practiceFor, savePractice } from '../../content/hookPractice.ts'
import { parseBody } from '../../http.ts'
import { PRACTICE_OPTIONS } from '../../models/HookPractice.ts'
import { customerOf, planOf } from './shared.ts'

// The hook-warehouse practice of lesson 12 (Yarin's 12/10 list, item 14).
export const hookPracticeRouter = Router()

const KEY = /^(row:\d{1,2}|item:[a-f\d]{24})$/i

hookPracticeRouter.get('/content/hook-practice', async (_req, res) => {
  const customer = customerOf(res)
  res.json(await practiceFor(customer, await planOf(customer)))
})

const saveBody = z.object({
  options: z
    .array(
      z.object({
        templateId: z.string().regex(/^[a-f\d]{24}$/i).nullable().default(null),
        text: z.string().trim().max(300, 'עד 300 תווים בפתיחה').default(''),
        expect: z.string().trim().max(300, 'עד 300 תווים').default(''),
      }),
    )
    .max(PRACTICE_OPTIONS),
  chosen: z.number().int().min(0).max(PRACTICE_OPTIONS - 1).nullable().default(null),
  why: z.string().trim().max(400, 'עד 400 תווים').default(''),
})

hookPracticeRouter.put('/content/hook-practice/:key', async (req, res) => {
  const body = parseBody(saveBody, req, res)
  if (!body) return
  const key = String(req.params.key)
  const customer = customerOf(res)
  const view = KEY.test(key) ? await savePractice(customer, await planOf(customer), key, body) : null
  if (!view) {
    res.status(404).json({ error: 'התסריט לא נמצא' })
    return
  }
  res.json(view)
})

hookPracticeRouter.post('/content/hook-practice/:key/apply', async (req, res) => {
  const key = String(req.params.key)
  const customer = customerOf(res)
  if (!KEY.test(key)) {
    res.status(404).json({ error: 'התסריט לא נמצא' })
    return
  }
  const result = await applyPractice(customer, await planOf(customer), key)
  if ('error' in result) {
    res.status(result.status).json({ error: result.error })
    return
  }
  res.json(result)
})
