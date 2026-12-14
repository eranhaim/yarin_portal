import { dueMonth } from '../game/business.ts'
import { israelDay } from '../game/crm.ts'
import type { TaskFlow } from '../game/flow.ts'
import { meetingGiver, meetingSource } from '../meetingTasks.ts'
import { AdiMeeting, AdiThread } from '../models/Adi.ts'
import { Boost, BoostReview, nextReviewOn } from '../models/Boost.ts'
import { CRM_OPEN_STATUSES, CrmLead, SalesPlan, salesPlanNumbers } from '../models/Business.ts'
import { ContentItem } from '../models/Content.ts'
import type { CustomerDoc } from '../models/Customer.ts'
import { FollowTask, sortFollowTasks, type FollowTaskDoc } from '../models/FollowTask.ts'
import { BusinessReport } from '../models/Game.ts'
import { learnerTasks, type PlanDoc } from '../models/Plan.ts'
import { ProfitPlan } from '../models/ProfitPlan.ts'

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
  /** The place in the list: lower comes first. */
  rank: number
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
  focus: { kind: string; chapterId: string | null; taskId: string | null; title: string; cta: string; done: number; total: number }
  chapters: { id: string; title: string; state: string; tasks: { id: string; title: string; completed: boolean; dueAt: Date | null; flow: TaskFlow }[] }[]
}

