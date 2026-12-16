import { useState } from 'react'
import { Icon } from '../../../components/Icon'
import type { CoachReviewView, ImproveField } from '../../../lib/coachReview'
import { formatShortDateTime } from '../../../lib/format'

// "שיפור עבודה באמצעות AI" (Yarin, 17 Dec). The AI reads all the customer's data and proposes, per field: keep, add,
// replace, or ask for a missing fact. The coach sees the original, the improved answer (editable) and the note to the
// customer, and approves each change, or all the suitable ones at once. Nothing reaches the customer without approval.

type Act = (name: string, tail: string, body?: unknown, resetForm?: boolean) => Promise<void>

const ACTION: Record<ImproveField['action'], { label: string; chip: string }> = {
  keep: { label: 'להשאיר', chip: 'chip--success' },
  add: { label: 'להוסיף', chip: 'chip--brand' },
  replace: { label: 'להחליף', chip: 'chip--warn' },
  ask: { label: 'נדרש מידע', chip: 'chip--danger' },
}

export function ImproveCard({ review, locked, busy, act }: { review: CoachReviewView; locked: boolean; busy: string; act: Act }) {
  const improve = review.improve
  const [texts, setTexts] = useState<Record<string, string>>({})
  const [showKept, setShowKept] = useState(false)
  if (locked && !improve) return null

  const decide = (op: 'apply' | 'reject' | 'undo', fieldIds: string[]) => {
    const edited = Object.fromEntries(fieldIds.filter((id) => texts[id] !== undefined).map((id) => [id, texts[id]]))
    return act(`improve-${op}-${fieldIds.join(',')}`, '/improve/decide', { op, fieldIds, texts: op === 'apply' && Object.keys(edited).length ? edited : undefined })
  }
  const changes = improve?.fields.filter((f) => f.action !== 'keep') ?? []
  const kept = improve?.fields.filter((f) => f.action === 'keep') ?? []
  const suitable = changes.filter((f) => f.state === 'open' && (f.action === 'add' || f.action === 'replace'))

  return (
    <section className="rc__card rc-improve" aria-label="שיפור עבודה באמצעות AI">
      <h2>
        <Icon name="sparkles" size={18} /> שיפור עבודה באמצעות AI
      </h2>
      {!improve ? (
        <p className="adm-muted">ה-AI קורא את כל מה שידוע על הלקוח (שיעורים, פגישות, שיחות מחקר, נתונים) ומציע לכל שדה: להשאיר, להוסיף, להחליף או לשאול.</p>
      ) : (
        <>
          <p className="rc-improve__summary">{improve.summary}</p>
          {improve.stage && (
            <p className="adm-muted">
              <Icon name="gauge" size={14} /> {improve.stage}
            </p>
          )}
          <p className="adm-muted">
            {changes.length ? `${changes.length} שדות לשינוי · ${kept.length} להשאיר` : 'אין שדות לשינוי'}
            {improve.at && ` · ${formatShortDateTime(improve.at)}`}
          </p>
        </>
      )}

      {!locked && (
        <div className="rc__row">
          <button type="button" className={`btn ${improve ? 'btn--soft' : 'btn--primary'}`} disabled={Boolean(busy)} onClick={() => void act('improve', '/improve')}>
            <Icon name="sparkles" size={16} /> {busy === 'improve' ? 'קורא את כל המידע… (2–3 דקות)' : improve ? 'לנתח שוב' : 'שיפור עבודה באמצעות AI'}
          </button>
          {suitable.length > 1 && (
            <button type="button" className="btn btn--primary" disabled={Boolean(busy)} onClick={() => void decide('apply', suitable.map((f) => f.fieldId))}>
              <Icon name="check" size={16} /> לאשר את כל המתאימים ({suitable.length})
            </button>
          )}
        </div>
      )}

      {changes.map((f) => (
        <ImproveItem key={f.fieldId} f={f} locked={locked} busy={busy} text={texts[f.fieldId]} onText={(t) => setTexts({ ...texts, [f.fieldId]: t })} decide={decide} />
      ))}

      {kept.length > 0 && (
        <details className="rc-improve__kept" open={showKept} onToggle={(e) => setShowKept((e.target as HTMLDetailsElement).open)}>
          <summary>להשאיר כמו שזה ({kept.length})</summary>
          <ul>
            {kept.map((f) => (
              <li key={f.fieldId}>{f.label}</li>
            ))}
          </ul>
        </details>
      )}
    </section>
  )
}

