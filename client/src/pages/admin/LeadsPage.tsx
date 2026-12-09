import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { AutoTextarea } from '../../components/AutoTextarea'
import { Icon } from '../../components/Icon'
import { api, errorMessage } from '../../lib/api'
import { formatDate, formatDateTime } from '../../lib/format'
import type { AdminLead, FunnelCounts, LeadFunnel, LeadOwner, LeadStatus } from '../../lib/types'
import { ReferralTabs } from './ReferralTabs'
import './referrals.css'

// "Bring a friend" (PDF task 65): the funnel from the invitation to joining and paying, who handles each friend,
// and the conversion. A friend counts for the referrer's prizes only when the team marks them as joined and paid.

const STATUS: Record<LeadStatus, string> = { new: 'חדש', contacted: 'נוצר קשר', meeting: 'נקבעה פגישה', joined: 'הצטרף ושילם', lost: 'לא רלוונטי' }
const STATUSES = Object.keys(STATUS) as LeadStatus[]
const OPEN: LeadStatus[] = ['new', 'contacted', 'meeting']
const OWNER: Record<LeadOwner, string> = { '': 'לא שויך', yarin: 'ירין', oren: 'אורן' }
const OWNERS = Object.keys(OWNER) as LeadOwner[]
const PERIODS = [
  { days: 0, label: 'הכול' },
  { days: 90, label: '90 יום' },
  { days: 30, label: '30 יום' },
] as const

type Data = { leads: AdminLead[]; funnel: LeadFunnel }
type Filter = 'open' | 'all'

const rate = (part: number, whole: number) => (whole > 0 ? `${Math.round((part / whole) * 100)}%` : '—')

