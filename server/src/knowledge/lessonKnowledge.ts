import { draftKnowledge, liveKnowledge } from '../ai/adiKnowledge.ts'
import { COACHES } from '../ai/coaches.ts'
import { coachNoteOf, methodOfTask, standardOfTask } from '../ai/knowledge.ts'
import { LessonNote, type LessonNoteDoc } from '../models/Game.ts'
import { MethodItem } from '../models/MethodItem.ts'
import type { PlanDoc, TaskDoc } from '../models/Plan.ts'
import { AI_SOURCES, privacySettings } from '../privacy.ts'
import { coachesOf } from './cards.ts'
import { approvedRulesText } from './rules.ts'

// The professional knowledge of one lesson on one screen (Yarin, 12/10, item 20): the transcript, the explanations,
// the method, the checking standard, and what each AI part reads about the lesson right now. Nothing is copied: the
// screen reads the same fields that the coaches, the examiner and Adi read (LessonNote, LessonCard, the method
// library), so there is one knowledge base. The content lives in the database only. No AI here.

export const TRANSCRIPT_MAX_LINES = 6000
export const TRANSCRIPT_MAX_LINE = 2000

export type TranscriptLine = { start: number; end: number; text: string }

const words = (text: string | null | undefined) => (text ?? '').split(/\s+/).filter(Boolean).length
const lineOf = (t: { start?: number | null; end?: number | null; text?: string | null }): TranscriptLine => ({ start: t.start ?? 0, end: t.end ?? 0, text: t.text ?? '' })

/** The number of the lesson in its title ("שיעור 06 · ..."), or null. The method library names lessons this way. */
export function lessonNumber(title: string): number | null {
  const m = /שיעור\s*(\d{1,3})/.exec(title)
  return m ? Number(m[1]) : null
}

/** The items of the method library that came from this lesson. */
async function libraryItems(title: string) {
  const n = lessonNumber(title)
  if (n === null) return []
  const items = await MethodItem.find({ lesson: { $ne: '' } }, { kind: 1, title: 1, lesson: 1, published: 1, order: 1 }).sort({ kind: 1, order: 1 })
  return items.filter((i) => /^\d+$/.test(i.lesson.trim()) && Number(i.lesson) === n).map((i) => ({ id: i.id as string, kind: i.kind as string, title: i.title, published: i.published }))
}

export async function lessonKnowledge(_plan: PlanDoc, task: TaskDoc) {
  const taskId = task._id.toString()
  const [note, coach, method, standard, live, draft, rules, privacy, library] = await Promise.all([
    LessonNote.findOne({ taskId: task._id }),
    coachNoteOf(taskId, task.title),
    methodOfTask(taskId),
    standardOfTask(taskId),
    liveKnowledge(),
    draftKnowledge(),
    approvedRulesText(),
    privacySettings(),
    libraryItems(task.title),
  ])
  // Adi reads the word to her from a release of her knowledge. Copies of a plan share one item per lesson title.
  const adiItem = (items: { id: string; title: string; text: string }[]) => items.find((i) => i.id === `lesson:${taskId}`) ?? items.find((i) => i.title === `שיעור: ${task.title}`) ?? null
  const adiLive = adiItem(live?.items ?? [])
  const adiNext = adiItem(draft.items)
  const lines = (note?.transcript ?? []).map(lineOf)
  return {
    note: noteFields(note),
    transcript: {
      lines,
      words: lines.reduce((n, l) => n + words(l.text), 0),
      seconds: Math.round(lines.at(-1)?.end ?? 0),
      before: note?.transcriptBefore?.lines.length ? { lines: note.transcriptBefore.lines.length, at: note.transcriptBefore.at?.toISOString() ?? null, by: note.transcriptBefore.by ?? '' } : null,
    },
    /** The exact text that each AI part gets about this lesson now. Only what the team published or approved. */
    reads: {
      coaches: coachesOf(task).map((p) => COACHES[p].title),
      teacher: { text: coach.text, otherCopy: coach.otherCopy },
      examiner: { method, standard, rules: Boolean(rules) },
      adi: {
        text: adiLive?.text ?? '',
        release: live?.number ?? null,
        /** Published in the card and not yet in the release that customers meet. */
        waiting: adiNext && adiNext.text !== (adiLive?.text ?? '') ? adiNext.text : '',
      },
    },
    /** What the AI may read about one customer (the business file), as the permissions page sets it. */
    customerData: AI_SOURCES.map((s) => ({ key: s, on: privacy.ai[s] })),
    library,
    limits: { method: 20_000, review: 12_000, slides: 60_000, summary: 4000, lines: TRANSCRIPT_MAX_LINES, line: TRANSCRIPT_MAX_LINE },
  }
}

