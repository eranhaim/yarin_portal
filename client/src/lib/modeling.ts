// "דוגמנות סרטון" (PDF task 13): the types of /api/me/modeling and the Hebrew names of the video types.

export type VideoType = 'value' | 'transformation' | 'bridge' | 'mistake' | 'myth' | 'story' | 'journey' | 'opinion' | 'trend'
export type VisualConcept = 'direct' | 'action' | 'directBroll' | 'voiceover' | 'split' | 'green' | 'podcast' | 'selfTalk'
export type ModelingStatus = 'uploading' | 'listening' | 'writing' | 'ready' | 'failed'

export const TYPE_LABELS: Record<VideoType, string> = {
  value: 'ערך מקצועי',
  transformation: 'שינוי לקוח',
  bridge: 'שריפת גשר',
  mistake: 'טעות נפוצה',
  myth: 'שבירת מיתוס',
  story: 'סיפור אישי',
  journey: 'תיעוד מסע',
  opinion: 'דעה מקצועית',
  trend: 'טרנדי',
}

export const VISUAL_LABELS: Record<VisualConcept, string> = {
  direct: 'דיבור ישיר מול מצלמה',
  action: 'דיבור בזמן פעולה',
  directBroll: 'דיבור ישיר + בירולים',
  voiceover: 'וויס אובר בירולים',
  split: 'מסך חצוי',
  green: 'מסך ירוק',
  podcast: 'פודקאסט',
  selfTalk: 'שיחה עם עצמי',
}

export type ModelingScript = { title: string; hook: string; body: string; cta: string; shots: string; questions: string[] }

export type Modeling = {
  id: string
  source: 'video' | 'text'
  topic: string
  fileName: string
  status: ModelingStatus
  progress: number
  stepAt: string
  eta: number
  seconds: number
  error: string
  canRetry: boolean
  transcript: string
  analysis: {
    summary: string
    hook: { text: string; visual: string; why: string }
    beats: { name: string; text: string }[]
    type: VideoType
    typeWhy: string
    visual: VisualConcept
    visualWhy: string
    cta: string
    pace: string
    copy: string[]
    avoid: string[]
  } | null
  script: ModelingScript | null
  contentId: string | null
  createdAt: string
}

export type ModelingSummary = { id: string; status: ModelingStatus; title: string; type: VideoType | null; saved: boolean; createdAt: string }

export type ModelingHome = {
  items: ModelingSummary[]
  left: number
  ai: boolean
  video: boolean
  limits: { perDay: number; seconds: number; bytes: number; text: number; topic: number }
}

export const isRunning = (status: ModelingStatus) => status === 'listening' || status === 'writing'
