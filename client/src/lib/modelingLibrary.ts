import type { ModelingStatus, VideoType, VisualConcept } from './modeling'

// The modeling library and the monthly limit (Stage 3): the types of /api/me/modeling-library and
// /api/me/modeling-usage, and the words of the limit.

export type ModelingUsage = { month: string; used: number; limit: number; left: number; resetsOn: string }

export type LibraryItem = {
  id: string
  status: ModelingStatus
  title: string
  topic: string
  source: 'video' | 'text'
  type: VideoType | null
  visual: VisualConcept | null
  summary: string
  hook: string
  /** The content card made from it; null when there is none (or it was deleted). */
  contentId: string | null
  saved: boolean
  favorite: boolean
  seconds: number
  createdAt: string
}

export type LibraryState = 'all' | 'open' | 'saved' | 'failed' | 'running'
export type LibraryPeriod = 'all' | 'week' | 'month' | 'quarter'

export type LibraryPage = {
  items: LibraryItem[]
  more: boolean
  found: number
  counts: { all: number; saved: number; open: number; favorites: number }
  usage: ModelingUsage
  ai: boolean
}

const resetDay = new Intl.DateTimeFormat('he-IL', { day: 'numeric', month: 'long', timeZone: 'UTC' })

/** "1 בינואר": the day the monthly limit starts again. */
export const resetLabel = (usage: ModelingUsage) => resetDay.format(new Date(`${usage.resetsOn}T00:00:00Z`))

/** The one line the customer reads about the monthly limit. */
export function usageLine(usage: ModelingUsage): string {
  if (usage.limit <= 0) return 'מידול התוכן סגור בחשבון שלכם כרגע'
  if (usage.left <= 0) return 'השתמשתם בכל הניתוחים של החודש'
  return usage.left === 1 ? 'נשאר לכם ניתוח אחד החודש' : `נשארו לכם ${usage.left} ניתוחים החודש`
}
