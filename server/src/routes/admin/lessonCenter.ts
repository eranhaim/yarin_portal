import { Router, type Response } from 'express'
import { isValidObjectId } from 'mongoose'
import { z } from 'zod'
import { aiWorks, sendAiError } from '../../ai/claude.ts'
import { COACHES } from '../../ai/coaches.ts'
import { forgetKnowledge } from '../../ai/knowledge.ts'
import { forgetReleases } from '../../ai/release.ts'
import { adminOf } from '../../auth/admin.ts'
import type { WorksheetField } from '../../game/content.ts'
import { parseBody } from '../../http.ts'
import { barContentBody } from '../../knowledge/barText.ts'
import { addToBar, approveBar, BarError, barCounts, barJobOf, barState, barView, restoreBar, saveBar, startBarJob, stopBarJob, writeBar } from '../../knowledge/bars.ts'
import { cardContentBody, MAX_FOR_ADI } from '../../knowledge/cardText.ts'
import { addToDraft, CardError, cardView, coachesOf, publishCard, restoreVersion, saveDraft, testCard, testViews, writeCard } from '../../knowledge/cards.ts'
import { addGapToWorksheet, auditPlan, auditTaskOf, checkPlanSources, checkSource, compareSource, compareView, CompareError, fieldCount } from '../../knowledge/materials.ts'
import { logAction } from '../../models/ActionLog.ts'
import { Customer } from '../../models/Customer.ts'
import { COACH_PERSONAS, LessonNote } from '../../models/Game.ts'
import { approveRules, rulesView, saveRules } from '../../knowledge/rules.ts'
import { CARD_LISTS, LessonCard, type GapKind, type LessonCardDoc } from '../../models/LessonCard.ts'
import { Plan, type PlanDoc, type TaskDoc } from '../../models/Plan.ts'

// "חומרי השיעורים" (Yarin, Dec 2026, items 2 and 3): every lesson with what it has and what it misses, the check of
// its Google Docs source document, and the comparison of that document with the portal.
export const lessonCenterRouter = Router()

async function findLesson(planId: string, taskId: string, res: Response) {
  const plan = isValidObjectId(planId) ? await Plan.findById(planId) : null
  const task = plan?.chapters.flatMap((c) => c.tasks).find((t) => t._id.toString() === taskId)
  if (!plan || !task) {
    res.status(404).json({ error: 'השיעור לא נמצא' })
    return null
  }
  return { plan, task }
}

/** All the plans, and the lessons of one (the plan with the most customers when none is chosen). */
lessonCenterRouter.get('/lesson-center', async (req, res) => {
  const [plans, counts] = await Promise.all([
    Plan.find({}, { title: 1, chapters: 1 }).sort({ createdAt: 1 }),
    Customer.aggregate<{ _id: unknown; n: number }>([{ $match: { planId: { $ne: null } } }, { $group: { _id: '$planId', n: { $sum: 1 } } }]),
  ])
  const customersOf = new Map(counts.map((c) => [String(c._id), c.n]))
  const list = plans.map((p) => ({ id: p.id as string, title: p.title, lessons: p.chapters.reduce((n, c) => n + c.tasks.length, 0), customers: customersOf.get(p.id as string) ?? 0 }))
  const wanted = typeof req.query.planId === 'string' ? req.query.planId : ''
  const chosen = plans.find((p) => p.id === wanted) ?? [...plans].sort((a, b) => (customersOf.get(b.id as string) ?? 0) - (customersOf.get(a.id as string) ?? 0))[0]
  const plan = chosen ? await Plan.findById(chosen._id) : null
  res.json({ plans: list, planId: plan ? (plan.id as string) : null, lessons: plan ? await auditPlan(plan) : [], ai: aiWorks() })
})

