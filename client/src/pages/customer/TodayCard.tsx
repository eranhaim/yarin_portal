import { useState } from 'react'
import { Link } from 'react-router'
import { Icon } from '../../components/Icon'
import { formatShekels } from '../../lib/game'
import { levelName, minutesText, type DayPick, type GoalMetric, type Today, type TaskLevel } from '../../lib/tasks'
import './today.css'

// The plan of the day (Yarin, 15 Dec): the customer opens the portal and sees the goal of the week, the weekly
// numbers, and at most three main tasks for today, each with its time, its track and the reason it matters. Every
// row opens the exact place where the task is done. The rest of the list waits in the week ("המשימות שלי").
//
// The numbers come from the CRM and from the money that was collected. A number that the system does not have is
// shown as "אין נתון", and a target that nobody set is shown as missing: nothing here is made up.

const greeting = () => {
  const hour = new Date().getHours()
  return hour < 5 ? 'לילה טוב' : hour < 12 ? 'בוקר טוב' : hour < 17 ? 'צהריים טובים' : 'ערב טוב'
}

const COUNT_WORD = ['', 'המשימה שלכם להיום', 'שתי המשימות שלכם להיום', 'שלוש המשימות שלכם להיום']
const dayMonth = (day: string) => `${Number(day.slice(8, 10))}.${Number(day.slice(5, 7))}`

export function LevelChip({ level, short = false }: { level: TaskLevel; short?: boolean }) {
  return (
    <span className={`level-chip level-chip--${level}`} title={`P${level} · ${levelName(level)}`}>
      <i aria-hidden="true" />
      <b>P{level}</b>
      {!short && <span>{levelName(level)}</span>}
    </span>
  )
}

