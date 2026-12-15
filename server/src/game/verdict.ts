import { createHash } from 'node:crypto'
import { fieldAnswerText, type Worksheet, type WorksheetAnswers, type WorksheetField } from './content.ts'

// The result of the examiner on practical work (Yarin, 2026-12-15): no number, three results. "approved" and
// "recommend" let the customer go on; only "fix" (a substantive problem) blocks. Knowledge quizzes keep their scores.
// A number is still stored next to the result, for the parts that count points (XP, the league, the team's lists).
// Reviews made before this change have only a score: their result is read from it.

export const RESULTS = ['approved', 'recommend', 'fix'] as const
export type Result = (typeof RESULTS)[number]

export const RESULT_LABEL: Record<Result, string> = { approved: 'אושר', recommend: 'אושר עם המלצה לשיפור', fix: 'נדרש תיקון מהותי' }

export const POINT_LEVELS = ['must', 'nice'] as const
/**
 * What the customer did with one point of the feedback:
 *   open       nothing yet
 *   accepted   took the examiner's proposed answer as it is (closes the point without another check)
 *   edited     wrote their own answer in the field (the next focused check looks at it)
 *   answered   answered the examiner's question (a proposal is built from the answer, or it goes to the next check)
 *   dismissed  skipped a recommendation
 *   fixed      the next check found it fixed
 */
export const POINT_STATUSES = ['open', 'accepted', 'edited', 'answered', 'dismissed', 'fixed'] as const
export type PointStatus = (typeof POINT_STATUSES)[number]

export type Point = {
  id: string
  level: 'must' | 'nice'
  /** The worksheet field it is about ('' = the work as a whole, or a file). */
  fieldId: string
  label: string
  /** מה חסר */
  missing: string
  /** מה לעשות עכשיו */
  now: string
  /** איך מבצעים את זה */
  how: string
  /** The professional explanation; opens on demand. */
  why: string
  /** A ready answer for the field, built only from the customer's own data ('' = none). */
  proposal: string
  /** Why the proposal differs from what they wrote. */
  reason: string
  /** One focused question, when a fact is missing that only the customer knows ('' = none). */
  question: string
  status: PointStatus
  answer: string
  resolvedAt: Date | null
  /** The second way that was chosen for this point ('' = none yet). See `WAYS`. */
  way?: Way | ''
}

/**
 * The second way (Yarin, 15 Dec). After two rounds that did not pass, before any hand-over, the system tries to unblock
 * the customer itself, point by point:
 *   proposal  enough information: a ready fix that the customer takes with one click
 *   question  information is missing: one specific question
 *   minor     the point is not substantive: the customer moves on (it becomes a recommendation)
 *   coach     a real professional decision: only this goes to the responsible coach, with a package
 */
export const WAYS = ['proposal', 'question', 'minor', 'coach'] as const
export type Way = (typeof WAYS)[number]

type ReviewLike = { result?: string | null; score?: number | null; finalScore?: number | null } | null | undefined

const isResult = (value: unknown): value is Result => RESULTS.includes(value as Result)

/** The result of a review; a review from before the three results is read from its score. null = no review. */
export function resultOf(review: ReviewLike, pass: number): Result | null {
  if (!review) return null
  if (isResult(review.result)) return review.result
  const score = review.finalScore ?? review.score
  if (score === null || score === undefined) return null
  return score >= 90 ? 'approved' : score >= pass ? 'recommend' : 'fix'
}

/** The work passed the examiner: every result except "fix". */
export const reviewPassed = (review: ReviewLike, pass: number): boolean => {
  const result = resultOf(review, pass)
  return result !== null && result !== 'fix'
}

/** The number that stands for a result, where points are counted. It follows the criteria, inside the result's band. */
export function scoreOfResult(result: Result, pass: number, criteria: { status?: string | null }[] = []): number {
  const points = criteria.reduce((sum, c) => sum + (c.status === 'met' ? 1 : c.status === 'partial' ? 0.5 : 0), 0)
  const base = criteria.length ? (points / criteria.length) * 100 : result === 'approved' ? 92 : result === 'recommend' ? 80 : 45
  const clamp = (low: number, high: number, value: number) => Math.round(Math.max(low, Math.min(high, value)))
  if (result === 'approved') return clamp(Math.max(90, pass), 100, base)
  if (result === 'recommend') return clamp(pass, Math.max(pass, 89), base)
  return clamp(5, Math.max(5, pass - 5), base * 0.6)
}

// ---------- Approval per answer ----------

const fieldsOf = (ws: Worksheet): WorksheetField[] => ws.sections.flatMap((s) => s.fields)