/** One lesson: its audit, and the full comparison with its source document. */
lessonCenterRouter.get('/lesson-center/plans/:planId/tasks/:taskId', async (req, res) => {
  const found = await findLesson(req.params.planId, req.params.taskId, res)
  if (!found) return
  const [lesson, card] = await Promise.all([auditTaskOf(found.plan, req.params.taskId), LessonCard.findOne({ taskId: found.task._id }, { 'source.text': 0 })])
  res.json({ lesson, compare: compareView(card), ai: aiWorks() })
})

/** Opens every Google Docs link of the plan: is it open to view, and does its title fit the lesson. No AI. */
lessonCenterRouter.post('/lesson-center/plans/:planId/check-docs', async (req, res) => {
  const plan = isValidObjectId(req.params.planId) ? await Plan.findById(req.params.planId) : null
  if (!plan) {
    res.status(404).json({ error: 'התוכנית לא נמצאה' })
    return
  }
  const result = await checkPlanSources(plan)
  res.json({ ...result, lessons: await auditPlan(plan) })
})

lessonCenterRouter.post('/lesson-center/plans/:planId/tasks/:taskId/check-doc', async (req, res) => {
  const found = await findLesson(req.params.planId, req.params.taskId, res)
  if (!found) return
  await checkSource(found.plan, found.task)
  res.json({ lesson: await auditTaskOf(found.plan, req.params.taskId) })
})

/** Compares the source document with what the portal holds (one AI call). */
lessonCenterRouter.post('/lesson-center/plans/:planId/tasks/:taskId/compare', async (req, res) => {
  const found = await findLesson(req.params.planId, req.params.taskId, res)
  if (!found) return
  try {
    const card = await compareSource(found.plan, found.task, adminOf(res).name)
    res.json({ lesson: await auditTaskOf(found.plan, req.params.taskId), compare: compareView(card) })
  } catch (err) {
    if (err instanceof CompareError) {
      res.status(422).json({ error: err.message })
      return
    }
    if (!sendAiError(err, res)) throw err
  }
})

/** Where a gap goes: a list of the knowledge card, or the task's checking bar (an example, a criterion). */
const GAP_TO_CARD: Record<GapKind, { card: (typeof CARD_LISTS)[number] } | { bar: 'example' | 'criterion' }> = {
  question: { card: 'questions' },
  template: { card: 'templates' },
  example: { bar: 'example' },
  explanation: { card: 'principles' },
  method: { card: 'methods' },
  mistake: { card: 'mistakes' },
  task: { card: 'applyTasks' },
  criterion: { bar: 'criterion' },
}

/** One gap of the comparison: add it to the work screen or to the knowledge card, put it aside, or open it again. */
lessonCenterRouter.post('/lesson-center/plans/:planId/tasks/:taskId/gaps/:gapId', async (req, res) => {
  const body = parseBody(z.object({ action: z.enum(['worksheet', 'card', 'ignore', 'done', 'open']) }), req, res)
  if (!body) return
  const found = await findLesson(req.params.planId, req.params.taskId, res)
  if (!found) return
  const card = await LessonCard.findOne({ taskId: found.task._id })
  const gap = card?.compare?.gaps.find((g) => g.id === req.params.gapId)
  if (!card || !gap) {
    res.status(404).json({ error: 'הפריט לא נמצא. הריצו את ההשוואה שוב.' })
    return
  }
  if (body.action === 'worksheet') {
    if (!gap.field) {
      res.status(422).json({ error: 'לפריט הזה אין שדה מוכן למסך העבודה.' })
      return
    }
    await addGapToWorksheet(found.plan, found.task, gap.field as WorksheetField)
  }
  if (body.action === 'card') {
    const text = (gap.quote || gap.title || '').trim()
    if (!text) {
      res.status(422).json({ error: 'אין בפריט טקסט להוסיף.' })
      return
    }
    const to = GAP_TO_CARD[gap.kind]
    if ('bar' in to) await addToBar(found.plan._id, found.task._id, to.bar, text, adminOf(res).name)
    else await addToDraft(found.plan._id, found.task._id, to.card, text, adminOf(res).name)
  }
  gap.status = body.action === 'open' ? 'open' : body.action === 'ignore' ? 'ignored' : 'added'
  // The card may have changed under us (addToDraft saved the draft): change only the gap.
  await LessonCard.updateOne({ _id: card._id, 'compare.gaps.id': gap.id }, { $set: { 'compare.gaps.$.status': gap.status } })
  const plan = (await Plan.findById(found.plan._id))!
  res.json({ lesson: await auditTaskOf(plan, req.params.taskId), compare: compareView(card) })
})

