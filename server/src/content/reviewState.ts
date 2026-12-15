import { z } from 'zod'

// "בדקו את התסריט שלי": the state that a card keeps between checks, and the rules that make the checks end.
//
// Yarin (2026-12-13): each time he fixed the script by the feedback, the checker found new things to fix, also when the
// script was already good. So the checker now has a memory and a clear end:
//   - three levels: "must" (תיקון חובה), "better" (שיפור מומלץ) and ready (מוכן לצילום);
//   - a repeat check first says which earlier points were fixed, and may raise a new point only about text that the
//     customer changed since the last check. Text that was checked and left alone, and wording that the checker itself
//     proposed and the customer approved, are never questioned again;
//   - a "better" point shows once: it never blocks, and it does not come back;
//   - the status is counted here from the open points, so "ready" means exactly "no open must".
// This file has no AI in it: the model's answer comes in, and `settle` decides what the customer sees.

export const REVIEW_TARGETS = ['hook', 'part', 'script', 'cta'] as const
export type ReviewTarget = (typeof REVIEW_TARGETS)[number]

/** The seven things a script that is ready to shoot has (Yarin's mock-up). */
export const CRITERIA = ['hook', 'avatar', 'message', 'view', 'value', 'cta', 'pace'] as const
export type Criterion = (typeof CRITERIA)[number]

export const REVIEW_LEVELS = ['must', 'better'] as const
export type ReviewLevel = (typeof REVIEW_LEVELS)[number]

export const REVIEW_STATUSES = ['', 'fix', 'improve', 'ready'] as const
export type ReviewStatus = (typeof REVIEW_STATUSES)[number]

export const POINT_STATES = ['open', 'done', 'dropped'] as const
export type PointState = (typeof POINT_STATES)[number]

export const MAX_REVIEW_POINTS = 24
export const MAX_WORDINGS = 40
export const MAX_SKIPPED = 30

const fixSchema = z.object({ title: z.string().trim().max(80), text: z.string().trim().max(6000), why: z.string().trim().max(200) })

const pointSchema = z.object({
  id: z.string().trim().min(1).max(16),
  level: z.enum(REVIEW_LEVELS),
  /** '' = about the script as a whole. */
  criterion: z.enum(['', ...CRITERIA]),
  target: z.enum(REVIEW_TARGETS),
  /** With the target "part": the number of the part, from 1. Otherwise 0. */
  part: z.number().int().min(0).max(12),
  text: z.string().trim().max(300),
  todo: z.string().trim().max(300).default(''),
  state: z.enum(POINT_STATES),
  /** The check that raised the point. */
  round: z.number().int().min(0).max(999),
  /** A ready text for the target, built only from the customer's own material. Null when a fact is missing. */
  fix: fixSchema.nullable().default(null),
})

const hash = z.string().regex(/^[a-f\d]{8}$/)

/** What a card keeps of its checks. The customer's browser carries it and the card saves it; nothing else reads it. */
export const reviewStateSchema = z.object({
  status: z.enum(REVIEW_STATUSES),
  /** How many times the assistant checked this card. */
  round: z.number().int().min(0).max(999),
  at: z.coerce.date().nullable().default(null),
  /** Whether the assistant took part in the last check (false = the rule checks only). */
  ai: z.boolean().default(false),
  final: z.string().trim().max(400).default(''),
  /** The text that the last check saw, as hashes: the whole card, and each field. */
  hash: hash.or(z.literal('')).default(''),
  seen: z.object({ hook: hash, cta: hash, body: z.array(hash).max(12) }).nullable().default(null),
  points: z.array(pointSchema).max(MAX_REVIEW_POINTS).default([]),
  /** The assistant's own wordings ("hook:0:1a2b3c4d"): a field that holds one of them is never questioned again. */
  wordings: z.array(z.string().regex(/^(hook|part|script|cta):\d{1,2}:[a-f\d]{8}$/)).max(MAX_WORDINGS).default([]),
  /** Recommended points that the customer chose not to take (the ids of the rule checks). */
  skipped: z.array(z.string().trim().max(40)).max(MAX_SKIPPED).default([]),
})

