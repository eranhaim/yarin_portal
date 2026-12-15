// The importance of a task (Yarin, 15 Dec): every task of a customer gets one of four levels, by what it does for
// the business. The level is worked out by rule from what the task is; Yarin and Oran can set it by hand, and a
// level set by hand always wins.
//
//   P1 יצירת הכנסות         leads, follow-ups, sales calls, deals and collection
//   P2 חסם עסקי קריטי        what has to be solved before money can come in (audience, first offer, price)
//   P3 צמיחה ובניית העסק     content, research, better sales calls, trust
//   P4 שיפורים שאינם דחופים  wording, polish and upgrades that hold nothing back
//
// The two tracks run side by side: the income track (P1) and the track that builds the business (the rest). A
// customer who can already sell does not wait for the lessons to end.
//
// Everything here is pure (no database), so the rules have a check of their own (scripts/tasks-check.ts).

export type Level = 1 | 2 | 3 | 4
export type Track = 'income' | 'build'

export const LEVELS: readonly Level[] = [1, 2, 3, 4]
export const LEVEL_LABEL: Record<Level, string> = { 1: 'יצירת הכנסות', 2: 'חסם עסקי קריטי', 3: 'צמיחה ובניית העסק', 4: 'שיפור שאינו דחוף' }
export const TRACK_LABEL: Record<Track, string> = { income: 'יצירת הכנסות', build: 'בניית העסק' }

export const isLevel = (v: unknown): v is Level => v === 1 || v === 2 || v === 3 || v === 4
export const trackOf = (level: Level): Track => (level === 1 ? 'income' : 'build')

/** Words that say what a task is about. The first group that matches decides. */
const INCOME = /פני(י)?ות|פני(י)?ה יזומה|לידים|ללידים|ליד חדש|פולו[- ]?אפ|שיח(ת|ות) מכירה|מכיר(ה|ות)|סגיר(ה|ת)|עסק(ה|אות)|גבי(י)?ה|סליק(ה|ות)|תשלום|הצע(ת|ות) מחיר|לקוח(ות)? (חדש|משלמ|פוטנציאל)|הודעות יזומות|\bDM\b/i
const BLOCKER = /אווטאר|קהל יעד|קהל היעד|בחירת קהל|הצע(ה|ת) (עסקית|ראשונ)|ההצעה|תמחור|מחירון|מחיר|בידול|נישה|חסם|שיחות מחקר|מחקר שוק|אבחון/
const POLISH = /ניסוח|דיוק|לדייק|ליטוש|שדרוג|עיצוב|השלמה|השלמות|סידור|שיפור/

/** The level of a free text (a task from Yarin and Oran, a meeting task, a decision of the customer). */
export function levelOfText(text: string, fallback: Level = 3): Level {
  if (INCOME.test(text)) return 1
  if (BLOCKER.test(text)) return 2
  if (POLISH.test(text)) return 4
  return fallback
}

/** What kind of line it is in "המשימות שלי", for the rules of the level, the time and the reason. */
export type TaskKind =
  | 'lesson'
  | 'lesson-fix'
  | 'diagnosis'
  | 'team'
  | 'meeting'
  | 'practice'
  | 'crm-followups'
  | 'sales-week'
  | 'numbers'
  | 'content-shoot'
  | 'content-publish'
  | 'boosts'
  | 'profit-step'
  | 'p1-template'

export type LevelFacts = {
  kind: TaskKind
  title: string
  /** More text of the task (the details), for the words. */
  text?: string
  /** A level set by hand (Yarin and Oran). */
  manual?: Level | null
  /** The old "urgent" mark of a personal task. */
  urgent?: boolean
  /** A required task (holds the level of the plan). */
  required?: boolean
  /** The level of a P1 template line, as Yarin and Oran set it in the templates (tasks/templates.ts). */
  base?: Level
}

/** The level by rule, before a level set by hand. */
export function autoLevel(f: Omit<LevelFacts, 'manual'>): Level {
  const words = `${f.title} ${f.text ?? ''}`
  switch (f.kind) {
    case 'crm-followups':
    case 'sales-week':
      return 1
    case 'p1-template':
      return f.base ?? 1
    case 'diagnosis':
      return 2
    case 'lesson':
    case 'lesson-fix': {
      // A lesson builds the business. The lessons that decide who the customer sells to and what they sell hold the
      // income back, so they are a blocker.
      const level = levelOfText(f.title, 3)
      return level === 4 ? 3 : level
    }
    case 'numbers':
    case 'content-shoot':
    case 'content-publish':
    case 'boosts':
      return 3
    case 'profit-step':
      return levelOfText(words, 3)
    case 'practice':
      return levelOfText(words, 3) === 1 ? 3 : levelOfText(words, 3)
    case 'team':
    case 'meeting': {
      const level = levelOfText(words, 3)
      // "Urgent" and "required" from Yarin and Oran mean the task holds something back: never below a blocker.
      return (f.urgent || f.required) && level > 2 ? 2 : level
    }
  }
}

