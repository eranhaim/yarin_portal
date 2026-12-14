import { Router } from 'express'
import { isValidObjectId } from 'mongoose'
import { learningOf, performanceOf, summaryView } from '../../content/performance.ts'
import { Customer } from '../../models/Customer.ts'

// The team sees one customer's content performance, read-only: the same numbers and the same counted comparison
// that the customer sees, the AI summary that the customer asked for, and what the summaries cost.
// Counts only from the CRM (leads and deals per post): the names and phones of the customer's leads stay theirs.
export const adminContentPerformanceRouter = Router()

adminContentPerformanceRouter.get('/customers/:id/content-performance', async (req, res) => {
  const customer = isValidObjectId(req.params.id) ? await Customer.findById(req.params.id).select('_id') : null
  if (!customer) {
    res.status(404).json({ error: 'הלקוח לא נמצא' })
    return
  }
  const [{ insight, posts, basis }, learning] = await Promise.all([performanceOf(customer._id), learningOf(customer._id)])
  const runs = learning?.runs ?? []
  res.json({
    insight,
    posts,
    summary: summaryView(learning, basis),
    ai: {
      runs: runs.length,
      costUsd: Math.round(runs.reduce((sum, r) => sum + r.costUsd, 0) * 10_000) / 10_000,
      lastAt: runs.length ? runs[runs.length - 1]!.at : null,
    },
  })
})
