import { Router } from 'express'
import { aiWorks, sendAiError, useAiQuota, withAiUsage } from '../../ai/claude.ts'
import { estimateCost } from '../../content/modelingUsage.ts'
import { learningOf, performanceOf, summaryView } from '../../content/performance.ts'
import { summarizePerformance } from '../../content/performanceAi.ts'
import { ContentLearning } from '../../models/ContentLearning.ts'
import { privacySettings } from '../../privacy.ts'
import { customerOf } from './shared.ts'

// "What works for me": the customer's own published posts compared by fixed rules (content/performanceRules.ts),
// and the optional AI summary of that comparison. Every read is filtered by the logged-in customer.
// This router stands before the content router, so "/content/performance" is not read as a card id.
export const performanceRouter = Router()

/** The AI may write the summary: the model answers, and the team lets the AI read the customers' work. */
async function aiAllowed(): Promise<boolean> {
  return aiWorks() && (await privacySettings()).ai.works
}

performanceRouter.get('/content/performance', async (_req, res) => {
  const customerId = customerOf(res)._id
  const [{ insight, posts, basis }, learning, ai] = await Promise.all([performanceOf(customerId), learningOf(customerId), aiAllowed()])
  res.json({ insight, posts, summary: summaryView(learning, basis), ai: { works: ai } })
})

// The summary is written only when the customer asks for it. The same numbers give the saved summary back (no new
// request to the model, no new cost).
performanceRouter.post('/content/performance/summary', async (_req, res) => {
  const customerId = customerOf(res)._id
  const { insight, posts, basis } = await performanceOf(customerId)
  if (!insight.enough) {
    res.status(400).json({ error: `עוד אין מספיק נתונים לסיכום: חסרים מספרים של עוד ${insight.need} סרטונים` })
    return
  }
  const saved = await learningOf(customerId)
  if (saved?.summary && saved.basis === basis) {
    res.json({ summary: summaryView(saved, basis) })
    return
  }
  if (!(await aiAllowed())) {
    res.status(503).json({ error: 'סיכום ה-AI לא זמין כרגע. ההשוואה עצמה מחושבת מהמספרים ונשארת זמינה.' })
    return
  }
  const cost = { model: '', inputTokens: 0, outputTokens: 0, costUsd: 0 }
  try {
    await useAiQuota(customerId)
    const summary = await withAiUsage(
      (u) => {
        cost.model = u.model
        cost.inputTokens += u.inputTokens + u.cacheReadTokens + u.cacheWriteTokens
        cost.outputTokens += u.outputTokens
        cost.costUsd += estimateCost(u).costUsd
      },
      () => summarizePerformance(insight, posts),
    )
    // Every line of the answer was dropped by the truth check: nothing is saved over the last good summary.
    const empty = !summary.headline && !summary.working.length && !summary.next.length
    const run = { at: new Date(), ...cost, costUsd: Math.round(cost.costUsd * 1_000_000) / 1_000_000 }
    const doc = await ContentLearning.findOneAndUpdate(
      { customerId },
      {
        ...(empty ? {} : { $set: { summary, summaryAt: run.at, basis, measured: insight.measured } }),
        $push: { runs: { $each: [run], $slice: -30 } },
      },
      { new: true, upsert: true, setDefaultsOnInsert: true },
    )
    if (empty) {
      res.status(502).json({ error: 'הסיכום לא עמד בבדיקת האמינות ולא נשמר. אפשר לנסות שוב.' })
      return
    }
    res.json({ summary: summaryView(doc, basis) })
  } catch (err) {
    if (cost.inputTokens || cost.outputTokens) {
      // A run that failed after the model answered still cost money: the team sees it.
      await ContentLearning.updateOne({ customerId }, { $push: { runs: { $each: [{ at: new Date(), ...cost }], $slice: -30 } } }, { upsert: true }).catch(() => {})
    }
    if (sendAiError(err, res)) return
    throw err
  }
})