// ---------- The knowledge card (item 18) ----------

/** What the card is written from: the lesson's material, as the card's page lists it. */
async function cardSources(planId: string, taskId: string) {
  const [note, card] = await Promise.all([
    LessonNote.findOne({ taskId }, { summary: 1, keyPoints: 1, method: 1, review: 1, slides: 1, transcript: 1 }),
    LessonCard.findOne({ taskId }, { source: 1 }),
  ])
  const words = (text: string | null | undefined) => (text ?? '').split(/\s+/).filter(Boolean).length
  return {
    transcriptLines: note?.transcript.length ?? 0,
    slidesWords: words(note?.slides),
    methodWords: words(note?.method),
    reviewWords: words(note?.review),
    summary: note?.summary ?? '',
    source: card?.source ? { title: card.source.title ?? '', state: card.source.state, words: card.source.words ?? 0 } : null,
    planId,
  }
}

async function cardReply(found: { plan: PlanDoc; task: TaskDoc }, taskId: string) {
  const [card, sources, lesson] = await Promise.all([LessonCard.findOne({ taskId }, { 'source.text': 0 }), cardSources(found.plan.id as string, taskId), auditTaskOf(found.plan, taskId)])
  return {
    card: cardView(card),
    bar: barItem(card),
    sources,
    lesson,
    coaches: coachesOf(found.task).map((p) => ({ key: p, title: COACHES[p].title })),
    maxForAdi: MAX_FOR_ADI,
    ai: aiWorks(),
  }
}

lessonCenterRouter.get('/lesson-center/plans/:planId/tasks/:taskId/card', async (req, res) => {
  const found = await findLesson(req.params.planId, req.params.taskId, res)
  if (!found) return
  res.json(await cardReply(found, req.params.taskId))
})

/** Saves the draft. The AI does not read it until it is tested and published. */
lessonCenterRouter.put('/lesson-center/plans/:planId/tasks/:taskId/card', async (req, res) => {
  const body = parseBody(z.object({ content: cardContentBody }), req, res)
  if (!body) return
  const found = await findLesson(req.params.planId, req.params.taskId, res)
  if (!found) return
  await saveDraft(found.plan._id, found.task._id, body.content, adminOf(res).name)
  res.json(await cardReply(found, req.params.taskId))
})

/** The bot writes the draft from the lesson's material (one AI call): only the empty parts, or all of them. */
lessonCenterRouter.post('/lesson-center/plans/:planId/tasks/:taskId/card/write', async (req, res) => {
  const body = parseBody(z.object({ mode: z.enum(['empty', 'all']).default('empty') }), req, res)
  if (!body) return
  const found = await findLesson(req.params.planId, req.params.taskId, res)
  if (!found) return
  try {
    await writeCard(found.plan, found.task, body.mode, adminOf(res).name)
    res.json(await cardReply(found, req.params.taskId))
  } catch (err) {
    if (err instanceof CardError) {
      res.status(422).json({ error: err.message })
      return
    }
    if (!sendAiError(err, res)) throw err
  }
})

const testBody = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('review'), sample: z.enum(['excellent', 'partial', 'weak', 'own']), set: z.number().int().min(0).max(3).default(0), text: z.string().max(6000).default('') }),
  z.object({ kind: z.literal('coach'), persona: z.enum(COACH_PERSONAS), question: z.string().trim().min(2).max(1200) }),
])

