import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { useLocation } from 'react-router'
import { api, errorMessage } from '../../lib/api'
import { screenContext, watchFields, type ScreenContext } from '../../lib/feedbackContext'
import { formatShortDateTime } from '../../lib/format'
import { runningEntry } from '../../lib/freshBuild'
import { captureScreen, prepareImage } from '../../lib/screenshot'
import { AutoTextarea } from '../AutoTextarea'
import { Icon } from '../Icon'
import { KIND_LABEL, KIND_ORDER, STATUS_LABEL, type ComplaintKind, type ComplaintSide, type ComplaintStatus } from './status'
import '../help/help.css'
import './complaints.css'

// "משוב": a second tab on the side of every screen, under "עזרה", for customers and for the team (Yarin's list of
// 12/10, item 18). A report has a kind (a problem, a question that is not clear, a confusing task, an idea) and can
// hold a picture of the screen. It goes with the screen path, the heading and the open tab, the field that the person
// touched last, the window size, the browser and the build; the server adds the lesson. The team sees the reports on
// /admin/complaints as groups of the same problem, and approves a group as a development task.

type Own = { id: string; kind: ComplaintKind; text: string; path: string; lesson: string; hasShot: boolean; status: ComplaintStatus; note: string; createdAt: string; handledAt: string | null }

const base = (side: ComplaintSide) => (side === 'admin' ? '/admin/complaints' : '/me/complaints')

