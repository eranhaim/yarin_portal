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

export type ModelingMode = 'verbatim' | 'points'
export type ModelingScript = { title: string; hook: string; body: string; cta: string; shots: string; questions: string[]; points: string; mode: ModelingMode }

// ---------- The full breakdown (the modeling upgrade, 2026-12-13) ----------

export type HookKind = 'curiosity' | 'pain' | 'identify' | 'belief' | 'result' | 'provocation' | 'promise' | 'mistake' | 'story' | 'authority'
export const SHOOTING_KEYS = ['location', 'angles', 'distance', 'framing', 'light', 'background', 'moves', 'body', 'face', 'props', 'eye'] as const
export const EDITING_KEYS = ['cuts', 'transitions', 'zooms', 'broll', 'angleChanges', 'effects', 'captions', 'emphasis', 'textStyle', 'sound'] as const
export const DELIVERY_KEYS = ['tone', 'speed', 'volume', 'pauses', 'stress', 'energy', 'emotion'] as const
export type ShootingKey = (typeof SHOOTING_KEYS)[number]
export type EditingKey = (typeof EDITING_KEYS)[number]
export type DeliveryKey = (typeof DELIVERY_KEYS)[number]
export type WhyKey = 'stop' | 'identify' | 'curiosity' | 'attention' | 'share' | 'save' | 'trust' | 'authority' | 'debate' | 'leads' | 'improve'
export const CORE_KEYS = ['concept', 'message', 'audience', 'pain', 'desire', 'goal', 'conflict', 'turn', 'retention', 'insight'] as const
export type CoreKey = (typeof CORE_KEYS)[number]
export const ALTERNATIVE_KINDS = ['hooks', 'angles', 's15', 's30', 's60', 'emotional', 'direct', 'professional', 'provocative', 'story', 'leads', 'reach', 'trust'] as const
export type AlternativeKind = (typeof ALTERNATIVE_KINDS)[number]

/** A piece of what is said in the reference. start and end are null when the source gave no times. */
export type ModelingSegment = { start: number | null; end: number | null; speaker: number; text: string; he: string; unsure: boolean }
export type PlanRow = { time: string; say: string; shoot: string; screen: string; edit: string }
export type ModelingPlan = { rows: PlanRow[]; where: string; opening: string; editor: string; prepare: string[]; gear: string[]; broll: string[]; emphasize: string[]; pauses: string[] }
export type AlternativeItem = { label: string; hook: string; text: string; cta: string }
export type ModelingAlternative = { kind: AlternativeKind; items: AlternativeItem[]; at: string }

export type ModelingAnalysis = {
  /** 2 = the full breakdown. 1 = an older modeling, read into the same shape (what it never had is empty). */
  version: 1 | 2
  /** The AI saw pictures of the video (else everything that is seen is unknown). */
  sawFrames: boolean
  language: string
  screenText: { at: string; text: string; he: string }[]
  summary: string
  hooks: {
    verbal: { text: string; he: string; appeal: string; emotion: string }
    visual: { seen: string; stops: string }
    textual: { text: string; he: string; place: string; role: string }
    kind: HookKind | null
    principle: string
    apply: string
  }
  timeline: { from: string; to: string; part: string; happens: string; role: string }[]
  core: Record<CoreKey, string> | null
  type: VideoType
  typeWhy: string
  visual: VisualConcept
  visualWhy: string
  cta: string
  pace: string
  copy: string[]
  avoid: string[]
  shooting: Record<ShootingKey, string>
  editing: Record<EditingKey, string>
  delivery: Record<DeliveryKey, string>
  adopt: string[]
  why: { q: WhyKey; a: string; basis: 'seen' | 'guess' }[]
}

export type Modeling = {
  id: string
  source: 'video' | 'text'
  topic: string
  fileName: string
  status: ModelingStatus
  /** Which AI step runs now: the breakdown, then the personal script. */
  phase: '' | 'analysis' | 'script'
  progress: number
  stepAt: string
  eta: number
  seconds: number
  error: string
  canRetry: boolean
  /** An older modeling that can get the full breakdown from its saved text. */
  canUpgrade: boolean
  transcript: string
  segments: ModelingSegment[]
  /** The times of the segments are real (from the video, or written in the pasted text). */
  timed: boolean
  analysis: ModelingAnalysis | null
  /** The reference's own script, in Hebrew. */
  sourceScript: { hook: string; body: string; cta: string } | null
  script: ModelingScript | null
  plan: ModelingPlan | null
  alternatives: ModelingAlternative[]
  /** What the customer wrote about things the system could not know ('hook_visual', 'shooting_light' ...). */
  seen: Record<string, string>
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
