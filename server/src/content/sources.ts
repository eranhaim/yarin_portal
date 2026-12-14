import type { Types } from 'mongoose'
import type { Worksheet, WorksheetAnswers, WorksheetField } from '../game/content.ts'
import type { CustomerDoc } from '../models/Customer.ts'
import { WorksheetResponse } from '../models/Game.ts'
import { docSlotOf, learnerTasks, Plan, type PlanDoc } from '../models/Plan.ts'
import { AvatarItem } from '../models/Research.ts'

// The customer's own material for content (Yarin, item 6): the avatar (lesson 04: pains, real situations, beliefs,
// mistakes, bridges, desires, goals) and "who am I" (lesson 06: the past, hardships, failures, achievements, turning
// points, values, goals). It comes from what they wrote in the in-portal worksheets: every answer is sorted into a
// category by its field id (the plan of 2026-12), or by words in its question when the plan changes. Nothing is
// guessed by AI and nothing is invented: an empty worksheet gives an empty panel with a way to fill it.

export type SourceGroup = 'avatar' | 'me'
export type SourceStatus = 'approved' | 'submitted' | 'draft'

export type SourceEntry = {
  id: string
  group: SourceGroup
  category: string
  text: string
  /** The lesson it was written in. */
  from: string
  taskId: string
  status: SourceStatus
}

type Category = { key: string; label: string; ids: string[]; words: RegExp }

export const AVATAR_CATEGORIES: Category[] = [
  { key: 'pains', label: 'כאבים', ids: ['pains_cost', 'recurring_pains', 'main_problem'], words: /כאב|בעי[הו]ת?|מתסכל|מציק/ },
  { key: 'situations', label: 'סיטואציות אמיתיות', ids: ['daily_situation', 'current_state'], words: /סיטואצי|יום.?יום|רגע|ציטוט|מצב נוכחי/ },
  { key: 'limiting', label: 'אמונות מגבילות', ids: ['beliefs_fears'], words: /אמונ(ה|ות) מגביל|פחד|חשש|אמונות/ },
  { key: 'mistakes', label: 'טעויות', ids: ['attempts_mistakes'], words: /טעו(ת|יות)|ניסיונות|ניסה/ },
  { key: 'bridges', label: 'גשרים', ids: ['bridges'], words: /גשר/ },
  { key: 'advancing', label: 'אמונות מקדמות', ids: ['advancing_belief'], words: /אמונ(ה|ות) מקדמ/ },
  { key: 'desires', label: 'רצונות', ids: ['desire_sign'], words: /רצון|רצונות|רוצה|חלום/ },
  { key: 'goals', label: 'מטרות', ids: ['deep_why', 'visible_goal'], words: /מטר(ה|ות)|יעד/ },
]

export const ME_CATEGORIES: Category[] = [
  { key: 'past', label: 'חוויות עבר', ids: ['past_state'], words: /עבר|נקודת (ה)?התחלה|איפה הייתי/ },
  { key: 'hardships', label: 'קשיים', ids: ['real_pain'], words: /קוש(י|יים)|קשה|כאב/ },
  { key: 'wants', label: 'רצונות', ids: ['vision'], words: /רצון|רצונות|חזון|חלום/ },
  { key: 'blockers', label: 'חסמים', ids: ['blockers'], words: /חסמ|עוצר|עצר/ },
  { key: 'failures', label: 'כישלונות', ids: ['mistakes_lessons'], words: /כישלו|נכשל|טעויות/ },
  { key: 'wins', label: 'הישגים', ids: ['achievements'], words: /הישג|הצלח/ },
  { key: 'turning', label: 'נקודות מפנה', ids: ['defining_moments'], words: /מפנה|רגע מכונן|רגעים/ },
  { key: 'values', label: 'ערכים', ids: ['beliefs', 'disagree'], words: /ערכ|לא מסכים|מאמין/ },
  { key: 'goals', label: 'מטרות', ids: ['next_chapter'], words: /מטר(ה|ות)|הפרק הבא|יעד/ },
]

export const CATEGORIES: Record<SourceGroup, Category[]> = { avatar: AVATAR_CATEGORIES, me: ME_CATEGORIES }

/** The keys of the source categories ("avatar:pains"), to map a template's question to the material that answers it. */
export const SOURCE_KEYS = (Object.keys(CATEGORIES) as SourceGroup[]).flatMap((g) => CATEGORIES[g].map((c) => `${g}:${c.key}`))

export const GROUP_LABEL: Record<SourceGroup, string> = { avatar: 'אווטאר', me: 'מי אני' }
export const categoryLabel = (group: SourceGroup, key: string) => CATEGORIES[group].find((c) => c.key === key)?.label ?? key

const MAX_TEXT = 600
const MAX_PER_CATEGORY = 30

