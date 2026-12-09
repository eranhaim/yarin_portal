import express, { Router } from 'express'
import { isValidObjectId, Types } from 'mongoose'
import { z } from 'zod'
import { adminOf } from '../../auth/admin.ts'
import { aiJson, sendAiError } from '../../ai/claude.ts'
import { forgetKnowledge } from '../../ai/knowledge.ts'
import { CONTENT_SYSTEM } from '../../ai/prompts.ts'
import {
  answersAsText,
  cleanQuiz,
  cleanWorksheet,
  hostLookSchema,
  quizSchema,
  taskContentSchema,
  worksheetSchema,
  type Worksheet,
  type WorksheetAnswers,
} from '../../game/content.ts'
import { SKILL_KEYS } from '../../game/rules.ts'
import { STAGE_KEYS, STAGES, TRACK_KEYS, TRACKS, BOTTLENECKS, bottleneckLabel, diagnosisAsText, stageLabel, trackLabel, type DiagnosisAnswers } from '../../game/tracks.ts'
import { gameSummary } from '../../game/xp.ts'
import { googleDocId } from '../../gdocs.ts'
import { parseBody } from '../../http.ts'
import { detectImageType, IMAGE_TYPES } from '../../images.ts'
import { Customer } from '../../models/Customer.ts'
import {
  CoachSession,
  Diagnosis,
  Lead,
  LEAD_OWNERS,
  LEAD_STATUSES,
  putSetting,
  QuizAttempt,
  WORK_WAYS,
  WorksheetResponse,
  type LeadDoc,
  type LeadStatus,
} from '../../models/Game.ts'
import { Admin } from '../../models/Admin.ts'
import { BOOST_LIMITS_KEY, boostLimits, MAX_BOOST_LIMIT } from '../../models/Boost.ts'
import { DOC_SLOT_KEYS } from '../../models/BusinessDoc.ts'
import { FILE_RULES, HAND_INS, Plan, PRACTICE_KINDS, toTaskView, type TaskDoc } from '../../models/Plan.ts'
import { hostLooks } from '../public.ts'
import { pendingPrizes } from './rewards.ts'
import { lookFromPhoto } from '../me/profile.ts'
import { defaultWorkWay } from '../me/shared.ts'

// The admin's view of the game: a customer's game data, referrals, prizes, settings, and AI task content.
export const adminGameRouter = Router()

// ---------- One customer's game ----------

adminGameRouter.get('/customers/:id/game', async (req, res) => {
  const customer = isValidObjectId(req.params.id) ? await Customer.findById(req.params.id) : null
  if (!customer) {
    res.status(404).json({ error: 'הלקוח לא נמצא' })
    return
  }
  const plan = customer.planId ? await Plan.findById(customer.planId) : null
  const tasks = plan?.chapters.flatMap((c) => c.tasks) ?? []
  const [summary, responses, quizzes, sessions, leads, diagnosis] = await Promise.all([
    gameSummary(customer, plan),
    WorksheetResponse.find({ customerId: customer._id }),
    QuizAttempt.aggregate<{ _id: Types.ObjectId; best: number; total: number; tries: number }>([
      { $match: { customerId: customer._id } },
      { $group: { _id: '$taskId', best: { $max: '$correct' }, total: { $max: '$total' }, tries: { $sum: 1 } } },
    ]),
    CoachSession.find({ customerId: customer._id }).sort({ updatedAt: -1 }).limit(30),
    Lead.find({ referrerId: customer._id }).sort({ createdAt: -1 }),
    Diagnosis.findOne({ customerId: customer._id, submittedAt: { $ne: null } }).sort({ submittedAt: -1 }),
  ])
  res.json({
    game: summary,
    route: {
      track: customer.track ?? null,
      stage: customer.stage ?? null,
      bottleneck: customer.bottleneck ?? null,
      by: customer.routeBy ?? null,
      labels: { track: trackLabel(customer.track), stage: stageLabel(customer.stage), bottleneck: bottleneckLabel(customer.bottleneck) },
    },
    diagnosis: diagnosis
      ? { at: diagnosis.submittedAt, answers: diagnosisAsText((diagnosis.answers ?? {}) as DiagnosisAnswers), result: diagnosis.result }
      : null,
    worksheets: responses.map((r) => {
      const task = tasks.find((t) => t._id.equals(r.taskId))
      return {
        taskId: r.taskId.toString(),
        taskTitle: task?.title ?? 'משימה שנמחקה',
        text: task?.worksheet ? answersAsText(task.worksheet as Worksheet, (r.answers ?? {}) as WorksheetAnswers) : '',
        submittedAt: r.submittedAt,
        review: r.review ?? null,
        chat: r.chat.map((t) => ({ role: t.role, text: t.text, at: t.at })),
        attempts: r.attempts.map((a) => ({ number: a.number ?? 1, files: a.files, submittedAt: a.submittedAt, score: a.score ?? null, summary: a.summary })),
        human: r.human ?? null,
        accepted: Boolean(r.acceptedAt),
      }
    }),
    quizzes: quizzes.map((q) => ({ taskId: q._id.toString(), best: q.best, total: q.total, tries: q.tries })),
    coach: sessions.map((s) => ({
      id: s.id as string,
      persona: s.persona,
      title: s.title,
      turns: s.messages.length,
      score: s.evaluation?.score ?? null,
      updatedAt: s.updatedAt,
    })),
    leads: leads.map((l) => ({ id: l.id as string, name: l.name, phone: l.phone, status: l.status, createdAt: l.createdAt })),
  })
})

