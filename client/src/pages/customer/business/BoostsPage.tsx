import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { Icon } from '../../../components/Icon'
import { api, ApiError, errorMessage } from '../../../lib/api'
import { BOOST_STATUS_LABEL, perFollower, TIER_LABEL, tierOf } from '../../../lib/boosts'
import { dayLabel, parseAmount } from '../../../lib/business'
import { formatShekels, monthLabel, monthShort } from '../../../lib/game'
import type { Boost, BoostInput, BoostKind, BoostLimits, BoostReview, BoostsResponse, BoostStatus } from '../../../lib/types'
import { BusinessTabs } from './BusinessTabs'
import './boosts.css'

// The boost analysis (Yarin, 7 Dec: "ניתוח בוסטים"), in the portal in place of the Google Sheet: a line for each paid
// boost with its content, link, month, kind, days, money and followers. The price of a follower is the money divided
// by the followers; with no followers or a missing number the page shows no price, never a misleading one. The summary
// has the money, the followers and the weighted cost of a follower. The team sets the cost limits. Every two weeks
// the customer checks the boosts and writes what they change and what they check next. Nothing raises a budget or
// stops an ad by itself: the status is the customer's own mark.

const STATUSES: BoostStatus[] = ['active', 'test', 'check', 'stopped']
const KIND_LABEL: Record<BoostKind, string> = { reel: 'ריל', story: 'סטורי', post: 'פוסט', carousel: 'קרוסלה', video: 'וידאו', other: 'אחר' }
const KINDS = Object.keys(KIND_LABEL) as BoostKind[]

type Draft = { name: string; link: string; kind: BoostKind; month: string; startOn: string; endOn: string; spend: string; followers: string; status: BoostStatus; updatedOn: string; note: string }
type Filter = 'all' | BoostStatus

const emptyDraft = (today: string): Draft => ({ name: '', link: '', kind: 'reel', month: today.slice(0, 7), startOn: today, endOn: '', spend: '', followers: '', status: 'active', updatedOn: '', note: '' })
const toDraft = (b: Boost): Draft => ({
  name: b.name,
  link: b.link,
  kind: b.kind,
  month: b.month,
  startOn: b.startOn ?? '',
  endOn: b.endOn ?? '',
  spend: b.spend === null ? '' : String(b.spend),
  followers: b.followers === null ? '' : String(b.followers),
  status: b.status,
  updatedOn: b.updatedOn ?? '',
  note: b.note,
})

/** The price of a follower, or why there is none. */
function costOf(spend: number | null, followers: number | null): { cost: number | null; why: string } {
  if (spend === null && followers === null) return { cost: null, why: 'חסרים נתונים' }
  if (spend === null) return { cost: null, why: 'חסר סכום' }
  if (followers === null) return { cost: null, why: 'חסרים עוקבים' }
  if (followers === 0) return { cost: null, why: spend > 0 ? 'עוד אין עוקבים' : 'אין נתונים' }
  return { cost: Math.round((spend / followers) * 100) / 100, why: '' }
}

/** A whole number of followers from the text, null for empty, undefined for a wrong value. */
function followersOf(raw: string): number | null | undefined {
  const v = parseAmount(raw)
  if (v === null) return null
  if (v === undefined || v < 0 || !Number.isInteger(v)) return undefined
  return v
}

