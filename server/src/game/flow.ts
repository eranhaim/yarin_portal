import type { WorksheetResponseDoc } from '../models/Game.ts'
import { DEFAULT_PASS_SCORE, type HandIn } from '../models/Plan.ts'
import { reviewPassed } from './verdict.ts'

// The path of one task: learn -> check understanding -> do the work -> hand it in -> get feedback -> improve.
// Since 2026-12-15 (Yarin: "everything inside the portal") every worksheet is answered on the in-app work screen.
// The Word file and the Google Doc are no longer a way to work; work that was handed in as a file before stays as
// reference material next to the work screen. Files are still handed in where the file is the work itself:
// camera tasks (a video, or the worksheet and a video, see HAND_INS) and tasks that ask for a file.
// The server decides what is done and which step is next, so every screen shows the same single action.

export type StepKey = 'watch' | 'quiz' | 'practice' | 'files' | 'check'
export type StepState = 'done' | 'current' | 'todo'

/**
 * Where the work stands in the check:
 *   none      nothing handed in, or the newest version is not checked yet
 *   fix       the AI found things to fix
 *   defense   (until 2026-12-15) good work waited for a few questions before a final score; no longer given
 *   passed    the examiner approved it (with or without a recommendation)
 *   returned  Yarin or Oren sent it back with notes
 *   approved  Yarin or Oren approved it
 *   accepted  the customer moved on and improves it later
 *   waiting   no AI check is available; Yarin and Oren check it
 */
export type CheckState = 'none' | 'fix' | 'defense' | 'passed' | 'returned' | 'approved' | 'accepted' | 'waiting'

export type Step = { key: StepKey; label: string; state: StepState; note: string; minutes: number }

export type FlowTask = {
  worksheet: unknown
  quiz: { questions: unknown[] } | null
  rubric: string[]
  practice: string
  fileRule: string
  handIn?: string | null
  mustPass?: boolean | null
  passScore: number
  minutes: number | null
}

export type TaskFacts = {
  /** Ready lesson videos of the task, with their length in seconds. */
  videos: { id: string; seconds: number }[]
  watched: Set<string>
  quizBest: { best: number; total: number } | null
  response: WorksheetResponseDoc | null
  /** Files the customer handed in for the task. */
  files: number
  /** Videos and recordings among them. */
  videoFiles: number
  /** When the newest of them was handed in. */
  newestFileAt: Date | null
  diagnosisDone: boolean
  /** The task has its own Word file to fill in (then the work is handed in as that file). */
  sheet: boolean
  /** Whether the AI examiner is on and released to customers. */
  examinerOn: boolean
}

export const QUIZ_PASS = 0.6
/** After this many checked versions, the customer may move on and improve later. */
export const TRIES_BEFORE_MOVING_ON = 2

const LABELS: Record<StepKey, string> = {
  watch: 'צופים בשיעור',
  quiz: 'בודקים שהבנתם',
  practice: 'מתרגלים על העסק שלכם',
  files: 'ממלאים ומגישים',
  check: 'מקבלים פידבק ומשפרים',
}

const FILES_LABEL: Record<HandIn, string> = { file: 'ממלאים ומגישים', video: 'מצלמים ומגישים', both: 'ממלאים, מצלמים ומגישים' }

export const handInOf = (task: { handIn?: string | null }): HandIn => (task.handIn === 'video' || task.handIn === 'both' ? task.handIn : 'file')

/**
 * How the work of a task is done:
 *   diagnosis  the opening questionnaire
 *   form       the in-app work screen (a worksheet without a Word file of its own); files are attachments
 *   files      handed in as files: the filled Word file, a video, or both; every new upload makes a new version
 *   none       no work to hand in
 */
export type WorkMode = 'diagnosis' | 'form' | 'files' | 'none'

