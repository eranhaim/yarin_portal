import type { CSSProperties, ReactNode } from 'react'
import { Link } from 'react-router'
import { Icon, type IconName } from '../../../components/Icon'
import { formatShekels, monthLabel } from '../../../lib/game'
import type { BusinessNumbers, BusinessSummary, CheckState, GameSummary, MyPlan, MyTask, ProgressExtras } from '../../../lib/types'
import { focusPath } from '../customerContext'

// "ההתקדמות שלי" (PDF task 10): three parts, never mixed. Learning (lessons and quizzes), doing (the work handed in,
// the personal tasks and the sales practice) and the business results against the starting point. Every number
// says what it means, and every part ends with the one next step.

/** The same pass mark as the server's quiz check (60% correct). */
const QUIZ_PASS = 0.6

const APPROVED: CheckState[] = ['approved', 'passed']
/** The work waits for the customer: a fix, the team's notes, the examiner's questions, or "improve it later". */
const TO_FIX: CheckState[] = ['returned', 'fix', 'defense', 'accepted']

type Next = { to: string; label: string; why?: string }

/** `extras` is null while it loads; `failed` when it could not load (the numbers show "—"). */
type Props = { plan: MyPlan; game: GameSummary; extras: ProgressExtras | null; failed: boolean }

export function ProgressPanel({ plan, game, extras, failed }: Props) {
  const wait = failed ? '—' : '…'
  const fix = workToFix(plan)
  return (
    <section className="pp" aria-label="ההתקדמות שלי">
      <LearnPart plan={plan} game={game} notes={extras ? extras.notes : null} wait={wait} fixId={fix?.task.id ?? null} />
      <DoPart plan={plan} extras={extras} wait={wait} fix={fix} />
      <ResultsPart business={game.business} diagnosed={plan.route.diagnosed} />
    </section>
  )
}

// ---------- Learning ----------

function LearnPart({ plan, game, notes, wait, fixId }: { plan: MyPlan; game: GameSummary; notes: number | null; wait: string; fixId: string | null }) {
  const { completed, total } = plan.summary
  const percent = total ? Math.round((completed / total) * 100) : 0
  const lessons = plan.library.flatMap((c) => c.lessons)
  const isPassed = (t: MyTask) => Boolean(t.quizBest && t.quizBest.total > 0 && t.quizBest.correct / t.quizBest.total >= QUIZ_PASS)
  const watched = lessons.filter((l) => l.watched).length
  const quizzes = tasksOf(plan).filter((t) => t.hasQuiz)
  const passed = quizzes.filter(isPassed).length
  const { checked, averageScore } = game.learning

  // When the focus is the work that waits for a fix, "יישום בפועל" already sends the customer there:
  // learning then offers a quiz that is still open (the current level first), or the notebook.
  const openQuiz = plan.chapters
    .filter((c) => c.state !== 'locked')
    .sort((a, b) => Number(b.state === 'current') - Number(a.state === 'current'))
    .flatMap((c) => c.tasks.filter((t) => t.hasQuiz && t.id !== fixId && !isPassed(t)).map((task) => ({ chapterId: c.id, task })))[0]
  const next: Next =
    plan.focus.kind === 'finished'
      ? { to: '/learning/notebook', label: 'לסכם במחברת מה למדתם', why: 'סיימתם את כל המסלול.' }
      : plan.focus.kind === 'task' && plan.focus.taskId === fixId
        ? openQuiz
          ? { to: `/level/${openQuiz.chapterId}/task/${openQuiz.task.id}`, label: `לעבור את הבוחן: ${openQuiz.task.title}`, why: 'כמה שאלות קצרות, כדי לוודא שהרעיון יושב.' }
          : { to: '/learning/notebook', label: 'לסכם במחברת את השיעור האחרון', why: 'סיכום קצר במילים שלכם עוזר לתקן את העבודה.' }
        : { to: focusPath(plan), label: plan.focus.kind === 'diagnosis' ? 'לאבחון העסק' : `להמשיך: ${plan.focus.title}`, why: plan.focus.why }

  return (
    <Part tone="learn" icon="brain" title="למידה והבנה" meaning="מה כבר למדתם במסלול: שיעורים, בחנים ומשימות.">
      <div className="pp__big">
        <b className="ltr">{percent}%</b>
        <div>
          <span>
            {completed} מתוך {total} משימות במסלול
          </span>
          <i className="pp__bar" style={{ '--p': `${percent}%` } as CSSProperties} />
        </div>
      </div>
      <ul className="pp__rows">
        <Row label="שיעורים שצפיתם" value={lessons.length ? `${watched}/${lessons.length}` : '—'} hint="שיעור נספר כשצפיתם בו עד הסוף." />
        <Row label="בחנים שעברתם" value={quizzes.length ? `${passed}/${quizzes.length}` : '—'} hint="עוברים בוחן עם 60% תשובות נכונות ומעלה." />
        <Row
          label="ציון ממוצע של הבוחן"
          value={averageScore === null ? '—' : String(averageScore)}
          hint={checked === 0 ? 'עוד לא נבדקה עבודה. הציון מופיע אחרי הבדיקה הראשונה.' : `על ${checked === 1 ? 'עבודה אחת' : `${checked} עבודות`} שנבדקו, מתוך 100.`}
        />
        <Row
          label="המחברת שלי"
          value={notes === null ? wait : String(notes)}
          hint={notes ? 'סיכומי שיעורים ותובנות שכתבתם. המשוב נכנס לשם לבד.' : 'סכמו במילים שלכם שיעור שסיימתם. המשוב נכנס לשם לבד.'}
          to="/learning/notebook"
        />
      </ul>
      <NextStep next={next} />
    </Part>
  )
}

