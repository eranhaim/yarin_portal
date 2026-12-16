import { editsOf, NOTE_KEY, setNote, teamEditor } from '../../auth/teamEdit.ts'
import { z } from 'zod'
import { parseBody } from '../../http.ts'
import { Router } from 'express'
import { boostsRouter } from './boosts.ts'
import { businessRouter } from './business.ts'
import { calendarRouter } from './calendar.ts'
import { chatRouter } from './chat.ts'
import { coachRouter } from './coach.ts'
import { meComplaintsRouter } from '../complaints.ts'
import { contentRouter } from './content.ts'
import { performanceRouter } from './performance.ts'
import { crmRouter } from './crm.ts'
import { docsRouter } from './docs.ts'
import { financeRouter } from './finance.ts'
import { followRouter } from './follow.ts'
import { gameRouter } from './game.ts'
import { worksheetHelpRouter } from './worksheetHelp.ts'
import { helpRouter } from './help.ts'
import { homeworkRouter } from './homework.ts'
import { modelingRouter } from './modeling.ts'
import { modelingLibraryRouter } from './modelingLibrary.ts'
import { notebookRouter } from './notebook.ts'
import { planRouter } from './plan.ts'
import { leagueRouter } from './league.ts'
import { profileRouter } from './profile.ts'
import { profitRouter } from './profit.ts'
import { progressRouter } from './progress.ts'
import { researchRouter } from './research.ts'
import { reviewsRouter } from './reviews.ts'
import { customerOf, requireCustomer } from './shared.ts'
import { studioRouter } from './studio.ts'
import { starterRouter } from './starter.ts'
import { hookPracticeRouter } from './hookPractice.ts'
import { routineRouter } from './routine.ts'
import { tasksRouter } from './tasks.ts'
import { calendarFollows, myGoogleCalendarRouter } from './googleCalendar.ts'

// The customer's own area ("/api/me"): plan, homework, game, coaches, character and the community.
export const meRouter = Router()

meRouter.use(requireCustomer)
meRouter.use(calendarFollows)

// The marks of the fields that the team changed in "edit as the customer" (Yarin, 16 Dec): key → who and when.
meRouter.get('/team-edits', async (_req, res) => {
  res.json({ edits: await editsOf(customerOf(res)._id) })
})
// A team note on one field (Yarin, 16 Dec): only an admin who entered as the customer writes one.
meRouter.put('/team-notes', async (req, res) => {
  const editor = teamEditor()
  if (!editor) {
    res.status(403).json({ error: 'רק הצוות כותב כאן הערות' })
    return
  }
  const body = parseBody(z.object({ key: z.string().regex(NOTE_KEY), note: z.string().max(600, 'ההערה ארוכה מדי') }), req, res)
  if (!body) return
  const customerId = customerOf(res)._id
  await setNote(customerId, body.key, body.note, editor)
  res.json({ edits: await editsOf(customerId) })
})
meRouter.use(planRouter)
meRouter.use(homeworkRouter)
meRouter.use(followRouter)
meRouter.use(calendarRouter)
meRouter.use(docsRouter)
meRouter.use(notebookRouter)
meRouter.use(progressRouter)
meRouter.use(gameRouter)
meRouter.use(worksheetHelpRouter)
meRouter.use(businessRouter)
meRouter.use(financeRouter)
meRouter.use(crmRouter)
meRouter.use(studioRouter)
meRouter.use(starterRouter)
meRouter.use(hookPracticeRouter)
meRouter.use(routineRouter)
meRouter.use(performanceRouter)
meRouter.use(contentRouter)
meRouter.use(modelingRouter)
meRouter.use(modelingLibraryRouter)
meRouter.use(researchRouter)
meRouter.use(reviewsRouter)
meRouter.use(boostsRouter)
meRouter.use(coachRouter)
meRouter.use(profileRouter)
meRouter.use(leagueRouter)
meRouter.use(chatRouter)
meRouter.use(helpRouter)
meRouter.use(meComplaintsRouter)
meRouter.use(profitRouter)
meRouter.use(tasksRouter)
meRouter.use(myGoogleCalendarRouter)
