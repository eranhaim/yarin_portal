import { Router } from 'express'
import { isValidObjectId } from 'mongoose'
import { z } from 'zod'
import { draftFieldGuides, hasLessonMaterial } from '../../ai/fieldGuide.ts'
import { aiWorks, sendAiError } from '../../ai/claude.ts'
import { adminOf } from '../../auth/admin.ts'
import { automaticKeys, isSourceKey, keyLabel, minOf, sourceCatalog } from '../../content/fieldSources.ts'
import type { Worksheet } from '../../game/content.ts'
import { parseBody } from '../../http.ts'
import { logAction } from '../../models/ActionLog.ts'
import { Plan, type PlanDoc, type TaskDoc } from '../../models/Plan.ts'
import { SETUP_LIMITS as L, WorksheetSetup, type WorksheetSetupDoc } from '../../models/WorksheetSetup.ts'

// The admin side of the work screen's questions (Yarin's list of 12/10, items 1 and 5): for each question of a
// lesson, Yarin and Oran write the explanation from the lesson, set the smallest number of rows, and choose which
// earlier answers of the customer show under it.
export const worksheetSetupRouter = Router()

async function findTask(planId: string, taskId: string): Promise<{ plan: PlanDoc; task: TaskDoc } | null> {
  const plan = isValidObjectId(planId) ? await Plan.findById(planId) : null
  const task = plan?.chapters.flatMap((c) => c.tasks).find((t) => t._id.toString() === taskId)
  return plan && task ? { plan, task } : null
}

const fieldsOf = (task: TaskDoc) => ((task.worksheet as Worksheet | null)?.sections ?? []).flatMap((s) => s.fields)

function view(plan: PlanDoc, task: TaskDoc, setup: WorksheetSetupDoc | null) {
  const auto = automaticKeys(plan, task._id.toString())
  const named = (keys: string[]) => keys.map((key) => ({ key, label: keyLabel(key, plan) }))
  return {
    fields: fieldsOf(task).map((field) => {
      const own = setup?.fields.find((f) => f.fieldId === field.id)
      return {
        fieldId: field.id,
        min: own?.min ?? null,
        /** The minimum in use when Yarin set none: the rows of the worksheet. */
        defaultMin: minOf(field, undefined),
        what: own?.what ?? '',
        why: own?.why ?? '',
        how: own?.how ?? '',
        example: own?.example ?? '',
        auto: own?.auto ?? true,
        sources: named(own?.sources ?? []),
        columns: field.columns.map((_, index) => ({ index, sources: named(own?.columns.find((c) => c.index === index)?.sources ?? []) })),
        /** What the question gets by itself, with no choice of Yarin. */
        automatic: { sources: named(auto[field.id]?.sources ?? []), columns: (auto[field.id]?.columns ?? []).map((c) => ({ index: c.index, sources: named(c.sources) })) },
      }
    }),
    updatedBy: setup?.updatedBy ?? '',
    updatedAt: setup?.updatedAt ?? null,
  }
}

worksheetSetupRouter.get('/plans/:planId/tasks/:taskId/worksheet-setup', async (req, res) => {
  const found = await findTask(req.params.planId, req.params.taskId)
  if (!found) {
    res.status(404).json({ error: 'המשימה לא נמצאה' })
    return
  }
  const [setup, material] = await Promise.all([WorksheetSetup.findOne({ taskId: found.task._id }), hasLessonMaterial(found.task)])
  res.json({ setup: view(found.plan, found.task, setup), catalog: sourceCatalog(found.plan, req.params.taskId), ai: aiWorks(), material })
})

const text = z.string().trim().max(L.guide, `עד ${L.guide.toLocaleString('en-US')} תווים`)
const keys = z.array(z.string().trim().max(120)).max(L.sources, `עד ${L.sources} מקורות לשאלה`)

const saveSchema = z.object({
  fields: z
    .array(
      z.object({
        fieldId: z.string().trim().min(1).max(60),
        min: z.number().int().min(0).max(40).nullable(),
        what: text,
        why: text,
        how: text,
        example: text,
        auto: z.boolean(),
        sources: keys,
        columns: z.array(z.object({ index: z.number().int().min(0).max(L.columns - 1), sources: keys })).max(L.columns),
      }),
    )
    .max(L.fields),
})

worksheetSetupRouter.put('/plans/:planId/tasks/:taskId/worksheet-setup', async (req, res) => {
  const body = parseBody(saveSchema, req, res)
  if (!body) return
  const found = await findTask(req.params.planId, req.params.taskId)
  if (!found) {
    res.status(404).json({ error: 'המשימה לא נמצאה' })
    return
  }
  const { plan, task } = found
  const known = new Map(fieldsOf(task).map((f) => [f.id, f]))
  const clean = (list: string[]) => [...new Set(list.filter(isSourceKey))]
  const fields = body.fields.flatMap((f) => {
    const field = known.get(f.fieldId)
    if (!field) return []
    const rows = field.type === 'list' || field.type === 'table'
    const entry = {
      fieldId: f.fieldId,
      min: rows ? f.min : null,
      what: f.what,
      why: f.why,
      how: f.how,
      example: f.example,
      auto: f.auto,
      sources: clean(f.sources),
      columns: f.columns.filter((c) => c.index < field.columns.length).flatMap((c) => (clean(c.sources).length ? [{ index: c.index, sources: clean(c.sources) }] : [])),
    }
    // A question with nothing set keeps no entry: it follows the automatic choice.
    const empty = entry.min === null && !entry.what && !entry.why && !entry.how && !entry.example && entry.auto && !entry.sources.length && !entry.columns.length
    return empty ? [] : [entry]
  })
  const admin = adminOf(res)
  const setup = await WorksheetSetup.findOneAndUpdate({ taskId: task._id }, { $set: { planId: plan._id, fields, updatedBy: admin.name } }, { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true })
  await logAction({ kind: 'knowledge', actor: admin.name, actorId: admin.id, text: `מסך העבודה: עודכנו ההסברים והמקורות של „${task.title}”`, result: 'done', detail: '' })
  res.json({ setup: view(plan, task, setup) })
})

// A draft of the explanations from the lesson's own material. Nothing is saved: the admin reads, fixes and saves.
worksheetSetupRouter.post('/plans/:planId/tasks/:taskId/worksheet-setup/draft', async (req, res) => {
  const found = await findTask(req.params.planId, req.params.taskId)
  if (!found) {
    res.status(404).json({ error: 'המשימה לא נמצאה' })
    return
  }
  if (!(await hasLessonMaterial(found.task))) {
    res.status(409).json({ error: 'אין עדיין חומר של השיעור לכתוב ממנו (שיטה, סיכום או מצגת). כתבו קודם את "מה השיעור מלמד".' })
    return
  }
  try {
    res.json({ drafts: await draftFieldGuides(found.task) })
  } catch (err) {
    if (!sendAiError(err, res)) throw err
  }
})