export function workModeOf(task: Pick<FlowTask, 'practice' | 'worksheet' | 'fileRule' | 'handIn'>, sheet: boolean): WorkMode {
  if (task.practice === 'diagnosis') return 'diagnosis'
  const handIn = handInOf(task)
  if (task.worksheet && !sheet && handIn !== 'video') return 'form'
  if (task.worksheet || task.fileRule === 'required' || handIn !== 'file') return 'files'
  return 'none'
}

export const passScoreOf = (task: { passScore?: number | null }) => task.passScore ?? DEFAULT_PASS_SCORE

export function finalScoreOf(response: { review?: { score?: number | null; finalScore?: number | null } | null } | null): number | null {
  const review = response?.review
  if (!review) return null
  return review.finalScore ?? review.score ?? null
}

/** The newest version of the work (1 = the first one the customer handed in). 0 = nothing handed in. */
export const versionOf = (response: WorksheetResponseDoc | null) => response?.attempts.length ?? 0

/** A file came after the newest version: in work done in files, that is a new version that waits for its check. */
export function hasNewFiles(response: WorksheetResponseDoc | null, newestFileAt: Date | null): boolean {
  const last = response?.attempts[response.attempts.length - 1]?.submittedAt
  return Boolean(last && newestFileAt && newestFileAt.getTime() > last.getTime())
}

export function checkStateOf(task: FlowTask, facts: Pick<TaskFacts, 'response' | 'files' | 'examinerOn'> & { fresh?: boolean }): CheckState {
  const { response } = facts
  const human = response?.human
  // A new version was handed in: what was said about the one before does not hold for it.
  const fresh = facts.fresh ?? false
  const newest = response?.submittedAt?.getTime() ?? 0
  // A decision of Yarin or Oren holds until the customer hands in a newer version.
  const decided = !fresh && (human?.at ? human.at.getTime() >= newest : false)
  if (human?.status === 'approved') return 'approved'
  if (human?.status === 'returned' && decided) return 'returned'
  if (response?.acceptedAt && !fresh) return 'accepted'
  const review = response?.review
  if (!fresh && review && (review.attempt ?? 1) >= versionOf(response)) {
    // Practical work has three results (2026-12-15): "approved" and "recommend" pass, only "fix" blocks. Work that
    // passed never waits for a defense any more: the examiner asks its question inside the feedback.
    return reviewPassed(review, passScoreOf(task)) ? 'passed' : 'fix'
  }
  const handedIn = Boolean(response?.submittedAt) || facts.files > 0
  return handedIn && !facts.examinerOn ? 'waiting' : 'none'
}

const CHECK_DONE: CheckState[] = ['passed', 'approved', 'accepted', 'waiting']
// A task that must pass closes only on a pass: no moving on, and no waiting without a decision.
const MUST_PASS_DONE: CheckState[] = ['passed', 'approved']

const CHECK_NOTE: Record<CheckState, string> = {
  none: 'הבוחן עוד לא בדק',
  fix: 'נדרש תיקון מהותי',
  defense: 'נשארו כמה שאלות',
  passed: 'אושר',
  returned: 'הוחזר לתיקון',
  approved: 'אושר על ידי ירין ואורן',
  accepted: 'ממשיכים ומשפרים אחר כך',
  waiting: 'נשלח לירין ואורן',
}

/** What is still missing from work handed in as files, by what the task asks for. */
function handInState(handIn: HandIn, facts: TaskFacts): { done: boolean; note: string } {
  const documents = facts.files - facts.videoFiles
  const video = facts.videoFiles > 0
  if (handIn === 'video') return { done: video, note: video ? 'הסרטון הוגש' : documents > 0 ? 'חסר סרטון' : '' }
  if (handIn === 'both') {
    // A worksheet handed in on the in-app screen (before 2026-12-01) counts as the worksheet.
    const answers = facts.response?.answers
    const sheet = documents > 0 || Boolean(answers && typeof answers === 'object' && Object.keys(answers).length > 0)
    return { done: sheet && video, note: sheet && video ? 'דף העבודה והסרטון הוגשו' : sheet ? 'חסר סרטון' : video ? 'חסר דף העבודה' : '' }
  }
  // A worksheet handed in on the in-app screen (before 2026-12-01) still counts as handed in.
  const handedIn = facts.files > 0 || Boolean(facts.response?.submittedAt)
  return { done: handedIn, note: facts.files > 0 ? `${facts.files} קבצים` : handedIn ? 'הוגש' : '' }
}

