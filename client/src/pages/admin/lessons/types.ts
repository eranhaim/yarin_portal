import type { IconName } from '../../../components/Icon'
import type { WorksheetField } from '../../../lib/types'

// "חומרי השיעורים": what each lesson has and misses (server: knowledge/materials.ts).

export const MATERIAL_KEYS = ['video', 'slides', 'doc', 'worksheet', 'summary', 'transcript', 'method', 'standard', 'source', 'card', 'bar'] as const
export type MaterialKey = (typeof MATERIAL_KEYS)[number]
export type MaterialState = 'ok' | 'warn' | 'missing' | 'na' | 'unchecked'
export type MaterialItem = { state: MaterialState; note: string }

export type SourceView = { state: 'ok' | 'private' | 'mismatch' | 'error'; title: string; match: number; words: number; error: string; checkedAt: string }
export type GapKind = 'question' | 'template' | 'example' | 'explanation' | 'method' | 'mistake' | 'task' | 'criterion'
export type GapView = { id: string; kind: GapKind; title: string; quote: string; suggestion: string; field: WorksheetField | null; status: 'open' | 'added' | 'ignored' }
export type CompareView = { at: string; by: string; coverage: number; summary: string; open: number; gaps: GapView[] }

export type LessonAudit = {
  planId: string
  taskId: string
  chapterId: string
  chapter: string
  level: number
  index: number
  title: string
  practice: string
  handIn: string
  docUrl: string
  videos: number
  files: number
  fields: number
  items: Record<MaterialKey, MaterialItem>
  done: number
  total: number
  source: SourceView | null
  compare: Omit<CompareView, 'gaps'> | null
}

export type PlanOption = { id: string; title: string; lessons: number; customers: number }

/** Short labels for the columns, and what each material is for (the hint under the label). */
export const MATERIALS: Record<MaterialKey, { label: string; short: string; icon: IconName; hint: string }> = {
  video: { label: 'סרטון השיעור', short: 'סרטון', icon: 'video', hint: 'הלקוחות צופים בו בשלב הראשון.' },
  slides: { label: 'מצגת', short: 'מצגת', icon: 'layers', hint: 'קובץ להורדה, או טקסט המצגת שהבוט לומד ממנו.' },
  doc: { label: 'מסמך בגוגל דוקס', short: 'דוקס', icon: 'file', hint: 'הלקוחות מקבלים עותק אישי שלו. פתוח לצפייה, ובשם של השיעור.' },
  worksheet: { label: 'מסך עבודה בפורטל', short: 'מסך עבודה', icon: 'edit', hint: 'השאלות שהלקוחות ממלאים בפורטל.' },
  summary: { label: 'השיעור בקצרה', short: 'בקצרה', icon: 'list', hint: 'הסיכום והנקודות העיקריות שהלקוחות רואים.' },
  transcript: { label: 'תמלול', short: 'תמלול', icon: 'captions', hint: 'כתוביות לסרטון, וממנו הבוט כותב את הסיכום.' },
  method: { label: 'מה השיעור מלמד', short: 'שיטה', icon: 'brain', hint: 'המאמנים, הבוחן ועדי לומדים מכאן.' },
  standard: { label: 'תקן בדיקה', short: 'תקן', icon: 'shield', hint: 'איך הבוחן בודק את העבודה של השיעור.' },
  source: { label: 'השוואה למסמך המקורי', short: 'השוואה', icon: 'search', hint: 'האם כל השאלות, התבניות והדוגמאות מהמסמך נמצאות בפורטל.' },
  card: { label: 'כרטיס ידע', short: 'כרטיס', icon: 'cards', hint: 'מה השיעור מלמד, בחלקים שהצוות עורך. ה-AI קורא רק כרטיס שפורסם.' },
  bar: { label: 'רף בדיקה ודוגמאות', short: 'רף', icon: 'target', hint: 'קריטריונים, ותשובות לדוגמה בשלוש רמות. הבוחן והמאמנים קוראים רק רף שאושר.' },
}

export const STATE_LABEL: Record<MaterialState, string> = { ok: 'יש', warn: 'לבדוק', missing: 'חסר', na: 'לא צריך', unchecked: 'לא נבדק' }

export const STATE_ICON: Record<MaterialState, IconName> = { ok: 'check', warn: 'alert', missing: 'x', na: 'eyeOff', unchecked: 'clock' }