const clip = (text: string) => (text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT - 1).trimEnd()}…` : text)
const filled = (text: string) => text.replace(/[\d.:|\s\-–•*]/g, '').length >= 3

function categoryOf(group: SourceGroup, text: string, byId: boolean): Category | null {
  const list = CATEGORIES[group]
  if (byId) return list.find((c) => c.ids.includes(text)) ?? null
  return list.find((c) => c.words.test(text)) ?? null
}

/** The texts of one answer: each line of a long answer, each item of a list, each row of a table. */
function piecesOf(field: WorksheetField, value: WorksheetAnswers[string] | undefined): string[] {
  if (Array.isArray(value)) {
    return value
      .map((row) =>
        Array.isArray(row)
          ? field.columns
              .map((c, j) => [c, String(row[j] ?? '').trim()] as const)
              .filter(([, v]) => v)
              .map(([c, v]) => `${c}: ${v}`)
              .join(' · ')
          : String(row ?? '').trim(),
      )
      .filter(filled)
  }
  if (value == null || value === '') return []
  const lines = String(value)
    .split(/\n+/)
    .map((l) => l.replace(/^\s*([-•*]|\d+[.)])\s*/, '').trim())
    .filter(filled)
  // A short answer of a few lines stays one piece; a list of points becomes points.
  return lines.length > 1 && lines.every((l) => l.length <= 300) ? lines : [String(value).trim()].filter(filled)
}

/** A table whose field has no category (the interviews log): each column that has one becomes pieces of it. */
function columnPieces(group: SourceGroup, field: WorksheetField, value: WorksheetAnswers[string] | undefined): { category: string; text: string }[] {
  if (!Array.isArray(value) || field.type !== 'table') return []
  const columns = field.columns.map((c) => categoryOf(group, c, false))
  return value.flatMap((row) =>
    Array.isArray(row)
      ? row.flatMap((cell, j) => {
          const cat = columns[j]
          const text = String(cell ?? '').trim()
          return cat && filled(text) ? [{ category: cat.key, text }] : []
        })
      : [],
  )
}

function groupOfSlot(slot: string): SourceGroup | null {
  if (slot === 'avatar' || slot === 'research') return 'avatar'
  if (slot === 'brand') return 'me'
  return null
}

export type Sources = { entries: SourceEntry[]; files: { taskId: string; group: SourceGroup; from: string; text: string }[]; lessons: { group: SourceGroup; taskId: string; title: string }[] }

/** The avatar and "who am I" material of one customer, from their worksheets (drafts too: it is their own text). */
export async function contentSources(customer: CustomerDoc, planDoc?: PlanDoc | null): Promise<Sources> {
  const plan = planDoc !== undefined ? planDoc : customer.planId ? await Plan.findById(customer.planId) : null
  if (!plan) return { entries: await addedAvatarEntries(customer), files: [], lessons: [] }
  const tasks = learnerTasks(plan, customer).flatMap((task) => {
    const group = groupOfSlot(docSlotOf(task))
    const ws = task.worksheet as Worksheet | null
    return group && ws?.sections?.length ? [{ task, group, ws }] : []
  })
  const ids = tasks.map((t) => t.task._id as Types.ObjectId)
  const responses = ids.length ? await WorksheetResponse.find({ customerId: customer._id, taskId: { $in: ids } }).select('taskId answers submittedAt human fileText way') : []
  const byTask = new Map(responses.map((r) => [r.taskId.toString(), r]))

  const entries: SourceEntry[] = []
  const files: Sources['files'] = []
  const count = new Map<string, number>()
  const seen = new Set<string>()
  for (const { task, group, ws } of tasks) {
    const taskId = task._id.toString()
    const response = byTask.get(taskId)
    if (!response) continue
    const status: SourceStatus = response.human?.status === 'approved' ? 'approved' : response.submittedAt ? 'submitted' : 'draft'
    const answers = (response.answers ?? {}) as WorksheetAnswers
    const add = (category: string, text: string, fieldId: string, i: number) => {
      const key = `${group}:${category}`
      const norm = `${key}:${text.replace(/\s+/g, ' ')}`
      if (seen.has(norm) || (count.get(key) ?? 0) >= MAX_PER_CATEGORY) return
      seen.add(norm)
      count.set(key, (count.get(key) ?? 0) + 1)
      entries.push({ id: `${taskId.slice(-8)}.${fieldId}.${i}`, group, category, text: clip(text), from: task.title, taskId, status })
    }
    for (const section of ws.sections) {
      for (const field of section.fields) {
        const value = answers[field.id]
        const cat = categoryOf(group, field.id, true) ?? categoryOf(group, field.label, false)
        if (cat) piecesOf(field, value).forEach((text, i) => add(cat.key, text, field.id, i))
        else columnPieces(group, field, value).forEach((p, i) => add(p.category, p.text, `${field.id}-c`, i))
      }
    }
    // Work handed in as a Word file: the text that the examiner read, as it is.
    if (response.fileText?.trim()) files.push({ taskId, group, from: task.title, text: response.fileText.trim().slice(0, 3000) })
  }
  const lessons = tasks.map((t) => ({ group: t.group, taskId: t.task._id.toString(), title: t.task.title }))
  // What the customer added to the avatar from calls or by hand (the "אווטאר ומחקר" page): the same words are not listed twice.
  for (const extra of await addedAvatarEntries(customer)) {
    const norm = `avatar:${extra.category}:${extra.text.replace(/\s+/g, ' ')}`
    if (seen.has(norm)) continue
    seen.add(norm)
    entries.push(extra)
  }
  return { entries, files, lessons }
}

/**
 * The avatar items that the customer approved from their research and sales calls, or typed by hand (models/Research.ts).
 * They have no lesson (taskId is empty); "from" names the call. Objections are not a category of the content sources.
 */
async function addedAvatarEntries(customer: CustomerDoc): Promise<SourceEntry[]> {
  const known = new Set(AVATAR_CATEGORIES.map((c) => c.key))
  const items = (await AvatarItem.find({ customerId: customer._id }).sort({ createdAt: 1 }).limit(600)).filter((i) => known.has(i.category))
  const count = new Map<string, number>()
  return items.flatMap((i) => {
    const n = (count.get(i.category) ?? 0) + 1
    count.set(i.category, n)
    if (n > MAX_PER_CATEGORY) return []
    const text = i.quote ? `${i.text} («${i.quote}»)` : i.text
    return [{ id: `r.${String(i._id)}`, group: 'avatar' as const, category: i.category, text: clip(text), from: i.source === 'call' ? i.callTitle || 'שיחה' : 'הוספתם ידנית', taskId: '', status: 'draft' as const }]
  })
}

/** The ideas that the customer wrote in the lessons of the "ideas" slot (lesson 08), for the idea bank. */
export async function lessonIdeas(customer: CustomerDoc, planDoc?: PlanDoc | null): Promise<{ text: string; from: string }[]> {
  const plan = planDoc !== undefined ? planDoc : customer.planId ? await Plan.findById(customer.planId) : null
  if (!plan) return []
  const tasks = learnerTasks(plan, customer).filter((task) => docSlotOf(task) === 'ideas' && (task.worksheet as Worksheet | null)?.sections?.length)
  if (!tasks.length) return []
  const responses = await WorksheetResponse.find({ customerId: customer._id, taskId: { $in: tasks.map((t) => t._id) } }).select('taskId answers')
  const out: { text: string; from: string }[] = []
  for (const task of tasks) {
    const response = responses.find((r) => r.taskId.toString() === task._id.toString())
    if (!response) continue
    const answers = (response.answers ?? {}) as WorksheetAnswers
    for (const section of (task.worksheet as Worksheet).sections) {
      for (const field of section.fields) {
        // An idea is an item of a list, or the first column of a table (an idea per row), of a field about ideas.
        if (!/רעיונ|idea/i.test(`${field.id} ${field.label} ${section.title}`)) continue
        const value = answers[field.id]
        if (!Array.isArray(value)) continue
        for (const row of value) {
          const text = String(Array.isArray(row) ? (row[0] ?? '') : (row ?? '')).trim()
          if (filled(text)) out.push({ text: text.slice(0, 120), from: task.title })
        }
      }
    }
  }
  return out.slice(0, 200)
}

/** The offer document (what is sold, to whom, at what price): each answer of its worksheet, with its question. */
export async function offerEntries(customer: CustomerDoc, planDoc?: PlanDoc | null): Promise<{ label: string; text: string }[]> {
  const plan = planDoc !== undefined ? planDoc : customer.planId ? await Plan.findById(customer.planId) : null
  if (!plan) return []
  const tasks = learnerTasks(plan, customer).filter((task) => docSlotOf(task) === 'offer' && (task.worksheet as Worksheet | null)?.sections?.length)
  if (!tasks.length) return []
  const responses = await WorksheetResponse.find({ customerId: customer._id, taskId: { $in: tasks.map((t) => t._id) } }).select('taskId answers fileText')
  const out: { label: string; text: string }[] = []
  for (const task of tasks) {
    const response = responses.find((r) => r.taskId.toString() === task._id.toString())
    if (!response) continue
    const answers = (response.answers ?? {}) as WorksheetAnswers
    for (const section of (task.worksheet as Worksheet).sections) {
      for (const field of section.fields) piecesOf(field, answers[field.id]).forEach((text) => out.push({ label: field.label.slice(0, 60), text: clip(text) }))
    }
    if (response.fileText?.trim()) paragraphsOf(response.fileText).forEach((text) => out.push({ label: task.title.slice(0, 60), text }))
  }
  return out.slice(0, 60)
}

/** The paragraphs of a handed-in Word file that say something (for ideas that quote the customer's own words). */
export function paragraphsOf(text: string, max = 12): string[] {
  return text
    .split(/\n+/)
    .map((l) => l.trim())
    .filter((l) => l.length >= 25)
    .slice(0, max)
    .map(clip)
}
