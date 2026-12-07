import { useEffect, useState, type ReactNode } from 'react'
import { Link } from 'react-router'
import { Icon } from '../../components/Icon'
import { api, errorMessage } from '../../lib/api'
import { formatDate, formatDateTime } from '../../lib/format'
import type { CoachingMeeting, FollowStatus, NextMeeting } from '../../lib/types'

// "הליווי האישי שלי" (PDF task 09): the next meeting with Yarin and Oren and the summaries of the past meetings:
// what we worked on, what we decided, the goal until the next meeting, the tasks (the same tasks as in the task
// centre) and the recording. The main problem and the personal points stay with Yarin, Oren and Adi.

const TASK_STATUS: Record<FollowStatus, { label: string; tone: string }> = {
  open: { label: 'פתוחה', tone: 'brand' },
  returned: { label: 'חזרה לתיקון', tone: 'warn' },
  submitted: { label: 'הוגשה', tone: 'success' },
  done: { label: 'בוצעה', tone: 'success' },
}

/** Only a web link opens from the page (the team pastes the link of the recording). */
const safeUrl = (url: string) => (/^https?:\/\//i.test(url.trim()) ? url.trim() : null)

export function CoachingPage() {
  const [data, setData] = useState<{ nextMeeting: NextMeeting | null; meetings: CoachingMeeting[] } | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    api<{ nextMeeting: NextMeeting | null; meetings: CoachingMeeting[] }>('/me/meetings')
      .then((res) => alive && setData(res))
      .catch((err) => alive && setError(errorMessage(err)))
    return () => {
      alive = false
    }
  }, [])

  if (error) {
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

  const { nextMeeting, meetings } = data
  return (
    <div className="follow-page coaching-page">
      <header className="page-head">
        <span className="gta-eyebrow">הליווי שלכם</span>
        <h1 className="gta-title">הליווי האישי שלי</h1>
        <p>אחרי כל פגישה עם ירין ואורן, הסיכום מחכה לכם כאן: על מה עבדנו, מה החלטנו, המטרה עד הפגישה הבאה, המשימות וההקלטה.</p>
      </header>

      <div className="coaching-next">
        <span className="coaching-next__icon" aria-hidden="true">
          <Icon name="clock" size={22} />
        </span>
        {nextMeeting ? (
          <div>
            <small>הפגישה הבאה עם {nextMeeting.with}</small>
            <b>{formatDateTime(nextMeeting.at)}</b>
          </div>
        ) : (
          <div>
            <small>הפגישה הבאה</small>
            <b>עוד לא נקבעה. ירין ואורן יעדכנו אתכם.</b>
          </div>
        )}
        <Link to="/focus" className="btn btn--sm btn--ghost">
          <Icon name="flag" size={14} /> משימות ההמשך
        </Link>
      </div>

      {meetings.length === 0 ? (
        <p className="empty-note">עוד אין סיכומי פגישות. אחרי הפגישה הראשונה עם ירין ואורן, הסיכום יופיע כאן.</p>
      ) : (
        <>
          <h2 className="section-title">סיכומי הפגישות</h2>
          <ol className="coaching-list">
            {meetings.map((m, i) => (
              <li key={m.id} style={{ animationDelay: `${i * 50}ms` }}>
                <MeetingSummary meeting={m} open={i === 0} />
              </li>
            ))}
          </ol>
        </>
      )}
    </div>
  )
}

function MeetingSummary({ meeting, open }: { meeting: CoachingMeeting; open: boolean }) {
  const recording = safeUrl(meeting.recordingUrl)
  const done = meeting.tasks.filter((t) => t.status === 'submitted' || t.status === 'done').length
  return (
    <details className="coaching-meeting" open={open}>
      <summary>
        <span className="coaching-meeting__title">
          <b>הפגישה עם {meeting.with}</b>
          <small>{formatDate(meeting.at)}</small>
        </span>
        {meeting.tasks.length > 0 && (
          <span className="coaching-meeting__count">
            {done}/{meeting.tasks.length} משימות
          </span>
        )}
        <Icon name="chevronDown" size={18} />
      </summary>

      <div className="coaching-meeting__body">
        {meeting.workedOn && <Block title="על מה עבדנו" text={meeting.workedOn} />}
        {meeting.decisions && <Block title="מה החלטנו" text={meeting.decisions} />}
        {meeting.goal && (
          <Block title="המטרה עד הפגישה הבאה" text={meeting.goal}>
            {meeting.due && <small className="coaching-meeting__due">עד {formatDate(meeting.due)}</small>}
          </Block>
        )}
        {meeting.tasks.length > 0 && (
          <section>
            <h3>המשימות</h3>
            <ul className="coaching-tasks">
              {meeting.tasks.map((t) => {
                const status = TASK_STATUS[t.status]
                const body = (
                  <>
                    <Icon name={t.status === 'done' || t.status === 'submitted' ? 'check' : 'flag'} size={15} />
                    <span>{t.text}</span>
                    <span className={`chip chip--${status.tone}`}>{status.label}</span>
                  </>
                )
                return (
                  <li key={t.id} className={`is-${t.status}`}>
                    {t.followTaskId ? (
                      <Link to={`/focus/${t.followTaskId}`} className="coaching-tasks__item">
                        {body}
                        <Icon name="chevronLeft" size={15} />
                      </Link>
                    ) : (
                      <div className="coaching-tasks__item">{body}</div>
                    )}
                  </li>
                )
              })}
            </ul>
          </section>
        )}
        {recording && (
          <a href={recording} target="_blank" rel="noopener noreferrer" className="btn btn--sm btn--ghost coaching-meeting__rec">
            <Icon name="play" size={14} /> להקלטה של הפגישה
          </a>
        )}
        {!meeting.workedOn && !meeting.decisions && !meeting.goal && meeting.tasks.length === 0 && !recording && (
          <p className="empty-note">הסיכום של הפגישה הזאת עוד לא נכתב.</p>
        )}
      </div>
    </details>
  )
}

function Block({ title, text, children }: { title: string; text: string; children?: ReactNode }) {
  return (
    <section>
      <h3>{title}</h3>
      <p className="coaching-meeting__text">{text}</p>
      {children}
    </section>
  )
}
