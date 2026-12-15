import type { ContentPart, ScriptCriterion, ScriptReviewPoint, ScriptReviewState } from '../../../../lib/types'
import { spokenSeconds, wordCount, type Draft } from './card'
import { joinParts, partState, type PartFlag } from './scriptFlow'

// "בדקו את התסריט שלי": what the check shows, counted from the card as it is NOW.
//
// Every point has one of two levels: a must (תיקון חובה) or a recommendation (שיפור מומלץ). A script with no open
// must is ready to shoot; a recommendation never blocks, and the customer can let it go with one click.
//   - The rule checks here are free and immediate (also with the assistant off): the hook, the parts, leftover
//     brackets, the length, the call to action and repeated sentences.
//   - The assistant's points come from the card's memory (`draft.review`, written by POST /me/content/ai/review). A
//     point whose proposed wording the customer approved is done at once, with no new check.
// A fix is never applied here: a part goes to the approval panel of the parts (scriptFlow), and the hook, the script
// and the call to action show "לפני / אחרי" with an approve button.

export type Target = { kind: 'hook' } | { kind: 'cta' } | { kind: 'script' } | { kind: 'part'; index: number }
export type Level = 'must' | 'better'
export type Status = 'fix' | 'improve' | 'ready'
export type Fix = { id: string; target: Target; title: string; before: string; after: string; why: string; ai: boolean }
export type Point = { id: string; level: Level; criterion: ScriptCriterion | ''; text: string; todo: string; target?: Target; ai: boolean; fix: Fix | null }
export type Strength = { text: string; target?: Target; ai?: boolean }

/** The seven lines of "the script is ready", in the order of Yarin's mock-up. */
export const CRITERIA: { key: ScriptCriterion; label: string }[] = [
  { key: 'hook', label: 'הוק מסקרן וממוקד' },
  { key: 'avatar', label: 'התאמה לאווטאר ולכאב' },
  { key: 'message', label: 'מסר מרכזי ברור' },
  { key: 'view', label: 'נקודת מבט מבוססת' },
  { key: 'value', label: 'תמורה ברורה לצופה' },
  { key: 'cta', label: 'קריאה לפעולה מתאימה' },
  { key: 'pace', label: 'אורך וקצב דיבור מתאימים' },
]
/** The criteria that only a reader can judge; the rule checks cannot. */
const JUDGED: ScriptCriterion[] = ['avatar', 'message', 'view', 'value']

/** 'met': checked and fine. 'self': not checked by the assistant, for the customer to look at. */
export type CriterionState = 'met' | 'better' | 'must' | 'self'

export const LEVEL_LABEL: Record<Level, string> = { must: 'תיקון חובה', better: 'שיפור מומלץ' }
export const LEVEL_EMOJI: Record<Level, string> = { must: '🔴', better: '🟠' }

/** Whether the card has something to check. */
export const checkable = (d: Draft) => Boolean(d.hook.trim() || d.script.trim() || d.cta.trim() || d.parts.some((p) => p.text.trim()))

/** The customer chose a video without a call to action; a call that is written wins over the choice. */
export const noCtaChosen = (d: Pick<Draft, 'noCta' | 'cta'>) => Boolean(d.noCta) && !d.cta.trim()

/** With a template that has answers, the parts ARE the script. */
export const onParts = (d: Draft) => Boolean(d.templateId && d.parts.some((p) => p.text.trim()))

/** The card as the assistant's check sees it: the parts count only with a template. */
const withTemplate = (d: Pick<Draft, 'templateId' | 'parts'>) => Boolean(d.templateId && d.parts.length)

export function targetText(d: Pick<Draft, 'hook' | 'cta' | 'script' | 'parts'>, t: Target): string {
  if (t.kind === 'hook') return d.hook
  if (t.kind === 'cta') return d.cta
  if (t.kind === 'script') return d.script
  return d.parts[t.index]?.text ?? ''
}

export function targetLabel(d: Draft, t: Target): string {
  if (t.kind === 'hook') return 'הוק'
  if (t.kind === 'cta') return 'קריאה לפעולה'
  if (t.kind === 'script') return 'תסריט'
  const title = d.parts[t.index]?.title
  return title ? `חלק ${t.index + 1} · ${title}` : `חלק ${t.index + 1}`
}

