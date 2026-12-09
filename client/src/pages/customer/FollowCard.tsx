import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { Icon } from '../../components/Icon'
import { api } from '../../lib/api'
import { dueInfo, formatDateTime, formatShortDateTime } from '../../lib/format'
import type { FollowTask, NextMeeting } from '../../lib/types'

// The critical zone on the home screen: the next meeting with Yarin and Oren, and the personal next steps from them
// that are still open. Sent back for a fix first, then the urgent ones and the nearest due date (the server sorts them).

const SHOWN = 3

export function FollowCard() {
  const [tasks, setTasks] = useState<FollowTask[]>([])
  const [meeting, setMeeting] = useState<NextMeeting | null>(null)

  useEffect(() => {
    let alive = true
    api<{ tasks: FollowTask[]; nextMeeting?: NextMeeting | null }>('/me/follow-tasks')
      .then((res) => {
        if (!alive) return
        // The practice tasks of the coaches (PDF task 20) stay on the tasks page: this zone is for Yarin and Oran's tasks.
        setTasks(res.tasks.filter((t) => t.status !== 'done' && t.source !== 'coach'))
        setMeeting(res.nextMeeting ?? null)
      })
      // The card is extra: without it the home screen still works.
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [])

  if (tasks.length === 0 && !meeting) return null
  const waiting = tasks.filter((t) => t.status !== 'submitted').length
  const moreText = (shown: number) => {
    const more = tasks.length - shown
    return more > 0 ? `עוד ${more} ${more === 1 ? 'משימה' : 'משימות'}` : 'לכל המשימות'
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
            const due = dueInfo(t.dueAt, t.status === 'submitted')
            return (
              <li key={t.id}>
                <Link to={`/focus/${t.id}`} className={`follow-card__item is-${t.status}`}>
                  <span className="follow-card__title">{t.title}</span>
                  <span className="follow-card__tags">
                    {!t.seen && <b className="follow-tag follow-tag--new">חדש</b>}
                    {t.status === 'returned' && <b className="follow-tag follow-tag--fix">חזר לתיקון</b>}
                    {t.status === 'submitted' && <b className="follow-tag follow-tag--sent">הוגש · מחכה לירין</b>}
                    {t.priority === 'high' && t.status !== 'submitted' && <b className="follow-tag follow-tag--urgent">דחוף</b>}
                    {t.required && t.status !== 'done' && <b className="follow-tag follow-tag--required" title="השלב הבא נפתח אחרי שירין ואורן יאשרו את המשימה">משימת חובה</b>}
                    {due && t.status !== 'submitted' && <small className={`follow-card__due is-${due.tone}`}>{due.label}</small>}
                  </span>
                  <Icon name="chevronLeft" size={16} />
                </Link>
              </li>
            )
          })}
        </ul>
      )}
      {tasks.length > 0 ? (
        <Link to="/focus" className="follow-card__all">
          {/* A phone shows only the first task, so its link counts the rest from one. */}
          <span className="follow-card__all-wide">{moreText(SHOWN)}</span>
          <span className="follow-card__all-narrow">{moreText(1)}</span>
          <Icon name="arrowLeft" size={14} />
        </Link>
      ) : (
        <Link to="/coaching" className="follow-card__all">
          הליווי האישי שלכם
          <Icon name="arrowLeft" size={14} />
        </Link>
      )}
    </section>
  )
}
