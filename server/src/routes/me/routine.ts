import { Router } from 'express'
import { z } from 'zod'
import { buildIcs, siteOf } from '../../calendar.ts'
import { routineEvents, routineFor, saveRoutine, saveWeekNote } from '../../content/routine.ts'
import { parseBody } from '../../http.ts'
import { GOAL_MAX, MAX_WINDOWS, WINDOW_KINDS, WINDOW_MINUTES } from '../../models/ContentRoutine.ts'
import { customerOf, planOf } from './shared.ts'

// The weekly content routine of lesson 07 (Yarin's 12/10 list, item 7): the goal, the work windows, and "planned
// against done" from the data of content management.
export const routineRouter = Router()

routineRouter.get('/content/routine', async (_req, res) => {
  const customer = customerOf(res)
  res.json(await routineFor(customer, await planOf(customer)))
})

const count = z.number().int('מספר שלם').min(0, 'לא פחות מאפס').max(GOAL_MAX, `עד ${GOAL_MAX} בשבוע`)
const routineBody = z.object({
  goal: z.object({ ideas: count, scripts: count, shoots: count, published: count }),
  windows: z
    .array(
      z.object({
        kind: z.enum(WINDOW_KINDS),
        weekday: z.number().int().min(0).max(6),
        start: z.number().int().min(0).max(1439),
        minutes: z.number().int().min(WINDOW_MINUTES.min, `לפחות ${WINDOW_MINUTES.min} דקות`).max(WINDOW_MINUTES.max, 'עד 8 שעות לחלון'),
      }),
    )
    .max(MAX_WINDOWS, `עד ${MAX_WINDOWS} חלונות בשבוע`),
})

routineRouter.put('/content/routine', async (req, res) => {
  const body = parseBody(routineBody, req, res)
  if (!body) return
  const customer = customerOf(res)
  res.json(await saveRoutine(customer, await planOf(customer), body))
})

const noteBody = z.object({ week: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), note: z.string().trim().max(1000, 'עד 1,000 תווים') })

routineRouter.put('/content/routine/note', async (req, res) => {
  const body = parseBody(noteBody, req, res)
  if (!body) return
  const customer = customerOf(res)
  const view = await saveWeekNote(customer, await planOf(customer), body.week, body.note)
  if (!view) {
    res.status(400).json({ error: 'השבוע לא תקין' })
    return
  }
  res.json(view)
})

/** The windows of the next 12 weeks as a calendar file, for a calendar that is not connected by the personal link. */
routineRouter.get('/content/routine/windows.ics', async (req, res) => {
  const events = await routineEvents(customerOf(res)._id, siteOf(req), 12)
  if (!events.length) {
    res.status(404).json({ error: 'עוד לא קבעתם חלונות עבודה' })
    return
  }
  res.set({ 'Content-Type': 'text/calendar; charset=utf-8', 'Content-Disposition': 'attachment; filename="skillogani-content-windows.ics"', 'Cache-Control': 'no-store' })
  res.send(buildIcs('סקיל אורגני: חלונות התוכן שלי', events))
})