export function TodayCard({ data, name, onMore }: { data: Today; name: string; onMore: () => void }) {
  const { goal, picks } = data
  const income = goal.metrics.find((m) => m.key === 'income')!
  // The counters of the week: the three steps of the sale always; follow-ups when they have a target or a number.
  const counters = goal.metrics.filter((m) => m.key === 'leads' || m.key === 'calls' || m.key === 'deals' || (m.key === 'followUps' && (m.target !== null || (m.value ?? 0) > 0)))
  const first = name.trim().split(/\s+/)[0] ?? ''
  const allDone = picks.length > 0 && data.done === picks.length
  const next = picks.find((p) => !p.done)
  const hasIncomeTarget = income.target !== null && income.target > 0
  const lastDay = data.last && (data.last.done.length > 0 || data.last.missed.length > 0) ? data.last : null
  // A wide screen has room for the numbers of the week; a phone opens them on a click.
  const [numbersOpen, setNumbersOpen] = useState(() => typeof window !== 'undefined' && window.matchMedia('(min-width: 900px)').matches)

  return (
    <section className="today" aria-label="תוכנית העבודה של היום">
      {/* The first view: the greeting, the goal of the week, the tasks of today and one action. */}
      <header className="today__head">
        <h1>
          {greeting()}
          {first ? `, ${first}` : ''}
        </h1>
        <p className="today__goal">
          המטרה שלנו השבוע: <b>{goal.headline}</b>
        </p>
      </header>

      <div className="today__tasks">
        <h2>
          {picks.length === 0 ? 'אין משימות פתוחות להיום' : (COUNT_WORD[Math.min(picks.length, 3)] ?? `${picks.length} המשימות שלכם להיום`)}
        </h2>
        {picks.length === 0 ? (
          <p className="today__empty">
            <Icon name="check" size={18} /> הכול מעודכן. כשתיפתח משימה חדשה, היא תופיע כאן.
          </p>
        ) : (
          <ol className="today__list">
            {picks.map((p) => (
              <li key={p.key}>
                <PickRow pick={p} isNext={p === next} />
              </li>
            ))}
          </ol>
        )}
        {next ? (
          <Link to={next.where.path} className="btn btn--game today__start">
            <Icon name="arrowLeft" size={17} /> {data.done > 0 ? 'למשימה הבאה' : 'להתחיל במשימה הראשונה'}
          </Link>
        ) : (
          data.canAddMore && (
            <button type="button" className="btn btn--game today__start" onClick={onMore}>
              <Icon name="plus" size={16} /> סיימתם את היום. עוד משימה אחת?
            </button>
          )
        )}
        {picks.length > 0 && (
          <p className={`today__done${allDone ? ' is-all' : ''}`} role="status">
            {allDone && <Icon name="check" size={16} />}
            הושלמו {data.done} מתוך {picks.length} {picks.length === 1 ? 'משימה יומית' : 'משימות יומיות'}
            {!allDone && data.minutes > 0 && <span> · נשארו בערך {minutesText(data.minutes)}</span>}
          </p>
        )}
      </div>

      {/* Everything else waits lower, closed until a click. */}
      <details className="today__fold" open={numbersOpen} onToggle={(e) => setNumbersOpen(e.currentTarget.open)}>
        <summary>
          <Icon name="chart" size={16} />
          <span>המספרים של השבוע</span>
          <small>{hasIncomeTarget ? (income.value === null ? `יעד ${formatShekels(income.target!)}` : `${formatShekels(income.value)} מתוך ${formatShekels(income.target!)}`) : goal.met.total > 0 ? `${goal.met.done} מתוך ${goal.met.total} יעדים` : ''}</small>
          <Icon name="chevronDown" size={16} />
        </summary>
        <div className="today__fold-body">
          <div className="today__income">
            <small>יעד הכנסות שבועי</small>
            {hasIncomeTarget ? (
              <>
                <b>{formatShekels(income.target!)}</b>
                <span className="today__bar" role="progressbar" aria-valuemin={0} aria-valuemax={income.target!} aria-valuenow={Math.min(income.value ?? 0, income.target!)} aria-label="התקדמות ליעד ההכנסות השבועי">
                  <i style={{ width: `${Math.min(100, ((income.value ?? 0) / income.target!) * 100)}%` }} />
                </span>
                <span className="today__income-of">{income.value === null ? 'אין נתון על הכנסות השבוע. רשמו תשלום ב־CRM והוא יופיע כאן.' : `${formatShekels(income.value)} מתוך ${formatShekels(income.target!)}`}</span>
              </>
            ) : (
              <>
                <b className="is-none">עוד לא נקבע</b>
                <span className="today__income-of">
                  {income.value !== null && `נגבו השבוע ${formatShekels(income.value)}. `}
                  <Link to="/business/money">קובעים יעד חודשי בכספים</Link>, והיעד השבועי מחושב ממנו.
                </span>
              </>
            )}
          </div>
          <ul className="today__counters" aria-label="מספרי השבוע">
            {counters.map((m) => (
              <Counter key={m.key} metric={m} />
            ))}
          </ul>
          <p className="today__note">
            המספרים נקראים מה־CRM ומהכספים שלכם.
            {goal.headlineBy === 'auto' && ' המטרה השבועית נקבעה לפי המצב שלכם במערכת, וירין ואורן יכולים לדייק אותה.'}
          </p>
          {/* Yarin, 15 Dec: no invented numbers. Each target says where it came from, behind one more click. */}
          {goal.metrics.some((m) => m.how) && (
            <details className="today__how">
              <summary>איך חושב היעד?</summary>
              <ul>
                {goal.metrics
                  .filter((m) => m.how)
                  .map((m) => (
                    <li key={m.key}>
                      <b>{m.label}:</b> {m.how}
                    </li>
                  ))}
              </ul>
              {goal.note && <p>{goal.note}</p>}
            </details>
          )}
        </div>
      </details>

      {(data.evening || lastDay || data.windows.length > 0 || data.nextMeeting) && (
        <details className="today__fold">
          <summary>
            <Icon name="clock" size={16} />
            <span>{data.evening ? 'סיכום היום' : 'היום שלכם'}</span>
            <small>{data.evening && data.tomorrow ? 'והמיקוד למחר' : lastDay && lastDay.missed.length > 0 ? `${lastDay.missed.length} עברו מאתמול` : ''}</small>
            <Icon name="chevronDown" size={16} />
          </summary>
          <div className="today__fold-body">
            {data.evening && (
              <div className="today__close">
                <p>
                  {data.done > 0 ? `ביצעתם ${data.done} מתוך ${picks.length}.` : picks.length > 0 ? 'היום עוד לא סומנה משימה כבוצעה.' : 'לא היו משימות פתוחות היום.'}
                  {data.tomorrow && (
                    <>
                      {' '}
                      המיקוד למחר: <b>{data.tomorrow.title}</b>.
                    </>
                  )}
                </p>
                {picks.some((p) => !p.done) && <p className="today__note">מה שלא בוצע עובר למחר ויהיה ראשון. לא מתווספות משימות בגללו.</p>}
              </div>
            )}
            {!data.evening && lastDay && (
              <div className="today__close">
                <p>
                  <b>מהיום הקודם ({dayMonth(lastDay.day)}):</b> {lastDay.done.length > 0 && `הושלמו ${lastDay.done.length}. `}
                  {lastDay.missed.length > 0 && (
                    <>
                      {lastDay.missed.length === 1 ? 'משימה אחת עברה להיום' : `${lastDay.missed.length} משימות עברו להיום`}, והן ראשונות בתור. לא נוספו משימות בגללן.
                    </>
                  )}
                </p>
              </div>
            )}
            {(data.windows.length > 0 || data.nextMeeting) && (
              <ul className="today__when">
                {data.windows.length > 0 && (
                  <li>
                    <Icon name="clock" size={15} /> חלון העבודה שלכם היום: <b dir="ltr">{data.windows.join(' · ')}</b>
                  </li>
                )}
                {data.nextMeeting && (
                  <li>
                    <Icon name="calendar" size={15} /> <Link to="/coaching">הפגישה הבאה עם {data.nextMeeting.with}</Link>
                  </li>
                )}
              </ul>
            )}
          </div>
        </details>
      )}

      <Link to="/tasks" className="today__all">
        {data.later > 0 ? `עוד ${data.later} ${data.later === 1 ? 'משימה מחכה' : 'משימות מחכות'} בהמשך השבוע` : 'כל המשימות שלי'}
        <Icon name="arrowLeft" size={15} />
      </Link>
    </section>
  )
}

