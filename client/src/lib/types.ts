// Shapes of the data the API returns.

import type { PersonId } from '../components/person/people'

export type TaskStatus = 'not_started' | 'started' | 'completed'
export type ChapterState = 'completed' | 'current' | 'locked'

export type Asset = {
  id: string
  kind: 'video' | 'file'
  title: string
  fileName: string
  contentType: string
  size: number
  durationSeconds: number | null
  taskId: string | null
  order: number
  url: string | null
  downloadUrl: string | null
  posterUrl: string | null
}

/** position = the customer's square on the board (index over all tasks; the task count when finished). */
export type LevelInfo = {
  index: number
  position: number
  total: number
  finished: boolean
  title: string | null
  /** Required follow-up tasks that hold the current level (PDF task 46). Only in the full plan view. */
  heldBy?: string[]
}

export type CustomerSelf = {
  id: string
  name: string
  email: string
  phone: string
  /** WhatsApp messages from the program are on. */
  whatsapp: boolean
  company: string
  avatarUrl: string | null
  /** A temporary password: the customer must choose their own before anything else. */
  mustChangePassword?: boolean
}

/** An admin looks at the customer's screens, read-only (PDF task 31): who, and until when. */
export type ViewAs = { admin: string; until: string; /** Edit mode: the admin may change the customer's fields (each change shows a badge). */ edit?: boolean }

export type CustomerPlanSummary = {
  id: string
  title: string
  assignedAt: string | null
  total: number
  started: number
  completed: number
  level: LevelInfo
}

/** One of the customer's plans. The active one is what the customer sees now. */
export type AssignedPlan = { id: string; title: string; assignedAt: string | null; active: boolean; total: number; started: number; completed: number }

export type AdminCustomer = CustomerSelf & {
  notes: string
  gender: 'male' | 'female' | null
  /** Adi's status (in the customers list). */
  adi?: { status: AdiLevel; reason: string } | null
  active: boolean
  lastLoginAt: string | null
  createdAt: string
  route: { track: TrackKey | null; stage: StageKey | null; bottleneck: BottleneckKey | null; by: 'diagnosis' | 'admin' | null }
  /** The responsible coach (an admin id); null = every admin gets the hand-overs. */
  coachId?: string | null
  plan: CustomerPlanSummary | null
  plans: AssignedPlan[]
}

export type PlanTask = {
  id: string
  title: string
  description: string
  dueAt: string | null
  /** Game content (admin view has everything; customers get the quiz without answers). */
  skill?: SkillKey | null
  worksheet?: Worksheet | null
  quiz?: Quiz | PublicQuiz | null
  rubric?: string[]
  practice?: 'worksheet' | 'diagnosis'
  fileRule?: 'none' | 'optional' | 'required'
  /** What the work is handed in as: the filled worksheet, a video, or both. */
  handIn?: HandIn
  /** The task closes only when the work passes the check (no "move on"). */
  mustPass?: boolean
  passScore?: number
  minutes?: number | null
  /** Who the task is for; empty = everyone. */
  tracks?: TrackKey[]
  stages?: StageKey[]
  /** The place of the task's work in "מסמכי העסק". */
  docSlot?: DocSlotKey
  /** The zone on the map Yarin chose; null = the zone of the level. */
  zone?: ZoneKey | null
  /** Yarin's source document in Google Docs (admin view only). */
  docUrl?: string
  /** The zone the lesson is in. */
  zoneKey?: ZoneKey
}
export type PlanChapter = {
  id: string
  title: string
  description: string
  tasks: PlanTask[]
  /** The zone on the map Yarin chose; null = from the title. */
  zone?: ZoneKey | null
  /** The zone the level is in. */
  zoneKey?: ZoneKey
}

/** The fields of the business on the map, in the order of the journey (see server/src/game/zones.ts). */
export type ZoneKey = 'diagnosis' | 'research' | 'offer' | 'brand' | 'content' | 'content30' | 'leads' | 'sales' | 'service' | 'finance' | 'growth'
export type Zone = { key: ZoneKey; title: string; goal: string; outcome: string }

export type Plan = {
  id: string
  title: string
  description: string
  libraryOpen: boolean
  /** The league of the plan is on (the customers compete and see the profiles of each other). */
  league: boolean
  /** Every zone of the journey, with the plan's own words. */
  zones?: Zone[]
  /** Only the words Yarin changed (empty fields keep the catalog). */
  ownZones?: Zone[]
  /** The words of the catalog for every zone (admin only): what an empty field shows. */
  zoneCatalog?: Zone[]
  chapters: PlanChapter[]
  createdAt: string
  updatedAt: string
  customerCount: number
}

export type PlanListItem = {
  id: string
  title: string
  description: string
  chapterCount: number
  taskCount: number
  customerCount: number
  updatedAt: string
}

export type ProgressTask = PlanTask & {
  /** Yarin or Oran marked the lesson as not needed for this customer: it does not hold the level. */
  skipped?: boolean
  started: boolean
  startedAt: string | null
  completed: boolean
  completedAt: string | null
}

export type ProgressChapter = Omit<PlanChapter, 'tasks'> & {
  state: ChapterState
  completedCount: number
  /** The lessons that count for the level (without the ones marked as not needed). */
  countedTotal?: number
  /** Titles of the required follow-up tasks that hold this level open. */
  held?: string[]
  /** Yarin or Oran opened the level by hand. */
  opened?: boolean
  tasks: ProgressTask[]
}

export type PlanProgress = Omit<Plan, 'chapters' | 'customerCount'> & {
  assignedAt: string | null
  summary: { total: number; started: number; completed: number }
  level: LevelInfo
  chapters: ProgressChapter[]
}

/** A homework file a customer handed in for a task. */
export type Submission = {
  id: string
  customerId: string
  planId: string
  taskId: string
  planTitle: string
  chapterTitle: string
  taskTitle: string
  fileName: string
  contentType: string
  size: number
  note: string
  createdAt: string
  seenAt: string | null
  url: string | null
  downloadUrl: string | null
}

/** A submission in the admin inbox, with who sent it. */
export type InboxSubmission = Submission & { customer: { id: string; name: string; avatarUrl: string | null } | null }

export type SubmissionSummary = { unread: number; byCustomer: Record<string, number>; latestAt: string | null }

// ---------- The learning path of a task ----------

export type StepKey = 'watch' | 'quiz' | 'practice' | 'files' | 'check'
export type Step = { key: StepKey; label: string; state: 'done' | 'current' | 'todo'; note: string; minutes: number }
export type CheckState = 'none' | 'fix' | 'defense' | 'passed' | 'returned' | 'approved' | 'accepted' | 'waiting'
export type HandIn = 'file' | 'video' | 'both'
export type TaskFlow = {
  steps: Step[]
  current: StepKey | null
  doneCount: number
  complete: boolean
  /** A task without steps: the customer marks it as done. */
  manual: boolean
  check: CheckState
  /** A newer upload (a new version) waits for its check. */
  fresh: boolean
  /** How the work is done: the opening diagnosis, the in-app work screen, files, or nothing to hand in. */
  mode: 'diagnosis' | 'form' | 'files' | 'none'
  handIn: HandIn
  minutesLeft: number
}

/** The one thing to do now. */
export type Focus = {
  kind: 'diagnosis' | 'task' | 'finished'
  chapterId: string | null
  taskId: string | null
  step: StepKey | null
  title: string
  cta: string
  why: string
  minutes: number
  done: number
  total: number
}

export type LessonVideo = Asset & { position: number; watched: boolean }
export type LessonInfo = { summary: string; keyPoints: string[]; moments: { at: number; title: string }[]; captions: boolean }

export type MyTask = Omit<ProgressTask, 'quiz' | 'worksheet'> & {
  videoCount: number
  fileCount: number
  videos: LessonVideo[]
  files: Asset[]
  submissions: Submission[]
  hasWorksheet: boolean
  hasQuiz: boolean
  worksheet: Worksheet | null
  /** A task with both a Word file and an in-portal document: how the customer does it. null = one way only. */
  workWay: 'portal' | 'file' | null
  /** A document handed in as a file before all work moved into the portal: it shows as reference next to the work. */
  fromFile?: boolean
  /** Opens a personal copy of the lesson's Google Docs document in the customer's own Drive. null = no Google Doc. */
  docCopyUrl: string | null
  /** The customer's own copy of the lesson's Google Doc, from an earlier hand-in (shared documents). */
  myDocUrl?: string | null
  quiz: PublicQuiz | null
  lesson: LessonInfo | null
  flow: TaskFlow
  worksheetState: { submitted: boolean; versions: number; reviewed: boolean; finished: boolean; score: number | null; result?: ReviewResult | null } | null
  quizBest: { correct: number; total: number; tries: number } | null
}

export type LibraryLesson = {
  taskId: string
  title: string
  seconds: number
  watched: boolean
  posterUrl: string | null
  summary: string
  captions: boolean
  videos: LessonVideo[]
}

export type MyChapter = Omit<ProgressChapter, 'tasks'> & { tasks: MyTask[] }
export type MyPlan = Omit<PlanProgress, 'chapters'> & {
  chapters: MyChapter[]
  videos: LessonVideo[]
  files: Asset[]
  library: { id: string; title: string; open: boolean; lessons: LibraryLesson[] }[]
  focus: Focus
  examinerOn: boolean
  /** Every plan the customer has, the active one first. */
  plans: { id: string; title: string; active: boolean }[]
  route: { diagnosed: boolean; track: { key: TrackKey; label: string; focus: string } | null; stage: string | null; bottleneck: string | null }
}

// ---------- Personal routes ----------

export type TrackKey = 'solo' | 'local' | 'products' | 'team'
export type StageKey = 'start' | 'grow' | 'scale'
export type BottleneckKey = 'leads' | 'sales' | 'offer' | 'content' | 'profit' | 'time'
export type RouteOptions = {
  tracks: { key: TrackKey; label: string; who: string; focus: string }[]
  stages: { key: StageKey; label: string }[]
  bottlenecks: { key: BottleneckKey; label: string }[]
}

