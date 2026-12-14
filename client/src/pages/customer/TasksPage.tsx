import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { Icon, type IconName } from '../../components/Icon'
import { api, errorMessage } from '../../lib/api'
import { formatDateTime } from '../../lib/format'
import { dueLabel, GROUP_LABEL, type MyTaskGroup, type MyTaskItem, type TasksOverview } from '../../lib/tasks'
import './tasks.css'

// "המשימות שלי" (Yarin, 10 Dec, item 17): one area for everything the customer has to do now. The lessons, the
// personal tasks from Yarin and Oran and the running work of the business come as one list, in the order to do them.
// Every task says what it is, the output that is expected, until when, and has one button to the place where it is
// done. The list is computed by the server from the customer's own data, so it updates by itself when they work.

const GROUP_ICON: Record<MyTaskGroup, IconName> = { lesson: 'star', team: 'users', business: 'chart', practice: 'brain' }
const FILTERS: (MyTaskGroup | 'all')[] = ['all', 'lesson', 'team', 'business', 'practice']

export function TasksPage() {
  const [data, setData] = useState<TasksOverview | null>(null)
  const [error, setError] = useState('')
  const [filter, setFilter] = useState<MyTaskGroup | 'all'>('all')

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

  const { main, tasks, done, counts, today, nextMeeting } = data
  const mainIds = new Set(main.map((t) => t.id))
  const rest = tasks.filter((t) => !mainIds.has(t.id))
  const countOf = (g: MyTaskGroup | 'all') => (g === 'all' ? tasks.length : tasks.filter((t) => t.group === g).length)
  const shownFilters = FILTERS.filter((g) => g === 'all' || countOf(g) > 0)
  const listed = filter === 'all' ? rest : tasks.filter((t) => t.group === filter)
  const groups = (['team', 'lesson', 'business', 'practice'] as MyTaskGroup[]).map((g) => ({ group: g, items: listed.filter((t) => t.group === g) })).filter((g) => g.items.length > 0)

  return (
    <div className="tasks-page">
      <header className="page-head">
        <span className="gta-eyebrow">הסדר שלכם</span>
        <h1 className="gta-title">המשימות שלי</h1>
        <p>כל מה שמחכה לכם, במקום אחד: מהשיעורים, מירין ואורן ומהעסק השוטף. ליד כל משימה כתוב מה התוצר, עד מתי, ואיפה מבצעים אותה.</p>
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
                מתחילים מכאן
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

          {(rest.length > 0 || filter !== 'all') && (
            <section aria-labelledby="tasks-all">
              <div className="tasks-all__head">
                <h2 id="tasks-all" className="section-title">
                  {filter === 'all' ? 'שאר המשימות' : GROUP_LABEL[filter]}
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
                groups.map(({ group, items }) => (
                  <div key={group} className="tasks-group">
                    {filter === 'all' && (
                      <h3>
                        <Icon name={GROUP_ICON[group]} size={16} /> {GROUP_LABEL[group]}
                      </h3>
                    )}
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
            </section>
          )}
        </>
      )}

      {done.length > 0 && (
        <section aria-labelledby="tasks-done">
          <h2 id="tasks-done" className="section-title">
            הושלמו ב־7 הימים האחרונים
          </h2>
          <ul className="tasks-done">
            {done.map((d) => (
              <li key={d.id}>
                <Link to={d.path}>
                  <Icon name="check" size={16} />
                  <span>{d.title}</span>
                  <small>{GROUP_LABEL[d.group]}</small>
                </Link>
              </li>
            ))}
          </ul>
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
          <b className={`tasks-tag tasks-tag--${t.state}`}>{t.stateLabel}</b>
          {t.isNew && <b className="tasks-tag tasks-tag--new">חדש</b>}
          {t.required && (
            <b className="tasks-tag tasks-tag--required" title="השלב הבא נפתח אחרי שירין ואורן יאשרו את המשימה">
              משימת חובה
            </b>
          )}
          {t.urgent && t.state !== 'waiting' && <b className="tasks-tag tasks-tag--urgent">דחוף</b>}
        </div>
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
        </dl>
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