export function BoostsPage() {
  const [data, setData] = useState<BoostsResponse | null>(null)
  const [loadError, setLoadError] = useState('')
  const [filter, setFilter] = useState<Filter>('all')
  const [month, setMonth] = useState('all')
  const [editing, setEditing] = useState<'new' | string | null>(null)
  const [toast, setToast] = useState('')

  useEffect(() => {
    api<BoostsResponse>('/me/boosts')
      .then(setData)
      .catch((err) => setLoadError(errorMessage(err)))
  }, [])

  useEffect(() => {
    if (!toast) return
    const t = window.setTimeout(() => setToast(''), 3500)
    return () => window.clearTimeout(t)
  }, [toast])

  const months = useMemo(() => [...new Set((data?.boosts ?? []).map((b) => b.month))].sort().reverse(), [data])
  const shown = useMemo(() => (data?.boosts ?? []).filter((b) => (filter === 'all' || b.status === filter) && (month === 'all' || b.month === month)), [data, filter, month])

  if (loadError) {
    return (
      <div className="metric metric--biz boosts">
        <BusinessTabs />
        <div className="alert alert--error">
          <Icon name="alert" size={18} /> {loadError}
        </div>
      </div>
    )
  }
  if (!data) {
    return (
      <div className="metric metric--biz boosts">
        <BusinessTabs />
        <p className="boosts__loading">טוען את הבוסטים…</p>
      </div>
    )
  }

  const { summary, limits, today } = data
  const avgTier = tierOf(summary.average, limits)
  const due = data.nextReviewOn !== null && data.nextReviewOn <= today

  const setStatus = async (b: Boost, status: BoostStatus) => {
    try {
      setData(await api<BoostsResponse>(`/me/boosts/${b.id}`, { method: 'PATCH', body: { status } }))
      setToast(`״${b.name}״ סומנה: ${BOOST_STATUS_LABEL[status]}`)
    } catch (err) {
      setToast(errorMessage(err))
    }
  }
  const remove = async (b: Boost) => {
    if (!window.confirm(`למחוק את הבוסט ״${b.name}״?`)) return
    try {
      setData(await api<BoostsResponse>(`/me/boosts/${b.id}`, { method: 'DELETE' }))
      if (editing === b.id) setEditing(null)
      setToast('הבוסט נמחק')
    } catch (err) {
      setToast(errorMessage(err))
    }
  }

  return (
    <div className="metric metric--biz boosts">
      <BusinessTabs />

      <header className="boosts__head">
        <p className="boosts__kicker">שיווק ומדידה · בוסטים</p>
        <h1>ניתוח הבוסטים שלי</h1>
        <p>כל בוסט בשורה אחת: כמה הושקע וכמה עוקבים הגיעו. המחיר לעוקב מחושב לבד.</p>
      </header>

      {due && (
        <div className="boosts__due" role="status">
          <Icon name="bell" size={18} />
          <span>
            {data.reviews.length === 0 ? 'עוד לא עשיתם בקרה על הבוסטים.' : `הבקרה האחרונה הייתה ב־${dayLabel(data.reviews[0]!.on)}.`} הגיע הזמן לבקרה הדו־שבועית: עברו על הבוסטים ורשמו מה משנים.
          </span>
          <a href="#boosts-review" className="btn btn--sm btn--ghost">
            לבקרה
          </a>
        </div>
      )}

      <section className="boosts__tiles" aria-label="סיכום">
        <div className="boosts__tile">
          <small>השקעה</small>
          <strong>{formatShekels(summary.spend)}</strong>
          <span>{summary.count === 1 ? 'בוסט אחד' : `${summary.count.toLocaleString('he-IL')} בוסטים`}</span>
        </div>
        <div className="boosts__tile">
          <small>עוקבים מהבוסטים</small>
          <strong>{summary.followers.toLocaleString('he-IL')}</strong>
          <span>
            {summary.byStatus.active + summary.byStatus.test > 0 ? `${summary.byStatus.active + summary.byStatus.test} רצים עכשיו` : 'אין בוסט שרץ עכשיו'}
          </span>
        </div>
        <div className={`boosts__tile${avgTier ? ` is-${avgTier}` : ''}`}>
          <small>עלות ממוצעת לעוקב</small>
          <strong>{summary.average === null ? '—' : perFollower(summary.average)}</strong>
          <span>
            {summary.average === null ? 'יופיע כשיהיו סכום ועוקבים' : TIER_LABEL[avgTier!]}
            {summary.missing > 0 && summary.average !== null ? ` · ${summary.missing === 1 ? 'בוסט אחד בלי נתונים לא נכלל' : `${summary.missing} בוסטים בלי נתונים לא נכללו`}` : ''}
          </span>
        </div>
      </section>

      <section className="panel boosts__table-panel" aria-labelledby="boosts-title">
        <header className="boosts__bar">
          <h2 id="boosts-title" className="panel__title">
            הבוסטים
          </h2>
          <div className="boosts__filters">
            <div className="boosts__chips" role="group" aria-label="סינון לפי מצב">
              {(['all', ...STATUSES] as Filter[]).map((f) => (
                <button key={f} type="button" className={`boosts__chip${filter === f ? ' is-on' : ''}`} aria-pressed={filter === f} onClick={() => setFilter(f)}>
                  {f === 'all' ? 'הכל' : BOOST_STATUS_LABEL[f]}
                  {f !== 'all' && summary.byStatus[f] > 0 && <b>{summary.byStatus[f]}</b>}
                </button>
              ))}
            </div>
            {months.length > 1 && (
              <select className="input boosts__month" value={month} onChange={(e) => setMonth(e.target.value)} aria-label="חודש">
                <option value="all">כל החודשים</option>
                {months.map((m) => (
                  <option key={m} value={m}>
                    {monthLabel(m)}
                  </option>
                ))}
              </select>
            )}
            <button type="button" className="btn btn--primary btn--sm" onClick={() => setEditing('new')} disabled={editing === 'new' || data.boosts.length >= data.max}>
              <Icon name="plus" size={15} /> בוסט חדש
            </button>
          </div>
        </header>

        {editing === 'new' && (
          <BoostForm
            key="new"
            initial={emptyDraft(today)}
            limits={limits}
            today={today}
            onCancel={() => setEditing(null)}
            onSave={async (body) => {
              setData(await api<BoostsResponse>('/me/boosts', { method: 'POST', body }))
              setEditing(null)
              setToast('הבוסט נשמר')
            }}
          />
        )}

        {data.boosts.length === 0 ? (
          editing !== 'new' && (
            <div className="boosts__empty">
              <Icon name="megaphone" size={26} />
              <p>עוד אין בוסטים. הוסיפו את הבוסט הראשון: שם התוכן, כמה הושקע וכמה עוקבים הגיעו.</p>
            </div>
          )
        ) : shown.length === 0 ? (
          <p className="boosts__none">אין בוסטים שמתאימים לסינון.</p>
        ) : (
          <div className="boosts__scroll">
            <table className="boosts__table">
              <thead>
                <tr>
                  <th scope="col">תוכן</th>
                  <th scope="col">חודש</th>
                  <th scope="col">תאריכים</th>
                  <th scope="col" className="is-num">
                    הוצאה
                  </th>
                  <th scope="col" className="is-num">
                    עוקבים
                  </th>
                  <th scope="col" className="is-num">
                    מחיר לעוקב
                  </th>
                  <th scope="col">מצב</th>
                  <th scope="col">עודכן</th>
                  <th scope="col">
                    <span className="visually-hidden">פעולות</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {shown.map((b) =>
                  editing === b.id ? (
                    <tr key={b.id} className="boosts__editing">
                      <td colSpan={9}>
                        <BoostForm
                          initial={toDraft(b)}
                          limits={limits}
                          today={today}
                          onCancel={() => setEditing(null)}
                          onSave={async (body) => {
                            setData(await api<BoostsResponse>(`/me/boosts/${b.id}`, { method: 'PATCH', body }))
                            setEditing(null)
                            setToast('השינויים נשמרו')
                          }}
                        />
                      </td>
                    </tr>
                  ) : (
                    <BoostRow key={b.id} boost={b} onEdit={() => setEditing(b.id)} onStatus={(s) => void setStatus(b, s)} onDelete={() => void remove(b)} />
                  ),
                )}
              </tbody>
            </table>
          </div>
        )}
        <p className="boosts__limits">
          <Icon name="gauge" size={14} /> טווחי הבדיקה של הצוות: עד {perFollower(limits.good)} לעוקב טוב, עד {perFollower(limits.fair)} סביר, מעל זה כדאי לבדוק.
        </p>
      </section>

      <div className="boosts__lower">
        <BoostCheck limits={limits} />
        <Reviews data={data} due={due} onChange={setData} onToast={setToast} />
      </div>

      <p className="boosts__rule">
        <Icon name="shield" size={15} /> המערכת לא מעלה תקציב ולא עוצרת מודעה לבד. כל החלטה על בוסט היא שלכם.
      </p>

      {toast && (
        <div className="boosts__toast" role="status">
          {toast}
        </div>
      )}
    </div>
  )
}