export type DiagnosisQuestion = {
  id: string
  group: string
  label: string
  help?: string
  type: 'text' | 'long' | 'number' | 'choice' | 'multi' | 'scale'
  options?: { value: string; label: string }[]
  unit?: string
  optional?: boolean
}
export type DiagnosisAnswers = Record<string, string | number | string[]>
export type DiagnosisResult = {
  track: { key: TrackKey; label: string; who: string; focus: string } | null
  stage: string | null
  bottleneck: string | null
  reasons: string[]
  summary: string
  strengths: string[]
  risks: string[]
  priorities: { title: string; why: string }[]
}
export type DiagnosisView = { questions: DiagnosisQuestion[]; answers: DiagnosisAnswers; submittedAt: string | null; result: DiagnosisResult | null }

// ---------- Admin ----------

export type AdminIdentity = { id: string; name: string; email: string | null; owner: boolean }

export type AdminAccount = {
  id: string
  name: string
  email: string
  createdAt: string
  lastLoginAt: string | null
  /** Who this account is in the team (the control center moves alerts to "oren"). */
  team: '' | 'yarin' | 'oren'
  /** A WhatsApp number for team alerts, or empty. */
  phone: string
  /** The photo next to the team's notes to customers. */
  avatarUrl: string | null
}

export type AdminStatus = {
  db: string
  storage: { status: 'connected' | 'not_configured' | 'error'; bucket?: string }
  customers: number
  plans: number
  ai: { enabled: boolean; ok: boolean; reason: 'credit' | 'key' | null; since: string | null }
}


export function taskStatus(task: { started: boolean; completed: boolean }): TaskStatus {
  return task.completed ? 'completed' : task.started ? 'started' : 'not_started'
}

// ---------- Game ----------

export type SkillKey = 'business' | 'customer' | 'offer' | 'brand' | 'ideas' | 'writing' | 'hooks' | 'camera' | 'sales' | 'mindset'

export type WorksheetField = {
  id: string
  label: string
  help: string
  type: 'short' | 'long' | 'number' | 'choice' | 'checklist' | 'list' | 'table'
  options: string[]
  columns: string[]
  rows: number
}
export type Worksheet = { intro: string; sections: { id: string; title: string; description: string; fields: WorksheetField[] }[] }
export type WorksheetValue = string | number | string[] | string[][]
export type WorksheetAnswers = Record<string, WorksheetValue>

export type Quiz = { questions: { question: string; options: string[]; answer: number; explanation: string }[] }
export type PublicQuiz = { questions: { question: string; options: string[] }[] }
export type QuizResult = { correct: number; total: number; gained: number; plan: MyPlan; completed: boolean; results: { correct: boolean; answer: number; explanation: string }[] }

export type ChatTurn = { role: 'user' | 'assistant'; text: string; at: string }

export type ReviewCriterion = { criterion: string; status: 'met' | 'partial' | 'missing'; evidence: string; fix: string }

export type Review = {
  attempt: number
  criteria: ReviewCriterion[]
  progress: string
  filesRead: string[]
  filesSkipped: string[]
  score: number
  verdict: 'excellent' | 'good' | 'needs_work'
  summary: string
  strengths: string[]
  improvements: string[]
  questions: string[]
  finalScore: number | null
  finalNote: string
  reviewedAt: string
  finishedAt: string | null
}
/** One version of the work that was handed in. */
export type Attempt = { number: number; files: string[]; submittedAt: string; score: number | null; summary: string }
/** One comment of a person's check, next to one answer ('' fieldId = the work as a whole). "must" blocks approval. */
export type HumanComment = { fieldId: string; label: string; quote: string; problem: string; why: string; fix: string; output: string; level: 'must' | 'nice' }
export type HumanCheck = { status: 'none' | 'requested' | 'approved' | 'returned'; request: string; note: string; comments?: HumanComment[]; by: string; at: string | null }
/** The examiner's result on practical work (since 2026-12-15): no number. Only "fix" blocks. */
export type ReviewResult = 'approved' | 'recommend' | 'fix'
/** One point of the examiner's feedback, and what the customer did with it. */
export type ReviewPoint = {
  id: string
  level: 'must' | 'nice'
  /** The answer it is about ('' = the work as a whole, or a file). */
  fieldId: string
  label: string
  missing: string
  now: string
  how: string
  why: string
  /** A ready answer for the field, to accept with one click ('' = none). */
  proposal: string
  reason: string
  /** One focused question, when a fact is missing ('' = none). */
  question: string
  status: 'open' | 'accepted' | 'edited' | 'answered' | 'dismissed' | 'fixed'
  answer: string
}
/** The examiner's review as the customer reads it. */
export type MyReview = {
  attempt: number
  result: ReviewResult
  /** Made before the three results: its points have no proposals; the fix is a new version. */
  old: boolean
  headline: string
  summary: string
  next: string
  strengths: string[]
  points: ReviewPoint[]
  followUp: { item: string; status: 'fixed' | 'partly' | 'open'; note: string }[]
  /** After two rounds that did not pass: what stops the customer, and a different kind of help. */
  block: { what: string; help: string } | null
  /** The system tried another way after the rounds that did not pass (Yarin, 15 Dec). */
  second?: boolean
  criteria: ReviewCriterion[]
  progress: string
  filesRead: string[]
  filesSkipped: string[]
  finalNote: string
  reviewedAt: string | null
  finishedAt: string | null
}
/** One version that the customer handed in, with the examiner's result (null = not checked). */
export type MyAttempt = { number: number; files: string[]; submittedAt: string; result: ReviewResult | null; summary: string }
export type WorksheetView = {
  answers: WorksheetAnswers
  submittedAt: string | null
  review: MyReview | null
  /** A check runs now, in the background. */
  reviewing: boolean
  /** Why the last check stopped. */
  reviewError: string | null
  chat: ChatTurn[]
  attempts: MyAttempt[]
  accepted: boolean
  human: HumanCheck | null
  /** Every check of Yarin and Oran, newest first. */
  checks: CheckEntry[]
  /** The answers (field ids) that were approved and did not change since. */
  approved: string[]
  /** Checked versions in a row that did not pass. */
  failed: number
  /** After two rounds that did not pass: the work can go to Yarin's personal check. */
  /** The work can go to the responsible coach (after the rounds and the second way). */
  canPass: boolean
  stuck: { at: string; rounds: number } | null
  /** The name the customer sees for the responsible coach, or "המלווה שלכם". */
  coach?: string
  /** Answers found in a document that was handed in as a file; they wait for the customer's approval. */
  imported: { answers: Record<string, string>; files: string[]; at: string } | null
  /** Work done in a file before all work moved into the portal: its text. */
  fileText: string
}
/** One check that Yarin or Oran sent on one version of a work. */
export type CheckEntry = { attempt: number; status: 'approved' | 'returned' | 'note'; note: string; comments: HumanComment[]; by: string; at: string }
/** One answer, the newest version against the one before it. */
export type FieldChange = { fieldId: string; label: string; section: string; status: 'same' | 'changed' | 'added' | 'removed'; before: string; after: string }
export type WorkCompare = {
  from: number
  to: number
  fields: FieldChange[]
  filesBefore: string[]
  filesAfter: string[]
  /** The check the customer had when they made the newest version. */
  check: CheckEntry | null
}
/** The answer of every action on a task: the work, the plan, and whether the task was completed just now. */
export type WorkResult = { view: WorksheetView; plan: MyPlan; completed: boolean }
export type TaskBrief = { why: string; focus: string[]; example: string }

export type SkillState = { key: SkillKey; label: string; points: number; level: number; floor: number; nextAt: number | null; max: number }
export type Rank = { key: string; label: string; min: number }
export type PrizeCategory = 'program' | 'business' | 'digital' | 'referral'
/** "pending": open, waiting for the team's approval. "approved": ready to give (or a digital prize with its link). */
export type PrizeState = 'locked' | 'pending' | 'approved' | 'rejected' | 'delivered'
export type RewardState = {
  key: string
  title: string
  description: string
  category: PrizeCategory
  tier: 1 | 2 | 3 | 4
  conditions: string[]
  match: 'any' | 'all'
  progress: number
  unlocked: boolean
  state: PrizeState
  delivered: boolean
  link: string
  reason: string
  usesRevenue: boolean
}
export type PrizeCondition = { type: 'referrals' | 'revenue' | 'levels'; value: number } | { type: 'allTasks' }
/** One prize in the catalog that Yarin edits (PDF task 65). */
export type PrizeItem = {
  key: string
  title: string
  description: string
  category: PrizeCategory
  tier: 1 | 2 | 3 | 4
  conditions: PrizeCondition[]
  match: 'any' | 'all'
  approval: boolean
  link: string
  active: boolean
}
export type PrizeRecord = {
  status: 'approved' | 'rejected' | 'delivered'
  approvedAt: string | null
  approvedBy: string
  deliveredAt: string | null
  deliveredBy: string
  rejectedAt: string | null
  rejectedBy: string
  reason: string
  at: string
}
export type PrizeClaim = {
  customer: { id: string; name: string }
  key: string
  title: string
  category: PrizeCategory
  tier: 1 | 2 | 3 | 4
  conditions: string[]
  match: 'any' | 'all'
  state: PrizeState
  progress: number
  unlocked: boolean
  needsDelivery: boolean
  facts: { referrals: number; verifiedRevenue: number; reportedRevenue: number; levelsDone: number }
  record: PrizeRecord | null
}
export type PrizeBoard = {
  pending: PrizeClaim[]
  approved: PrizeClaim[]
  done: PrizeClaim[]
  orphans: { customer: { id: string; name: string }; key: string; title: string; record: PrizeRecord | null }[]
  toVerify: { customer: { id: string; name: string }; key: string; title: string; reported: number; verified: number }[]
}
export type XpItem = { id: string; skill: SkillKey; points: number; label: string; at: string }