export function taskFlow(task: FlowTask, facts: TaskFacts) {
  const steps: Omit<Step, 'state'>[] = []
  const done = new Map<StepKey, boolean>()
  const add = (key: StepKey, isDone: boolean, note: string, minutes: number, label = LABELS[key]) => {
    steps.push({ key, label, note, minutes })
    done.set(key, isDone)
  }

  const handIn = handInOf(task)
  const mode = workModeOf(task, facts.sheet)
  // In work done in files, a newer upload is a new version; on the in-app screen, handing in makes the version.
  const fresh = mode === 'files' && hasNewFiles(facts.response, facts.newestFileAt)
  const check = checkStateOf(task, { ...facts, fresh })
  const filming = handIn === 'file' ? 0 : 20

  if (facts.videos.length > 0) {
    const left = facts.videos.filter((v) => !facts.watched.has(v.id))
    const seconds = facts.videos.reduce((sum, v) => sum + v.seconds, 0)
    add('watch', left.length === 0, left.length === 0 ? 'נצפה' : '', Math.max(1, Math.round(seconds / 60)))
  }
  if (task.quiz && task.quiz.questions.length > 0) {
    const best = facts.quizBest
    const passed = Boolean(best && best.total > 0 && best.best / best.total >= QUIZ_PASS)
    add('quiz', passed, best ? `${best.best}/${best.total}` : '', Math.max(2, task.quiz.questions.length))
  }
  if (mode === 'diagnosis') add('practice', facts.diagnosisDone, facts.diagnosisDone ? 'הוגש' : '', task.minutes ?? 20)
  if (mode === 'form') {
    const submitted = Boolean(facts.response?.submittedAt)
    add('practice', submitted, submitted ? 'הוגש' : '', task.minutes ?? 20)
    if (handIn === 'both') {
      const video = facts.videoFiles > 0
      add('files', video, video ? 'הסרטון הוגש' : '', filming, FILES_LABEL.video)
    } else if (task.fileRule === 'required') {
      add('files', facts.files > 0, facts.files > 0 ? `${facts.files} קבצים` : '', 10, 'מגישים קובץ')
    }
  }
  if (mode === 'files') {
    const state = handInState(handIn, facts)
    add('files', state.done, state.note, (task.worksheet ? (task.minutes ?? 20) : 10) + filming, FILES_LABEL[handIn])
  }
  // The examiner reads the worksheet or the files, against the criteria.
  if (mode === 'form' || (mode === 'files' && (task.worksheet || task.rubric.length > 0))) {
    add('check', (task.mustPass ? MUST_PASS_DONE : CHECK_DONE).includes(check), check === 'none' ? (fresh ? 'גרסה חדשה מחכה לבדיקה' : '') : CHECK_NOTE[check], 6)
  }

  const currentIndex = steps.findIndex((s) => !done.get(s.key))
  const view: Step[] = steps.map((s, i) => ({
    ...s,
    state: done.get(s.key) ? 'done' : i === currentIndex ? 'current' : 'todo',
  }))
  return {
    steps: view,
    current: view[currentIndex]?.key ?? null,
    doneCount: view.filter((s) => s.state === 'done').length,
    /** Every step is done (and there is at least one). */
    complete: view.length > 0 && currentIndex === -1,
    /** A task without steps (no video, worksheet or quiz): the customer marks it as done. */
    manual: view.length === 0,
    check,
    /** A newer upload (a new version) waits for its check. */
    fresh,
    mode,
    handIn,
    minutesLeft: view.filter((s) => s.state !== 'done').reduce((sum, s) => sum + s.minutes, 0),
  }
}

