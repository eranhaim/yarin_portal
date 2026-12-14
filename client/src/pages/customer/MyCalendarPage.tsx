import { useCallback, useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { Icon } from '../../components/Icon'
import { api, errorMessage } from '../../lib/api'
import { googleSubscribeLink, webcalOf } from '../../lib/calendar'
import { formatDateTime } from '../../lib/format'
import './myCalendar.css'

// "היומן שלי" (Yarin's 12/10 list, item 16): the customer's own calendar gets the meetings, the tasks with a due
// date, the shooting and publishing days and the content work windows. Two ways: a direct link to Google Calendar
// (with the customer's consent, and they choose what goes in), or, without a Google account, the personal calendar
// link and the calendar files that worked before.

type Kind = 'meetings' | 'tasks' | 'shoot' | 'publish' | 'windows'

type GoogleStatus = {
  available: boolean
  connected: boolean
  email: string
  kinds: Kind[]
  events: number
  lastSyncAt: string | null
  error: { kind: 'auth' | 'rate' | 'other'; text: string; retryAt: string | null } | null
  invited: boolean
  feed: boolean
  files: Files
}
type Files = { meeting: boolean; windows: boolean }

const KINDS: { key: Kind; label: string; about: string }[] = [
  { key: 'meetings', label: 'פגישות הליווי', about: 'הפגישה הבאה עם ירין ואורן, עם תזכורת יום לפני ושעה לפני.' },
  { key: 'tasks', label: 'משימות עם תאריך הגשה', about: 'כל משימת המשך, ביום שבו צריך להגיש אותה.' },
  { key: 'shoot', label: 'ימי צילום', about: 'ימי הצילום שקבעתם בניהול התוכן.' },
  { key: 'publish', label: 'ימי פרסום', about: 'ימי הפרסום שקבעתם בניהול התוכן.' },
  { key: 'windows', label: 'חלונות עבודה על תוכן', about: 'החלונות הקבועים מהשגרה השבועית, כל שבוע באותה שעה.' },
]

const BACK_MESSAGE: Record<string, { kind: 'success' | 'info' | 'error'; text: string }> = {
  connected: { kind: 'success', text: 'יומן גוגל חובר. בחשבון שלכם נוצר יומן חדש בשם "סקיל אורגני", והפורטל ממלא אותו עכשיו.' },
  cancelled: { kind: 'info', text: 'החיבור לגוגל בוטל, ושום דבר לא השתנה. אפשר לנסות שוב בכל זמן.' },
  failed: { kind: 'error', text: 'החיבור לגוגל לא הצליח. נסו שוב מאותו דפדפן שבו אתם מחוברים לפורטל.' },
}

export function MyCalendarPage() {
  const [params, setParams] = useSearchParams()
  // The answer of Google's sign-in comes back as ?google=...: shown once, then the address is cleaned.
  const [back] = useState(() => BACK_MESSAGE[params.get('google') ?? ''] ?? null)
  const [files, setFiles] = useState<Files | null>(null)

  useEffect(() => {
    if (params.has('google')) {
      const next = new URLSearchParams(params)
      next.delete('google')
      setParams(next, { replace: true })
    }
  }, [params, setParams])

  return (
    <div className="follow-page mycal">
      <header className="page-head">
        <span className="gta-eyebrow">הכול במקום אחד</span>
        <h1 className="gta-title">היומן שלי</h1>
        <p>הפגישות עם ירין ואורן, המשימות עם תאריך הגשה, ימי הצילום והפרסום וחלונות העבודה על תוכן יכולים להופיע ביומן שאתם כבר משתמשים בו, ולהתעדכן לבד.</p>
      </header>

      {back && (
        <div className={`alert alert--${back.kind}`} role="status">
          {back.text}
        </div>
      )}

      <GoogleCard onFiles={setFiles} />
      <FeedCard files={files} />
    </div>
  )
}

// ---------- Google Calendar, with the customer's consent ----------

function GoogleCard({ onFiles }: { onFiles: (files: Files) => void }) {
  const [status, setStatus] = useState<GoogleStatus | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [agreed, setAgreed] = useState(false)
  const [leaving, setLeaving] = useState(false)

  useEffect(() => {
    let alive = true
    api<GoogleStatus>('/me/google-calendar')
      .then((res) => {
        if (!alive) return
        setStatus(res)
        onFiles(res.files)
      })
      .catch((err) => alive && setError(errorMessage(err)))
    return () => {
      alive = false
    }
  }, [onFiles])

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
      const res = await api<{ url: string }>('/me/google-calendar/connect', { method: 'POST' })
      window.location.assign(res.url)
    })

  const toggle = (kind: Kind, on: boolean) => {
    if (!status) return
    const kinds = KINDS.map((k) => k.key).filter((k) => (k === kind ? on : status.kinds.includes(k)))
    // The switch moves at once; the answer of the server is what stays.
    setStatus({ ...status, kinds })
    void run(`kind-${kind}`, () => api<GoogleStatus>('/me/google-calendar', { method: 'PUT', body: { kinds } }))
  }

  const disconnect = () =>
    run('off', async () => {
      const res = await api<GoogleStatus>('/me/google-calendar', { method: 'DELETE' })
      setLeaving(false)
      setAgreed(false)
      return res
    })

  return (
    <section className="coaching-sync mycal-card" aria-labelledby="mycal-google-title" aria-busy={busy !== null}>
      <div className="mycal-card__head">
        <h2 className="section-title" id="mycal-google-title">
          <Icon name="calendar" size={18} /> חיבור ל-Google Calendar
        </h2>
        {status?.connected && (
          <span className={`chip ${status.error?.kind === 'auth' ? 'chip--warn' : 'chip--success'}`}>
            <Icon name={status.error?.kind === 'auth' ? 'alert' : 'check'} size={12} /> {status.error?.kind === 'auth' ? 'צריך לחבר מחדש' : 'מחובר'}
          </span>
        )}
      </div>

      {error && (
        <div className="alert alert--error" role="alert">
          {error}
        </div>
      )}

      {!status ? (
        !error && <span className="spinner" />
      ) : !status.available ? (
        <p>החיבור הישיר ל-Google Calendar עוד לא פעיל. בינתיים הקישור האישי שלמטה עושה את אותה העבודה, גם ביומן של גוגל.</p>
      ) : !status.connected ? (
        <>
          <p>הדרך הנוחה ביותר: הפורטל כותב ישירות ליומן גוגל שלכם, וכל שינוי מגיע אליו תוך כמה שניות.</p>
          <ul className="mycal-terms">
            <li>
              <Icon name="check" size={15} />
              <span>
                הפורטל יוצר בחשבון שלכם יומן נפרד בשם <b>"סקיל אורגני"</b>, וכותב רק בו.
              </span>
            </li>
            <li>
              <Icon name="shield" size={15} />
              <span>ההרשאה היא הקטנה ביותר שגוגל מציעה: הפורטל לא רואה ולא משנה את שאר היומנים והאירועים שלכם.</span>
            </li>
            <li>
              <Icon name="list" size={15} />
              <span>אחרי החיבור אתם בוחרים מה נכנס ליומן, ואפשר לשנות את זה בכל זמן.</span>
            </li>
            <li>
              <Icon name="x" size={15} />
              <span>ניתוק מוחק את היומן "סקיל אורגני" מהחשבון שלכם ומבטל את ההרשאה בגוגל.</span>
            </li>
          </ul>
          <label className="mycal-agree">
            <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />
            <span>אני מאשר/ת לפורטל ליצור יומן בחשבון הגוגל שלי ולעדכן אותו.</span>
          </label>
          <div className="coaching-sync__actions">
            <button type="button" className="btn btn--primary" onClick={() => void connect()} disabled={!agreed || busy !== null}>
              <Icon name="external" size={15} /> {busy === 'connect' ? 'עוברים לגוגל...' : 'חיבור יומן גוגל'}
            </button>
          </div>
          <small className="mycal-note">
            בלחיצה תעברו לעמוד של גוגל, ושם תאשרו את ההרשאה. <Link to="/privacy">מדיניות הפרטיות</Link>
          </small>
        </>
      ) : (
        <>
          <p className="mycal-account">
            החשבון המחובר: <b dir="ltr">{status.email || 'חשבון גוגל'}</b>
          </p>

          {status.error?.kind === 'auth' && (
            <div className="alert alert--error mycal-alert" role="alert">
              <span>
                <b>היומן הפסיק להתעדכן.</b> ההרשאה בגוגל בוטלה או שפג התוקף שלה. חברו את היומן מחדש, והכול יחזור להתעדכן. הבחירות שלכם נשמרו.
              </span>
              <button type="button" className="btn btn--sm btn--primary" onClick={() => void connect()} disabled={busy !== null}>
                <Icon name="refresh" size={14} /> חיבור מחדש
              </button>
            </div>
          )}
          {status.error?.kind === 'rate' && (
            <div className="alert alert--info" role="status">
              גוגל ביקשה מאיתנו לחכות קצת. הסנכרון ימשיך לבד{status.error.retryAt ? ` בשעה ${status.error.retryAt}` : ' בעוד כמה דקות'}, ואין צורך לעשות דבר.
            </div>
          )}
          {status.error?.kind === 'other' && (
            <div className="alert alert--error" role="alert">
              הסנכרון האחרון לא הצליח{status.error.text ? `: ${status.error.text}` : '.'} ננסה שוב לבד{status.error.retryAt ? ` בשעה ${status.error.retryAt}` : ' בעוד כמה דקות'}.
            </div>
          )}

          <fieldset className="mycal-kinds" disabled={busy !== null && !busy.startsWith('kind-')}>
            <legend>מה נכנס ליומן</legend>
            {KINDS.map((k) => (
              <label key={k.key} className="toggle mycal-kind">
                <input type="checkbox" checked={status.kinds.includes(k.key)} onChange={(e) => toggle(k.key, e.target.checked)} disabled={busy !== null} />
                <span>
                  <b>{k.label}</b>
                  <small>{k.key === 'meetings' && status.invited ? 'ההזמנה לכל פגישה מגיעה אליכם ישירות מהיומן של ירין ואורן, ולכן הפגישה לא נכתבת פעמיים.' : k.about}</small>
                </span>
              </label>
            ))}
          </fieldset>

          <p className="mycal-state" role="status">
            {busy?.startsWith('kind-') || busy === 'sync' ? (
              <>
                <span className="spinner" /> מעדכן את היומן...
              </>
            ) : (
              <>
                {status.events === 0 ? 'אין כרגע אירועים ביומן' : status.events === 1 ? 'אירוע אחד ביומן' : `${status.events} אירועים ביומן`}
                {status.lastSyncAt ? ` · עודכן לאחרונה ב-${formatDateTime(status.lastSyncAt)}` : ' · עוד לא עודכן'}
              </>
            )}
          </p>
          <small className="mycal-note">שינויים עושים בפורטל, והיומן מתעדכן אחריהם. שינוי שתעשו באירוע בתוך גוגל יוחלף בסנכרון הבא.</small>

          {leaving ? (
            <div className="mycal-confirm" role="alertdialog" aria-labelledby="mycal-leave-title">
              <p id="mycal-leave-title">
                <b>לנתק את יומן גוגל?</b> היומן "סקיל אורגני" יימחק מהחשבון שלכם, וההרשאה בגוגל תבוטל. הנתונים שלכם בפורטל לא משתנים.
              </p>
              <div className="coaching-sync__actions">
                <button type="button" className="btn btn--sm btn--danger" onClick={() => void disconnect()} disabled={busy !== null}>
                  {busy === 'off' ? 'מנתק...' : 'כן, לנתק'}
                </button>
                <button type="button" className="btn btn--sm btn--ghost" onClick={() => setLeaving(false)} disabled={busy !== null}>
                  ביטול
                </button>
              </div>
            </div>
          ) : (
            <div className="coaching-sync__actions">
              <button
                type="button"
                className="btn btn--sm btn--ghost"
                onClick={() => void run('sync', () => api<GoogleStatus>('/me/google-calendar/sync', { method: 'POST' }))}
                disabled={busy !== null || status.error?.kind === 'auth'}
              >
                <Icon name="refresh" size={14} /> סנכרון עכשיו
              </button>
              <button type="button" className="btn btn--sm btn--ghost" onClick={() => setLeaving(true)} disabled={busy !== null}>
                <Icon name="x" size={14} /> ניתוק
              </button>
            </div>
          )}
        </>
      )}
    </section>
  )
}

