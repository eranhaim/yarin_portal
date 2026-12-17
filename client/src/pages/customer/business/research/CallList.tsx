import { useMemo, useState } from 'react'
import { Icon } from '../../../../components/Icon'
import { formatDay, formatLength, KIND_LABELS, WHO_LABELS, type CallKind, type CallSummary, type ResearchHome } from '../../../../lib/research'
import { ReadingQuota } from './ReadingQuota'

// The research and sales calls of the customer. A row shows where the call stands: being written down, waiting with
// findings to approve, or already part of the avatar.

type Filter = 'all' | CallKind

export function CallList({ home, onOpen, onNew }: { home: ResearchHome; onOpen: (id: string) => void; onNew: (kind: CallKind) => void }) {
  const [filter, setFilter] = useState<Filter>('all')
  const counts = useMemo(() => ({ all: home.calls.length, research: home.calls.filter((c) => c.kind === 'research').length, sales: home.calls.filter((c) => c.kind === 'sales').length }), [home.calls])
  const shown = filter === 'all' ? home.calls : home.calls.filter((c) => c.kind === filter)
  const leadName = useMemo(() => new Map(home.leads.map((l) => [l.id, l.name])), [home.leads])

  if (home.calls.length === 0) {
    return (
      <section className="panel">
        <div className="crm-empty rs-empty">
          {/* People press the microphone: it opens a new call, ready to record. */}
          <button type="button" className="rs-empty__mic" onClick={() => onNew('research')} aria-label="הקלטת שיחת מחקר">
            <Icon name="mic" size={30} />
          </button>
          <b>עוד אין שיחות</b>
          <p>
            {home.recording
              ? 'הקליטו שיחה כאן, העלו הקלטה קיימת או הדביקו תמלול. המערכת תעזור לכם למצוא בה כאבים, רצונות, התנגדויות וציטוטים אמיתיים, ואתם תחליטו מה נכנס לאווטאר.'
              : 'הדביקו תמלול או סיכום מפורט של שיחה. המערכת תעזור לכם למצוא בה כאבים, רצונות, התנגדויות וציטוטים אמיתיים, ואתם תחליטו מה נכנס לאווטאר.'}
          </p>
          <div className="rs-empty__actions">
            <button type="button" className="btn btn--game" onClick={() => onNew('research')}>
              <Icon name="plus" size={16} /> שיחת מחקר
            </button>
            <button type="button" className="btn btn--ghost-light" onClick={() => onNew('sales')}>
              <Icon name="plus" size={16} /> שיחת מכירה
            </button>
          </div>
        </div>
      </section>
    )
  }

  return (
    <>
      <ReadingQuota usage={home.usage} ai={home.ai} />
      <section className="panel rs-calls" aria-label="השיחות שלכם">
        <div className="rs-calls__bar">
          <div className="crm-filters rs-calls__filters" role="group" aria-label="סוג השיחה">
            {(['all', 'research', 'sales'] as const).map((f) => (
              <button key={f} type="button" className={`crm-filter${filter === f ? ' is-on' : ''}`} aria-pressed={filter === f} onClick={() => setFilter(f)}>
                {f === 'all' ? 'הכול' : f === 'research' ? 'שיחות מחקר' : 'שיחות מכירה'}
                <span>{counts[f]}</span>
              </button>
            ))}
          </div>
          <div className="rs-calls__new">
            <button type="button" className="btn btn--sm btn--ghost-light" onClick={() => onNew('research')}>
              <Icon name="plus" size={15} /> שיחת מחקר
            </button>
            <button type="button" className="btn btn--sm btn--ghost-light" onClick={() => onNew('sales')}>
              <Icon name="plus" size={15} /> שיחת מכירה
            </button>
          </div>
        </div>
        {shown.length === 0 ? (
          <p className="crm-nothing">אין שיחות מהסוג הזה עדיין.</p>
        ) : (
          <ul className="rs-calls__list">
            {shown.map((c) => (
              <li key={c.id}>
                <button type="button" className="rs-call" onClick={() => onOpen(c.id)}>
                  <span className={`rs-call__kind rs-call__kind--${c.kind}`}>
                    <Icon name={c.kind === 'sales' ? 'briefcase' : 'search'} size={16} />
                  </span>
                  <span className="rs-call__main">
                    <strong>{c.title}</strong>
                    <small>
                      {KIND_LABELS[c.kind]} · {formatDay(c.on)}
                      {c.kind === 'research' && c.who && ` · ${WHO_LABELS[c.who]}`}
                      {c.leadId && leadName.has(c.leadId) && ` · ליד: ${leadName.get(c.leadId)}`}
                      {c.seconds > 0 && ` · ${formatLength(c.seconds)}`}
                    </small>
                  </span>
                  <CallChips call={c} />
                  <Icon name="chevronLeft" size={16} />
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  )
}

export function CallChips({ call: c }: { call: CallSummary }) {
  return (
    <span className="rs-call__chips">
      {c.status === 'listening' && (
        <span className="rs-chip rs-chip--busy">
          <span className="spinner" /> מתמלל{c.progress > 0 && c.progress < 1 ? ` ${Math.round(c.progress * 100)}%` : '…'}
        </span>
      )}
      {c.status === 'failed' && (
        <span className="rs-chip rs-chip--bad">
          <Icon name="alert" size={12} /> התמלול נכשל
        </span>
      )}
      {c.analysis === 'running' && (
        <span className="rs-chip rs-chip--busy">
          <span className="spinner" /> בניתוח
        </span>
      )}
      {c.proposed > 0 && <span className="rs-chip rs-chip--wait">{c.proposed === 1 ? 'ממצא אחד מחכה לאישור' : `${c.proposed} ממצאים מחכים לאישור`}</span>}
      {c.added > 0 && (
        <span className="rs-chip rs-chip--ok">
          <Icon name="check" size={12} /> {c.added} באווטאר
        </span>
      )}
      {c.status === 'ready' && c.analysis === 'none' && c.proposed === 0 && c.added === 0 && <span className="rs-chip">עוד לא נותחה</span>}
    </span>
  )
}
