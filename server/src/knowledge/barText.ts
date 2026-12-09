import { createHash } from 'node:crypto'
import { z } from 'zod'
import { BAR_LEVELS, type BarLevelKey } from '../models/LessonCard.ts'
import { bullets, strings } from './cardText.ts'

// The checking bar of a task as data and as text for the AI parts (Yarin, Dec 2026, on item 18): the criteria that
// the examiner must check, and sample answers at three levels, each with why it got that level and the feedback
// that the participant gets. No AI and no database here (see knowledge/bars.ts), so ai/knowledge.ts can read it.

export type BarLevel = { text: string; why: string; feedback: string }
export type BarSet = { id: string; question: string; business: string } & Record<BarLevelKey, BarLevel>
export type BarContent = { criteria: string[]; sets: BarSet[] }

export const MAX_SETS = 4
export const MAX_CRITERIA = 12

const level = z.object({
  text: z.string().trim().max(3000).default(''),
  why: z.string().trim().max(800).default(''),
  feedback: z.string().trim().max(1500).default(''),
})
const emptyLevel = (): BarLevel => ({ text: '', why: '', feedback: '' })
const set = z.object({
  id: z.string().trim().max(40).default(''),
  question: z.string().trim().max(600).default(''),
  business: z.string().trim().max(120).default(''),
  excellent: level.default(emptyLevel),
  partial: level.default(emptyLevel),
  weak: level.default(emptyLevel),
})
export const barContentBody = z.object({
  criteria: z.array(z.string().trim().max(600)).max(MAX_CRITERIA).default([]),
  sets: z.array(set).max(MAX_SETS).default([]),
})

export const emptyBar = (): BarContent => ({ criteria: [], sets: [] })

/** A stored bar (or anything like it) as clean content: no empty lines, no empty sets, an id for every set. */
export function cleanBar(raw: unknown): BarContent {
  const r = (raw ?? {}) as Record<string, unknown>
  const str = (v: unknown) => String(v ?? '').trim()
  const lvl = (v: unknown): BarLevel => {
    const x = (v ?? {}) as Record<string, unknown>
    return { text: str(x.text), why: str(x.why), feedback: str(x.feedback) }
  }
  const used = new Set<string>()
  const sets: BarSet[] = []
  for (const [i, s] of (Array.isArray(r.sets) ? r.sets : []).entries()) {
    const x = (s ?? {}) as Record<string, unknown>
    const out: BarSet = { id: str(x.id), question: str(x.question), business: str(x.business), excellent: lvl(x.excellent), partial: lvl(x.partial), weak: lvl(x.weak) }
    if (!out.question && BAR_LEVELS.every((k) => !out[k].text && !out[k].why && !out[k].feedback)) continue
    if (!out.id || used.has(out.id)) out.id = `set${i + 1}`
    while (used.has(out.id)) out.id = `${out.id}x`
    used.add(out.id)
    sets.push(out)
  }
  return { criteria: strings(r.criteria), sets }
}

export const barHash = (b: BarContent) => createHash('sha256').update(JSON.stringify(cleanBar(b))).digest('hex').slice(0, 12)
export const barIsEmpty = (b: BarContent) => b.criteria.length === 0 && b.sets.length === 0

/** What stops an approval: an empty bar, or a set without the answer of one of its levels. */
export function barProblems(b: BarContent): string[] {
  if (barIsEmpty(b)) return ['הרף ריק. כתבו קריטריונים ודוגמאות קודם.']
  const out: string[] = []
  const names: Record<BarLevelKey, string> = { excellent: 'מצוינת', partial: 'חלקית', weak: 'חלשה' }
  b.sets.forEach((s, i) => {
    const missing = BAR_LEVELS.filter((k) => !s[k].text).map((k) => names[k])
    if (missing.length) out.push(`בדוגמה ${i + 1} חסרה תשובה ${missing.join(', ')}.`)
  })
  return out
}

// ---------- The bar as text, for each AI part ----------

const LEVEL_EN: Record<BarLevelKey, string> = {
  excellent: 'Excellent (meets the bar: it passes)',
  partial: 'Partial (on the way, but needs improvement before it passes)',
  weak: 'Weak (does not allow moving on)',
}