// ---------- Without a Google account: the personal calendar link and the calendar files ----------

type Feed = { createdAt: string; lastUsedAt: string | null }

function FeedCard({ files }: { files: Files | null }) {
  const [feed, setFeed] = useState<Feed | null | undefined>(undefined)
  const [url, setUrl] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [busy, setBusy] = useState(false)
  const [asking, setAsking] = useState<'new' | 'off' | null>(null)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(() => {
    api<{ feed: Feed | null }>('/me/calendar/feed')
      .then((res) => setFeed(res.feed))
      .catch(() => setFeed(null))
  }, [])

  useEffect(() => {
    load()
  }, [load])

  const act = async (task: () => Promise<void>) => {
    setBusy(true)
    setError(null)
    setCopied(false)
    setAsking(null)
    try {
      await task()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  const create = () =>
    act(async () => {
      const res = await api<{ feed: Feed; url: string }>('/me/calendar/feed', { body: {} })
      setFeed(res.feed)
      setUrl(res.url)
    })

  const remove = () =>
    act(async () => {
      await api('/me/calendar/feed', { method: 'DELETE' })
      setFeed(null)
      setUrl(null)
    })

  const copy = async () => {
    if (!url) return
    try {
      await navigator.clipboard.writeText(url)
      setCopied(true)
    } catch {
      setError('ההעתקה לא הצליחה. סמנו את הקישור והעתיקו אותו.')
    }
  }

  return (
    <section className="coaching-sync mycal-card" aria-labelledby="mycal-feed-title">
      <div className="mycal-card__head">
        <h2 className="section-title" id="mycal-feed-title">
          <Icon name="clip" size={18} /> בלי חשבון גוגל: קישור אישי ליומן
        </h2>
        {feed && (
          <span className="chip chip--success">
            <Icon name="check" size={12} /> פעיל
          </span>
        )}
      </div>
      <p>
        מתאים לכל יומן: אייפון, אאוטלוק וגם גוגל, בלי לתת לפורטל שום הרשאה. היומן שלכם קורא קישור פרטי פעם בכמה שעות ומקבל את אותם הדברים: הפגישות, משימות ההמשך, ימי הצילום
        והפרסום וחלונות התוכן.
      </p>

      {feed === undefined ? (
        <span className="spinner" />
      ) : (
        <>
          {feed && !url && (
            <p className="coaching-sync__state">
              <Icon name="check" size={14} /> יש לכם קישור פעיל{feed.lastUsedAt ? ` (היומן קרא אותו לאחרונה ב-${formatDateTime(feed.lastUsedAt)})` : ''}. הקישור מוצג רק פעם אחת. אם הוא אבד, צרו
              קישור חדש.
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
                <a className="btn btn--sm btn--ghost" href={webcalOf(url)}>
                  <Icon name="calendar" size={14} /> פתיחה באייפון או באאוטלוק
                </a>
                <a className="btn btn--sm btn--ghost" href={googleSubscribeLink(url)} target="_blank" rel="noreferrer">
                  <Icon name="external" size={14} /> הוספה ל-Google Calendar
                </a>
              </div>
              <small>באייפון: הגדרות ← יומן ← חשבונות ← הוספת חשבון ← אחר ← ״הוספת יומן מנוי״, והדביקו את הקישור.</small>
            </div>
          )}
          {error && (
            <div className="alert alert--error" role="alert">
              {error}
            </div>
          )}

          {asking ? (
            <div className="mycal-confirm" role="alertdialog" aria-labelledby="mycal-feed-ask">
              <p id="mycal-feed-ask">
                {asking === 'new' ? (
                  <>
                    <b>ליצור קישור חדש?</b> הקישור הקודם יפסיק לעבוד, ויומן שמחובר אליו יצטרך את הקישור החדש.
                  </>
                ) : (
                  <>
                    <b>לבטל את הקישור?</b> יומן שמחובר אליו יפסיק להתעדכן.
                  </>
                )}
              </p>
              <div className="coaching-sync__actions">
                <button type="button" className={`btn btn--sm ${asking === 'off' ? 'btn--danger' : 'btn--primary'}`} onClick={() => void (asking === 'new' ? create() : remove())} disabled={busy}>
                  {asking === 'new' ? 'כן, קישור חדש' : 'כן, לבטל'}
                </button>
                <button type="button" className="btn btn--sm btn--ghost" onClick={() => setAsking(null)} disabled={busy}>
                  חזרה
                </button>
              </div>
            </div>
          ) : (
            <div className="coaching-sync__actions">
              <button type="button" className={`btn btn--sm ${feed ? 'btn--ghost' : 'btn--primary'}`} onClick={() => (feed ? setAsking('new') : void create())} disabled={busy}>
                <Icon name={feed ? 'refresh' : 'plus'} size={14} /> {feed ? 'קישור חדש' : 'יצירת קישור אישי'}
              </button>
              {feed && (
                <button type="button" className="btn btn--sm btn--ghost" onClick={() => setAsking('off')} disabled={busy}>
                  <Icon name="x" size={14} /> ביטול הקישור
                </button>
              )}
            </div>
          )}
        </>
      )}

      {files && (files.meeting || files.windows) && (
        <div className="mycal-files">
          <b>רק פעם אחת, בלי חיבור</b>
          <p>קובץ יומן שמוסיפים ידנית. הוא לא מתעדכן לבד, ולכן אחרי שינוי מורידים אותו שוב.</p>
          <div className="coaching-sync__actions">
            {files.meeting && (
              <a className="btn btn--sm btn--ghost" href="/api/me/calendar/next.ics" download="skillogani-meeting.ics">
                <Icon name="download" size={14} /> הפגישה הבאה
              </a>
            )}
            {files.windows && (
              <a className="btn btn--sm btn--ghost" href="/api/me/content/routine/windows.ics" download="skillogani-content-windows.ics">
                <Icon name="download" size={14} /> חלונות התוכן
              </a>
            )}
          </div>
        </div>
      )}
    </section>
  )
}
