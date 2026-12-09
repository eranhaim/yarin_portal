import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { useLocation } from 'react-router'
import { api, errorMessage } from '../../lib/api'
import { formatShortDateTime } from '../../lib/format'
import { runningEntry } from '../../lib/freshBuild'
import { AutoTextarea } from '../AutoTextarea'
import { Icon } from '../Icon'
import { STATUS_LABEL, type ComplaintSide, type ComplaintStatus } from './status'
import '../help/help.css'
import './complaints.css'

// "דיווח על תקלה": a second tab on the side of every screen, under "עזרה", for customers and for the team.
// The report goes with the screen path, the window size, the browser and the build, so a fix can start from it.
// Once a day a cloud agent reads the open reports and fixes what it can; the team sees all of them on /admin/complaints.

type Own = { id: string; text: string; path: string; status: ComplaintStatus; note: string; createdAt: string; handledAt: string | null }

const base = (side: ComplaintSide) => (side === 'admin' ? '/admin/complaints' : '/me/complaints')

/** The build that runs in this tab, for example "index-Do_iM3SF". */
const buildName = () => runningEntry()?.replace(/^\/assets\//, '').replace(/\.js$/, '') ?? 'dev'

export function ComplaintFab({ side }: { side: ComplaintSide }) {
  const [open, setOpen] = useState(false)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const location = useLocation()

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false)
        buttonRef.current?.focus()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        className={`report-tab${open ? ' is-open' : ''}`}
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-controls="report-panel"
        title="דיווח על תקלה: משהו לא עובד? ספרו לנו"
      >
        <Icon name="flag" size={15} />
        <span className="report-tab__label">תקלה</span>
      </button>

      {open && <div className="help-scrim" onClick={() => setOpen(false)} aria-hidden="true" />}
      <div id="report-panel" ref={panelRef} className={`help-panel report-panel${open ? ' is-open' : ''}`} role="dialog" aria-modal="false" aria-label="דיווח על תקלה" tabIndex={-1} hidden={!open}>
        <header className="help-panel__head">
          <div className="help-panel__title">
            <span className="help-panel__badge report-panel__badge" aria-hidden="true">
              <Icon name="flag" size={17} />
            </span>
            <div>
              <strong>דיווח על תקלה</strong>
              <span>משהו לא עובד כמו שצריך? ספרו לנו ונתקן.</span>
            </div>
          </div>
          <button type="button" className="help-icon-btn" onClick={() => setOpen(false)} aria-label="סגירה">
            <Icon name="x" size={18} />
          </button>
        </header>
        <div className="help-panel__body">{open && <ReportForm side={side} path={location.pathname + location.search} />}</div>
      </div>
    </>
  )
}

function ReportForm({ side, path }: { side: ComplaintSide; path: string }) {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [sent, setSent] = useState(false)
  const [mine, setMine] = useState<Own[] | null>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)

  const load = useCallback(() => {
    if (side !== 'customer') return
    api<{ complaints: Own[] }>(base(side))
      .then((res) => setMine(res.complaints))
      .catch(() => setMine([]))
  }, [side])

  useEffect(() => {
    load()
    inputRef.current?.focus()
  }, [load])

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (busy || text.trim().length < 3) return
    setBusy(true)
    setError('')
    try {
      await api(base(side), {
        body: {
          text: text.trim(),
          path,
          screen: `${window.innerWidth}x${window.innerHeight}`,
          device: navigator.userAgent.slice(0, 200),
          version: buildName(),
        },
      })
      setText('')
      setSent(true)
      load()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="report">
      {sent ? (
        <div className="report__sent" role="status">
          <Icon name="check" size={20} />
          <div>
            <strong>הדיווח נשלח. תודה!</strong>
            <p>{side === 'admin' ? 'הוא מופיע ב"תקלות" בתפריט. סוכן התיקונים עובר על הדיווחים כל ערב.' : 'אנחנו עוברים על הדיווחים כל יום. כאן למטה תראו מה קרה איתו.'}</p>
          </div>
          <button type="button" className="btn btn--sm btn--outline" onClick={() => setSent(false)}>
            דיווח נוסף
          </button>
        </div>
      ) : (
        <form className="report__form" onSubmit={(e) => void submit(e)}>
          <label className="report__label" htmlFor="report-text">
            מה לא עבד?
          </label>
          <AutoTextarea
            id="report-text"
            ref={inputRef}
            className="report__text"
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={6}
            maxLength={2000}
            placeholder="למשל: לחצתי על „הגשה” בדף העבודה, וקיבלתי הודעת שגיאה. ציפיתי שהעבודה תישלח."
          />
          <p className="report__hint">כתבו מה ניסיתם לעשות, מה קרה, ומה ציפיתם שיקרה. המסך שאתם נמצאים בו נשלח יחד עם הדיווח.</p>
          {error && <div className="alert alert--error">{error}</div>}
          <button type="submit" className="btn btn--primary" disabled={busy || text.trim().length < 3}>
            {busy ? <span className="spinner" /> : <Icon name="send" size={16} />} שליחת הדיווח
          </button>
        </form>
      )}

      {side === 'customer' && mine && mine.length > 0 && (
        <section className="report__mine">
          <h3>הדיווחים שלי</h3>
          <ul>
            {mine.map((c) => (
              <li key={c.id}>
                <div className="report__mine-top">
                  <span className={`chip ${STATUS_LABEL[c.status].chip}`}>{STATUS_LABEL[c.status].label}</span>
                  <time>{formatShortDateTime(c.createdAt)}</time>
                </div>
                <p>{c.text}</p>
                {c.note && <p className="report__note">{c.note}</p>}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}