export const targetKey = (t: Target) => (t.kind === 'part' ? `part:${t.index}` : t.kind)

const same = (a: string, b: string) => a.trim() === b.trim()

/** The fix's text is on the card (approved). */
export const fixApplied = (d: Draft, f: Fix) => same(targetText(d, f.target), f.after)

// ---------- The memory of the checks (the same hashes as the server: content/reviewState.ts) ----------

export function textHash(text: string): string {
  const s = text.trim().replace(/\s+/g, ' ')
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return (h >>> 0).toString(16).padStart(8, '0')
}

const NONE = '\u0002'
type Card = Pick<Draft, 'hook' | 'cta' | 'script' | 'parts' | 'templateId' | 'noCta'>

/** The hash of a field, as the server keeps it ("hook:0:…" in the wordings). */
function fieldHash(d: Card, target: ScriptReviewPoint['target'], part: number): { key: string; hash: string; seen: (s: NonNullable<ScriptReviewState['seen']>) => string | undefined } | null {
  const parts = withTemplate(d)
  if (target === 'hook') return { key: 'hook:0', hash: textHash(d.hook), seen: (s) => s.hook }
  if (target === 'cta') return { key: 'cta:0', hash: textHash(noCtaChosen(d) ? NONE : d.cta), seen: (s) => s.cta }
  if (target === 'script') return parts ? null : { key: 'script:0', hash: textHash(d.script), seen: (s) => s.body[0] }
  if (!parts || !d.parts[part - 1]) return null
  return { key: `part:${part}`, hash: textHash(d.parts[part - 1]!.text), seen: (s) => s.body[part - 1] }
}

const fields = (d: Card): { target: ScriptReviewPoint['target']; part: number }[] => [
  { target: 'hook', part: 0 },
  ...(withTemplate(d) ? d.parts.map((_, i) => ({ target: 'part' as const, part: i + 1 })) : [{ target: 'script' as const, part: 0 }]),
  { target: 'cta', part: 0 },
]

/** What the assistant's last check left on the card, or null when it never checked it. */
export const memoryOf = (d: Pick<Draft, 'review'>) => (d.review && d.review.ai && d.review.round > 0 && d.review.seen ? d.review : null)

/**
 * The fields that the customer changed by hand since the assistant's last check. A field that holds the assistant's
 * own wording (an approved fix) does not count: it needs no new check.
 */
export function editedSince(d: Draft): Target[] {
  const memory = memoryOf(d)
  if (!memory?.seen) return []
  const seen = memory.seen
  return fields(d).flatMap((f) => {
    const h = fieldHash(d, f.target, f.part)
    if (!h) return []
    if (h.seen(seen) === h.hash || memory.wordings.includes(`${h.key}:${h.hash}`)) return []
    return [toTarget(f.target, f.part)]
  })
}

const toTarget = (t: ScriptReviewPoint['target'], part: number): Target => (t === 'part' ? { kind: 'part', index: part - 1 } : { kind: t })

// ---------- Sentences ----------

