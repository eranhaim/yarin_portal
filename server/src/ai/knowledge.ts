import { isSkill, type SkillKey } from '../game/rules.ts'
import { barCoachText, barStandardText, cleanBar } from '../knowledge/barText.ts'
import { cardCoachText, cardMethodText, cardStandardText, cleanContent, joinParts } from '../knowledge/cardText.ts'
import { approvedRulesText } from '../knowledge/rules.ts'
import { LessonCard } from '../models/LessonCard.ts'
import { KnowledgeItem, LessonNote, MAX_KNOWLEDGE_VERSIONS, type CoachPersona, type KnowledgeCategory, type KnowledgeItemDoc } from '../models/Game.ts'
import { Plan } from '../models/Plan.ts'
import { reviewRulesText } from '../review/rules.ts'

// Yarin and Oren's method, for the AI: one note per recorded lesson (written from the recording and the slides),
// and the material they add to the brain. Admins can edit both. The notes live in the database only; they are the
// program's content.

type Note = { taskId: string; title: string; skill: SkillKey; method: string }

/** About 70 thousand tokens: the whole program fits. */
const MAX_METHOD = 160_000
const FRESH_MS = 60_000
let cache: { at: number; notes: Note[] } | null = null

type Item = { title: string; category: KnowledgeCategory; personas: string[]; method: string }

/** How the prompts name each category (PDF task 57). Plain knowledge keeps the old heading, so that the coaches'
 * version does not change for the items that were there before the categories. */
export const CATEGORY_EN: Record<KnowledgeCategory, string> = { knowledge: 'knowledge', method: 'work method', procedure: 'procedure', criteria: 'criteria for good work' }
let items: { at: number; list: Item[] } | null = null

/** Call after a lesson note or a plan changes. */
export function forgetKnowledge(): void {
  cache = null
  items = null
}

async function allNotes(): Promise<Note[]> {
  if (cache && Date.now() - cache.at < FRESH_MS) return cache.notes
  const [plans, docs, cards] = await Promise.all([
    Plan.find(),
    LessonNote.find({ method: { $ne: '' } }, { taskId: 1, method: 1 }),
    // The published knowledge cards (knowledge/cards.ts) and the approved checking bars (knowledge/bars.ts). A draft
    // never reaches the coaches.
    LessonCard.find({ $or: [{ published: { $ne: null } }, { barApproved: { $ne: null } }] }, { taskId: 1, published: 1, barApproved: 1 }),
  ])
  const tasks = new Map(plans.flatMap((plan) => plan.chapters.flatMap((c) => c.tasks.map((t) => [t._id.toString(), t] as const))))
  const methods = new Map(docs.map((d) => [d.taskId.toString(), d.method]))
  const cardOf = new Map(
    cards.map((c) => [
      c.taskId.toString(),
      joinParts(c.published ? cardCoachText(cleanContent(c.published.content)) : '', c.barApproved ? barCoachText(cleanBar(c.barApproved.content)) : ''),
    ]),
  )
  // A lesson with a card comes first, so that of two copies of a lesson the one with the card is kept.
  const ids = [...new Set([...cardOf.keys(), ...methods.keys()])]
  const notes: Note[] = []
  const titles = new Set<string>()
  for (const id of ids) {
    const task = tasks.get(id)
    const method = joinParts(methods.get(id) ?? '', cardOf.get(id) ?? '')
    // Copies of a plan hold the same lessons; one note per lesson is enough.
    if (!task || !method || titles.has(task.title)) continue
    titles.add(task.title)
    notes.push({ taskId: id, title: task.title, skill: isSkill(task.skill) ? task.skill : 'business', method })
  }
  notes.sort((a, b) => a.title.localeCompare(b.title, 'he'))
  cache = { at: Date.now(), notes }
  return notes
}

async function brainItems(): Promise<Item[]> {
  if (items && Date.now() - items.at < FRESH_MS) return items.list
  // Items only for Adi are not the coaches' (Adi reads hers from a release, see ai/adiKnowledge.ts).
  const docs = await KnowledgeItem.find({ enabled: true, status: 'ready', method: { $ne: '' }, audience: { $ne: 'adi' } }, { title: 1, category: 1, personas: 1, method: 1 }).sort({ createdAt: 1 })
  items = { at: Date.now(), list: docs.map((d) => ({ title: d.title, category: d.category, personas: [...d.personas] as string[], method: d.method })) }
  return items.list
}