/** One month of the business metric. Derived numbers are null when there is not enough data. */
export type BusinessNumbers = {
  month: string
  revenue: number
  expenses: number | null
  leads: number | null
  calls: number | null
  deals: number | null
  baseline: boolean
  note: string
  profit: number | null
  margin: number | null
  leadToCall: number | null
  callToDeal: number | null
  averageDeal: number | null
  /** The numbers that the finance table writes ('revenue', 'expenses'); the monthly form shows them read-only. */
  sheet: ('revenue' | 'expenses')[]
  /** The funnel numbers that come from the CRM, because the customer left them empty in the monthly form. */
  fromCrm: ('leads' | 'calls' | 'deals')[]
  /** What the CRM counted in this month, when it was in use. */
  crm: CrmMonth | null
}

/** The CRM's numbers of one month: new leads, meetings and offers, closed deals and their value (turnover), and the money that came in. */
export type CrmMonth = { leads: number; calls: number; deals: number; value: number; collected: number }

export type BusinessSummary = {
  latest: BusinessNumbers | null
  baseline: BusinessNumbers | null
  best: number
  rank: Rank & { index: number }
  next: Rank | null
  history: BusinessNumbers[]
  /** The month that waits for a report. */
  due: string | null
  insights: { tone: 'good' | 'warn' | 'info'; text: string }[]
  /** The CRM's last months, also the months without a report. */
  crm: Record<string, CrmMonth>
}

/** Both metrics, side by side and never mixed. The points belong to learning only. */
export type GameSummary = {
  xp: number
  level: number
  floor: number
  nextAt: number
  streak: number
  skills: SkillState[]
  learning: {
    tasks: { total: number; started: number; completed: number }
    levelsDone: number
    levels: number
    checked: number
    averageScore: number | null
    averageImprovement: number | null
  }
  business: BusinessSummary
  referrals: { joined: number; total: number; code: string | null }
  rewards: RewardState[]
  /** Prizes count only verified revenue. "reported" is the best month as the customer typed it. */
  prizeRevenue: { verified: number; reported: number }
  /** The team's decisions on prizes that the customer did not see yet. */
  prizeNews: number
  recent: XpItem[]
}

// ---------- Coaches ----------

export type CoachPersona = 'sales' | 'scripts' | 'mental'
/** more: shown under "עוד אפשרויות" on the coach card. */
/** A choice in a list: a key for the server and a label for the customer. */
export type Option = { key: string; label: string }
export type CoachModeInfo = {
  key: string
  label: string
  description: string
  roleplay: boolean
  needsWork: boolean
  scored: boolean
  more: boolean
  /** Role plays: the situations of this mode (for example the DM heat levels). */
  scenarios?: Option[]
  /** Role plays: a practice of one part of the talk. */
  focuses?: Option[]
}
export type CoachDimension = { key: string; label: string; score: number; evidence: string; better: string }
export type CoachEvaluation = {
  score: number | null
  summary: string
  strengths: string[]
  improvements: string[]
  nextStep: string
  dimensions: CoachDimension[]
  /** The mental coach: what blocks the customer (a BLOCKERS key), or empty. */
  blocker?: string
  at: string
}
export type DmQuestionKey = 'challenge' | 'goal' | 'current' | 'readiness' | 'investment'
/** The DM coach: the analysis of a DM with a lead, and the next message by ללל. */
export type DmAnalysis = {
  note: string
  analyzed: boolean
  stage: string
  /** 1-4 by the method; 0 = it does not show. */
  heat: number
  heatWhy: string
  known: string[]
  questions: { key: DmQuestionKey; status: 'known' | 'partial' | 'missing'; note: string }[]
  fit: 'unknown' | 'fit' | 'unfit'
  nextAction: string
  approve: string
  value: string
  ask: string
  why: string
  good: string[]
  fix: string[]
  summary: string
}
export type CoachMessage = ChatTurn & {
  attachments: { id: string; name: string }[]
  dm?: DmAnalysis | null
  /** The lead in the CRM that this DM analysis was saved to. */
  crm?: { leadId: string; name: string; at: string } | null
}
export type ClientCard = { name: string; situation: string; goal: string; hidden: string; budget: string; trigger: string }
export type CoachSession = {
  id: string
  persona: CoachPersona
  mode: string
  title: string
  scenario: { label: string; difficulty: string; focus?: string | null; clientName: string; card: ClientCard | null } | null
  messages: CoachMessage[]
  /** Whether the session ends with a score. */
  scored: boolean
  /** The coach listens to a recording: how far (0-1), and about how many seconds it takes. */
  pending: { since: string; progress: number; eta: number } | null
  failed: string | null
  evaluation: CoachEvaluation | null
  /** Whose cloned voice reads the answers; null = the device's Hebrew voice. */
  speaker: HostVoiceKey | null
  /** PDF task 20: the practice task from this session, the question sent to Yarin and Oran, and the answers kept in the notebook (their places). */
  practiceTaskId: string | null
  handoff: { at: string } | null
  saved: number[]
  updatedAt: string
}
/** A saved chat with a coach; preview = the first words the customer wrote. */
export type CoachSessionItem = { id: string; persona: CoachPersona; title: string; preview: string; turns: number; score: number | null; updatedAt: string }
export type CoachInfo = {
  persona: CoachPersona
  title: string
  available: boolean
  /** The AI itself is down for now. */
  paused: boolean
  modes: CoachModeInfo[]
  sessions: number
  /** The last chat with this coach, to continue it. */
  last: CoachSessionItem | null
  scores: { id: string; score: number; at: string }[]
  dimensions: { key: string; label: string; score: number | null }[]
  /** Modes with their own areas (the DM simulation): their own progress, apart from the main one. */
  tracks?: { key: string; label: string; scores: { id: string; score: number; at: string }[]; dimensions: { key: string; label: string; score: number | null }[] }[]
  notes: { id: string; text: string; at: string }[]
  commitments: { id: string; text: string; at: string; done: boolean }[]
  /** The mental coach: what blocked the customer in the last talks, the most frequent first. */
  blockers: { key: string; label: string; count: number }[]
}
export type CoachAttachment = { id: string; name: string; contentType: string; size: number; key: string }
export type CoachWork = { kind: 'worksheet' | 'file'; id: string; title: string; at: string }

export type Look = {
  /** The realistic person they play (see components/person/people.ts). Older looks have none: the closest one is used. */
  person?: PersonId
  skin: 'porcelain' | 'light' | 'tan' | 'olive' | 'brown' | 'dark'
  hair: 'short' | 'quiff' | 'slick' | 'buzz' | 'curly' | 'long' | 'bun' | 'bald'
  hairColor: 'black' | 'darkBrown' | 'brown' | 'blond' | 'red' | 'gray' | 'white'
  beard: 'none' | 'stubble' | 'short' | 'full'
  mustache: boolean
  glasses: 'none' | 'round' | 'square' | 'sun'
  outfit: 'suit' | 'blazer' | 'hoodie' | 'tee'
  outfitColor: 'black' | 'navy' | 'red' | 'gold' | 'teal' | 'purple' | 'white' | 'green' | 'gray'
  accessory: 'none' | 'briefcase' | 'phone' | 'coffee'
  chain: boolean
}
export type Host = { key: 'yarin' | 'oren'; name: string; look: Look }

export type LeadStatus = 'new' | 'contacted' | 'meeting' | 'joined' | 'lost'
export type LeadOwner = '' | 'yarin' | 'oren'
export type MyLead = { id: string; name: string; status: LeadStatus; createdAt: string }
export type AdminLead = MyLead & {
  phone: string
  email: string
  note: string
  owner: LeadOwner
  adminNote: string
  /** When the friend reached each step (null: not reached, or an older lead without dates). */
  steps: { contacted: string | null; meeting: string | null; joined: string | null; lost: string | null }
  referrer: { id: string; name: string }
}
export type FunnelCounts = { total: number; contacted: number; meeting: number; joined: number; lost: number }
export type LeadFunnel = FunnelCounts & {
  days: 0 | 30 | 90
  owners: (FunnelCounts & { owner: LeadOwner })[]
  referrers: { id: string; name: string; total: number; joined: number }[]
}

/** A task's game content and rules, as the admin edits them. */
export type TaskContent = {
  skill: SkillKey | null
  worksheet: Worksheet | null
  quiz: Quiz | null
  rubric: string[]
  practice: 'worksheet' | 'diagnosis'
  fileRule: 'none' | 'optional' | 'required'
  handIn: HandIn
  mustPass: boolean
  passScore: number
  minutes: number | null
  tracks: TrackKey[]
  stages: StageKey[]
  /** Where the work of the lesson goes in "מסמכי העסק". */
  docSlot: DocSlotKey
  /** Yarin's source document in Google Docs ('' = none). Customers get a "make a copy" link to it. */
  docUrl: string
}

/** What a recorded lesson teaches. */
export type LessonNote = {
  summary: string
  keyPoints: string[]
  moments: { at: number; title: string }[]
  method: string
  /** How Yarin checks the work of this lesson (the examiner and the draft of his check read it). */
  review: string
  /** An admin wrote the standard, so the caretaker does not write it again. */
  reviewByHand: boolean
  captionLines: number
}

/** Everything the admin sees about one customer's game. */
export type AdminCustomerGame = {
  game: GameSummary
  route: {
    track: TrackKey | null
    stage: StageKey | null
    bottleneck: BottleneckKey | null
    by: 'diagnosis' | 'admin' | null
    labels: { track: string | null; stage: string | null; bottleneck: string | null }
  }
  diagnosis: { at: string; answers: string; result: Omit<DiagnosisResult, 'track'> | null } | null
  worksheets: {
    taskId: string
    taskTitle: string
    text: string
    submittedAt: string | null
    review: Review | null
    chat: ChatTurn[]
    attempts: Attempt[]
    human: HumanCheck | null
    accepted: boolean
  }[]
  quizzes: { taskId: string; best: number; total: number; tries: number }[]
  coach: CoachSessionItem[]
  leads: { id: string; name: string; phone: string; status: LeadStatus; createdAt: string }[]
}

