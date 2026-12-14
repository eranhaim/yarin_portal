import { useEffect, useSyncExternalStore } from 'react'
import { api } from './api'
import type { IconName } from '../components/Icon'

// The weekly content routine (Yarin's 12/10 list, item 7): the goal of a week, the fixed work windows, and "planned
// against done" from the data of content management. One shared copy for the routine page, the strip on the content
// page and the content calendar.

export type WindowKind = 'ideas' | 'scripts' | 'shoot' | 'edit'
export type GoalKey = 'ideas' | 'scripts' | 'shoots' | 'published'
export type Goal = Record<GoalKey, number>
export type RoutineWindow = { id: string; kind: WindowKind; weekday: number; start: number; minutes: number }
export type RoutineWeek = { start: string; end: string; current: boolean; planned: Goal | null; done: Goal; note: string }
export type RoutineView = {
  set: boolean
  goal: Goal
  windows: RoutineWindow[]
  today: string
  weeks: RoutineWeek[]
  next: { kind: WindowKind; day: string; start: number; minutes: number; now: boolean } | null
  lesson: { taskId: string; chapterId: string; title: string } | null
  sheet: { linked: boolean; own: string[]; closed: boolean }
  feed: boolean
}

export const WINDOW_KINDS: WindowKind[] = ['ideas', 'scripts', 'shoot', 'edit']
export const WINDOW_LABEL: Record<WindowKind, string> = { ideas: 'מציאת רעיונות', scripts: 'כתיבת תסריטים', shoot: 'צילום', edit: 'עריכה' }
export const WINDOW_SHORT: Record<WindowKind, string> = { ideas: 'רעיונות', scripts: 'תסריטים', shoot: 'צילום', edit: 'עריכה' }
export const WINDOW_ICON: Record<WindowKind, IconName> = { ideas: 'bulb', scripts: 'edit', shoot: 'video', edit: 'scissors' }
export const GOAL_KEYS: GoalKey[] = ['ideas', 'scripts', 'shoots', 'published']
export const GOAL_LABEL: Record<GoalKey, string> = { ideas: 'רעיונות חדשים', scripts: 'תסריטים', shoots: 'סרטונים שצולמו', published: 'סרטונים שפורסמו' }
export const GOAL_SHORT: Record<GoalKey, string> = { ideas: 'רעיונות', scripts: 'תסריטים', shoots: 'צילומים', published: 'פרסומים' }
export const GOAL_ICON: Record<GoalKey, IconName> = { ideas: 'bulb', scripts: 'edit', shoots: 'video', published: 'megaphone' }
/** Where each number comes from, in the words of content management. */
export const GOAL_FROM: Record<GoalKey, string> = {
  ideas: 'רעיונות שהוספתם לבנק',
  scripts: 'כרטיסים שעברו לשלב התסריט',
  shoots: 'כרטיסים שעברו מצילום לעריכה',
  published: 'פוסטים שסומנו כפורסמו',
}
export const DAY_NAMES = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת']
export const GOAL_MAX = 50
export const MAX_WINDOWS = 14
export const DURATIONS = [30, 45, 60, 90, 120, 180, 240]

export const clock = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`
export const minutesOf = (time: string): number | null => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(time)
  if (!m) return null
  const n = Number(m[1]) * 60 + Number(m[2])
  return n >= 0 && n < 1440 ? n : null
}
export function durationText(minutes: number): string {
  if (minutes < 60) return `${minutes} דקות`
  if (minutes === 60) return 'שעה'
  if (minutes === 90) return 'שעה וחצי'
  if (minutes === 120) return 'שעתיים'
  return minutes % 60 === 0 ? `${minutes / 60} שעות` : `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')} שעות`
}
export const hasGoal = (goal: Goal | null) => Boolean(goal && GOAL_KEYS.some((k) => goal[k] > 0))

// ---------- The shared copy ----------

let state: RoutineView | null = null
let asked = 0
const AGAIN = 20_000
const listeners = new Set<() => void>()

export function putRoutine(view: RoutineView) {
  state = view
  listeners.forEach((l) => l())
}

/** Reads the routine again (the numbers of the week change when cards move). */
export async function loadRoutine(): Promise<RoutineView | null> {
  asked = Date.now()
  try {
    putRoutine(await api<RoutineView>('/me/content/routine'))
  } catch {
    // The strip and the calendar marks are extras: without them the page still works.
  }
  return state
}

export function useRoutine(): RoutineView | null {
  const snap = useSyncExternalStore(
    (cb) => {
      listeners.add(cb)
      return () => listeners.delete(cb)
    },
    () => state,
  )
  useEffect(() => {
    if (Date.now() - asked > AGAIN) void loadRoutine()
  }, [])
  return snap
}
