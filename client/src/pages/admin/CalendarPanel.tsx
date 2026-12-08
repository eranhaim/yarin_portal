import { Fragment, useEffect, useMemo, useState, type ReactNode } from 'react'
import { Link } from 'react-router'
import { Icon } from '../../components/Icon'
import { api, errorMessage } from '../../lib/api'
import { israelInput } from '../../lib/format'
import { dateTime, longDate, longDateTime, WITH_HE, type BriefView, type CustomerOption, type Due, type Meeting, type With } from './calendarData'

// The panel beside the calendar: one meeting (the preparation, Adi's brief, move or cancel), one team task, or the
// form of a new meeting.

const nextMeetingPatch = (customerId: string, nextMeeting: { at: string; with: With } | null) =>
  api(`/admin/adi/customers/${customerId}`, { method: 'PATCH', body: { nextMeeting } })

/** The earliest value of the time field, on a 5-minute mark: the field's step counts from it, so 10:00 stays valid. */
const minOf = (now: number) => israelInput(new Date(Math.floor(now / 300_000) * 300_000).toISOString())

/** The value of a datetime-local field, in Israel time, as a moment (the field has no time zone of its own). */
const israelMoment = (local: string) => {
  // Israel is UTC+2 or UTC+3: try both and keep the one that reads back as the same local time.
  for (const offset of ['+03:00', '+02:00']) {
    const d = new Date(`${local}:00${offset}`)
    if (!Number.isNaN(d.getTime()) && israelInput(d.toISOString()) === local) return d.getTime()
  }
  return Number.NaN
}

function WhoAndWhen({ at, setAt, who, setWho, min }: { at: string; setAt: (v: string) => void; who: With; setWho: (v: With) => void; min: string }) {
  return (
    <div className="acal-panel__fields">
      <label className="field">
        <span className="field__label">מתי (שעון ישראל)</span>
        <input className="input" type="datetime-local" value={at} min={min} step={300} onChange={(e) => setAt(e.target.value)} required />
      </label>
      <label className="field">
        <span className="field__label">עם מי מהצוות</span>
        <select className="select" value={who} onChange={(e) => setWho(e.target.value as With)}>
          {(['yarin', 'oren', 'both'] as const).map((k) => (
            <option key={k} value={k}>
              {WITH_HE[k]}
            </option>
          ))}
        </select>
      </label>
    </div>
  )
}

/** WhatsApp text: *bold* parts and links, line by line. */
function WhatsAppText({ text }: { text: string }) {
  return (
    <div className="acal-brief__text" dir="rtl">
      {text.split('\n').map((line, i) => (
        <p key={i}>
          {line === ''
            ? ' '
            : line.split(/(\*[^*\n]+\*|https?:\/\/\S+)/).map((part, j) =>
                part.startsWith('*') && part.endsWith('*') && part.length > 2 ? (
                  <b key={j}>{part.slice(1, -1)}</b>
                ) : /^https?:\/\//.test(part) ? (
                  <a key={j} href={part} className="ltr" target="_blank" rel="noreferrer">
                    {part}
                  </a>
                ) : (
                  <Fragment key={j}>{part}</Fragment>
                ),
              )}
        </p>
      ))}
    </div>
  )
}

const SENT_RESULT: Record<string, string> = { queued: 'נשלח', sent: 'נשלח', skipped: 'לא נשלח', failed: 'נכשל' }

/** Adi's brief for the customer's next meeting: when it goes out (or what happened), and how it reads now. */
function BriefBox({ customerId, at, now }: { customerId: string; at: string; now: number }) {
  const [brief, setBrief] = useState<BriefView | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [open, setOpen] = useState(false)

  useEffect(() => {
    let alive = true
    setBrief(null)
    setError(null)
    api<BriefView>(`/admin/calendar/brief/${customerId}`)
      .then((res) => alive && setBrief(res))
      .catch((err) => alive && setError(errorMessage(err)))
    return () => {
      alive = false
    }
  }, [customerId, at])

  if (error) return <div className="alert alert--error">{error}</div>
  if (!brief) return <span className="spinner" />

  const future = new Date(at).getTime() > now
  let status: ReactNode
  if (brief.sent) {
    const result = SENT_RESULT[brief.sent.result] ?? 'בהכנה'
    status = (
      <>
        <b>{result}</b> ב-{dateTime.format(new Date(brief.sent.at))}
        {brief.sent.to.length > 0 && ` אל ${brief.sent.to.join(', ')}`}
        {brief.sent.detail && `. ${brief.sent.detail}`}
      </>
    )
  } else if (!brief.settings.on) {
    status = (
      <>
        התדריך של עדי לפני פגישה כבוי. <Link to="/admin/adi">הפעלה בהגדרות של עדי</Link>
      </>
    )
  } else if (future) {
    status = (
      <>
        עדי תשלח את התדריך בוואטסאפ <b>{brief.settings.minutes} דקות</b> לפני הפגישה, אל {WITH_HE[(brief.with as With) || 'both'] ?? 'ירין ואורן'}.
      </>
    )
  } else {
    status = 'הפגישה כבר התחילה או עברה, והתדריך לא נשלח.'
  }

  return (
    <div className="acal-brief">
      <h3>
        <Icon name="chat" size={16} /> התדריך של עדי לפני הפגישה
      </h3>
      <p className="acal-brief__status">{status}</p>
      {!brief.prep && future && (
        <p className="adm-muted">
          עוד אין דוח הכנה של ה-AI לפגישה הזו. התדריך יהיה עשיר יותר עם דוח: <Link to={`/admin/customers/${customerId}/prep`}>הכנת דוח</Link>
        </p>
      )}
      <button type="button" className="btn btn--ghost btn--sm" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <Icon name={open ? 'chevronUp' : 'chevronDown'} size={14} /> {brief.sent?.text ? 'מה נשלח' : 'איך התדריך נראה עכשיו'}
      </button>
      {open && <WhatsAppText text={brief.sent?.text || brief.text} />}
    </div>
  )
}

