import { isValidObjectId, type Types } from 'mongoose'
import { approvalOf, kindOf, type ComplaintDoc, type ComplaintKind, type ComplaintStatus } from '../models/Complaint.ts'
import { FollowTask } from '../models/FollowTask.ts'
import { Plan } from '../models/Plan.ts'

// The customers' feedback, sorted without AI (Yarin's list of 12/10, item 18):
// - where a report was written: the lesson and the follow-up task, found from the path of the screen;
// - which reports are the same repeated problem: the same kind on the same lesson, or on the same screen.
// No AI here. The AI only writes an optional summary of a group (feedback/insight.ts).

// ---------- Where a report was written ----------

export type ReportPlace = { lessonTaskId: Types.ObjectId | null; lessonTitle: string; lessonChapter: string; followTitle: string }

const HEX = '[0-9a-f]{24}'
const LESSON_PATHS = [
  // The customer's lesson screen.
  new RegExp(`^/level/${HEX}/task/(${HEX})`),
  // The team's screens of one lesson.
  new RegExp(`^/admin/lessons/${HEX}/(${HEX})`),
  new RegExp(`^/admin/plans/${HEX}\\?(?:.*&)?task=(${HEX})`),
]
const FOLLOW_PATH = new RegExp(`^/focus/(${HEX})`)

/**
 * The lesson and the follow-up task of a screen. The titles come from the database, never from the browser.
 * A follow-up task is read only when it is the reporter's own (customerId).
 */
export async function placeOf(path: string, customerId: Types.ObjectId | null): Promise<ReportPlace> {
  const place: ReportPlace = { lessonTaskId: null, lessonTitle: '', lessonChapter: '', followTitle: '' }
  const taskId = LESSON_PATHS.map((re) => re.exec(path)?.[1]).find(Boolean)
  if (taskId && isValidObjectId(taskId)) {
    const plan = await Plan.findOne({ 'chapters.tasks._id': taskId }, { chapters: 1 })
    for (const chapter of plan?.chapters ?? []) {
      const task = chapter.tasks.find((t) => t._id.toString() === taskId)
      if (!task) continue
      place.lessonTaskId = task._id
      place.lessonTitle = task.title.slice(0, 300)
      place.lessonChapter = (chapter.title ?? '').slice(0, 200)
    }
  }
  const followId = FOLLOW_PATH.exec(path)?.[1]
  if (followId && customerId && isValidObjectId(followId)) {
    const follow = await FollowTask.findOne({ _id: followId, customerId }, { title: 1 })
    if (follow) place.followTitle = follow.title.slice(0, 200)
  }
  return place
}

// ---------- The name of a screen ----------

/** The longest prefix wins. The names are the ones in the menus. */
const SCREENS: [string, string][] = [
  ['/map', 'עכשיו (המפה)'],
  ['/focus', 'המיקוד שלי'],
  ['/coaching', 'הליווי'],
  ['/level', 'שלב בתוכנית'],
  ['/diagnosis', 'אבחון'],
  ['/learning/notebook', 'המחברת'],
  ['/learning/docs', 'המסמכים שלי'],
  ['/learning', 'הלמידה'],
  ['/business/money', 'כספים'],
  ['/business/crm', 'CRM'],
  ['/business/content/modeling', 'דוגמנות סרטון'],
  ['/business/content', 'ניהול תוכן'],
  ['/business/boosts', 'בוסטים'],
  ['/business/docs', 'מסמכי העסק'],
  ['/business', 'העסק'],
  ['/coach', 'מאמנים'],
  ['/community', 'קהילה'],
  ['/league', 'ליגה'],
  ['/players', 'פרופיל שחקן'],
  ['/rewards', 'פרסים'],
  ['/library', 'ספרייה'],
  ['/character', 'הדמות שלי'],
  ['/admin/control', 'ניהול: מרכז שליטה'],
  ['/admin/customers', 'ניהול: לקוחות'],
  ['/admin/calendar', 'ניהול: יומן'],
  ['/admin/community', 'ניהול: קהילה'],
  ['/admin/league', 'ניהול: ליגה'],
  ['/admin/adi', 'ניהול: עדי'],
  ['/admin/whatsapp', 'ניהול: וואטסאפ'],
  ['/admin/plans', 'ניהול: תוכניות'],
  ['/admin/lessons', 'ניהול: חומרי השיעורים'],
  ['/admin/brain', 'ניהול: המוח'],
  ['/admin/lab', 'ניהול: מאמנים'],
  ['/admin/methods', 'ניהול: ספריית השיטות'],
  ['/admin/complaints', 'ניהול: משוב ותקלות'],
  ['/admin', 'ניהול'],
]