const SPLIT = /(?<=[.!?…])\s+|\n+/
const norm = (s: string) =>
  s
    .replace(/[\s"'״׳.,!?:;\-–—…()]+/g, ' ')
    .trim()
    .toLowerCase()

type Sentence = { raw: string; key: string; part: number }

function sentences(text: string, part: number): Sentence[] {
  return text
    .split(SPLIT)
    .map((raw) => raw.trim())
    .filter(Boolean)
    .map((raw) => ({ raw, key: norm(raw), part }))
}

/** The text without the LAST occurrence of `raw` (whitespace tidied). */
function without(text: string, raw: string): string {
  const at = text.lastIndexOf(raw)
  if (at < 0) return text
  return (text.slice(0, at) + text.slice(at + raw.length))
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/** The text without its FIRST occurrence of `raw` (for the hook said again at the start of the script). */
function withoutFirst(text: string, raw: string): string {
  const at = text.indexOf(raw)
  if (at < 0) return text
  return (text.slice(0, at) + text.slice(at + raw.length)).replace(/^[\s.,!?:;\-–—…]+/, '').trim()
}

const BRACKET = /\[[^\]\n]*\]|_{3,}/
const short = (s: string, max = 60) => (s.length > max ? `${s.slice(0, max - 1)}…` : s)

// ---------- The rule checks ----------

/** The rule checks of the card as it is now. A must here is a part of the script that is missing; the rest is a recommendation. */
export function localReview(d: Draft, flags: Record<number, PartFlag> = {}): { strengths: Strength[]; points: Point[] } {
  const strengths: Strength[] = []
  const points: Point[] = []
  const add = (id: string, level: Level, criterion: Point['criterion'], text: string, todo: string, target?: Target, fix: Omit<Fix, 'id' | 'ai' | 'target'> | null = null) =>
    points.push({ id: `r:${id}`, level, criterion, text, todo, target, ai: false, fix: fix && target ? { ...fix, id: `r:${id}`, target, ai: false } : null })
  const withParts = onParts(d)
  const noCta = noCtaChosen(d)
  const body = withParts ? joinParts(d.parts) : d.script.trim()

  // The hook.
  const hook = d.hook.trim()
  const hookWords = wordCount(hook)
  if (!hook) add('hook-none', 'must', 'hook', 'אין הוק. המשפט הראשון קובע אם עוצרים לצפות.', 'כתבו הוק אחד, או בחרו ממחסן ההוקים.', { kind: 'hook' })
  else if (BRACKET.test(hook)) add('hook-gap', 'must', 'hook', 'בהוק נשאר מקום ריק להשלים.', 'השלימו אותו במילים שלכם.', { kind: 'hook' })
  else if (hookWords > 20) add('hook-long', 'better', 'hook', `ההוק ארוך (${hookWords} מילים). הוק טוב נאמר בפחות מ-5 שניות.`, 'נסו לקצר ל-15 מילים לכל היותר.', { kind: 'hook' })
  else if (hookWords >= 3) strengths.push({ text: `יש הוק קצר וברור (${hookWords} מילים).`, target: { kind: 'hook' } })

  // The parts of the template.
  if (d.templateId && d.parts.length) {
    let done = 0
    d.parts.forEach((part: ContentPart, i) => {
      const text = part.text.trim()
      const target: Target = { kind: 'part', index: i }
      if (!text) add(`part-none:${i}`, 'must', '', `עוד אין תשובה ל„${part.title}”.`, 'ענו על השאלה של החלק הזה, גם בשני משפטים.', target)
      else if (BRACKET.test(text) || wordCount(text) < 3) add(`part-gap:${i}`, 'must', '', `„${part.title}” קצר מדי, או שנשאר בו חלק להשלים.`, 'השלימו את החלק במילים שלכם.', target)
      else if (partState(part, flags[i]) !== 'done') add(`part-flag:${i}`, 'better', '', `העוזר סימן ש„${part.title}” עוד דורש דיוק.`, flags[i]?.question || 'קראו את החלק שוב ובדקו שהוא עונה על השאלה.', target)
      else done++
    })
    if (done === d.parts.length) strengths.push({ text: `כל ${d.parts.length} החלקים של התבנית מלאים.` })
    else if (done > 0) strengths.push({ text: `${done} מתוך ${d.parts.length} חלקים כבר מלאים.` })
  } else if (!d.script.trim()) {
    add('script-none', 'must', '', 'עוד אין תסריט.', 'כתבו מה אתם אומרים מול המצלמה, גם בנקודות.', { kind: 'script' })
  } else if (BRACKET.test(d.script)) {
    add('script-gap', 'must', '', 'בתסריט נשארו סוגריים או קו ריק להשלים.', 'כתבו במקומם פרט אמיתי, או מחקו.', { kind: 'script' })
  }

  // The length, as it is said on camera (the hook, the body and the call to action).
  if (body) {
    const seconds = spokenSeconds([hook, body, noCta ? '' : d.cta].join(' '))
    const target: Target | undefined = withParts ? undefined : { kind: 'script' }
    if (seconds < 20) add('short', 'better', 'pace', `קצר מאוד: בערך ${seconds} שניות.`, 'סרטון של 30 עד 90 שניות נותן מקום לערך אחד ברור. אם זה מספיק לכם, אפשר להשאיר.', target)
    else if (seconds > 90) add('long', 'better', 'pace', `ארוך: בערך ${seconds} שניות. מעל 90 שניות הרבה צופים עוזבים.`, 'נסו לוותר על משפט שחוזר על רעיון.', target)
    else if (seconds >= 30) strengths.push({ text: `האורך טוב: בערך ${seconds} שניות מול המצלמה.` })
  }

  // The hook said again at the start of the body (on camera it is then said twice).
  if (hook && body && hookWords >= 3) {
    const first = withParts ? sentences(d.parts.find((p) => p.text.trim())?.text ?? '', d.parts.findIndex((p) => p.text.trim()))[0] : sentences(d.script, -1)[0]
    if (first && first.key === norm(hook)) {
      const target: Target = first.part >= 0 ? { kind: 'part', index: first.part } : { kind: 'script' }
      const before = targetText(d, target)
      const after = withoutFirst(before, first.raw)
      add(`hook-again:${targetKey(target)}`, 'better', 'pace', 'ההוק חוזר כמשפט הראשון של התסריט, ולכן בצילום הוא ייאמר פעמיים.', 'מחקו את המופע השני.', target, after ? { title: 'בלי ההוק פעמיים', before, after, why: 'המשפט הראשון של התסריט הוא ההוק, שכבר נאמר בפתיחה.' } : null)
    }
  }

  // Repeated sentences in the body.
  const list = withParts ? d.parts.flatMap((p, i) => sentences(p.text, i)) : sentences(d.script, -1)
  const seen = new Map<string, Sentence>()
  const reported = new Set<string>()
  const fixed = new Set<string>()
  for (const s of list) {
    if (s.key.split(' ').length < 4) continue
    if (!seen.has(s.key)) {
      seen.set(s.key, s)
      continue
    }
    if (reported.has(s.key)) continue
    reported.add(s.key)
    const target: Target = s.part >= 0 ? { kind: 'part', index: s.part } : { kind: 'script' }
    const before = targetText(d, target)
    const after = without(before, s.raw)
    const key = targetKey(target)
    const canFix = Boolean(after) && after !== before.trim() && !fixed.has(key) && !points.some((p) => p.fix && targetKey(p.fix.target) === key)
    if (canFix) fixed.add(key)
    add(`repeat:${key}:${textHash(s.key)}`, 'better', 'pace', `המשפט „${short(s.raw)}” מופיע פעמיים.`, 'השאירו רק מופע אחד.', target, canFix ? { title: 'בלי המשפט שחוזר', before, after, why: 'נשאר רק המופע הראשון של המשפט.' } : null)
  }

  // The call to action.
  const cta = d.cta.trim()
  if (!noCta) {
    if (!cta) add('cta-none', 'better', 'cta', 'אין קריאה לפעולה: מה הצופים עושים בסוף?', 'כתבו קריאה אחת קטנה, או בחרו ״בלי קריאה לפעולה״ אם זה בכוונה.', { kind: 'cta' })
    else if (BRACKET.test(cta)) add('cta-gap', 'must', 'cta', 'בקריאה לפעולה נשאר מקום ריק להשלים.', 'השלימו אותו, או מחקו את הקריאה.', { kind: 'cta' })
    else if (wordCount(cta) > 25) add('cta-long', 'better', 'cta', 'הקריאה לפעולה ארוכה.', 'פעולה אחת קטנה וברורה עובדת יותר טוב.', { kind: 'cta' })
    else strengths.push({ text: 'יש קריאה לפעולה אחת וברורה בסוף.', target: { kind: 'cta' } })
  }

  return { strengths, points }
}

// ---------- The check as the customer sees it ----------

const close = (a: string, b: string) => {
  const x = norm(a)
  const y = norm(b)
  return x === y || (x.length > 12 && y.includes(x)) || (y.length > 12 && x.includes(y))
}

/** A point of the assistant's memory as a point of the screen, or null when the card no longer has its field. */
function memoryPoint(d: Draft, p: ScriptReviewPoint): Point | null {
  const h = fieldHash(d, p.target, p.part)
  if (!h) return null
  const target = toTarget(p.target, p.part)
  const fix: Fix | null = p.fix ? { id: `ai:${p.id}`, target, title: p.fix.title, before: targetText(d, target), after: p.fix.text, why: p.fix.why, ai: true } : null
  return { id: `ai:${p.id}`, level: p.level, criterion: p.criterion, text: p.text, todo: p.todo, target, ai: true, fix }
}

export type Live = {
  status: Status
  /** The open points: the musts first. */
  points: Point[]
  /** The points of the assistant whose proposed wording is on the card now (done with no new check). */
  applied: Point[]
  strengths: Strength[]
  criteria: { key: ScriptCriterion; label: string; state: CriterionState }[]
  /** The assistant checked the card, and nothing was changed by hand since. */
  checked: boolean
  /** The fields that were changed by hand since the assistant's check. */
  edited: Target[]
  final: string
}

/** The check of the card as it is now: the rule checks, with what the assistant's last check left. */
export function liveReview(d: Draft, flags: Record<number, PartFlag> = {}): Live {
  const skipped = d.review?.skipped ?? []
  const local = localReview(d, flags)
  const rules = local.points.filter((p) => !skipped.includes(p.id))
  const memory = memoryOf(d)
  const edited = editedSince(d)
  const applied: Point[] = []
  const fromAi: Point[] = []
  for (const p of memory?.points ?? []) {
    if (p.state !== 'open') continue
    const point = memoryPoint(d, p)
    if (!point) continue
    if (point.fix && fixApplied(d, point.fix)) applied.push(point)
    else if (!rules.some((r) => close(r.text, point.text))) fromAi.push(point)
  }
  // An approved fix leaves `before` equal to `after`; the old text is not kept, so such a fix only shows as done.
  const all = [...rules, ...fromAi]
  const points = [...all.filter((p) => p.level === 'must'), ...all.filter((p) => p.level === 'better')]
  const status: Status = points.some((p) => p.level === 'must') ? 'fix' : points.length ? 'improve' : 'ready'
  const checked = Boolean(memory) && edited.length === 0
  const criteria = CRITERIA.map(({ key, label }) => {
    const own = points.filter((p) => p.criterion === key)
    const state: CriterionState = own.some((p) => p.level === 'must') ? 'must' : own.length ? 'better' : !checked && JUDGED.includes(key) ? 'self' : 'met'
    return { key, label: key === 'cta' && noCtaChosen(d) ? 'סיום מתאים, בלי קריאה לפעולה' : label, state }
  })
  return { status, points, applied, strengths: local.strengths, criteria, checked, edited, final: checked && memory?.status === status ? memory.final : '' }
}

/** The status that the card keeps (the board reads it), or '' when the card was never checked. */
export const statusNow = (d: Draft): ScriptReviewState['status'] => (d.review ? liveReview(d).status : '')

/**
 * Whether a saved card stands as "ready to shoot" (the board's tag): the customer ran the check, no must is open, and
 * the script was not changed by hand after the assistant's check.
 */
export function readyToShoot(d: Draft): boolean {
  if (!d.review?.status || (d.stage !== 'idea' && d.stage !== 'script')) return false
  const live = liveReview(d)
  return live.status !== 'fix' && (live.checked || !d.review.ai)
}

/** A card that was never checked gets an empty memory when the customer runs the rule checks or lets a point go. */
export const emptyReview = (): ScriptReviewState => ({ status: '', round: 0, at: new Date().toISOString(), ai: false, final: '', hash: '', seen: null, points: [], wordings: [], skipped: [] })

/** The memory after the customer let a recommendation go: a rule point is skipped, an assistant's point is dropped. */
export function skipPoint(review: ScriptReviewState | null, id: string): ScriptReviewState {
  const r = review ?? emptyReview()
  if (id.startsWith('ai:')) return { ...r, points: r.points.map((p) => (`ai:${p.id}` === id ? { ...p, state: 'dropped' as const, fix: null } : p)) }
  return { ...r, skipped: [...r.skipped.filter((s) => s !== id), id].slice(-30) }
}

/** What the server sends back from a check. */
export type CheckAnswer = {
  review: ScriptReviewState
  strengths: string[]
  questions: string[]
  followUp: { id: string; text: string; level: Level; state: 'open' | 'done' | 'dropped' }[]
  /** The card did not change since the last check: the kept answer, with no new call. */
  repeat: boolean
}