/** The build that runs in this tab, for example "index-Do_iM3SF". */
const buildName = () => runningEntry()?.replace(/^\/assets\//, '').replace(/\.js$/, '') ?? 'dev'

export function ComplaintFab({ side }: { side: ComplaintSide }) {
  const [open, setOpen] = useState(false)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const location = useLocation()

  // The last field that the person touched goes with the report ("the question I am stuck on").
  useEffect(() => watchFields(), [])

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
        title="משוב: משהו לא עובד, לא ברור או אפשר לשפר? ספרו לנו"
      >
        <Icon name="flag" size={15} />
        <span className="report-tab__label">משוב</span>
      </button>

      {open && <div className="help-scrim" onClick={() => setOpen(false)} aria-hidden="true" />}
      <div id="report-panel" ref={panelRef} className={`help-panel report-panel${open ? ' is-open' : ''}`} role="dialog" aria-modal="false" aria-label="משוב ודיווח" tabIndex={-1} hidden={!open}>
        <header className="help-panel__head">
          <div className="help-panel__title">
            <span className="help-panel__badge report-panel__badge" aria-hidden="true">
              <Icon name="flag" size={17} />
            </span>
            <div>
              <strong>משוב ודיווח</strong>
              <span>משהו לא עובד, לא ברור או אפשר לשפר? ספרו לנו.</span>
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
  const [kind, setKind] = useState<ComplaintKind>('bug')
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [sent, setSent] = useState<{ shotFailed: boolean } | null>(null)
  const [mine, setMine] = useState<Own[] | null>(null)
  // The screen as it was when the drawer opened: its heading, its open tab and the last field touched.
  const [context, setContext] = useState<ScreenContext>(() => screenContext())
  const [shot, setShot] = useState<{ blob: Blob; url: string } | null>(null)
  const [shooting, setShooting] = useState(false)
  const [shotError, setShotError] = useState('')
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)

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

  // The preview's address is freed when the picture changes or the drawer closes.
  useEffect(() => {
    if (!shot) return
    return () => URL.revokeObjectURL(shot.url)
  }, [shot])

  const keepShot = (blob: Blob | null, failure: string) => {
    if (!blob) {
      setShotError(failure)
      return
    }
    setShotError('')
    setShot({ blob, url: URL.createObjectURL(blob) })
  }

  const capture = async () => {
    setShooting(true)
    setShotError('')
    keepShot(await captureScreen(), 'לא הצלחנו לצלם את המסך בדפדפן הזה. אפשר לצרף תמונה מהמכשיר.')
    setShooting(false)
  }

  const attach = async (file: File | undefined) => {
    if (!file) return
    setShooting(true)
    setShotError('')
    keepShot(await prepareImage(file), 'אפשר לצרף רק תמונה (JPEG, PNG או WebP).')
    setShooting(false)
    if (fileRef.current) fileRef.current.value = ''
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (busy || text.trim().length < 3) return
    setBusy(true)
    setError('')
    try {
      const res = await api<{ complaint: Own }>(base(side), {
        body: {
          kind,
          text: text.trim(),
          path,
          ...context,
          screen: `${window.innerWidth}x${window.innerHeight}`,
          device: navigator.userAgent.slice(0, 200),
          version: buildName(),
        },
      })
      // The picture goes after the report: a picture that fails never loses the words.
      let shotFailed = false
      if (shot) {
        await api(`${base(side)}/${res.complaint.id}/shot`, { method: 'PUT', raw: shot.blob }).catch(() => {
          shotFailed = true
        })
      }
      setText('')
      setShot(null)
      setSent({ shotFailed })
      load()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  const k = KIND_LABEL[kind]
  return (
    <div className="report">
      {sent ? (
        <div className="report__sent" role="status">
          <Icon name="check" size={20} />
          <div>
            <strong>נשלח. תודה!</strong>
            <p>{side === 'admin' ? 'הוא מופיע ב"משוב ותקלות" בתפריט. דיווח של הצוות עובר ישר לסוכן התיקונים.' : 'אנחנו עוברים על המשוב כל יום. כאן למטה תראו מה קרה איתו.'}</p>
            {sent.shotFailed && <p className="report__warn">צילום המסך לא עלה, אבל המילים שלכם הגיעו.</p>}
          </div>
          <button type="button" className="btn btn--sm btn--outline" onClick={() => setSent(null)}>
            משוב נוסף
          </button>
        </div>
      ) : (
        <form className="report__form" onSubmit={(e) => void submit(e)}>
          <div className="report__kinds" role="radiogroup" aria-label="סוג המשוב">
            {KIND_ORDER.map((id) => (
              <button key={id} type="button" role="radio" aria-checked={kind === id} className={`report__kind${kind === id ? ' is-on' : ''}`} onClick={() => setKind(id)}>
                <Icon name={KIND_LABEL[id].icon} size={16} />
                {KIND_LABEL[id].label}
              </button>
            ))}
          </div>

          <label className="report__label" htmlFor="report-text">
            {k.ask}
          </label>
          <AutoTextarea id="report-text" ref={inputRef} className="report__text" value={text} onChange={(e) => setText(e.target.value)} rows={5} maxLength={2000} placeholder={k.placeholder} />

          <div className="report__with" aria-label="נשלח יחד עם המשוב">
            <span className="report__with-title">נשלח יחד עם המשוב</span>
            <ul>
              <li>
                <Icon name="map" size={14} />
                <span>{context.pageTitle || 'המסך שאתם נמצאים בו'}</span>
              </li>
              {context.section && (
                <li>
                  <Icon name="layers" size={14} />
                  <span>{context.section}</span>
                </li>
              )}
              {context.field && (
                <li>
                  <Icon name="edit" size={14} />
                  <span>{context.field}</span>
                  <button type="button" className="report__drop" onClick={() => setContext({ ...context, field: '' })} aria-label="לא לשלוח את השדה הזה" title="המשוב לא על השדה הזה">
                    <Icon name="x" size={13} />
                  </button>
                </li>
              )}
            </ul>
          </div>

          <div className="report__shot">
            {shot ? (
              <div className="report__shot-have">
                <img src={shot.url} alt="צילום המסך שיישלח" />
                <div>
                  <strong>צילום מסך מצורף</strong>
                  <span>רק הצוות רואה אותו.</span>
                  <button type="button" className="btn btn--ghost btn--sm" onClick={() => setShot(null)}>
                    <Icon name="trash" size={14} /> הסרה
                  </button>
                </div>
              </div>
            ) : (
              <div className="report__shot-add">
                <button type="button" className="btn btn--outline btn--sm" onClick={() => void capture()} disabled={shooting}>
                  {shooting ? <span className="spinner" /> : <Icon name="image" size={15} />} צילום המסך
                </button>
                <button type="button" className="btn btn--ghost btn--sm" onClick={() => fileRef.current?.click()} disabled={shooting}>
                  <Icon name="clip" size={15} /> צירוף תמונה
                </button>
                <input ref={fileRef} type="file" accept="image/*" hidden onChange={(e) => void attach(e.target.files?.[0])} />
                <small>לא חובה. תמונה עוזרת לנו להבין מהר.</small>
              </div>
            )}
            {shotError && <p className="report__warn">{shotError}</p>}
          </div>

          {error && <div className="alert alert--error">{error}</div>}
          <button type="submit" className="btn btn--primary" disabled={busy || text.trim().length < 3}>
            {busy ? <span className="spinner" /> : <Icon name="send" size={16} />} שליחה
          </button>
        </form>
      )}

      {side === 'customer' && mine && mine.length > 0 && (
        <section className="report__mine">
          <h3>המשוב ששלחתי</h3>
          <ul>
            {mine.map((c) => (
              <li key={c.id}>
                <div className="report__mine-top">
                  <span className="report__mine-tags">
                    <span className={`chip ${STATUS_LABEL[c.status].chip}`}>{STATUS_LABEL[c.status].label}</span>
                    <span className="report__mine-kind">
                      <Icon name={KIND_LABEL[c.kind].icon} size={13} /> {KIND_LABEL[c.kind].label}
                    </span>
                  </span>
                  <time>{formatShortDateTime(c.createdAt)}</time>
                </div>
                <p>{c.text}</p>
                {(c.lesson || c.hasShot) && (
                  <small className="report__mine-meta">
                    {c.lesson && <span>שיעור: {c.lesson}</span>}
                    {c.hasShot && (
                      <span>
                        <Icon name="image" size={12} /> עם צילום מסך
                      </span>
                    )}
                  </small>
                )}
                {c.note && <p className="report__note">{c.note}</p>}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}