/** A short mark of one answer. Spaces and punctuation do not count: a comma is not a material change. */
export function answerHash(field: WorksheetField, value: WorksheetAnswers[string] | undefined): string {
  const text = fieldAnswerText(field, value)
    .replace(/[\s.,;:!?"'״׳„”“\-–—()]+/g, '')
    .toLowerCase()
  return text ? createHash('sha1').update(text).digest('hex').slice(0, 16) : ''
}

export type ApprovedField = { fieldId: string; hash: string; attempt: number; by: string; at: Date }

/** The answers that were approved and did not change since ("parts already approved stay approved"). */
export function approvedNow(ws: Worksheet | null, answers: WorksheetAnswers, approved: ApprovedField[]): Set<string> {
  const out = new Set<string>()
  if (!ws) return out
  const byId = new Map(approved.map((a) => [a.fieldId, a]))
  for (const field of fieldsOf(ws)) {
    const entry = byId.get(field.id)
    if (entry && entry.hash && entry.hash === answerHash(field, answers[field.id])) out.add(field.id)
  }
  return out
}

/**
 * The approved answers after a check: every filled answer without an open "must" point on it. With a result that
 * passes, that is every filled answer. An answer that was approved before and did not change keeps its first approval.
 */
export function approveFields(
  ws: Worksheet | null,
  answers: WorksheetAnswers,
  points: Pick<Point, 'fieldId' | 'level' | 'status'>[],
  before: ApprovedField[],
  attempt: number,
  by: string,
): ApprovedField[] {
  if (!ws) return before
  const blocked = new Set(points.filter((p) => p.level === 'must' && p.fieldId && !CLOSED.includes(p.status)).map((p) => p.fieldId))
  const kept = new Map(before.map((a) => [a.fieldId, a]))
  const out: ApprovedField[] = []
  for (const field of fieldsOf(ws)) {
    const hash = answerHash(field, answers[field.id])
    if (!hash || blocked.has(field.id)) continue
    const old = kept.get(field.id)
    out.push(old && old.hash === hash ? old : { fieldId: field.id, hash, attempt, by, at: new Date() })
  }
  return out
}

/** A point that needs nothing more from anybody. */
export const CLOSED: PointStatus[] = ['accepted', 'dismissed', 'fixed']
/** A point that the customer worked on, and only a check can close. */
export const PENDING: PointStatus[] = ['edited', 'answered']

/** The "must" points that still block: not closed. `waiting` = all of them only wait for a focused check. */
export function blocking(points: Pick<Point, 'level' | 'status'>[]) {
  const must = points.filter((p) => p.level === 'must' && !CLOSED.includes(p.status))
  return { open: must.length, waiting: must.length > 0 && must.every((p) => PENDING.includes(p.status)) }
}

/** How many checked versions in a row did not pass, up to the newest (for "two failed rounds"). */
export function failedRounds(rounds: { result?: string | null }[], attempts: { score?: number | null }[], pass: number): number {
  if (rounds.length > 0) {
    let n = 0
    for (let i = rounds.length - 1; i >= 0 && rounds[i]!.result === 'fix'; i--) n++
    return n
  }
  // Work checked before the rounds were kept: its versions and their scores.
  const scored = attempts.filter((a) => a.score !== null && a.score !== undefined)
  let n = 0
  for (let i = scored.length - 1; i >= 0 && (scored[i]!.score ?? 0) < pass; i--) n++
  return n
}

export const ROUNDS_BEFORE_HELP = 2

type HandOverReview = {
  result?: string | null
  score?: number | null
  finalScore?: number | null
  second?: { at?: Date | null } | null
  points?: { level?: string | null; status?: string | null; way?: string | null }[] | null
} | null | undefined

/**
 * May the work go to the responsible coach now? Only after the rounds that did not pass, and only when the second way
 * could not unblock it: a must point needs a professional decision ('coach'), the second way did not run (the AI was
 * down), or the customer failed again after it (one more round: they are not trapped in fix rounds).
 */
export function canHandOver(review: HandOverReview, failed: number, pass: number): boolean {
  if (failed < ROUNDS_BEFORE_HELP || resultOf(review, pass) !== 'fix') return false
  if (!review?.second?.at || failed > ROUNDS_BEFORE_HELP) return true
  return (review.points ?? []).some((p) => p.level === 'must' && p.way === 'coach' && !CLOSED.includes((p.status ?? 'open') as PointStatus))
}

type AdviceWork = {
  human?: { status?: string | null } | null
  review?: { result?: string | null; improvements?: string[] | null; points?: { now?: string | null; missing?: string | null; status?: string | null }[] | null } | null
}

/** What is still open on a work, for every screen that lists it outside the task page. */
export type OpenAdvice = {
  /** What the examiner still asks of the customer. */
  points: string[]
  /**
   * The ball is with the team, not with the customer: the work waits for a coach's personal check (a hand-over after
   * the fix rounds, or a check the customer asked for). Yarin's answer of 15 Dec: this never counts as "the customer
   * does not execute" (tasks, the service centre, dropout risk), and nothing else of the customer waits for it.
   */
  waitingOnTeam: boolean
}

/** The work waits for the team (a coach's personal check). See `OpenAdvice.waitingOnTeam`. */
export function isWaitingOnTeam(work: Pick<AdviceWork, 'human'> | null | undefined): boolean {
  return work?.human?.status === 'requested'
}

/**
 * What the examiner still asks of the customer, for every screen that lists it outside the task page (the business
 * documents, the notebook, the business file of the AI). One source: an approval of Yarin or Oran wins over the
 * examiner, so approved work never shows something to fix; a point that the customer closed is not listed either.
 */
export function openAdvice(work: AdviceWork | null | undefined): OpenAdvice {
  const review = work?.review
  const waitingOnTeam = isWaitingOnTeam(work)
  if (!review || work?.human?.status === 'approved') return { points: [], waitingOnTeam }
  if (!review.result) return { points: review.improvements ?? [], waitingOnTeam }
  const points = (review.points ?? []).filter((p) => !CLOSED.includes((p.status ?? 'open') as PointStatus)).flatMap((p) => (p.now || p.missing ? [(p.now || p.missing)!] : []))
  return { points, waitingOnTeam }
}