/** Work in the review queue. */
export type WorkItem = {
  id: string
  customer: { id: string; name: string; company: string; avatarUrl: string | null }
  taskId: string
  taskTitle: string
  chapterTitle: string
  submittedAt: string
  version: number
  score: number | null
  check: CheckState
  human: HumanCheck | null
  /** Passed to a personal check after two rounds that the examiner did not pass. */
  stuck?: boolean
  seen: boolean
}
/** The AI's draft of Yarin's check, for him to edit and send. */
export type ReviewDraft = {
  attempt: number
  /** For Yarin: where this version stands, in 1-2 sentences. */
  snapshot: string
  verdict: 'approve' | 'return'
  note: string
  comments: HumanComment[]
  fixes: { item: string; status: 'fixed' | 'partly' | 'open'; note: string }[]
  tasks: { title: string; description: string; priority: 'high' | 'normal'; dueInDays: number }[]
  points: string
  createdAt: string
}
export type ReviewExample = { id: string; source: 'pasted' | 'sent'; taskTitle: string; work: string; draft: string; final: string; edited: boolean; by: string; createdAt: string }
/** The package of a work that went to the responsible coach (Yarin, 15 Dec). */
export type HandOver = {
  at: string
  rounds: number
  /** The responsible coach at the hand-over; null = every admin. */
  coach: string | null
  answers: { fieldId: string; label: string; answer: string; point: string }[]
  history: { attempt: number; result: string; points: string[]; at: string | null }[]
  why: string
  recommend: string
  message: string
}

export type WorkDetail = WorkItem & {
  /** Set while the work waits for the responsible coach after the rounds and the second way. */
  handOver?: HandOver | null
  description: string
  rubric: string[]
  /** The worksheet's answers of the newest version, one by one; a comment points at one of them. */
  fields: WorkField[]
  draft: ReviewDraft | null
  text: string
  review: Review | null
  chat: ChatTurn[]
  attempts: (Attempt & { text: string })[]
  files: Submission[]
  compare: WorkCompare | null
  /** Newest first. */
  checks: CheckEntry[]
  chapterId: string | null
  summary: WorkSummary | null
}

/** The top of a work, read in 10 seconds (Yarin, 7 Dec). */
export type WorkRecommend = 'approve' | 'return' | 'note' | 'meeting'
/** One question of a work with the customer's answer ('' = not filled in). */
export type WorkField = { id: string; label: string; section: string; answer: string }
export type WorkSummaryItem = { text: string; note: string }
export type WorkTimelineEvent = { at: string; kind: 'submitted' | 'check' | 'whatsapp' | 'seen' | 'task' | 'accepted' | 'request'; text: string; by: string; tone: 'info' | 'success' | 'warn' | 'danger' | 'neutral' }
export type WorkSummary = {
  version: number
  score: number | null
  pass: number
  /** Answers changed since the previous version (null = the first version). */
  changed: number | null
  mustFix: number
  snapshot: string
  snapshotFrom: 'draft' | 'examiner' | 'none'
  /** Where the lists come from. */
  source: 'draft' | 'check' | 'examiner' | 'none'
  fixed: WorkSummaryItem[]
  open: WorkSummaryItem[]
  feedback: { status: 'approved' | 'returned' | 'note'; at: string; by: string; attempt: number; whatsapp: 'queued' | 'sent' | 'failed' | 'none'; whatsappAt: string | null } | null
  seenAt: string | null
  adi: 'following' | 'on' | 'paused' | 'off'
  adiOn: boolean
  nextMeetingAt: string | null
  /** This version already has an approval or a return. */
  decided: boolean
  recommend: WorkRecommend
  why: string
  timeline: WorkTimelineEvent[]
}

// ---------- Follow-up tasks (personal next steps from Yarin and Oren) ----------

export type FollowStatus = 'open' | 'submitted' | 'returned' | 'done'
export type FollowFile = { id: string; fileName: string; contentType: string; size: number; at: string; url: string | null; downloadUrl: string | null }
export type FollowHandIn = {
  id: string
  number: number
  note: string
  at: string
  files: FollowFile[]
  verdict: 'approved' | 'returned' | 'replaced' | null
  feedback: string
  feedbackBy: string
  feedbackAt: string | null
}
export type FollowCloseOn = 'lead' | 'followup' | 'call' | 'payment' | 'finance'
export const CLOSE_ON_LABEL: Record<FollowCloseOn, string> = {
  lead: 'פניות חדשות ב־CRM',
  followup: 'פולואפים או הודעות ב־CRM',
  call: 'שיחות מכירה או פגישות ב־CRM',
  payment: 'תשלומים ב־CRM או בהכנסות',
  finance: 'עדכון של טבלת הכספים',
}
export type FollowTask = {
  id: string
  customerId: string
  title: string
  description: string
  priority: 'high' | 'normal'
  /** The level of importance P1–P4: the one in force, the one the rules give, and whether the team set it by hand. */
  level: 1 | 2 | 3 | 4
  levelAuto: 1 | 2 | 3 | 4
  levelManual: boolean
  /** The time in minutes that the team gave (null: the usual time). */
  minutes: number | null
  /** The result that is expected. */
  result: string
  /** The page of the portal where the task is done ('' = the task's own page). */
  link: string
  dueAt: string | null
  /** coach: a practice task that an AI coach suggested (the customer marks it done; PDF task 20). */
  source: 'review' | 'meeting' | 'manual' | 'coach'
  coachSessionId: string | null
  workId: string | null
  planTaskId: string | null
  /** A task from a meeting summary: the summary. */
  meetingId: string | null
  sourceTitle: string
  /** Required: holds the next level until it is approved (PDF task 46). */
  required: boolean
  /** Yarin, 15 Dec: the task needs our approval to close (needsApprovalSet: the team chose it; else by rule). */
  needsApproval: boolean
  needsApprovalSet: boolean
  /** An action task closes by itself when this work is recorded in the system (null: it does not). */
  closeOn: FollowCloseOn | null
  closeCount: number
  /** Who closed it: the team, the customer (no approval needed) or the system (the work was recorded). */
  closedBy: '' | 'team' | 'customer' | 'system'
  files: FollowFile[]
  draft: FollowFile[]
  handIns: FollowHandIn[]
  status: FollowStatus
  submittedAt: string | null
  doneAt: string | null
  by: string
  seen: boolean
  createdAt: string
  updatedAt: string
}
/** In the admin queue: with the customer. */
export type FollowTaskItem = FollowTask & { customer: { id: string; name: string; company: string; avatarUrl: string | null } }

/** An open lesson of the customer's current level, with what is missing in it (top of the admin customer page). */
export type BlockerTask = {
  id: string
  title: string
  mustPass: boolean
  started: boolean
  dueAt: string | null
  steps: { key: StepKey; state: 'done' | 'current' | 'todo'; note: string }[]
  /** Every step is done, but the lesson is not marked as done yet. */
  complete: boolean
  check: CheckState
  files: number
  work: {
    id: string
    version: number
    submittedAt: string
    score: number | null
    passScore: number
    human: HumanCheck['status']
    request: string
    /** The check step waits for a person's approval (or the examiner's pass). */
    toApprove: boolean
  } | null
}
/** What holds the customer at the current level: its open lessons and its open required follow-up tasks. */
export type CustomerBlockers = {
  level: { index: number; total: number; title: string | null; finished: boolean }
  chapter: { id: string; title: string; completed: number; total: number } | null
  next: { id: string; title: string; state: ChapterState; opened: boolean } | null
  holds: FollowTask[]
  tasks: BlockerTask[]
}
/** The next meeting with Yarin and Oren ("with" is already in Hebrew: "ירין", "אורן" or "ירין ואורן"). */
/** url: the meeting's Google Meet link ('' until the team's Google Calendar made one). */
export type NextMeeting = { at: string; with: string; url?: string }
/** A past meeting, as the customer sees it ("הליווי האישי שלי"). */
export type CoachingMeeting = {
  id: string
  at: string
  with: string
  workedOn: string
  decisions: string
  goal: string
  recordingUrl: string
  due: string | null
  /** followTaskId is set while the follow-up task exists, so the customer can open it. */
  tasks: { id: string; text: string; details?: string; followTaskId: string | null; status: FollowStatus }[]
}

// ---------- "מסמכי העסק" (PDF task 13) ----------

export type DocSlotKey =
  | 'startMap'
  | 'moneyMap'
  | 'diagnosisMap'
  | 'avatar'
  | 'research'
  | 'offer'
  | 'brand'
  | 'messages'
  | 'scripts'
  | 'ideas'
  | 'hooks'
  | 'modeling'
  | 'salesScripts'
  | 'objections'
  | 'meetings'
  | 'workPlans'
  | 'other'
export type DocFile = { name: string; url: string | null; downloadUrl: string | null; size: number | null }
export type DocFeedback = {
  from: 'team' | 'examiner'
  by: string
  verdict: 'approved' | 'returned' | 'passed' | 'fix' | null
  text: string
  points: string[]
  score: number | null
  at: string | null
}
/** One hand-in of a lesson's work or of a follow-up task, with what was said about it. */
export type DocVersion = { number: number; at: string | null; note: string; answers: { label: string; text: string }[]; files: DocFile[]; feedback: DocFeedback | null }
export type DocLessonItem = {
  kind: 'lesson'
  id: string
  title: string
  chapterId: string
  chapterTitle: string
  workId: string | null
  check: CheckState
  completed: boolean
  at: string | null
  latest: DocVersion
  older: DocVersion[]
}
export type DocFollowItem = { kind: 'follow'; id: string; title: string; sourceTitle: string; status: FollowStatus; at: string | null; latest: DocVersion; older: DocVersion[] }
export type DocMeetingItem = { kind: 'meeting'; id: string; title: string; at: string; workedOn: string; decisions: string; goal: string; recordingUrl: string; tasks: string[] }
/** A file or a link that the customer or the team added by hand. */
export type DocAddedItem = {
  kind: 'added'
  id: string
  slot: DocSlotKey
  type: 'file' | 'link'
  title: string
  note: string
  url: string | null
  downloadUrl: string | null
  fileName: string
  contentType: string
  size: number | null
  addedBy: 'customer' | 'team'
  byName: string
  at: string
  canDelete: boolean
}
export type DocItem = DocLessonItem | DocFollowItem | DocMeetingItem | DocAddedItem
export type DocSlot = { key: DocSlotKey; label: string; hint: string; items: DocItem[] }
export type DocsCenter = { slots: DocSlot[] }

