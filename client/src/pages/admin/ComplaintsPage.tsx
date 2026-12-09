import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router'
import { AutoTextarea } from '../../components/AutoTextarea'
import { api, errorMessage } from '../../lib/api'
import { onModEnter } from '../../lib/fields'
import { formatShortDateTime } from '../../lib/format'
import { Icon } from '../../components/Icon'
import { STATUS_LABEL, type ComplaintSide, type ComplaintStatus } from '../../components/complaints/status'
import '../../components/complaints/complaints.css'

// "תקלות": every problem report from the "תקלה" tab, from customers and from the team.
// Each evening a cloud agent reads the open reports, fixes what it can and marks them; the team handles the rest here.

type Complaint = {
  id: string
  side: ComplaintSide
  customerId: string | null
  name: string
  text: string
  path: string
  screen: string
  device: string
  version: string
  status: ComplaintStatus
  note: string
  commit: string
  handledBy: string
  handledAt: string | null
  createdAt: string
}

type Show = 'open' | 'done' | 'all'

const SHOWS: { id: Show; label: string }[] = [
  { id: 'open', label: 'פתוחות' },
  { id: 'done', label: 'טופלו' },
  { id: 'all', label: 'הכול' },
]

const STATUS_ORDER: ComplaintStatus[] = ['open', 'in_progress', 'needs_human', 'fixed', 'wont_fix']

const REPO = 'https://github.com/eranhaim/yarin_portal/commit/'

/** A short browser name from the user agent, for the card. */
function browserOf(ua: string) {
  if (!ua) return ''
  const phone = /iPhone|Android.+Mobile/.test(ua) ? 'טלפון' : /iPad|Android/.test(ua) ? 'טאבלט' : 'מחשב'
  const name = /Edg\//.test(ua) ? 'Edge' : /SamsungBrowser/.test(ua) ? 'Samsung' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'דפדפן'
  return `${phone}, ${name}`
}

export function ComplaintsPage({ onChange }: { onChange?: () => void }) {
  const [show, setShow] = useState<Show>('open')
  const [list, setList] = useState<Complaint[] | null>(null)
  const [counts, setCounts] = useState({ open: 0, needsHuman: 0 })
  const [error, setError] = useState('')

  const load = useCallback(() => {
    setError('')
    api<{ complaints: Complaint[]; counts: { open: number; needsHuman: number } }>(`/admin/complaints?show=${show}`)
      .then((res) => {
        setList(res.complaints)
        setCounts(res.counts)
      })
      .catch((err) => setError(errorMessage(err)))
  }, [show])

  useEffect(() => {
    load()
  }, [load])

  const saved = (c: Complaint) => {
    setList((old) => old?.map((x) => (x.id === c.id ? c : x)) ?? null)
    onChange?.()
  }

  return (
    <div className="adm-page cmpl">
      <header className="adm-page__head">
        <div>
          <h1>תקלות</h1>
          <p>
            דיווחים מהלשונית "תקלה" שבצד המסך, מלקוחות ומהצוות. כל ערב סוכן התיקונים עובר על הדיווחים הפתוחים, מתקן מה שהוא יכול ומעלה את התיקון. מה שלא ברור לו מסומן "הצוות בודק".
          </p>
        </div>
        <div className="adm-page__actions">
          <button type="button" className="btn btn--ghost btn--sm" onClick={load}>
            <Icon name="refresh" size={15} /> רענון
          </button>
        </div>
      </header>

      <div className="adm-tabs" role="tablist" aria-label="סינון תקלות">
        {SHOWS.map((s) => (
          <button key={s.id} type="button" role="tab" className="adm-tab" aria-selected={show === s.id} onClick={() => setShow(s.id)}>
            {s.label}
            {s.id === 'open' && counts.open + counts.needsHuman > 0 && <span className="adm-tab__count">{counts.open + counts.needsHuman}</span>}
          </button>
        ))}
      </div>

      {error && <div className="alert alert--error">{error}</div>}
      {!list && !error && <div className="cmpl__empty"><span className="spinner" /></div>}
      {list && list.length === 0 && (
        <div className="cmpl__empty">
          <Icon name="check" size={22} />
          <p>{show === 'open' ? 'אין תקלות פתוחות.' : 'אין כאן דיווחים.'}</p>
        </div>
      )}

      {list && list.length > 0 && (
        <ul className="cmpl__list">
          {list.map((c) => (
            <ComplaintCard key={c.id} complaint={c} onSaved={saved} />
          ))}
        </ul>
      )}
    </div>
  )
}