export function levelOf(f: LevelFacts): { level: Level; auto: Level; manual: boolean } {
  const auto = autoLevel(f)
  return isLevel(f.manual) ? { level: f.manual, auto, manual: true } : { level: auto, auto, manual: false }
}

/** How long the task takes when nobody said (minutes). Rough on purpose: it plans a day, it does not bill it. */
export function defaultMinutes(kind: TaskKind, n = 1): number {
  switch (kind) {
    case 'crm-followups':
      return Math.min(45, Math.max(10, n * 5))
    case 'sales-week':
    case 'p1-template':
      return 30
    case 'numbers':
      return 20
    case 'content-shoot':
      return 45
    case 'content-publish':
      return 15
    case 'boosts':
      return 20
    case 'profit-step':
      return 20
    case 'practice':
      return 15
    case 'diagnosis':
      return 20
    case 'lesson':
    case 'lesson-fix':
      return 30
    case 'team':
    case 'meeting':
      return 30
  }
}

/** Why the task matters, in one line for the customer. */
export function whyOf(kind: TaskKind, level: Level): string {
  switch (kind) {
    case 'crm-followups':
      return 'רוב העסקאות נסגרות בפולואפ. ליד שלא חוזרים אליו מתקרר.'
    case 'sales-week':
      return 'זה היעד שמביא את ההכנסה של החודש: פניות הופכות לשיחות, ושיחות לעסקאות.'
    case 'p1-template':
      return level === 1 ? 'עבודת המכירות של כל יום: היא מה שמביא את העסקה של השבוע.' : 'זה הצעד שמקרב את המכירה הראשונה.'
    case 'numbers':
      return 'בלי המספרים של החודש אי אפשר לדעת מה באמת נשאר לכם, ומה לשנות.'
    case 'content-shoot':
    case 'content-publish':
      return 'תוכן קבוע הוא מה שמביא פניות חדשות בלי לרדוף אחריהן.'
    case 'boosts':
      return 'בדיקה אחת בשבועיים מראה מה עובד, לפני שמשקיעים בו עוד.'
    case 'diagnosis':
      return 'התשובות שלכם קובעות את המסלול האישי שלכם.'
    case 'lesson-fix':
      return 'התיקון הזה פותח את המשך המסלול.'
    case 'practice':
      return 'תרגול קצר עכשיו חוסך טעויות מול לקוח אמיתי.'
    default:
      return level === 1
        ? 'המשימה הזאת מקרבת הכנסה: היא ראשונה בכל יום.'
        : level === 2
          ? 'זה חסם: כל עוד הוא פתוח, קשה למכור.'
          : level === 3
            ? 'זה בונה את העסק ומגדיל את ההכנסות בהמשך.'
            : 'שיפור שלא מעכב שום דבר. עושים אותו כשיש זמן.'
  }
}

// ---------- Duplicates ----------

const STOP = new Set(['את', 'של', 'עם', 'על', 'אל', 'עד', 'או', 'גם', 'כל', 'זה', 'זו', 'לי', 'לך', 'שלי', 'שלך', 'שלכם', 'משימה', 'משימת', 'שיעור', 'the', 'a', 'to', 'of'])

