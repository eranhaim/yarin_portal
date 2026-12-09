import { model, Schema, type HydratedDocument, type InferSchemaType } from 'mongoose'
import type { Quiz, Worksheet } from '../game/content.ts'
import type { SkillKey } from '../game/rules.ts'
import { guessDocSlot } from '../docs/slots.ts'
import { isDocSlot, type DocSlotKey } from './BusinessDoc.ts'
import { isZoneKey, placeInZones, zonesOf, type ZoneKey } from '../game/zones.ts'

// A plan is a template: chapters that hold tasks.
// Each customer who gets the plan has their own task progress (see Customer.taskProgress), and sees
// the tasks that fit their track and stage (see game/tracks.ts).

export const PRACTICE_KINDS = ['worksheet', 'diagnosis'] as const
export const FILE_RULES = ['none', 'optional', 'required'] as const
/**
 * What the work of a task is handed in as (since 2026-12-06, Yarin's decision on lessons 13 and 14):
 *   file   the filled worksheet (or another file)
 *   video  a video; the worksheet only helps to prepare, and the examiner judges the video
 *   both   the filled worksheet (the plan) and a video (the execution); the examiner judges both
 */
export const HAND_INS = ['file', 'video', 'both'] as const
export type HandIn = (typeof HAND_INS)[number]
export const DEFAULT_PASS_SCORE = 70

const taskSchema = new Schema({
  title: { type: String, required: true, trim: true, maxlength: 200 },
  description: { type: String, trim: true, maxlength: 2000, default: '' },
  dueAt: { type: Date, default: null },
  // Game content (see game/content.ts): the skill the task trains, its in-app worksheet,
  // the lesson quiz and the criteria the AI reviewer checks.
  skill: { type: String, default: null },
  worksheet: { type: Schema.Types.Mixed, default: null },
  quiz: { type: Schema.Types.Mixed, default: null },
  rubric: { type: [String], default: [] },
  // How the task is done.
  practice: { type: String, enum: PRACTICE_KINDS, default: 'worksheet' },
  fileRule: { type: String, enum: FILE_RULES, default: 'optional' },
  handIn: { type: String, enum: HAND_INS, default: 'file' },
  // true: the task closes only when the work passes the check (or Yarin or Oren approve it), with no "move on".
  mustPass: { type: Boolean, default: false },
  passScore: { type: Number, min: 0, max: 100, default: DEFAULT_PASS_SCORE },
  minutes: { type: Number, default: null },
  // Who the task is for. Empty = everyone.
  tracks: { type: [String], default: [] },
  stages: { type: [String], default: [] },
  // The slot of "מסמכי העסק" where the work of this lesson goes (see docs/slots.ts). null = by the title.
  docSlot: { type: String, default: null },
  // The zone on the map (see game/zones.ts). null = the zone of the level.
  zone: { type: String, default: null },
  // The task's source document in Google Docs (Yarin's original). The customer opens a personal copy of it.
  docUrl: { type: String, trim: true, maxlength: 500, default: '' },
})

const chapterSchema = new Schema({
  title: { type: String, required: true, trim: true, maxlength: 200 },
  description: { type: String, trim: true, maxlength: 2000, default: '' },
  tasks: { type: [taskSchema], default: [] },
  // The zone on the map (see game/zones.ts). null = from the title.
  zone: { type: String, default: null },
})

/** Yarin's own words for a zone of the plan; an empty field keeps the words of the catalog. */
const zoneSchema = new Schema(
  {
    key: { type: String, required: true },
    title: { type: String, trim: true, maxlength: 80, default: '' },
    goal: { type: String, trim: true, maxlength: 400, default: '' },
    outcome: { type: String, trim: true, maxlength: 400, default: '' },
  },
  { _id: false },
)

const planSchema = new Schema(
  {
    title: { type: String, required: true, trim: true, maxlength: 200 },
    description: { type: String, trim: true, maxlength: 4000, default: '' },
    chapters: { type: [chapterSchema], default: [] },
    // true: the library shows every recorded lesson. false: only the lessons of open levels.
    libraryOpen: { type: Boolean, default: true },
    zones: { type: [zoneSchema], default: [] },
    // The league of the plan (participants compete on behavior and progress). Off until the team turns it on.
    league: { type: Boolean, default: false },
  },
  { timestamps: true },
)

export type PlanDoc = HydratedDocument<InferSchemaType<typeof planSchema>>
export type TaskDoc = PlanDoc['chapters'][number]['tasks'][number]

export const Plan = model('Plan', planSchema)

export type TaskProgress = {
  taskId: { toString(): string }
  startedAt?: Date | null
  completedAt?: Date | null
}