function Counter({ metric: m }: { metric: GoalMetric }) {
  const hasTarget = m.target !== null && m.target > 0
  const percent = hasTarget ? Math.min(100, ((m.value ?? 0) / m.target!) * 100) : 0
  return (
    <li>
      <Link to={m.path} title={`הנתון נקרא מ${m.from}`}>
        <small>{m.label}</small>
        <b className={m.value === null ? 'is-none' : ''}>{m.value === null ? 'אין נתון' : hasTarget ? `${m.value}/${m.target}` : m.value}</b>
        <span className="today__bar" aria-hidden="true">
          <i style={{ width: `${percent}%` }} />
        </span>
        <span className="today__counter-note">{!hasTarget ? 'בלי יעד' : m.value === null ? `יעד ${m.target}` : ''}</span>
      </Link>
    </li>
  )
}

/** One task of the day: one click opens the place where it is done. The reason shows for the task that is next. */
function PickRow({ pick: p, isNext }: { pick: DayPick; isNext: boolean }) {
  return (
    <Link to={p.where.path} className={`today-row today-row--${p.level}${p.done ? ' is-done' : ''}${isNext ? ' is-next' : ''}`} aria-label={`${p.title}. ${p.done ? p.stateLabel : p.where.label}`} title={p.why}>
      <span className="today-row__check" aria-hidden="true">
        {p.done && <Icon name="check" size={15} />}
      </span>
      <span className="today-row__body">
        <b className="today-row__title">{p.title}</b>
        <span className="today-row__meta">
          {minutesText(p.minutes)} · {p.trackLabel || (p.track === 'income' ? 'יצירת הכנסות' : 'בניית העסק')}
          {p.done ? <em> · {p.stateLabel}</em> : p.stuck ? <em className="is-stuck"> · מחכה כבר {p.carried} ימים</em> : p.carried > 0 ? <em> · עברה מאתמול</em> : null}
        </span>
        {isNext && p.why && <span className="today-row__why">{p.why}</span>}
        {isNext && p.stuck && <span className="today-row__why is-stuck">משהו עוצר אותה? פצלו אותה לצעד קטן של 10 דקות, או כתבו לירין ואורן מה חסר.</span>}
      </span>
      <LevelChip level={p.level} short />
    </Link>
  )
}