export const GAP_LABEL: Record<GapKind, string> = {
  question: 'שאלה',
  template: 'תבנית',
  example: 'דוגמה',
  explanation: 'הסבר',
  method: 'שיטה',
  mistake: 'טעות נפוצה',
  task: 'משימת יישום',
  criterion: 'קריטריון',
}

/** A lesson needs care when one of its materials is missing or should be checked. */
export const needsCare = (l: LessonAudit) => Object.values(l.items).some((i) => i.state === 'missing' || i.state === 'warn')

// ---------- The knowledge card of a lesson (server: knowledge/cards.ts) ----------

export type CardContent = {
  goal: string
  principles: string[]
  methods: string[]
  templates: string[]
  mistakes: string[]
  applyTasks: string[]
  questions: string[]
  needs: string[]
  facts: string[]
  forTeacher: string
  forExaminer: string
  forAdi: string
}
export const CARD_LIST_KEYS = ['principles', 'methods', 'templates', 'mistakes', 'applyTasks', 'questions', 'needs'] as const
export const CARD_TEXT_KEYS = ['goal', 'forTeacher', 'forExaminer', 'forAdi'] as const
export type CardListKey = (typeof CARD_LIST_KEYS)[number]
export type CardTextKey = (typeof CARD_TEXT_KEYS)[number]
export type CardPartKey = CardListKey | CardTextKey

export type CardVersion = { version: number; hash: string; at: string; by: string; note: string; untested: boolean }
export type CardTestView = {
  id: string
  at: string
  by: string
  hash: string
  kind: 'review' | 'coach'
  sample: string
  input: string
  expectPass: boolean | null
  score: number | null
  passScore: number | null
  verdict: string
  summary: string
  improvements: string[]
  reply: string
  /** The checking bar that the examiner read ('' when none), and the set of the sample answer. */
  barHash: string
  set: number | null
  asExpected: boolean | null
}
export type CardView = {
  draft: CardContent
  hash: string
  draftAt: string | null
  draftBy: string
  aiAt: string | null
  published: (CardVersion & { content: CardContent }) | null
  changed: boolean
  tested: boolean
  versions: CardVersion[]
  tests: CardTestView[]
}
export type CardSources = {
  transcriptLines: number
  slidesWords: number
  methodWords: number
  reviewWords: number
  summary: string
  source: { title: string; state: SourceView['state']; words: number } | null
  planId: string
}
export type CardReply = { card: CardView; bar: BarItem; sources: CardSources; lesson: LessonAudit; coaches: { key: string; title: string }[]; maxForAdi: number; ai: boolean }

/** The card as the server stores it: trimmed, with no empty lines. */
export function cleanCard(c: CardContent): CardContent {
  const out = { ...c }
  for (const k of CARD_TEXT_KEYS) out[k] = c[k].trim()
  for (const k of CARD_LIST_KEYS) out[k] = c[k].map((x) => x.trim()).filter(Boolean)
  out.facts = c.facts.map((x) => x.trim()).filter(Boolean)
  return out
}

export function sameCard(a: CardContent, b: CardContent): boolean {
  const x = cleanCard(a)
  const y = cleanCard(b)
  return (
    CARD_TEXT_KEYS.every((k) => x[k] === y[k]) &&
    [...CARD_LIST_KEYS, 'facts' as const].every((k) => x[k].length === y[k].length && x[k].every((v, i) => v === y[k][i]))
  )
}

export const partFilled = (c: CardContent, k: CardPartKey) => {
  const v = c[k]
  return typeof v === 'string' ? v.trim().length > 0 : v.some((x) => x.trim())
}

// ---------- The checking bar of a task (server: knowledge/bars.ts) ----------

export const BAR_LEVEL_KEYS = ['excellent', 'partial', 'weak'] as const
export type BarLevelKey = (typeof BAR_LEVEL_KEYS)[number]
export type BarLevel = { text: string; why: string; feedback: string }
export type BarSet = { id: string; question: string; business: string } & Record<BarLevelKey, BarLevel>
export type BarContent = { criteria: string[]; sets: BarSet[] }
export type BarStatus = 'none' | 'draft' | 'changed' | 'approved'
export type BarVersion = { version: number; hash: string; at: string; by: string }
export type BarView = {
  draft: BarContent
  hash: string
  status: BarStatus
  at: string | null
  by: string
  aiAt: string | null
  aiUntouched: boolean
  approved: (BarVersion & { content: BarContent }) | null
  versions: BarVersion[]
  problems: string[]
}
export type BarItem = BarView & { state: MaterialItem; tests: CardTestView[] }