/** The words of a title that carry meaning, without marks and numbers of order. */
export function titleWords(title: string): string[] {
  return title
    .toLowerCase()
    .replace(/[֑-ׇ]/g, '')
    .replace(/["'`׳״.,:;!?()[\]{}|/\\*_~<>«»–—-]+/g, ' ')
    .split(/\s+/)
    .map((w) => w.replace(/^[והבלמכש](?=[א-ת]{3,})/, ''))
    .filter((w) => w.length >= 2 && !STOP.has(w) && !/^\d+$/.test(w))
}

/** Two titles that say the same task: the same words, one inside the other, or most of the words shared. */
export function sameTask(a: string, b: string): boolean {
  const wa = titleWords(a)
  const wb = titleWords(b)
  if (wa.length === 0 || wb.length === 0) return false
  const ja = wa.join(' ')
  const jb = wb.join(' ')
  if (ja === jb) return true
  const [short, long] = wa.length <= wb.length ? [wa, wb] : [wb, wa]
  // A short title of one or two words is too little to decide on.
  if (short.length < 3) return false
  const inLong = new Set(long)
  const shared = short.filter((w) => inLong.has(w)).length
  if (shared === short.length) return true
  const union = new Set([...wa, ...wb]).size
  return shared / union >= 0.7
}

export type Mergeable = {
  id: string
  group: string
  title: string
  due: string | null
  late: boolean
  level: Level
  levelManual: boolean
  required: boolean
  urgent: boolean
  rank: number
  where: { label: string; path: string }
  /** The path that the task is tied to by hand (a personal task that points to a lesson). */
  link?: string | null
  also?: { label: string; path: string }[]
  merged?: number
}

/** Which of two lines of the same task stays: the lesson (the work is done there), then the line that came first. */
const keeps = (a: Mergeable, b: Mergeable) => (a.group === 'lesson' ? true : b.group === 'lesson' ? false : true)

/**
 * One line for one task. A personal task that repeats a lesson (by its link or by its title) joins the lesson's line;
 * two personal tasks with the same title become one. The line that stays takes the higher level, the nearer date and
 * the marks of both, and keeps a link to the other one, so nothing the customer has to hand in is hidden.
 * Practice tasks of the AI coaches are the customer's own and never join.
 */
export function mergeDuplicates<T extends Mergeable>(tasks: T[]): T[] {
  const out: T[] = []
  for (const task of tasks) {
    const twin =
      task.group === 'practice' || task.group === 'business'
        ? undefined
        : out.find((o) => o.group !== 'practice' && o.group !== 'business' && ((task.link && o.where.path === task.link) || (o.link && task.where.path === o.link) || sameTask(o.title, task.title)))
    if (!twin) {
      out.push({ ...task })
      continue
    }
    const [stay, go] = keeps(twin, task) ? [twin, task] : [task, twin]
    const merged: T = {
      ...stay,
      level: go.levelManual && !stay.levelManual ? go.level : stay.levelManual && !go.levelManual ? stay.level : (Math.min(stay.level, go.level) as Level),
      levelManual: stay.levelManual || go.levelManual,
      due: stay.due && go.due ? (stay.due < go.due ? stay.due : go.due) : (stay.due ?? go.due),
      late: stay.late || go.late,
      required: stay.required || go.required,
      urgent: stay.urgent || go.urgent,
      rank: Math.min(stay.rank, go.rank),
      also: [...(stay.also ?? []), ...(go.where.path !== stay.where.path ? [{ label: go.group === 'lesson' ? 'לשיעור' : 'להנחיה של ירין ואורן', path: go.where.path }] : []), ...(go.also ?? [])],
      merged: (stay.merged ?? 1) + (go.merged ?? 1),
    }
    out[out.indexOf(twin)] = merged
  }
  return out
}

/** The order of the list: what waits for the team last, then by level, then the order inside the level. */
export function byImportance<T extends { level: Level; rank: number; due: string | null; state?: string }>(a: T, b: T): number {
  const FAR = '9999-12-31'
  return Number(a.state === 'waiting') - Number(b.state === 'waiting') || a.level - b.level || a.rank - b.rank || (a.due ?? FAR).localeCompare(b.due ?? FAR)
}

// ---------- The day ----------

export type Pickable = { id: string; level: Level; track: Track; minutes: number; state: string; group: string }

/**
 * The tasks of one day: at most `max`, in the order of the list. The tasks that were planned before and are still open
 * (`carried`) come first inside their level: a day that was missed moves the work on, it does not add work.
 * When both tracks have open tasks, the day keeps a place for each. With a time budget (minutes a day), tasks are
 * added while they fit; the first task is always in.
 */
export function pickDay<T extends Pickable>(open: T[], opts: { max?: number; budget?: number | null; carried?: Set<string> } = {}): T[] {
  const max = opts.max ?? 3
  const carried = opts.carried ?? new Set<string>()
  const pool = open.filter((t) => t.state !== 'waiting' && t.group !== 'practice')
  const ordered = [...pool].sort((a, b) => a.level - b.level || Number(carried.has(b.id)) - Number(carried.has(a.id)))
  const tracks = new Set(ordered.map((t) => t.track))
  const picks: T[] = []
  const fits = (t: T) => opts.budget == null || picks.length === 0 || picks.reduce((sum, p) => sum + p.minutes, 0) + t.minutes <= opts.budget * 1.25
  for (const t of ordered) {
    if (picks.length >= max) break
    if (!fits(t)) continue
    // The last place goes to the other track when the day has only one track so far.
    const oneTrack = picks.length === max - 1 && tracks.size > 1 && picks.every((p) => p.track === picks[0]!.track)
    if (oneTrack && t.track === picks[0]!.track) {
      const other = ordered.find((o) => o.track !== picks[0]!.track && !picks.includes(o) && fits(o))
      if (other) {
        picks.push(other)
        continue
      }
    }
    picks.push(t)
  }
  return picks.sort((a, b) => a.level - b.level || Number(carried.has(b.id)) - Number(carried.has(a.id)))
}