export function MeetingPanel({ meeting, now, onChanged, onClose }: { meeting: Meeting; now: number; onChanged: (customerId: string | null) => void; onClose: () => void }) {
  const [moving, setMoving] = useState(false)
  const [at, setAt] = useState(() => israelInput(meeting.at))
  const [who, setWho] = useState<With>(meeting.with)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const start = new Date(meeting.at)
  const past = start.getTime() < now
  const min = minOf(now)

  useEffect(() => {
    setMoving(false)
    setAt(israelInput(meeting.at))
    setWho(meeting.with)
    setError(null)
  }, [meeting.customerId, meeting.at, meeting.with])

  const save = async () => {
    const ms = israelMoment(at)
    if (Number.isNaN(ms)) return setError('בחרו תאריך ושעה.')
    if (ms <= Date.now()) return setError('אי אפשר לקבוע פגישה בזמן שעבר.')
    setBusy(true)
    setError(null)
    try {
      await nextMeetingPatch(meeting.customerId, { at, with: who })
      setMoving(false)
      onChanged(meeting.customerId)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  const cancel = async () => {
    if (!window.confirm(`לבטל את הפגישה עם ${meeting.customerName} ב-${dateTime.format(start)}? היא תימחק מהיומן ומיומן גוגל, ועדי לא תשלח עליה תדריך.`)) return
    setBusy(true)
    setError(null)
    try {
      await nextMeetingPatch(meeting.customerId, null)
      onChanged(null)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="acal-panel__body">
      <div className="acal-panel__head">
        <span className={`acal-dot acal-dot--${meeting.with}`} aria-hidden="true" />
        <div>
          <h2>
            <Link to={`/admin/customers/${meeting.customerId}`}>{meeting.customerName}</Link>
          </h2>
          <p>
            {longDateTime.format(start)} · עם {WITH_HE[meeting.with]}
          </p>
        </div>
        <button type="button" className="btn btn--ghost btn--sm acal-panel__close" onClick={onClose} aria-label="סגירה">
          <Icon name="x" size={15} />
        </button>
      </div>

      {past ? (
        <div className="alert alert--info">
          הפגישה עברה. סיכום בכרטיס הלקוח מעדכן את עדי, את המשימות ואת המטרה.{' '}
          <Link to={`/admin/customers/${meeting.customerId}#adi`}>כתיבת סיכום</Link>
        </div>
      ) : null}

      <div className="acal-panel__actions">
        <Link to={`/admin/customers/${meeting.customerId}/prep`} className={`btn btn--sm ${meeting.prepReady ? 'btn--primary' : ''}`}>
          <Icon name={meeting.prepReady ? 'check' : 'file'} size={14} /> {meeting.prepReady ? 'דוח ההכנה מוכן' : 'הכנה לפגישה'}
        </Link>
        <Link to={`/admin/customers/${meeting.customerId}#adi`} className="btn btn--ghost btn--sm">
          <Icon name="users" size={14} /> כרטיס הלקוח
        </Link>
      </div>

      {!past && <BriefBox customerId={meeting.customerId} at={meeting.at} now={now} />}

      {error && <div className="alert alert--error">{error}</div>}

      {moving ? (
        <form
          className="acal-panel__form"
          onSubmit={(e) => {
            e.preventDefault()
            void save()
          }}
        >
          <h3>העברת הפגישה</h3>
          <WhoAndWhen at={at} setAt={setAt} who={who} setWho={setWho} min={min} />
          <div className="acal-panel__actions">
            <button type="submit" className="btn btn--primary btn--sm" disabled={busy}>
              {busy ? 'שומר...' : 'שמירה'}
            </button>
            <button type="button" className="btn btn--ghost btn--sm" onClick={() => setMoving(false)} disabled={busy}>
              ביטול
            </button>
          </div>
        </form>
      ) : (
        <div className="acal-panel__actions acal-panel__actions--end">
          <button type="button" className="btn btn--ghost btn--sm" onClick={() => setMoving(true)} disabled={busy}>
            <Icon name="clock" size={14} /> {past ? 'קביעת הפגישה הבאה' : 'העברה'}
          </button>
          <button type="button" className="btn btn--danger-soft btn--sm" onClick={() => void cancel()} disabled={busy}>
            <Icon name="trash" size={14} /> {past ? 'הסרה מהיומן' : 'ביטול הפגישה'}
          </button>
        </div>
      )}
      {!past && !moving && <p className="adm-muted acal-panel__tip">אפשר גם לגרור את הפגישה ביומן לשעה אחרת.</p>}
    </div>
  )
}

export function TaskPanel({ task, onClose }: { task: Due; onClose: () => void }) {
  return (
    <div className="acal-panel__body">
      <div className="acal-panel__head">
        <span className="acal-dot acal-dot--task" aria-hidden="true" />
        <div>
          <h2>{task.title}</h2>
          <p>
            משימת צוות של {WITH_HE[task.owner]} · עד {longDate.format(new Date(task.dueAt))}
            {task.status === 'doing' ? ' · בעבודה' : ''}
          </p>
        </div>
        <button type="button" className="btn btn--ghost btn--sm acal-panel__close" onClick={onClose} aria-label="סגירה">
          <Icon name="x" size={15} />
        </button>
      </div>
      <div className="acal-panel__actions">
        <Link to={`/admin/customers/${task.customerId}#team`} className="btn btn--sm">
          <Icon name="users" size={14} /> {task.customerName}: משימות הצוות
        </Link>
      </div>
    </div>
  )
}

export function NewMeetingPanel({ at: initialAt, now, onDone, onClose }: { at: string; now: number; onDone: (customerId: string) => void; onClose: () => void }) {
  const [customers, setCustomers] = useState<CustomerOption[] | null>(null)
  const [query, setQuery] = useState('')
  const [customerId, setCustomerId] = useState('')
  const [at, setAt] = useState(initialAt)
  const [who, setWho] = useState<With>('both')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const min = minOf(now)

  useEffect(() => setAt(initialAt), [initialAt])

  useEffect(() => {
    api<{ customers: CustomerOption[] }>('/admin/calendar/customers')
      .then((res) => setCustomers(res.customers))
      .catch((err) => setError(errorMessage(err)))
  }, [])

  const shown = useMemo(() => {
    const q = query.trim()
    const list = customers ?? []
    return q ? list.filter((c) => c.name.includes(q)) : list
  }, [customers, query])
  const chosen = customers?.find((c) => c.id === customerId) ?? null
  const replaces = chosen?.nextMeetingAt && new Date(chosen.nextMeetingAt).getTime() > now ? chosen.nextMeetingAt : null

  const save = async () => {
    if (!chosen) return setError('בחרו לקוח.')
    const ms = israelMoment(at)
    if (Number.isNaN(ms)) return setError('בחרו תאריך ושעה.')
    if (ms <= Date.now()) return setError('אי אפשר לקבוע פגישה בזמן שעבר.')
    setBusy(true)
    setError(null)
    try {
      await nextMeetingPatch(chosen.id, { at, with: who })
      onDone(chosen.id)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form
      className="acal-panel__body"
      onSubmit={(e) => {
        e.preventDefault()
        void save()
      }}
    >
      <div className="acal-panel__head">
        <span className="acal-dot" aria-hidden="true" />
        <div>
          <h2>פגישה חדשה</h2>
          <p>פגישת ליווי עם לקוח. עדי תשלח לצוות תדריך לפני הפגישה.</p>
        </div>
        <button type="button" className="btn btn--ghost btn--sm acal-panel__close" onClick={onClose} aria-label="סגירה">
          <Icon name="x" size={15} />
        </button>
      </div>

      <label className="field">
        <span className="field__label">הלקוח</span>
        <input className="input" type="search" placeholder="חיפוש לפי שם" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="חיפוש לקוח" />
      </label>
      {!customers ? (
        !error && <span className="spinner" />
      ) : (
        <select className="select acal-panel__customers" size={Math.min(7, Math.max(3, shown.length))} value={customerId} onChange={(e) => setCustomerId(e.target.value)} aria-label="בחירת לקוח" required>
          {shown.length === 0 && (
            <option value="" disabled>
              לא נמצא לקוח בשם הזה
            </option>
          )}
          {shown.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
              {c.nextMeetingAt && new Date(c.nextMeetingAt).getTime() > now ? ` · פגישה ב-${dateTime.format(new Date(c.nextMeetingAt))}` : ''}
            </option>
          ))}
        </select>
      )}

      <WhoAndWhen at={at} setAt={setAt} who={who} setWho={setWho} min={min} />

      {replaces && (
        <div className="alert alert--info">
          ל{chosen?.name} כבר קבועה פגישה ב-{dateTime.format(new Date(replaces))}. לכל לקוח יש פגישה הבאה אחת, אז השמירה תחליף אותה.
        </div>
      )}
      {error && <div className="alert alert--error">{error}</div>}

      <div className="acal-panel__actions">
        <button type="submit" className="btn btn--primary btn--sm" disabled={busy || !chosen}>
          <Icon name="plus" size={14} /> {busy ? 'שומר...' : 'קביעת הפגישה'}
        </button>
        <button type="button" className="btn btn--ghost btn--sm" onClick={onClose} disabled={busy}>
          ביטול
        </button>
      </div>
    </form>
  )
}