adminGameRouter.get('/coach/:id', async (req, res) => {
  const session = isValidObjectId(req.params.id) ? await CoachSession.findById(req.params.id) : null
  if (!session) {
    res.status(404).json({ error: 'השיחה לא נמצאה' })
    return
  }
  res.json({
    session: {
      id: session.id as string,
      persona: session.persona,
      title: session.title,
      messages: session.messages.map((m) => ({ role: m.role, text: m.text, at: m.at })),
      evaluation: session.evaluation ?? null,
    },
  })
})

// ---------- Referral leads ----------
// The funnel (PDF task 65): new → contacted → meeting → joined and paid. The team marks each step; a friend counts for
// the referrer's prizes only when the team marks them as joined.

const STEP_FIELDS = { contacted: 'contactedAt', meeting: 'meetingAt', joined: 'joinedAt' } as const
type Step = keyof typeof STEP_FIELDS
const STEPS = Object.keys(STEP_FIELDS) as Step[]
const RANK: Record<LeadStatus, number> = { new: 0, contacted: 1, meeting: 2, joined: 3, lost: -1 }

/** Sets the status and the step dates: a later step fills the earlier ones, a step back clears the later ones. "lost" keeps the steps reached. */
function applyLeadStatus(lead: LeadDoc, status: LeadStatus, now = new Date()): void {
  if (status === 'lost') lead.lostAt ??= now
  else {
    lead.lostAt = null
    STEPS.forEach((step, i) => {
      const field = STEP_FIELDS[step]
      if (i + 1 <= RANK[status]) lead[field] ??= now
      else lead[field] = null
    })
  }
  lead.status = status
}

/** Did the friend reach this step? Older leads have no dates, so their status counts too. */
const reached = (lead: LeadDoc, step: Step) => RANK[lead.status] >= RANK[step] || Boolean(lead[STEP_FIELDS[step]])

function leadView(l: LeadDoc, names: Map<string, string>) {
  return {
    id: l.id as string,
    name: l.name,
    phone: l.phone,
    email: l.email,
    note: l.note,
    status: l.status,
    owner: l.owner ?? '',
    adminNote: l.adminNote ?? '',
    steps: { contacted: l.contactedAt ?? null, meeting: l.meetingAt ?? null, joined: l.joinedAt ?? null, lost: l.lostAt ?? null },
    createdAt: l.createdAt,
    referrer: { id: l.referrerId.toString(), name: names.get(l.referrerId.toString()) ?? 'לקוח שנמחק' },
  }
}