function ComplaintCard({ complaint: c, onSaved }: { complaint: Complaint; onSaved: (c: Complaint) => void }) {
  const [status, setStatus] = useState<ComplaintStatus>(c.status)
  const [note, setNote] = useState(c.note)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const dirty = status !== c.status || note.trim() !== c.note

  const save = async () => {
    setBusy(true)
    setError('')
    try {
      const res = await api<{ complaint: Complaint }>(`/admin/complaints/${c.id}`, { method: 'PATCH', body: { status, note: note.trim() } })
      onSaved(res.complaint)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  const tag = STATUS_LABEL[c.status]
  return (
    <li className="cmpl__card">
      <div className="cmpl__top">
        <span className={`chip ${tag.chip}`}>{tag.label}</span>
        <span className="cmpl__who">
          {c.side === 'customer' && c.customerId ? <Link to={`/admin/customers/${c.customerId}`}>{c.name}</Link> : c.name}
          <span className="cmpl__side">{c.side === 'admin' ? 'צוות' : 'לקוח'}</span>
        </span>
        <time className="cmpl__time">{formatShortDateTime(c.createdAt)}</time>
      </div>

      <p className="cmpl__text">{c.text}</p>

      <dl className="cmpl__meta">
        {c.path && (
          <div>
            <dt>מסך</dt>
            <dd dir="ltr">{c.path}</dd>
          </div>
        )}
        {(c.screen || c.device) && (
          <div>
            <dt>מכשיר</dt>
            <dd>
              {browserOf(c.device)}
              {c.screen && <span dir="ltr"> · {c.screen}</span>}
            </dd>
          </div>
        )}
        {c.version && (
          <div>
            <dt>גרסה</dt>
            <dd dir="ltr">{c.version}</dd>
          </div>
        )}
        {c.commit && (
          <div>
            <dt>תיקון</dt>
            <dd dir="ltr">
              <a href={REPO + c.commit} target="_blank" rel="noreferrer">
                {c.commit.slice(0, 7)}
              </a>
            </dd>
          </div>
        )}
        {c.handledBy && c.handledAt && (
          <div>
            <dt>טיפל</dt>
            <dd>
              {c.handledBy}, {formatShortDateTime(c.handledAt)}
            </dd>
          </div>
        )}
      </dl>

      <div className="cmpl__edit">
        <label>
          <span>מצב</span>
          <select value={status} onChange={(e) => setStatus(e.target.value as ComplaintStatus)}>
            {STATUS_ORDER.map((s) => (
              <option key={s} value={s}>
                {STATUS_LABEL[s].label}
              </option>
            ))}
          </select>
        </label>
        <label className="cmpl__note">
          <span>הערה{c.side === 'customer' ? ' (הלקוח רואה אותה רק כשהדיווח תוקן או נסגר)' : ''}</span>
          <AutoTextarea
            className="cmpl__note-text"
            rows={1}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            onKeyDown={(e) => onModEnter(e, () => !busy && dirty && void save())}
            maxLength={1000}
            placeholder="למשל: תיקנו את כפתור ההגשה, והוא עובד שוב"
          />
        </label>
        <button type="button" className="btn btn--primary btn--sm" onClick={() => void save()} disabled={busy || !dirty}>
          {busy ? <span className="spinner" /> : <Icon name="check" size={15} />} שמירה
        </button>
      </div>
      {error && <div className="alert alert--error">{error}</div>}
    </li>
  )
}
