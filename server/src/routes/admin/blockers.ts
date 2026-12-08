import { Router } from 'express'
import { isValidObjectId } from 'mongoose'
import { finalScoreOf, passScoreOf, taskFlow, versionOf } from '../../game/flow.ts'
import { Customer } from '../../models/Customer.ts'
import { FollowTask, toFollowTaskView } from '../../models/FollowTask.ts'
import { toPlanProgressView } from '../../models/Plan.ts'
import { loadFacts, planOf } from '../me/shared.ts'

// What holds the customer at the current level (8 Dec): every open lesson of the level and every open required
// follow-up task, with what is missing, so Yarin and Oran can check and approve it from the top of the customer page.
export const blockersRouter = Router()

blockersRouter.get('/customers/:id/blockers', async (req, res) => {
  const customer = isValidObjectId(req.params.id) ? await Customer.findById(req.params.id) : null
  if (!customer) {
    res.status(404).json({ error: 'הלקוח לא נמצא' })
    return
  }
  const plan = await planOf(customer)
  if (!plan) {
    res.json({ blockers: null })
    return
  }
  const view = toPlanProgressView(plan, customer.planAssignedAt, customer)
  const { level } = view
  const chapter = view.chapters[level.index] ?? null
  const next = view.chapters[level.index + 1] ?? null
  const base = { level: { index: level.index, total: level.total, title: level.title, finished: level.finished } }
  if (!chapter) {
    res.json({ blockers: { ...base, chapter: null, next: null, holds: [], tasks: [] } })
    return
  }

  const [facts, holds] = await Promise.all([
    loadFacts(customer, plan),
    FollowTask.find({ customerId: customer._id, required: true, status: { $ne: 'done' }, holdChapterId: chapter.id }).sort({ createdAt: 1 }),
  ])
  const tasks = chapter.tasks
    .filter((task) => !task.skipped && !task.completed)
    .map((task) => {
      const f = facts.factsOf(task.id)
      const flow = taskFlow(task, f)
      const response = f.response
      const check = flow.steps.find((s) => s.key === 'check')
      return {
        id: task.id,
        title: task.title,
        mustPass: task.mustPass,
        started: task.started,
        dueAt: task.dueAt,
        steps: flow.steps.map((s) => ({ key: s.key, state: s.state, note: s.note })),
        /** Every step is done, but the lesson is not marked as done yet. */
        complete: flow.complete,
        check: flow.check,
        files: f.files,
        work: response?.submittedAt
          ? {
              id: response.id as string,
              version: versionOf(response),
              submittedAt: response.submittedAt,
              score: finalScoreOf(response),
              passScore: passScoreOf(task),
              human: response.human?.status ?? 'none',
              request: response.human?.request ?? '',
              /** The check step waits for a person's approval (or the examiner's pass). */
              toApprove: Boolean(check && check.state !== 'done'),
            }
          : null,
      }
    })

  res.json({
    blockers: {
      ...base,
      chapter: { id: chapter.id, title: chapter.title, completed: chapter.completedCount, total: chapter.countedTotal },
      next: next ? { id: next.id, title: next.title, state: next.state, opened: next.opened } : null,
      holds: await Promise.all(holds.map(toFollowTaskView)),
      tasks,
    },
  })
})