// ---------- The learning notebook (PDF task 14) ----------

/** Where a feedback or a note comes from (the link goes there). */
export type NotebookSource =
  | { kind: 'lesson'; id: string; chapterId: string; workId: string | null }
  | { kind: 'follow'; id: string }
  | { kind: 'coach'; id: string }
export type NotebookLesson = { id: string; title: string; chapterId: string; chapterTitle: string; done: boolean }
export type NotebookNote = {
  /** coach: an answer of an AI coach that the customer kept (PDF task 20). */
  kind: 'insight' | 'summary' | 'coach'
  id: string
  text: string
  taskId: string | null
  lesson: { id: string; title: string; chapterId: string } | null
  title: string
  coachSessionId: string | null
  at: string
  updatedAt: string
}
export type NotebookFeedback = {
  kind: 'feedback'
  id: string
  from: 'examiner' | 'team' | 'coach'
  by: string
  title: string
  verdict: 'approved' | 'returned' | null
  text: string
  points: string[]
  keep: string[]
  next: string
  score: number | null
  at: string | null
  source: NotebookSource
}
export type NotebookMeeting = { kind: 'meeting'; id: string; title: string; at: string; workedOn: string; decisions: string; goal: string; tasks: string[] }
/** An item from before the portal that the team imported and shared (PDF task 70). */
export type NotebookHistory = { kind: 'history'; id: string; type: HistoryKind; title: string; text: string; at: string | null }
export type NotebookEntry = NotebookNote | NotebookFeedback | NotebookMeeting | NotebookHistory

// ---------- Customer history import (PDF task 70) ----------
export type HistoryKind = 'meeting' | 'feedback' | 'decision' | 'progress' | 'note'
export type HistorySource = 'paste' | 'file' | 'link' | 'mixed'
export type HistoryItem = {
  id: string
  importId: string
  kind: HistoryKind
  /** YYYY-MM-DD, or '' when the old text has no day. */
  day: string
  title: string
  text: string
  source: HistorySource
  sourceName: string
  shared: boolean
  aiUse: boolean
  by: string
  createdAt: string
}
export type HistoryImport = { id: string; at: string; by: string; sourceName: string; count: number }
export type HistoryDraft = { kind: HistoryKind; day: string; title: string; text: string }
export type NotebookPractice = { text: string; from: NotebookFeedback['from']; by: string; title: string; at: string | null; source: NotebookSource }
export type Notebook = { practice: NotebookPractice[]; lessons: NotebookLesson[]; entries: NotebookEntry[] }

// ---------- The coach lab ----------

export type BotKey = 'reviewer' | CoachPersona
export type LabRun = {
  id: string
  version: string
  status: 'running' | 'done' | 'failed'
  total: number
  passed: number
  criticalFailed: number
  ok: boolean
  error: string
  startedAt: string
  finishedAt: string | null
  cases: { id: string; title: string; critical: boolean; passed: boolean; checks: { text: string; passed: boolean; why: string }[]; output: string }[]
}
export type LabBot = {
  bot: BotKey
  title: string
  version: string
  tests: number
  released: boolean
  /** Open with tested lessons, while newer lessons wait for their tests. */
  waiting: boolean
  releasedBefore: boolean
  releasedAt: string | null
  releasedBy: string | null
  canRelease: boolean
  running: boolean
  latest: LabRun | null
  list: { id: string; title: string; critical: boolean; checks: number }[]
}

// ---------- The brain (material from Yarin and Oren) ----------

/** PDF task 57: knowledge, a work method, a procedure (a service rule), or the criteria for good work. */
export type KnowledgeCategory = 'knowledge' | 'method' | 'procedure' | 'criteria'
/** Who learns the item: the AI coaches, Adi, or both. */
export type KnowledgeAudience = 'coaches' | 'adi' | 'both'

export type BrainVersionMeta = { index: number; title: string; category: KnowledgeCategory; at: string; by: string; why: string; words: number }
export type BrainVersion = { index: number; title: string; category: KnowledgeCategory; audience: KnowledgeAudience; personas: CoachPersona[]; method: string; at: string; by: string; why: string }

export type BrainItem = {
  id: string
  title: string
  category: KnowledgeCategory
  audience: KnowledgeAudience
  /** Empty = all coaches. */
  personas: CoachPersona[]
  /** feedback = a rule that the team wrote or approved from a correction (PDF tasks 56, 58). */
  source: 'text' | 'file' | 'voice' | 'feedback'
  fileName: string
  status: 'uploading' | 'processing' | 'ready' | 'failed'
  progress: number
  error: string
  enabled: boolean
  method: string
  raw: string
  by: string
  createdAt: string
  updatedAt: string
  /** Earlier versions, newest first (PDF task 58). */
  versions: BrainVersionMeta[]
}
export type BrainCoach = { key: CoachPersona; title: string; released: boolean; waiting: boolean; running: boolean }

export type AdiReleaseMeta = { number: number; at: string; by: string; note: string; count: number; size: number }
/** Adi's approved knowledge: what customers meet now, and what changed since (PDF task 59). */
export type AdiKnowledgeStatus = {
  max: number
  live: (AdiReleaseMeta & { items: { id: string; title: string; category: KnowledgeCategory }[] }) | null
  draft: { count: number; size: number; added: string[]; changed: string[]; removed: string[]; published: boolean; tested: boolean; testedAt: string | null }
  history: AdiReleaseMeta[]
}
/** The AI's proposal for a rule from a correction; nothing is saved before the team approves it. */
export type FeedbackRuleDraft = { title: string; text: string; category: KnowledgeCategory; personal: string[] }

export type Brain = {
  enabled: boolean
  speech: 'api' | 'local' | 'off'
  size: { lessons: number; lessonWords: number; items: number; itemWords: number }
  adi: AdiKnowledgeStatus
  items: BrainItem[]
  coaches: BrainCoach[]
}

// ---------- WhatsApp (Green API) ----------

export type WhatsAppKind = 'welcome' | 'decision' | 'reminder' | 'monthly' | 'adi' | 'adminRequest' | 'adminLead' | 'adminDigest' | 'adminAi' | 'adminAdi' | 'test'
export type WhatsAppSettings = {
  enabled: boolean
  adminPhones: string[]
  kinds: Record<Exclude<WhatsAppKind, 'test'>, boolean>
  quiet: boolean
}
export type WhatsAppMessageView = {
  id: string
  kind: WhatsAppKind
  to: string
  phone: string | null
  text: string
  status: 'queued' | 'sent' | 'failed'
  error: string
  createdAt: string
  sendAfter: string
  sentAt: string | null
}
export type WhatsAppStatus = {
  configured: boolean
  /** authorized = linked and ready. */
  state: string | null
  number: string | null
  settings: WhatsAppSettings
  counts: Partial<Record<'queued' | 'sent' | 'failed', number>>
  messages: WhatsAppMessageView[]
}

// ---------- Yarin's and Oren's voices (ElevenLabs) ----------

export type HostVoiceKey = 'yarin' | 'oren'
export type CoachSpeaker = HostVoiceKey | 'device'
export type VoiceModel = 'eleven_v4' | 'eleven_v4_turbo'
export type HostVoice = { id: string; name: string; at: string | null; own: boolean }
/** Explicit permission to use the host's voice. at = null: given with the recordings, before the portal recorded it. */
export type VoiceConsent = { by: string; at: string | null }
export type VoiceSettings = {
  voices: Record<HostVoiceKey, HostVoice | null>
  consent: Record<HostVoiceKey, VoiceConsent | null>
  coaches: Record<CoachPersona, CoachSpeaker>
  model: VoiceModel
  monthlyLimit: number
}
export type VoicesStatus = {
  configured: boolean
  settings: VoiceSettings
  /** Characters the portal read aloud this month. */
  used: number
  account: { tier: string; used: number; limit: number; resetAt: string | null } | null
  available: { id: string; name: string; category: string }[]
}

// ---------- Adi: the digital customer success manager on WhatsApp ----------

export type AdiLevel = 'green' | 'yellow' | 'orange' | 'red'
export type AdiSlot = 'weekStart' | 'midWeek' | 'weekEnd'
export type AdiTemplate = 'welcome' | 'intro' | 'weekStart' | 'midWeek' | 'weekEnd' | 'noTasks' | 'noReply' | 'followUp' | 'prep' | 'overdue' | 'followTask' | 'serviceRemind' | 'serviceAdapt' | 'win' | 'stuck' | 'push'
export type AdiTicketKind = 'help' | 'question' | 'negative' | 'urgent' | 'win' | 'leave' | 'technical' | 'payment'
export type AdiOwner = 'yarin' | 'oren' | 'both'
/** off = not sent; team = rehearsal (to Yarin and Oren only); live = to the participant. */
export type AdiMessageMode = 'off' | 'team' | 'live'
export type AdiNewMessage = 'prep' | 'overdue' | 'followTask' | 'serviceRemind' | 'serviceAdapt'
export type AdiBlockReason = 'understanding' | 'time' | 'ability' | 'motivation' | 'other'

export type AdiSettings = {
  audience: 'none' | 'selected' | 'all'
  selected: string[]
  slots: Record<AdiSlot, { day: number; time: string; on: boolean }>
  report: { day: number; time: string; on: boolean }
  noTasksDays: number
  noReplyDays: number
  personalize: boolean
  prepTime: string
  modes: Record<AdiNewMessage, AdiMessageMode>
  paymentsOwner: AdiOwner
  /** The brief to the team before a customer meeting: on, and how many minutes before. */
  brief: { on: boolean; minutes: number }
  templates: Record<AdiTemplate, string>
}