function BoostRow({ boost: b, onEdit, onStatus, onDelete }: { boost: Boost; onEdit: () => void; onStatus: (s: BoostStatus) => void; onDelete: () => void }) {
  const { why } = costOf(b.spend, b.followers)
  return (
    <tr className={`boosts__row is-${b.status}`}>
      <th scope="row">
        <span className="boosts__name">
          {b.link ? (
            <a href={b.link} target="_blank" rel="noreferrer noopener" title="פתיחת התוכן">
              {b.name} <Icon name="external" size={12} />
            </a>
          ) : (
            b.name
          )}
        </span>
        <small>
          {KIND_LABEL[b.kind]}
          {b.note ? ` · ${b.note}` : ''}
        </small>
      </th>
      <td>{monthShort(b.month)}</td>
      <td className="boosts__days">{b.startOn ? `${dayLabel(b.startOn)}${b.endOn ? ` – ${dayLabel(b.endOn)}` : ' – עכשיו'}` : '—'}</td>
      <td className="is-num">{b.spend === null ? <span className="boosts__missing">—</span> : formatShekels(b.spend)}</td>
      <td className="is-num">{b.followers === null ? <span className="boosts__missing">—</span> : b.followers.toLocaleString('he-IL')}</td>
      <td className="is-num">
        {b.cost === null ? (
          <span className="boosts__missing">{why}</span>
        ) : (
          <span className={`boosts__cost is-${b.tier}`} title={b.tier ? TIER_LABEL[b.tier] : undefined}>
            {perFollower(b.cost)}
          </span>
        )}
      </td>
      <td>
        <select className={`boosts__status is-${b.status}`} value={b.status} onChange={(e) => onStatus(e.target.value as BoostStatus)} aria-label={`המצב של ${b.name}`}>
          {STATUSES.map((s) => (
            <option key={s} value={s}>
              {BOOST_STATUS_LABEL[s]}
            </option>
          ))}
        </select>
      </td>
      <td className="boosts__days">{b.updatedOn ? dayLabel(b.updatedOn) : '—'}</td>
      <td className="boosts__actions">
        <button type="button" className="icon-btn" onClick={onEdit} title="עריכה" aria-label={`עריכת ${b.name}`}>
          <Icon name="edit" size={16} />
        </button>
        <button type="button" className="icon-btn" onClick={onDelete} title="מחיקה" aria-label={`מחיקת ${b.name}`}>
          <Icon name="trash" size={16} />
        </button>
      </td>
    </tr>
  )
}

