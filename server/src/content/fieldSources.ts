import type { Worksheet, WorksheetAnswers, WorksheetField } from '../game/content.ts'
import { DOC_SLOTS } from '../docs/slots.ts'
import { FinanceSheet } from '../models/Business.ts'
import type { DocSlotKey } from '../models/BusinessDoc.ts'
import { ContentHook, ContentItem, MAX_CONTENT_ITEMS } from '../models/Content.ts'
import type { CustomerDoc } from '../models/Customer.ts'
import { WorksheetResponse } from '../models/Game.ts'
import { docSlotOf, learnerTasks, type PlanDoc, type TaskDoc } from '../models/Plan.ts'
import { guideOf, WorksheetSetup, type FieldSetup, type GuideView } from '../models/WorksheetSetup.ts'
import { CATEGORIES, categoryLabel, GROUP_LABEL, type SourceGroup, type SourceStatus } from './sources.ts'

// The answers of earlier lessons under a question of a work screen (Yarin's list of 12/10, item 5): before the
// customer writes an answer, the portal shows what they already wrote that fits this question, and one click puts
// it in the answer. This is the question-to-source mapping of the content templates (content/sources.ts and the
// method library), widened to the lessons.
//
// Nothing here uses AI and nothing is invented: every option is the customer's own text, with the lesson it came
// from. When the mapped source is still empty, the customer gets the question that fills it and a link to its lesson.
//
// A source key says where the options of a question come from:
//   avatar:<category> / me:<category>   a category of the avatar or of "who am I" ("avatar:*" = all of them)
//   slot:<slot>                         every answer of the lessons of one place in "מסמכי העסק"
//   answer:<slot>.<field>[.<column>]    one question of a lesson of that place (holds in every plan with these ids)
//   field:<taskId>.<field>[.<column>]   one question of one lesson (Yarin picks it in the admin)
//   bank:ideas | bank:hooks | bank:scripts   the content tools
//   finance:month                       the latest month of the finance table

export type FieldOption = {
  id: string
  text: string
  /** Where it comes from, in the customer's words: "אווטאר · רצונות". */
  label: string
  /** The lesson (or the tool) it was written in. */
  from: string
  taskId: string | null
  status: SourceStatus | 'tool'
}

export type FieldAsk = {
  /** What is missing: "אווטאר · רצונות". */
  label: string
  /** The question that fills it, as its lesson asks it. */
  question: string
  lesson: { taskId: string; chapterId: string; title: string } | null
}

export type FieldHelp = {
  /** The smallest number of rows of a list or a table (0 = none). */
  min: number
  guide: GuideView | null
  options: FieldOption[]
  columns: { index: number; options: FieldOption[] }[]
  asks: FieldAsk[]
}

const MAX_OPTIONS = 12
const MAX_TEXT = 600