/** A meeting summary (Yarin's six fields). */
export type AdiMeeting = {
  id: string
  at: string
  with: AdiOwner
  workedOn: string
  problem: string
  /** details: the full guidance under the short title; level: P1–P4 set by hand (null: by rule). */
  tasks: { id: string; text: string; details?: string; level?: 1 | 2 | 3 | 4 | null; doneAt: string | null; checkedAt: string | null; followTaskId?: string | null }[]
  due: string | null
  goal: string
  personal: string
  /** What was decided (the customer sees it). */
  decisions: string
  /** A link to the recording (the customer sees it). */
  recordingUrl: string
  /** False: the summary stays with the team and Adi (the customer does not see it at all). */
  shared: boolean
  by: string
  createdAt: string
}

export type AdiTicket = {
  id: string
  customerId: string
  customerName: string
  kind: AdiTicketKind
  owner: AdiOwner
  text: string
  /** What Adi passes with the case (PDF task 53): the background, and her recommendation for the next step. */
  context: string
  recommendation: string
  /** coach: the customer asked from a session with an AI coach (PDF task 20). */
  source: 'adi' | 'coach'
  status: 'open' | 'done'
  createdAt: string
  doneAt: string | null
  doneBy: string
  confirmedAt: string | null
  followedUpAt: string | null
}

export type AdiReport = {
  id: string
  week: string
  status: AdiLevel
  statusReason: string
  tasks: number | null
  motivation: number | null
  satisfaction: number | null
  outreach: number | null
  content: number | null
  calls: number | null
  deals: number | null
  revenue: number | null
  achievement: string
  blocker: string
  actionYarin: string
  actionOren: string
  recommendation: string
  summary: string
  createdAt: string
}

export type AdiRow = {
  id: string
  name: string
  company: string
  phone: string
  status: AdiLevel
  reason: string
  statusBy: 'adi' | 'system'
  talking: boolean
  paused: boolean
  idleDays: number
  lastInboundAt: string | null
  lastOutboundAt: string | null
  nextMeetingAt: string | null
  openTickets: number
  report: Pick<AdiReport, 'week' | 'tasks' | 'deals' | 'revenue' | 'satisfaction' | 'blocker'> | null
}

export type AdiOverview = {
  configured: boolean
  whatsappOn: boolean
  ai: boolean
  settings: AdiSettings
  profile: { name: string; about: string }
  customers: AdiRow[]
  tickets: AdiTicket[]
}

export type AdiMessageView = {
  id: string
  role: 'customer' | 'adi' | 'team'
  kind: string
  text: string
  media: '' | 'voice' | 'image' | 'video' | 'file' | 'other'
  by: string
  at: string
  delivery: { status: 'queued' | 'sent' | 'failed'; sendAfter: string; error: string } | null
  /** The titles of the approved knowledge that the message relied on (PDF task 58). */
  knowledge: string[]
}

export type AdiCustomerView = {
  talking: boolean
  thread: {
    status: AdiLevel | null
    statusReason: string
    statusAt: string | null
    pinned: boolean
    paused: boolean
    /** This customer's own automation level (PDF task 67); '' follows the level of everyone. */
    automation: '' | AutomationLevel
    introducedAt: string | null
    notes: { id: string; text: string; at: string }[]
    commitments: { id: string; text: string; at: string; due: string | null; doneAt: string | null }[]
    blocks: { id: string; task: string; reason: AdiBlockReason; detail: string; at: string; resolvedAt: string | null }[]
    nextMeetingAt: string | null
    nextMeetingWith: '' | AdiOwner
    /** The meeting's Google Meet link ('' = none yet). */
    nextMeetingUrl?: string
    week: { key: string; motivation: number | null; satisfaction: number | null; outreach: number | null; content: number | null; calls: number | null; deals: number | null; revenue: number | null; achievement: string; blocker: string } | null
  } | null
  messages: AdiMessageView[]
  reports: AdiReport[]
  tickets: AdiTicket[]
  meetings: AdiMeeting[]
  drafts: AutoDraftView[]
}

// ---------- Permissions and privacy (PDF task 67) ----------

export type AutomationLevel = 'trial' | 'approval' | 'auto'
export type AiSource = 'finance' | 'crm' | 'history' | 'works' | 'coachMemory' | 'teamNotes'
export type DraftState = 'rehearsal' | 'pending' | 'sent' | 'rejected' | 'replaced'

/** An automatic message that did not go out by itself: kept in the trial level, or waiting for approval. */
export type AutoDraftView = {
  id: string
  customerId: string
  customerName: string
  channel: 'adi' | 'reminder' | 'monthly'
  kind: string
  text: string
  state: DraftState
  level: 'trial' | 'approval'
  at: string
  decidedBy: string
  decidedAt: string | null
  edited: boolean
}

export type PrivacyCenter = {
  settings: { level: AutomationLevel; ai: Record<AiSource, boolean> }
  automations: { all: boolean; adi: boolean; reminder: boolean; monthly: boolean; adiAudience: 'none' | 'selected' | 'all' }
  overrides: { customerId: string; name: string; automation: '' | AutomationLevel; paused: boolean }[]
  customers: { id: string; name: string }[]
  pending: AutoDraftView[]
  recent: AutoDraftView[]
}

export type AdiTestResult = {
  reply: string
  remember: string[]
  commitments: { text: string; due: string }[]
  status: { level: AdiLevel; reason: string }
  alerts: { kind: AdiTicketKind; owner: AdiOwner; text: string }[]
  blocks: { task: string; reason: AdiBlockReason; detail: string }[]
  blocker: string
  achievement: string
  stop: boolean
  used: number[]
}
export type AdiTestSource = { id: string; title: string; category: KnowledgeCategory }

// ---------- The community (chat rooms per plan) ----------

export type ChatRoom = {
  id: string
  name: string
  description: string
  /** The general room of the plan: every plan has one, and it cannot be deleted. */
  isDefault: boolean
  /** Only the team writes here (announcements); customers read, cheer and join challenges. */
  adminOnly: boolean
  lastMessageAt: string | null
  /** Messages of others that this reader did not see yet (up to 100). */
  unread: number
}

/** PDF tasks 23, 24, 64. Customers write messages and successes; the team also writes the other kinds. */
export type ChatMessageKind = 'message' | 'announcement' | 'success' | 'event' | 'challenge'

export type ChatFile = {
  fileName: string
  contentType: string
  size: number
  width: number | null
  height: number | null
  url: string | null
  downloadUrl: string | null
}

export type ChatMessage = {
  id: string
  roomId: string
  author: { kind: 'customer' | 'admin'; id: string; name: string; avatarUrl: string | null }
  text: string
  files: ChatFile[]
  kind: ChatMessageKind
  pinnedAt: string | null
  event: { at: string; place: string } | null
  challengeEndsAt: string | null
  /** Reader keys ("c:<id>" or "a:<id>") of the people who cheered, and who joined a challenge. */
  cheers: string[]
  joined: string[]
  createdAt: string
}

/** A post on the success wall: a success message with the name of its room. */
export type SuccessPost = ChatMessage & { roomName: string }

export type ChatReport = { message: ChatMessage; roomName: string; reports: { name: string; reason: string; at: string }[] }

export type ChatEvent =
  | { type: 'message'; roomId: string; message: ChatMessage }
  | { type: 'delete'; roomId: string; id: string }
  | { type: 'update'; roomId: string; message: ChatMessage }
  | { type: 'rooms' }

// ---------- The customer's business tools: the finance table and the CRM ----------

/** Income, fixed expenses, variable expenses ('expense') and debt repayments (cash flow, not profit). */
export type FinanceKind = 'income' | 'fixed' | 'expense' | 'debt'
/**
 * `origin`: the row of the "money map" lesson that wrote the line ('' or none: the customer's own line).
 * `lesson`: what the lesson holds in each month of the line.
 */
export type FinanceLine = {
  id: string
  kind: FinanceKind
  name: string
  values: Record<string, number>
  origin?: string
  lesson?: Record<string, number>
  /** Per month: who wrote the number ('lesson', 'customer', '' = not known) and when (ISO date). */
  cells?: Record<string, { s: string; at: string }>
}
/** A loan or a debt: what is left to pay and the monthly payment. */
export type FinanceDebt = { id: string; name: string; left: number; monthly: number | null; origin?: string }
/** Numbers of the lesson that wait: the month already has the customer's own numbers in the table. */
export type FinanceHeld = { key: string; group: 'income' | 'expenses' | 'debt'; month: string; lesson: number; table: number }
/** A month where a line of the lesson has one number in the lesson and another in the money area. */
export type FinanceGap = { key: string; table: 'business' | 'personal'; lineId: string; name: string; month: string; lesson: number; finance: number; at: string | null }
/** What the money area shows about the "money map" lesson, whose rows fill the tables. */
export type FinanceLesson = {
  task: { id: string; chapterId: string; title: string }
  /** The lesson's three months, oldest first, and how they were found. */
  months: string[]
  monthsFrom: 'customer' | 'answers' | 'date'
  filled: boolean
  linked: number
  gone: number
  full: number
  removed: number
  /** The business in each month as the lesson has it: the value of the deals closed and the money that came in. */
  deals: Record<string, { value: number | null; collected: number | null; note: string }>
  held: FinanceHeld[]
  /** Months where a line has one number in the lesson and another here: the customer picks the right one. */
  gaps?: FinanceGap[]
  balance: { text: string; savings: number | null }
  unclear: string[]
  unread: { where: string; text: string }[]
  at: string | null
}
/** The customer's personal money: its own table, apart from the business. */
export type FinancePersonal = { rev: number; lines: FinanceLine[]; debts: FinanceDebt[] }
export type FinanceSheet = {
  from: string
  rev: number
  saved: boolean
  lines: FinanceLine[]
  /** The monthly income goal by the month it starts in; it holds until a newer one. */
  goals: Record<string, number>
  /** A link to the customer's own sheet. */
  sheetUrl: string
  debts: FinanceDebt[]
}
/** The CRM's money in a month: the deals closed and their value (turnover), and the payments collected. */
export type FinanceCrmMonth = { deals: number; value: number; collected: number }
/**
 * One payment that came in: from a lead in the CRM (`leadId`, the lead's name and what they wanted) or income from
 * another source (`note`: what it was for).
 */