/** A test as a sample participant: the real examiner (or a real coach) with the draft card. One AI call. */
lessonCenterRouter.post('/lesson-center/plans/:planId/tasks/:taskId/card/test', async (req, res) => {
  const body = parseBody(testBody, req, res)
  if (!body) return
  const found = await findLesson(req.params.planId, req.params.taskId, res)
  if (!found) return
  if (!aiWorks()) {
    res.status(503).json({ error: 'ה-AI כבוי עכשיו, אז אי אפשר להריץ בדיקה.' })
    return
  }
  try {
    await testCard(found.task, body, adminOf(res).name)
    res.json(await cardReply(found, req.params.taskId))
  } catch (err) {
    if (err instanceof CardError) {
      res.status(422).json({ error: err.message })
      return
    }
    if (!sendAiError(err, res)) throw err
  }
})

/** The AI reads the tested draft from now on. The coaches and Adi still wait for their own gates. */
lessonCenterRouter.post('/lesson-center/plans/:planId/tasks/:taskId/card/publish', async (req, res) => {
  const body = parseBody(z.object({ note: z.string().max(200).default('') }), req, res)
  if (!body) return
  const found = await findLesson(req.params.planId, req.params.taskId, res)
  if (!found) return
  const admin = adminOf(res)
  const out = await publishCard(found.plan._id, found.task._id, admin.name, body.note)
  if ('error' in out) {
    res.status(out.status).json({ error: out.error })
    return
  }
  // The coaches learn from the lessons: their version changes, and the new knowledge waits for their lab tests.
  forgetKnowledge()
  forgetReleases()
  const version = out.card.published?.version ?? 0
  await logAction({ kind: 'knowledge', actor: admin.name, actorId: admin.id, text: `כרטיס הידע של „${found.task.title}”, גרסה ${version}${body.note ? `: ${body.note}` : ''}`, result: 'done', detail: 'lesson-card' })
  res.json(await cardReply(found, req.params.taskId))
})

/** An earlier version comes back as the draft (to test and publish again). */
lessonCenterRouter.post('/lesson-center/plans/:planId/tasks/:taskId/card/restore', async (req, res) => {
  const body = parseBody(z.object({ version: z.number().int().min(1) }), req, res)
  if (!body) return
  const found = await findLesson(req.params.planId, req.params.taskId, res)
  if (!found) return
  const card = await restoreVersion(found.plan._id, found.task._id, body.version, adminOf(res).name)
  if (!card) {
    res.status(404).json({ error: 'הגרסה לא נמצאה.' })
    return
  }
  res.json(await cardReply(found, req.params.taskId))
})

// ---------- The checking bar of every task (item 18, Yarin's answer examples) ----------

/** The bar of one task as the team's screens show it, with the examiner tests that ran on a bar. */
type BarCard = Pick<LessonCardDoc, 'barDraft' | 'barHash' | 'barAt' | 'barBy' | 'barAiAt' | 'barAiHash' | 'barApproved' | 'barVersions' | 'tests'>
function barItem(card: BarCard | null) {
  return { ...barView(card), state: barState(card), tests: testViews(card).filter((t) => t.barHash).slice(0, 8) }
}

async function barReply(taskId: TaskDoc['_id']) {
  const card = await LessonCard.findOne({ taskId }, { barDraft: 1, barHash: 1, barAt: 1, barBy: 1, barAiAt: 1, barAiHash: 1, barApproved: 1, barVersions: 1, tests: 1 })
  return { bar: barItem(card) }
}

async function planOf(planId: string, res: Response) {
  const plan = isValidObjectId(planId) ? await Plan.findById(planId) : null
  if (!plan) res.status(404).json({ error: 'התוכנית לא נמצאה' })
  return plan
}

