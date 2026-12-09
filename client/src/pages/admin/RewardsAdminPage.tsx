import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { AutoTextarea } from '../../components/AutoTextarea'
import { Icon } from '../../components/Icon'
import { api, ApiError, errorMessage } from '../../lib/api'
import { formatDate } from '../../lib/format'
import { formatShekels, PRIZE_CATEGORY_LABEL } from '../../lib/game'
import type { PrizeBoard, PrizeCategory, PrizeClaim, PrizeCondition, PrizeItem, PrizeRecord, PrizeState } from '../../lib/types'
import { ReferralTabs } from './ReferralTabs'
import './referrals.css'

// Prizes (PDF task 65): the team approves each prize before it is given, then marks the delivery.
// A prize opens only from checked facts: friends marked "joined and paid", and revenue that the team verified.
// Yarin edits the catalog here: the prizes, their conditions, and which need an approval.

type Action = 'approve' | 'reject' | 'deliver' | 'reset'

const STATE: Record<Exclude<PrizeState, 'locked'>, { label: string; tone: string }> = {
  pending: { label: 'מחכה לאישור', tone: 'warn' },
  approved: { label: 'אושר', tone: 'brand' },
  delivered: { label: 'נמסר', tone: 'success' },
  rejected: { label: 'נדחה', tone: 'danger' },
}

const CONDITION: Record<PrizeCondition['type'], { label: string; unit: string; min: number; max: number; start: number }> = {
  referrals: { label: 'חברים שהצטרפו ושילמו', unit: 'חברים', min: 1, max: 100, start: 1 },
  revenue: { label: 'הכנסה חודשית מאומתת', unit: '₪', min: 1000, max: 10_000_000, start: 10_000 },
  levels: { label: 'שלבים שהושלמו', unit: 'שלבים', min: 1, max: 50, start: 1 },
  allTasks: { label: 'כל המשימות בתוכנית', unit: '', min: 0, max: 0, start: 0 },
}
const CONDITION_TYPES = Object.keys(CONDITION) as PrizeCondition['type'][]
const CATEGORIES = Object.keys(PRIZE_CATEGORY_LABEL) as PrizeCategory[]

const joinConditions = (list: string[], match: 'any' | 'all') => list.join(match === 'all' ? ' וגם ' : ' או ')

export function RewardsAdminPage({ onChange, prizes }: { onChange: () => void; prizes: number }) {
  const [params, setParams] = useSearchParams()
  const tab = params.get('tab') === 'catalog' ? 'catalog' : 'claims'
  return (
    <div className="adm-page">
      <header className="adm-page__head">
        <div>
          <h1>פרסים</h1>
          <p>פרס נפתח רק מנתונים שנבדקו: חברים שסומנו „הצטרף ושילם” והכנסה שאומתה בדוח השירות. הצוות מאשר כל פרס לפני שהוא ניתן.</p>
        </div>
      </header>

      <ReferralTabs prizes={prizes} />

      <div className="ref-switch" role="tablist" aria-label="תצוגה">
        <button type="button" role="tab" aria-selected={tab === 'claims'} className={tab === 'claims' ? 'is-on' : ''} onClick={() => setParams({})}>
          <Icon name="check" size={16} /> אישורים ומסירה
        </button>
        <button type="button" role="tab" aria-selected={tab === 'catalog'} className={tab === 'catalog' ? 'is-on' : ''} onClick={() => setParams({ tab: 'catalog' })}>
          <Icon name="edit" size={16} /> קטלוג הפרסים
        </button>
      </div>

      {tab === 'claims' ? <ClaimsView onChange={onChange} /> : <CatalogEditor />}
    </div>
  )
}

// ---------- Approvals and delivery ----------

