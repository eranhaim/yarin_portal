import { useState } from 'react'
import { Link } from 'react-router'
import { AutoTextarea } from '../../../components/AutoTextarea'
import { Icon } from '../../../components/Icon'
import { KIND_LABEL, STATUS_LABEL, type ComplaintStatus } from '../../../components/complaints/status'
import { api, errorMessage } from '../../../lib/api'
import { onModEnter } from '../../../lib/fields'
import { formatShortDateTime } from '../../../lib/format'
import type { Complaint } from './types'

// One report as the team reads it: who wrote, what kind, where (the lesson, the screen, the field), the picture of the
// screen, and the report's state with a note.

const STATUS_ORDER: ComplaintStatus[] = ['open', 'in_progress', 'needs_human', 'fixed', 'wont_fix']
const REPO = 'https://github.com/eranhaim/yarin_portal/commit/'

/** A short browser name from the user agent, for the card. */
function browserOf(ua: string) {
  if (!ua) return ''
  const phone = /iPhone|Android.+Mobile/.test(ua) ? 'טלפון' : /iPad|Android/.test(ua) ? 'טאבלט' : 'מחשב'
  const name = /Edg\//.test(ua) ? 'Edge' : /SamsungBrowser/.test(ua) ? 'Samsung' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'דפדפן'
  return `${phone}, ${name}`
}

/** The picture of the screen: a small one that opens in full. Only the team gets it. */
export function Shot({ id }: { id: string }) {
  const src = `/api/admin/complaints/${id}/shot`
  return (
    <a className="cmpl__shot" href={src} target="_blank" rel="noreferrer" title="פתיחת צילום המסך בגודל מלא">
      <img src={src} alt="צילום המסך שצורף לדיווח" loading="lazy" />
      <span>
        <Icon name="image" size={13} /> צילום מסך
      </span>
    </a>
  )
}

export function ComplaintCard({ complaint: c, onSaved, compact = false }: { complaint: Complaint; onSaved: (c: Complaint) => void; compact?: boolean }) {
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
  const kind = KIND_LABEL[c.kind]
  const waits = c.approval === 'pending' && (c.status === 'open' || c.status === 'in_progress')
  return (
    <li className={`cmpl__card${compact ? ' cmpl__card--in' : ''}`}>
      <div className="cmpl__top">
        <span className={`chip ${waits ? 'chip--warn' : tag.chip}`}>{waits ? 'ממתין לאישור' : tag.label}</span>
        <span className="cmpl__kind">
          <Icon name={kind.icon} size={14} /> {kind.label}
        </span>
        <span className="cmpl__who">
          {c.side === 'customer' && c.customerId ? <Link to={`/admin/customers/${c.customerId}`}>{c.name}</Link> : c.name}
          <span className="cmpl__side">{c.side === 'admin' ? 'צוות' : 'לקוח'}</span>
        </span>
        <time className="cmpl__time">{formatShortDateTime(c.createdAt)}</time>
      </div>

      <div className={c.hasShot ? 'cmpl__body cmpl__body--shot' : 'cmpl__body'}>
        <p className="cmpl__text">{c.text}</p>
        {c.hasShot && <Shot id={c.id} />}
      </div>

      <dl className="cmpl__meta">
        {c.lesson && (
          <div>
            <dt>שיעור</dt>
            <dd>
              {c.lesson}
              {c.chapter && <span className="cmpl__dim"> · {c.chapter}</span>}
            </dd>
          </div>
        )}
        {c.followTitle && (
          <div>
            <dt>משימה</dt>
            <dd>{c.followTitle}</dd>
          </div>
        )}
        {(c.pageTitle || c.section) && (
          <div>
            <dt>כותרת המסך</dt>
            <dd>{[c.pageTitle, c.section].filter(Boolean).join(' · ')}</dd>
          </div>
        )}
        {c.field && (
          <div>
            <dt>שדה</dt>
            <dd>{c.field}</dd>
          </div>
        )}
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
              <bdi>{browserOf(c.device)}</bdi>
              {c.screen && (
                <>
                  {' · '}
                  <bdi dir="ltr">{c.screen}</bdi>
                </>
              )}
            </dd>
          </div>
        )}
        {c.version && !compact && (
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
