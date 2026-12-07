import { fieldAnswerText, type Worksheet, type WorksheetAnswers } from './content.ts'

// PDF tasks 38-39: one work file with its versions. Answer by answer, what changed from the previous version, and
// every check that Yarin and Oran sent on it (a newer check never deletes an older one).

export type FieldChange = {
  fieldId: string
  label: string
  section: string
  /** same = the answer did not change; added = it was empty before; removed = it is empty now. */
  status: 'same' | 'changed' | 'added' | 'removed'
  before: string
  after: string
}

const norm = (s: string) => s.replace(/\s+/g, ' ').trim()

/** Answer by answer: what changed between two versions of a worksheet. Answers empty in both are left out. */
export function compareAnswers(ws: Worksheet, before: WorksheetAnswers, after: WorksheetAnswers): FieldChange[] {
  return ws.sections.flatMap((section) =>
    section.fields.flatMap((field) => {
      const a = fieldAnswerText(field, before[field.id])
      const b = fieldAnswerText(field, after[field.id])
      if (!a && !b) return []
      const status: FieldChange['status'] = !a ? 'added' : !b ? 'removed' : norm(a) === norm(b) ? 'same' : 'changed'
      return [{ fieldId: field.id, label: field.label, section: section.title, status, before: a, after: b }]
    }),
  )
}

/** The changes as text for the AI draft: which answers stayed the same, and what each changed answer said before. */
export function changesAsText(changes: FieldChange[], max = 6000): string {
  const same = changes.filter((c) => c.status === 'same')
  const moved = changes.filter((c) => c.status !== 'same')
  const lines: string[] = []
  if (same.length) lines.push(`Unchanged since the previous version (${same.length}): ${same.map((c) => `[${c.fieldId}]`).join(' ')}`)
  if (!moved.length) lines.push('No answer changed since the previous version.')
  for (const c of moved) {
    lines.push(`- [${c.fieldId}] ${c.label}: ${c.status === 'added' ? 'new answer (it was empty)' : c.status === 'removed' ? 'deleted (it is empty now)' : 'changed'}`)
    if (c.before) lines.push(`  before: ${norm(c.before).slice(0, 700)}`)
  }
  return lines.join('\n').slice(0, max)
}

// ---------- The checks of one work ----------

export const CHECK_STATUSES = ['approved', 'returned', 'note'] as const
export type CheckStatus = (typeof CHECK_STATUSES)[number]
/** The most checks kept on one work. */
export const MAX_CHECKS = 20

type CommentLike = { fieldId?: string | null; label?: string | null; quote?: string | null; problem?: string | null; why?: string | null; fix?: string | null; output?: string | null; level?: string | null }
type CheckLike = { attempt?: number | null; status?: string | null; note?: string | null; comments?: CommentLike[] | null; by?: string | null; at?: Date | null }
type WorkLike = {
  checks?: CheckLike[] | null
  human?: (CheckLike & { request?: string | null }) | null
  attempts: { submittedAt?: Date | null }[]
}

export type CheckEntry = {
  attempt: number
  status: CheckStatus
  note: string
  comments: { fieldId: string; label: string; quote: string; problem: string; why: string; fix: string; output: string; level: 'must' | 'nice' }[]
  by: string
  at: Date
}

const commentView = (c: CommentLike): CheckEntry['comments'][number] => ({
  fieldId: c.fieldId ?? '',
  label: c.label ?? '',
  quote: c.quote ?? '',
  problem: c.problem ?? '',
  why: c.why ?? '',
  fix: c.fix ?? '',
  output: c.output ?? '',
  level: c.level === 'nice' ? 'nice' : 'must',
})

/** The version that was the newest at a time (1 when the work has no versions). */
export const versionAt = (work: WorkLike, at: Date) => Math.max(1, work.attempts.filter((a) => a.submittedAt && a.submittedAt.getTime() <= at.getTime()).length)

/**
 * Every check sent on the work, oldest first. Work checked before the history was kept has only its last check
 * (in `human`), so that one stands for the history.
 */
export function checkHistory(work: WorkLike): CheckEntry[] {
  const kept = (work.checks ?? []).flatMap((c) =>
    c.at && (CHECK_STATUSES as readonly string[]).includes(c.status ?? '')
      ? [{ attempt: c.attempt ?? versionAt(work, c.at), status: c.status as CheckStatus, note: c.note ?? '', comments: (c.comments ?? []).map(commentView), by: c.by ?? '', at: c.at }]
      : [],
  )
  if (kept.length) return kept
  const h = work.human
  if (!h?.at) return []
  const status: CheckStatus | null = h.status === 'approved' || h.status === 'returned' ? h.status : h.note || h.comments?.length ? 'note' : null
  return status ? [{ attempt: versionAt(work, h.at), status, note: h.note ?? '', comments: (h.comments ?? []).map(commentView), by: h.by ?? '', at: h.at }] : []
}

/** The last check sent before a time: the feedback the customer had when they made the version of that time. */
export function checkBefore(work: WorkLike, time: Date | null | undefined): CheckEntry | null {
  const all = checkHistory(work)
  const before = time ? all.filter((c) => c.at.getTime() < time.getTime()) : all
  return before.at(-1) ?? null
}