// ---------- Doing ----------

function DoPart({ plan, extras, wait, fix }: { plan: MyPlan; extras: ProgressExtras | null; wait: string; fix: Fix | null }) {
  const works = worksOf(plan)
  const approved = works.filter((t) => APPROVED.includes(t.flow.check))
  const toFix = works.filter((t) => TO_FIX.includes(t.flow.check))
  const inCheck = works.length - approved.length - toFix.length
  const follow = extras?.follow ?? null
  const practice = extras?.practice ?? null

  // The first thing that waits for the customer: work sent back, then a fix, then a personal task, then practice.
  const next: Next =
    fix
      ? { to: `/level/${fix.chapterId}/task/${fix.task.id}`, label: `לתקן: ${fix.task.title}`, why: fix.task.flow.check === 'returned' ? 'ירין ואורן החזירו את העבודה עם הערות.' : 'יש בעבודה מה לשפר לפני שהיא נסגרת.' }
      : follow?.next
        ? { to: `/focus/${follow.next.id}`, label: `למשימה האישית: ${follow.next.title}`, why: follow.next.status === 'returned' ? 'המשימה חזרה אליכם עם משוב.' : undefined }
        : practice && practice.week === 0
          ? { to: '/coach', label: 'לתרגל שיחת מכירה עם המאמן', why: 'תרגול אחד בשבוע שומר על הביטחון בשיחה.' }
          : { to: '/learning/docs', label: 'כל העבודות במסמכי העסק' }

  return (
    <Part tone="do" icon="target" title="יישום בפועל" meaning="מה עשיתם עם מה שלמדתם: עבודות, משימות אישיות ותרגול.">
      <ul className="pp__chips" aria-label="העבודות מהשיעורים">
        <li>
          <b className="ltr">{works.length}</b>
          <span>עבודות הוגשו</span>
        </li>
        <li className="is-ok">
          <b className="ltr">{approved.length}</b>
          <span>אושרו</span>
        </li>
        <li className={toFix.length ? 'is-warn' : ''}>
          <b className="ltr">{toFix.length}</b>
          <span>מחכות לתיקון</span>
        </li>
      </ul>
      {inCheck > 0 && <p className="pp__note">{inCheck === 1 ? 'עבודה אחת בבדיקה.' : `${inCheck} עבודות בבדיקה.`} המשוב יגיע לכאן ולמחברת.</p>}
      <ul className="pp__rows">
        <Row
          label="משימות אישיות שבוצעו"
          value={follow ? (follow.total ? `${follow.done}/${follow.total}` : '—') : wait}
          hint={
            !follow
              ? ' '
              : follow.total === 0
                ? 'משימות מהפגישות ומהמשוב יופיעו כאן.'
                : follow.returned
                  ? `${follow.returned === 1 ? 'משימה אחת חזרה' : `${follow.returned} משימות חזרו`} לתיקון.`
                  : follow.submitted
                    ? `${follow.submitted === 1 ? 'משימה אחת מחכה' : `${follow.submitted} משימות מחכות`} למשוב של ירין ואורן.`
                    : 'משימות מהפגישות ומהמשוב על העבודות.'
          }
          to={follow?.total ? '/focus' : undefined}
        />
        <Row
          label="תרגולי מכירות השבוע"
          value={practice ? (practice.week ? String(practice.week) : 'טרם דווח') : wait}
          muted={practice?.week === 0}
          hint={
            !practice
              ? ' '
              : practice.week === 0
                ? 'סימולציה או ניתוח שיחה עם מאמן המכירות, ב-7 הימים האחרונים.'
                : practice.lastScore !== null
                  ? `ציון אחרון: ${practice.lastScore}. עם מאמן המכירות, ב-7 הימים האחרונים.`
                  : 'עם מאמן המכירות, ב-7 הימים האחרונים.'
          }
          to="/coach"
        />
      </ul>
      <NextStep next={next} />
    </Part>
  )
}

