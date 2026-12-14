import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { Icon } from '../../../../components/Icon'
import { api } from '../../../../lib/api'
import { formatDay, type CallSummary } from '../../../../lib/research'
import './research.css'

/** In a lead's card (the CRM): the sales calls that were documented for this lead, and the way to add one. */
export function LeadCalls({ leadId }: { leadId: string }) {
  const [calls, setCalls] = useState<CallSummary[] | null>(null)
  useEffect(() => {
    let alive = true
    api<{ calls: CallSummary[] }>(`/me/research/leads/${leadId}/calls`)
      .then((res) => alive && setCalls(res.calls))
      .catch(() => alive && setCalls([]))
    return () => {
      alive = false
    }
  }, [leadId])

  return (
    <aside className="rs-link rs-link--lead" aria-label="שיחות מכירה מתועדות">
      <Icon name="mic" size={20} />
      <span className="rs-link__text">
        <b>שיחות מכירה מתועדות{calls && calls.length > 0 ? ` (${calls.length})` : ''}</b>
        {calls && calls.length > 0 ? (
          <small>
            {calls.slice(0, 4).map((c, i) => (
              <span key={c.id}>
                {i > 0 && ' · '}
                <Link to={`/business/research?call=${c.id}`}>
                  {c.title} ({formatDay(c.on)})
                </Link>
              </span>
            ))}
          </small>
        ) : (
          <small>הקליטו או הדביקו תמלול של שיחת מכירה. מה שהליד אמר יעדכן את האווטאר שלכם, אחרי אישור.</small>
        )}
      </span>
      <Link className="btn btn--sm btn--ghost-light" to={`/business/research?new=sales&lead=${leadId}`}>
        <Icon name="plus" size={15} /> תיעוד שיחה
      </Link>
    </aside>
  )
}
