import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router'
import { Icon } from '../../components/Icon'
import { api, errorMessage } from '../../lib/api'
import { addDays, dayKey, googleSubscribeLink, weekStart, webcalOf, ZONE } from '../../lib/calendar'
import { LOCALE } from '../../lib/format'
import './calendar.css'

// The team calendar (PDF task 49): the meetings with the customers, the team tasks by due date, the meetings that
// passed without a summary, and the calendar links that keep Google, Apple or Outlook in sync.

type With = 'yarin' | 'oren' | 'both'
type Who = 'all' | 'yarin' | 'oren'
type Meeting = { customerId: string; customerName: string; at: string; with: With; prepReady: boolean }
type Due = { id: string; customerId: string; customerName: string; title: string; dueAt: string; owner: With; status: string }
type Missing = { customerId: string; customerName: string; at: string; with: With }
type CalendarData = { from: string; days: number; meetings: Meeting[]; due: Due[]; missing: Missing[] }
type Feed = { id: string; who: Who; label: string; createdBy: string; createdAt: string; lastUsedAt: string | null; uses: number }

const WEEKS = 5
const WITH_HE: Record<With, string> = { yarin: 'ירין', oren: 'אורן', both: 'ירין ואורן' }
const WHO_LABEL: Record<Who, string> = { all: 'כל הפגישות', yarin: 'ירין', oren: 'אורן' }
const DAY_LETTERS = ['א׳', 'ב׳', 'ג׳', 'ד׳', 'ה׳', 'ו׳', 'ש׳']

