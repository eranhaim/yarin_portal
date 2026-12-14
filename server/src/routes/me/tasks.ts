import { Router } from 'express'
import { tasksOverview } from '../../tasks/overview.ts'
import { customerOf, planOf } from './shared.ts'

// "המשימות שלי" (Yarin, 10 Dec, item 17): the one list of what to do now. See tasks/overview.ts.
export const tasksRouter = Router()

tasksRouter.get('/my-tasks', async (_req, res) => {
  const customer = customerOf(res)
  res.json(await tasksOverview(customer, await planOf(customer)))
})