const clip = (text: string) => (text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT - 1).trimEnd()}…` : text)
const filled = (text: string) => text.replace(/[\d.:|\s\-–•*]/g, '').length >= 3
const short = (text: string, max = 46) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text)

// ---------- The customer's answers, piece by piece ----------

type Piece = {
  taskId: string
  slot: DocSlotKey
  fieldId: string
  /** -1 = the answer as a whole (a table row as one line); otherwise the column of a table. */
  col: number
  text: string
  /** The question (and the column) it answers. */
  label: string
  from: string
  status: SourceStatus
}

/** The lines of a long answer, the items of a list, the rows of a table (as one line each, and cell by cell). */
function piecesOf(field: WorksheetField, value: WorksheetAnswers[string] | undefined): { col: number; text: string }[] {
  if (Array.isArray(value)) {
    return value.flatMap((row) => {
      if (!Array.isArray(row)) {
        const text = String(row ?? '').trim()
        return filled(text) ? [{ col: -1, text }] : []
      }
      const cells = field.columns.map((c, j) => [c, String(row[j] ?? '').trim()] as const)
      const line = cells
        .filter(([, v]) => v)
        .map(([c, v]) => `${c}: ${v}`)
        .join(' · ')
      return [...(filled(line) ? [{ col: -1, text: line }] : []), ...cells.flatMap(([, v], j) => (filled(v) ? [{ col: j, text: v }] : []))]
    })
  }
  if (value == null || value === '') return []
  const whole = String(value).trim()
  const lines = whole
    .split(/\n+/)
    .map((l) => l.replace(/^\s*([-•*]|\d+[.)])\s*/, '').trim())
    .filter(filled)
  return (lines.length > 1 && lines.every((l) => l.length <= 300) ? lines : [whole].filter(filled)).map((text) => ({ col: -1, text }))
}

type Lesson = { task: TaskDoc; taskId: string; chapterId: string; slot: DocSlotKey; group: SourceGroup | null; ws: Worksheet | null; number: number | null }

const groupOfSlot = (slot: DocSlotKey): SourceGroup | null => (slot === 'avatar' || slot === 'research' ? 'avatar' : slot === 'brand' ? 'me' : null)
const lessonNumber = (title: string) => {
  const m = /שיעור\s*0?(\d{1,2})(?!\d)/.exec(title)
  return m ? Number(m[1]) : null
}

function lessonsOf(plan: PlanDoc, customer: CustomerDoc): Lesson[] {
  const mine = new Set(learnerTasks(plan, customer).map((t) => t._id.toString()))
  return plan.chapters.flatMap((chapter) =>
    chapter.tasks
      .filter((task) => mine.has(task._id.toString()))
      .map((task) => {
        const slot = docSlotOf(task)
        const ws = task.worksheet as Worksheet | null
        return { task, taskId: task._id.toString(), chapterId: chapter._id.toString(), slot, group: groupOfSlot(slot), ws: ws?.sections?.length ? ws : null, number: lessonNumber(task.title) }
      }),
  )
}

const fieldsOf = (ws: Worksheet | null) => (ws ? ws.sections.flatMap((s) => s.fields) : [])

/**
 * The category of the avatar or of "who am I" that a question fills: by its id (the plan of 2026-12), or by words in
 * the question. In a lesson whose questions carry the known ids, the words are not used: there, a question without a
 * known id (the description of the audience, for example) belongs to no category.
 */
function categoryOfField(group: SourceGroup, field: { id: string; label: string }, byWords: boolean): string | null {
  const list = CATEGORIES[group]
  return (list.find((c) => c.ids.includes(field.id)) ?? (byWords ? list.find((c) => c.words.test(field.label)) : undefined))?.key ?? null
}

const hasKnownIds = (group: SourceGroup, ws: Worksheet | null) => fieldsOf(ws).some((f) => CATEGORIES[group].some((c) => c.ids.includes(f.id)))

// ---------- The keys of one question ----------

/**
 * The first mapping of the plan of 2026-12, by the place of the lesson and the id of the question, for the questions
 * whose words do not say where their answer is. Yarin changes any of it in the admin; a plan with other ids just does
 * not match.
 */
const DEFAULTS: Record<string, { sources?: string[]; columns?: Record<number, string[]> }> = {
  'offer.what_you_do': { sources: ['answer:startMap.what_you_sell', 'answer:startMap.business_description'] },
  'offer.best_client': { sources: ['answer:avatar.who_audience'] },
  'offer.immediate_outcome': { sources: ['avatar:desires', 'avatar:goals'] },
  'offer.dream_outcome': { sources: ['avatar:goals', 'avatar:desires'] },
  'offer.barriers_map': { columns: { 1: ['avatar:limiting', 'avatar:mistakes'] } },
  'offer.self_objections': { sources: ['avatar:limiting'] },
  'offer.cost_of_waiting': { sources: ['avatar:pains'] },
  'offer.transformation': { sources: ['avatar:goals'] },
  'offer.trigger': { sources: ['avatar:situations', 'avatar:pains'] },
  'brand.bio_audience': { sources: ['answer:avatar.who_audience'] },
  'brand.bio_problem': { sources: ['avatar:pains'] },
  'brand.bio_goal': { sources: ['avatar:goals', 'avatar:desires'] },
  'brand.bio_method': { sources: ['answer:offer.service_structure'] },
  'brand.bio_proof': { sources: ['me:wins'] },
  'brand.three_stories': { columns: { 0: ['me:*'], 1: ['avatar:pains', 'avatar:limiting', 'avatar:desires'] } },
  'workPlans.niche_audience': { sources: ['answer:avatar.who_audience'] },
  'workPlans.ideas_30': { columns: { 0: ['bank:ideas'] } },
  'workPlans.first_scripts': { columns: { 0: ['bank:ideas'], 1: ['bank:hooks'] } },
  'ideas.avatar_brainstorm': { columns: { 1: ['avatar:*'] } },
  'ideas.personal_story_ideas': { sources: ['me:*'] },
}

/** The question talks about the customer's audience (then the avatar answers it), or about the customer (then "who am I"). */
const ABOUT_AUDIENCE = /לקוח|קהל|אווטאר|(^|\s)(הוא|הם|שלו|שלהם)(\s|$|[,.?])/
const ABOUT_ME = /(^|\s)(אני|שלי|הייתי|רציתי|חוויתי|נכשלתי|הצלחתי)(\s|$|[,.?])|מי אני|הסיפור האישי/

/** Final letters as regular ones, so that "רעיון" is found in "רעיונות". */
const plain = (text: string) => text.replace(/[ךםןףץ]/g, (c) => ({ ך: 'כ', ם: 'מ', ן: 'נ', ף: 'פ', ץ: 'צ' })[c] ?? c)

/** "The idea from lesson 08": the words before the lesson number, without "the". */
function lessonReference(label: string): { number: number; stems: string[] } | null {
  const m = /^(.*?)\s*(?:מ|של\s+|ב)שיעור\s*0?(\d{1,2})(?!\d)/.exec(label)
  if (!m) return null
  const stems = m[1]!
    .split(/[\s,/()]+/)
    .map((w) => plain(w.replace(/^[הו]+(?=[א-ת]{3})/, '').replace(/(ים|ות)$/, '')))
    .filter((w) => w.length >= 3 && !/^(נוכחי|מקורי|קיימ|שלכמ|שלי|כל|את)$/.test(w))
  return stems.length ? { number: Number(m[2]), stems } : null
}

type Keys = { keys: string[]; explicit: boolean }

/** The automatic keys of a question or of a column, from its words. */
function autoKeys(label: string, lesson: Lesson, lessons: Lesson[]): string[] {
  const ref = lessonReference(label)
  if (ref) {
    const target = lessons.find((l) => l.number === ref.number && l.taskId !== lesson.taskId)
    if (target) {
      const has = (text: string) => ref.stems.some((s) => plain(text).includes(s))
      const keys: string[] = []
      // The last questions of a lesson hold its final work (the chosen ideas, the chosen hooks): they come first.
      for (const f of fieldsOf(target.ws).reverse()) {
        const cols = f.type === 'table' ? f.columns.flatMap((c, j) => (has(c) ? [j] : [])) : []
        if (cols.length) cols.forEach((j) => keys.push(`field:${target.taskId}.${f.id}.${j}`))
        else if (f.type !== 'table' && f.type !== 'choice' && f.type !== 'checklist' && f.type !== 'number' && has(f.label)) keys.push(`field:${target.taskId}.${f.id}`)
      }
      if (keys.length) return keys.slice(0, 6)
    }
  }
  // "The target audience" is the description of the audience in the avatar, not a goal ("יעד").
  if (/קהל\s+ה?יעד/.test(label)) return lesson.group === 'avatar' ? [] : ['answer:avatar.who_audience']
  const keys: string[] = []
  const add = (group: SourceGroup) => {
    if (lesson.group === group) return
    const cat = CATEGORIES[group].find((c) => c.words.test(label))
    if (cat) keys.push(`${group}:${cat.key}`)
  }
  if (ABOUT_AUDIENCE.test(label)) add('avatar')
  if (ABOUT_ME.test(label)) add('me')
  return keys
}

function keysOfField(field: WorksheetField, setup: FieldSetup | undefined, lesson: Lesson, lessons: Lesson[]): { field: Keys; columns: Map<number, Keys> } {
  const columns = new Map<number, Keys>()
  const none = { field: { keys: [], explicit: false }, columns }
  // The admin's switch "show earlier answers under this question" is off: the customer sees none here.
  if (setup?.auto === false) return none
  if (field.type === 'choice' || field.type === 'checklist' || field.type === 'number') return none
  const fallback = DEFAULTS[`${lesson.slot}.${field.id}`]

  if (field.type === 'table') {
    field.columns.forEach((title, j) => {
      const own = setup?.columns.find((c) => c.index === j)?.sources ?? []
      if (own.length) columns.set(j, { keys: own, explicit: true })
      else if (fallback?.columns?.[j]) columns.set(j, { keys: fallback.columns[j]!, explicit: true })
      else {
        const keys = autoKeys(title, lesson, lessons)
        if (keys.length) columns.set(j, { keys, explicit: false })
      }
    })
    return { field: { keys: setup?.sources ?? [], explicit: true }, columns }
  }
  if (setup?.sources.length) return { field: { keys: setup.sources, explicit: true }, columns }
  if (fallback?.sources) return { field: { keys: fallback.sources, explicit: true }, columns }
  return { field: { keys: autoKeys(field.label, lesson, lessons), explicit: false }, columns }
}

// ---------- The customer's material ----------

type Pool = {
  lessons: Lesson[]
  pieces: Piece[]
  bank: { ideas: FieldOption[]; hooks: FieldOption[]; scripts: FieldOption[] } | null
  finance: FieldOption[] | null
}

async function loadPool(customer: CustomerDoc, plan: PlanDoc, need: { bank: boolean; finance: boolean }): Promise<Pool> {
  const lessons = lessonsOf(plan, customer)
  const withSheet = lessons.filter((l) => l.ws)
  const [responses, items, hooks, sheet] = await Promise.all([
    withSheet.length ? WorksheetResponse.find({ customerId: customer._id, taskId: { $in: withSheet.map((l) => l.task._id) } }).select('taskId answers submittedAt human') : [],
    need.bank ? ContentItem.find({ customerId: customer._id }).select('title hook script stage').sort({ updatedAt: -1 }).limit(MAX_CONTENT_ITEMS) : null,
    need.bank ? ContentHook.find({ customerId: customer._id }).select('text').sort({ createdAt: -1 }).limit(200) : null,
    need.finance ? FinanceSheet.findOne({ customerId: customer._id }) : null,
  ])
  const byTask = new Map(responses.map((r) => [r.taskId.toString(), r]))
  const pieces: Piece[] = []
  for (const lesson of withSheet) {
    const response = byTask.get(lesson.taskId)
    if (!response) continue
    const status: SourceStatus = response.human?.status === 'approved' ? 'approved' : response.submittedAt ? 'submitted' : 'draft'
    const answers = (response.answers ?? {}) as WorksheetAnswers
    for (const field of fieldsOf(lesson.ws)) {
      for (const piece of piecesOf(field, answers[field.id])) {
        const label = piece.col >= 0 ? (field.columns[piece.col] ?? field.label) : field.label
        pieces.push({ taskId: lesson.taskId, slot: lesson.slot, fieldId: field.id, col: piece.col, text: clip(piece.text), label, from: lesson.task.title, status })
      }
    }
  }

  const tool = (id: string, text: string, label: string, from: string): FieldOption => ({ id, text: clip(text), label, from, taskId: null, status: 'tool' })
  const bank =
    items && hooks
      ? {
          ideas: items.filter((i) => filled(i.title)).map((i) => tool(`idea.${i.id}`, i.title, 'בנק הרעיונות', 'ניהול התוכן')),
          hooks: [
            ...hooks.filter((h) => filled(h.text)).map((h) => tool(`hook.${h.id}`, h.text, 'בנק ההוקים', 'ניהול התוכן')),
            ...items.filter((i) => filled(i.hook ?? '')).map((i) => tool(`hookOf.${i.id}`, i.hook, `הוק · ${short(i.title, 30)}`, 'ניהול התוכן')),
          ],
          scripts: items.filter((i) => filled(i.script ?? '')).map((i) => tool(`script.${i.id}`, i.script, `תסריט · ${short(i.title, 30)}`, 'ניהול התוכן')),
        }
      : null

  return { lessons, pieces, bank, finance: sheet ? financeLines(sheet) : need.finance ? [] : null }
}

/** The latest month of the finance table that has numbers: income, expenses and what is left. */
function financeLines(sheet: { lines: { kind: string; values?: Map<string, number> | null }[] }): FieldOption[] {
  const months = new Set<string>()
  for (const line of sheet.lines) for (const [month, value] of line.values ?? []) if (Number.isFinite(value) && value !== 0) months.add(month)
  const month = [...months].sort().at(-1)
  if (!month) return []
  const sum = (kinds: string[]) => sheet.lines.filter((l) => kinds.includes(l.kind)).reduce((n, l) => n + (l.values?.get(month) ?? 0), 0)
  const income = sum(['income'])
  const expenses = sum(['fixed', 'expense'])
  const [year, m] = month.split('-')
  const when = `${m}/${year}`
  const money = (n: number) => `${Math.round(n).toLocaleString('he-IL')} ₪`
  const line = (id: string, text: string): FieldOption => ({ id: `finance.${id}`, text, label: `טבלת הכספים · ${when}`, from: 'הכספים שלי', taskId: null, status: 'tool' })
  return [
    ...(income ? [line('income', `הכנסות בחודש ${when}: ${money(income)}`)] : []),
    ...(expenses ? [line('expenses', `הוצאות בחודש ${when}: ${money(expenses)}`)] : []),
    ...(income || expenses ? [line('left', `נשאר בחודש ${when}: ${money(income - expenses)}`)] : []),
  ]
}

// ---------- From keys to options ----------

const RANK: Record<FieldOption['status'], number> = { approved: 0, submitted: 1, tool: 1, draft: 2 }

type Resolved = { options: FieldOption[]; ask: FieldAsk | null }

const slotLabel = (slot: string) => DOC_SLOTS.find((s) => s.key === slot)?.label ?? slot

function resolveKey(key: string, pool: Pool, self: Lesson): Resolved {
  const [kind, rest = ''] = [key.slice(0, key.indexOf(':')), key.slice(key.indexOf(':') + 1)]
  const others = pool.pieces.filter((p) => p.taskId !== self.taskId)
  const fromPiece = (p: Piece, label: string): FieldOption => ({ id: `${p.taskId.slice(-8)}.${p.fieldId}.${p.col}.${hash(p.text)}`, text: p.text, label, from: p.from, taskId: p.taskId, status: p.status })
  const linkOf = (lesson: Lesson | undefined) => (lesson ? { taskId: lesson.taskId, chapterId: lesson.chapterId, title: lesson.task.title } : null)

  if (kind === 'avatar' || kind === 'me') {
    const group = kind as SourceGroup
    const cats = rest === '*' ? CATEGORIES[group] : CATEGORIES[group].filter((c) => c.key === rest)
    if (!cats.length) return { options: [], ask: null }
    const sources = pool.lessons.filter((l) => l.group === group && l.ws && l.taskId !== self.taskId)
    const options: FieldOption[] = []
    let question = ''
    let home: Lesson | undefined
    for (const lesson of sources) {
      const byWords = !hasKnownIds(group, lesson.ws)
      for (const field of fieldsOf(lesson.ws)) {
        const own = categoryOfField(group, field, byWords)
        const columnCats = own ? [] : field.type === 'table' ? field.columns.map((c) => categoryOfField(group, { id: '', label: c }, true)) : []
        for (const cat of cats) {
          const label = `${GROUP_LABEL[group]} · ${cat.label}`
          if (own === cat.key) {
            if (!question) [question, home] = [field.label, lesson]
            others.filter((p) => p.taskId === lesson.taskId && p.fieldId === field.id && p.col === -1).forEach((p) => options.push(fromPiece(p, label)))
          } else {
            columnCats.forEach((c, j) => {
              if (c !== cat.key) return
              others.filter((p) => p.taskId === lesson.taskId && p.fieldId === field.id && p.col === j).forEach((p) => options.push(fromPiece(p, label)))
            })
          }
        }
      }
    }
    const label = rest === '*' ? GROUP_LABEL[group] : `${GROUP_LABEL[group]} · ${categoryLabel(group, rest)}`
    return { options, ask: options.length ? null : { label, question, lesson: linkOf(home ?? sources[0]) } }
  }

  if (kind === 'slot') {
    const options = others.filter((p) => p.slot === rest && p.col === -1).map((p) => fromPiece(p, `${slotLabel(rest)} · ${short(p.label)}`))
    const home = pool.lessons.find((l) => l.slot === rest && l.ws && l.taskId !== self.taskId)
    return { options, ask: options.length || !home ? null : { label: slotLabel(rest), question: '', lesson: linkOf(home) } }
  }

  if (kind === 'answer' || kind === 'field') {
    const [where = '', fieldId = '', colText] = rest.split('.')
    const col = colText === undefined ? -1 : Number(colText)
    const homes = pool.lessons.filter((l) => l.taskId !== self.taskId && l.ws && (kind === 'answer' ? l.slot === where : l.taskId === where) && fieldsOf(l.ws).some((f) => f.id === fieldId))
    const home = homes[0]
    const field = fieldsOf(home?.ws ?? null).find((f) => f.id === fieldId)
    if (!home || !field) return { options: [], ask: null }
    const title = col >= 0 ? (field.columns[col] ?? field.label) : field.label
    const ids = new Set(homes.map((l) => l.taskId))
    const options = others.filter((p) => ids.has(p.taskId) && p.fieldId === fieldId && p.col === col).map((p) => fromPiece(p, short(title.replace(/^\d{1,2}\s*\|\s*/, ''), 36)))
    return { options, ask: options.length ? null : { label: short(title, 60), question: field.label, lesson: linkOf(home) } }
  }

  if (kind === 'bank' && pool.bank) {
    const options = rest === 'ideas' ? pool.bank.ideas : rest === 'hooks' ? pool.bank.hooks : rest === 'scripts' ? pool.bank.scripts : []
    return { options, ask: null }
  }
  if (kind === 'finance' && pool.finance) return { options: pool.finance, ask: null }
  return { options: [], ask: null }
}

function hash(text: string): string {
  let h = 0
  for (let i = 0; i < text.length; i++) h = (h * 31 + text.charCodeAt(i)) | 0
  return (h >>> 0).toString(36)
}

function resolve(keys: Keys, pool: Pool, self: Lesson): { options: FieldOption[]; asks: FieldAsk[] } {
  const seen = new Set<string>()
  const options: FieldOption[] = []
  const asks: FieldAsk[] = []
  for (const key of keys.keys) {
    const found = resolveKey(key, pool, self)
    for (const option of found.options) {
      const norm = option.text.replace(/\s+/g, ' ')
      if (seen.has(norm)) continue
      seen.add(norm)
      options.push(option)
    }
    // A mapping that Yarin (or the plan) set, and that is still empty: the customer hears what is missing.
    if (found.ask && keys.explicit) asks.push(found.ask)
  }
  // Approved work first; the order inside a source stays.
  const ranked = options.map((o, i) => ({ o, i })).sort((a, b) => RANK[a.o.status] - RANK[b.o.status] || a.i - b.i)
  // What is missing matters only while nothing at all was found for the question.
  return { options: ranked.slice(0, MAX_OPTIONS).map((r) => r.o), asks: options.length ? [] : dedupeAsks(asks).slice(0, 2) }
}

const dedupeAsks = (asks: FieldAsk[]) => asks.filter((a, i) => asks.findIndex((b) => b.label === a.label) === i)

/** The smallest number of rows of a list or a table: Yarin's number, or the rows of the worksheet. */
export function minOf(field: WorksheetField, setup: Pick<FieldSetup, 'min'> | undefined): number {
  if (field.type !== 'list' && field.type !== 'table') return 0
  if (setup?.min != null) return Math.max(0, Math.min(40, Math.round(setup.min)))
  return Math.max(0, Math.min(40, Math.round(field.rows) || 0))
}

/**
 * For every question of the work screen of one lesson: its explanation, its minimum, and the customer's own earlier
 * answers that fit it. Only this customer's data is read.
 */
export async function worksheetHelp(customer: CustomerDoc, plan: PlanDoc, taskId: string): Promise<Record<string, FieldHelp>> {
  const lessons = lessonsOf(plan, customer)
  const self = lessons.find((l) => l.taskId === taskId)
  if (!self?.ws) return {}
  const setup = await WorksheetSetup.findOne({ taskId: self.task._id })
  const setupOf = (id: string) => setup?.fields.find((f) => f.fieldId === id)
  const plans = fieldsOf(self.ws).map((field) => ({ field, setup: setupOf(field.id), keys: keysOfField(field, setupOf(field.id), self, lessons) }))
  const all = plans.flatMap((p) => [...p.keys.field.keys, ...[...p.keys.columns.values()].flatMap((k) => k.keys)])
  const pool = all.length ? await loadPool(customer, plan, { bank: all.some((k) => k.startsWith('bank:')), finance: all.some((k) => k.startsWith('finance:')) }) : { lessons, pieces: [], bank: null, finance: null }

  const out: Record<string, FieldHelp> = {}
  for (const { field, setup: own, keys } of plans) {
    const whole = resolve(keys.field, pool, self)
    const columns = [...keys.columns.entries()].map(([index, k]) => ({ index, ...resolve(k, pool, self) }))
    out[field.id] = {
      min: minOf(field, own),
      guide: guideOf(own),
      options: whole.options,
      columns: columns.filter((c) => c.options.length).map((c) => ({ index: c.index, options: c.options })),
      asks: dedupeAsks([...whole.asks, ...columns.flatMap((c) => c.asks)]).slice(0, 2),
    }
  }
  return out
}

// ---------- The admin: what can be mapped ----------

export type SourceCatalog = {
  groups: { label: string; keys: { key: string; label: string }[] }[]
  /** The other lessons of the plan and their questions, to map one exact question. */
  lessons: { taskId: string; title: string; fields: { id: string; label: string; columns: string[] }[] }[]
}

/** Every source key that a question of this lesson can use, with its name in Hebrew. */
export function sourceCatalog(plan: PlanDoc, taskId: string): SourceCatalog {
  const tasks = plan.chapters.flatMap((c) => c.tasks)
  const slots = new Set(tasks.filter((t) => t._id.toString() !== taskId && (t.worksheet as Worksheet | null)?.sections?.length).map((t) => docSlotOf(t)))
  const group = (g: SourceGroup) => ({
    label: GROUP_LABEL[g],
    keys: [{ key: `${g}:*`, label: `כל ${GROUP_LABEL[g]}` }, ...CATEGORIES[g].map((c) => ({ key: `${g}:${c.key}`, label: c.label }))],
  })
  return {
    groups: [
      group('avatar'),
      group('me'),
      { label: 'מסמכי העסק (כל התשובות של השיעורים במקום הזה)', keys: DOC_SLOTS.filter((s) => slots.has(s.key)).map((s) => ({ key: `slot:${s.key}`, label: s.label })) },
      {
        label: 'כלי התוכן והכספים',
        keys: [
          { key: 'bank:ideas', label: 'בנק הרעיונות' },
          { key: 'bank:hooks', label: 'בנק ההוקים' },
          { key: 'bank:scripts', label: 'התסריטים בניהול התוכן' },
          { key: 'finance:month', label: 'טבלת הכספים (החודש האחרון)' },
        ],
      },
    ],
    lessons: tasks
      .filter((t) => t._id.toString() !== taskId)
      .flatMap((t) => {
        const fields = fieldsOf(t.worksheet as Worksheet | null).filter((f) => f.type !== 'choice' && f.type !== 'checklist' && f.type !== 'number')
        return fields.length ? [{ taskId: t._id.toString(), title: t.title, fields: fields.map((f) => ({ id: f.id, label: f.label, columns: f.type === 'table' ? f.columns : [] })) }] : []
      }),
  }
}

const KEY = /^(avatar|me):(\*|[a-z]+)$|^slot:[A-Za-z]+$|^(answer:[A-Za-z]+|field:[a-f\d]{24})\.[\w-]{1,60}(\.\d{1,2})?$|^bank:(ideas|hooks|scripts)$|^finance:month$/

/** A source key in a known form (the admin sends keys; anything else is dropped). */
export const isSourceKey = (key: string) => KEY.test(key) && (!/^(avatar|me):/.test(key) || key.endsWith(':*') || CATEGORIES[key.split(':')[0] as SourceGroup].some((c) => c.key === key.split(':')[1]))

/** The name of a key, for the admin ("אווטאר · רצונות", "שיעור 08 · הרעיון הברור"). */
export function keyLabel(key: string, plan: PlanDoc): string {
  const [kind, rest = ''] = [key.slice(0, key.indexOf(':')), key.slice(key.indexOf(':') + 1)]
  if (kind === 'avatar' || kind === 'me') return rest === '*' ? `כל ${GROUP_LABEL[kind]}` : `${GROUP_LABEL[kind]} · ${categoryLabel(kind, rest)}`
  if (kind === 'slot') return slotLabel(rest)
  if (kind === 'bank') return rest === 'ideas' ? 'בנק הרעיונות' : rest === 'hooks' ? 'בנק ההוקים' : 'התסריטים בניהול התוכן'
  if (kind === 'finance') return 'טבלת הכספים'
  const [where = '', fieldId = '', colText] = rest.split('.')
  const tasks = plan.chapters.flatMap((c) => c.tasks)
  const task = tasks.find((t) => (kind === 'field' ? t._id.toString() === where : docSlotOf(t) === where && fieldsOf(t.worksheet as Worksheet | null).some((f) => f.id === fieldId)))
  const field = fieldsOf((task?.worksheet as Worksheet | null) ?? null).find((f) => f.id === fieldId)
  if (!task || !field) return 'שאלה שכבר לא קיימת'
  const title = colText !== undefined ? (field.columns[Number(colText)] ?? field.label) : field.label
  return `${short(task.title, 28)} · ${short(title, 40)}`
}

/** What a question gets with no choice of Yarin: the keys of the automatic mapping, for the admin to see. */
export function automaticKeys(plan: PlanDoc, taskId: string): Record<string, { sources: string[]; columns: { index: number; sources: string[] }[] }> {
  // Every track and stage: the admin edits the plan, not one customer's view of it.
  const lessons: Lesson[] = plan.chapters.flatMap((chapter) =>
    chapter.tasks.map((task) => {
      const slot = docSlotOf(task)
      const ws = task.worksheet as Worksheet | null
      return { task, taskId: task._id.toString(), chapterId: chapter._id.toString(), slot, group: groupOfSlot(slot), ws: ws?.sections?.length ? ws : null, number: lessonNumber(task.title) }
    }),
  )
  const self = lessons.find((l) => l.taskId === taskId)
  if (!self?.ws) return {}
  const out: Record<string, { sources: string[]; columns: { index: number; sources: string[] }[] }> = {}
  for (const field of fieldsOf(self.ws)) {
    const keys = keysOfField(field, undefined, self, lessons)
    out[field.id] = { sources: keys.field.keys, columns: [...keys.columns.entries()].map(([index, k]) => ({ index, sources: k.keys })) }
  }
  return out
}
