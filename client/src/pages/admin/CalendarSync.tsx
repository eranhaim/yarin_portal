import { useCallback, useEffect, useState } from 'react'
import { useSearchParams } from 'react-router'
import { Icon } from '../../components/Icon'
import { api, errorMessage } from '../../lib/api'
import { googleSubscribeLink, webcalOf } from '../../lib/calendar'
import { dateTime, shortDate, type Who } from './calendarData'

// The ways the team calendar reaches the team's own calendars: a direct link to Google Calendar (each admin their own
// account, the portal writes the meetings into a calendar of its own there), and the private calendar links (iCal) for
// Google, Apple or Outlook.

type GoogleStatus = {
  available: boolean
  connected: boolean
  email: string
  who: Who | null
  events: number
  lastSyncAt: string | null
  lastError: string
}
type Feed = { id: string; who: Who; label: string; createdBy: string; createdAt: string; lastUsedAt: string | null; uses: number }

const BACK_MESSAGE: Record<string, { kind: 'info' | 'error'; text: string }> = {
  connected: { kind: 'info', text: 'יומן גוגל חובר. הפגישות נכנסות ליומן "סקיל אורגני · פגישות" בחשבון שלכם.' },
  cancelled: { kind: 'info', text: 'החיבור לגוגל בוטל. אפשר לנסות שוב בכל זמן.' },
  failed: { kind: 'error', text: 'החיבור לגוגל לא הצליח. נסו שוב, ואם זה חוזר, בדקו שנכנסתם לחשבון הנכון.' },
}

/** Each admin links their own Google Calendar: the meetings go there by themselves. */
export function GoogleBox() {
  const [params, setParams] = useSearchParams()
  const [status, setStatus] = useState<GoogleStatus | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  // The answer of Google's sign-in comes back as ?google=...: shown once, then the address is cleaned.
  const [back] = useState(() => BACK_MESSAGE[params.get('google') ?? ''] ?? null)

  useEffect(() => {
    if (params.has('google')) {
      const next = new URLSearchParams(params)
      next.delete('google')
      setParams(next, { replace: true })
    }
  }, [params, setParams])

  useEffect(() => {
    api<GoogleStatus>('/admin/google-calendar')
      .then(setStatus)
      .catch((err) => setError(errorMessage(err)))
  }, [])

  const run = async (key: string, task: () => Promise<GoogleStatus | void>) => {
    setBusy(key)
    setError(null)
    try {
      const res = await task()
      if (res) setStatus(res)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(null)
    }
  }

  const connect = () =>
    run('connect', async () => {
      const res = await api<{ url: string }>('/admin/google-calendar/connect', { method: 'POST' })
      window.location.assign(res.url)
    })

  const disconnect = () => {
    if (!window.confirm('לנתק את יומן גוגל? היומן "סקיל אורגני · פגישות" יימחק מהחשבון שלכם, והפגישות לא יגיעו אליו יותר.')) return
    void run('off', () => api<GoogleStatus>('/admin/google-calendar', { method: 'DELETE' }))
  }

  return (
    <section className="adm-card acal-google" aria-busy={busy !== null}>
      <div className="adm-card__head">
        <div>
          <h2>
            <Icon name="calendar" size={18} /> יומן גוגל
          </h2>
          <p>
            הפורטל כותב את הפגישות עם הלקוחות ליומן נפרד בשם "סקיל אורגני · פגישות" בחשבון הגוגל שלכם, עם קישור להכנה לכל פגישה. שינוי כאן מגיע לגוגל תוך
            דקה. שינוי ביומן של גוגל לא חוזר לפורטל: קובעים ומזיזים פגישות כאן.
          </p>
        </div>
      </div>

      {back && <div className={`alert alert--${back.kind}`}>{back.text}</div>}
      {error && <div className="alert alert--error">{error}</div>}

      {!status ? (
        !error && <span className="spinner" />
      ) : !status.available ? (
        <p className="adm-muted">החיבור לגוגל עוד לא הוגדר בשרת הזה. בינתיים אפשר להשתמש בקישור ליומן שלמטה.</p>
      ) : !status.connected ? (
        <div className="acal-google__row">
          <p className="adm-muted">כל אחד מהצוות מחבר את החשבון שלו. החיבור מבקש הרשאה רק ליומנים שהפורטל יוצר, לא לשאר היומנים שלכם.</p>
          <button type="button" className="btn btn--primary" onClick={() => void connect()} disabled={busy !== null}>
            <Icon name="external" size={15} /> חיבור ליומן גוגל
          </button>
        </div>
      ) : (
        <div className="acal-google__on">
          <p>
            <span className="chip chip--success">
              <Icon name="check" size={12} /> מחובר
            </span>{' '}
            <b className="ltr">{status.email}</b>
          </p>
          <div className="acal-google__row">
            <label className="field">
              <span className="field__label">מה ייכנס ליומן שלכם</span>
              <select
                className="select"
                value={status.who ?? 'all'}
                disabled={busy !== null}
                onChange={(e) => void run('who', () => api<GoogleStatus>('/admin/google-calendar', { method: 'PUT', body: { who: e.target.value } }))}
              >
                <option value="all">כל הפגישות</option>
                <option value="yarin">הפגישות של ירין (וגם של שניכם)</option>
                <option value="oren">הפגישות של אורן (וגם של שניכם)</option>
              </select>
            </label>
            <button type="button" className="btn btn--ghost btn--sm" onClick={() => void run('sync', () => api<GoogleStatus>('/admin/google-calendar/sync', { method: 'POST' }))} disabled={busy !== null}>
              <Icon name="refresh" size={14} /> {busy === 'sync' ? 'מסנכרן...' : 'סנכרון עכשיו'}
            </button>
            <button type="button" className="btn btn--ghost btn--sm" onClick={disconnect} disabled={busy !== null}>
              <Icon name="x" size={14} /> ניתוק
            </button>
          </div>
          <p className="adm-muted">
            {status.events} {status.events === 1 ? 'פגישה ביומן' : 'פגישות ביומן'}
            {status.lastSyncAt ? ` · סונכרן לאחרונה ב-${dateTime.format(new Date(status.lastSyncAt))}` : ' · עוד לא סונכרן'}
          </p>
          {status.lastError && <div className="alert alert--error">הסנכרון האחרון נכשל: {status.lastError}</div>}
        </div>
      )}
    </section>
  )
}

