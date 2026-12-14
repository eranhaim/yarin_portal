import { api } from './api'
import { shortCount } from './content'
import type { ContentStat, StatOrigin } from './types'

// "What works for me" (learning from content performance): the types of the server's counted comparison
// (server: content/performanceRules.ts), how its numbers are shown, and the customer's data, loaded once.

export type PerfMetric = 'views' | 'saves' | 'shares' | 'comments' | 'likes' | 'follows' | 'inquiries' | 'deals'
export type PerfDimension = 'videoType' | 'hookFamily' | 'template' | 'visual' | 'concept' | 'format'

export type PerfPost = {
  id: string
  title: string
  hook: string
  publishOn: string
  link: string
  groups: Partial<Record<PerfDimension, { id: string; title: string }>>
  stats: Record<ContentStat, number | null>
  from: Record<ContentStat, StatOrigin | null>
  /** From the CRM: the leads that the customer linked to this post, how many closed, and their value. */
  crm: { leads: number; won: number; value: number }
}

export type PerfGroup = {
  id: string
  title: string
  posts: number
  measured: number
  enough: boolean
  values: Partial<Record<PerfMetric, { value: number; n: number }>>
}

export type PerfFinding = {
  id: string
  dimension: PerfDimension
  groupId: string
  title: string
  metric: PerfMetric
  kind: 'better' | 'weaker'
  value: number
  rest: number
  /** How many times more than the rest; null = the rest has none. */
  ratio: number | null
  posts: number
  others: number
  strength: 'early' | 'solid'
  text: string
  /** Other choices that hold exactly the same posts: the numbers cannot tell which of them makes the difference. */
  same: { dimension: PerfDimension; groupId: string; title: string }[]
}

export type PerfInsight = {
  published: number
  measured: number
  missing: number
  enough: boolean
  need: number
  totals: { views: number; inquiries: number; deals: number; dealValue: number; manual: number; auto: number }
  dimensions: { key: PerfDimension; label: string; tagged: number; groups: PerfGroup[] }[]
  findings: PerfFinding[]
  weaker: PerfFinding[]
  untagged: number
  rules: { minMeasured: number; minGroup: number; solid: number }
}

export type PerfSummary = {
  headline: string
  working: string[]
  next: { title: string; why: string }[]
  watch: string
  at: string
  measured: number
  /** Written from the numbers as they are now. */
  fresh: boolean
}

export type PerformanceData = { insight: PerfInsight; posts: PerfPost[]; summary: PerfSummary | null; ai: { works: boolean } }
export type AdminPerformanceData = Omit<PerformanceData, 'ai'> & { ai: { runs: number; costUsd: number; lastAt: string | null } }

export const PERF_METRICS: PerfMetric[] = ['views', 'saves', 'shares', 'comments', 'likes', 'follows', 'inquiries', 'deals']

/** The name of a number, and how the number of a group is read. */
export const METRIC_LABEL: Record<PerfMetric, string> = {
  views: 'צפיות',
  saves: 'שמירות',
  shares: 'שיתופים',
  comments: 'תגובות',
  likes: 'לייקים',
  follows: 'עוקבים חדשים',
  inquiries: 'פניות',
  deals: 'עסקאות',
}

export const METRIC_UNIT: Record<PerfMetric, string> = {
  views: 'צפיות לסרטון (חציון)',
  saves: 'שמירות לכל 1,000 צפיות (חציון)',
  shares: 'שיתופים לכל 1,000 צפיות (חציון)',
  comments: 'תגובות לכל 1,000 צפיות (חציון)',
  likes: 'לייקים לכל 1,000 צפיות (חציון)',
  follows: 'עוקבים חדשים לכל 1,000 צפיות (חציון)',
  inquiries: 'פניות לסרטון (ממוצע)',
  deals: 'עסקאות לסרטון (ממוצע)',
}

/** The number of a group as the screens show it. */
export function metricValue(metric: PerfMetric, value: number): string {
  if (metric === 'views') return shortCount(Math.round(value))
  return value.toLocaleString('he-IL', { maximumFractionDigits: metric === 'inquiries' || metric === 'deals' ? 2 : value < 10 ? 1 : 0 })
}

/** "סרטון אחד" or "N סרטונים". */
export const videosText = (n: number) => (n === 1 ? 'סרטון אחד' : `${n.toLocaleString('he-IL')} סרטונים`)

export const DIMENSION_LABEL: Record<PerfDimension, string> = {
  videoType: 'סוג סרטון',
  hookFamily: 'משפחת הוק',
  template: 'תבנית כתיבה',
  visual: 'קונספט ויזואלי',
  concept: 'קונספט אסטרטגי',
  format: 'פורמט',
}

export const STRENGTH_LABEL: Record<PerfFinding['strength'], string> = { early: 'כיוון ראשוני', solid: 'מבוסס' }

// ---------- The logged-in customer's data ----------

let cache: { at: number; data: Promise<PerformanceData> } | null = null
const FRESH_MS = 60_000

/** The comparison as it was read in the last minute (the notes on a card read it; one request for all of them). */
export function loadPerformance(): Promise<PerformanceData> {
  if (cache && Date.now() - cache.at < FRESH_MS) return cache.data
  return reloadPerformance()
}

export function reloadPerformance(): Promise<PerformanceData> {
  const data = api<PerformanceData>('/me/content/performance')
  const entry = { at: Date.now(), data }
  cache = entry
  data.catch(() => {
    if (cache === entry) cache = null
  })
  return data
}

/** The customer's posts changed: the next read asks the server again. */
export function invalidatePerformance(): void {
  cache = null
}
