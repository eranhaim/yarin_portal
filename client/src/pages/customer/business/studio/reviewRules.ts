import type { ContentPart } from '../../../../lib/types'
import { spokenSeconds, wordCount, type Draft } from './card'
import { joinParts, partState, STATE_LABEL, type PartFlag } from './scriptFlow'

// "בדקו את התסריט שלי" (Stage 2): the review in three parts: what already works, what to strengthen, and improvements.
// The rule checks here run first, at once and for free (also with the assistant off): the hook, the length, the parts,
// leftover brackets, the call to action and repeated sentences. The assistant (POST /me/content/ai/review) adds depth.
// An improvement is never applied here: a part goes to the approval panel of the parts (scriptFlow), and the hook, the
// script and the call to action show "לפני / אחרי" with an approve button.

export type Target = { kind: 'hook' } | { kind: 'cta' } | { kind: 'script' } | { kind: 'part'; index: number }
export type Point = { text: string; target?: Target; ai?: boolean }
export type Fix = { id: string; target: Target; title: string; before: string; after: string; why: string; ai: boolean }
export type Review = { strengths: Point[]; gaps: Point[]; fixes: Fix[]; questions: string[] }

/** The words that a review looked at; a fix is valid only while its target still holds the same text. */
export type Snapshot = { hook: string; cta: string; script: string; parts: string[] }

export const snapshotOf = (d: Draft): Snapshot => ({ hook: d.hook, cta: d.cta, script: d.script, parts: d.parts.map((p) => p.text) })

/** Whether the card has something to check. */
export const checkable = (d: Draft) => Boolean(d.hook.trim() || d.script.trim() || d.cta.trim() || d.parts.some((p) => p.text.trim()))

/** The customer chose a video without a call to action (Stage 2: the CTA suggestions). Read loosely: the field may not exist yet. */
export const noCtaChosen = (d: Draft) => Boolean((d as Draft & { noCta?: boolean }).noCta)

/** With a template that has answers, the parts ARE the script. */
export const onParts = (d: Draft) => Boolean(d.templateId && d.parts.some((p) => p.text.trim()))

