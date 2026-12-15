import { dueMonth } from '../game/business.ts'
import { israelDay } from '../game/crm.ts'
import type { TaskFlow } from '../game/flow.ts'
import { meetingGiver, meetingSource } from '../meetingTasks.ts'
import { AdiMeeting, AdiThread } from '../models/Adi.ts'
import { Boost, BoostReview, nextReviewOn } from '../models/Boost.ts'
import { CRM_OPEN_STATUSES, CrmLead } from '../models/Business.ts'
import { ContentItem } from '../models/Content.ts'
import type { CustomerDoc } from '../models/Customer.ts'
import { FollowTask, sortFollowTasks, type FollowTaskDoc } from '../models/FollowTask.ts'
import { BusinessReport } from '../models/Game.ts'
import { learnerTasks, type PlanDoc } from '../models/Plan.ts'
import { ProfitPlan } from '../models/ProfitPlan.ts'
import { WorkPlan, type WorkPlanDoc } from '../models/WorkPlan.ts'
import { salesWorkOn, weeklyGoal, type WeeklyGoal } from './goal.ts'
import { byImportance, defaultMinutes, isLevel, LEVEL_LABEL, levelOf, mergeDuplicates, TRACK_LABEL, trackOf, whyOf, type Level, type TaskKind, type Track } from './priority.ts'

// "המשימות שלי" (Yarin, 10 Dec, item 17): one list of what the customer has to do now, from three places: the
// lessons of the plan, the personal tasks from Yarin and Oran (after a check or a meeting), and the running work of
// the business (follow-ups in the CRM, content days, the month's numbers, the weekly sales goal).
// Each line says what the task is, the output that is expected, until when, and where it is done.
//
// The list is computed from what is already in the system, on every read: nothing is stored, and no task is created
// for the customer. A line changes or leaves the list by itself when the customer does the work in its own screen.
// Adi reads the same list (adi/context.ts), so she speaks about the tasks in the order the customer sees them.

export type MyTaskGroup = 'lesson' | 'team' | 'business' | 'practice'
/** todo: waits for the customer. fix: came back with notes. waiting: handed in, the team's turn. */
export type MyTaskState = 'todo' | 'fix' | 'waiting' | 'done'

export type MyTask = {
  id: string
  group: MyTaskGroup
  title: string
  /** The output that is expected, in one line. */
  output: string
  /** Where the task came from. */
  from: string
  /** An Israel day ("YYYY-MM-DD"), or null when the task has no date. */
  due: string | null
  late: boolean
  state: MyTaskState
  stateLabel: string
  /** Where it is done: the button's label and the page. */
  where: { label: string; path: string }
  progress: { done: number; total: number; label: string } | null
  required: boolean
  urgent: boolean
  isNew: boolean
  /** The place in the list inside its level of importance: lower comes first. */
  rank: number
  /** The level of importance P1–P4 (tasks/priority.ts): the one in force, the one by rule, and whether it was set by hand. */
  level: Level
  levelAuto: Level
  levelManual: boolean
  levelLabel: string
  /** The income track (P1) or the track that builds the business. */
  track: Track
  trackLabel: string
  /** The time it takes, in minutes (given by the team, or the usual time of such a task). */
  minutes: number
  /** Why it matters, in one line. */
  why: string
  /** The other places of the same task, when two lines were joined into one (a lesson and a task from a meeting). */
  also: { label: string; path: string }[]
  /** How many lines were joined into this one (1: none). */
  merged: number
  /** The page that a personal task is tied to by hand. */
  link: string | null
  /**
   * A line that stays open all week (the weekly sales goal): the customer already worked on it today. The plan of
   * the day counts it as done for today, and it comes back tomorrow.
   */
  doneToday?: boolean
}

