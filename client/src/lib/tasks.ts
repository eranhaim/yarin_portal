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
  /** The level of importance P1–P4: the one in force, the one the rules give, and whether the team set it by hand. */
  level: TaskLevel
  levelAuto: TaskLevel
  levelManual: boolean
  levelLabel: string
  track: TaskTrack
  trackLabel: string
  /** The time it takes, in minutes. */
  minutes: number
  /** Why it matters, in one line. */
  why: string
  /** The other places of the same task, when two lines were joined into one. */
  also: { label: string; path: string }[]
  merged: number
  /** The task needs Yarin and Oran's approval to close. */
  needsApproval: boolean
  /** Who the task waits for now: the customer, or us (Yarin, Oran or the examiner). */
  waitingOn: 'customer' | 'team'
  /** A line that stays open all week, already worked on today. */
  doneToday?: boolean
}

export type TaskLevel = 1 | 2 | 3 | 4
export type TaskTrack = 'income' | 'build'

/** Yarin's four levels (15 Dec). */
export const LEVELS: { level: TaskLevel; name: string; what: string }[] = [
  { level: 1, name: 'יצירת הכנסות', what: 'פניות, פולואפים, שיחות מכירה, גבייה וסגירת עסקאות' },
  { level: 2, name: 'חסם עסקי קריטי', what: 'בחירת קהל, הצעה ראשונית, תמחור, או בעיה שמונעת מכירה' },
  { level: 3, name: 'צמיחה ובניית העסק', what: 'תוכן, מחקר לקוחות, שיפור שיחות מכירה ובניית אמון' },
  { level: 4, name: 'שיפור שאינו דחוף', what: 'דיוק ניסוחים, השלמות ושדרוגים שלא מעכבים את התהליך' },
]
export const levelName = (level: TaskLevel) => LEVELS[level - 1]!.name

export type GoalKey = 'income' | 'leads' | 'followUps' | 'calls' | 'deals'
export type GoalMetric = {
  key: GoalKey
  label: string
  /** null: no target was set. */
  target: number | null
  /** Typed by the team, proposed by the system from the customer's data, or locked by the team. */
  targetFrom: 'team' | 'auto' | 'locked' | null
  /** How the target was worked out, in one line. */
  how: string
  /** null: the system has no data for it yet. */
  value: number | null
  from: string
  path: string
}
export type Readiness = 'research' | 'outreach' | 'selling'
export type GoalMode = 'auto' | 'manual' | 'locked'
export type CheckKey = 'service' | 'audience' | 'problem' | 'offer' | 'deliver'
export type CheckValue = 'yes' | 'no' | 'unknown'
/** The five checks of sales readiness (Yarin, 15 Dec, answer 4): the system proposes, the team decides. */
export type SalesReadiness = {
  checks: { key: CheckKey; label: string; value: CheckValue; auto: CheckValue; by: 'team' | 'auto'; evidence: string; path: string }[]
  proposed: Readiness
  readiness: Readiness
  by: 'team' | 'auto'
  existing: boolean
  why: string
}
export type WeeklyGoal = {
  week: { from: string; to: string }
  readiness: Readiness
  readinessBy: 'team' | 'auto'
  readinessLabel: string
  headline: string
  headlineBy: 'team' | 'auto'
  metrics: GoalMetric[]
  met: { done: number; total: number }
  setBy: string
  setAt: string | null
  mode: GoalMode
  /** A line when part of the target comes from the starting point ('' when not). */
  note: string
  proposal: Record<GoalKey, number | null>
  sales: SalesReadiness
}

export type DayPick = {
  key: string
  title: string
  level: TaskLevel
  levelLabel: string
  track: TaskTrack
  trackLabel: string
  minutes: number
  why: string
  output: string
  where: { label: string; path: string }
  done: boolean
  stateLabel: string
  /** The days in a row it was planned before today and not done. */
  carried: number
  stuck: boolean
  extra: boolean
}

/** The home screen: today's tasks, the weekly goal, and the close of the last day. */
export type Today = {
  day: string
  picks: DayPick[]
  done: number
  total: number
  minutes: number
  budget: number | null
  windows: string[]
  later: number
  canAddMore: boolean
  last: { day: string; done: string[]; missed: string[] } | null
  tomorrow: { title: string; levelLabel: string } | null
  evening: boolean
  goal: WeeklyGoal
  nextMeeting: TasksOverview['nextMeeting']
  counts: TasksOverview['counts']
}

export type TasksOverview = {
  main: MyTaskItem[]
  tasks: MyTaskItem[]
  done: { id: string; group: MyTaskGroup; title: string; on: string; path: string }[]
  nextMeeting: { at: string; with: string; url: string } | null
  counts: { open: number; late: number; waiting: number; waitingOnTeam: number }
  today: string
  goal: WeeklyGoal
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

/** "25 דקות", "שעה", "שעה ו-10 דקות". */
export function minutesText(minutes: number): string {
  if (minutes < 60) return `${minutes} דקות`
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  const hours = h === 1 ? 'שעה' : h === 2 ? 'שעתיים' : `${h} שעות`
  return m === 0 ? hours : `${hours} ו-${m} דקות`
}

/** The places of the portal that a task can open directly ("the exact place in one click"). */
export const TASK_PLACES: { path: string; label: string }[] = [
  { path: '/business/crm', label: 'CRM ופניות' },
  { path: '/business/money', label: 'כספים' },
  { path: '/business/money/profit', label: 'תוכנית הרווח' },
  { path: '/business/content', label: 'ניהול תוכן' },
  { path: '/business/content/routine', label: 'שגרת התוכן' },
  { path: '/business/content/modeling', label: 'מודלינג' },
  { path: '/business/research', label: 'אווטאר ומחקר' },
  { path: '/business/boosts', label: 'בוסטים' },
  { path: '/business/docs', label: 'המסמכים של העסק' },
  { path: '/coach', label: 'המאמנים' },
  { path: '/learning', label: 'השיעורים' },
  { path: '/my-calendar', label: 'היומן שלי' },
]

/** The team changed a personal task (the work plan of the customer reads again), or a level in the work plan (the list of personal tasks reads again). */
export const FOLLOW_CHANGED = 'yp:follow-changed'
export const LEVELS_CHANGED = 'yp:levels-changed'
