// "המשימות שלי" (Yarin, 10 Dec, item 17): the one list of what the customer has to do now. The server builds it
// from the lessons, the personal tasks from Yarin and Oran, and the running work of the business (see
// server/src/tasks/overview.ts). Nothing here is stored: a line changes when the customer does the work.

export type MyTaskGroup = 'lesson' | 'team' | 'business' | 'practice'
export type MyTaskState = 'todo' | 'fix' | 'waiting' | 'done'

export type MyTaskItem = {
  id: string
  group: MyTaskGroup
  title: string
  /** The output that is expected, in one line. */
  output: string
  /** Where the task came from. */
  from: string
  /** An Israel day ("YYYY-MM-DD"), or null. */
  due: string | null
  late: boolean
  state: MyTaskState
  stateLabel: string
  /** Where it is done. */
  where: { label: string; path: string }
  progress: { done: number; total: number; label: string } | null
  required: boolean
  urgent: boolean
  isNew: boolean
  rank: number
}

export type TasksOverview = {
  main: MyTaskItem[]
  tasks: MyTaskItem[]
  done: { id: string; group: MyTaskGroup; title: string; on: string; path: string }[]
  nextMeeting: { at: string; with: string; url: string } | null
  counts: { open: number; late: number; waiting: number }
  today: string
}

export const GROUP_LABEL: Record<MyTaskGroup, string> = {
  lesson: 'מהשיעורים',
  team: 'מירין ואורן',
  business: 'העסק השוטף',
  practice: 'תרגול מהמאמנים',
}

const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86_400_000)
const shortDay = (day: string) => `${Number(day.slice(8, 10))}.${Number(day.slice(5, 7))}`

/** "היום", "מחר", "עוד 3 ימים", "עד 24.12", or how late it is. null: no date. */
export function dueLabel(due: string | null, today: string): { label: string; tone: 'late' | 'soon' | 'ok' } | null {
  if (!due) return null
  const days = daysBetween(today, due)
  if (days < 0) return { label: days === -1 ? 'באיחור של יום' : `באיחור של ${-days} ימים`, tone: 'late' }
  if (days === 0) return { label: 'היום', tone: 'soon' }
  if (days === 1) return { label: 'מחר', tone: 'soon' }
  if (days <= 6) return { label: `עוד ${days} ימים · ${shortDay(due)}`, tone: 'soon' }
  return { label: `עד ${shortDay(due)}`, tone: 'ok' }
}
