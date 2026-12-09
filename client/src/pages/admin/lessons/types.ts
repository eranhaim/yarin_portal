import type { IconName } from '../../../components/Icon'
import type { WorksheetField } from '../../../lib/types'

// "חומרי השיעורים": what each lesson has and misses (server: knowledge/materials.ts).

export const MATERIAL_KEYS = ['video', 'slides', 'doc', 'worksheet', 'summary', 'transcript', 'method', 'standard', 'source', 'card'] as const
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

export type CardExample = { text: string; why: string }
export type CardContent = {
  goal: string
  principles: string[]
  methods: string[]
  templates: string[]
  goodExamples: CardExample[]
  badExamples: CardExample[]
  mistakes: string[]
  applyTasks: string[]
  questions: string[]
  approval: string[]
  needs: string[]
  facts: string[]
  forTeacher: string
  forExaminer: string
  forAdi: string
}
export const CARD_LIST_KEYS = ['principles', 'methods', 'templates', 'mistakes', 'applyTasks', 'questions', 'approval', 'needs'] as const
export const CARD_TEXT_KEYS = ['goal', 'forTeacher', 'forExaminer', 'forAdi'] as const
export const CARD_EXAMPLE_KEYS = ['goodExamples', 'badExamples'] as const
export type CardListKey = (typeof CARD_LIST_KEYS)[number]
export type CardTextKey = (typeof CARD_TEXT_KEYS)[number]
export type CardExampleKey = (typeof CARD_EXAMPLE_KEYS)[number]
export type CardPartKey = CardListKey | CardTextKey | CardExampleKey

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
export type CardReply = { card: CardView; sources: CardSources; lesson: LessonAudit; coaches: { key: string; title: string }[]; maxForAdi: number; ai: boolean }

/** The card as the server stores it: trimmed, with no empty lines and no empty examples. */
export function cleanCard(c: CardContent): CardContent {
  const out = { ...c }
  for (const k of CARD_TEXT_KEYS) out[k] = c[k].trim()
  for (const k of CARD_LIST_KEYS) out[k] = c[k].map((x) => x.trim()).filter(Boolean)
  for (const k of CARD_EXAMPLE_KEYS) out[k] = c[k].map((x) => ({ text: x.text.trim(), why: x.why.trim() })).filter((x) => x.text)
  out.facts = c.facts.map((x) => x.trim()).filter(Boolean)
  return out
}

export function sameCard(a: CardContent, b: CardContent): boolean {
  const x = cleanCard(a)
  const y = cleanCard(b)
  return (
    CARD_TEXT_KEYS.every((k) => x[k] === y[k]) &&
    [...CARD_LIST_KEYS, 'facts' as const].every((k) => x[k].length === y[k].length && x[k].every((v, i) => v === y[k][i])) &&
    CARD_EXAMPLE_KEYS.every((k) => x[k].length === y[k].length && x[k].every((v, i) => v.text === y[k][i].text && v.why === y[k][i].why))
  )
}

export const partFilled = (c: CardContent, k: CardPartKey) => {
  const v = c[k]
  return typeof v === 'string' ? v.trim().length > 0 : v.some((x) => (typeof x === 'string' ? x.trim() : x.text.trim()))
}