function ImproveItem({ f, locked, busy, text, onText, decide }: { f: ImproveField; locked: boolean; busy: string; text: string | undefined; onText: (t: string) => void; decide: (op: 'apply' | 'reject' | 'undo', ids: string[]) => Promise<void> }) {
  const [copied, setCopied] = useState(false)
  const open = f.state === 'open' && !locked
  const value = text ?? f.text
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1500)
    } catch {
      setCopied(false)
    }
  }
  return (
    <article className={`rc-improve__item is-${f.state}`}>
      <p className="rc-improve__head">
        <strong>{f.label}</strong>
        <span className={`chip ${ACTION[f.action].chip}`}>{ACTION[f.action].label}</span>
        {f.state === 'applied' && <span className="chip chip--success">{f.action === 'ask' ? 'השאלה תישלח' : 'אושר'} · {f.by}</span>}
        {f.state === 'rejected' && <span className="chip">נדחה</span>}
      </p>

      <div className="rc-improve__box">
        <p className="rc-improve__title">התשובה המקורית</p>
        <p className="rc__answer">{f.before || <span className="adm-muted">אין תשובה</span>}</p>
      </div>

      {f.action === 'ask' ? (
        <div className="rc-improve__box is-ask">
          <p className="rc-improve__title">השאלה ללקוח</p>
          <p className="rc__answer">{f.question}</p>
        </div>
      ) : (
        <div className="rc-improve__box is-new">
          <p className="rc-improve__title">
            תשובה משופרת {open && f.editable && <span className="chip">ניתן לעריכה לפני אישור</span>}
          </p>
          {open && f.editable ? <textarea className="textarea" rows={Math.min(12, Math.max(3, Math.ceil(value.length / 70)))} maxLength={6000} value={value} onChange={(e) => onText(e.target.value)} /> : <p className="rc__answer">{value}</p>}
          {f.sources.length > 0 && <p className="adm-muted rc-improve__sources">מקורות: {f.sources.join(' · ')}</p>}
        </div>
      )}

      {f.note && (
        <div className="rc-improve__box is-note">
          <p className="rc-improve__title">הערה אישית ללקוח</p>
          <p className="rc__answer">{f.note}</p>
        </div>
      )}

      <div className="rc__row">
        {open && (
          <>
            <button type="button" className="btn btn--sm btn--primary" disabled={Boolean(busy) || (f.action !== 'ask' && !value.trim())} onClick={() => void decide('apply', [f.fieldId])}>
              <Icon name="check" size={14} /> {f.action === 'ask' ? 'לשלוח את השאלה' : 'לאשר לשדה'}
            </button>
            <button type="button" className="btn btn--sm btn--ghost" disabled={Boolean(busy)} onClick={() => void decide('reject', [f.fieldId])}>
              <Icon name="x" size={14} /> לדחות
            </button>
          </>
        )}
        {f.action !== 'ask' && (
          <button type="button" className="btn btn--sm btn--ghost" onClick={() => void copy()}>
            <Icon name="copy" size={14} /> {copied ? 'הועתק' : 'העתק תשובה'}
          </button>
        )}
        {!locked && f.state !== 'open' && (
          <button type="button" className="btn btn--sm btn--ghost" disabled={Boolean(busy)} onClick={() => void decide('undo', [f.fieldId])}>
            <Icon name="refresh" size={14} /> לבטל
          </button>
        )}
      </div>
    </article>
  )
}
