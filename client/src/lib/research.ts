// "אווטאר ומחקר" (Yarin's list of 12/10, items 3 and 4): the types of /api/me/research and the Hebrew names.

export const RESEARCH_CATEGORIES = ['pains', 'situations', 'limiting', 'mistakes', 'bridges', 'advancing', 'desires', 'goals', 'objections'] as const
export type ResearchCategory = (typeof RESEARCH_CATEGORIES)[number]

export type CallKind = 'research' | 'sales'
export type CallWho = '' | 'current' | 'past' | 'potential'
export type CallSource = 'record' | 'upload' | 'text'
export type CallStatus = 'uploading' | 'listening' | 'ready' | 'failed'
export type ReadingStatus = 'none' | 'running' | 'ready' | 'failed'
export type FindingState = 'proposed' | 'added' | 'dismissed'

export const KIND_LABELS: Record<CallKind, string> = { research: 'שיחת מחקר', sales: 'שיחת מכירה' }
export const WHO_LABELS: Record<CallWho, string> = { '': 'לא צוין', current: 'לקוח קיים', past: 'לקוח עבר', potential: 'לקוח פוטנציאלי' }
export const SOURCE_LABELS: Record<CallSource, string> = { record: 'הוקלטה כאן', upload: 'הקלטה שהועלתה', text: 'תמלול שהודבק' }

export type CategoryGuide = { questions: string[]; why: string; lookFor: string }

export type LessonEntry = { id: string; text: string; from: string; taskId: string; chapterId: string; status: 'approved' | 'submitted' | 'draft' }
export type AvatarItem = {
  id: string
  category: ResearchCategory
  text: string
  quote: string
  source: 'call' | 'manual'
  callId: string | null
  callTitle: string
  callKind: CallKind | ''
  callOn: string
  at: string
}

export type ResearchCategoryView = {
  key: ResearchCategory
  label: string
  guide: CategoryGuide
  /** The questions of the lesson's worksheet that belong here. */
  lessonQuestions: string[]
  lesson: LessonEntry[]
  items: AvatarItem[]
}

export type CallSummary = {
  id: string
  kind: CallKind
  title: string
  on: string
  who: CallWho
  leadId: string | null
  source: CallSource
  status: CallStatus
  progress: number
  seconds: number
  hasRecording: boolean
  hasTranscript: boolean
  analysis: ReadingStatus
  proposed: number
  added: number
  createdAt: string
}

export type Finding = { id: string; category: ResearchCategory; text: string; quote: string; state: FindingState; itemId: string | null }

export type Call = CallSummary & {
  fileName: string
  size: number
  cut: boolean
  consent: boolean
  error: string
  canRetry: boolean
  eta: number
  stepAt: string | null
  transcript: string
  audioUrl: string | null
  summary: string
  analysisError: string
  analysisAt: string | null
  findings: Finding[]
}

export type ResearchUsage = { month: string; used: number; limit: number; left: number; resetsOn: string }
export type ResearchState = { hypothesis: boolean; since: string | null; target: number; calls: number; validated: boolean }

export type ResearchHome = {
  categories: ResearchCategoryView[]
  lessons: { taskId: string; title: string; chapterId: string }[]
  outreach: { who: string; message: string; followUp: string }
  state: ResearchState
  calls: CallSummary[]
  usage: ResearchUsage
  ai: boolean
  /** A recording can be kept and written down here (else only a pasted transcript). */
  recording: boolean
  limits: { bytes: number; transcript: number; item: number; title: number; seconds: number }
  leads: { id: string; name: string; status: string }[]
}

/** A call whose recording is being written down, or that the AI reads now: the page looks again. */
export const isBusy = (c: Pick<CallSummary, 'status' | 'analysis'>) => c.status === 'listening' || c.status === 'uploading' || c.analysis === 'running'

const dayFormat = new Intl.DateTimeFormat('he-IL', { day: 'numeric', month: 'numeric', year: '2-digit' })
/** An Israel day ("YYYY-MM-DD") as a short Hebrew date. */
export function formatDay(day: string): string {
  const [y, m, d] = day.split('-').map(Number)
  return y && m && d ? dayFormat.format(new Date(y, m - 1, d)) : day
}

export const formatLength = (seconds: number) => {
  if (!seconds) return ''
  const m = Math.round(seconds / 60)
  return m < 1 ? 'פחות מדקה' : m === 1 ? 'דקה' : `${m} דקות`
}

/** Today in Israel, for the date field. */
export const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem' }).format(new Date())

// ---------- The team's side ----------

export type ResearchGuide = {
  categories: Record<ResearchCategory, CategoryGuide>
  outreach: { who: string; message: string; followUp: string }
  targetCalls: number
  monthly: number
}
export type GuideLimits = { questions: number; question: number; text: number; outreach: number; targetMin: number; targetMax: number; monthlyMin: number; monthlyMax: number }
export type GuideHome = { guide: ResearchGuide; categories: { key: ResearchCategory; label: string }[]; limits: GuideLimits }
export type UsageRow = { customerId: string | null; name: string; calls: number; minutes: number; readings: number; requests: number; tokens: number; costUsd: number }
export type UsageHome = { month: string; limit: number; rows: UsageRow[]; total: { readings: number; costUsd: number; unpriced: number } }
export type CustomerResearch = { name: string; calls: CallSummary[]; items: AvatarItem[]; categories: { key: ResearchCategory; label: string }[]; state: ResearchState }
