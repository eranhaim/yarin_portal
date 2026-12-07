import { Router } from 'express'
import { FollowTask, sortFollowTasks } from '../../models/FollowTask.ts'
import { CoachSession } from '../../models/Game.ts'
import { NotebookNote } from '../../models/NotebookNote.ts'
import { customerOf } from './shared.ts'

// "ההתקדמות שלי" (PDF task 10): what the learning page needs beyond the plan and the game: the personal follow-up
// tasks and the sales practice of the last 7 days.
export const progressRouter = Router()

const WEEK_MS = 7 * 24 * 3_600_000

progressRouter.get('/progress', async (_req, res) => {
  const customer = customerOf(res)
  const since = new Date(Date.now() - WEEK_MS)
  const [tasks, sessions, notes] = await Promise.all([
    // Only the tasks from Yarin and Oran: the practice tasks of the coaches are not part of this count.
    FollowTask.find({ customerId: customer._id, source: { $ne: 'coach' } }).select('title status priority dueAt createdAt source'),
    // A practice counts when the customer took part: a simulation, or a real call they brought to the sales coach.
    CoachSession.find({ customerId: customer._id, persona: 'sales', updatedAt: { $gte: since }, 'messages.role': 'user' })
      .select('evaluation updatedAt')
      .sort({ updatedAt: -1 }),
    NotebookNote.countDocuments({ customerId: customer._id }),
  ])
  const count = (status: string) => tasks.filter((t) => t.status === status).length
  const next = sortFollowTasks(tasks).find((t) => t.status === 'returned' || t.status === 'open') ?? null
  const scored = sessions.filter((s) => typeof s.evaluation?.score === 'number')
  res.json({
    follow: {
      total: tasks.length,
      done: count('done'),
      submitted: count('submitted'),
      returned: count('returned'),
      open: count('open'),
      next: next ? { id: next.id as string, title: next.title, status: next.status } : null,
    },
    practice: {
      week: sessions.length,
      lastScore: scored[0]?.evaluation?.score ?? null,
      lastAt: sessions[0]?.updatedAt ?? null,
    },
    notes,
  })
})
