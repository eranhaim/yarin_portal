// The service centre's rules (Yarin, 15 Dec, answer 5): pure functions, no database, so scripts/service-check.ts
// can test them. facts.ts reads the records and tick.ts acts on the result.

export type ServiceKind = 'fine' | 'waitingTeam' | 'notExecuting' | 'stuckPro' | 'stuckTech' | 'dropout'
export type ServiceTone = 'ok' | 'info' | 'warn' | 'danger'
/** The step of the day rules: 1 Adi reminds, 2 Adi finds the block, 3 the coach hears, 7 a personal dropout check. */
export type ServiceStep = 0 | 1 | 2 | 3 | 7

export const SERVICE_LABEL: Record<ServiceKind, string> = {
  fine: 'בסדר',
  waitingTeam: 'ממתין לנו',
  notExecuting: 'לא מבצע',
  stuckPro: 'תקוע מקצועית',
  stuckTech: 'תקוע טכנית',
  dropout: 'סיכון נשירה',
}

// ---------- Working days ----------

/**
 * The Israeli holidays and memorial days on which nobody is expected to work (the first and last days of the
 * festivals, Rosh Hashana, Yom Kippur, Independence Day). Fridays and Saturdays are rest days in any case.
 * The list needs a yearly update; a missing year only means that a holiday counts as a working day.
 */
export const HOLIDAYS = new Set([
  // 2026: Pesach (2, 8 Apr), Independence Day (22 Apr), Shavuot (22 May), Rosh Hashana (12–13 Sep), Yom Kippur (21 Sep), Sukkot (26 Sep), Simchat Torah (3 Oct).
  '2026-04-02', '2026-04-08', '2026-04-22', '2026-05-22', '2026-09-12', '2026-09-13', '2026-09-21', '2026-09-26', '2026-10-03',
  // 2027: Pesach (22, 28 Apr), Independence Day (12 May), Shavuot (11 Jun), Rosh Hashana (2–3 Oct), Yom Kippur (11 Oct), Sukkot (16 Oct), Simchat Torah (23 Oct).
  '2027-04-22', '2027-04-28', '2027-05-12', '2027-06-11', '2027-10-02', '2027-10-03', '2027-10-11', '2027-10-16', '2027-10-23',
])

export type AwayRange = { from: string; to: string }

const dayNumber = (day: string) => Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10))) / 86_400_000
const dayOfNumber = (n: number) => new Date(n * 86_400_000).toISOString().slice(0, 10)
export const addDay = (day: string, days: number) => dayOfNumber(dayNumber(day) + days)

/** A day on which the customer is expected to work: Sunday to Thursday, not a holiday, not a vacation. */
export function isWorkingDay(day: string, away: AwayRange[] = []): boolean {
  const weekday = new Date(dayNumber(day) * 86_400_000).getUTCDay()
  if (weekday === 5 || weekday === 6) return false
  if (HOLIDAYS.has(day)) return false
  return !away.some((a) => a.from <= day && day <= a.to)
}

/**
 * The working days that ended with no execution: the days strictly after `last` and strictly before `today` (today is
 * not over yet). Capped at 30, which is far past the last rule.
 */
export function workingDaysBetween(last: string, today: string, away: AwayRange[] = []): number {
  let n = 0
  for (let d = addDay(last, 1), i = 0; d < today && i < 60; d = addDay(d, 1), i++) if (isWorkingDay(d, away)) n++
  return Math.min(n, 30)
}

// ---------- Words that need the team at once ----------

export type Alarm = 'leave' | 'frustration' | 'complaint'
export const ALARM_LABEL: Record<Alarm, string> = { leave: 'רוצה להפסיק', frustration: 'תסכול', complaint: 'תלונה' }

const ALARMS: { kind: Alarm; words: string[] }[] = [
  {
    kind: 'leave',
    words: [
      'רוצה לעזוב', 'לעזוב את התוכנית', 'לעזוב את התכנית', 'לצאת מהתוכנית', 'לצאת מהתכנית', 'רוצה להפסיק', 'להפסיק את התוכנית', 'להפסיק את התכנית',
      'לבטל את התוכנית', 'לבטל את התכנית', 'לבטל את המנוי', 'לבטל את ההשתתפות', 'החזר כספי', 'להחזיר לי את הכסף', 'את הכסף בחזרה', 'אני פורש', 'אני פורשת', 'לא מתאים לי יותר', 'בא לי לוותר', 'רוצה לוותר', 'מוותר על זה', 'מוותרת על זה',
    ],
  },
  {
    kind: 'frustration',
    words: ['מתוסכל', 'מתוסכלת', 'תסכול', 'נמאס לי', 'מיואש', 'מיואשת', 'ייאוש', 'אין לי כוח לזה', 'אין טעם', 'לא מתקדם בכלל', 'לא מתקדמת בכלל', 'שום דבר לא עובד', 'מאוכזב', 'מאוכזבת', 'אכזבה', 'שבור לי', 'שבורה לי', 'מרגיש תקוע', 'מרגישה תקועה'],
  },
  {
    kind: 'complaint',
    words: ['תלונה', 'להתלונן', 'מתלונן', 'מתלוננת', 'לא מקצועי', 'אף אחד לא עונה', 'לא עונים לי', 'לא מקבל מענה', 'לא מקבלת מענה', 'חוסר מקצועיות', 'זלזול', 'לא שווה את הכסף'],
  },
]