function funnelOf(leads: LeadDoc[]) {
  return {
    total: leads.length,
    contacted: leads.filter((l) => reached(l, 'contacted')).length,
    meeting: leads.filter((l) => reached(l, 'meeting')).length,
    joined: leads.filter((l) => reached(l, 'joined')).length,
    lost: leads.filter((l) => l.status === 'lost').length,
  }
}

adminGameRouter.get('/leads/summary', async (_req, res) => {
  const [fresh, prizes] = await Promise.all([Lead.countDocuments({ status: 'new' }), pendingPrizes()])
  res.json({ new: fresh, prizes })
})

adminGameRouter.get('/leads', async (req, res) => {
  const days = [30, 90].includes(Number(req.query.days)) ? Number(req.query.days) : 0
  const since = days ? new Date(Date.now() - days * 86_400_000) : null
  const [leads, inPeriod] = await Promise.all([
    Lead.find().sort({ createdAt: -1 }).limit(500),
    Lead.find(since ? { createdAt: { $gte: since } } : {}),
  ])
  const ids = [...new Set([...leads, ...inPeriod].map((l) => l.referrerId.toString()))]
  const referrers = await Customer.find({ _id: { $in: ids } }, { name: 1 })
  const names = new Map(referrers.map((c) => [c.id as string, c.name]))

  // The referrers who brought the most friends in the period.
  const byReferrer = new Map<string, LeadDoc[]>()
  for (const l of inPeriod) byReferrer.set(l.referrerId.toString(), [...(byReferrer.get(l.referrerId.toString()) ?? []), l])
  const top = [...byReferrer.entries()]
    .map(([id, list]) => ({ id, name: names.get(id) ?? 'לקוח שנמחק', total: list.length, joined: list.filter((l) => reached(l, 'joined')).length }))
    .sort((a, b) => b.joined - a.joined || b.total - a.total)
    .slice(0, 8)

  res.json({
    leads: leads.map((l) => leadView(l, names)),
    funnel: {
      days,
      ...funnelOf(inPeriod),
      owners: LEAD_OWNERS.map((owner) => ({ owner, ...funnelOf(inPeriod.filter((l) => (l.owner ?? '') === owner)) })),
      referrers: top,
    },
  })
})

const leadPatchSchema = z
  .object({
    status: z.enum(LEAD_STATUSES).optional(),
    owner: z.enum(LEAD_OWNERS).optional(),
    adminNote: z.string().trim().max(2000).optional(),
  })
  .refine((b) => b.status !== undefined || b.owner !== undefined || b.adminNote !== undefined, 'אין מה לשמור')

adminGameRouter.patch('/leads/:id', async (req, res) => {
  const body = parseBody(leadPatchSchema, req, res)
  if (!body) return
  const lead = isValidObjectId(req.params.id) ? await Lead.findById(req.params.id) : null
  if (!lead) {
    res.status(404).json({ error: 'הליד לא נמצא' })
    return
  }
  if (body.owner !== undefined) lead.owner = body.owner
  if (body.adminNote !== undefined) lead.adminNote = body.adminNote
  if (body.status && body.status !== lead.status) {
    // The first team member who moves a new friend forward handles them, unless an owner is already set.
    if (lead.status === 'new' && !lead.owner && body.owner === undefined) {
      const admin = adminOf(res)
      const account = isValidObjectId(admin.id) ? await Admin.findById(admin.id, { team: 1 }) : null
      if (account?.team) lead.owner = account.team
    }
    applyLeadStatus(lead, body.status)
  }
  await lead.save()
  const referrer = await Customer.findById(lead.referrerId, { name: 1 })
  // Friends who joined count for the referrer's prizes (see the prize catalog). They pay no learning points.
  res.json({ lead: leadView(lead, new Map(referrer ? [[referrer.id as string, referrer.name]] : [])) })
})