function noteFields(note: LessonNoteDoc | null) {
  return {
    summary: note?.summary ?? '',
    keyPoints: [...(note?.keyPoints ?? [])],
    method: note?.method ?? '',
    review: note?.review ?? '',
    reviewByHand: note?.reviewByHand ?? false,
    slides: note?.slides ?? '',
    /** The caretaker writes the note (or the standard) again soon. */
    stale: note?.stale ?? false,
    reviewStale: note?.reviewStale ?? false,
    updatedAt: note?.updatedAt?.toISOString() ?? null,
  }
}

// ---------- The transcript ----------

/** Clean lines in time order: no empty text, no end before the start. */
export function cleanLines(raw: TranscriptLine[]): TranscriptLine[] {
  return raw
    .map((l) => ({ start: Math.max(0, l.start), end: Math.max(l.start, l.end), text: l.text.replace(/\s+/g, ' ').trim().slice(0, TRANSCRIPT_MAX_LINE) }))
    .filter((l) => l.text)
    .sort((a, b) => a.start - b.start)
    .slice(0, TRANSCRIPT_MAX_LINES)
}

/**
 * Replaces the whole transcript and keeps the one before it. The lesson's summary and method do not change: the
 * team wrote or approved them, so a new transcript never writes over them by itself.
 */
export async function replaceTranscript(plan: PlanDoc, task: TaskDoc, lines: TranscriptLine[], by: string): Promise<void> {
  const before = await LessonNote.findOne({ taskId: task._id }, { transcript: 1 })
  const old = (before?.transcript ?? []).map(lineOf)
  await LessonNote.updateOne(
    { taskId: task._id },
    { $set: { planId: plan._id, transcript: cleanLines(lines), ...(old.length ? { transcriptBefore: { lines: old, at: new Date(), by } } : {}) } },
    { upsert: true, setDefaultsOnInsert: true },
  )
}

export type LineEdit = { index: number; start: number; text: string }

/**
 * Corrects the words of some lines (an empty text removes the line). `start` is the time of the line that the admin
 * saw: when the transcript changed in the meantime, nothing is saved. Returns false then.
 */
export async function editLines(task: TaskDoc, edits: LineEdit[]): Promise<boolean> {
  const note = await LessonNote.findOne({ taskId: task._id }, { transcript: 1 })
  if (!note) return false
  const lines = note.transcript.map(lineOf)
  for (const e of edits) {
    const line = lines[e.index]
    if (!line || Math.abs(line.start - e.start) > 0.01) return false
    line.text = e.text
  }
  await LessonNote.updateOne({ _id: note._id }, { $set: { transcript: cleanLines(lines) } })
  return true
}

/** Brings the transcript from before the last replacement back; the current one becomes the one to go back to. */
export async function restoreTranscript(task: TaskDoc, by: string): Promise<boolean> {
  const note = await LessonNote.findOne({ taskId: task._id }, { transcript: 1, transcriptBefore: 1 })
  if (!note?.transcriptBefore?.lines.length) return false
  const current = note.transcript.map(lineOf)
  await LessonNote.updateOne({ _id: note._id }, { $set: { transcript: note.transcriptBefore.lines.map(lineOf), transcriptBefore: current.length ? { lines: current, at: new Date(), by } : null } })
  return true
}