/** The most serious alarm in a customer's text, or null. "Leave" wins over frustration, frustration over a complaint. */
export function alarmOf(text: string): Alarm | null {
  const t = text.replace(/\s+/g, ' ')
  for (const a of ALARMS) if (a.words.some((w) => t.includes(w))) return a.kind
  return null
}

const AWAY_WORDS = ['בחופש', 'בחופשה', 'יוצא לחופש', 'יוצאת לחופש', 'בחו"ל', 'בחול', 'במילואים', 'מילואים', 'בטיסה', 'טס ל', 'טסה ל', 'חולה', 'בבית חולים', 'שבעה', 'אבל במשפחה', 'יולדת', 'ילדתי']

/** The customer told Adi that they are away (a vacation, reserve duty, illness, mourning). */
export const saysAway = (text: string) => AWAY_WORDS.some((w) => text.replace(/\s+/g, ' ').includes(w))

// ---------- One customer ----------

export type Signal = { key: string; alarm: Alarm; source: 'adi' | 'chat' | 'complaint' | 'ticket'; text: string; at: Date }

export type ServiceFacts = {
  today: string
  /** The last day with real execution: a task, a work, a practice, the CRM or income. Null: never. */
  lastExecDay: string | null
  /** The last day the customer was heard: an answer to Adi, the community chat, a login, or execution. */
  lastHeardDay: string | null
  /** When the program started for them (the plan was given, or the customer was created). */
  startDay: string
  away: AwayRange[]
  /** Open tasks the customer can do now (to do, or to fix). */
  openTodo: number
  /** Tasks that wait for Yarin or Oran (a personal check, a hand-in to approve). */
  waitingTeam: number
  /** The first task of today's plan, or the first open task, for Adi's message. */
  nextTask: string | null
  /** Tasks of the plan of the day that wait 3 days and more. */
  stuckPicks: { title: string; days: number }[]
  /** Works on which the examiner found that the customer is stuck (several rounds). */
  stuckWorks: string[]
  /** What Adi found out: the open blocks and why. */
  blocks: { task: string; reason: string }[]
  /** An open technical problem: an Adi ticket of kind technical, or a bug report. */
  techOpen: string[]
  /** The sales calls and the deals of the last 14 days (null: no CRM). */
  calls14: number | null
  deals14: number | null
  /** Lessons watched in the last 14 days, and business actions (CRM, income, business tasks) in the same days. */
  lessons14: number
  business14: number
  /** New alarm words since the last run. */
  signals: Signal[]
  /** The customer said lately that they are away. */
  awayHint: string | null
}

export type ServiceResult = {
  kind: ServiceKind
  step: ServiceStep
  /** Working days with no execution. */
  idleDays: number
  /** Working days without a word or an action. */
  silentDays: number
  tone: ServiceTone
  /** The reason in one line, for the list ("לא ביצע משימות 3 ימי עבודה"). */
  reason: string
  /** The recommended action ("פעולה מומלצת"). */
  advice: string
  /** Many lessons and no business activity (Yarin, 15 Dec). */
  learningOnly: boolean
  /** The team must hear now (frustration, a wish to stop, a complaint). */
  urgent: boolean
}

const days = (n: number) => (n === 1 ? 'יום עבודה אחד' : n === 2 ? 'יומיים עבודה' : `${n} ימי עבודה`)
export const LEARNING_LESSONS = 5
export const CALLS_NO_DEAL = 5

/** The step of the day rules for this many idle working days. */
export function stepOf(idle: number, silent: number): ServiceStep {
  if (idle >= 7 && silent >= 7) return 7
  if (idle >= 3) return 3
  if (idle >= 2) return 2
  if (idle >= 1) return 1
  return 0
}