// ---------- Business results ----------

type Tile = { key: string; label: string; value: (n: BusinessNumbers) => number | null; show: (v: number) => string; extra?: (n: BusinessNumbers) => string | null }

const count = (v: number) => v.toLocaleString('he-IL')
const TILES: Tile[] = [
  { key: 'leads', label: 'פניות חדשות', value: (n) => n.leads, show: count },
  { key: 'calls', label: 'שיחות מכירה', value: (n) => n.calls, show: count },
  { key: 'deals', label: 'לקוחות חדשים', value: (n) => n.deals, show: count },
  {
    key: 'money',
    label: 'הכנסות ורווח',
    value: (n) => n.revenue,
    show: formatShekels,
    extra: (n) => (n.profit === null ? null : `רווח ${formatShekels(n.profit)}`),
  },
]

function ResultsPart({ business, diagnosed }: { business: BusinessSummary; diagnosed: boolean }) {
  const { latest, baseline, due } = business
  const compare = Boolean(latest && baseline && latest.month !== baseline.month)
  const next: Next =
    !latest && !diagnosed
      ? { to: '/diagnosis', label: 'לאבחון העסק', why: 'האבחון קובע את נקודת ההתחלה של העסק.' }
      : due
        ? { to: '/business?update=1', label: `לעדכן את ${monthLabel(due)}`, why: 'שתי דקות בחודש, וככה רואים אם העבודה משנה את העסק.' }
        : { to: '/business', label: 'לכל נתוני העסק' }

  return (
    <Part
      tone="biz"
      icon="trendUp"
      title="תוצאות עסקיות"
      meaning={
        latest
          ? compare && baseline
            ? `${monthLabel(latest.month)}, לעומת נקודת ההתחלה (${monthLabel(baseline.month)}).`
            : `נקודת ההתחלה: ${monthLabel(latest.month)}. בעדכון הבא תראו כאן את השינוי.`
          : 'המספרים מהעדכון החודשי שלכם, לעומת נקודת ההתחלה.'
      }
    >
      <ul className="pp__tiles">
        {TILES.map((tile) => {
          const value = latest ? tile.value(latest) : null
          const base = compare && baseline ? tile.value(baseline) : null
          const extra = latest && tile.extra ? tile.extra(latest) : null
          return (
            <li key={tile.key} className={value === null ? 'is-empty' : ''}>
              <small>{tile.label}</small>
              <b className="ltr">{value === null ? '—' : tile.show(value)}</b>
              {value === null ? (
                <Link to={!latest && !diagnosed ? '/diagnosis' : due ? '/business?update=1' : '/business'} className="pp__need">
                  נדרש עדכון
                </Link>
              ) : (
                <>
                  {extra && <span>{extra}</span>}
                  {base !== null && <Change from={base} to={value} />}
                </>
              )}
            </li>
          )
        })}
      </ul>
      <NextStep next={next} />
    </Part>
  )
}

