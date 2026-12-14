import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { Icon } from '../../components/Icon'
import { api } from '../../lib/api'
import { formatDateTime, formatShortDateTime } from '../../lib/format'
import { dueLabel, type MyTaskItem, type TasksOverview } from '../../lib/tasks'

// The critical zone on the home screen: the next meeting with Yarin and Oren, and what waits besides the lesson (the
// lesson has its own card): the personal next steps from Yarin and Oran, and the running work of the business that
// is due (follow-ups in the CRM, a shoot day, the month's numbers). It reads the same list as "המשימות שלי"
// (Yarin, 10 Dec, item 17), so the home screen and the tasks page always agree. Sent back for a fix comes first.

const SHOWN = 3

export function FollowCard() {
  const [tasks, setTasks] = useState<MyTaskItem[]>([])
  const [today, setToday] = useState('')
  const [meeting, setMeeting] = useState<TasksOverview['nextMeeting']>(null)

  useEffect(() => {
    let alive = true
    api<TasksOverview>('/me/my-tasks')
      .then((res) => {
        if (!alive) return
        // The lesson is in the mission card; the practice tasks of the coaches (PDF task 20) stay on the tasks page.
        setTasks(res.tasks.filter((t) => t.group === 'team' || t.group === 'business'))
        setToday(res.today)
        setMeeting(res.nextMeeting)
      })
      // The card is extra: without it the home screen still works.
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [])

  if (tasks.length === 0 && !meeting) return null
  const waiting = tasks.filter((t) => t.state !== 'waiting').length
  const moreText = (shown: number) => {
    const more = tasks.length - shown
    return more > 0 ? `עוד ${more} ${more === 1 ? 'משימה' : 'משימות'} · כל המשימות שלי` : 'כל המשימות שלי'
  }

  return (
    <section className="follow-card" aria-label="המיקוד שלכם">
      <p className="follow-card__eyebrow">
        <Icon name="flag" size={15} />
        המיקוד שלכם כרגע
        {waiting > 0 && <span className="follow-card__count">{waiting}</span>}
      </p>
      {meeting && (
        <Link to="/coaching" className="follow-card__meeting">
          <Icon name="clock" size={15} />
          <span>
            <small>הפגישה הבאה עם {meeting.with}</small>
            <b className="follow-card__meeting-wide">{formatDateTime(meeting.at)}</b>
            <b className="follow-card__meeting-narrow">פגישה: {formatShortDateTime(meeting.at)}</b>
          </span>
        </Link>
      )}
      {meeting?.url && new Date(meeting.at).getTime() - Date.now() < 86_400_000 && (
        <a className="btn btn--sm btn--primary follow-card__join" href={meeting.url} target="_blank" rel="noreferrer">
          <Icon name="external" size={14} /> הצטרפות לפגישה ב-Google Meet
        </a>
      )}
      {tasks.length > 0 && (
        <ul className="follow-card__list">
          {tasks.slice(0, SHOWN).map((t) => {
            const due = dueLabel(t.due, today)
            const sent = t.state === 'waiting'
            return (
              <li key={t.id}>
                <Link to={t.where.path} className={`follow-card__item${t.state === 'fix' ? ' is-returned' : sent ? ' is-submitted' : ''}`} title={`התוצר: ${t.output}`}>
                  <span className="follow-card__title">{t.title}</span>
                  <span className="follow-card__tags">
                    {t.isNew && <b className="follow-tag follow-tag--new">חדש</b>}
                    {t.state === 'fix' && <b className="follow-tag follow-tag--fix">חזר לתיקון</b>}
                    {sent && <b className="follow-tag follow-tag--sent">הוגש · מחכה לירין</b>}
                    {t.urgent && !sent && <b className="follow-tag follow-tag--urgent">דחוף</b>}
                    {t.required && (
                      <b className="follow-tag follow-tag--required" title="השלב הבא נפתח אחרי שירין ואורן יאשרו את המשימה">
                        משימת חובה
                      </b>
                    )}
                    {t.group === 'business' && <b className="follow-tag follow-tag--practice">{t.from}</b>}
                    {due && !sent && <small className={`follow-card__due${due.tone === 'late' ? ' is-danger' : due.tone === 'soon' ? ' is-warn' : ''}`}>{due.label}</small>}
                  </span>
                  <Icon name="chevronLeft" size={16} />
                </Link>
              </li>
            )
          })}
        </ul>
      )}
      <Link to="/tasks" className="follow-card__all">
        {/* A phone shows only the first task, so its link counts the rest from one. */}
        <span className="follow-card__all-wide">{moreText(Math.min(SHOWN, tasks.length))}</span>
        <span className="follow-card__all-narrow">{moreText(Math.min(1, tasks.length))}</span>
        <Icon name="arrowLeft" size={14} />
      </Link>
    </section>
  )
}