const cut = (text: string, n: number) => (text.length > n ? `${text.slice(0, n - 1)}…` : text)

/** For the examiner and the draft of the team's check: the criteria, and every sample with why and its feedback. */
export function barStandardText(b: BarContent): string {
  if (barIsEmpty(b)) return ''
  const sets = b.sets.map((s, i) => {
    const head = `Sample ${i + 1}${s.question ? `: the question "${s.question}"` : ''}${s.business ? ` (an invented business: ${s.business})` : ''}`
    const levels = BAR_LEVELS.filter((k) => s[k].text).map((k) =>
      [`${LEVEL_EN[k]}:`, `<sample>${s[k].text}</sample>`, s[k].why ? `Why this level: ${s[k].why}` : '', s[k].feedback ? `The feedback that the participant gets: ${s[k].feedback}` : ''].filter(Boolean).join('\n'),
    )
    return [head, ...levels].join('\n')
  })
  return [
    '### The checking bar of this task (approved by Yarin and Oran)',
    bullets('What to check in every work of this task', b.criteria),
    sets.length ? `Sample answers at three levels, with the feedback each one gets. They show the bar and the tone of the feedback in other businesses than the participant's.\n\n${sets.join('\n\n')}` : '',
  ]
    .filter(Boolean)
    .join('\n\n')
}

/** For the coaches: short, because their knowledge holds every lesson. The criteria and the excellent and weak samples. */
export function barCoachText(b: BarContent): string {
  if (barIsEmpty(b)) return ''
  const sets = b.sets.slice(0, 2).map((s) =>
    [
      `- ${s.question || 'A sample answer'}${s.business ? ` (${s.business})` : ''}`,
      s.excellent.text ? `  Excellent: ${cut(s.excellent.text, 500)}${s.excellent.why ? ` — why: ${cut(s.excellent.why, 250)}` : ''}` : '',
      s.weak.text ? `  Weak: ${cut(s.weak.text, 250)}${s.weak.why ? ` — why: ${cut(s.weak.why, 250)}` : ''}` : '',
    ]
      .filter(Boolean)
      .join('\n'),
  )
  return cut(['### The checking bar of this lesson (approved by Yarin and Oran)', bullets('What a good work of this lesson has', b.criteria), sets.length ? `Sample answers:\n${sets.join('\n')}` : ''].filter(Boolean).join('\n\n'), 2400)
}

// ---------- The checking rules of the whole program ----------

/** The program's rules for every check, as text for the examiner and the draft of the team's check. */
export const rulesText = (text: string) => (text.trim() ? `### How the program checks every work (approved by Yarin and Oran)\n${text.trim()}` : '')

/**
 * A first suggestion for the program's checking rules, from Yarin's message of Dec 2026. The team reads it, edits
 * it and approves it; the AI reads only an approved text.
 */
export const SUGGESTED_RULES = [
  '- בודקים את איכות החשיבה, את רמת ההבנה, כמה התשובה ספציפית, והאם אפשר להשתמש בה בעסק. לא בודקים את כמות הטקסט: תשובה קצרה וממוקדת יכולה לעבור, ותשובה ארוכה וכללית חוזרת.',
  '- לא דורשים מהלקוח להמציא מידע או ניסיון שאין לו.',
  '- אצל מתחיל מבדילים בין שני מצבים. מידע שחסר כי עוד אין ניסיון: לא מורידים עליו. מסבירים איך משיגים אותו (למשל שיחת מחקר או שאלה ללקוח), ומבקשים לכתוב מה כן ידוע היום. תשובה שטחית ממאמץ נמוך: מחזירים עם שאלה או שתיים ממוקדות.',
  '- תשובה שמבוססת על שיחות, לקוחות או מספרים אמיתיים חזקה יותר מתשובה שמבוססת על הנחות. כשהתשובה היא הנחה, אומרים את זה ומכוונים לבדוק אותה.',
  '- המשוב אומר מה טוב, מה חסר ומה הצעד הבא, במילים פשוטות. עד שלושה דברים לשפר, לא רשימה ארוכה.',
  '- המטרה היא לא שהלקוח יעבור שיעורים, אלא שכל שיעור יבנה חלק אמיתי בעסק שלו.',
].join('\n')