/** A line before its level, its time and its reason are worked out. */
type RawTask = Omit<MyTask, 'level' | 'levelAuto' | 'levelManual' | 'levelLabel' | 'track' | 'trackLabel' | 'minutes' | 'why' | 'also' | 'merged' | 'link'> & {
  kind: TaskKind
  /** More text of the task, for the rules of the level. */
  text?: string
  /** A level set by hand on the task's own document. */
  manual?: Level | null
  minutes?: number | null
  link?: string | null
  /** How many items the line stands for (follow-ups), for the time. */
  n?: number
}

/** Adds the level, the track, the time and the reason. A level set by hand (on the task or in the work plan) wins. */
function finish(raw: RawTask, levels: Map<string, Level>): MyTask {
  const { kind, text, manual, minutes, link, n, ...task } = raw
  const importance = levelOf({ kind, title: task.title, text, manual: manual ?? levels.get(task.id) ?? null, urgent: task.urgent, required: task.required })
  return {
    ...task,
    level: importance.level,
    levelAuto: importance.auto,
    levelManual: importance.manual,
    levelLabel: LEVEL_LABEL[importance.level],
    track: trackOf(importance.level),
    trackLabel: TRACK_LABEL[trackOf(importance.level)],
    minutes: minutes && minutes > 0 ? minutes : defaultMinutes(kind, n),
    why: whyOf(kind, importance.level),
    also: [],
    merged: 1,
    link: link || null,
  }
}

export type TasksOverview = {
  /** The one to three tasks to start with. */
  main: MyTask[]
  /** Every open task, in order. */
  tasks: MyTask[]
  /** What was finished in the last 7 days. */
  done: { id: string; group: MyTaskGroup; title: string; on: string; path: string }[]
  nextMeeting: { at: Date; with: string; url: string } | null
  counts: { open: number; late: number; waiting: number }
  today: string
  /** The weekly business goal and what was done of it (tasks/goal.ts). */
  goal: WeeklyGoal
}

