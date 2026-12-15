import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { Link } from 'react-router'
import { Icon } from '../../components/Icon'
import { api, errorMessage } from '../../lib/api'
import { googleEventLink, googleSubscribeLink, webcalOf } from '../../lib/calendar'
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
        {nextMeeting && (
          <div className="coaching-next__cal">
            {nextMeeting.url && (
              <a className="btn btn--sm btn--primary" href={nextMeeting.url} target="_blank" rel="noreferrer">
                <Icon name="external" size={14} /> הצטרפות לפגישה ב-Google Meet
              </a>
            )}
            <a
              className="btn btn--sm btn--ghost"
              href={googleEventLink(
                `פגישת ליווי עם ${nextMeeting.with} (סקיל אורגני)`,
                nextMeeting.at,
                [nextMeeting.url && `הקישור לפגישה: ${nextMeeting.url}`, `${window.location.origin}/coaching`].filter(Boolean).join('\n'),
              )}
              target="_blank"
              rel="noreferrer"
            >
              <Icon name="calendar" size={14} /> הוספה ל-Google Calendar
            </a>
            <a className="btn btn--sm btn--ghost" href="/api/me/calendar/next.ics" download="skillogani-meeting.ics">
              <Icon name="download" size={14} /> קובץ ליומן (אפל או אאוטלוק)
            </a>
          </div>
        )}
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

      <CalendarSync />
    </div>
  )
}

/** A personal calendar link: the meetings and the due dates of the follow-up tasks, updated by the calendar itself. */
function CalendarSync() {
  const [feed, setFeed] = useState<{ createdAt: string; lastUsedAt: string | null } | null | undefined>(undefined)
  const [url, setUrl] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(() => {
    api<{ feed: { createdAt: string; lastUsedAt: string | null } | null }>('/me/calendar/feed')
      .then((res) => setFeed(res.feed))
      .catch(() => setFeed(null))
  }, [])

  useEffect(() => {
    load()
  }, [load])

  const create = async () => {
    if (feed && !window.confirm('ליצור קישור חדש? הקישור הקודם יפסיק לעבוד, וצריך לחבר את היומן מחדש.')) return
    setBusy(true)
    setError(null)
    setCopied(false)
    try {
      const res = await api<{ feed: { createdAt: string; lastUsedAt: string | null }; url: string }>('/me/calendar/feed', { body: {} })
      setFeed(res.feed)
      setUrl(res.url)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  const remove = async () => {
    if (!window.confirm('לבטל את החיבור ליומן? היומן יפסיק להתעדכן.')) return
    setBusy(true)
    setError(null)
    try {
      await api('/me/calendar/feed', { method: 'DELETE' })
      setFeed(null)
      setUrl(null)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  const copy = async () => {
    if (!url) return
    try {
      await navigator.clipboard.writeText(url)
      setCopied(true)
    } catch {
      setError('ההעתקה לא הצליחה. סמנו את הקישור והעתיקו אותו.')
    }
  }

  if (feed === undefined) return null
  return (
    <section className="coaching-sync" aria-labelledby="coaching-sync-title">
      <h2 className="section-title" id="coaching-sync-title">
        <Icon name="calendar" size={18} /> חיבור קבוע ליומן
      </h2>
      <p>
        קישור אישי שהיומן שלכם (Google, אייפון או אאוטלוק) קורא לבד: כל פגישה עם ירין ואורן, ותאריך ההגשה של כל משימת המשך. כשהפגישה זזה, היומן מתעדכן.
      </p>
      <p className="coaching-sync__more">
        <Icon name="sparkles" size={14} /> יש לכם חשבון גוגל? אפשר לחבר את Google Calendar ישירות ולבחור מה נכנס אליו. <Link to="/my-calendar">לעמוד "היומן שלי"</Link>
      </p>
      {feed && !url && (
        <p className="coaching-sync__state">
          <Icon name="check" size={14} /> היומן מחובר{feed.lastUsedAt ? ` (עודכן לאחרונה ב-${formatDateTime(feed.lastUsedAt)})` : ''}. הקישור מוצג רק פעם אחת. אם הוא אבד, צרו קישור חדש.
        </p>
      )}
      {url && (
        <div className="coaching-sync__made" role="status">
          <b>הקישור מוכן. הוא מוצג רק עכשיו, ואל תשתפו אותו.</b>
          <div className="coaching-sync__url">
            <input className="input" readOnly value={url} dir="ltr" onFocus={(e) => e.currentTarget.select()} aria-label="הקישור ליומן" />
            <button type="button" className="btn btn--sm btn--ghost" onClick={() => void copy()}>
              <Icon name={copied ? 'check' : 'copy'} size={14} /> {copied ? 'הועתק' : 'העתקה'}
            </button>
          </div>
          <div className="coaching-sync__apps">
            <a className="btn btn--sm btn--ghost" href={googleSubscribeLink(url)} target="_blank" rel="noreferrer">
              <Icon name="external" size={14} /> הוספה ל-Google Calendar
            </a>
            <a className="btn btn--sm btn--ghost" href={webcalOf(url)}>
              <Icon name="calendar" size={14} /> פתיחה באייפון או באאוטלוק
            </a>
          </div>
          <small>ב-Google Calendar במחשב: ״יומנים אחרים״ ← ״+״ ← ״מכתובת URL״, והדביקו את הקישור.</small>
        </div>
      )}
      {error && (
        <div className="alert alert--error" role="alert">
          {error}
        </div>
      )}
      <div className="coaching-sync__actions">
        <button type="button" className="btn btn--sm btn--primary" onClick={() => void create()} disabled={busy}>
          <Icon name={feed ? 'refresh' : 'plus'} size={14} /> {feed ? 'קישור חדש' : 'חיבור היומן שלי'}
        </button>
        {feed && (
          <button type="button" className="btn btn--sm btn--ghost" onClick={() => void remove()} disabled={busy}>
            <Icon name="x" size={14} /> ביטול החיבור
          </button>
        )}
      </div>
    </section>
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
                    {/* Every line opens as a full task: the details, the files and the hand-in. */}
                    <Link to={t.followTaskId ? `/focus/${t.followTaskId}` : `/focus/meeting/${meeting.id}/${t.id}`} className="coaching-tasks__item" title={t.details ? 'לפירוט ולהגשה' : 'לביצוע ולהגשה'}>
                      {body}
                      <Icon name="chevronLeft" size={15} />
                    </Link>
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