/** Everything a coach teaches from: what Yarin and Oren added to the brain, and the lessons. */
export async function methodFor(persona: CoachPersona, skills: readonly SkillKey[]): Promise<string> {
  let text = ''
  for (const item of await brainItems()) {
    if (item.personas.length > 0 && !item.personas.includes(persona)) continue
    const kind = item.category === 'knowledge' ? '' : `${CATEGORY_EN[item.category]}, `
    const part = `## ${item.title} (${kind}from Yarin and Oren)\n${item.method.trim()}\n\n`
    if (text.length + part.length > MAX_METHOD) break
    text += part
  }
  for (const note of await allNotes()) {
    if (!skills.includes(note.skill)) continue
    const part = `## Lesson: ${note.title}\n${note.method.trim()}\n\n`
    if (text.length + part.length > MAX_METHOD) break
    text += part
  }
  return text.trim()
}

/**
 * What the coaches read about one lesson now ('' = nothing), for the lesson's knowledge page. Copies of a plan hold
 * the same lessons and the coaches read one of them: otherCopy = the text comes from the copy in another plan.
 */
export async function coachNoteOf(taskId: string, title: string): Promise<{ text: string; otherCopy: boolean }> {
  const notes = await allNotes()
  const own = notes.find((n) => n.taskId === taskId)
  if (own) return { text: own.method, otherCopy: false }
  const other = notes.find((n) => n.title === title)
  return { text: other?.method ?? '', otherCopy: Boolean(other) }
}

/** The published knowledge card of a lesson, or null. */
async function cardOfTask(taskId: string) {
  const card = await LessonCard.findOne({ taskId, published: { $ne: null } }, { published: 1 })
  return card?.published ? cleanContent(card.published.content) : null
}

/** The method of one lesson (its note and its published card), for the examiner and the personal briefing. */
export async function methodOfTask(taskId: string): Promise<string> {
  const [note, card] = await Promise.all([LessonNote.findOne({ taskId }, { method: 1 }), cardOfTask(taskId)])
  return joinParts(note?.method ?? '', card ? cardMethodText(card) : '')
}

/**
 * How Yarin checks the work of one lesson ('' = not written yet): the standard (ai/reviewStandard.ts), the task's
 * approved checking bar (criteria and samples at three levels), the published card's word to the examiner, and the
 * approved checking rules of the whole program. Only what the team approved.
 */
export async function standardOfTask(taskId: string): Promise<string> {
  const [note, card, rules, lessonRules] = await Promise.all([
    LessonNote.findOne({ taskId }, { review: 1 }),
    LessonCard.findOne({ taskId, $or: [{ published: { $ne: null } }, { barApproved: { $ne: null } }] }, { published: 1, barApproved: 1 }),
    approvedRulesText(),
    // The lesson's approved review instructions and approved examples (review/rules.ts): read at run time, so the
    // examiner's own prompt and its release gate do not change.
    reviewRulesText(taskId).catch(() => ''),
  ])
  return joinParts(
    note?.review ?? '',
    card?.barApproved ? barStandardText(cleanBar(card.barApproved.content)) : '',
    card?.published ? cardStandardText(cleanContent(card.published.content)) : '',
    lessonRules,
    // Without a lesson standard there is nothing to apply the rules to.
    note?.review || card?.barApproved || card?.published || lessonRules ? rules : '',
  )
}

/** How much the brain holds now (for the admin page). */
export async function brainSize(): Promise<{ lessons: number; lessonWords: number; items: number; itemWords: number }> {
  const words = (text: string) => text.split(/\s+/).filter(Boolean).length
  const [notes, list] = await Promise.all([allNotes(), KnowledgeItem.find({ enabled: true, status: 'ready', method: { $ne: '' } }, { method: 1 })])
  return {
    lessons: notes.length,
    lessonWords: notes.reduce((n, x) => n + words(x.method), 0),
    items: list.length,
    itemWords: list.reduce((n, x) => n + words(x.method), 0),
  }
}

/** Keeps the item's state before a change, so that the team can go back to it (PDF task 58). Call before the change. */
export function keepVersion(item: KnowledgeItemDoc, by: string, why: string): void {
  if (!item.method.trim()) return
  item.versions.push({ title: item.title, method: item.method, category: item.category, audience: item.audience, personas: [...item.personas], at: new Date(), by, why })
  if (item.versions.length > MAX_KNOWLEDGE_VERSIONS) item.versions.splice(0, item.versions.length - MAX_KNOWLEDGE_VERSIONS)
}

/** Phone numbers and e-mail addresses: personal details that must not enter the general knowledge (PDF task 58). */
export function personalDetails(text: string): string[] {
  const found: string[] = []
  if (/(?:\+?972[-\s]?|\b0)(?:[23489]|5\d|7\d)[-\s]?\d{3}[-\s]?\d{4}\b/.test(text)) found.push('מספר טלפון')
  if (/[\w.+-]+@[\w-]+\.[\w.]+/.test(text)) found.push('כתובת מייל')
  return found
}
