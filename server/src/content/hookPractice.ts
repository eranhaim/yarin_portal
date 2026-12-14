import type { Types } from 'mongoose'
import { isViewOnly } from '../auth/viewOnly.ts'
import type { Worksheet } from '../game/content.ts'
import { ContentItem, ideaKey, logStage, MAX_CONTENT_ITEMS, MAX_SCRIPT_VERSIONS, toContentItemView, type ContentItemDoc, type ContentStage } from '../models/Content.ts'
import type { CustomerDoc } from '../models/Customer.ts'
import { WorksheetResponse } from '../models/Game.ts'
import { HookPractice, PRACTICE_OPTIONS, PRACTICE_SCRIPTS, type HookPracticeDoc } from '../models/HookPractice.ts'
import { MethodItem } from '../models/MethodItem.ts'
import { docSlotOf, learnerTasks, type PlanDoc } from '../models/Plan.ts'
import { columnOf, findTable, readTables, rowsOf, syncTable, type SheetField } from './lessonSheets.ts'

// The hook-warehouse practice (Yarin's 12/10 list, item 14): the scripts of lesson 10 and the hooks of lesson 11 come
// by themselves, with the idea, the audience, the message and the current hook. The customer's work (three templates,
// three openings and the final hook for each script) is written into the tables of lesson 12, and the final hook goes
// into the script in content management when the customer says so. No AI is needed for any of it.

export type PracticeOption = { templateId: string | null; family: string; template: string; text: string; expect: string }
export type PracticeScript = {
  key: string
  n: number
  title: string
  audience: string
  message: string
  /** The hook the script has now (lesson 11's choice, else lesson 10's first hook, else the card's hook). */
  currentHook: string
  script: string
  cta: string
  from: 'lesson' | 'content'
  itemId: string | null
  itemStage: ContentStage | null
  /** The hook on the content card now (null = no card yet). */
  itemHook: string | null
  options: PracticeOption[]
  chosen: number | null
  why: string
  applied: { at: string; hook: string } | null
}
type Lesson = { taskId: string; chapterId: string; title: string }
export type PracticeView = {
  scripts: PracticeScript[]
  lessons: { scripts: Lesson | null; hooks: Lesson | null; practice: Lesson | null }
  /** The tables of lesson 12: `linked` = the tool fills them; `own` = tables that the customer changed by hand (left alone). */
  sheet: { linked: boolean; own: string[]; closed: boolean }
  target: { scripts: number; options: number }
}

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text)
const lessonOf = (f: SheetField | null): Lesson | null => (f ? { taskId: f.taskId, chapterId: f.chapterId, title: f.title } : null)

/** The tables of the three lessons, by their field ids (the plan of 2026-12), or by their columns when the plan changed. */
function sheets(plan: PlanDoc | null, customer: CustomerDoc) {
  return {
    scripts: findTable(plan, customer, ['scripts_table'], (f, task) => docSlotOf(task) === 'scripts' && columnOf(f, /רעיון|נושא/) >= 0 && columnOf(f, /הוק/) >= 0 && columnOf(f, /גוף|תסריט/) >= 0),
    finalHooks: findTable(plan, customer, ['final_hooks'], (f) => columnOf(f, /נושא/) >= 0 && columnOf(f, /ההוק (שנבחר|הנבחר)/) >= 0),
    firstHooks: findTable(plan, customer, ['existing_hooks'], (f) => columnOf(f, /נושא/) >= 0 && columnOf(f, /למי/) >= 0 && columnOf(f, /הוק/) >= 0),
    overview: findTable(plan, customer, ['scripts_overview']),
    options: findTable(plan, customer, ['hook_options']),
    chosen: findTable(plan, customer, ['chosen_hooks']),
  }
}

/** Who the avatar is, in the customer's words (the first answer of the avatar lesson about the audience). */
async function audienceOf(customer: CustomerDoc, plan: PlanDoc | null): Promise<string> {
  if (!plan) return ''
  for (const task of learnerTasks(plan, customer)) {
    if (docSlotOf(task) !== 'avatar') continue
    const field = ((task.worksheet as Worksheet | null)?.sections ?? []).flatMap((s) => s.fields).find((f) => f.id === 'who_audience' || /מי האנשים|קהל היעד/.test(f.label))
    if (!field) continue
    const response = await WorksheetResponse.findOne({ customerId: customer._id, taskId: task._id }).select('answers')
    const value = ((response?.answers ?? {}) as Record<string, unknown>)[field.id]
    if (typeof value === 'string' && value.trim()) return clip(value.trim().replace(/\s+/g, ' '), 200)
  }
  return ''
}