/** A path without what changes from one person to the next: no query, and ":id" for ids and numbers. */
export function screenOf(path: string): string {
  const clean = (path.split(/[?#]/)[0] ?? '').replace(/\/+$/, '')
  return (
    clean
      .split('/')
      .map((part) => (/^[0-9a-f]{24}$/i.test(part) || /^\d+$/.test(part) ? ':id' : part))
      .join('/') || '/'
  )
}

export function screenName(path: string): string {
  const screen = screenOf(path)
  const found = SCREENS.filter(([prefix]) => screen === prefix || screen.startsWith(`${prefix}/`)).sort((a, b) => b[0].length - a[0].length)[0]
  return found ? found[1] : screen
}

// ---------- Groups ----------

type Placed = { kind?: string | null; path?: string | null; lessonTitle?: string | null }

/** Reports of one kind about one lesson (copies of a plan hold the same lesson, so the title names it) or one screen. */
export function groupKeyOf(c: Placed): string {
  const lesson = (c.lessonTitle ?? '').trim().replace(/\s+/g, ' ')
  return `${kindOf(c)}|${lesson ? `lesson:${lesson}` : `screen:${screenOf(c.path ?? '')}`}`.slice(0, 400)
}

export const placeLabel = (c: Placed): string => ((c.lessonTitle ?? '').trim() ? `שיעור: ${(c.lessonTitle ?? '').trim()}` : screenName(c.path ?? ''))

export type GroupView = {
  key: string
  kind: ComplaintKind
  place: string
  lesson: boolean
  total: number
  /** How many different people wrote (a customer counts once; the team counts by name). */
  people: number
  /** Reports of customers that wait for the team's approval. */
  pending: number
  needsHuman: number
  first: Date
  last: Date
  ids: string[]
}

const OPEN: ComplaintStatus[] = ['open', 'in_progress', 'needs_human']
export const isOpen = (c: { status: string }) => (OPEN as string[]).includes(c.status)

/** The open reports as groups: the ones that wait for an approval first, then the most repeated, then the newest. */
export function groupsOf(list: ComplaintDoc[]): GroupView[] {
  const groups = new Map<string, GroupView & { who: Set<string> }>()
  for (const c of list) {
    if (!isOpen(c)) continue
    const key = c.groupKey || groupKeyOf(c)
    let g = groups.get(key)
    if (!g) {
      g = { key, kind: kindOf(c), place: placeLabel(c), lesson: Boolean((c.lessonTitle ?? '').trim()), total: 0, people: 0, pending: 0, needsHuman: 0, first: c.createdAt, last: c.createdAt, ids: [], who: new Set() }
      groups.set(key, g)
    }
    g.total++
    g.who.add(c.customerId ? String(c.customerId) : `team:${c.name ?? ''}`)
    if (approvalOf(c) === 'pending') g.pending++
    if (c.status === 'needs_human') g.needsHuman++
    if (c.createdAt < g.first) g.first = c.createdAt
    if (c.createdAt > g.last) g.last = c.createdAt
    g.ids.push(c.id as string)
  }
  return [...groups.values()]
    .map(({ who, ...g }) => ({ ...g, people: who.size }))
    .sort((a, b) => Number(b.pending > 0) - Number(a.pending > 0) || b.total - a.total || b.last.getTime() - a.last.getTime())
}

// ---------- Personal details ----------

/** Phone numbers and e-mail addresses are taken out of a text before it goes to the AI or into a development task. */
export function withoutPersonal(text: string): string {
  return text
    .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '[מייל]')
    .replace(/(?:\+?972[-\s]?|\b0)(?:[23489]|5\d|7\d)[-\s]?\d{3}[-\s]?\d{4}\b/g, '[טלפון]')
    .replace(/\+?\d[\d\s-]{8,}\d/g, '[מספר]')
}

export const KIND_HE: Record<ComplaintKind, string> = { bug: 'תקלה', question: 'שאלה לא מובנת', task: 'משימה מבלבלת', idea: 'הצעה לשיפור' }

/** The task's text before a person edits it: what was reported, where, and how many times. No AI. */
export function plainTask(group: Pick<GroupView, 'kind' | 'place' | 'total'>, texts: string[]): { title: string; description: string } {
  const title = `${KIND_HE[group.kind]}: ${group.place}`.slice(0, 200)
  const lines = texts.slice(0, 8).map((t) => `- ${withoutPersonal(t).replace(/\s+/g, ' ').slice(0, 300)}`)
  return { title, description: [`${group.total === 1 ? 'דיווח אחד' : `${group.total} דיווחים`} על ${group.place}.`, ...lines].join('\n').slice(0, 3000) }
}
