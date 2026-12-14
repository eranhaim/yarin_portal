import type { IconName } from '../components/Icon'
import { dayLabel, daysBetween } from './business'
import type { ContentFormat, ContentItem, ContentPlatform, ContentStage, ContentStat } from './types'

// Labels and day helpers of the customer's content board (PDF task 15).

export const CONTENT_STAGES: ContentStage[] = ['idea', 'script', 'shoot', 'edit', 'published']
export const CONTENT_OPEN: ContentStage[] = ['script', 'shoot', 'edit']

/** One item's stage: "רעיון", "תסריט"... */
export const CONTENT_STAGE_LABEL: Record<ContentStage, string> = {
  idea: 'רעיון',
  script: 'תסריט',
  shoot: 'לצילום',
  edit: 'בעריכה',
  published: 'פורסם',
}

/** The head of a board column. */
export const CONTENT_COLUMN_LABEL: Record<ContentStage, string> = {
  idea: 'רעיונות',
  script: 'תסריטים',
  shoot: 'לצילום',
  edit: 'בעריכה',
  published: 'פורסמו',
}

/** A stage never shows by its color alone. */
export const CONTENT_STAGE_ICON: Record<ContentStage, IconName> = {
  idea: 'bulb',
  script: 'edit',
  shoot: 'video',
  edit: 'scissors',
  published: 'megaphone',
}

/** The button that moves an item one step on: the next stage and the words on the button. */
export const CONTENT_NEXT: Record<Exclude<ContentStage, 'published'>, { stage: ContentStage; label: string }> = {
  idea: { stage: 'script', label: 'לכתוב תסריט' },
  script: { stage: 'shoot', label: 'מוכן לצילום' },
  shoot: { stage: 'edit', label: 'צולם' },
  edit: { stage: 'published', label: 'פורסם' },
}

export const CONTENT_FORMATS: ContentFormat[] = ['reel', 'story', 'post', 'carousel', 'video', 'live', 'other']

export const CONTENT_FORMAT_LABEL: Record<ContentFormat, string> = {
  reel: 'רילס',
  story: 'סטורי',
  post: 'פוסט',
  carousel: 'קרוסלה',
  video: 'סרטון ארוך',
  live: 'לייב',
  other: 'אחר',
}

export const CONTENT_PLATFORMS: ContentPlatform[] = ['instagram', 'tiktok', 'facebook', 'youtube', 'linkedin', 'other']

export const CONTENT_PLATFORM_LABEL: Record<ContentPlatform, string> = {
  instagram: 'אינסטגרם',
  tiktok: 'טיקטוק',
  facebook: 'פייסבוק',
  youtube: 'יוטיוב',
  linkedin: 'לינקדאין',
  other: 'אחר',
}

export const CONTENT_STATS: ContentStat[] = ['views', 'likes', 'comments', 'saves', 'shares', 'follows', 'leads']

export const CONTENT_STAT_LABEL: Record<ContentStat, string> = {
  views: 'צפיות',
  likes: 'לייקים',
  comments: 'תגובות',
  saves: 'שמירות',
  shares: 'שיתופים',
  follows: 'עוקבים חדשים',
  leads: 'פניות',
}

/** "2026-12-07" plus some days (negative goes back). */
export function addDays(day: string, days: number): string {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number]
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10)
}

/** The Israel day ("YYYY-MM-DD") of a moment, such as a `createdAt`. */
export const israelDayOf = (iso: string) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso))

/** 0 for Sunday ... 6 for Saturday. */
export function weekDay(day: string): number {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number]
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay()
}

/** The days of a month's calendar ("YYYY-MM"): whole weeks from Sunday to Saturday. */
export function monthGrid(month: string): string[] {
  const first = `${month}-01`
  const start = addDays(first, -weekDay(first))
  const days: string[] = []
  for (let day = start; days.length < 42; day = addDays(day, 1)) {
    if (days.length % 7 === 0 && days.length > 0 && day.slice(0, 7) !== month) break
    days.push(day)
  }
  return days
}

/** "היום", "מחר", "אתמול" or the day. */
export function nearDay(day: string, today: string): string {
  const diff = daysBetween(today, day)
  return diff === 0 ? 'היום' : diff === 1 ? 'מחר' : diff === -1 ? 'אתמול' : dayLabel(day)
}

export const WEEK_DAYS = ['א׳', 'ב׳', 'ג׳', 'ד׳', 'ה׳', 'ו׳', 'ש׳']

/** A planned item that should be out by now. */
export const isLate = (item: ContentItem, today: string) => item.stage !== 'published' && item.publishOn !== null && item.publishOn < today

/** Does the item match the search text? Title, hook, script and notes. */
export function matchesContent(item: ContentItem, query: string): boolean {
  const q = query.trim().toLowerCase()
  if (!q) return true
  return [item.title, item.hook, item.script, item.cta, item.notes].some((text) => text.toLowerCase().includes(q))
}

/** A short count: 950, 12.4K, 1.2M. Exact numbers stay in the post's card. */
/** "פנייה אחת" or "N פניות". */
export function leadsText(n: number): string {
  return n === 1 ? 'פנייה אחת' : `${n.toLocaleString('he-IL')} פניות`
}

export function shortCount(value: number): string {
  if (value < 10_000) return value.toLocaleString('he-IL')
  if (value < 1_000_000) return `${(value / 1000).toLocaleString('he-IL', { maximumFractionDigits: value < 100_000 ? 1 : 0 })}K`
  return `${(value / 1_000_000).toLocaleString('he-IL', { maximumFractionDigits: 1 })}M`
}
