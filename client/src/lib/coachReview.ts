import type { CheckEntry, WorkCompare } from './types'

// The coach review centre (Yarin, 15 Dec; Dor's document of the same day). The server is server/src/review/.

/** What the customer sees: the published review, or the coach's preview before the publish. */
export type CoachReviewPage = {
  id: string
  title: string
  taskLink: string
  version: number
  by: string
  at: string | null
  decision: 'approve' | 'return' | 'section' | null
  decisionLine: string
  section: string
  worked: string
  decided: string
  goal: string
  feedback: { fieldId: string; label: string; section: string; text: string; level: 'must' | 'nice'; from: 'coach' | 'examiner' | 'answer' }[]
  tasks: { title: string; description: string; dueAt: string | null }[]
}

export const FINDING_ACTIONS = ['approve', 'edit', 'task', 'internal', 'skip'] as const
export type FindingAction = (typeof FINDING_ACTIONS)[number]
export type Decision = 'approve' | 'return' | 'section'
export type SourceKey = 'answers' | 'previous' | 'examiner' | 'checks' | 'instructions' | 'business' | 'files'

export type Finding = {
  index: number
  pointId: string
  from: 'examiner' | 'draft'
  level: 'must' | 'nice'
  fieldId: string
  label: string
  text: string
  action: FindingAction | null
  edited: string
  example: boolean
  customerStatus: string | null
}

export type ReviewTask = { key: string; title: string; description: string; fieldId: string; dueAt: string | null; created: boolean }

export type CoachReviewView = {
  id: string
  status: 'draft' | 'publishing' | 'published'
  version: number
  newest: number
  outdated: boolean
  work: {
    id: string
    customer: { id: string; name: string }
    title: string
    chapterTitle: string
    chapterId: string
    taskId: string
    planId: string
    submittedAt: string | null
    stuck: boolean
    request: string
    human: string
  }
  changes: WorkCompare | null
  previousCheck: CheckEntry | null
  sections: { title: string; fields: { id: string; label: string; answer: string; approved: boolean; coachEdit: { text: string; by: string; at: string } | null }[] }[]
  fileText: string
  files: string[]
  examiner: { result: 'approved' | 'recommend' | 'fix' | null; resultLabel: string; headline: string; next: string } | null
  findings: Finding[]
  sources: { key: SourceKey; label: string; available: boolean; on: boolean; required: boolean }[]
  instruction: { status: 'none' | 'draft' | 'approved' | 'changed'; version: number | null; link: string }
  session: { instruction: string; worked: string; decided: string; internal: string; goal: string; decision: Decision | null; section: string; tasks: ReviewTask[]; draftedAt: string | null }
  preview: CoachReviewPage
  whatsapp: { text: string; status: 'draft' | 'copied' | 'sent'; at: string | null } | null
  published: { at: string; by: string; decision: Decision; section: string; comments: number; tasks: number } | null
  improve: { at: string | null; by: string; stage: string; summary: string; fields: ImproveField[] } | null
  customerLink: string
  history: {
    reviews: { id: string; version: number; status: string; coach: string; publishedAt: string | null; decision: Decision | null }[]
    events: { at: string; by: string; action: string; detail: string }[]
  }
}

/** "שיפור עבודה באמצעות AI": the AI's proposal for one field and the coach's decision. */
export type ImproveField = {
  fieldId: string
  label: string
  action: 'keep' | 'add' | 'replace' | 'ask'
  before: string
  text: string
  note: string
  question: string
  sources: string[]
  state: 'open' | 'applied' | 'rejected'
  by: string
  at: string | null
  /** A text field: the coach can edit the proposal before approving it. */
  editable: boolean
}

/** The 8 fields of a lesson's review instructions. */
export type InstructionFields = Record<'goal' | 'understand' | 'minimum' | 'substantive' | 'recommendOnly' | 'imperfect' | 'earlier' | 'examples', string>
export type ReviewRules = {
  instruction: {
    status: 'none' | 'draft' | 'approved' | 'changed'
    draft: InstructionFields
    draftBy: string
    draftSource: 'ai' | 'team'
    draftAt: string | null
    approved: { fields: InstructionFields; version: number; by: string; at: string | null } | null
    history: { version: number; by: string; at: string | null }[]
  }
  fields: { key: keyof InstructionFields; label: string; hint: string }[]
  examples: { id: string; fieldLabel: string; answer: string; examiner: string; corrected: string; by: string; at: string; enabled: boolean }[]
  examplesInPrompt: number
}