/** The labels of the personal routes, for the editors. */
adminGameRouter.get('/tracks', (_req, res) => {
  res.json({ tracks: TRACKS, stages: STAGES.map(({ key, label }) => ({ key, label })), bottlenecks: BOTTLENECKS })
})

// ---------- Settings: the hosts' characters ----------

adminGameRouter.get('/settings', async (_req, res) => {
  res.json({ hosts: await hostLooks(), workWay: await defaultWorkWay(), boostLimits: await boostLimits() })
})

/**
 * The cost limits of the boost analysis (Yarin, 7 Dec: "the cost limits are set from the admin, by our method"): up to
 * `good` ₪ a follower is good, up to `fair` is fair, above it is expensive. For every customer at once.
 */
adminGameRouter.put('/settings/boost-limits', async (req, res) => {
  const money = z.number().positive('יותר מאפס').max(MAX_BOOST_LIMIT, `עד ${MAX_BOOST_LIMIT} ₪`)
  const body = parseBody(z.object({ good: money, fair: money }).refine((b) => b.fair >= b.good, { message: 'הגבול של "סביר" לא יכול להיות נמוך מהגבול של "טוב"', path: ['fair'] }), req, res)
  if (!body) return
  await putSetting(BOOST_LIMITS_KEY, { good: Math.round(body.good * 100) / 100, fair: Math.round(body.fair * 100) / 100 })
  res.json({ boostLimits: await boostLimits() })
})

/**
 * How customers do a task that has both a Word file and an in-portal document, when they did not choose (PDF tasks
 * 29 and 37): 'portal' (the default) or 'file'. A customer's own choice stays.
 */
adminGameRouter.put('/settings/work-way', async (req, res) => {
  const body = parseBody(z.object({ way: z.enum(WORK_WAYS) }), req, res)
  if (!body) return
  await putSetting('work-way', body.way)
  res.json({ workWay: await defaultWorkWay() })
})

adminGameRouter.put('/settings/hosts', async (req, res) => {
  const body = parseBody(z.object({ yarin: hostLookSchema, oren: hostLookSchema }), req, res)
  if (!body) return
  await putSetting('hosts', body)
  res.json({ hosts: await hostLooks() })
})

/** Any photo -> character look (for the hosts, or to try a look). Nothing is stored. */
adminGameRouter.post('/looks/detect', express.raw({ type: IMAGE_TYPES, limit: '5mb' }), async (req, res) => {
  const data: unknown = req.body
  const type = Buffer.isBuffer(data) ? detectImageType(data) : null
  if (!Buffer.isBuffer(data) || !type) {
    res.status(415).json({ error: 'העלו תמונה מסוג JPEG, PNG או WebP' })
    return
  }
  try {
    res.json({ look: await lookFromPhoto(data, type) })
  } catch (err) {
    if (!sendAiError(err, res)) throw err
  }
})

// ---------- Task game content (skill, worksheet, quiz, rubric) ----------

async function findTask(planId: string, taskId: string) {
  const plan = isValidObjectId(planId) ? await Plan.findById(planId) : null
  const task = plan?.chapters.flatMap((c) => c.tasks).find((t) => t._id.toString() === taskId)
  return plan && task ? { plan, task } : null
}

type ContentPatch = {
  skill?: string | null
  worksheet?: unknown
  quiz?: unknown
  rubric?: string[]
  practice?: string
  fileRule?: string
  handIn?: string
  mustPass?: boolean
  passScore?: number
  minutes?: number | null
  tracks?: string[]
  stages?: string[]
  docSlot?: string
  docUrl?: string
}

const contentView = (task: TaskDoc) => {
  const { skill, worksheet, quiz, rubric, practice, fileRule, handIn, mustPass, passScore, minutes, tracks, stages, docSlot, docUrl } = toTaskView(task)
  return { skill, worksheet, quiz, rubric, practice, fileRule, handIn, mustPass, passScore, minutes, tracks, stages, docSlot, docUrl }
}

/**
 * Writes one task's content with a single atomic update, so several tasks of the same plan
 * can be generated in parallel (a load-and-save of the whole plan would conflict).
 */