export type ReviewFixText = z.infer<typeof fixSchema>
export type ReviewPoint = z.infer<typeof pointSchema>
export type ReviewState = z.infer<typeof reviewStateSchema>

/** The same function runs in the browser (reviewRules.ts): spaces do not count, the rest does. */
export function textHash(text: string): string {
  const s = text.trim().replace(/\s+/g, ' ')
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return (h >>> 0).toString(16).padStart(8, '0')
}

export type ReviewPart = { title: string; question: string; text: string }
export type CardText = { hook: string; script: string; cta: string; noCta: boolean; parts: ReviewPart[] }

/** The fields that a check looks at: with a template the parts are the body, without one the script is. */
export function bodyOf(card: CardText): string[] {
  return card.parts.length ? card.parts.map((p) => p.text) : [card.script]
}

const NONE = '\u0002'
export const seenOf = (card: CardText) => ({ hook: textHash(card.hook), cta: textHash(card.noCta ? NONE : card.cta), body: bodyOf(card).map(textHash) })
export const cardHash = (card: CardText) => textHash([card.hook, ...bodyOf(card), card.noCta ? NONE : card.cta].map((t) => t.trim().replace(/\s+/g, ' ')).join('\u0001'))

export const targetKey = (target: ReviewTarget, part: number) => `${target}:${target === 'part' ? part : 0}`

/** The current text of a target, or null when the card has no such field. */
export function currentText(card: CardText, target: ReviewTarget, part: number): string | null {
  const withParts = card.parts.length > 0
  if (target === 'hook') return card.hook
  if (target === 'cta') return card.noCta ? null : card.cta
  if (target === 'script') return withParts ? null : card.script
  if (!withParts) return null
  return card.parts[part - 1]?.text ?? null
}

/** The hash that the last check kept for a target (null = the check did not see it). */
function seenHash(seen: ReviewState['seen'], withParts: boolean, target: ReviewTarget, part: number): string | null {
  if (!seen) return null
  if (target === 'hook') return seen.hook
  if (target === 'cta') return seen.cta
  if (target === 'script') return withParts ? null : (seen.body[0] ?? null)
  return seen.body[part - 1] ?? null
}

/** What the last check with the assistant left, or null when there was none. */
export const memoryOf = (previous: ReviewState | null) => (previous && previous.ai && previous.round > 0 && previous.seen ? previous : null)

export type TargetNote = {
  /** The customer changed the text since the last check. */
  changed: boolean
  /** The field holds wording that the assistant proposed and the customer approved. */
  own: boolean
  /** A new point may be raised about this field. */
  open: boolean
}

/** What a repeat check may say about a field. On a first check every field is open. */
export function noteOf(card: CardText, previous: ReviewState | null, target: ReviewTarget, part: number): TargetNote {
  const memory = memoryOf(previous)
  if (!memory) return { changed: true, own: false, open: true }
  const text = currentText(card, target, part) ?? ''
  const now = textHash(target === 'cta' && card.noCta ? NONE : text)
  const changed = seenHash(memory.seen, card.parts.length > 0, target, part) !== now
  const own = memory.wordings.includes(`${targetKey(target, part)}:${now}`)
  return { changed, own, open: changed && !own }
}

