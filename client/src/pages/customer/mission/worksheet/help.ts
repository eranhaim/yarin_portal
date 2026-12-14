import { useEffect, useState } from 'react'
import { api } from '../../../../lib/api'
import type { Worksheet, WorksheetAnswers, WorksheetField, WorksheetValue } from '../../../../lib/types'

// What stands next to the questions of a work screen (Yarin's list of 12/10, items 1 and 5): the explanation from
// the lesson, the smallest number of rows, and the customer's own earlier answers that fit the question.
// The work screen works without it: when the request fails, the questions show as before.

export type FieldOption = {
  id: string
  text: string
  /** Where it comes from: "אווטאר · רצונות". */
  label: string
  /** The lesson or the tool it was written in. */
  from: string
  taskId: string | null
  status: 'approved' | 'submitted' | 'draft' | 'tool'
}

export type FieldAsk = { label: string; question: string; lesson: { taskId: string; chapterId: string; title: string } | null }
export type FieldGuide = { what: string; why: string; how: string; example: string }
export type FieldHelp = { min: number; guide: FieldGuide | null; options: FieldOption[]; columns: { index: number; options: FieldOption[] }[]; asks: FieldAsk[] }
export type WorksheetHelp = Record<string, FieldHelp>

/** A list or a table holds at most this many rows (the limit of a saved answer). */
export const MAX_ROWS = 40

export function useWorksheetHelp(taskId: string): WorksheetHelp {
  const [help, setHelp] = useState<{ taskId: string; fields: WorksheetHelp }>({ taskId, fields: {} })
  useEffect(() => {
    let live = true
    api<{ fields: WorksheetHelp }>(`/me/tasks/${taskId}/worksheet/help`)
      .then((res) => live && setHelp({ taskId, fields: res.fields }))
      .catch(() => {})
    return () => {
      live = false
    }
  }, [taskId])
  return help.taskId === taskId ? help.fields : {}
}

export const cellText = (v: unknown) => String(v ?? '')
export const rowHasText = (row: string | string[]) => (Array.isArray(row) ? row.some((c) => cellText(c).trim()) : cellText(row).trim() !== '')

export function hasValue(v: WorksheetValue | undefined): boolean {
  return Array.isArray(v) ? (v as (string | string[])[]).some(rowHasText) : v !== undefined && String(v).trim() !== ''
}

/** The rows of a list or a table that hold text. */
export const filledRows = (v: WorksheetValue | undefined) => (Array.isArray(v) ? (v as (string | string[])[]).filter(rowHasText).length : 0)

/** The smallest number of rows of a list or a table: from the lesson's setup, or the rows of the worksheet. */
export function minRows(field: WorksheetField, help: FieldHelp | undefined): number {
  if (field.type !== 'list' && field.type !== 'table') return 0
  return Math.max(0, Math.min(MAX_ROWS, help ? help.min : field.rows || 0))
}

/** How many rows to show: every row up to the last one with text, and at least one. */
export function shownRows(v: WorksheetValue | undefined): number {
  if (!Array.isArray(v)) return 1
  const rows = v as (string | string[])[]
  let last = -1
  rows.forEach((row, i) => {
    if (rowHasText(row)) last = i
  })
  return Math.max(1, last + 1)
}

export function countFilled(ws: Worksheet, answers: WorksheetAnswers) {
  let total = 0
  let done = 0
  for (const section of ws.sections) {
    for (const field of section.fields) {
      total++
      if (hasValue(answers[field.id])) done++
    }
  }
  return { total, done }
}

/** Every text of an answer as one string, to see whether an option is already in it. */
export function answerText(v: WorksheetValue | undefined): string {
  if (Array.isArray(v)) return (v as (string | string[])[]).map((row) => (Array.isArray(row) ? row.join('\n') : cellText(row))).join('\n')
  return v === undefined ? '' : String(v)
}

/**
 * An option goes into the answer, and nothing that the customer wrote is lost: text goes after the text that is
 * there, a list gets a new item, a table gets the text in the first free cell of the column.
 */
export function putOption(field: WorksheetField, value: WorksheetValue | undefined, text: string, column: number): WorksheetValue | null {
  if (field.type === 'short' || field.type === 'long') {
    const before = value === undefined ? '' : String(value)
    if (!before.trim()) return text
    return `${before.trimEnd()}${field.type === 'short' ? ', ' : '\n'}${text}`
  }
  if (field.type === 'list') {
    const rows = Array.isArray(value) ? (value as string[]).map(cellText) : []
    const free = rows.findIndex((r) => !r.trim())
    if (free >= 0) return rows.map((r, i) => (i === free ? text : r))
    return rows.length >= MAX_ROWS ? null : [...rows, text]
  }
  if (field.type === 'table') {
    const col = Math.max(0, column)
    const blank = () => field.columns.map(() => '')
    const rows = Array.isArray(value) ? (value as string[][]).map((row) => field.columns.map((_, c) => (Array.isArray(row) ? cellText(row[c]) : ''))) : []
    const free = rows.findIndex((row) => !row[col]!.trim())
    if (free >= 0) return rows.map((row, i) => (i === free ? row.map((cell, c) => (c === col ? text : cell)) : row))
    return rows.length >= MAX_ROWS ? null : [...rows, blank().map((cell, c) => (c === col ? text : cell))]
  }
  return null
}