function BoostForm({ initial, limits, today, onSave, onCancel }: { initial: Draft; limits: BoostLimits; today: string; onSave: (body: BoostInput) => Promise<void>; onCancel: () => void }) {
  const [d, setD] = useState<Draft>(initial)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const set = (patch: Partial<Draft>) => setD((x) => ({ ...x, ...patch }))

  const spend = parseAmount(d.spend)
  const followers = followersOf(d.followers)
  const preview = costOf(spend === undefined ? null : spend, followers === undefined ? null : followers)
  const previewTier = tierOf(preview.cost, limits)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const wrong: Record<string, string> = {}
    if (!d.name.trim()) wrong.name = 'כתבו את שם התוכן'
    if (spend === undefined || (spend !== null && spend < 0)) wrong.spend = 'כתבו סכום בשקלים'
    if (followers === undefined) wrong.followers = 'מספר שלם של עוקבים'
    if (d.link.trim() && !/^https?:\/\/\S+$/i.test(d.link.trim())) wrong.link = 'קישור מתחיל ב־https://'
    if (d.startOn && d.endOn && d.endOn < d.startOn) wrong.endOn = 'הסיום לפני ההתחלה'
    setErrors(wrong)
    if (Object.keys(wrong).length) return
    setBusy(true)
    try {
      await onSave({
        name: d.name.trim(),
        link: d.link.trim(),
        kind: d.kind,
        month: d.month || today.slice(0, 7),
        startOn: d.startOn || null,
        endOn: d.endOn || null,
        spend: spend ?? null,
        followers: followers ?? null,
        status: d.status,
        updatedOn: d.updatedOn || null,
        note: d.note.trim(),
      })
    } catch (err) {
      setErrors(err instanceof ApiError && Object.keys(err.fields).length ? err.fields : { form: errorMessage(err) })
    } finally {
      setBusy(false)
    }
  }

  const err = (k: string) => errors[k] && <span className="field__error">{errors[k]}</span>

  return (
    <form className="boosts__form" onSubmit={(e) => void submit(e)} noValidate>
      <div className="boosts__form-grid">
        <label className="field boosts__wide">
          <span className="field__label">שם התוכן</span>
          <input className="input" value={d.name} maxLength={120} onChange={(e) => set({ name: e.target.value })} placeholder="למשל: שבירת מיתוס" autoFocus />
          {err('name')}
        </label>
        <label className="field boosts__wide">
          <span className="field__label">קישור (לא חובה)</span>
          <input className="input" dir="ltr" value={d.link} maxLength={500} onChange={(e) => set({ link: e.target.value })} placeholder="https://www.instagram.com/…" />
          {err('link')}
        </label>
        <label className="field">
          <span className="field__label">סוג תוכן</span>
          <select className="input" value={d.kind} onChange={(e) => set({ kind: e.target.value as BoostKind })}>
            {KINDS.map((k) => (
              <option key={k} value={k}>
                {KIND_LABEL[k]}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span className="field__label">חודש</span>
          <input className="input" type="month" value={d.month} onChange={(e) => set({ month: e.target.value })} />
        </label>
        <label className="field">
          <span className="field__label">תאריך התחלה</span>
          <input className="input" type="date" value={d.startOn} onChange={(e) => set({ startOn: e.target.value, ...(e.target.value ? { month: e.target.value.slice(0, 7) } : {}) })} />
        </label>
        <label className="field">
          <span className="field__label">תאריך סיום (ריק: עוד רץ)</span>
          <input className="input" type="date" value={d.endOn} min={d.startOn || undefined} onChange={(e) => set({ endOn: e.target.value })} />
          {err('endOn')}
        </label>
        <label className="field">
          <span className="field__label">סכום שהושקע (₪)</span>
          <input className="input" inputMode="decimal" value={d.spend} onChange={(e) => set({ spend: e.target.value })} placeholder="200" />
          {err('spend')}
        </label>
        <label className="field">
          <span className="field__label">עוקבים שהגיעו</span>
          <input className="input" inputMode="numeric" value={d.followers} onChange={(e) => set({ followers: e.target.value })} placeholder="ריק: עוד לא ידוע" />
          {err('followers')}
        </label>
        <label className="field">
          <span className="field__label">מצב</span>
          <select className="input" value={d.status} onChange={(e) => set({ status: e.target.value as BoostStatus })}>
            {STATUSES.map((s) => (
              <option key={s} value={s}>
                {BOOST_STATUS_LABEL[s]}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span className="field__label">תאריך עדכון הנתונים</span>
          <input className="input" type="date" value={d.updatedOn} max={today} onChange={(e) => set({ updatedOn: e.target.value })} />
          <span className="field__hint">ריק: היום, כשמשנים סכום או עוקבים</span>
          {err('updatedOn')}
        </label>
        <label className="field boosts__wide">
          <span className="field__label">הערה (לא חובה)</span>
          <input className="input" value={d.note} maxLength={300} onChange={(e) => set({ note: e.target.value })} placeholder="למשל: קהל נשים 25–40, תל אביב" />
        </label>
      </div>
      <div className="boosts__form-foot">
        <span className={`boosts__preview${previewTier ? ` is-${previewTier}` : ''}`}>
          מחיר לעוקב: <b>{preview.cost === null ? preview.why : perFollower(preview.cost)}</b>
          {previewTier && ` · ${TIER_LABEL[previewTier]}`}
        </span>
        {errors.form && <span className="field__error">{errors.form}</span>}
        <button type="button" className="btn btn--ghost btn--sm" onClick={onCancel} disabled={busy}>
          ביטול
        </button>
        <button type="submit" className="btn btn--primary btn--sm" disabled={busy}>
          <Icon name="check" size={15} /> {busy ? 'שומר…' : 'שמירה'}
        </button>
      </div>
    </form>
  )
}

/** "בדיקת בוסט": the price of a follower for any two numbers, before writing the boost in the table. Nothing is saved. */
function BoostCheck({ limits }: { limits: BoostLimits }) {
  const [spend, setSpend] = useState('')
  const [followers, setFollowers] = useState('')
  const s = parseAmount(spend)
  const f = followersOf(followers)
  const { cost, why } = costOf(s === undefined ? null : s, f === undefined ? null : f)
  const tier = tierOf(cost, limits)
  const wrong = s === undefined || (s !== null && s < 0) ? 'כתבו סכום בשקלים' : f === undefined ? 'מספר שלם של עוקבים' : ''
  return (
    <section className="panel boosts__check" aria-labelledby="boost-check-title">
      <h2 id="boost-check-title" className="panel__title">
        בדיקת בוסט
      </h2>
      <p className="boosts__sub">בודקים מחיר לעוקב לפני שרושמים. שום דבר לא נשמר.</p>
      <div className="boosts__check-grid">
        <label className="field">
          <span className="field__label">סכום שהושקע (₪)</span>
          <input className="input" inputMode="decimal" value={spend} onChange={(e) => setSpend(e.target.value)} placeholder="200" />
        </label>
        <label className="field">
          <span className="field__label">עוקבים מהמודעה</span>
          <input className="input" inputMode="numeric" value={followers} onChange={(e) => setFollowers(e.target.value)} placeholder="20" />
        </label>
      </div>
      <div className={`boosts__result${tier ? ` is-${tier}` : ''}`} aria-live="polite">
        <small>עלות לעוקב</small>
        <strong>{wrong ? '—' : cost === null ? '—' : perFollower(cost)}</strong>
        <span>{wrong || (cost === null ? (spend || followers ? why : 'כתבו סכום ועוקבים') : tier === 'good' ? 'בתוך הטווח הטוב' : tier === 'fair' ? 'בטווח הסביר' : 'מעל טווח הבדיקה: כדאי לבדוק את המודעה')}</span>
      </div>
    </section>
  )
}

/** The check every two weeks: when it is due, a short form (what we change, what we check next), and the checks done. */
function Reviews({ data, due, onChange, onToast }: { data: BoostsResponse; due: boolean; onChange: (d: BoostsResponse) => void; onToast: (t: string) => void }) {
  const [on, setOn] = useState(data.today)
  const [change, setChange] = useState('')
  const [next, setNext] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const save = async (e: FormEvent) => {
    e.preventDefault()
    if (!change.trim() && !next.trim()) return setError('כתבו מה משנים או מה בודקים בהמשך')
    setBusy(true)
    setError('')
    try {
      onChange(await api<BoostsResponse>('/me/boosts/reviews', { method: 'POST', body: { on, change: change.trim(), next: next.trim() } }))
      setChange('')
      setNext('')
      onToast('הבקרה נשמרה. הבאה בעוד שבועיים.')
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }
  const remove = async (r: BoostReview) => {
    if (!window.confirm('למחוק את הבקרה הזאת?')) return
    try {
      onChange(await api<BoostsResponse>(`/me/boosts/reviews/${r.id}`, { method: 'DELETE' }))
    } catch (err) {
      onToast(errorMessage(err))
    }
  }

  return (
    <section className={`panel boosts__reviews${due ? ' is-due' : ''}`} id="boosts-review" aria-labelledby="boosts-review-title">
      <h2 id="boosts-review-title" className="panel__title">
        בקרה דו־שבועית
      </h2>
      <p className="boosts__sub">
        {data.nextReviewOn === null
          ? 'כשיש בוסט פעיל או טסט, בודקים אותם כל שבועיים.'
          : due
            ? 'הגיע הזמן: עברו על הבוסטים, סמנו מה לבדוק, ורשמו מה משנים.'
            : `הבקרה הבאה: ${dayLabel(data.nextReviewOn)}.`}
      </p>
      <form className="boosts__review-form" onSubmit={(e) => void save(e)}>
        <label className="field">
          <span className="field__label">מה משנים</span>
          <textarea className="input" rows={2} maxLength={600} value={change} onChange={(e) => setChange(e.target.value)} placeholder="למשל: עוצרים את ״ערך מקצועי״, מעבירים את התקציב לשבירת מיתוס" />
        </label>
        <label className="field">
          <span className="field__label">מה בודקים בהמשך</span>
          <textarea className="input" rows={2} maxLength={600} value={next} onChange={(e) => setNext(e.target.value)} placeholder="למשל: קהל חדש על אותו ריל, מחיר לעוקב אחרי 5 ימים" />
        </label>
        <div className="boosts__review-foot">
          <label className="boosts__review-day">
            <span>תאריך</span>
            <input className="input" type="date" value={on} max={data.today} onChange={(e) => setOn(e.target.value)} />
          </label>
          {error && <span className="field__error">{error}</span>}
          <button type="submit" className="btn btn--primary btn--sm" disabled={busy}>
            <Icon name="check" size={15} /> {busy ? 'שומר…' : 'שמירת הבקרה'}
          </button>
        </div>
      </form>
      {data.reviews.length > 0 && (
        <ol className="boosts__review-list">
          {data.reviews.map((r) => (
            <li key={r.id}>
              <header>
                <b>{dayLabel(r.on)}</b>
                <button type="button" className="icon-btn" onClick={() => void remove(r)} aria-label={`מחיקת הבקרה מ־${dayLabel(r.on)}`} title="מחיקה">
                  <Icon name="trash" size={14} />
                </button>
              </header>
              {r.change && (
                <p>
                  <span>משנים:</span> {r.change}
                </p>
              )}
              {r.next && (
                <p>
                  <span>בודקים:</span> {r.next}
                </p>
              )}
            </li>
          ))}
        </ol>
      )}
    </section>
  )
}