type Id = { toString(): string }

/** What decides which tasks a customer sees, and their status. A Customer document fits. */
export type Learner = {
  taskProgress: TaskProgress[]
  track?: string | null
  stage?: string | null
  /** Levels that Yarin or Oran opened by hand before the level before them was done. */
  openedChapters?: readonly { chapterId: Id }[] | null
  /** Lessons that are not needed for this customer: they do not hold the level. */
  skippedTasks?: readonly { taskId: Id }[] | null
  /** Open required follow-up tasks: each holds its level open until it is approved. */
  holds?: readonly { chapterId: Id; title: string }[] | null
}

const skippedOf = (learner: Learner) => new Set((learner.skippedTasks ?? []).map((s) => s.taskId.toString()))

/** The customer's tasks of a chapter that count for the level (not the ones marked as not needed). */
function countedTasks<T extends { _id: Id; tracks?: string[] | null; stages?: string[] | null }>(tasks: Iterable<T>, learner: Learner, skipped: Set<string>): T[] {
  return visibleTasks(tasks, learner).filter((task) => !skipped.has(task._id.toString()))
}

const fits = (list: string[] | null | undefined, value: string | null | undefined) =>
  !list || list.length === 0 || (typeof value === 'string' && list.includes(value))

/** The tasks that fit the customer. Before the diagnosis, only the shared base shows. */
export function visibleTasks<T extends { tracks?: string[] | null; stages?: string[] | null }>(tasks: Iterable<T>, learner: Learner): T[] {
  return [...tasks].filter((task) => fits(task.tracks, learner.track) && fits(task.stages, learner.stage))
}

/** Every task of the plan, for all tracks. */
export function planTaskIds(plan: PlanDoc): Set<string> {
  return new Set(plan.chapters.flatMap((chapter) => chapter.tasks.map((task) => task._id.toString())))
}

/** The customer's own tasks, in order. */
export function learnerTasks(plan: PlanDoc, learner: Learner): TaskDoc[] {
  return plan.chapters.flatMap((chapter) => visibleTasks(chapter.tasks, learner))
}

export function progressSummary(plan: PlanDoc, learner: Learner) {
  const skipped = skippedOf(learner)
  const ids = new Set(learnerTasks(plan, learner).flatMap((task) => (skipped.has(task._id.toString()) ? [] : [task._id.toString()])))
  let started = 0
  let completed = 0
  for (const entry of learner.taskProgress) {
    if (!ids.has(entry.taskId.toString())) continue
    if (entry.completedAt) completed++
    else if (entry.startedAt) started++
  }
  return { total: ids.size, started, completed }
}

export type ChapterState = 'completed' | 'current' | 'locked'

/**
 * Where the customer is on the map.
 * The current level is the first chapter with an open task, or with an open required follow-up task (the progress
 * lock, PDF task 46). Chapters before it are completed, chapters after it are locked, except the ones that Yarin or
 * Oran opened by hand. A chapter without tasks counts as completed. Lessons marked as not needed do not count.
 */
export function levelState(plan: PlanDoc, learner: Learner) {
  const done = new Set(learner.taskProgress.filter((p) => p.completedAt).map((p) => p.taskId.toString()))
  const skipped = skippedOf(learner)
  const opened = new Set((learner.openedChapters ?? []).map((o) => o.chapterId.toString()))
  const holds = new Map<string, string[]>()
  for (const h of learner.holds ?? []) holds.set(h.chapterId.toString(), [...(holds.get(h.chapterId.toString()) ?? []), h.title])
  const own = plan.chapters.map((chapter) => countedTasks(chapter.tasks, learner, skipped))
  const chapters = plan.chapters.map((chapter, i) => {
    const id = chapter._id.toString()
    const total = own[i]!.length
    const completed = own[i]!.filter((task) => done.has(task._id.toString())).length
    return { id, title: chapter.title, total, completed, held: holds.get(id) ?? [], opened: opened.has(id) }
  })
  const firstOpen = chapters.findIndex((c) => c.completed < c.total || c.held.length > 0)
  const index = firstOpen === -1 ? chapters.length : firstOpen
  const states: ChapterState[] = chapters.map((c, i) =>
    i < index ? 'completed' : i === index ? 'current' : !c.opened ? 'locked' : c.total > 0 && c.completed >= c.total ? 'completed' : 'current',
  )
  // position = the customer's place on the map: the index (in plan order, over their tasks) of the
  // first open task of the current chapter. It equals the number of tasks when the plan is finished.
  let position = 0
  own.forEach((tasks, i) => {
    if (i < index) position += tasks.length
    else if (i === index) {
      const open = tasks.findIndex((task) => !done.has(task._id.toString()))
      position += open === -1 ? tasks.length : open
    }
  })
  return {
    index,
    position,
    total: chapters.length,
    finished: chapters.length > 0 && index >= chapters.length,
    title: chapters[index]?.title ?? null,
    /** The required follow-up tasks that hold the current level (empty: nothing holds it). */
    heldBy: chapters[index]?.held ?? [],
    chapters: chapters.map((c, i) => ({ ...c, state: states[i]! })),
  }
}

