import type { Types } from 'mongoose'
import type { Worksheet, WorksheetField } from '../game/content.ts'
import type { CustomerDoc } from '../models/Customer.ts'
import { WorksheetResponse } from '../models/Game.ts'
import { learnerTasks, type PlanDoc, type TaskDoc } from '../models/Plan.ts'

// The work tools of the lessons (Yarin's 12/10 list, items 7 and 14) read what the customer wrote in the worksheets of
// earlier lessons, and write their own results into the tables of their lesson, so that nobody copies text from one
// lesson to another. A table that the customer changed by hand in the lesson is theirs: the tool leaves it alone.

export type SheetField = { task: TaskDoc; taskId: string; chapterId: string; title: string; field: WorksheetField }

const fieldsOf = (task: TaskDoc) => ((task.worksheet as Worksheet | null)?.sections ?? []).flatMap((s) => s.fields)

/** The first table of the customer's lessons with one of these field ids (the plan of 2026-12), or one that `test` accepts. */
export function findTable(plan: PlanDoc | null, customer: CustomerDoc, ids: string[], test?: (field: WorksheetField, task: TaskDoc) => boolean): SheetField | null {
  if (!plan) return null
  const tasks = learnerTasks(plan, customer)
  const chapterOf = (task: TaskDoc) => plan.chapters.find((c) => c.tasks.some((t) => t._id.toString() === task._id.toString()))?._id.toString() ?? ''
  const hit = (task: TaskDoc, field: WorksheetField): SheetField => ({ task, taskId: task._id.toString(), chapterId: chapterOf(task), title: task.title, field })
  for (const task of tasks) for (const field of fieldsOf(task)) if (field.type === 'table' && ids.includes(field.id)) return hit(task, field)
  if (test) for (const task of tasks) for (const field of fieldsOf(task)) if (field.type === 'table' && test(field, task)) return hit(task, field)
  return null
}

/** The index of the first column whose title matches, or -1. */
export const columnOf = (field: WorksheetField, pattern: RegExp) => field.columns.findIndex((c) => pattern.test(c))

const cellText = (v: unknown) => String(v ?? '').trim()

/** The rows of a table answer (rows with nothing in them are left out when `filled`). */
export function tableRows(value: unknown, filled = true): string[][] {
  if (!Array.isArray(value)) return []
  const rows = value.map((row) => (Array.isArray(row) ? row.map(cellText) : [cellText(row)]))
  return filled ? rows.filter((r) => r.some(Boolean)) : rows
}

export async function readTables(customerId: Types.ObjectId, fields: (SheetField | null)[]): Promise<Map<string, string[][]>> {
  const found = fields.filter((f): f is SheetField => Boolean(f))
  const out = new Map<string, string[][]>()
  if (!found.length) return out
  const responses = await WorksheetResponse.find({ customerId, taskId: { $in: found.map((f) => f.task._id) } }).select('taskId answers')
  for (const f of found) {
    const answers = (responses.find((r) => r.taskId.toString() === f.taskId)?.answers ?? {}) as Record<string, unknown>
    out.set(`${f.taskId}.${f.field.id}`, tableRows(answers[f.field.id], false))
  }
  return out
}

export const rowsOf = (tables: Map<string, string[][]>, f: SheetField | null) => (f ? (tables.get(`${f.taskId}.${f.field.id}`) ?? []) : [])

const MAX_CELL = 2000
const MAX_ROWS = 40

/** The table without the columns that the customer fills by hand, as one text (to compare two states). */
const print = (rows: string[][], keep: number[]) =>
  JSON.stringify(
    rows
      .map((r) => r.map((c, i) => (keep.includes(i) ? '' : c)))
      .filter((r) => r.some(Boolean)),
  )

export type SyncResult = { taskId: string; fieldId: string; state: 'written' | 'same' | 'own' | 'closed'; snapshot: string }

/**
 * Writes the tool's rows into a table of the lesson. It writes only when the table is empty or still holds what the
 * tool wrote last (`last`); a table that the customer changed in the lesson stays theirs ('own'). The columns in
 * `keep` are the customer's own notes: their text stays, row by row. Work that the team approved is closed.
 */
export async function syncTable(customerId: Types.ObjectId, planId: Types.ObjectId, target: SheetField, rows: string[][], options: { keep?: number[]; last?: string } = {}): Promise<SyncResult> {
  const keep = options.keep ?? []
  const width = target.field.columns.length
  const response = await WorksheetResponse.findOne({ customerId, taskId: target.task._id }).select('answers human')
  const base = { taskId: target.taskId, fieldId: target.field.id }
  // A field id is a key of the answers object: only plain names are written.
  if (!/^[\w-]{1,60}$/.test(target.field.id)) return { ...base, state: 'closed', snapshot: options.last ?? '' }
  if (response?.human?.status === 'approved') return { ...base, state: 'closed', snapshot: options.last ?? '' }
  const current = tableRows(((response?.answers ?? {}) as Record<string, unknown>)[target.field.id], false)
  const now = print(current, keep)
  if (now !== '[]' && now !== (options.last ?? '')) return { ...base, state: 'own', snapshot: options.last ?? '' }
  const next = rows.slice(0, MAX_ROWS).map((row, i) => Array.from({ length: width }, (_, j) => (keep.includes(j) ? (current[i]?.[j] ?? '') : (row[j] ?? '')).slice(0, MAX_CELL)))
  const snapshot = print(next, keep)
  if (snapshot === now) return { ...base, state: 'same', snapshot }
  if (response) await WorksheetResponse.updateOne({ _id: response._id }, { $set: { [`answers.${target.field.id}`]: next } })
  else await WorksheetResponse.create({ customerId, planId, taskId: target.task._id, answers: { [target.field.id]: next } })
  return { ...base, state: 'written', snapshot }
}