const emptyOption = (): PracticeOption => ({ templateId: null, family: '', template: '', text: '', expect: '' })

type Base = Omit<PracticeScript, 'options' | 'chosen' | 'why' | 'applied' | 'n'>

async function scriptsOf(customer: CustomerDoc, plan: PlanDoc | null, doc: HookPracticeDoc | null) {
  const s = sheets(plan, customer)
  const [tables, items, audience] = await Promise.all([
    readTables(customer._id, [s.scripts, s.finalHooks, s.firstHooks]),
    ContentItem.find({ customerId: customer._id }).select('title hook script cta message stage updatedAt').sort({ updatedAt: -1 }).limit(MAX_CONTENT_ITEMS),
    audienceOf(customer, plan),
  ])
  const byKey = new Map(items.map((i) => [ideaKey(i.title), i]))
  const byId = new Map(items.map((i) => [i.id as string, i]))
  const entries = new Map((doc?.entries ?? []).map((e) => [e.key, e]))
  const list: Base[] = []
  const used = new Set<string>()

  if (s.scripts) {
    const col = { idea: columnOf(s.scripts.field, /רעיון|נושא/), message: columnOf(s.scripts.field, /ייקח|תוצאה אחת|מסר/), hook: columnOf(s.scripts.field, /הוק/), body: columnOf(s.scripts.field, /גוף|תסריט/), cta: columnOf(s.scripts.field, /קריאה לפעולה/) }
    const finals = rowsOf(tables, s.finalHooks)
    const firsts = rowsOf(tables, s.firstHooks)
    const fin = s.finalHooks ? { topic: columnOf(s.finalHooks.field, /נושא/), hook: columnOf(s.finalHooks.field, /ההוק (שנבחר|הנבחר)|הוק/) } : null
    const fst = s.firstHooks ? { topic: columnOf(s.firstHooks.field, /נושא/), who: columnOf(s.firstHooks.field, /למי/) } : null
    /** The row of a hooks table for this script: the same topic, else the same place in the table. */
    const match = (rows: string[][], topic: number, key: string, i: number) => rows.find((r) => topic >= 0 && ideaKey(r[topic] ?? '') === key) ?? rows[i]
    rowsOf(tables, s.scripts).forEach((row, i) => {
      const title = (row[col.idea < 0 ? 0 : col.idea] ?? '').replace(/\s+/g, ' ').trim()
      if (!title || list.length >= PRACTICE_SCRIPTS) return
      const key = ideaKey(title)
      const practice = entries.get(`row:${i}`)
      const item = (practice?.itemId ? byId.get(practice.itemId.toString()) : undefined) ?? byKey.get(key) ?? null
      if (item) used.add(item.id as string)
      const final = fin ? match(finals, fin.topic, key, i) : undefined
      const first = fst ? match(firsts, fst.topic, key, i) : undefined
      list.push({
        key: `row:${i}`,
        title: clip(title, 300),
        audience: clip((fst && fst.who >= 0 ? (first?.[fst.who] ?? '') : '') || audience, 300),
        message: clip((col.message >= 0 ? (row[col.message] ?? '') : '') || item?.message || '', 300),
        currentHook: clip((fin && fin.hook >= 0 ? (final?.[fin.hook] ?? '') : '') || (col.hook >= 0 ? (row[col.hook] ?? '') : '') || item?.hook || '', 300),
        script: item?.script || (col.body >= 0 ? (row[col.body] ?? '') : ''),
        cta: item?.cta || (col.cta >= 0 ? (row[col.cta] ?? '') : ''),
        from: 'lesson',
        itemId: item ? (item.id as string) : null,
        itemStage: item ? (item.stage as ContentStage) : null,
        itemHook: item ? item.hook : null,
      })
    })
  }
  // The scripts of content management fill the list up to ten: the ones in work first.
  const order: ContentStage[] = ['script', 'shoot', 'edit', 'idea', 'published']
  const more = items.filter((i) => !used.has(i.id as string) && (i.script.trim() || entries.has(`item:${i.id as string}`))).sort((a, b) => order.indexOf(a.stage as ContentStage) - order.indexOf(b.stage as ContentStage))
  for (const item of more) {
    if (list.length >= PRACTICE_SCRIPTS) break
    list.push({ key: `item:${item.id as string}`, title: item.title, audience, message: item.message ?? '', currentHook: item.hook, script: item.script, cta: item.cta, from: 'content', itemId: item.id as string, itemStage: item.stage as ContentStage, itemHook: item.hook })
  }

  const scripts: PracticeScript[] = list.map((base, i) => {
    const e = entries.get(base.key)
    const options = Array.from({ length: PRACTICE_OPTIONS }, (_, j) => {
      const o = e?.options[j]
      return o ? { templateId: o.templateId?.toString() ?? null, family: o.family, template: o.template, text: o.text, expect: o.expect } : emptyOption()
    })
    const chosen = e?.chosen != null && options[e.chosen]?.text ? e.chosen : null
    return { ...base, n: i + 1, options, chosen, why: e?.why ?? '', applied: e?.appliedAt ? { at: e.appliedAt.toISOString(), hook: e.appliedHook } : null }
  })
  return { scripts, s }
}