export type TaskFlow = ReturnType<typeof taskFlow>

// ---------- The one thing to do now ----------

export type Focus = {
  kind: 'diagnosis' | 'task' | 'finished'
  chapterId: string | null
  taskId: string | null
  step: StepKey | null
  title: string
  /** The action, as a button label. */
  cta: string
  /** One line: why this, now. */
  why: string
  minutes: number
  done: number
  total: number
}

const CTA: Record<StepKey, string> = {
  watch: 'צופים בשיעור',
  quiz: 'לחידון הקצר',
  practice: 'למסך העבודה',
  files: 'למילוי והגשה',
  check: 'לבדיקה של הבוחן',
}

const WHY: Record<StepKey, string> = {
  watch: 'קודם מבינים את הרעיון.',
  quiz: 'כמה שאלות קצרות, כדי לוודא שהרעיון יושב.',
  practice: 'עכשיו מפעילים את זה על העסק שלכם.',
  files: 'מעלים את הסרטון או הקובץ שהמשימה מבקשת.',
  check: 'הבוחן קורא את העבודה ואומר אם אפשר להתקדם, ומה ישפר אותה.',
}

/** The hand-in step says what is handed in. */
const FILES_FOCUS: Record<HandIn, { cta: string; why: string }> = {
  file: { cta: CTA.files, why: WHY.files },
  video: { cta: 'לצילום והגשה', why: 'מצלמים את הסרטון לפי השיעור ומעלים אותו. הבוחן צופה בו ואומר מה לשפר.' },
  both: { cta: 'למילוי, צילום והגשה', why: 'ממלאים את דף העבודה, מצלמים את הסרטון ומעלים את שניהם. הבוחן בודק את התכנון ואת הביצוע.' },
}
const ATTACH_FOCUS = { cta: 'להגשת הקובץ', why: 'מצרפים את הקובץ שהכנתם במשימה, ואז הבוחן בודק.' }

const CHECK_CTA: Partial<Record<CheckState, { cta: string; why: string }>> = {
  fix: { cta: 'לתיקון הממוקד', why: 'נשאר דבר מהותי אחד לסגור. הבוחן מראה בדיוק מה, ולרוב מציע תיקון מוכן.' },
  defense: { cta: 'לענות לבוחן', why: 'העבודה טובה. נשארו כמה שאלות קצרות לפני הציון הסופי.' },
  returned: { cta: 'לתיקון העבודה', why: 'ירין ואורן החזירו את העבודה עם הערות.' },
}
const FRESH_CTA = { cta: 'לבדיקה של הגרסה החדשה', why: 'העליתם גרסה חדשה. הבוחן בודק אותה ואומר מה השתפר.' }

export function focusFor(task: { title: string; id: string; flow: TaskFlow; practice: string }, chapterId: string): Focus {
  const { flow } = task
  const step = flow.current
  const special =
    step === 'check'
      ? flow.fresh && flow.check === 'none'
        ? FRESH_CTA
        : CHECK_CTA[flow.check]
      : step === 'files'
        ? flow.mode === 'form'
          ? flow.handIn === 'both'
            ? FILES_FOCUS.video
            : ATTACH_FOCUS
          : FILES_FOCUS[flow.handIn]
        : undefined
  const isDiagnosis = step === 'practice' && task.practice === 'diagnosis'
  return {
    kind: 'task',
    chapterId,
    taskId: task.id,
    step,
    title: task.title,
    cta: special?.cta ?? (isDiagnosis ? 'לאבחון העסק' : step ? CTA[step] : 'לסימון שסיימתם'),
    why: special?.why ?? (isDiagnosis ? 'התשובות שלכם קובעות את המסלול האישי שלכם.' : step ? WHY[step] : 'משימה קצרה בלי שלבים. סמנו כשסיימתם.'),
    minutes: flow.steps.find((s) => s.key === step)?.minutes ?? 10,
    done: flow.doneCount,
    total: flow.steps.length,
  }
}
