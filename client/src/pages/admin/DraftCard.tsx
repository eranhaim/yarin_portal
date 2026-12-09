import { useState } from 'react'
import { Link } from 'react-router'
import { AutoTextarea } from '../../components/AutoTextarea'
import { Icon } from '../../components/Icon'
import { api, errorMessage } from '../../lib/api'
import { formatShortDateTime } from '../../lib/format'
import type { AutoDraftView } from '../../lib/types'
import { DRAFT_STATE, draftTitle } from './privacyLabels'

/**
 * One automatic message that did not go out by itself (PDF task 67). A waiting one is sent as it is, sent after an
 * edit, or dropped; the server takes each decision once, so two clicks never send twice.
 */
export function DraftCard({ draft, showCustomer = true, onDone }: { draft: AutoDraftView; showCustomer?: boolean; onDone: () => void }) {
  const [editing, setEditing] = useState(false)
  const [text, setText] = useState(draft.text)
  const [busy, setBusy] = useState<'' | 'send' | 'reject'>('')
  const [error, setError] = useState<string | null>(null)
  const state = DRAFT_STATE[draft.state]

  const run = async (what: 'send' | 'reject') => {
    setBusy(what)
    setError(null)
    try {
      if (what === 'send') await api(`/admin/privacy/drafts/${draft.id}/approve`, { body: editing ? { text: text.trim() } : {} })
      else await api(`/admin/privacy/drafts/${draft.id}/reject`, { method: 'POST' })
      onDone()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy('')
    }
  }

  return (
    <li className={`prv-draft prv-draft--${draft.state}`}>
      <div className="prv-draft__head">
        {showCustomer && (
          <Link to={`/admin/customers/${draft.customerId}#adi`} className="prv-draft__who">
            {draft.customerName || 'לקוח'}
          </Link>
        )}
        <span className="prv-draft__kind">{draftTitle(draft)}</span>
        <span className={`chip ${state.chip}`}>
          {state.label}
          {draft.edited ? ' (אחרי עריכה)' : ''}
        </span>
        <time dateTime={draft.at}>{formatShortDateTime(draft.at)}</time>
      </div>
      {editing ? (
        <AutoTextarea className="textarea" rows={5} value={text} maxLength={4000} onChange={(e) => setText(e.target.value)} aria-label="נוסח ההודעה" />
      ) : (
        <p className="prv-draft__text" dir="auto">
          {draft.text}
        </p>
      )}
      {draft.decidedBy && draft.state !== 'pending' && (
        <small className="prv-draft__by">
          {draft.decidedBy}
          {draft.decidedAt ? ` · ${formatShortDateTime(draft.decidedAt)}` : ''}
        </small>
      )}
      {error && <div className="alert alert--error">{error}</div>}
      {draft.state === 'pending' && (
        <div className="prv-draft__actions">
          <button type="button" className="btn btn--primary btn--sm" disabled={busy !== '' || (editing && !text.trim())} onClick={() => void run('send')}>
            {busy === 'send' ? <span className="spinner" /> : <Icon name="send" size={15} />} {editing ? 'שליחה אחרי עריכה' : 'שליחה'}
          </button>
          <button
            type="button"
            className="btn btn--sm"
            disabled={busy !== ''}
            onClick={() => {
              setEditing((v) => !v)
              setText(draft.text)
            }}
          >
            <Icon name={editing ? 'x' : 'edit'} size={15} /> {editing ? 'ביטול העריכה' : 'עריכה'}
          </button>
          <button type="button" className="btn btn--ghost btn--sm" disabled={busy !== ''} onClick={() => void run('reject')}>
            {busy === 'reject' ? <span className="spinner" /> : <Icon name="trash" size={15} />} דחייה
          </button>
        </div>
      )}
    </li>
  )
}