function Change({ from, to }: { from: number; to: number }) {
  if (from <= 0) return <span>{to > 0 ? 'חדש מאז ההתחלה' : 'כמו בהתחלה'}</span>
  const change = to / from - 1
  if (Math.abs(change) < 0.01) return <span>כמו בהתחלה</span>
  return (
    <em className={change > 0 ? 'is-up' : 'is-down'}>
      <Icon name={change > 0 ? 'arrowUp' : 'arrowDown'} size={12} />
      <span className="ltr">{Math.round(Math.abs(change) * 100)}%</span> מההתחלה
    </em>
  )
}

// ---------- Parts ----------

function Part({ tone, icon, title, meaning, children }: { tone: 'learn' | 'do' | 'biz'; icon: IconName; title: string; meaning: string; children: ReactNode }) {
  return (
    <article className={`pp__part is-${tone}`}>
      <header>
        <span className="pp__icon">
          <Icon name={icon} size={18} />
        </span>
        <div>
          <h2>{title}</h2>
          <p>{meaning}</p>
        </div>
      </header>
      {children}
    </article>
  )
}

function Row({ label, value, hint, to, muted }: { label: string; value: string; hint: string; to?: string; muted?: boolean }) {
  const body = (
    <>
      <span className="pp__row-text">
        <b>{label}</b>
        <small>{hint}</small>
      </span>
      <strong className={muted ? 'is-muted' : 'ltr'}>{value}</strong>
    </>
  )
  return <li>{to ? <Link to={to}>{body}</Link> : <div>{body}</div>}</li>
}

function NextStep({ next }: { next: Next }) {
  return (
    <footer className="pp__next">
      <Link to={next.to} className="pp__next-link">
        <span>
          <small>הצעד הבא</small>
          <b>{next.label}</b>
        </span>
        <Icon name="chevronLeft" size={18} />
      </Link>
      {next.why && <p>{next.why}</p>}
    </footer>
  )
}

const tasksOf = (plan: MyPlan): MyTask[] => plan.chapters.flatMap((c) => c.tasks)

/** The lesson work the customer handed in (a check, a worksheet or a file). */
const worksOf = (plan: MyPlan): MyTask[] => tasksOf(plan).filter((t) => t.flow.check !== 'none' || t.worksheetState?.submitted || t.submissions.length > 0)

type Fix = { chapterId: string; task: MyTask }

/** The work that waits for the customer first: sent back, then a fix or questions ("improve later" is not urgent). */
function workToFix(plan: MyPlan): Fix | null {
  const toFix = worksOf(plan).filter((t) => TO_FIX.includes(t.flow.check))
  const task = toFix.find((t) => t.flow.check === 'returned') ?? toFix.find((t) => t.flow.check !== 'accepted')
  const chapter = task ? plan.chapters.find((c) => c.tasks.some((t) => t.id === task.id)) : undefined
  return task && chapter ? { chapterId: chapter.id, task } : null
}
