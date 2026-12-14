import { Router } from 'express'
import { refreshStarter, starterFor, starterSeen } from '../../content/starter.ts'
import { customerOf, planOf } from './shared.ts'

// The first idea bank (Yarin's 12/10 list, item 9): its state, the build on request, and the refresh that only adds.
// The ideas themselves are content items (batch 'starter') and come with the content board.
export const starterRouter = Router()

starterRouter.get('/content/starter', async (req, res) => {
  const customer = customerOf(res)
  // The page asks with ?auto=1 when it opens: the bank is built then, when the avatar is approved. Polling only looks.
  const auto = req.query.auto === '1' && !res.locals.view
  res.json(await starterFor(customer, await planOf(customer), auto ? 'auto' : 'look'))
})

starterRouter.post('/content/starter/build', async (_req, res) => {
  const customer = customerOf(res)
  const view = await starterFor(customer, await planOf(customer), 'ask')
  if (view.state === 'waiting') {
    res.status(400).json({ error: view.avatar.filled ? 'הבנק הראשוני נבנה אחרי שהאווטאר מאושר.' : 'עוד אין לנו חומר מהאווטאר. מלאו אותו קודם.' })
    return
  }
  res.json(view)
})

starterRouter.post('/content/starter/refresh', async (_req, res) => {
  const customer = customerOf(res)
  const plan = await planOf(customer)
  const started = await refreshStarter(customer, plan)
  const view = await starterFor(customer, plan, 'look')
  if (!started && view.state !== 'working') {
    res.status(400).json({ error: 'בונים קודם את הבנק הראשוני, ואז אפשר לרענן.' })
    return
  }
  res.json(view)
})

starterRouter.post('/content/starter/seen', async (_req, res) => {
  await starterSeen(customerOf(res)._id)
  res.json({ ok: true })
})