export type FinanceSale = { id: string; kind: 'crm' | 'other'; leadId: string | null; on: string; amount: number; name: string; note: string; source: CrmSource }
export type FinanceResponse = {
  sheet: FinanceSheet
  months: string[]
  current: string
  earliest: string
  crm: Record<string, FinanceCrmMonth>
  /** Only on load, not after a save. */
  sales?: FinanceSale[]
  game?: GameSummary
  /** On load and after a choice about the lesson. null: the plan has no money-map lesson. */
  lesson?: FinanceLesson | null
  personal?: FinancePersonal
}

export type CrmSource = 'instagram' | 'whatsapp' | 'facebook' | 'referral' | 'website' | 'paid' | 'other'
export type CrmStatus = 'new' | 'talking' | 'fit' | 'meeting' | 'followup' | 'won' | 'lost' | 'unfit'
/** 1 = they contacted us, 2 = answered a call to action, 3 = warm after an interaction, 4 = cold. */
export type CrmHeat = 1 | 2 | 3 | 4
export type CrmLead = {
  id: string
  name: string
  phone: string
  source: CrmSource
  want: string
  value: number | null
  status: CrmStatus
  heat: CrmHeat | null
  /** Why the lead is stuck, if it is. */
  stuck: string
  /** Asked not to get more messages. */
  optOut: boolean
  followUpOn: string | null
  notes: string
  receivedOn: string
  meetingOn: string | null
  wonOn: string | null
  lostOn: string | null
  /** Why a lost lead did not close. */
  lostReason: CrmLostReason | null
  /** Calls, meetings and messages, newest first. */
  log: CrmLogEntry[]
  lastContactOn: string | null
  /** The money that came in for the deal, newest first. */
  payments: CrmPayment[]
  collected: number
  rank: number
  /** Came from an outside tool (ManyChat). */
  fromOutside: boolean
  createdAt: string
  updatedAt: string
}

export type CrmLostReason = 'price' | 'timing' | 'no-answer' | 'not-fit' | 'competitor' | 'other'
export type CrmLogKind = 'call' | 'meeting' | 'message' | 'followup'
export type CrmLogEntry = { id: string; kind: CrmLogKind; on: string; note: string }
export type CrmPayment = { id: string; on: string; amount: number }

/** The conversion calculator (Yarin, 7 Dec): the monthly goal in deals and the rates behind it, in whole percents. */
export type SalesPlanInput = { income: number; deal: number; closeRate: number; callRate: number; weeks: number }
export type SalesPlan = SalesPlanInput & { savedAt: string | null }

/** What the admins see of a customer's business tools (no lead names or phones). */
export type AdminBusinessTools = {
  finance: {
    saved: boolean
    months: string[]
    current: string
    lines: FinanceLine[]
    totals: Record<string, { income: number | null; expenses: number | null; debt: number | null }>
    /** This month's income goal. */
    goal: number | null
    debts: FinanceDebt[]
    sheetUrl: string
  }
  crm: {
    total: number
    byStatus: Record<CrmStatus, number>
    openCount: number
    openValue: number
    wonThisMonth: { count: number; value: number }
    followUpsDue: number
    lastActivityAt: string | null
    collected: number
    /** All the time: leads → talked → meeting or offer → closed. */
    funnel: { leads: number; talked: number; meeting: number; won: number }
    lostReasons: Partial<Record<CrmLostReason, number>>
    /** The CRM's last 6 months, oldest first. */
    months: ({ month: string } & CrmMonth)[]
  }
  content: {
    total: number
    hooks: number
    byStage: Record<ContentStage, number>
    /** Planned to go out on a day that passed, and not out yet. */
    late: number
    next: { title: string; on: string } | null
    /** The last 6 months, oldest first: posts that went out, their views and the leads they brought. */
    months: { month: string; published: number; views: number; leads: number }[]
    recent: { id: string; title: string; on: string; format: ContentFormat; views: number | null; leads: number | null; link: string }[]
    lastActivityAt: string | null
  }
  boosts: BoostSummary & { limits: BoostLimits; lastReviewOn: string | null; nextReviewOn: string | null; lastActivityAt: string | null }
}

// ---------- The boost analysis (Yarin, 7 Dec) ----------

export type BoostStatus = 'active' | 'test' | 'stopped' | 'check'
export type BoostKind = 'reel' | 'story' | 'post' | 'carousel' | 'video' | 'other'
/** good: up to the "good" limit; fair: up to the "fair" limit; high: above it. */
export type BoostTier = 'good' | 'fair' | 'high'
export type BoostLimits = { good: number; fair: number }
export type Boost = {
  id: string
  name: string
  link: string
  month: string
  kind: BoostKind
  startOn: string | null
  endOn: string | null
  /** null = not written yet. */
  spend: number | null
  /** null = not known yet; 0 is a real result. */
  followers: number | null
  status: BoostStatus
  updatedOn: string | null
  note: string
  /** ₪ a follower; null when there is no honest price. */
  cost: number | null
  tier: BoostTier | null
}
export type BoostInput = Omit<Boost, 'id' | 'cost' | 'tier'>
export type BoostReview = { id: string; on: string; change: string; next: string }
export type BoostSummary = {
  count: number
  spend: number
  followers: number
  /** The weighted cost of a follower, from the boosts that have both numbers. */
  average: number | null
  /** Boosts left out of the average. */
  missing: number
  byStatus: Record<BoostStatus, number>
}
export type BoostsResponse = {
  boosts: Boost[]
  reviews: BoostReview[]
  limits: BoostLimits
  summary: BoostSummary
  today: string
  /** The day the check every two weeks is due; null when no boost runs. */
  nextReviewOn: string | null
  max: number
}

// ---------- The content board (PDF task 15) ----------

export type ContentStage = 'idea' | 'script' | 'shoot' | 'edit' | 'published'
export type ContentFormat = 'reel' | 'story' | 'post' | 'carousel' | 'video' | 'live' | 'other'
export type ContentPlatform = 'instagram' | 'tiktok' | 'facebook' | 'youtube' | 'linkedin' | 'other'
export type ContentStat = 'views' | 'likes' | 'comments' | 'saves' | 'shares' | 'follows' | 'leads'
/** Where a number came from: typed by the customer, or read by a connection to the platform (later). */
export type StatOrigin = 'manual' | 'auto'
/** "בדקו את התסריט שלי": a point is a must (תיקון חובה) or a recommendation (שיפור מומלץ). */
export type ScriptReviewLevel = 'must' | 'better'
export type ScriptReviewTarget = 'hook' | 'part' | 'script' | 'cta'
/** The seven things that a script which is ready to shoot has ('' = about the script as a whole). */
export type ScriptCriterion = 'hook' | 'avatar' | 'message' | 'view' | 'value' | 'cta' | 'pace'
export type ScriptReviewPoint = {
  id: string
  level: ScriptReviewLevel
  criterion: ScriptCriterion | ''
  target: ScriptReviewTarget
  /** With the target "part": the number of the part, from 1. */
  part: number
  text: string
  todo: string
  state: 'open' | 'done' | 'dropped'
  round: number
  /** A ready text for the field, from the customer's own material (null when a fact is missing). */
  fix: { title: string; text: string; why: string } | null
}
/** What a card keeps of its script checks; the server reads it back as the memory of the next check. */
export type ScriptReviewState = {
  status: '' | 'fix' | 'improve' | 'ready'
  /** How many times the assistant checked the card. */
  round: number
  at: string | null
  ai: boolean
  final: string
  /** The text that the last check saw, as hashes. */
  hash: string
  seen: { hook: string; cta: string; body: string[] } | null
  points: ScriptReviewPoint[]
  wordings: string[]
  /** The recommendations of the rule checks that the customer chose not to take. */
  skipped: string[]
}

export type ContentItem = {
  id: string
  title: string
  stage: ContentStage
  format: ContentFormat
  platform: ContentPlatform
  hook: string
  script: string
  cta: string
  /** A video that ends without a call to action, on purpose. */
  noCta: boolean
  /** The last script check and its memory (null = never checked). */
  review: ScriptReviewState | null
  shootOn: string | null
  /** The planned day; once published, the day it went out. */
  publishOn: string | null
  link: string
  stats: Record<ContentStat, number | null>
  /** The origin of each number (null without a number), and the connection that last read numbers ('' = none yet). */
  statsFrom: Record<ContentStat, StatOrigin | null>
  statsAuto: { provider: '' | 'instagram'; at: string | null }
  statsOn: string | null
  notes: string
  // The studio card (Yarin, items 5-12).
  goal: ContentGoal
  /** The main message of the idea, in one sentence. */
  message: string
  /** 'starter': an idea of the first idea bank (built when the avatar was approved); 'lesson': a script that the hook practice brought from lesson 10. */
  batch: '' | 'starter' | 'lesson'
  source: { kind: IdeaSource; label: string }
  fit: Record<FitKey, boolean | null>
  concept: ContentConcept
  videoTypeId: string | null
  templateId: string | null
  hookTemplateId: string | null
  visualId: string | null
  parts: ContentPart[]
  /** The answers of the other templates that were tried on this card (they come back when the template is picked again). */
  savedParts: { templateId: string; parts: ContentPart[] }[]
  picks: SourcePick[]
  scriptMode: ScriptMode
  prep: PrepKey[]
  editNotes: string
  rank: number
  createdAt: string
  updatedAt: string
}
/** Where a saved hook came from: the customer's own words, or a template of the method library as it is. */
export type ContentHookOrigin = 'own' | 'library'
export type ContentHook = { id: string; text: string; origin: ContentHookOrigin; templateId: string | null; createdAt: string }
/** What the hook bank keeps beside the text of a new hook. */
export type HookMeta = { origin?: ContentHookOrigin; templateId?: string | null }
export type ContentGoal = '' | 'reach' | 'trust' | 'connect' | 'leads' | 'sale'
export type IdeaSource = '' | 'avatar' | 'me' | 'method' | 'lesson' | 'ai' | 'model' | 'own'
export type ContentConcept = '' | 'avatar' | 'viral'
export type ScriptMode = '' | 'points' | 'verbatim'
export type PrepKey = 'script' | 'hook' | 'light' | 'sound' | 'phone' | 'look' | 'place' | 'takes'
export type FitKey = 'trust' | 'connect' | 'share'
export type SourceGroup = 'avatar' | 'me'
/** One part of a writing template, with what the customer wrote in it. */
export type ContentPart = { title: string; question: string; text: string }
/** A fact from the avatar or the "who am I" material that a script is built on (a copy). */
export type SourcePick = { group: SourceGroup; category: string; text: string }

