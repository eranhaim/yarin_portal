import type { IconName } from '../../../components/Icon'
import type { WorksheetField } from '../../../lib/types'

// "חומרי השיעורים": what each lesson has and misses (server: knowledge/materials.ts).

export const MATERIAL_KEYS = ['video', 'slides', 'doc', 'worksheet', 'summary', 'transcript', 'method', 'standard', 'source'] as const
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