const DAY = 86_400_000
const dayOf = (d: Date | null | undefined) => (d ? israelDay(new Date(d)) : null)
const addDays = (day: string, n: number) => {
  const d = new Date(`${day}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}
const MONTHS = ['ינואר', 'פברואר', 'מרץ', 'אפריל', 'מאי', 'יוני', 'יולי', 'אוגוסט', 'ספטמבר', 'אוקטובר', 'נובמבר', 'דצמבר']
const monthName = (key: string) => MONTHS[Number(key.slice(5, 7)) - 1] ?? key
const clip = (text: string, max = 140) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text)

// ---------- The lessons ----------

/** What a lesson's task hands in, in the customer's words. */
function lessonOutput(flow: Pick<TaskFlow, 'mode' | 'handIn'>): string {
  if (flow.mode === 'diagnosis') return 'שאלון האבחון מלא'
  if (flow.mode === 'none') return 'צפייה בשיעור ומעבר על הנקודות שלו'
  if (flow.handIn === 'video') return 'סרטון שצילמתם לפי השיעור'
  if (flow.handIn === 'both') return 'דף עבודה מלא וסרטון'
  return flow.mode === 'form' ? 'דף העבודה של השיעור, מלא על העסק שלכם' : 'קובץ המשימה, מלא על העסק שלכם'
}

type PlanViewLike = {
  focus: { kind: string; chapterId: string | null; taskId: string | null; title: string; cta: string; done: number; total: number; minutes?: number }
  chapters: { id: string; title: string; state: string; tasks: { id: string; title: string; completed: boolean; dueAt: Date | null; flow: TaskFlow }[] }[]
}

function lessonTasks(view: PlanViewLike, today: string): RawTask[] {
  const out: RawTask[] = []
  const item = (chapter: PlanViewLike['chapters'][number], index: number, task: PlanViewLike['chapters'][number]['tasks'][number], cta: string, rank: number): RawTask => {
    const due = dayOf(task.dueAt)
    const fix = task.flow.check === 'returned' || task.flow.check === 'fix'
    const done = task.flow.steps.filter((s) => s.state === 'done').length
    return {
      id: `lesson:${task.id}`,
      kind: fix ? 'lesson-fix' : 'lesson',
      minutes: view.focus.taskId === task.id ? view.focus.minutes : null,
      group: 'lesson',
      title: task.title,
      output: lessonOutput(task.flow),
      from: `שלב ${index + 1} · ${chapter.title}`,
      due,
      late: Boolean(due && due < today),
      state: fix ? 'fix' : 'todo',
      stateLabel: task.flow.check === 'returned' ? 'חזר לתיקון מירין ואורן' : task.flow.check === 'fix' ? 'הבוחן ביקש תיקון' : done > 0 ? 'באמצע' : 'מחכה לכם',
      where: { label: cta, path: `/level/${chapter.id}/task/${task.id}` },
      progress: task.flow.steps.length > 0 ? { done, total: task.flow.steps.length, label: 'צעדים' } : null,
      required: false,
      urgent: false,
      isNew: false,
      rank: task.flow.check === 'returned' ? 0 : rank,
    }
  }
  const { focus } = view
  if (focus.kind === 'diagnosis') {
    out.push({
      id: 'lesson:diagnosis',
      kind: 'diagnosis',
      group: 'lesson',
      title: focus.title,
      output: lessonOutput({ mode: 'diagnosis', handIn: 'file' }),
      from: 'פתיחת המסלול',
      due: null,
      late: false,
      state: 'todo',
      stateLabel: 'מחכה לכם',
      where: { label: focus.cta, path: '/diagnosis' },
      progress: null,
      required: false,
      urgent: false,
      isNew: false,
      rank: 4,
    })
  }
  view.chapters.forEach((chapter, index) => {
    if (chapter.state === 'locked') return
    for (const task of chapter.tasks) {
      if (focus.kind === 'task' && task.id === focus.taskId) out.push(item(chapter, index, task, focus.cta, 4))
      // Work that came back with notes, also of a lesson that is not the next one.
      else if (task.flow.check === 'returned') out.push(item(chapter, index, task, 'לתיקון העבודה', 0))
    }
  })
  return out
}

// ---------- The personal tasks from Yarin and Oran ----------

const HE_DAY = (d: Date) => new Intl.DateTimeFormat('he-IL', { timeZone: 'Asia/Jerusalem', day: 'numeric', month: 'numeric' }).format(d)

function followSource(t: FollowTaskDoc): string {
  if (t.source === 'coach') return 'תרגול שבחרתם אצל המאמן'
  if (t.source === 'meeting' && t.sourceTitle) return `מ${t.sourceTitle}`
  if (t.source === 'review' && t.sourceTitle) return `מהבדיקה של "${clip(t.sourceTitle, 60)}"`
  return `מ${t.by || 'ירין ואורן'} · ${HE_DAY(t.createdAt)}`
}

function followTasks(tasks: FollowTaskDoc[], today: string): RawTask[] {
  return sortFollowTasks(tasks.filter((t) => t.status !== 'done')).map((t) => {
    const practice = t.source === 'coach'
    const due = dayOf(t.dueAt)
    const waiting = t.status === 'submitted'
    const late = Boolean(due && due < today && !waiting)
    const rank = practice ? 9 : waiting ? 10 : t.status === 'returned' ? 0 : t.required ? 1 : late ? 2 : t.priority === 'high' ? 3 : due ? 5 : 6
    return {
      id: `follow:${t.id as string}`,
      kind: practice ? 'practice' : 'team',
      text: t.description,
      manual: isLevel(t.level) ? t.level : null,
      minutes: t.minutes ?? null,
      link: t.link || null,
      group: practice ? 'practice' : 'team',
      title: t.title,
      output: t.result?.trim() ? clip(t.result.trim().replace(/\s+/g, ' '), 200) : practice ? 'תרגול אישי. כשסיימתם, מסמנים שבוצע' : t.description ? clip(t.description.replace(/\s+/g, ' ')) : 'מסמנים שבוצע ומגישים לבדיקה. ירין ואורן מאשרים',
      from: followSource(t),
      due,
      late,
      state: waiting ? 'waiting' : t.status === 'returned' ? 'fix' : 'todo',
      stateLabel: practice ? 'תרגול פתוח' : waiting ? 'הוגש · מחכה לירין ואורן' : t.status === 'returned' ? 'חזר לתיקון' : 'מחכה לכם',
      where: { label: practice ? 'לתרגול' : waiting ? 'לצפייה בהגשה' : t.status === 'returned' ? 'לתיקון והגשה' : 'לביצוע והגשה', path: `/focus/${t.id as string}` },
      progress: null,
      required: Boolean(t.required),
      urgent: t.priority === 'high',
      isNew: !t.customerSeenAt,
      rank,
    }
  })
}

// ---------- The whole list ----------

export async function tasksOverview(customer: CustomerDoc, plan: PlanDoc | null, opts: { workPlan?: WorkPlanDoc | null } = {}): Promise<TasksOverview> {
  const today = israelDay()
  const weekAhead = addDays(today, 7)
  const weekAgo = new Date(Date.now() - 7 * DAY)
  const customerId = customer._id

  const [view, follow, meetings, thread, reports, followUps, content, boosts, lastBoostReview, profit, workPlan] = await Promise.all([
    // The plan view is the same one the home screen reads, so the lesson line always matches the mission card.
    plan ? import('../routes/me/shared.ts').then((m) => m.planView(customer, plan)).catch(() => null) : null,
    FollowTask.find({ customerId, $or: [{ status: { $ne: 'done' } }, { doneAt: { $gte: weekAgo } }] }).limit(80),
    AdiMeeting.find({ customerId, shared: { $ne: false } }).sort({ at: -1 }).limit(4),
    AdiThread.findOne({ customerId }).select('nextMeetingAt nextMeetingWith meetUrl meetFor'),
    BusinessReport.find({ customerId }).select('month baseline').lean(),
    CrmLead.find({ customerId, followUpOn: { $ne: null, $lte: today }, optOut: { $ne: true }, status: { $in: CRM_OPEN_STATUSES } }).select('followUpOn').lean(),
    ContentItem.find({
      customerId,
      $or: [
        { stage: { $in: ['idea', 'script', 'shoot'] }, shootOn: { $ne: null, $lte: weekAhead } },
        { stage: { $ne: 'published' }, publishOn: { $ne: null, $lte: weekAhead } },
      ],
    })
      .select('title stage shootOn publishOn')
      .limit(40)
      .lean(),
    Boost.find({ customerId, status: { $in: ['active', 'test'] } }).select('_id').limit(1).lean(),
    BoostReview.findOne({ customerId }).sort({ on: -1, createdAt: -1 }).select('on').lean(),
    ProfitPlan.findOne({ customerId }).select('nextStep nextOn nextDone').lean(),
    opts.workPlan !== undefined ? opts.workPlan : WorkPlan.findOne({ customerId }),
  ])
  const goal = await weeklyGoal(customerId, workPlan, today)

  const tasks: RawTask[] = []
  if (view) tasks.push(...lessonTasks(view as unknown as PlanViewLike, today))
  tasks.push(...followTasks(follow, today))

  // The tasks of the meeting summaries that have no follow-up task of their own: they are done until the next meeting.
  for (const m of meetings) {
    const due = dayOf(m.due)
    m.tasks.forEach((t) => {
      // A task with a follow-up task of its own is already in the list above (or approved and closed).
      if (t.doneAt || !t.text?.trim() || t.followTaskId) return
      const late = Boolean(due && due < today)
      tasks.push({
        id: `meeting:${m.id as string}:${t._id.toString()}`,
        kind: 'meeting',
        text: t.details ?? '',
        manual: isLevel(t.level) ? t.level : null,
        group: 'team',
        title: clip(t.text.trim(), 200),
        output: t.details?.trim() ? clip(t.details.trim().replace(/\s+/g, ' ')) : m.goal ? `המטרה עד הפגישה הבאה: ${clip(m.goal.replace(/\s+/g, ' '), 110)}` : 'מבצעים עד הפגישה הבאה, ומעדכנים את ירין ואורן',
        from: `מ${meetingSource(m)}`,
        due,
        late,
        state: 'todo',
        stateLabel: 'מחכה לכם',
        where: { label: 'לביצוע והגשה', path: `/focus/meeting/${m.id as string}/${t._id.toString()}` },
        progress: null,
        required: false,
        urgent: false,
        isNew: false,
        rank: late ? 2 : 6,
      })
    })
  }

  // ---------- The running work of the business ----------
  const business = (kind: TaskKind, id: string, title: string, output: string, from: string, where: MyTask['where'], extra: Partial<RawTask> = {}): RawTask => ({
    id: `business:${id}`,
    kind,
    group: 'business',
    title,
    output,
    from,
    due: null,
    late: false,
    state: 'todo',
    stateLabel: 'מחכה לכם',
    where,
    progress: null,
    required: false,
    urgent: false,
    isNew: false,
    rank: 8,
    ...extra,
  })

  if (followUps.length > 0) {
    const overdue = followUps.filter((l) => l.followUpOn! < today).length
    const oldest = followUps.reduce((min, l) => (l.followUpOn! < min ? l.followUpOn! : min), today)
    tasks.push(
      business('crm-followups', 'crm-followups', followUps.length === 1 ? 'פולואפ לליד אחד' : `פולואפ ל־${followUps.length} לידים`, 'הודעה או שיחה לכל ליד, ורישום של מה שקרה בכרטיס שלו', 'ה־CRM שלכם', { label: 'לפולואפים ב־CRM', path: '/business/crm' }, {
        due: oldest,
        late: overdue > 0,
        stateLabel: overdue > 0 ? `${overdue} באיחור` : 'להיום',
        rank: overdue > 0 ? 2 : 7,
        n: followUps.length,
      }),
    )
  }

  const month = dueMonth(reports)
  if (month) {
    tasks.push(business('numbers', 'numbers', `עדכון המספרים של ${monthName(month)}`, 'ההכנסות וההוצאות של החודש בטבלת הכספים. מדד העסק מתעדכן מהן', 'מדד העסק', { label: 'לטבלת הכספים', path: '/business/money' }, { rank: 7 }))
  }

  const contentLines = content
    .flatMap((c) => {
      const shoot = c.shootOn && c.shootOn <= weekAhead && ['idea', 'script', 'shoot'].includes(c.stage) ? [{ c, kind: 'shoot' as const, on: c.shootOn }] : []
      const publish = c.publishOn && c.publishOn <= weekAhead && c.stage !== 'published' ? [{ c, kind: 'publish' as const, on: c.publishOn }] : []
      // One line per piece of content: the nearest day.
      return [...shoot, ...publish].sort((a, b) => a.on.localeCompare(b.on)).slice(0, 1)
    })
    .sort((a, b) => a.on.localeCompare(b.on))
    .slice(0, 5)
  for (const { c, kind, on } of contentLines) {
    const late = on < today
    tasks.push(
      business(
        kind === 'shoot' ? 'content-shoot' : 'content-publish',
        `content:${String(c._id)}:${kind}`,
        `${kind === 'shoot' ? 'יום צילום' : 'פרסום'}: ${clip(c.title, 90)}`,
        kind === 'shoot' ? 'סרטון מצולם לפי התסריט שבכרטיס התוכן' : 'התוכן באוויר, והקישור שמור בכרטיס התוכן',
        'ניהול התוכן',
        { label: 'לכרטיס התוכן', path: `/business/content?card=${String(c._id)}` },
        { due: on, late, stateLabel: late ? 'באיחור' : on === today ? 'להיום' : 'השבוע', rank: late ? 2 : 8 },
      ),
    )
  }

  // The weekly business goal (tasks/goal.ts): while a target of leads, calls or deals is open, the goal is a line of
  // the income track. It comes from Yarin and Oran, or from the customer's own sales plan.
  const funnel = goal.metrics.filter((m) => (m.key === 'leads' || m.key === 'calls' || m.key === 'deals') && m.target !== null && m.target > 0)
  const openTargets = funnel.filter((m) => (m.value ?? 0) < m.target!)
  // The line stays open all week, so the day needs its own answer: did they work on sales today?
  const salesToday = openTargets.length > 0 || (funnel.length === 0 && goal.readiness !== 'research') ? await salesWorkOn(customerId, today) : false
  if (openTargets.length > 0) {
    const first = openTargets[0]!
    tasks.push(
      business('sales-week', 'sales-week', `יעד השבוע: ${goal.headline}`, funnel.map((m) => `${m.target} ${m.label}`).join(', ') + ' עד סוף השבוע', goal.setBy ? `היעד השבועי מ${goal.setBy}` : 'היעד השבועי שלכם', { label: 'ל־CRM ולמכירות', path: '/business/crm' }, {
        stateLabel: 'השבוע',
        due: goal.week.to,
        progress: { done: Math.min(first.value ?? 0, first.target!), total: first.target!, label: `${first.label} השבוע` },
        doneToday: salesToday,
      }),
    )
  } else if (funnel.length === 0 && goal.readiness !== 'research') {
    // Two tracks side by side (Yarin, 15 Dec): a customer who can already give the service does not wait for the end
    // of the lessons to make leads, calls and sales. With no number to reach, the income track is still one open line.
    tasks.push(
      business('sales-week', 'sales-week', `מסלול ההכנסות: ${goal.headline}`, 'פניות חדשות, פולואפים ושיחות שנרשמו השבוע ב־CRM', goal.readinessBy === 'team' ? 'ירין ואורן פתחו לכם את מסלול ההכנסות' : 'מסלול ההכנסות שלכם', { label: 'ל־CRM ולמכירות', path: '/business/crm' }, {
        stateLabel: 'השבוע',
        due: goal.week.to,
        doneToday: salesToday,
      }),
    )
  }

  const reviewOn = nextReviewOn(lastBoostReview?.on ?? null, today, boosts.length > 0)
  if (reviewOn && reviewOn <= today) {
    tasks.push(business('boosts', 'boosts', 'בדיקת הבוסטים של השבועיים האחרונים', 'מה שיניתם ומה בודקים בפעם הבאה, כתוב בדף הבוסטים', 'ניתוח הבוסטים', { label: 'לדף הבוסטים', path: '/business/boosts' }, { due: reviewOn, late: reviewOn < today, stateLabel: reviewOn < today ? 'באיחור' : 'להיום' }))
  }

  if (profit?.nextStep?.trim() && !profit.nextDone) {
    const late = Boolean(profit.nextOn && profit.nextOn < today)
    tasks.push(
      business('profit-step', 'profit-step', clip(profit.nextStep.trim(), 160), 'הצעד שהחלטתם עליו במחשבון הרווח. כשביצעתם, מסמנים שם שבוצע', 'מחשבון הרווח', { label: 'למחשבון הרווח', path: '/business/money/profit#decision' }, {
        due: profit.nextOn ?? null,
        late,
        stateLabel: late ? 'באיחור' : 'מחכה לכם',
        rank: late ? 2 : 8,
      }),
    )
  }

  // One line for one task, then the order: by the level of importance, and inside a level by what is most pressing.
  const levels = new Map<string, Level>((workPlan?.levels ?? []).map((l) => [l.key, l.level as Level]))
  const FAR = '9999-12-31'
  const ordered = mergeDuplicates(tasks.map((t) => finish(t, levels)).sort((a, b) => a.rank - b.rank || (a.due ?? FAR).localeCompare(b.due ?? FAR))).sort(byImportance)

  // What was finished in the last 7 days: lessons and approved personal tasks.
  const done: TasksOverview['done'] = []
  if (plan) {
    const lessons = new Map(plan.chapters.flatMap((ch) => ch.tasks.map((t) => [t._id.toString(), { title: t.title, path: `/level/${ch._id.toString()}/task/${t._id.toString()}` }] as const)))
    const mine = new Set(learnerTasks(plan, customer).map((t) => t._id.toString()))
    for (const p of customer.taskProgress) {
      const id = p.taskId.toString()
      const lesson = lessons.get(id)
      if (p.completedAt && p.completedAt >= weekAgo && lesson && mine.has(id)) done.push({ id: `lesson:${id}`, group: 'lesson', title: lesson.title, on: israelDay(p.completedAt), path: lesson.path })
    }
  }
  for (const t of follow) {
    if (t.status === 'done' && t.doneAt && t.doneAt >= weekAgo) done.push({ id: `follow:${t.id as string}`, group: t.source === 'coach' ? 'practice' : 'team', title: t.title, on: israelDay(t.doneAt), path: `/focus/${t.id as string}` })
  }
  done.sort((a, b) => b.on.localeCompare(a.on))

  const at = thread?.nextMeetingAt
  const nextMeeting =
    at && at.getTime() >= Date.now() - 2 * 3_600_000
      ? { at, with: meetingGiver({ with: thread.nextMeetingWith || 'both' }), url: thread.meetUrl && thread.meetFor?.getTime() === at.getTime() ? thread.meetUrl : '' }
      : null

  const open = ordered.filter((t) => t.state !== 'waiting')
  return {
    main: open.filter((t) => t.group !== 'practice').slice(0, 3),
    tasks: ordered,
    done: done.slice(0, 12),
    nextMeeting,
    counts: { open: open.length, late: ordered.filter((t) => t.late).length, waiting: ordered.length - open.length },
    today,
    goal,
  }
}

const GROUP_EN: Record<MyTaskGroup, string> = { lesson: 'lesson of the program', team: 'personal task from Yarin and Oran', business: 'running work of the business', practice: 'practice from an AI coach' }
const STATE_EN: Record<MyTaskState, string> = { todo: 'waits for the participant', fix: 'came back for a fix', waiting: 'handed in, waits for Yarin or Oran', done: 'done' }

/**
 * The same list, for Adi: the order the participant sees on "המשימות שלי", so she points to the same first task and
 * names the place where it is done.
 */
export function tasksOverviewText(o: TasksOverview): string {
  if (o.tasks.length === 0) return '## Their task list ("המשימות שלי" in the portal)\nNothing is open now.'
  const lines = o.tasks.slice(0, 14).map((t, i) => {
    const due = t.due ? `, due ${t.due}${t.late ? ' (LATE)' : ''}` : ''
    return `${i + 1}. [P${t.level} ${t.track === 'income' ? 'income track' : 'business-building track'}; ${GROUP_EN[t.group]}] "${t.title}": ${STATE_EN[t.state]}${due}. Done in the portal at: ${t.where.label} (${t.where.path.split('?')[0]}).`
  })
  return [
    '## Their task list ("המשימות שלי" in the portal: one list of lessons, personal tasks and running business work, in the order they see it)',
    'The list is ordered by importance: P1 creates income (leads, follow-ups, sales calls, deals, collection), P2 removes a blocker that holds income back, P3 builds the business, P4 is a non-urgent improvement. The first lines are the ones to start with. Point to the same order; when you send them to a task, name the screen where it is done. The list is computed from their real data: never add a task of your own to it.',
    ...lines,
    o.done.length ? `Finished in the last 7 days: ${o.done.map((d) => `"${d.title}"`).join(', ')}.` : '',
  ]
    .filter(Boolean)
    .join('\n')
}