export const MAX_BAR_SETS = 4
export const MAX_BAR_CRITERIA = 12

/** Each level: its name, what the examiner should do with it, and its colour. */
export const BAR_LEVELS: Record<BarLevelKey, { label: string; short: string; expect: string; hint: string; icon: IconName }> = {
  excellent: { label: 'תשובה מצוינת', short: 'מצוינת', expect: 'צריכה לעבור', hint: 'עומדת ברף: ספציפית, מבינה את השיעור, ואפשר להשתמש בה בעסק כמו שהיא.', icon: 'star' },
  partial: { label: 'תשובה חלקית', short: 'חלקית', expect: 'צריכה לחזור לשיפור', hint: 'בכיוון הנכון, אבל חסר בה מה שהופך אותה לשימושית.', icon: 'alert' },
  weak: { label: 'תשובה חלשה', short: 'חלשה', expect: 'לא מאפשרת להתקדם', hint: 'כללית, מתאימה לכל עסק, או מפספסת את הנקודה של השיעור.', icon: 'x' },
}

export const BAR_STATUS: Record<BarStatus, { label: string; chip: string }> = {
  none: { label: 'אין רף', chip: 'chip--danger' },
  draft: { label: 'מחכה לאישור', chip: 'chip--warn' },
  changed: { label: 'שינויים מחכים לאישור', chip: 'chip--warn' },
  approved: { label: 'מאושר', chip: 'chip--success' },
}

export const emptyLevel = (): BarLevel => ({ text: '', why: '', feedback: '' })
export const newBarSet = (): BarSet => ({ id: Math.random().toString(36).slice(2, 10), question: '', business: '', excellent: emptyLevel(), partial: emptyLevel(), weak: emptyLevel() })

const levelEmpty = (l: BarLevel) => !l.text && !l.why && !l.feedback

/** The bar as the server stores it: trimmed, with no empty criteria and no empty sets. */
export function cleanBar(b: BarContent): BarContent {
  const level = (l: BarLevel): BarLevel => ({ text: l.text.trim(), why: l.why.trim(), feedback: l.feedback.trim() })
  return {
    criteria: b.criteria.map((x) => x.trim()).filter(Boolean),
    sets: b.sets
      .map((s) => ({ id: s.id, question: s.question.trim(), business: s.business.trim(), excellent: level(s.excellent), partial: level(s.partial), weak: level(s.weak) }))
      .filter((s) => s.question || BAR_LEVEL_KEYS.some((k) => !levelEmpty(s[k]))),
  }
}

export function sameBar(a: BarContent, b: BarContent): boolean {
  const x = cleanBar(a)
  const y = cleanBar(b)
  const sameLevel = (p: BarLevel, q: BarLevel) => p.text === q.text && p.why === q.why && p.feedback === q.feedback
  return (
    x.criteria.length === y.criteria.length &&
    x.criteria.every((c, i) => c === y.criteria[i]) &&
    x.sets.length === y.sets.length &&
    x.sets.every((s, i) => s.question === y.sets[i].question && s.business === y.sets[i].business && BAR_LEVEL_KEYS.every((k) => sameLevel(s[k], y.sets[i][k])))
  )
}

export type BarJob = {
  running: boolean
  stopping: boolean
  total: number
  done: number
  written: number
  skipped: number
  failed: { taskId: string; title: string; error: string }[]
  startedAt: string
  finishedAt: string | null
  by: string
}
export type BarCounts = { total: number; draft: number; changed: number; approved: number; toWrite: number; noMaterial: number }
export type RulesVersion = { version: number; at: string; by: string }
export type RulesView = { draft: string; draftAt: string | null; draftBy: string; suggested: boolean; approved: (RulesVersion & { text: string }) | null; changed: boolean; versions: RulesVersion[] }
export type BarTask = { taskId: string; chapterId: string; chapter: string; level: number; index: number; title: string; handIn: string; fields: number; bar: BarItem }
export type BarsReply = { plan: { id: string; title: string }; tasks: BarTask[]; counts: BarCounts; job: BarJob | null; rules: RulesView; ai: boolean }