// ---------- The method library of the content tools (Yarin, items 5-12) ----------

export type MethodKind = 'strategy' | 'videoType' | 'writingTemplate' | 'hookFamily' | 'hookTemplate' | 'visualConcept' | 'ideaMethod' | 'cameraDrill'
export type MethodConcept = '' | 'avatar' | 'viral' | 'both'
export type MethodTag = 'tripod' | 'mic' | 'helper' | 'edit' | 'home' | 'outdoor' | 'work'
/** Yarin's ten hook styles (the filter of the hook warehouse); '' = not set. */
export type HookStyle = '' | 'curiosity' | 'provocation' | 'emotion' | 'pain' | 'result' | 'belief' | 'story' | 'relate' | 'authority' | 'direct'
export type MethodItem = {
  id: string
  kind: MethodKind
  /** Binds a fixed tool to the item (the idea methods, the camera difficulties, the two concepts); '' for most items. */
  key: string
  title: string
  summary: string
  /** A writing template's group in the customer's picker; '' = the old grouping (see `templateCategory`). */
  category: string
  /** A short tip for the customer, shown in a callout when the item is picked. */
  note: string
  body: string
  /** Each step of a writing template is one question; `sources` = the kinds of the customer's material that answer it ("avatar:pains"; empty = all). */
  steps: { title: string; text: string; sources?: string[] }[]
  examples: string[]
  pros: string[]
  cons: string[]
  concept: MethodConcept
  parentId: string | null
  links: string[]
  tags: MethodTag[]
  /** The style of a hook family or template; a template without one takes its family's. */
  style: HookStyle
  lesson: string
  order: number
  // The team's view only.
  published?: boolean
  starter?: boolean
  updatedBy?: string
  updatedAt?: string
}

export type SourceEntry = { id: string; group: SourceGroup; category: string; text: string; from: string; taskId: string; status: 'approved' | 'submitted' | 'draft' }
export type StudioData = {
  library: MethodItem[]
  sources: {
    entries: SourceEntry[]
    files: { taskId: string; group: SourceGroup; from: string; text: string }[]
    lessons: { group: SourceGroup; taskId: string; chapterId: string; title: string }[]
    categories: Record<SourceGroup, { key: string; label: string }[]>
  }
  lessonIdeas: { text: string; from: string }[]
  ai: { works: boolean; readsWorks: boolean }
  /** The content card's help: the team's guide video ('' for none); `team` is an admin looking as the customer. */
  guide?: { video: string; team: boolean; user: string }
}

// ---------- "ההתקדמות שלי" (PDF task 10) ----------

/** What the progress page needs beyond the plan and the game: personal follow-up tasks and this week's sales practice. */
export type ProgressExtras = {
  follow: {
    total: number
    done: number
    submitted: number
    returned: number
    open: number
    next: { id: string; title: string; status: 'open' | 'returned' } | null
  }
  practice: { week: number; lastScore: number | null; lastAt: string | null }
  notes: number
}

// ---------- A message to all the participants (sent by Adi on WhatsApp) ----------

export type BroadcastStatus = 'sending' | 'paused' | 'done' | 'stopped' | 'failed'
export type BroadcastRecipientStatus = 'queued' | 'sending' | 'sent' | 'skipped' | 'failed'

export type BroadcastWindow = { open: boolean; reason: 'quiet' | 'late' | null; opensAt: string | null; endsAt: string }

/** Who gets the message now (never a phone number), who does not and why, and whether it can go out. */
export type BroadcastAudience = {
  configured: boolean
  /** Adi's WhatsApp messages to customers are on. */
  sendOn: boolean
  /** Adi's updates to the team are on (the test send uses them). */
  testOn: boolean
  /** Another message to everyone is being sent. */
  busy: boolean
  recipients: { id: string; name: string }[]
  excluded: { id: string; name: string; reason: string }[]
  inactive: number
  window: BroadcastWindow
  hours: string
  perMessageMs: number
  max: number
  placeholders: string[]
  /** Files can be attached (the storage bucket is set up). */
  files: boolean
  /** Green API's limits: the largest file, and the longest text under a file. */
  fileMax: number
  captionMax: number
}

export type BroadcastFileKind = 'video' | 'audio' | 'image' | 'file'

/** A video, a voice recording, a picture or a PDF that goes with a message to everyone. url: a short-lived address. */
export type BroadcastAttachment = { key: string; name: string; type: string; size: number; kind: BroadcastFileKind; url: string | null }

export type BroadcastView = {
  id: string
  text: string
  attachment: BroadcastAttachment | null
  by: string
  status: BroadcastStatus
  holdUntil: string | null
  note: string
  createdAt: string
  finishedAt: string | null
  counts: { total: number; sent: number; failed: number; skipped: number; queued: number }
  recipients: { customerId: string; name: string; status: BroadcastRecipientStatus; reason: string; at: string | null }[]
}

// ---------- The league and the player profiles (PDF tasks 23 and 25) ----------

export type TierKey = 'bronze' | 'silver' | 'gold' | 'platinum' | 'diamond' | 'legend'
export type Tier = { key: TierKey; label: string; min: number }
export type TierState = Tier & { index: number; next: Tier | null }
export type LeagueSeason = { month: string; start: string; end: string; days: number; day: number; daysLeft: number }
export type LeaguePillars = { learning: number; works: number; streak: number; community: number }
export type BusinessField = { key: string; label: string }
export type PlayerField = { key: string; label: string; text: string }
export type LeagueLevel = { level: number; floor: number; nextAt: number }

/** One row of a board. `move`: places up (negative: down) since yesterday (season) or a week ago (all the time). */
export type BoardRow = {
  id: string
  name: string
  avatarUrl: string | null
  person: PersonId | null
  field: PlayerField | null
  level: number
  streak: number
  tier: TierKey
  score: number
  rank: number | null
  move: number | 'new' | null
  me: boolean
}

export type LeaguePoints = {
  approvedWork: number
  followDone: number
  practiceDone: number
  activeDay: number
  message: number
  messageCap: number
  success: number
  successCap: number
  challenge: number
  challengeCap: number
  cheer: number
  cheerCap: number
}

export type League =
  | { on: false; reason: 'no-plan' | 'off' }
  | {
      on: true
      season: LeagueSeason
      tiers: Tier[]
      points: LeaguePoints
      players: number
      me: {
        id: string
        name: string
        hidden: boolean
        teamHidden: boolean
        introSeen: boolean
        fieldSet: boolean
        level: LeagueLevel
        streak: { current: number; best: number }
        season: { score: number; rank: number | null; move: number | 'new' | null; tier: TierState; activeDays: number; pillars: LeaguePillars }
        all: { score: number; rank: number | null }
        week: { score: number; rank: number | null }
      }
      boards: { season: BoardRow[]; all: BoardRow[] }
      hot: BoardRow[]
      fields: (BusinessField & { count: number })[]
    }

export type PlayerBadge = { key: string; icon: string; label: string; hint: string; earned: boolean }

export type PlayerProfile = {
  id: string
  name: string
  avatarUrl: string | null
  person: PersonId | null
  look: Look
  field: PlayerField | null
  bio: string
  canHelp: string
  lookingFor: string
  since: string | null
  level: LeagueLevel
  xp: number
  streak: { current: number; best: number }
  tier: TierState
  season: { score: number; rank: number | null; pillars: LeaguePillars; activeDays: number }
  all: { score: number; rank: number | null; pillars: LeaguePillars }
  players: number
  skills: { key: string; label: string; points: number; level: number; floor: number; nextAt: number | null; max: number }[] | null
  journey: {
    levelsDone: number
    levels: number
    current: string | null
    finished: boolean
    zone: { key: string; title: string | null } | null
    zonesReached: number
    zonesTotal: number
  } | null
  badges: PlayerBadge[] | null
  seasons: { month: string; score: number; rank: number | null; players: number; tier: TierKey }[] | null
  wins: { id: string; text: string; cheers: number; at: string }[] | null
  me: boolean
  hidden?: boolean
  teamHidden?: boolean
}

export type ProfileShow = { skills: boolean; journey: boolean; badges: boolean; wins: boolean }

/** The customer's own league settings. */
export type OwnPlayerProfile = {
  nickname: string
  defaultName: string
  field: string | null
  fieldText: string
  bio: string
  canHelp: string
  lookingFor: string
  picture: 'photo' | 'character'
  hasPhoto: boolean
  show: ProfileShow
  hidden: boolean
  teamHidden: boolean
  blocked: { id: string; name: string }[]
}

export type AdminLeagueRow = {
  id: string
  name: string
  leagueName: string
  avatarUrl: string | null
  field: PlayerField | null
  level: number
  streak: number
  tier: TierKey
  season: { score: number; rank: number | null; pillars: LeaguePillars }
  all: { score: number; rank: number | null }
  week: number
  hidden: boolean
  teamHidden: boolean
  teamNote: string
  reports: number
  blocks: number
}

export type AdminLeague = {
  plan: { id: string; title: string }
  on: boolean
  season: LeagueSeason
  tiers: Tier[]
  points: LeaguePoints
  players: number
  rows: AdminLeagueRow[]
}

export type AdminLeagueReport = {
  id: string
  name: string
  leagueName: string
  bio: string
  fieldText: string
  canHelp: string
  lookingFor: string
  teamHidden: boolean
  reports: { name: string; reason: string; at: string }[]
  last: string | null
}