async function ensureDoc(customerId: Types.ObjectId): Promise<HookPracticeDoc> {
  const found = await HookPractice.findOne({ customerId })
  if (found || isViewOnly()) return found ?? new HookPractice({ customerId })
  try {
    return await HookPractice.findOneAndUpdate({ customerId }, { $setOnInsert: { customerId } }, { upsert: true, returnDocument: 'after' })
  } catch {
    const doc = await HookPractice.findOne({ customerId })
    if (!doc) throw new Error('hook practice: no document')
    return doc
  }
}

/** Writes the practice into the three tables of lesson 12, and says which tables the customer keeps by hand. */
async function syncSheet(customer: CustomerDoc, plan: PlanDoc | null, doc: HookPracticeDoc, scripts: PracticeScript[], s: ReturnType<typeof sheets>): Promise<PracticeView['sheet']> {
  const linked = Boolean(s.overview || s.options || s.chosen)
  if (!plan || !linked || !scripts.length) return { linked, own: [], closed: false }
  const last = (doc.synced ?? {}) as Record<string, string>
  const lastChosen = scripts.reduce((max, x, i) => (x.chosen != null ? i : max), -1)
  const jobs: [SheetField | null, string[][], number[]][] = [
    [s.overview, scripts.map((x) => [String(x.n), x.title, x.audience, x.message, x.currentHook]), []],
    [s.options, scripts.flatMap((x) => x.options.filter((o) => o.template || o.text).map((o) => [String(x.n), o.family, o.template, o.text, o.expect])), []],
    // The last column (what to change in the script) is the customer's own: it stays, row by row.
    [s.chosen, scripts.slice(0, lastChosen + 1).map((x) => (x.chosen != null ? [String(x.n), x.options[x.chosen]!.text, x.why] : [String(x.n), '', ''])), [3]],
  ]
  const own: string[] = []
  let closed = false
  const set: Record<string, string> = {}
  for (const [target, rows, keep] of jobs) {
    if (!target) continue
    if (isViewOnly()) continue
    const result = await syncTable(customer._id, plan._id as Types.ObjectId, target, rows, { keep, last: last[target.field.id] })
    if (result.state === 'own') own.push(target.field.label)
    if (result.state === 'closed') closed = true
    if (result.state === 'written' || (result.state === 'same' && last[target.field.id] !== result.snapshot)) set[`synced.${target.field.id}`] = result.snapshot
  }
  if (Object.keys(set).length) await HookPractice.updateOne({ customerId: customer._id }, { $set: set })
  return { linked, own, closed }
}

export async function practiceFor(customer: CustomerDoc, plan: PlanDoc | null): Promise<PracticeView> {
  const doc = await ensureDoc(customer._id)
  const { scripts, s } = await scriptsOf(customer, plan, doc)
  const sheet = await syncSheet(customer, plan, doc, scripts, s)
  return { scripts, lessons: { scripts: lessonOf(s.scripts), hooks: lessonOf(s.finalHooks ?? s.firstHooks), practice: lessonOf(s.overview ?? s.options ?? s.chosen) }, sheet, target: { scripts: PRACTICE_SCRIPTS, options: PRACTICE_OPTIONS } }
}

export type PracticeInput = { options: { templateId: string | null; text: string; expect: string }[]; chosen: number | null; why: string }