function lessonTasks(view: PlanViewLike, today: string): MyTask[] {
  const out: MyTask[] = []
  const item = (chapter: PlanViewLike['chapters'][number], index: number, task: PlanViewLike['chapters'][number]['tasks'][number], cta: string, rank: number): MyTask => {
    const due = dayOf(task.dueAt)
    const fix = task.flow.check === 'returned' || task.flow.check === 'fix'
    const done = task.flow.steps.filter((s) => s.state === 'done').length
    return {
      id: `lesson:${task.id}`,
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

function followTasks(tasks: FollowTaskDoc[], today: string): MyTask[] {
  return sortFollowTasks(tasks.filter((t) => t.status !== 'done')).map((t) => {
    const practice = t.source === 'coach'
    const due = dayOf(t.dueAt)
    const waiting = t.status === 'submitted'
    const late = Boolean(due && due < today && !waiting)
    const rank = practice ? 9 : waiting ? 10 : t.status === 'returned' ? 0 : t.required ? 1 : late ? 2 : t.priority === 'high' ? 3 : due ? 5 : 6
    return {
      id: `follow:${t.id as string}`,
      group: practice ? 'practice' : 'team',
      title: t.title,
      output: practice ? 'תרגול אישי. כשסיימתם, מסמנים שבוצע' : t.description ? clip(t.description.replace(/\s+/g, ' ')) : 'מגישים קובץ או כותבים מה עשיתם. ירין ואורן מאשרים',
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

export async function tasksOverview(customer: CustomerDoc, plan: PlanDoc | null): Promise<TasksOverview> {
  const today = israelDay()
  const weekAhead = addDays(today, 7)
  const weekAgoDay = addDays(today, -6)
  const weekAgo = new Date(Date.now() - 7 * DAY)
  const customerId = customer._id

  const [view, follow, meetings, thread, reports, followUps, content, salesPlan, weekLeads, weekCalls, weekClients, boosts, lastBoostReview, profit] = await Promise.all([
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
    SalesPlan.findOne({ customerId }).lean(),
    CrmLead.countDocuments({ customerId, receivedOn: { $gte: weekAgoDay, $lte: today } }),
    CrmLead.countDocuments({ customerId, meetingOn: { $gte: weekAgoDay, $lte: today } }),
    CrmLead.countDocuments({ customerId, status: 'won', wonOn: { $gte: weekAgoDay, $lte: today } }),
    Boost.find({ customerId, status: { $in: ['active', 'test'] } }).select('_id').limit(1).lean(),
    BoostReview.findOne({ customerId }).sort({ on: -1, createdAt: -1 }).select('on').lean(),
    ProfitPlan.findOne({ customerId }).select('nextStep nextOn nextDone').lean(),
  ])

  const tasks: MyTask[] = []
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
        group: 'team',
        title: clip(t.text.trim(), 200),
        output: m.goal ? `המטרה עד הפגישה הבאה: ${clip(m.goal.replace(/\s+/g, ' '), 110)}` : 'מבצעים עד הפגישה הבאה, ומעדכנים את ירין ואורן',
        from: `מ${meetingSource(m)}`,
        due,
        late,
        state: 'todo',
        stateLabel: 'מחכה לכם',
        where: { label: 'לסיכום הפגישה', path: '/coaching' },
        progress: null,
        required: false,
        urgent: false,
        isNew: false,
        rank: late ? 2 : 6,
      })
    })
  }

  // ---------- The running work of the business ----------
  const business = (id: string, title: string, output: string, from: string, where: MyTask['where'], extra: Partial<MyTask> = {}): MyTask => ({
    id: `business:${id}`,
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
      business('crm-followups', followUps.length === 1 ? 'פולואפ לליד אחד' : `פולואפ ל־${followUps.length} לידים`, 'הודעה או שיחה לכל ליד, ורישום של מה שקרה בכרטיס שלו', 'ה־CRM שלכם', { label: 'לפולואפים ב־CRM', path: '/business/crm' }, {
        due: oldest,
        late: overdue > 0,
        stateLabel: overdue > 0 ? `${overdue} באיחור` : 'להיום',
        rank: overdue > 0 ? 2 : 7,
      }),
    )
  }

  const month = dueMonth(reports)
  if (month) {
    tasks.push(business('numbers', `עדכון המספרים של ${monthName(month)}`, 'ההכנסות וההוצאות של החודש בטבלת הכספים. מדד העסק מתעדכן מהן', 'מדד העסק', { label: 'לטבלת הכספים', path: '/business/money' }, { rank: 7 }))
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
        `content:${String(c._id)}:${kind}`,
        `${kind === 'shoot' ? 'יום צילום' : 'פרסום'}: ${clip(c.title, 90)}`,
        kind === 'shoot' ? 'סרטון מצולם לפי התסריט שבכרטיס התוכן' : 'התוכן באוויר, והקישור שמור בכרטיס התוכן',
        'ניהול התוכן',
        { label: 'לכרטיס התוכן', path: `/business/content?card=${String(c._id)}` },
        { due: on, late, stateLabel: late ? 'באיחור' : on === today ? 'להיום' : 'השבוע', rank: late ? 2 : 8 },
      ),
    )
  }

  if (salesPlan) {
    const goal = salesPlanNumbers(salesPlan).week
    if (weekLeads < goal.leads || weekCalls < goal.calls || weekClients < goal.clients) {
      tasks.push(
        business('sales-week', 'יעד המכירות של השבוע', `${goal.leads} פניות, ${goal.calls} שיחות מכירה ו־${goal.clients} לקוחות חדשים בשבוע, לפי היעד ששמרתם`, 'מחשבון היעדים ב־CRM', { label: 'ל־CRM ולמכירות', path: '/business/crm' }, {
          stateLabel: 'השבוע',
          progress: { done: Math.min(weekLeads, goal.leads), total: goal.leads, label: 'פניות ב־7 הימים האחרונים' },
        }),
      )
    }
  }

  const reviewOn = nextReviewOn(lastBoostReview?.on ?? null, today, boosts.length > 0)
  if (reviewOn && reviewOn <= today) {
    tasks.push(business('boosts', 'בדיקת הבוסטים של השבועיים האחרונים', 'מה שיניתם ומה בודקים בפעם הבאה, כתוב בדף הבוסטים', 'ניתוח הבוסטים', { label: 'לדף הבוסטים', path: '/business/boosts' }, { due: reviewOn, late: reviewOn < today, stateLabel: reviewOn < today ? 'באיחור' : 'להיום' }))
  }

  if (profit?.nextStep?.trim() && !profit.nextDone) {
    const late = Boolean(profit.nextOn && profit.nextOn < today)
    tasks.push(
      business('profit-step', clip(profit.nextStep.trim(), 160), 'הצעד שהחלטתם עליו במחשבון הרווח. כשביצעתם, מסמנים שם שבוצע', 'מחשבון הרווח', { label: 'למחשבון הרווח', path: '/business/money/profit#decision' }, {
        due: profit.nextOn ?? null,
        late,
        stateLabel: late ? 'באיחור' : 'מחכה לכם',
        rank: late ? 2 : 8,
      }),
    )
  }

  const FAR = '9999-12-31'
  tasks.sort((a, b) => a.rank - b.rank || (a.due ?? FAR).localeCompare(b.due ?? FAR))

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

  const open = tasks.filter((t) => t.state !== 'waiting')
  return {
    main: open.filter((t) => t.group !== 'practice').slice(0, 3),
    tasks,
    done: done.slice(0, 12),
    nextMeeting,
    counts: { open: open.length, late: tasks.filter((t) => t.late).length, waiting: tasks.length - open.length },
    today,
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
    return `${i + 1}. [${GROUP_EN[t.group]}] "${t.title}": ${STATE_EN[t.state]}${due}. Done in the portal at: ${t.where.label} (${t.where.path.split('?')[0]}).`
  })
  return [
    '## Their task list ("המשימות שלי" in the portal: one list of lessons, personal tasks and running business work, in the order they see it)',
    'The first lines are the ones to start with. Point to the same order; when you send them to a task, name the screen where it is done. The list is computed from their real data: never add a task of your own to it.',
    ...lines,
    o.done.length ? `Finished in the last 7 days: ${o.done.map((d) => `"${d.title}"`).join(', ')}.` : '',
  ]
    .filter(Boolean)
    .join('\n')
}