function ClaimsView({ onChange }: { onChange: () => void }) {
  const [tick, setTick] = useState(0)
  const [state, setState] = useState<{ key: number; data: PrizeBoard | null; error: string | null }>({ key: -1, data: null, error: null })
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const loading = state.key !== tick

  useEffect(() => {
    let live = true
    api<PrizeBoard>('/admin/rewards/claims')
      .then((data) => live && setState({ key: tick, data, error: null }))
      .catch((err) => live && setState((s) => ({ key: tick, data: s.data, error: errorMessage(err) })))
    return () => {
      live = false
    }
  }, [tick])

  const act = async (claim: { customer: { id: string }; key: string }, action: Action, reason?: string) => {
    const id = `${claim.customer.id}:${claim.key}`
    setBusy(id)
    setError(null)
    try {
      await api(`/admin/rewards/claims/${claim.customer.id}/${claim.key}`, { method: 'POST', body: { action, ...(reason ? { reason } : {}) } })
      setTick((n) => n + 1)
      onChange()
      return true
    } catch (err) {
      setError(errorMessage(err))
      return false
    } finally {
      setBusy(null)
    }
  }

  const data = state.data
  if (!data) {
    return state.error ? (
      <div className="alert alert--error" role="alert">
        <Icon name="alert" size={18} /> {state.error}
      </div>
    ) : (
      <div className="page-loader">
        <span className="spinner" />
      </div>
    )
  }

  const toDeliver = data.approved.filter((c) => c.needsDelivery)
  const delivered = data.done.filter((c) => c.state === 'delivered')
  const isBusy = (c: { customer: { id: string }; key: string }) => busy === `${c.customer.id}:${c.key}`

  return (
    <>
      {(state.error || error) && (
        <div className="alert alert--error" role="alert">
          <Icon name="alert" size={18} /> {error ?? state.error}
        </div>
      )}

      <div className="ref-tiles ref-tiles--four">
        <a className="ref-tile" href="#ref-pending">
          <span>מחכים לאישור</span>
          <b>{data.pending.length}</b>
          <small>הלקוח עומד בתנאים</small>
        </a>
        <a className="ref-tile" href="#ref-approved">
          <span>אושרו ומחכים למסירה</span>
          <b>{toDeliver.length}</b>
          <small>{data.approved.length - toDeliver.length} דיגיטליים נמסרו בקישור</small>
        </a>
        <a className="ref-tile" href="#ref-history">
          <span>נמסרו</span>
          <b>{delivered.length}</b>
          <small>{data.done.length - delivered.length} נדחו</small>
        </a>
        <a className="ref-tile" href="#ref-verify">
          <span>הכנסה לאימות</span>
          <b>{data.toVerify.length}</b>
          <small>פרס ייפתח אחרי בדיקה</small>
        </a>
        {loading && <span className="spinner ref-tiles__spin" aria-label="טוען" />}
      </div>

      <section className="ref-section" id="ref-pending" aria-labelledby="ref-pending-title">
        <div className="ref-section__head">
          <h2 id="ref-pending-title">מחכים לאישור</h2>
        </div>
        {data.pending.length === 0 ? (
          <p className="ref-muted">אין פרסים שמחכים לאישור.</p>
        ) : (
          <ul className="ref-claims">
            {data.pending.map((c) => (
              <ClaimRow key={`${c.customer.id}:${c.key}`} claim={c} busy={isBusy(c)} onAct={(a, r) => act(c, a, r)} actions={c.needsDelivery ? ['approve', 'deliver', 'reject'] : ['approve', 'reject']} />
            ))}
          </ul>
        )}
      </section>

      <section className="ref-section" id="ref-approved" aria-labelledby="ref-approved-title">
        <div className="ref-section__head">
          <h2 id="ref-approved-title">אושרו</h2>
        </div>
        {data.approved.length === 0 ? (
          <p className="ref-muted">אין פרסים מאושרים שמחכים למסירה.</p>
        ) : (
          <ul className="ref-claims">
            {data.approved.map((c) => (
              <ClaimRow
                key={`${c.customer.id}:${c.key}`}
                claim={c}
                busy={isBusy(c)}
                onAct={(a, r) => act(c, a, r)}
                actions={[...(c.needsDelivery ? (['deliver'] as const) : []), 'reject', ...(c.record ? (['reset'] as const) : [])]}
              />
            ))}
          </ul>
        )}
      </section>

      <section className="ref-section" id="ref-verify" aria-labelledby="ref-verify-title">
        <div className="ref-section__head">
          <h2 id="ref-verify-title">הכנסה שמחכה לאימות</h2>
        </div>
        <p className="ref-muted">הלקוחות האלה דיווחו על הכנסה שפותחת פרס, אבל הדוח עוד לא אומת. בדקו את הדוח בעמוד המדדים, ואז הפרס יעבור לאישור.</p>
        {data.toVerify.length > 0 && (
          <ul className="ref-verify">
            {data.toVerify.map((v) => (
              <li key={`${v.customer.id}:${v.key}`}>
                <Link to={`/admin/customers/${v.customer.id}`}>{v.customer.name}</Link>
                <span>{v.title}</span>
                <span>
                  דווח <b>{formatShekels(v.reported)}</b> · מאומת {formatShekels(v.verified)}
                </span>
                <Link className="btn btn--ghost btn--sm" to={`/admin/quality?customer=${v.customer.id}&days=365`}>
                  <Icon name="check" size={15} /> לאימות הדוח
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="ref-section" id="ref-history" aria-labelledby="ref-history-title">
        <div className="ref-section__head">
          <h2 id="ref-history-title">היסטוריה</h2>
        </div>
        {data.done.length === 0 && data.orphans.length === 0 ? (
          <p className="ref-muted">עוד לא נמסרו או נדחו פרסים.</p>
        ) : (
          <ul className="ref-claims ref-claims--done">
            {data.done.map((c) => (
              <ClaimRow key={`${c.customer.id}:${c.key}`} claim={c} busy={isBusy(c)} onAct={(a, r) => act(c, a, r)} actions={['reset']} />
            ))}
            {data.orphans.map((o) => (
              <li key={`${o.customer.id}:${o.key}`} className="ref-claim">
                <div className="ref-claim__main">
                  <span className="ref-claim__title">
                    <strong>{o.title}</strong>
                    <span className="chip">הוסר מהקטלוג</span>
                  </span>
                  <Link to={`/admin/customers/${o.customer.id}`}>{o.customer.name}</Link>
                  <RecordLine record={o.record} />
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  )
}

const ACTION_LABEL: Record<Action, { label: string; icon: 'check' | 'trophy' | 'x' | 'refresh'; cls: string }> = {
  approve: { label: 'אישור', icon: 'check', cls: 'btn--primary' },
  deliver: { label: 'נמסר', icon: 'trophy', cls: 'btn--ghost' },
  reject: { label: 'דחייה', icon: 'x', cls: 'btn--ghost' },
  reset: { label: 'ביטול ההחלטה', icon: 'refresh', cls: 'btn--ghost' },
}

function ClaimRow({
  claim,
  busy,
  actions,
  onAct,
}: {
  claim: PrizeClaim
  busy: boolean
  actions: readonly Action[]
  onAct: (action: Action, reason?: string) => Promise<boolean>
}) {
  const [reason, setReason] = useState<string | null>(null)
  const chip = claim.state === 'locked' ? null : STATE[claim.state]
  const { facts } = claim
  const run = (action: Action) => {
    if (action === 'reject') return setReason('')
    if (action === 'reset' && !window.confirm(`לבטל את ההחלטה על „${claim.title}” של ${claim.customer.name}? הפרס יחזור למצב לפי הנתונים.`)) return
    if (action === 'deliver' && claim.state === 'pending' && !window.confirm(`לאשר ולסמן ש„${claim.title}” נמסר ל${claim.customer.name}?`)) return
    void onAct(action)
  }
  return (
    <li className={`ref-claim ref-claim--${claim.state}`}>
      <div className="ref-claim__main">
        <span className="ref-claim__title">
          <strong>{claim.title}</strong>
          {chip && <span className={`chip${chip.tone ? ` chip--${chip.tone}` : ''}`}>{chip.label}</span>}
          <span className="chip">{PRIZE_CATEGORY_LABEL[claim.category]}</span>
          {!claim.needsDelivery && <span className="chip">דיגיטלי</span>}
        </span>
        <Link to={`/admin/customers/${claim.customer.id}`} className="ref-claim__who">
          {claim.customer.name}
        </Link>
        <small>התנאי: {joinConditions(claim.conditions, claim.match)}</small>
        <span className="ref-claim__facts">
          <span>{facts.referrals} חברים הצטרפו</span>
          <span>
            הכנסה מאומתת {formatShekels(facts.verifiedRevenue)}
            {facts.reportedRevenue > facts.verifiedRevenue && <em> (דווח {formatShekels(facts.reportedRevenue)})</em>}
          </span>
          <span>{facts.levelsDone} שלבים</span>
        </span>
        {claim.state !== 'pending' && <RecordLine record={claim.record} />}
      </div>
      <div className="ref-claim__actions">
        {actions.map((a) => (
          <button key={a} type="button" className={`btn btn--sm ${ACTION_LABEL[a].cls}`} disabled={busy} onClick={() => run(a)}>
            <Icon name={ACTION_LABEL[a].icon} size={15} /> {a === 'deliver' && claim.state === 'pending' ? 'אישור ומסירה' : ACTION_LABEL[a].label}
          </button>
        ))}
      </div>
      {reason !== null && (
        <form
          className="ref-claim__reason"
          onSubmit={(e) => {
            e.preventDefault()
            void onAct('reject', reason.trim()).then((ok) => ok && setReason(null))
          }}
        >
          <label htmlFor={`reason-${claim.customer.id}-${claim.key}`}>הסיבה לדחייה (הלקוח יראה אותה)</label>
          <AutoTextarea
            id={`reason-${claim.customer.id}-${claim.key}`}
            className="textarea"
            rows={2}
            maxLength={400}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            autoFocus
          />
          <span>
            <button type="submit" className="btn btn--primary btn--sm" disabled={busy || reason.trim().length < 2}>
              דחיית הפרס
            </button>
            <button type="button" className="btn btn--ghost btn--sm" onClick={() => setReason(null)}>
              ביטול
            </button>
          </span>
        </form>
      )}
    </li>
  )
}

function RecordLine({ record }: { record: PrizeRecord | null }) {
  if (!record) return <small className="ref-claim__record">נפתח בלי צורך באישור</small>
  const parts: string[] = []
  if (record.approvedAt) parts.push(`אושר ${formatDate(record.approvedAt)}${record.approvedBy ? ` ע״י ${record.approvedBy}` : ''}`)
  if (record.deliveredAt) parts.push(`נמסר ${formatDate(record.deliveredAt)}${record.deliveredBy ? ` ע״י ${record.deliveredBy}` : ''}`)
  if (record.status === 'rejected' && record.rejectedAt) parts.push(`נדחה ${formatDate(record.rejectedAt)}${record.rejectedBy ? ` ע״י ${record.rejectedBy}` : ''}`)
  return (
    <small className="ref-claim__record">
      {parts.join(' · ') || formatDate(record.at)}
      {record.status === 'rejected' && record.reason && <> · „{record.reason}”</>}
    </small>
  )
}

// ---------- The catalog ----------

type CatalogData = { catalog: PrizeItem[]; used: Record<string, number> }

function CatalogEditor() {
  const [tick, setTick] = useState(0)
  const [state, setState] = useState<{ key: number; data: CatalogData | null; error: string | null }>({ key: -1, data: null, error: null })
  const [draft, setDraft] = useState<PrizeItem[]>([])
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)

  useEffect(() => {
    let live = true
    api<CatalogData>('/admin/rewards/catalog')
      .then((data) => {
        if (!live) return
        setState({ key: tick, data, error: null })
        setDraft(data.catalog)
      })
      .catch((err) => live && setState((s) => ({ key: tick, data: s.data, error: errorMessage(err) })))
    return () => {
      live = false
    }
  }, [tick])

  const data = state.data
  if (!data) {
    return state.error ? (
      <div className="alert alert--error" role="alert">
        <Icon name="alert" size={18} /> {state.error}
      </div>
    ) : (
      <div className="page-loader">
        <span className="spinner" />
      </div>
    )
  }

  const dirty = JSON.stringify(draft) !== JSON.stringify(data.catalog)
  const update = (i: number, patch: Partial<PrizeItem>) => {
    setSaved(false)
    setDraft((list) => list.map((item, j) => (j === i ? { ...item, ...patch } : item)))
  }
  const remove = (i: number) => {
    const item = draft[i]!
    const used = data.used[item.key] ?? 0
    const warning = used
      ? `ל-${used} לקוחות יש החלטה על „${item.title}”. ההחלטות יישארו בהיסטוריה, אבל הלקוחות לא יראו את הפרס. אפשר במקום זה לבטל את „מוצג ללקוחות”. להסיר בכל זאת?`
      : `להסיר את „${item.title || 'הפרס החדש'}” מהקטלוג?`
    if (!window.confirm(warning)) return
    setSaved(false)
    setDraft((list) => list.filter((_, j) => j !== i))
  }
  const add = () => {
    setSaved(false)
    setDraft((list) => [
      ...list,
      {
        key: `p-${Date.now().toString(36)}`,
        title: '',
        description: '',
        category: 'program',
        tier: 1,
        conditions: [{ type: 'levels', value: 1 }],
        match: 'any',
        approval: true,
        link: '',
        active: true,
      },
    ])
  }
  const save = async () => {
    setSaving(true)
    setError(null)
    try {
      await api('/admin/rewards/catalog', { method: 'PUT', body: { catalog: draft } })
      setSaved(true)
      setTick((n) => n + 1)
    } catch (err) {
      // Name the prize that the server refused: "catalog.2.title" is the third prize.
      const field = err instanceof ApiError ? Object.keys(err.fields ?? {})[0] : undefined
      const index = field?.match(/^catalog\.(\d+)/)?.[1]
      const name = index !== undefined ? draft[Number(index)]?.title || `פרס מספר ${Number(index) + 1}` : null
      setError(name ? `${name}: ${errorMessage(err)}` : errorMessage(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <>
      <p className="ref-muted">
        כל פרס צריך תנאי אחד לפחות. פרס פיזי או יקר צריך אישור צוות. פרס דיגיטלי עם קישור יכול להיפתח בלי אישור: הלקוח מקבל את הקישור כשהוא עומד בתנאי.
      </p>
      {error && (
        <div className="alert alert--error" role="alert">
          <Icon name="alert" size={18} /> {error}
        </div>
      )}
      <ul className="ref-catalog">
        {draft.map((item, i) => (
          <PrizeEditor key={item.key} item={item} used={data.used[item.key] ?? 0} onChange={(patch) => update(i, patch)} onRemove={draft.length > 1 ? () => remove(i) : undefined} />
        ))}
      </ul>
      <div className="ref-catalog__bar">
        <button type="button" className="btn btn--ghost" onClick={add} disabled={draft.length >= 40}>
          <Icon name="plus" size={16} /> פרס חדש
        </button>
        <span className="ref-catalog__status" role="status">
          {saved && !dirty ? 'הקטלוג נשמר. הלקוחות רואים אותו עכשיו.' : dirty ? 'יש שינויים שלא נשמרו' : ''}
        </span>
        <button type="button" className="btn btn--ghost" disabled={!dirty || saving} onClick={() => setDraft(data.catalog)}>
          ביטול השינויים
        </button>
        <button type="button" className="btn btn--primary" disabled={!dirty || saving} onClick={() => void save()}>
          {saving ? 'שומר…' : 'שמירת הקטלוג'}
        </button>
      </div>
    </>
  )
}

/** onRemove is missing for the last prize: the catalog always keeps one prize (the server refuses an empty one). */
function PrizeEditor({ item, used, onChange, onRemove }: { item: PrizeItem; used: number; onChange: (patch: Partial<PrizeItem>) => void; onRemove?: () => void }) {
  const id = `prize-${item.key}`
  const setCondition = (i: number, next: PrizeCondition) => onChange({ conditions: item.conditions.map((c, j) => (j === i ? next : c)) })
  const ofType = (type: PrizeCondition['type']): PrizeCondition => (type === 'allTasks' ? { type } : { type, value: CONDITION[type].start })
  return (
    <li className={`adm-card ref-prize${item.active ? '' : ' is-off'}`}>
      <div className="ref-prize__head">
        <span className="ref-prize__tier">דרגה {item.tier}</span>
        <strong>{item.title || 'פרס חדש'}</strong>
        {used > 0 && <span className="chip">{used} החלטות</span>}
        {!item.active && <span className="chip">מוסתר</span>}
        {onRemove && (
          <button type="button" className="adm-link-btn ref-prize__remove" onClick={onRemove}>
            <Icon name="trash" size={14} /> הסרה
          </button>
        )}
      </div>
      <div className="ref-prize__grid">
        <label className="ref-field ref-field--wide">
          <span>שם הפרס</span>
          <input className="input" id={`${id}-title`} value={item.title} maxLength={80} onChange={(e) => onChange({ title: e.target.value })} />
        </label>
        <label className="ref-field">
          <span>סוג</span>
          <select className="select" value={item.category} onChange={(e) => onChange({ category: e.target.value as PrizeCategory })}>
            {CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {PRIZE_CATEGORY_LABEL[c]}
              </option>
            ))}
          </select>
        </label>
        <label className="ref-field">
          <span>דרגה בפירמידה</span>
          <select className="select" value={item.tier} onChange={(e) => onChange({ tier: Number(e.target.value) as PrizeItem['tier'] })}>
            {[1, 2, 3, 4].map((t) => (
              <option key={t} value={t}>
                {t === 1 ? '1 (בסיס)' : t === 4 ? '4 (פסגה)' : t}
              </option>
            ))}
          </select>
        </label>
        <label className="ref-field ref-field--full">
          <span>תיאור ללקוח (לא חובה)</span>
          <AutoTextarea className="textarea" rows={2} maxLength={400} value={item.description} onChange={(e) => onChange({ description: e.target.value })} />
        </label>
      </div>

      <fieldset className="ref-conds">
        <legend>תנאים</legend>
        {item.conditions.map((c, i) => (
          <div key={i} className="ref-cond">
            <select className="select" aria-label={`סוג התנאי ${i + 1}`} value={c.type} onChange={(e) => setCondition(i, ofType(e.target.value as PrizeCondition['type']))}>
              {CONDITION_TYPES.map((t) => (
                <option key={t} value={t}>
                  {CONDITION[t].label}
                </option>
              ))}
            </select>
            {c.type !== 'allTasks' && (
              <span className="ref-cond__value">
                <input
                  className="input"
                  type="number"
                  inputMode="numeric"
                  aria-label={`הערך של התנאי ${i + 1}`}
                  min={CONDITION[c.type].min}
                  max={CONDITION[c.type].max}
                  step={c.type === 'revenue' ? 1000 : 1}
                  value={c.value}
                  onChange={(e) => setCondition(i, { type: c.type, value: Math.round(Number(e.target.value) || 0) })}
                />
                <small>{CONDITION[c.type].unit}</small>
              </span>
            )}
            {item.conditions.length > 1 && (
              <button type="button" className="adm-link-btn" aria-label={`הסרת התנאי ${i + 1}`} onClick={() => onChange({ conditions: item.conditions.filter((_, j) => j !== i) })}>
                <Icon name="x" size={14} />
              </button>
            )}
          </div>
        ))}
        <div className="ref-conds__foot">
          {item.conditions.length < 4 && (
            <button type="button" className="adm-link-btn" onClick={() => onChange({ conditions: [...item.conditions, ofType('referrals')] })}>
              <Icon name="plus" size={14} /> עוד תנאי
            </button>
          )}
          {item.conditions.length > 1 && (
            <select className="select" aria-label="איך התנאים מתחברים" value={item.match} onChange={(e) => onChange({ match: e.target.value as PrizeItem['match'] })}>
              <option value="any">תנאי אחד מספיק</option>
              <option value="all">צריך את כל התנאים</option>
            </select>
          )}
        </div>
      </fieldset>

      <div className="ref-prize__grid">
        <label className="ref-field ref-field--full">
          <span>קישור לפרס דיגיטלי (לא חובה)</span>
          <input className="input ltr" type="url" placeholder="https://" maxLength={500} value={item.link} onChange={(e) => onChange({ link: e.target.value.trim() })} />
        </label>
        <label className="ref-check">
          <input type="checkbox" checked={item.approval} onChange={(e) => onChange({ approval: e.target.checked })} />
          <span>צריך אישור צוות לפני שהפרס ניתן</span>
        </label>
        <label className="ref-check">
          <input type="checkbox" checked={item.active} onChange={(e) => onChange({ active: e.target.checked })} />
          <span>מוצג ללקוחות</span>
        </label>
      </div>
    </li>
  )
}