const clock = new Intl.DateTimeFormat(LOCALE, { hour: '2-digit', minute: '2-digit', timeZone: ZONE })
const longDay = new Intl.DateTimeFormat(LOCALE, { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' })
const monthName = new Intl.DateTimeFormat(LOCALE, { month: 'long', year: 'numeric', timeZone: 'UTC' })
const shortDate = new Intl.DateTimeFormat(LOCALE, { day: 'numeric', month: 'numeric', timeZone: ZONE })
const dateTime = new Intl.DateTimeFormat(LOCALE, { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: ZONE })
const noon = (key: string) => new Date(`${key}T12:00:00Z`)
const firstName = (name: string) => name.split(/\s+/)[0] ?? name
const shows = (who: Who, w: With) => who === 'all' || w === who || w === 'both'

function dayTitle(key: string, today: string): string {
  if (key === today) return `היום · ${longDay.format(noon(key))}`
  if (key === addDays(today, 1)) return `מחר · ${longDay.format(noon(key))}`
  return longDay.format(noon(key))
}

export function CalendarPage() {
  // The page's clock: fixed when the page opens, and again with each refresh.
  const [now, setNow] = useState(() => Date.now())
  const today = dayKey(new Date(now))
  const [start, setStart] = useState(() => weekStart(today))
  const [who, setWho] = useState<Who>('all')
  const [data, setData] = useState<CalendarData | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    api<CalendarData>(`/admin/calendar?from=${start}&days=${WEEKS * 7}`)
      .then((res) => {
        if (!alive) return
        setData(res)
        setError(null)
      })
      .catch((err) => alive && setError(errorMessage(err)))
    return () => {
      alive = false
    }
  }, [start, now])

  const days = useMemo(() => Array.from({ length: WEEKS * 7 }, (_, i) => addDays(start, i)), [start])

  const byDay = useMemo(() => {
    const map = new Map<string, { meetings: Meeting[]; due: Due[] }>()
    const slot = (key: string) => {
      let s = map.get(key)
      if (!s) {
        s = { meetings: [], due: [] }
        map.set(key, s)
      }
      return s
    }
    for (const m of data?.meetings ?? []) if (shows(who, m.with)) slot(dayKey(m.at)).meetings.push(m)
    for (const t of data?.due ?? []) if (shows(who, t.owner)) slot(dayKey(t.dueAt)).due.push(t)
    return map
  }, [data, who])

  // The list under the grid: from today (or from the first day shown, when it is later).
  const agenda = days.filter((k) => k >= today && ((byDay.get(k)?.meetings.length ?? 0) > 0 || (byDay.get(k)?.due.length ?? 0) > 0))
  const missing = (data?.missing ?? []).filter((m) => shows(who, m.with))
  const upcoming = (data?.meetings ?? []).filter((m) => shows(who, m.with) && new Date(m.at).getTime() >= now)
  const thisWeek = upcoming.filter((m) => dayKey(m.at) < addDays(weekStart(today), 7)).length
  const lastDay = days.at(-1) ?? start
  const title =
    monthName.format(noon(start)) === monthName.format(noon(lastDay)) ? monthName.format(noon(start)) : `${monthName.format(noon(start))} – ${monthName.format(noon(lastDay))}`

  return (
    <div className="adm-page acal">
      <header className="adm-page__head">
        <div>
          <h1>יומן פגישות</h1>
          <p>כל הפגישות עם הלקוחות, משימות הצוות לפי תאריך, ופגישות שעברו ועוד אין להן סיכום. אפשר לחבר את היומן ל-Google, לאפל או לאאוטלוק, והוא יתעדכן לבד.</p>
        </div>
        <div className="adm-page__actions">
          <div className="adm-filter" role="radiogroup" aria-label="של מי הפגישות">
            {(['all', 'yarin', 'oren'] as const).map((w) => (
              <button key={w} type="button" role="radio" aria-checked={who === w} onClick={() => setWho(w)}>
                {WHO_LABEL[w]}
              </button>
            ))}
          </div>
          <button type="button" className="btn btn--ghost btn--sm" onClick={() => setNow(Date.now())}>
            <Icon name="refresh" size={15} /> רענון
          </button>
        </div>
      </header>

      {error && <div className="alert alert--error">{error}</div>}

      <div className="acal-stats" aria-live="polite">
        <span className="acal-stat">
          <b>{thisWeek}</b> {thisWeek === 1 ? 'פגישה השבוע' : 'פגישות השבוע'}
        </span>
        <span className="acal-stat">
          <b>{upcoming.length}</b> {upcoming.length === 1 ? 'פגישה קבועה' : 'פגישות קבועות'} ב-{WEEKS} השבועות
        </span>
        <span className={`acal-stat${missing.length > 0 ? ' acal-stat--warn' : ''}`}>
          <b>{missing.length}</b> בלי סיכום
        </span>
      </div>

      {missing.length > 0 && (
        <section className="adm-card acal-missing">
          <div className="adm-card__head">
            <div>
              <h2>
                <Icon name="alert" size={18} /> פגישות שעברו בלי סיכום
              </h2>
              <p>עדי והלקוח עובדים מהסיכום: המשימות, המטרה וההחלטות. כתבו אותו בכרטיס הלקוח.</p>
            </div>
          </div>
          <ul className="acal-missing__list">
            {missing.map((m) => (
              <li key={`${m.customerId}-${m.at}`}>
                <span>
                  <b>{m.customerName}</b> · {dateTime.format(new Date(m.at))} · עם {WITH_HE[m.with]}
                </span>
                <Link to={`/admin/customers/${m.customerId}#adi`} className="btn btn--sm btn--primary">
                  <Icon name="edit" size={14} /> כתיבת סיכום
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="adm-card acal-month">
        <div className="adm-card__head">
          <h2>{title}</h2>
          <div className="acal-nav">
            <button type="button" className="btn btn--ghost btn--sm" onClick={() => setStart((s) => addDays(s, -7 * WEEKS))} aria-label="השבועות הקודמים">
              <Icon name="chevronLeft" size={16} />
            </button>
            <button type="button" className="btn btn--ghost btn--sm" onClick={() => setStart(weekStart(today))} disabled={start === weekStart(today)}>
              היום
            </button>
            <button type="button" className="btn btn--ghost btn--sm" onClick={() => setStart((s) => addDays(s, 7 * WEEKS))} aria-label="השבועות הבאים">
              <Icon name="chevronRight" size={16} />
            </button>
          </div>
        </div>
        <div className="acal-legend" aria-hidden="true">
          <span className="acal-key acal-key--yarin">ירין</span>
          <span className="acal-key acal-key--oren">אורן</span>
          <span className="acal-key acal-key--both">ירין ואורן</span>
          <span className="acal-key acal-key--task">משימת צוות</span>
        </div>
        <div className="acal-grid" role="grid" aria-label="לוח הפגישות">
          {DAY_LETTERS.map((d) => (
            <div key={d} className="acal-grid__head" role="columnheader">
              {d}
            </div>
          ))}
          {days.map((key) => {
            const slot = byDay.get(key)
            const items = [...(slot?.meetings ?? []).map((m) => ({ kind: 'm' as const, m })), ...(slot?.due ?? []).map((t) => ({ kind: 't' as const, t }))]
            const day = Number(key.slice(8, 10))
            return (
              <div
                key={key}
                role="gridcell"
                className={`acal-day${key === today ? ' is-today' : ''}${key < today ? ' is-past' : ''}${key.slice(5, 7) !== (days[14] ?? key).slice(5, 7) ? ' is-other' : ''}`}
                aria-label={`${longDay.format(noon(key))}: ${items.length === 0 ? 'אין' : `${items.length} פריטים`}`}
              >
                <span className="acal-day__num">{day === 1 ? `${day}.${Number(key.slice(5, 7))}` : day}</span>
                {items.slice(0, 3).map((it) =>
                  it.kind === 'm' ? (
                    <Link
                      key={`m-${it.m.customerId}`}
                      to={`/admin/customers/${it.m.customerId}`}
                      className={`acal-ev acal-ev--${it.m.with}`}
                      title={`${clock.format(new Date(it.m.at))} · ${it.m.customerName} · עם ${WITH_HE[it.m.with]}`}
                    >
                      <b>{clock.format(new Date(it.m.at))}</b> {firstName(it.m.customerName)}
                    </Link>
                  ) : (
                    <Link key={`t-${it.t.id}`} to={`/admin/customers/${it.t.customerId}#team`} className="acal-ev acal-ev--task" title={`${it.t.title} · ${it.t.customerName}`}>
                      <Icon name="check" size={11} /> {it.t.title}
                    </Link>
                  ),
                )}
                {items.length > 3 && <span className="acal-more">ועוד {items.length - 3}</span>}
              </div>
            )
          })}
        </div>
      </section>

      <section className="adm-card acal-agenda">
        <h2>מה בהמשך</h2>
        {!data ? (
          <span className="spinner" />
        ) : agenda.length === 0 ? (
          <p className="adm-muted">אין פגישות או משימות צוות בתאריכים האלה. פגישה נקבעת בכרטיס הלקוח (בחלק של עדי) או עם סיכום הפגישה.</p>
        ) : (
          agenda.map((key) => {
            const slot = byDay.get(key)!
            return (
              <div key={key} className="acal-agenda__day">
                <h3>{dayTitle(key, today)}</h3>
                <ul>
                  {slot.meetings.map((m) => (
                    <li key={`m-${m.customerId}`} className="acal-row">
                      <span className={`acal-row__time acal-row__time--${m.with}`}>{clock.format(new Date(m.at))}</span>
                      <span className="acal-row__main">
                        <Link to={`/admin/customers/${m.customerId}`}>
                          <b>{m.customerName}</b>
                        </Link>
                        <small>פגישת ליווי עם {WITH_HE[m.with]}</small>
                      </span>
                      <Link to={`/admin/customers/${m.customerId}/prep`} className={`chip ${m.prepReady ? 'chip--success' : ''}`}>
                        <Icon name={m.prepReady ? 'check' : 'file'} size={12} /> {m.prepReady ? 'דוח ההכנה מוכן' : 'הכנה לפגישה'}
                      </Link>
                    </li>
                  ))}
                  {slot.due.map((t) => (
                    <li key={`t-${t.id}`} className="acal-row">
                      <span className="acal-row__time acal-row__time--task">
                        <Icon name="check" size={14} />
                      </span>
                      <span className="acal-row__main">
                        <b>{t.title}</b>
                        <small>
                          משימת צוות של {WITH_HE[t.owner]} ·{' '}
                          <Link to={`/admin/customers/${t.customerId}#team`}>{t.customerName}</Link>
                          {t.status === 'doing' ? ' · בעבודה' : ''}
                        </small>
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )
          })
        )}
      </section>

      <SyncBox />
    </div>
  )
}

/** The calendar links for Google, Apple and Outlook. */
function SyncBox() {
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
            <Icon name="calendar" size={18} /> חיבור ליומן שלכם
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
