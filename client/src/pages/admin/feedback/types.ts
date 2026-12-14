import type { ComplaintKind, ComplaintSide, ComplaintStatus } from '../../../components/complaints/status'

// The team's feedback screens (server: routes/complaints.ts, feedback/groups.ts).

export type Complaint = {
  id: string
  kind: ComplaintKind
  side: ComplaintSide
  customerId: string | null
  name: string
  text: string
  path: string
  lesson: string
  chapter: string
  pageTitle: string
  section: string
  field: string
  followTitle: string
  hasShot: boolean
  screen: string
  device: string
  version: string
  status: ComplaintStatus
  note: string
  commit: string
  handledBy: string
  handledAt: string | null
  createdAt: string
  groupKey: string
  approval: 'pending' | 'approved'
  devTaskId: string | null
}

export type DevTask = {
  id: string
  number: number
  order: number
  kind: ComplaintKind
  groupKey: string
  place: string
  title: string
  description: string
  status: 'queued' | 'done' | 'cancelled'
  approvedBy: string
  createdAt: string
  closedAt: string | null
  reports: { total: number; open: number }
}

export type Insight = { title: string; problem: string; proposal: string; reports: number; by: string; at: string }

export type Group = {
  key: string
  kind: ComplaintKind
  place: string
  lesson: boolean
  total: number
  people: number
  pending: number
  needsHuman: number
  first: string
  last: string
  ids: string[]
  reports: Complaint[]
  insight: Insight | null
  task: DevTask | null
  plain: { title: string; description: string }
}

export type GroupsReply = { groups: Group[]; tasks: DevTask[]; ai: boolean }

export const TASK_STATUS: Record<DevTask['status'], { label: string; chip: string }> = {
  queued: { label: 'בתור לפיתוח', chip: 'chip--brand' },
  done: { label: 'בוצע', chip: 'chip--success' },
  cancelled: { label: 'בוטל', chip: '' },
}

export const reportsWord = (n: number) => (n === 1 ? 'דיווח אחד' : `${n} דיווחים`)
export const peopleWord = (n: number) => (n === 1 ? 'אדם אחד' : `${n} אנשים`)
