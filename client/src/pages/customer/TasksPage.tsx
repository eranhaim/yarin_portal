import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { Icon, type IconName } from '../../components/Icon'
import { api, errorMessage } from '../../lib/api'
import { formatDateTime } from '../../lib/format'
import { dueLabel, GROUP_LABEL, LEVELS, minutesText, type MyTaskGroup, type MyTaskItem, type TasksOverview, type Today } from '../../lib/tasks'
import { LevelChip } from './TodayCard'
import './tasks.css'

// "המשימות שלי" (Yarin, 10 Dec, item 17): one area for everything the customer has to do now. The lessons, the
// personal tasks from Yarin and Oran and the running work of the business come as one list, in the order to do them.
// Every task says what it is, the output that is expected, until when, and has one button to the place where it is
// done. The list is computed by the server from the customer's own data, so it updates by itself when they work.
//
// Yarin, 15 Dec: every task has a level of importance (P1–P4), a time and a reason. The page opens with the tasks of
// today (at most three, the same ones as on the home screen); the rest wait under "בהמשך השבוע", by importance, so
// the customer is not shown the whole load at once.

const GROUP_ICON: Record<MyTaskGroup, IconName> = { lesson: 'star', team: 'users', business: 'chart', practice: 'brain' }
const FILTERS: (MyTaskGroup | 'all')[] = ['all', 'lesson', 'team', 'business', 'practice']

const REST_SHOWN = 5
const DONE_SHOWN = 3

