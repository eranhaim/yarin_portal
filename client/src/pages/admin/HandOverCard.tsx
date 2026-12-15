import { useState } from 'react'
import { Icon } from '../../components/Icon'
import { formatDateTime } from '../../lib/format'
import type { HandOver } from '../../lib/types'

const RESULT: Record<string, string> = { fix: 'נדרש תיקון', recommend: 'אושר עם המלצה', approved: 'אושר' }

/**
 * The package of a work that the system could not unblock (Yarin, 15 Dec): why the customer is stuck and the
 * recommended solution on top; the latest answers and the fix history behind one click.
 */
export function HandOverCard({ handOver }: { handOver: HandOver }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="alert alert--info handover">
      <div className="handover__head">
        <Icon name="users" size={17} />
        <strong>
          הועבר להחלטה מקצועית{handOver.coach ? ` של ${handOver.coach}` : ''} · {handOver.rounds} סבבים · {formatDateTime(handOver.at)}
        </strong>
      </div>
      {handOver.why && <p>למה הלקוח תקוע: {handOver.why}</p>}
      {handOver.recommend && (
        <p>
          <strong>הפתרון המומלץ:</strong> {handOver.recommend}
        </p>
      )}
      {handOver.message && <p>הלקוח כתב: „{handOver.message}”</p>}
      {(handOver.answers.length > 0 || handOver.history.length > 0) && (
        <button type="button" className="btn btn--ghost btn--sm" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
          {open ? 'הסתרת החבילה' : 'התשובה האחרונה והיסטוריית התיקונים'}
        </button>
      )}
      {open && (
        <div className="handover__more">
          {handOver.answers.map((a) => (
            <div key={a.fieldId || a.point} className="handover__answer">
              <strong>{a.label || 'העבודה כולה'}</strong>
              <small>מה נשאר פתוח: {a.point}</small>
              <p>{a.answer || '(ריק)'}</p>
            </div>
          ))}
          {handOver.history.length > 0 && (
            <ol className="handover__history">
              {handOver.history.map((h) => (
                <li key={`${h.attempt}-${h.at ?? ''}`}>
                  גרסה {h.attempt}: {RESULT[h.result] ?? h.result}
                  {h.points.length > 0 && ` · ${h.points.join(' | ')}`}
                </li>
              ))}
            </ol>
          )}
        </div>
      )}
    </div>
  )
}