/** Every task of a plan with its bar, the counts, the batch that runs, and the program's checking rules. */
lessonCenterRouter.get('/lesson-center/plans/:planId/bars', async (req, res) => {
  const plan = await planOf(req.params.planId, res)
  if (!plan) return
  const ids = plan.chapters.flatMap((c) => c.tasks.map((t) => t._id))
  const [cards, counts, rules] = await Promise.all([
    LessonCard.find({ taskId: { $in: ids } }, { taskId: 1, barDraft: 1, barHash: 1, barAt: 1, barBy: 1, barAiAt: 1, barAiHash: 1, barApproved: 1, barVersions: 1, tests: 1 }),
    barCounts(plan),
    rulesView(),
  ])
  const cardOf = new Map(cards.map((c) => [c.taskId.toString(), c]))
  const tasks = plan.chapters.flatMap((chapter, ci) =>
    chapter.tasks
      .filter((t) => t.practice !== 'diagnosis')
      .map((task) => ({
        taskId: task._id.toString(),
        chapterId: chapter._id.toString(),
        chapter: chapter.title,
        level: ci + 1,
        index: chapter.tasks.indexOf(task) + 1,
        title: task.title,
        handIn: task.handIn ?? 'file',
        fields: fieldCount(task.worksheet),
        bar: barItem(cardOf.get(task._id.toString()) ?? null),
      })),
  )
  res.json({ plan: { id: plan.id as string, title: plan.title }, tasks, counts, job: barJobOf(plan.id as string), rules, ai: aiWorks() })
})

/** Saves the bar's draft. The AI does not read it until a person approves it. */
lessonCenterRouter.put('/lesson-center/plans/:planId/tasks/:taskId/bar', async (req, res) => {
  const body = parseBody(z.object({ content: barContentBody }), req, res)
  if (!body) return
  const found = await findLesson(req.params.planId, req.params.taskId, res)
  if (!found) return
  await saveBar(found.plan._id, found.task._id, body.content, adminOf(res).name)
  res.json(await barReply(found.task._id))
})

/** The bot writes a draft of this task's bar (one AI call). Without force, only when the task has no bar yet. */
lessonCenterRouter.post('/lesson-center/plans/:planId/tasks/:taskId/bar/write', async (req, res) => {
  const body = parseBody(z.object({ force: z.boolean().default(false) }), req, res)
  if (!body) return
  const found = await findLesson(req.params.planId, req.params.taskId, res)
  if (!found) return
  try {
    const card = await writeBar(found.plan, found.task, adminOf(res).name, body.force)
    if (!card) {
      res.status(409).json({ error: 'למשימה כבר יש רף. כדי לכתוב טיוטה חדשה במקומו, בחרו „טיוטה חדשה מה-AI”.' })
      return
    }
    res.json(await barReply(found.task._id))
  } catch (err) {
    if (err instanceof BarError) {
      res.status(422).json({ error: err.message })
      return
    }
    if (!sendAiError(err, res)) throw err
  }
})

/** The examiner, the draft of the team's check and the coaches read this bar from now on. */
lessonCenterRouter.post('/lesson-center/plans/:planId/tasks/:taskId/bar/approve', async (req, res) => {
  const found = await findLesson(req.params.planId, req.params.taskId, res)
  if (!found) return
  const admin = adminOf(res)
  const out = await approveBar(found.plan._id, found.task._id, admin.name)
  if ('error' in out) {
    res.status(out.status).json({ error: out.error })
    return
  }
  // The coaches read a short form of the bar: their version changes, and it waits for their lab tests.
  forgetKnowledge()
  forgetReleases()
  await logAction({ kind: 'knowledge', actor: admin.name, actorId: admin.id, text: `רף הבדיקה של „${found.task.title}”, גרסה ${out.card.barApproved?.version ?? 0}`, result: 'done', detail: 'lesson-bar' })
  res.json(await barReply(found.task._id))
})