export function TasksPage() {
  const [data, setData] = useState<TasksOverview | null>(null)
  const [day, setDay] = useState<Today | null>(null)
  const [error, setError] = useState('')
  const [filter, setFilter] = useState<MyTaskGroup | 'all'>('all')
  // Less at one time: the rest of the week and the finished tasks show a few lines, and more on a click.
  const [allRest, setAllRest] = useState(false)
  const [allDone, setAllDone] = useState(false)

  useEffect(() => {
    let off = false
    const load = () =>
      api<TasksOverview>('/me/my-tasks')
        .then((res) => {
          if (off) return
          setData(res)
          setError('')
        })
        .catch((err) => !off && setError(errorMessage(err)))
        // The plan of the day marks which of the tasks are today's. Without it the page still shows the whole list.
        .then(() => api<Today>('/me/today'))
        .then((res) => !off && res && setDay(res))
        .catch(() => undefined)
    void load()
    // Back from the screen where a task was done: the list shows the new state.
    const onShow = () => document.visibilityState === 'visible' && void load()
    document.addEventListener('visibilitychange', onShow)
    return () => {
      off = true
      document.removeEventListener('visibilitychange', onShow)
    }
  }, [])

  if (error && !data) {
    return (
      <div className="alert alert--error" role="alert">
        <Icon name="alert" size={18} /> {error}
      </div>
    )
  }
  if (!data) {
    return (
      <div className="page-loader">
        <span className="spinner" />
      </div>
    )
  }

  const { done, counts, today, nextMeeting, goal } = data
  // Yarin, 15 Dec: what waits on us is apart from what waits on them, and it sits folded at the end.
  const ours = data.tasks.filter((t) => t.waitingOn === 'team')
  const tasks = data.tasks.filter((t) => t.waitingOn !== 'team')
  // Today's tasks: the plan of the day when it is loaded, and the first tasks of the list until then.
  const todayKeys = day ? day.picks.filter((p) => !p.done).map((p) => p.key) : null
  const main = todayKeys ? todayKeys.map((key) => tasks.find((t) => t.id === key)).filter((t): t is MyTaskItem => Boolean(t)) : data.main
  const mainIds = new Set(main.map((t) => t.id))
  const rest = tasks.filter((t) => !mainIds.has(t.id))
  const countOf = (g: MyTaskGroup | 'all') => (g === 'all' ? tasks.length : tasks.filter((t) => t.group === g).length)
  const shownFilters = FILTERS.filter((g) => g === 'all' || countOf(g) > 0)
  const wanted = filter === 'all' ? rest : tasks.filter((t) => t.group === filter)
  const listed = allRest ? wanted : wanted.slice(0, REST_SHOWN)
  // The rest of the week goes by importance: one block for each level that has tasks.
  const groups = LEVELS.map((l) => ({ ...l, items: listed.filter((t) => t.level === l.level) })).filter((g) => g.items.length > 0)

  return (
    <div className="tasks-page">
      <header className="page-head">
        <span className="gta-eyebrow">הסדר שלכם</span>
        <h1 className="gta-title">המשימות שלי</h1>
        <p>כל מה שמחכה לכם במקום אחד, לפי סדר החשיבות. מתחילים מלמעלה.</p>
        <ul className="tasks-counts" aria-label="סיכום">
          <li>
            <b>{counts.open}</b> מחכות לכם
          </li>
          {counts.late > 0 && (
            <li className="is-late">
              <b>{counts.late}</b> באיחור
            </li>
          )}
          {counts.waiting > 0 && (
            <li className="is-waiting">
              <b>{counts.waiting}</b> אצל ירין ואורן
            </li>
          )}
          {done.length > 0 && (
            <li className="is-done">
              <b>{done.length}</b> הושלמו השבוע
            </li>
          )}
        </ul>
      </header>

      <section className="tasks-goal" aria-label="היעד השבועי">
        <p>
          <Icon name="target" size={16} /> המטרה שלנו השבוע: <b>{goal.headline}</b>
        </p>
        <Link to="/map">לתוכנית היום</Link>
      </section>

      {tasks.length === 0 ? (
        <section className="panel tasks-empty">
          <Icon name="check" size={28} />
          <h2>אין משימות פתוחות כרגע</h2>
          <p>כשתיפתח משימה חדשה בשיעורים, אצל ירין ואורן או בעסק, היא תופיע כאן.</p>
          <Link to="/business" className="btn btn--primary">
            לתוצאות העסק
          </Link>
        </section>
      ) : (
        <>
          {main.length > 0 && filter === 'all' && (
            <section aria-labelledby="tasks-main">
              <h2 id="tasks-main" className="section-title">
                {todayKeys ? (main.length === 1 ? 'המשימה של היום' : `${main.length} המשימות של היום`) : 'מתחילים מכאן'}
              </h2>
              <ol className="tasks-main">
                {main.map((t, i) => (
                  <li key={t.id}>
                    <TaskCard task={t} today={today} number={i + 1} primary={i === 0} />
                  </li>
                ))}
              </ol>
            </section>
          )}

          {nextMeeting && (
            <Link to="/coaching" className="tasks-meeting">
              <Icon name="clock" size={18} />
              <span>
                <small>הפגישה הבאה עם {nextMeeting.with}</small>
                <b>{formatDateTime(nextMeeting.at)}</b>
              </span>
              <Icon name="chevronLeft" size={16} />
            </Link>
          )}

          {(rest.length > 0 || filter !== 'all') && (
            <section aria-labelledby="tasks-all">
              <div className="tasks-all__head">
                <h2 id="tasks-all" className="section-title">
                  {filter === 'all' ? 'בהמשך השבוע' : GROUP_LABEL[filter]}
                </h2>
                {shownFilters.length > 2 && (
                  <div className="tasks-filter" role="tablist" aria-label="סינון לפי מקור">
                    {shownFilters.map((g) => (
                      <button key={g} type="button" role="tab" aria-selected={filter === g} className={filter === g ? 'is-on' : ''} onClick={() => setFilter(g)}>
                        {g === 'all' ? 'הכול' : GROUP_LABEL[g]} <span>{countOf(g)}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
              {groups.length === 0 ? (
                <p className="empty-note">אין כאן משימות נוספות.</p>
              ) : (
                groups.map(({ level, name, what, items }) => (
                  <div key={level} className="tasks-group">
                    <h3 title={what}>
                      <LevelChip level={level} short /> {name}
                    </h3>
                    <ul className="tasks-list">
                      {items.map((t) => (
                        <li key={t.id}>
                          <TaskCard task={t} today={today} />
                        </li>
                      ))}
                    </ul>
                  </div>
                ))
              )}
              {wanted.length > REST_SHOWN && (
                <button type="button" className="tasks-more" onClick={() => setAllRest(!allRest)} aria-expanded={allRest}>
                  {allRest ? 'הצג פחות' : `הצג עוד ${wanted.length - REST_SHOWN}`} <Icon name={allRest ? 'chevronUp' : 'chevronDown'} size={15} />
                </button>
              )}
            </section>
          )}
        </>
      )}

      {ours.length > 0 && (
        <details className="tasks-ours">
          <summary>
            <Icon name="clock" size={16} /> מחכה לנו: <b>{ours.length === 1 ? 'משימה אחת' : `${ours.length} משימות`}</b> אצל ירין ואורן
            <Icon name="chevronDown" size={15} />
          </summary>
          <p>הגשתם, ועכשיו התור שלנו. אין מה לעשות כאן עד שנחזיר תשובה.</p>
          <ul className="tasks-done">
            {ours.map((t) => (
              <li key={t.id}>
                <Link to={t.where.path}>
                  <Icon name="send" size={16} />
                  <span>{t.title}</span>
                  <small>{t.stateLabel}</small>
                </Link>
              </li>
            ))}
          </ul>
        </details>
      )}

      {done.length > 0 && (
        <section aria-labelledby="tasks-done">
          <h2 id="tasks-done" className="section-title">
            הושלמו ב־7 הימים האחרונים
          </h2>
          <ul className="tasks-done">
            {(allDone ? done : done.slice(0, DONE_SHOWN)).map((d) => (
              <li key={d.id}>
                <Link to={d.path}>
                  <Icon name="check" size={16} />
                  <span>{d.title}</span>
                  <small>{GROUP_LABEL[d.group]}</small>
                </Link>
              </li>
            ))}
          </ul>
          {done.length > DONE_SHOWN && !allDone && (
            <button type="button" className="tasks-more" onClick={() => setAllDone(true)}>
              הצג עוד {done.length - DONE_SHOWN} <Icon name="chevronDown" size={15} />
            </button>
          )}
        </section>
      )}

      <p className="tasks-foot">
        <Icon name="bulb" size={15} /> הרשימה מתעדכנת לבד: כשמסיימים שלב בשיעור, מגישים משימה, רושמים פולואפ או מעדכנים את המספרים, המשימה יוצאת מכאן. עדי רואה את אותה רשימה.
      </p>
    </div>
  )
}

function TaskCard({ task: t, today, number, primary = false }: { task: MyTaskItem; today: string; number?: number; primary?: boolean }) {
  const due = dueLabel(t.due, today)
  const percent = t.progress && t.progress.total > 0 ? Math.round((t.progress.done / t.progress.total) * 100) : 0
  return (
    <article className={`tasks-card is-${t.state}${number ? ' tasks-card--main' : ''}${t.late ? ' is-late' : ''}`}>
      {number && (
        <span className="tasks-card__n" aria-hidden="true">
          {number}
        </span>
      )}
      <div className="tasks-card__body">
        <p className="tasks-card__from">
          <Icon name={GROUP_ICON[t.group]} size={14} />
          <span>{GROUP_LABEL[t.group]}</span>
          <span className="tasks-card__from-more">· {t.from}</span>
        </p>
        <h3 className="tasks-card__title">{t.title}</h3>
        <div className="tasks-card__tags">
          <LevelChip level={t.level} />
          <b className={`tasks-tag tasks-tag--${t.state}`}>{t.stateLabel}</b>
          {t.isNew && <b className="tasks-tag tasks-tag--new">חדש</b>}
          {t.required && (
            <b className="tasks-tag tasks-tag--required" title="השלב הבא נפתח אחרי שירין ואורן יאשרו את המשימה">
              משימת חובה
            </b>
          )}
          {due && <small className={`tasks-card__due is-${due.tone}`}>{due.label}</small>}
        </div>
        {primary && t.why && (
          <p className="tasks-card__why">
            <Icon name="bulb" size={14} /> {t.why}
          </p>
        )}
        <details className="tasks-card__more">
          <summary>
            פרטים <Icon name="chevronDown" size={14} />
          </summary>
          <dl className="tasks-card__facts">
            <div>
              <dt>
                <Icon name="target" size={14} /> התוצר
              </dt>
              <dd>{t.output}</dd>
            </div>
            <div>
              <dt>
                <Icon name="calendar" size={14} /> עד מתי
              </dt>
              <dd className={due ? `is-${due.tone}` : 'is-none'}>{due ? due.label : t.group === 'lesson' ? 'בקצב שלכם' : 'בלי תאריך'}</dd>
            </div>
            <div>
              <dt>
                <Icon name="clock" size={14} /> זמן משוער
              </dt>
              <dd>{minutesText(t.minutes)}</dd>
            </div>
          </dl>
          {!primary && t.why && (
            <p className="tasks-card__why">
              <Icon name="bulb" size={14} /> {t.why}
            </p>
          )}
          {t.also.length > 0 && (
            <p className="tasks-card__also">
              אותה משימה גם כאן:{' '}
              {t.also.map((a, i) => (
                <Link key={`${a.path}-${i}`} to={a.path}>
                  {a.label}
                </Link>
              ))}
            </p>
          )}
        </details>
        {t.progress && t.progress.total > 0 && (
          <p className="tasks-card__progress">
            <span className="tasks-card__track" aria-hidden="true">
              <i style={{ width: `${percent}%` }} />
            </span>
            <span>
              {t.progress.done} מתוך {t.progress.total} {t.progress.label}
            </span>
          </p>
        )}
      </div>
      <Link to={t.where.path} className={`btn ${primary ? 'btn--game' : 'btn--sm'} tasks-card__go`}>
        {t.where.label}
        <Icon name="arrowLeft" size={15} />
      </Link>
    </article>
  )
}