async function saveTaskContent(planId: Types.ObjectId, taskId: string, patch: ContentPatch) {
  const set: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(patch)) if (value !== undefined) set[`chapters.$[].tasks.$[task].${key}`] = value
  await Plan.updateOne({ _id: planId }, { $set: set }, { arrayFilters: [{ 'task._id': new Types.ObjectId(taskId) }] })
  forgetKnowledge()
  const found = await findTask(planId.toString(), taskId)
  return found ? contentView(found.task) : null
}

adminGameRouter.post('/plans/:planId/tasks/:taskId/generate', async (req, res) => {
  const body = parseBody(z.object({ sourceText: z.string().max(200_000).default('') }), req, res)
  if (!body) return
  const found = await findTask(req.params.planId, req.params.taskId)
  if (!found) {
    res.status(404).json({ error: 'המשימה לא נמצאה' })
    return
  }
  const { plan, task } = found
  const prompt = [
    `Task title: ${task.title}`,
    `Task instructions:\n${task.description || '(none)'}`,
    body.sourceText ? `Lesson material (slides and the original worksheet):\n${body.sourceText}` : '',
  ]
    .filter(Boolean)
    .join('\n\n')
  try {
    const content = await aiJson({ schema: taskContentSchema, system: CONTENT_SYSTEM, messages: [{ role: 'user', content: prompt }], effort: 'medium', maxTokens: 16000 })
    const saved = await saveTaskContent(plan._id, task._id.toString(), {
      skill: content.skill,
      worksheet: cleanWorksheet(content.worksheet),
      quiz: cleanQuiz(content.quiz),
      rubric: content.rubric.slice(0, 8).map((r) => r.slice(0, 300)),
    })
    res.json({ content: saved })
  } catch (err) {
    if (!sendAiError(err, res)) throw err
  }
})

adminGameRouter.patch('/plans/:planId/tasks/:taskId/content', async (req, res) => {
  const body = parseBody(
    z.object({
      skill: z.enum(SKILL_KEYS).nullable().optional(),
      worksheet: worksheetSchema.nullable().optional(),
      quiz: quizSchema.nullable().optional(),
      rubric: z.array(z.string().max(300)).max(10).optional(),
      practice: z.enum(PRACTICE_KINDS).optional(),
      fileRule: z.enum(FILE_RULES).optional(),
      handIn: z.enum(HAND_INS).optional(),
      mustPass: z.boolean().optional(),
      passScore: z.number().int().min(0).max(100).optional(),
      minutes: z.number().int().min(1).max(600).nullable().optional(),
      tracks: z.array(z.enum(TRACK_KEYS)).optional(),
      stages: z.array(z.enum(STAGE_KEYS)).optional(),
      docSlot: z.enum(DOC_SLOT_KEYS).optional(),
      docUrl: z
        .string()
        .trim()
        .max(500)
        .refine((v) => v === '' || googleDocId(v) !== null, 'צריך קישור למסמך Google Docs (docs.google.com/document/...)')
        .optional(),
    }),
    req,
    res,
  )
  if (!body) return
  const found = await findTask(req.params.planId, req.params.taskId)
  if (!found) {
    res.status(404).json({ error: 'המשימה לא נמצאה' })
    return
  }
  const saved = await saveTaskContent(found.plan._id, req.params.taskId, {
    skill: body.skill,
    worksheet: body.worksheet === undefined ? undefined : cleanWorksheet(body.worksheet),
    quiz: body.quiz === undefined ? undefined : cleanQuiz(body.quiz),
    rubric: body.rubric,
    practice: body.practice,
    fileRule: body.fileRule,
    handIn: body.handIn,
    mustPass: body.mustPass,
    passScore: body.passScore,
    minutes: body.minutes,
    tracks: body.tracks,
    stages: body.stages,
    docSlot: body.docSlot,
    docUrl: body.docUrl === undefined ? undefined : body.docUrl && `https://docs.google.com/document/d/${googleDocId(body.docUrl)}/edit`,
  })
  res.json({ content: saved })
})