/** The calendar links for Google, Apple and Outlook. */
export function SyncBox() {
  const [feeds, setFeeds] = useState<Feed[] | null>(null)
  const [who, setWho] = useState<Who>('all')
  const [made, setMade] = useState<{ url: string; label: string } | null>(null)
  const [copied, setCopied] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(() => {
    api<{ feeds: Feed[] }>('/admin/calendar/feeds')
      .then((res) => setFeeds(res.feeds))
      .catch((err) => setError(errorMessage(err)))
  }, [])

  useEffect(() => {
    load()
  }, [load])

  const create = async () => {
    setBusy('new')
    setError(null)
    setCopied(false)
    try {
      const res = await api<{ feed: Feed; url: string }>('/admin/calendar/feeds', { body: { who } })
      setMade({ url: res.url, label: res.feed.label })
      load()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(null)
    }
  }

  const remove = async (feed: Feed) => {
    if (!window.confirm(`לבטל את הקישור "${feed.label}"? יומן שמחובר אליו יפסיק להתעדכן.`)) return
    setBusy(feed.id)
    try {
      await api(`/admin/calendar/feeds/${feed.id}`, { method: 'DELETE' })
      load()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(null)
    }
  }

  const copy = async () => {
    if (!made) return
    try {
      await navigator.clipboard.writeText(made.url)
      setCopied(true)
    } catch {
      setError('ההעתקה לא הצליחה. סמנו את הקישור והעתיקו אותו ידנית.')
    }
  }

  return (
    <section className="adm-card acal-sync">
      <div className="adm-card__head">
        <div>
          <h2>
            <Icon name="calendar" size={18} /> קישור ליומן (אפל, אאוטלוק או גוגל)
          </h2>
          <p>קישור פרטי שהיומן קורא כל כמה שעות: הפגישות, ההכנה לכל פגישה ומשימות הצוות עם תאריך. כל מי שיש לו את הקישור רואה את שמות הלקוחות, אז אל תשתפו אותו.</p>
        </div>
      </div>

      <div className="acal-sync__new">
        <label className="field">
          <span className="field__label">מה היומן יראה</span>
          <select className="select" value={who} onChange={(e) => setWho(e.target.value as Who)}>
            <option value="all">כל הפגישות</option>
            <option value="yarin">הפגישות של ירין (וגם של שניכם)</option>
            <option value="oren">הפגישות של אורן (וגם של שניכם)</option>
          </select>
        </label>
        <button type="button" className="btn btn--primary" onClick={() => void create()} disabled={busy !== null}>
          <Icon name="plus" size={15} /> יצירת קישור
        </button>
      </div>

      {made && (
        <div className="acal-sync__made" role="status">
          <p>
            <b>הקישור מוכן: {made.label}.</b> הוא מוצג רק עכשיו. שמרו אותו ביומן, ואם הוא אבד, צרו קישור חדש ובטלו את הישן.
          </p>
          <div className="acal-sync__url">
            <input className="input" readOnly value={made.url} dir="ltr" onFocus={(e) => e.currentTarget.select()} aria-label="הקישור ליומן" />
            <button type="button" className="btn btn--ghost btn--sm" onClick={() => void copy()}>
              <Icon name={copied ? 'check' : 'copy'} size={14} /> {copied ? 'הועתק' : 'העתקה'}
            </button>
          </div>
          <div className="acal-sync__apps">
            <a className="btn btn--sm" href={googleSubscribeLink(made.url)} target="_blank" rel="noreferrer">
              <Icon name="external" size={14} /> הוספה ל-Google Calendar
            </a>
            <a className="btn btn--sm" href={webcalOf(made.url)}>
              <Icon name="calendar" size={14} /> פתיחה ביומן של אפל או אאוטלוק
            </a>
          </div>
          <ol className="acal-sync__steps">
            <li>ב-Google Calendar במחשב: ״יומנים אחרים״ ← ״+״ ← ״מכתובת URL״, והדביקו את הקישור.</li>
            <li>באייפון: הגדרות ← יומן ← חשבונות ← הוספת חשבון ← אחר ← ״הוספת יומן מנוי״.</li>
            <li>Google מעדכן יומן מקישור פעם בכמה שעות. שינוי של פגישה יופיע שם באיחור קצר.</li>
          </ol>
        </div>
      )}

      {error && <div className="alert alert--error">{error}</div>}

      {feeds && feeds.length > 0 && (
        <ul className="acal-feeds">
          {feeds.map((f) => (
            <li key={f.id}>
              <span>
                <b>{f.label}</b>
                <small>
                  נוצר ב-{shortDate.format(new Date(f.createdAt))}
                  {f.createdBy ? ` על ידי ${f.createdBy}` : ''} ·{' '}
                  {f.lastUsedAt ? `היומן קרא אותו לאחרונה ב-${dateTime.format(new Date(f.lastUsedAt))}` : 'עוד לא חובר ליומן'}
                </small>
              </span>
              <button type="button" className="btn btn--ghost btn--sm" onClick={() => void remove(f)} disabled={busy !== null}>
                <Icon name="trash" size={14} /> ביטול
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