export function targetText(d: Draft | Snapshot, t: Target): string {
  if (t.kind === 'hook') return d.hook
  if (t.kind === 'cta') return d.cta
  if (t.kind === 'script') return d.script
  const part = d.parts[t.index]
  return typeof part === 'string' ? part : (part?.text ?? '')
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

/** The fix's target still holds the text that the review saw. */
export const fixFresh = (d: Draft, f: Fix) => same(targetText(d, f.target), f.before)
/** The fix's text is on the card (approved). */
export const fixApplied = (d: Draft, f: Fix) => same(targetText(d, f.target), f.after)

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

export function localReview(d: Draft, flags: Record<number, PartFlag> = {}): Review {
  const strengths: Point[] = []
  const gaps: Point[] = []
  const fixes: Fix[] = []
  const withParts = onParts(d)
  const noCta = noCtaChosen(d)
  const body = withParts ? joinParts(d.parts) : d.script.trim()

  // The hook.
  const hook = d.hook.trim()
  const hookWords = wordCount(hook)
  if (!hook) gaps.push({ text: 'אין הוק. המשפט הראשון קובע אם עוצרים לצפות: כתבו אחד, או בחרו ממחסן ההוקים.', target: { kind: 'hook' } })
  else if (BRACKET.test(hook)) gaps.push({ text: 'בהוק נשאר מקום ריק להשלים. השלימו אותו במילים שלכם.', target: { kind: 'hook' } })
  else if (hookWords > 20) gaps.push({ text: `ההוק ארוך (${hookWords} מילים). הוק טוב נאמר בפחות מ-5 שניות: נסו לקצר ל-15 מילים לכל היותר.`, target: { kind: 'hook' } })
  else if (hookWords >= 3) strengths.push({ text: `יש הוק קצר וברור (${hookWords} מילים).`, target: { kind: 'hook' } })

  // The parts of the template.
  if (d.templateId && d.parts.length) {
    const states = d.parts.map((p: ContentPart, i) => partState(p, flags[i]))
    const done = states.filter((s) => s === 'done').length
    states.forEach((s, i) => {
      if (s === 'done') return
      const part = d.parts[i]!
      gaps.push({
        text: s === 'missing' ? `${STATE_LABEL.missing}: עוד אין תשובה ל„${part.title}”.` : `${STATE_LABEL.needs}: „${part.title}” קצר מדי או שנשאר בו חלק להשלים.`,
        target: { kind: 'part', index: i },
      })
    })
    if (done === d.parts.length) strengths.push({ text: `כל ${d.parts.length} החלקים של התבנית מלאים.` })
    else if (done > 0) strengths.push({ text: `${done} מתוך ${d.parts.length} חלקים כבר מלאים.` })
  } else if (BRACKET.test(d.script)) {
    gaps.push({ text: 'בתסריט נשארו סוגריים או קו ריק להשלים. כתבו במקומם פרט אמיתי, או מחקו.', target: { kind: 'script' } })
  }

  // The length, as it is said on camera (the hook, the body and the call to action).
  if (body) {
    const seconds = spokenSeconds([hook, body, noCta ? '' : d.cta].join(' '))
    const target: Target = withParts ? { kind: 'part', index: 0 } : { kind: 'script' }
    if (seconds < 20) gaps.push({ text: `קצר מאוד: בערך ${seconds} שניות. סרטון של 30 עד 90 שניות נותן מקום לערך אחד ברור.`, target: withParts ? undefined : target })
    else if (seconds > 90) gaps.push({ text: `ארוך: בערך ${seconds} שניות. מעל 90 שניות הרבה צופים עוזבים. נסו לוותר על משפט שחוזר על רעיון.`, target: withParts ? undefined : target })
    else if (seconds >= 30) strengths.push({ text: `האורך טוב: בערך ${seconds} שניות מול המצלמה.` })
  }

  // The hook said again at the start of the body (on camera it is then said twice).
  if (hook && body && hookWords >= 3) {
    const first = withParts ? sentences(d.parts.find((p) => p.text.trim())?.text ?? '', d.parts.findIndex((p) => p.text.trim()))[0] : sentences(d.script, -1)[0]
    if (first && first.key === norm(hook)) {
      const target: Target = first.part >= 0 ? { kind: 'part', index: first.part } : { kind: 'script' }
      const before = targetText(d, target)
      const after = withoutFirst(before, first.raw)
      gaps.push({ text: 'ההוק חוזר כמשפט הראשון של התסריט, ולכן בצילום הוא ייאמר פעמיים.', target })
      if (after) fixes.push({ id: `rule:hook-again:${targetKey(target)}`, target, title: 'בלי ההוק פעמיים', before, after, why: 'המשפט הראשון של התסריט הוא ההוק, שכבר נאמר בפתיחה.', ai: false })
    }
  }

  // Repeated sentences in the body.
  const list = withParts ? d.parts.flatMap((p, i) => sentences(p.text, i)) : sentences(d.script, -1)
  const seen = new Map<string, Sentence>()
  const reported = new Set<string>()
  for (const s of list) {
    if (s.key.split(' ').length < 4) continue
    const firstSeen = seen.get(s.key)
    if (!firstSeen) {
      seen.set(s.key, s)
      continue
    }
    if (reported.has(s.key)) continue
    reported.add(s.key)
    const target: Target = s.part >= 0 ? { kind: 'part', index: s.part } : { kind: 'script' }
    const before = targetText(d, target)
    const after = without(before, s.raw)
    gaps.push({ text: `המשפט „${short(s.raw)}” מופיע פעמיים.`, target })
    if (after && after !== before.trim() && !fixes.some((f) => targetKey(f.target) === targetKey(target)))
      fixes.push({ id: `rule:repeat:${targetKey(target)}`, target, title: 'בלי המשפט שחוזר', before, after, why: 'נשאר רק המופע הראשון של המשפט.', ai: false })
  }

  // The call to action.
  const cta = d.cta.trim()
  if (!noCta) {
    if (!cta) gaps.push({ text: 'אין קריאה לפעולה: מה הצופים עושים בסוף? אם הסרטון בלי קריאה לפעולה בכוונה, אפשר לדלג.', target: { kind: 'cta' } })
    else if (BRACKET.test(cta)) gaps.push({ text: 'בקריאה לפעולה נשאר מקום ריק להשלים.', target: { kind: 'cta' } })
    else if (wordCount(cta) > 25) gaps.push({ text: 'הקריאה לפעולה ארוכה. פעולה אחת קטנה וברורה עובדת יותר טוב.', target: { kind: 'cta' } })
    else strengths.push({ text: 'יש קריאה לפעולה אחת וברורה בסוף.', target: { kind: 'cta' } })
  }

  return { strengths, gaps, fixes, questions: [] }
}

// ---------- Joining the assistant's review ----------

const close = (a: string, b: string) => {
  const x = norm(a)
  const y = norm(b)
  return x === y || (x.length > 12 && y.includes(x)) || (y.length > 12 && x.includes(y))
}

function distinct(points: Point[]): Point[] {
  const out: Point[] = []
  for (const p of points) if (!out.some((o) => close(o.text, p.text))) out.push(p)
  return out
}

/** The server's answer (targets as names and part numbers from 1). */
export type AiReview = {
  strengths: string[]
  gaps: { target: 'hook' | 'part' | 'script' | 'cta'; part: number; text: string }[]
  fixes: { target: 'hook' | 'part' | 'script' | 'cta'; part: number; title: string; text: string; why: string }[]
  questions: string[]
}

const toTarget = (t: AiReview['gaps'][number]['target'], part: number): Target => (t === 'part' ? { kind: 'part', index: part - 1 } : { kind: t })

/** The rule checks and the assistant's review as one review; the assistant's fixes are against the words it saw (`seen`). */
export function joinReview(local: Review, ai: AiReview | null, seen: Snapshot): Review {
  if (!ai) return local
  const fixes = [...local.fixes]
  for (const [i, f] of ai.fixes.entries()) {
    const target = toTarget(f.target, f.part)
    const before = targetText(seen, target)
    if (same(before, f.text)) continue
    fixes.push({ id: `ai:${i}:${targetKey(target)}`, target, title: f.title, before, after: f.text, why: f.why, ai: true })
  }
  return {
    strengths: distinct([...local.strengths, ...ai.strengths.map((text) => ({ text, ai: true }))]),
    gaps: distinct([...local.gaps, ...ai.gaps.map((g) => ({ text: g.text, target: toTarget(g.target, g.part), ai: true }))]),
    fixes,
    questions: ai.questions,
  }
}