export function classify(f: ServiceFacts): ServiceResult {
  const lastExec = f.lastExecDay && f.lastExecDay > f.startDay ? f.lastExecDay : f.startDay
  const idle = workingDaysBetween(lastExec, f.today, f.away)
  const heard = [f.lastHeardDay, lastExec].filter((d): d is string => Boolean(d)).sort().at(-1) ?? f.startDay
  const silent = workingDaysBetween(heard, f.today, f.away)
  const learningOnly = f.lessons14 >= LEARNING_LESSONS && f.business14 === 0
  const base = { idleDays: idle, silentDays: silent, learningOnly, urgent: false }

  // 1. Words that need the team now: not after 7 days.
  const worst = (['leave', 'frustration', 'complaint'] as const).map((a) => f.signals.find((s) => s.alarm === a)).find(Boolean)
  if (worst) {
    const quote = worst.text.replace(/\s+/g, ' ').slice(0, 80)
    return {
      ...base,
      kind: 'dropout',
      step: stepOf(idle, silent),
      tone: 'danger',
      urgent: true,
      reason: `${ALARM_LABEL[worst.alarm]}: „${quote}${worst.text.length > 80 ? '…' : ''}”`,
      advice: worst.alarm === 'leave' ? 'להתקשר עוד היום, להקשיב ולהבין מה קרה לפני שמחליטים משהו' : 'שיחה אישית קצרה: להקשיב, להכיר בקושי ולסכם צעד אחד',
    }
  }

  // Away (a vacation that the team marked is already out of the working days): what the customer told Adi holds the alerts.
  const step = f.awayHint ? (Math.min(stepOf(idle, silent), 2) as ServiceStep) : stepOf(idle, silent)

  // 2. Gone: no execution and no word for 7 working days.
  if (step === 7) {
    return { ...base, kind: 'dropout', step, tone: 'danger', reason: `בלי ביצוע ובלי מענה ${days(idle)}`, advice: 'בדיקת נשירה אישית: שיחת טלפון מהמלווה' }
  }

  // 3. A technical problem stops them: it is ours to fix.
  if (f.techOpen.length) {
    return { ...base, kind: 'stuckTech', step: Math.min(step, 2) as ServiceStep, tone: 'warn', reason: `תקלה טכנית פתוחה: ${f.techOpen[0]!.slice(0, 70)}`, advice: 'לפתור את התקלה ולעדכן את הלקוח' }
  }

  // 4. Stuck in the work itself.
  const proBlock = f.blocks.find((b) => b.reason === 'understanding' || b.reason === 'ability')
  const callsNoDeal = f.calls14 !== null && f.calls14 >= CALLS_NO_DEAL && (f.deals14 ?? 0) === 0
  if (f.stuckWorks.length || proBlock || callsNoDeal) {
    const reason = callsNoDeal
      ? `ביצע ${f.calls14} שיחות מכירה בלי סגירה`
      : f.stuckWorks.length
        ? `נתקע בעבודה „${f.stuckWorks[0]!.slice(0, 50)}”`
        : `מתקשה ב„${proBlock!.task.slice(0, 50)}” (${proBlock!.reason === 'understanding' ? 'לא ברור לו מה לעשות' : 'הביצוע קשה'})`
    return {
      ...base,
      kind: 'stuckPro',
      step,
      tone: step >= 3 ? 'danger' : 'warn',
      reason,
      advice: callsNoDeal ? 'ניתוח שיחות מכירה' : f.stuckWorks.length ? 'בדיקה אישית של העבודה והכוונה מקצועית' : 'הסבר אישי קצר והתאמת המשימה',
    }
  }

  // 5. Nothing to do now but wait for us: never the customer's non-performance (Yarin, 15 Dec, point 3).
  if (f.openTodo === 0 && f.waitingTeam > 0) {
    return { ...base, kind: 'waitingTeam', step: 0, idleDays: 0, tone: 'info', reason: `ממתין לבדיקה שלנו (${f.waitingTeam})`, advice: 'לבדוק את מה שהוגש' }
  }
  if (f.openTodo === 0) {
    return { ...base, kind: 'fine', step: 0, tone: 'ok', reason: 'אין משימות פתוחות', advice: learningOnly ? 'לתת צעד עסקי ראשון' : '' }
  }

  // 6. Does not execute.
  if (step > 0) {
    const stuck = f.stuckPicks[0]
    return {
      ...base,
      kind: 'notExecuting',
      step,
      tone: step >= 3 ? 'danger' : step === 2 ? 'warn' : 'info',
      reason: stuck && step >= 2 ? `„${stuck.title.slice(0, 50)}” מחכה ${stuck.days} ימים` : `לא ביצע משימות ${days(idle)}`,
      advice: step >= 3 ? 'בירור חסם ובניית תוכנית ביצוע' : step === 2 ? 'עדי מבררת מה עוצר ומקטינה את המשימה' : 'עדי מזכירה ובודקת',
    }
  }
  if (learningOnly) {
    return { ...base, kind: 'fine', step: 0, tone: 'warn', reason: `צפה ב-${f.lessons14} שיעורים בשבועיים, בלי פעילות עסקית`, advice: 'לתת צעד עסקי ראשון: פנייה אחת ללקוח' }
  }
  return { ...base, kind: 'fine', step: 0, tone: 'ok', reason: '', advice: '' }
}

/**
 * The customer needs a person from the team (the list "לקוחות שדורשים טיפול"). Steps 1 and 2 are Adi's, and work that
 * waits for a check has its own list.
 */
export const needsTeam = (r: Pick<ServiceResult, 'kind' | 'step' | 'urgent' | 'learningOnly'>) =>
  r.urgent || r.step >= 3 || r.kind === 'stuckTech' || (r.kind === 'stuckPro' && r.step >= 2) || (r.learningOnly && r.kind === 'fine')