const BRACKETS = /\[[^\]\n]{0,120}\]|_{3,}/
const norm = (s: string) => s.replace(/[\s"'״׳.,!?:;\-–—…]+/g, ' ').trim().toLowerCase()
const cut = (s: string, max: number) => s.trim().slice(0, max)
const fixLimit = (target: ReviewTarget) => (target === 'hook' || target === 'cta' ? 300 : target === 'part' ? 2000 : 6000)
const close = (a: string, b: string) => {
  const x = norm(a)
  const y = norm(b)
  return Boolean(x) && (x === y || (x.length > 12 && y.includes(x)) || (y.length > 12 && x.includes(y)))
}

/** The model's answer, as `settle` reads it. */
export type ModelReview = {
  strengths: string[]
  earlier: { id: string; state: 'done' | 'open' }[]
  points: { level: ReviewLevel; criterion: Criterion; target: ReviewTarget; part: number; text: string; todo: string }[]
  fixes: { point: number; earlier: string; target: ReviewTarget; part: number; title: string; text: string; why: string }[]
  questions: string[]
  verdict: 'fix' | 'improve' | 'ready'
  final: string
}

export type FollowUp = { id: string; text: string; level: ReviewLevel; state: PointState }
export type Settled = { review: ReviewState; strengths: string[]; questions: string[]; followUp: FollowUp[] }

/** The most points one check shows: the musts first. */
const MAX_OPEN = 4
const MAX_BETTER = 2
/** From this check on, only a must may be new: the recommendations had their turn. */
const LAST_BETTER_ROUND = 2
/** A must blocks for this many repeat checks in which the customer changed its text. */
const MAX_MUST_ROUNDS = 2

const FINAL: Record<Exclude<ReviewStatus, ''>, string> = {
  ready: 'התסריט מעביר את המסר בצורה ברורה ומתאים למטרה של הסרטון. אין צורך בתיקונים נוספים. עכשיו הזמן לצלם.',
  improve: 'התסריט טוב ואפשר לצלם אותו. יש שיפור מומלץ אחד או שניים, לבחירתכם.',
  fix: 'יש נקודה מהותית לתקן לפני הצילום. אחרי התיקון נבדוק רק אותה.',
}

export const statusOf = (points: Pick<ReviewPoint, 'level' | 'state'>[]): Exclude<ReviewStatus, ''> =>
  points.some((p) => p.state === 'open' && p.level === 'must') ? 'fix' : points.some((p) => p.state === 'open' && p.level === 'better') ? 'improve' : 'ready'

/** A proposed text that may go to the customer: for a field that exists, no placeholders, and not the text that is there. */
function validFix(card: CardText, target: ReviewTarget, part: number, f: { title: string; text: string; why: string }): ReviewFixText | null {
  const now = currentText(card, target, part)
  const text = cut(f.text, fixLimit(target))
  if (now === null || !text || BRACKETS.test(text) || norm(text) === norm(now)) return null
  return { title: cut(f.title, 80) || 'שיפור מוצע', text, why: cut(f.why, 200) }
}

/**
 * The state of the card after a check: the earlier points with their result, the new points that the rules allow,
 * and the status. `previous` is what the card kept; `out` is the model's answer to this check.
 */
export function settle(card: CardText, previous: ReviewState | null, out: ModelReview, now = new Date()): Settled {
  const memory = memoryOf(previous)
  const round = (memory?.round ?? 0) + 1
  const verdicts = new Map(out.earlier.map((e) => [e.id.trim(), e.state]))
  const followUp: FollowUp[] = []

  // 1. The earlier points: fixed, still open, or let go.
  const carried: ReviewPoint[] = []
  const closed: ReviewPoint[] = []
  for (const p of memory?.points ?? []) {
    if (p.state !== 'open') {
      closed.push(p)
      continue
    }
    const text = currentText(card, p.target, p.part)
    const note = noteOf(card, previous, p.target, p.part)
    let state: PointState
    if (text === null) state = 'dropped'
    else if (p.fix && textHash(text) === textHash(p.fix.text)) state = 'done'
    else if (verdicts.get(p.id) === 'done') state = 'done'
    // A recommendation shows once. The customer saw it and chose; it does not come back.
    else if (p.level === 'better') state = 'dropped'
    // A must that the model did not answer about: fixed when its text changed, open when nothing moved.
    else state = verdicts.has(p.id) || !note.changed ? 'open' : 'done'
    followUp.push({ id: p.id, text: p.text, level: p.level, state })
    if (state !== 'open') {
      closed.push({ ...p, state, fix: null })
      continue
    }
    // A must that the customer worked on in two checks and that still stands stops blocking: it stays as a
    // recommendation for one more check, and then it goes. No point holds a script for ever.
    const tired = p.level === 'must' && round - p.round >= MAX_MUST_ROUNDS && note.changed
    // The old proposal stands only while its field holds the same text.
    const fresh = out.fixes.find((f) => f.earlier.trim() === p.id && f.target === p.target && (f.target === 'part' ? f.part : 0) === p.part)
    const fix = (fresh && validFix(card, p.target, p.part, fresh)) ?? (note.changed ? null : p.fix)
    carried.push({ ...p, level: tired ? 'better' : p.level, fix })
  }

  // 2. The new points: only where the rules of a repeat check let the model speak.
  const known = [...carried, ...closed]
  const fresh: (ReviewPoint & { from: number })[] = []
  out.points.forEach((raw, i) => {
    const part = raw.target === 'part' ? raw.part : 0
    const text = cut(raw.text, 300)
    if (!text || currentText(card, raw.target, part) === null) return
    if (!noteOf(card, previous, raw.target, part).open) return
    if (raw.level === 'better' && round > LAST_BETTER_ROUND) return
    // The same thing said again, in other words, is not a new point.
    if (known.some((k) => close(k.text, text)) || fresh.some((k) => close(k.text, text))) return
    fresh.push({ id: `${round}.${i + 1}`, level: raw.level, criterion: raw.criterion, target: raw.target, part, text, todo: cut(raw.todo, 300), state: 'open', round, fix: null, from: i })
  })
  const musts = fresh.filter((p) => p.level === 'must').slice(0, Math.max(0, MAX_OPEN - carried.length))
  const betters = fresh.filter((p) => p.level === 'better').slice(0, Math.max(0, Math.min(MAX_BETTER, MAX_OPEN - carried.length - musts.length)))
  const taken = new Set<string>(carried.filter((p) => p.fix).map((p) => targetKey(p.target, p.part)))
  const added: ReviewPoint[] = [...musts, ...betters].map(({ from, ...p }) => {
    const key = targetKey(p.target, p.part)
    const raw = out.fixes.find((f) => f.point === from && f.target === p.target && (f.target === 'part' ? f.part : 0) === p.part)
    // One proposal for a field: two texts for the same sentence would undo each other.
    const fix = raw && !taken.has(key) ? validFix(card, p.target, p.part, raw) : null
    if (fix) taken.add(key)
    return { ...p, fix }
  })

  const open = [...carried, ...added]
  const points = [...open, ...closed.slice(-(MAX_REVIEW_POINTS - open.length))]
  const status = statusOf(points)
  const wordings = [...(memory?.wordings ?? []), ...open.flatMap((p) => (p.fix ? [`${targetKey(p.target, p.part)}:${textHash(p.fix.text)}`] : []))]
  const final = cut(out.final, 400)
  return {
    review: {
      status,
      round,
      at: now,
      ai: true,
      // The model's last words stand only when it reached the same result as the rules did.
      final: final && out.verdict === status ? final : FINAL[status],
      hash: cardHash(card),
      seen: seenOf(card),
      points,
      wordings: [...new Set(wordings)].slice(-MAX_WORDINGS),
      skipped: previous?.skipped ?? [],
    },
    strengths: distinct(out.strengths.map((s) => cut(s, 300)).filter(Boolean)).slice(0, 3),
    // A question is about a fact that is missing; a ready script needs none.
    questions: status === 'ready' ? [] : distinct(out.questions.map((q) => cut(q, 300)).filter(Boolean)).slice(0, 2),
    followUp,
  }
}

function distinct(list: string[]): string[] {
  const out: string[] = []
  for (const s of list) if (!out.some((o) => close(o, s))) out.push(s)
  return out
}

/** The card did not change since the assistant's last check: the same answer stands, and no new check runs. */
export const sameCheck = (card: CardText, previous: ReviewState | null): boolean => Boolean(memoryOf(previous) && previous!.hash === cardHash(card))