export function toTaskView(task: TaskDoc) {
  return {
    id: task._id.toString(),
    title: task.title,
    description: task.description,
    dueAt: task.dueAt,
    skill: (task.skill as SkillKey | null) ?? null,
    worksheet: (task.worksheet as Worksheet | null) ?? null,
    quiz: (task.quiz as Quiz | null) ?? null,
    rubric: task.rubric ?? [],
    practice: task.practice,
    fileRule: task.fileRule,
    handIn: (task.handIn ?? 'file') as HandIn,
    mustPass: Boolean(task.mustPass),
    passScore: task.passScore,
    minutes: task.minutes ?? null,
    tracks: task.tracks ?? [],
    stages: task.stages ?? [],
    docSlot: docSlotOf(task),
    zone: isZoneKey(task.zone) ? task.zone : null,
    docUrl: task.docUrl ?? '',
  }
}

export type TaskView = ReturnType<typeof toTaskView>

/** The slot of "מסמכי העסק" for the lesson's work: the stored one, or a guess from the title. */
export const docSlotOf = (task: { title: string; docSlot?: string | null }): DocSlotKey => (isDocSlot(task.docSlot) ? task.docSlot : guessDocSlot(task.title))

/**
 * The zones of the plan and the place of every level and lesson in them. `zone` is Yarin's choice (null = automatic),
 * `zoneKey` the zone it is in.
 */
export function toPlanView(plan: PlanDoc) {
  const placed = placeInZones(plan.chapters)
  return {
    id: plan.id as string,
    title: plan.title,
    description: plan.description,
    libraryOpen: plan.libraryOpen,
    league: plan.league === true,
    zones: zonesOf(plan.zones),
    ownZones: (plan.zones ?? []).filter((z) => isZoneKey(z.key)).map((z) => ({ key: z.key as ZoneKey, title: z.title, goal: z.goal, outcome: z.outcome })),
    chapters: plan.chapters.map((chapter, i) => ({
      id: chapter._id.toString(),
      title: chapter.title,
      description: chapter.description,
      zone: isZoneKey(chapter.zone) ? chapter.zone : null,
      zoneKey: placed.chapters[i]!,
      tasks: chapter.tasks.map((task) => ({ ...toTaskView(task), zoneKey: placed.tasks.get(task._id.toString())! })),
    })),
    createdAt: plan.createdAt,
    updatedAt: plan.updatedAt,
  }
}

/** The customer's own plan, with their status on every task. */
export function toPlanProgressView(plan: PlanDoc, assignedAt: Date | null | undefined, learner: Learner) {
  const byTask = new Map(learner.taskProgress.map((entry) => [entry.taskId.toString(), entry]))
  const level = levelState(plan, learner)
  const skipped = skippedOf(learner)
  const placed = placeInZones(plan.chapters)
  return {
    ...toPlanView(plan),
    assignedAt: assignedAt ?? null,
    summary: progressSummary(plan, learner),
    level: { index: level.index, position: level.position, total: level.total, finished: level.finished, title: level.title, heldBy: level.heldBy },
    chapters: plan.chapters.map((chapter, i) => ({
      id: chapter._id.toString(),
      title: chapter.title,
      description: chapter.description,
      zone: isZoneKey(chapter.zone) ? chapter.zone : null,
      zoneKey: placed.chapters[i]!,
      state: level.chapters[i]!.state,
      completedCount: level.chapters[i]!.completed,
      /** The lessons that count (the ones marked as not needed do not). */
      countedTotal: level.chapters[i]!.total,
      held: level.chapters[i]!.held,
      opened: level.chapters[i]!.opened,
      tasks: visibleTasks(chapter.tasks, learner).map((task) => {
        const entry = byTask.get(task._id.toString())
        return {
          ...toTaskView(task),
          skipped: skipped.has(task._id.toString()),
          zoneKey: placed.tasks.get(task._id.toString())!,
          started: Boolean(entry?.startedAt),
          startedAt: entry?.startedAt ?? null,
          completed: Boolean(entry?.completedAt),
          completedAt: entry?.completedAt ?? null,
        }
      }),
    })),
  }
}