/** An approved version comes back as the draft (to approve it again). */
lessonCenterRouter.post('/lesson-center/plans/:planId/tasks/:taskId/bar/restore', async (req, res) => {
  const body = parseBody(z.object({ version: z.number().int().min(1) }), req, res)
  if (!body) return
  const found = await findLesson(req.params.planId, req.params.taskId, res)
  if (!found) return
  const card = await restoreBar(found.plan._id, found.task._id, body.version, adminOf(res).name)
  if (!card) {
    res.status(404).json({ error: 'הגרסה לא נמצאה.' })
    return
  }
  res.json(await barReply(found.task._id))
})

/** The real examiner reads one sample answer of the bar (or the team's own answer) with the draft bar. One AI call. */
lessonCenterRouter.post('/lesson-center/plans/:planId/tasks/:taskId/bar/test', async (req, res) => {
  const body = parseBody(z.object({ sample: z.enum(['excellent', 'partial', 'weak', 'own']), set: z.number().int().min(0).max(3).default(0), text: z.string().max(6000).default('') }), req, res)
  if (!body) return
  const found = await findLesson(req.params.planId, req.params.taskId, res)
  if (!found) return
  if (!aiWorks()) {
    res.status(503).json({ error: 'ה-AI כבוי עכשיו, אז אי אפשר להריץ בדיקה.' })
    return
  }
  try {
    await testCard(found.task, { kind: 'review', ...body }, adminOf(res).name)
    res.json(await barReply(found.task._id))
  } catch (err) {
    if (err instanceof CardError) {
      res.status(422).json({ error: err.message })
      return
    }
    if (!sendAiError(err, res)) throw err
  }
})

/** Drafts for every task of the plan that has no bar. dryRun: only the counts (no AI call). Can run again: it
 * skips every task that has a bar (a draft or an approved one), so an edited or approved bar is never written over. */
lessonCenterRouter.post('/lesson-center/plans/:planId/bars/write', async (req, res) => {
  const body = parseBody(z.object({ dryRun: z.boolean().default(false) }), req, res)
  if (!body) return
  const plan = await planOf(req.params.planId, res)
  if (!plan) return
  if (body.dryRun) {
    res.json({ counts: await barCounts(plan), job: barJobOf(plan.id as string) })
    return
  }
  if (!aiWorks()) {
    res.status(503).json({ error: 'ה-AI כבוי עכשיו, אז אי אפשר לכתוב טיוטות.' })
    return
  }
  const admin = adminOf(res)
  const job = await startBarJob(plan, admin.name)
  await logAction({ kind: 'knowledge', actor: admin.name, actorId: admin.id, text: `טיוטות רף בדיקה ל-${job.total} משימות ב„${plan.title}”`, result: 'done', detail: 'lesson-bar' })
  res.json({ counts: await barCounts(plan), job })
})

lessonCenterRouter.post('/lesson-center/plans/:planId/bars/stop', async (req, res) => {
  const plan = await planOf(req.params.planId, res)
  if (!plan) return
  res.json({ job: stopBarJob(plan.id as string) })
})

// ---------- The program's checking rules (one text for every task) ----------

lessonCenterRouter.get('/lesson-center/rules', async (_req, res) => {
  res.json({ rules: await rulesView() })
})

lessonCenterRouter.put('/lesson-center/rules', async (req, res) => {
  const body = parseBody(z.object({ text: z.string().max(6000) }), req, res)
  if (!body) return
  await saveRules(body.text, adminOf(res).name)
  res.json({ rules: await rulesView() })
})

/** The examiner and the draft of the team's check apply the rules to every task from now on. */
lessonCenterRouter.post('/lesson-center/rules/approve', async (_req, res) => {
  const admin = adminOf(res)
  const out = await approveRules(admin.name)
  if ('error' in out) {
    res.status(out.status).json({ error: out.error })
    return
  }
  const rules = await rulesView()
  await logAction({ kind: 'knowledge', actor: admin.name, actorId: admin.id, text: `כללי הבדיקה של התוכנית, גרסה ${rules.approved?.version ?? 0}`, result: 'done', detail: 'check-rules' })
  res.json({ rules })
})
