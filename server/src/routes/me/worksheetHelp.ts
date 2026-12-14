import { Router } from 'express'
import { worksheetHelp } from '../../content/fieldSources.ts'
import { customerOf, openTask } from './shared.ts'

// What stands next to the questions of a lesson's work screen (Yarin's list of 12/10, items 1 and 5): the
// explanation from the lesson, the smallest number of rows, and the customer's own earlier answers that fit each
// question. No AI: every option is text that this customer wrote.
export const worksheetHelpRouter = Router()

worksheetHelpRouter.get('/tasks/:taskId/worksheet/help', async (req, res) => {
  const customer = customerOf(res)
  const found = await openTask(customer, req.params.taskId, res)
  if (!found) return
  res.json({ fields: await worksheetHelp(customer, found.plan, found.task.id) })
})