export function LeadsPage({ onChange, prizes }: { onChange: () => void; prizes: number }) {
  const [days, setDays] = useState<0 | 30 | 90>(0)
  const [tick, setTick] = useState(0)
  const [state, setState] = useState<{ key: string; data: Data | null; error: string | null }>({ key: '', data: null, error: null })
  const [filter, setFilter] = useState<Filter>('open')
  const [owner, setOwner] = useState<LeadOwner | 'any'>('any')
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const key = `${days}:${tick}`
  const loading = state.key !== key

  useEffect(() => {
    let live = true
    api<Data>(`/admin/leads${days ? `?days=${days}` : ''}`)
      .then((data) => live && setState({ key, data, error: null }))
      .catch((err) => live && setState((s) => ({ key, data: s.data, error: errorMessage(err) })))
    return () => {
      live = false
    }
  }, [key, days])

  const save = async (lead: AdminLead, patch: { status?: LeadStatus; owner?: LeadOwner; adminNote?: string }) => {
    setBusy(lead.id)
    setError(null)
    try {
      const res = await api<{ lead: AdminLead }>(`/admin/leads/${lead.id}`, { method: 'PATCH', body: patch })
      setState((s) => (s.data ? { ...s, data: { ...s.data, leads: s.data.leads.map((l) => (l.id === lead.id ? res.lead : l)) } } : s))
      // The funnel and the menu count change with the status.
      if (patch.status) {
        setTick((n) => n + 1)
        onChange()
      }
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(null)
    }
  }

  const data = state.data
  const leads = data?.leads ?? []
  const byOwner = leads.filter((l) => owner === 'any' || l.owner === owner)
  const shown = byOwner.filter((l) => filter === 'all' || OPEN.includes(l.status))
  const counts = { open: byOwner.filter((l) => OPEN.includes(l.status)).length, all: byOwner.length }

  return (
    <div className="adm-page">
      <header className="adm-page__head">
        <div>
          <h1>חבר מביא חבר</h1>
          <p>כל חבר שהוזמן, מי מטפל בו ואיפה הוא במשפך. רק חבר שסומן „הצטרף ושילם” נספר לפרסים של מי שהזמין אותו.</p>
        </div>
      </header>

      <ReferralTabs prizes={prizes} />

      {(state.error || error) && (
        <div className="alert alert--error" role="alert">
          <Icon name="alert" size={18} /> {error ?? state.error}
        </div>
      )}

      {!data ? (
        !state.error && (
          <div className="page-loader">
            <span className="spinner" />
          </div>
        )
      ) : (
        <>
          <section className="ref-section" aria-labelledby="ref-funnel-title">
            <div className="ref-section__head">
              <h2 id="ref-funnel-title">המשפך</h2>
              <div className="ref-periods" role="group" aria-label="תקופה">
                {PERIODS.map((p) => (
                  <button key={p.days} type="button" className={days === p.days ? 'is-on' : ''} aria-pressed={days === p.days} onClick={() => setDays(p.days)}>
                    {p.label}
                  </button>
                ))}
              </div>
              {loading && <span className="spinner" aria-label="טוען" />}
            </div>
            <Funnel funnel={data.funnel} />
          </section>

          <div className="ref-grid">
            <section className="adm-card ref-card">
              <h3>לפי אחראי</h3>
              <OwnerTable funnel={data.funnel} />
            </section>
            <section className="adm-card ref-card">
              <h3>הלקוחות שמביאים הכי הרבה</h3>
              {data.funnel.referrers.length === 0 ? (
                <p className="ref-muted">אין הפניות בתקופה.</p>
              ) : (
                <ol className="ref-top">
                  {data.funnel.referrers.map((r) => (
                    <li key={r.id}>
                      <Link to={`/admin/customers/${r.id}`}>{r.name}</Link>
                      <span>
                        <b>{r.joined}</b> הצטרפו · {r.total} הופנו
                      </span>
                    </li>
                  ))}
                </ol>
              )}
            </section>
          </div>

          <section className="ref-section" aria-labelledby="ref-list-title">
            <div className="ref-section__head">
              <h2 id="ref-list-title">החברים</h2>
              <select className="select ref-owner-filter" aria-label="סינון לפי אחראי" value={owner} onChange={(e) => setOwner(e.target.value as LeadOwner | 'any')}>
                <option value="any">כל האחראים</option>
                {OWNERS.map((o) => (
                  <option key={o || 'none'} value={o}>
                    {OWNER[o]}
                  </option>
                ))}
              </select>
            </div>
            <div className="adm-tabs" role="tablist" aria-label="סינון חברים">
              {(['open', 'all'] as const).map((f) => (
                <button key={f} type="button" role="tab" aria-selected={filter === f} className="adm-tab" onClick={() => setFilter(f)}>
                  {f === 'open' ? 'בטיפול' : 'כולם'}
                  {counts[f] > 0 && <span className="adm-tab__count">{counts[f]}</span>}
                </button>
              ))}
            </div>

            {shown.length === 0 ? (
              <div className="adm-empty">
                <span className="adm-empty__icon">
                  <Icon name="users" size={30} />
                </span>
                <h2>{filter === 'open' ? 'אין חברים שמחכים לטיפול' : 'עדיין אין הזמנות'}</h2>
                <p>כל לקוח מקבל קישור אישי בעמוד הפרסים. חבר שנרשם דרכו מופיע כאן.</p>
              </div>
            ) : (
              <ul className="adm-leads">
                {shown.map((lead) => (
                  <LeadRow key={lead.id} lead={lead} busy={busy === lead.id} onSave={(patch) => void save(lead, patch)} />
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </div>
  )
}

/** The four steps as bars from the total. The text stays in the text colors; the bars carry the size. */
function Funnel({ funnel }: { funnel: LeadFunnel }) {
  const steps: { key: keyof FunnelCounts; label: string }[] = [
    { key: 'total', label: 'הפניות חדשות' },
    { key: 'contacted', label: 'נוצר קשר' },
    { key: 'meeting', label: 'נקבעה פגישה' },
    { key: 'joined', label: 'הצטרפו ושילמו' },
  ]
  return (
    <div className="ref-funnel">
      <div className="ref-tiles">
        <div className="ref-tile">
          <span>הפניות</span>
          <b>{funnel.total}</b>
          <small>{funnel.days ? `ב-${funnel.days} הימים האחרונים` : 'מאז ההתחלה'}</small>
        </div>
        <div className="ref-tile">
          <span>הצטרפו ושילמו</span>
          <b>{funnel.joined}</b>
          <small>המרה {rate(funnel.joined, funnel.total)}</small>
        </div>
        <div className="ref-tile">
          <span>בטיפול</span>
          <b>{funnel.total - funnel.joined - funnel.lost}</b>
          <small>{funnel.lost} לא רלוונטיים</small>
        </div>
      </div>
      <ol className="ref-steps">
        {steps.map((step, i) => {
          const value = funnel[step.key]
          const prev = i > 0 ? funnel[steps[i - 1]!.key] : null
          return (
            <li key={step.key}>
              <span className="ref-steps__label">{step.label}</span>
              <span className="ref-steps__track" aria-hidden="true">
                <i style={{ width: funnel.total ? `${Math.max(value > 0 ? 2 : 0, (value / funnel.total) * 100)}%` : 0 }} />
              </span>
              <span className="ref-steps__value">
                <b>{value}</b>
                {prev !== null && <small>{rate(value, prev)} מהשלב הקודם</small>}
              </span>
            </li>
          )
        })}
      </ol>
    </div>
  )
}

function OwnerTable({ funnel }: { funnel: LeadFunnel }) {
  return (
    <div className="table-scroll">
      <table className="ref-table">
        <thead>
          <tr>
            <th scope="col">אחראי</th>
            <th scope="col">הפניות</th>
            <th scope="col">קשר</th>
            <th scope="col">פגישה</th>
            <th scope="col">הצטרפו</th>
            <th scope="col">המרה</th>
          </tr>
        </thead>
        <tbody>
          {funnel.owners.map((o) => (
            <tr key={o.owner || 'none'}>
              <th scope="row">{OWNER[o.owner]}</th>
              <td>{o.total}</td>
              <td>{o.contacted}</td>
              <td>{o.meeting}</td>
              <td>{o.joined}</td>
              <td>{rate(o.joined, o.total)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function LeadRow({ lead, busy, onSave }: { lead: AdminLead; busy: boolean; onSave: (patch: { status?: LeadStatus; owner?: LeadOwner; adminNote?: string }) => void }) {
  const [note, setNote] = useState<string | null>(null)
  const steps = [
    { label: 'קשר', at: lead.steps.contacted },
    { label: 'פגישה', at: lead.steps.meeting },
    { label: 'הצטרף', at: lead.steps.joined },
    { label: 'נסגר', at: lead.steps.lost },
  ].filter((s) => s.at)
  return (
    <li className={`adm-leads__item ref-lead adm-leads__item--${lead.status}`}>
      <div className="adm-leads__who">
        <strong>{lead.name}</strong>
        <span>
          {lead.phone && (
            <a href={`tel:${lead.phone.replace(/[^\d+]/g, '')}`} className="ltr">
              {lead.phone}
            </a>
          )}
          {lead.email && (
            <a href={`mailto:${lead.email}`} className="ltr">
              {lead.email}
            </a>
          )}
        </span>
        {lead.note && <span className="adm-leads__note">„{lead.note}”</span>}
        {steps.length > 0 && (
          <span className="ref-lead__steps">
            {steps.map((s) => (
              <small key={s.label}>
                {s.label} {formatDate(s.at)}
              </small>
            ))}
          </span>
        )}
      </div>
      <div className="adm-leads__from">
        <small>הוזמן/ה ע״י</small>
        <Link to={`/admin/customers/${lead.referrer.id}`}>{lead.referrer.name}</Link>
        <small>{formatDateTime(lead.createdAt)}</small>
      </div>
      <div className="ref-lead__controls">
        <label>
          <span>שלב</span>
          <select className="select" aria-label={`השלב של ${lead.name}`} value={lead.status} disabled={busy} onChange={(e) => onSave({ status: e.target.value as LeadStatus })}>
            {STATUSES.map((s) => (
              <option key={s} value={s}>
                {STATUS[s]}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span>אחראי</span>
          <select className="select" aria-label={`האחראי על ${lead.name}`} value={lead.owner} disabled={busy} onChange={(e) => onSave({ owner: e.target.value as LeadOwner })}>
            {OWNERS.map((o) => (
              <option key={o || 'none'} value={o}>
                {OWNER[o]}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="ref-lead__note">
        {note === null ? (
          <>
            {lead.adminNote && <p>{lead.adminNote}</p>}
            <button type="button" className="adm-link-btn" onClick={() => setNote(lead.adminNote)}>
              <Icon name="edit" size={14} /> {lead.adminNote ? 'עריכת ההערה' : 'הערת צוות'}
            </button>
          </>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault()
              onSave({ adminNote: note })
              setNote(null)
            }}
          >
            <AutoTextarea className="textarea" rows={2} maxLength={2000} value={note} aria-label={`הערת צוות על ${lead.name}`} onChange={(e) => setNote(e.target.value)} autoFocus />
            <span>
              <button type="submit" className="btn btn--primary btn--sm" disabled={busy}>
                שמירה
              </button>
              <button type="button" className="btn btn--ghost btn--sm" onClick={() => setNote(null)}>
                ביטול
              </button>
            </span>
          </form>
        )}
      </div>
    </li>
  )
}