/** Saves the customer's work on one script. Returns null when the script is not one of theirs. */
export async function savePractice(customer: CustomerDoc, plan: PlanDoc | null, key: string, input: PracticeInput): Promise<PracticeView | null> {
  const doc = await ensureDoc(customer._id)
  const { scripts } = await scriptsOf(customer, plan, doc)
  const script = scripts.find((x) => x.key === key)
  if (!script) return null
  // The names of a template come from the library, not from the request.
  const ids = input.options.flatMap((o) => (o.templateId ? [o.templateId] : []))
  const templates = ids.length ? await MethodItem.find({ _id: { $in: ids }, kind: 'hookTemplate', published: true }).select('title parentId') : []
  const families = templates.length ? await MethodItem.find({ _id: { $in: templates.flatMap((t) => (t.parentId ? [t.parentId as Types.ObjectId] : [])) } }).select('title') : []
  const options = Array.from({ length: PRACTICE_OPTIONS }, (_, i) => {
    const o = input.options[i]
    const template = o?.templateId ? templates.find((t) => t.id === o.templateId) : undefined
    const family = template?.parentId ? families.find((f) => f.id === template.parentId!.toString()) : undefined
    return { templateId: template?._id ?? null, family: family?.title.slice(0, 120) ?? '', template: template?.title.slice(0, 400) ?? '', text: o?.text ?? '', expect: o?.expect ?? '' }
  })
  const chosen = input.chosen != null && options[input.chosen]?.text ? input.chosen : null
  const entry = { key, options, chosen, why: input.why }
  const has = doc.entries.some((e) => e.key === key)
  if (has) await HookPractice.updateOne({ customerId: customer._id, 'entries.key': key }, { $set: { 'entries.$.options': options, 'entries.$.chosen': chosen, 'entries.$.why': input.why } })
  else await HookPractice.updateOne({ customerId: customer._id }, { $push: { entries: { $each: [entry], $slice: -60 } } })
  return practiceFor(customer, plan)
}

export type ApplyResult = { view: PracticeView; item: ReturnType<typeof toContentItemView>; created: boolean } | { error: string; status: number }

/**
 * The chosen hook goes into the script in content management: the customer pressed "update the script" after seeing
 * the hook it has now and the new one. The script's text before the change is kept as a version of the card.
 */
export async function applyPractice(customer: CustomerDoc, plan: PlanDoc | null, key: string): Promise<ApplyResult> {
  const doc = await ensureDoc(customer._id)
  const { scripts } = await scriptsOf(customer, plan, doc)
  const script = scripts.find((x) => x.key === key)
  if (!script) return { error: 'התסריט לא נמצא', status: 404 }
  const option = script.chosen != null ? script.options[script.chosen] : undefined
  if (!option?.text) return { error: 'בחרו קודם את ההוק הסופי', status: 400 }
  const hook = option.text.slice(0, 300)
  let item: ContentItemDoc | null = script.itemId ? await ContentItem.findOne({ _id: script.itemId, customerId: customer._id }) : null
  let created = false
  if (item) {
    if (item.hook !== hook) {
      if (item.hook || item.script) {
        const snapshot = { label: 'לפני תרגול ההוקים', templateId: item.templateId ?? null, parts: (item.parts ?? []).map((p) => ({ title: p.title, question: p.question, text: p.text })), script: item.script, hook: item.hook, createdAt: new Date() }
        await ContentItem.updateOne({ _id: item._id }, { $push: { scriptVersions: { $each: [snapshot], $slice: -MAX_SCRIPT_VERSIONS } } })
      }
      item = await ContentItem.findOneAndUpdate({ _id: item._id, customerId: customer._id }, { $set: { hook, hookTemplateId: option.templateId } }, { new: true })
    }
  } else {
    if ((await ContentItem.countDocuments({ customerId: customer._id })) >= MAX_CONTENT_ITEMS) return { error: 'אין מקום לעוד פריטים בניהול התוכן. מחקו ישנים ונסו שוב.', status: 400 }
    const first = await ContentItem.findOne({ customerId: customer._id, stage: 'script' }, { rank: 1 }).sort({ rank: 1 })
    item = new ContentItem({
      customerId: customer._id,
      title: script.title.slice(0, 120),
      stage: 'script',
      hook,
      hookTemplateId: option.templateId,
      script: script.script.slice(0, 6000),
      cta: script.cta.slice(0, 300),
      message: script.message.slice(0, 300),
      source: { kind: 'lesson', label: 'התסריטים של שיעור 10' },
      batch: 'lesson',
      rank: (first?.rank ?? 0) - 1,
    })
    logStage(item, 'script')
    await item.save()
    created = true
  }
  if (!item) return { error: 'התסריט לא נמצא בניהול התוכן', status: 404 }
  const applied = { 'entries.$.appliedAt': new Date(), 'entries.$.appliedHook': hook, 'entries.$.itemId': item._id }
  await HookPractice.updateOne({ customerId: customer._id, 'entries.key': key }, { $set: applied })
  return { view: await practiceFor(customer, plan), item: toContentItemView(item), created }
}
