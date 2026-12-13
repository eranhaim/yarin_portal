import { useCallback, useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react'
import { Link, useSearchParams } from 'react-router'
import { Icon } from '../../components/Icon'
import { api, ApiError, errorMessage } from '../../lib/api'
import { formatShortDateTime, LOCALE } from '../../lib/format'
import './modelingUsage.css'

// The cost of "דוגמנות סרטון" for the team (Stage 3): the use of every customer in a month, the estimated price of
// the requests to the model, the totals of the last months, and the monthly limit (for everyone, and for one
// customer). The price is always shown as an estimate ("≈", "הערכה"): it comes from list prices, not from a bill.

type Sum = { calls: number; inputTokens: number; outputTokens: number; cacheTokens: number; costUsd: number; unpriced: number }
type Row = Sum & { customerId: string; name: string; active: boolean; deleted: boolean; analyses: number; lastAt: string | null; limit: number; override: number | null }
type Month = Sum & { month: string; analyses: number; customers: number }
type Report = {
  month: string
  months: Month[]
  totals: Sum & { analyses: number; customers: number }
  rows: Row[]
  limit: { monthly: number; default: number; min: number; max: number }
  model: string
}

type SortKey = 'name' | 'analyses' | 'calls' | 'inputTokens' | 'outputTokens' | 'costUsd' | 'lastAt' | 'limit'
const COLUMNS: { key: SortKey; label: string; numeric?: boolean }[] = [
  { key: 'name', label: 'לקוח' },
  { key: 'analyses', label: 'ניתוחים', numeric: true },
  { key: 'calls', label: 'קריאות למודל', numeric: true },
  { key: 'inputTokens', label: 'טוקנים: קלט', numeric: true },
  { key: 'outputTokens', label: 'טוקנים: פלט', numeric: true },
  { key: 'costUsd', label: 'עלות (הערכה)', numeric: true },
  { key: 'lastAt', label: 'שימוש אחרון' },
  { key: 'limit', label: 'מכסה חודשית', numeric: true },
]

const num = new Intl.NumberFormat(LOCALE)
const monthName = new Intl.DateTimeFormat(LOCALE, { month: 'long', year: 'numeric', timeZone: 'UTC' })
const monthLabel = (month: string) => monthName.format(new Date(`${month}-01T00:00:00Z`))
/** An estimated price in dollars: more digits for small sums, so a single analysis does not show as $0.00. */
const usd = (value: number) => (value === 0 ? '$0' : value < 1 ? `$${value.toFixed(3)}` : `$${value.toFixed(2)}`)

function Usd({ value }: { value: number }) {
  return (
    <bdi dir="ltr" title="הערכה לפי מחירון המודל">
      ≈ {usd(value)}
    </bdi>
  )
}

export function ModelingUsagePage() {
  const [params, setParams] = useSearchParams()
  const month = /^\d{4}-\d{2}$/.test(params.get('month') ?? '') ? params.get('month')! : ''
  const [report, setReport] = useState<Report | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [query, setQuery] = useState('')
  const [onlyUsed, setOnlyUsed] = useState(false)
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: 'costUsd', dir: -1 })
  const [editing, setEditing] = useState<string | null>(null)

  const read = useCallback(
    () =>
      api<Report>(`/admin/modeling-usage${month ? `?month=${month}` : ''}`)
        .then((res) => {
          setReport(res)
          setError('')
        })
        .catch((err: unknown) => setError(errorMessage(err))),
    [month],
  )
  useEffect(() => {
    void read()
  }, [read])
  const load = () => {
    setBusy(true)
    return read().finally(() => setBusy(false))
  }

  const rows = useMemo(() => {
    if (!report) return []
    const q = query.trim().toLowerCase()
    const list = report.rows.filter((r) => (!q || r.name.toLowerCase().includes(q)) && (!onlyUsed || r.analyses > 0 || r.calls > 0))
    const value = (r: Row) => (sort.key === 'name' ? r.name : sort.key === 'lastAt' ? (r.lastAt ?? '') : r[sort.key])
    return list.sort((a, b) => {
      const x = value(a)
      const y = value(b)
      const order = typeof x === 'string' || typeof y === 'string' ? String(x).localeCompare(String(y), 'he') : x - y
      return order !== 0 ? order * sort.dir : a.name.localeCompare(b.name, 'he')
    })
  }, [report, query, onlyUsed, sort])

  const sortBy = (key: SortKey) => setSort((now) => (now.key === key ? { key, dir: now.dir === 1 ? -1 : 1 } : { key, dir: key === 'name' ? 1 : -1 }))
  const t = report?.totals

  return (
    <div className="adm-page musage">
      <header className="adm-page__head">
        <div>
          <h1>עלויות דוגמנות סרטון</h1>
          <p>כמה ניתוחים כל לקוח עשה, כמה זה עלה בערך, ומה המכסה החודשית.</p>
        </div>
        <div className="adm-page__actions">
          {report && (
            <select className="input musage-month" value={report.month} onChange={(e) => setParams(e.target.value === report.months[0]?.month ? {} : { month: e.target.value }, { replace: true })} aria-label="חודש">
              {report.months.map((m) => (
                <option key={m.month} value={m.month}>
                  {monthLabel(m.month)}
                </option>
              ))}
            </select>
          )}
          <button type="button" className="btn btn--ghost btn--sm" onClick={() => void load()} disabled={busy}>
            {busy ? <span className="spinner" /> : <Icon name="refresh" size={15} />} רענון
          </button>
        </div>
      </header>

      <p className="musage-note">
        <Icon name="alert" size={16} />
        <span>
          <b>העלות היא הערכה, לא חשבונית.</b> היא מחושבת מהטוקנים של כל קריאה לפי מחירון המודל, בדולרים. החיוב בפועל יכול להיות שונה. העלות של זיהוי הדיבור בסרטונים לא כלולה.
        </span>
      </p>

      {error && (
        <div className="alert alert--error" role="alert">
          {error}
        </div>
      )}

      {!report || !t ? (
        !error && (
          <div className="page-loader">
            <span className="spinner" />
          </div>
        )
      ) : (
        <>
          <section className="musage-tiles" aria-label={`סיכום ${monthLabel(report.month)}`}>
            <Tile label="ניתוחים בחודש" value={num.format(t.analyses)} hint={`${num.format(t.calls)} קריאות למודל`} />
            <Tile label="לקוחות שהשתמשו" value={num.format(t.customers)} hint={`מתוך ${num.format(report.rows.filter((r) => r.active && !r.deleted).length)} פעילים`} />
            <Tile label="עלות החודש (הערכה)" value={<Usd value={t.costUsd} />} hint={t.unpriced > 0 ? `${num.format(t.unpriced)} קריאות במחיר של מודל ברירת המחדל` : `מודל: ${report.model}`} />
            <Tile label="ממוצע לניתוח (הערכה)" value={t.analyses > 0 ? <Usd value={t.costUsd / t.analyses} /> : 'אין נתונים'} missing={t.analyses === 0} hint={`טוקנים: ${num.format(t.inputTokens + t.cacheTokens)} קלט · ${num.format(t.outputTokens)} פלט`} />
          </section>

          <LimitSetting limit={report.limit} onSaved={() => void load()} />

          <section className="musage-section" aria-labelledby="musage-customers">
            <div className="musage-section__head">
              <h2 id="musage-customers">לפי לקוח: {monthLabel(report.month)}</h2>
              <div className="musage-tools">
                <label className="musage-search">
                  <Icon name="search" size={16} />
                  <input type="search" className="input" placeholder="חיפוש לקוח" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="חיפוש לקוח" />
                </label>
                <label className="musage-check">
                  <input type="checkbox" checked={onlyUsed} onChange={(e) => setOnlyUsed(e.target.checked)} />
                  רק מי שהשתמש החודש
                </label>
              </div>
            </div>
            {rows.length === 0 ? (
              <div className="adm-card musage-empty">{report.rows.length === 0 ? 'עוד אין לקוחות.' : onlyUsed && !query ? 'אף לקוח לא השתמש בדוגמנות בחודש הזה.' : 'אין לקוחות שמתאימים לחיפוש.'}</div>
            ) : (
              <div className="adm-card musage-table-wrap">
                <table className="musage-table">
                  <thead>
                    <tr>
                      {COLUMNS.map((c) => (
                        <th key={c.key} scope="col" className={c.numeric ? 'is-num' : undefined} aria-sort={sort.key === c.key ? (sort.dir === 1 ? 'ascending' : 'descending') : 'none'}>
                          <button type="button" className="musage-sort" onClick={() => sortBy(c.key)}>
                            {c.label}
                            <Icon name={sort.key === c.key ? (sort.dir === 1 ? 'arrowUp' : 'arrowDown') : 'chevronDown'} size={13} />
                          </button>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r) => (
                      <tr key={r.customerId} className={r.analyses === 0 && r.calls === 0 ? 'is-idle' : undefined}>
                        <th scope="row" data-label="לקוח">
                          {r.deleted ? <span className="musage-muted">{r.name}</span> : <Link to={`/admin/customers/${r.customerId}`}>{r.name}</Link>}
                          {!r.active && !r.deleted && <small>לא פעיל</small>}
                        </th>
                        <td className="is-num" data-label="ניתוחים">
                          {num.format(r.analyses)}
                        </td>
                        <td className="is-num" data-label="קריאות למודל">
                          {num.format(r.calls)}
                        </td>
                        <td className="is-num" data-label="טוקנים: קלט">
                          <span className="musage-stack">
                            {num.format(r.inputTokens)}
                            {r.cacheTokens > 0 && <small className="musage-cache">+ {num.format(r.cacheTokens)} מטמון</small>}
                          </span>
                        </td>
                        <td className="is-num" data-label="טוקנים: פלט">
                          {num.format(r.outputTokens)}
                        </td>
                        <td className="is-num musage-cost" data-label="עלות (הערכה)">
                          <Usd value={r.costUsd} />
                        </td>
                        <td data-label="שימוש אחרון">{r.lastAt ? formatShortDateTime(r.lastAt) : <span className="musage-muted">אין</span>}</td>
                        <td className="is-num musage-limit" data-label="מכסה חודשית">
                          {r.deleted ? (
                            <span className="musage-muted">אין</span>
                          ) : editing === r.customerId ? (
                            <CustomerLimit
                              row={r}
                              limit={report.limit}
                              onDone={(changed) => {
                                setEditing(null)
                                if (changed) void load()
                              }}
                            />
                          ) : (
                            <span className="musage-limit__view">
                              <span>
                                <b>{num.format(r.limit)}</b>
                                {r.override !== null && <small className="musage-own">מכסה אישית</small>}
                              </span>
                              <button type="button" className="adm-link-btn" onClick={() => setEditing(r.customerId)} aria-label={`שינוי המכסה של ${r.name}`}>
                                שינוי
                              </button>
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="musage-section" aria-labelledby="musage-months">
            <h2 id="musage-months">לפי חודש</h2>
            <div className="adm-card musage-table-wrap">
              <table className="musage-table musage-table--months">
                <thead>
                  <tr>
                    <th scope="col">חודש</th>
                    <th scope="col" className="is-num">
                      ניתוחים
                    </th>
                    <th scope="col" className="is-num">
                      לקוחות
                    </th>
                    <th scope="col" className="is-num">
                      קריאות למודל
                    </th>
                    <th scope="col" className="is-num">
                      טוקנים (קלט + פלט)
                    </th>
                    <th scope="col" className="is-num">
                      עלות (הערכה)
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {report.months.map((m) => (
                    <tr key={m.month} className={`${m.month === report.month ? 'is-current' : ''}${m.calls === 0 && m.analyses === 0 ? ' is-idle' : ''}`}>
                      <th scope="row" data-label="חודש">
                        <button type="button" className="adm-link-btn" onClick={() => setParams(m.month === report.months[0]?.month ? {} : { month: m.month }, { replace: true })}>
                          {monthLabel(m.month)}
                        </button>
                      </th>
                      <td className="is-num" data-label="ניתוחים">
                        {num.format(m.analyses)}
                      </td>
                      <td className="is-num" data-label="לקוחות">
                        {num.format(m.customers)}
                      </td>
                      <td className="is-num" data-label="קריאות למודל">
                        {num.format(m.calls)}
                      </td>
                      <td className="is-num" data-label="טוקנים (קלט + פלט)">
                        {num.format(m.inputTokens + m.cacheTokens + m.outputTokens)}
                      </td>
                      <td className="is-num musage-cost" data-label="עלות (הערכה)">
                        <Usd value={m.costUsd} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
    </div>
  )
}

function Tile({ label, value, hint, missing }: { label: string; value: ReactNode; hint?: string; missing?: boolean }) {
  return (
    <div className="musage-tile">
      <span className="musage-tile__label">{label}</span>
      <b className={missing ? 'is-missing' : undefined}>{value}</b>
      {hint && <small>{hint}</small>}
    </div>
  )
}

const fieldError = (err: unknown) => (err instanceof ApiError && Object.values(err.fields)[0] ? Object.values(err.fields)[0]! : errorMessage(err))

/** The monthly limit of everyone. */
function LimitSetting({ limit, onSaved }: { limit: Report['limit']; onSaved: () => void }) {
  const [value, setValue] = useState(String(limit.monthly))
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<{ text: string; error?: boolean } | null>(null)

  const save = async (e: FormEvent) => {
    e.preventDefault()
    const monthly = Number(value)
    if (!Number.isInteger(monthly) || monthly < limit.min || monthly > limit.max) return setNote({ text: `כתבו מספר שלם בין ${limit.min} ל־${limit.max}`, error: true })
    setBusy(true)
    setNote(null)
    try {
      await api('/admin/modeling-usage/limit', { method: 'PUT', body: { monthly } })
      setNote({ text: 'נשמר. המכסה החדשה חלה מעכשיו על כל מי שאין לו מכסה אישית.' })
      onSaved()
    } catch (err) {
      setNote({ text: fieldError(err), error: true })
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="adm-card musage-limit-card" noValidate onSubmit={(e) => void save(e)}>
      <div>
        <h2>מכסה חודשית לכל לקוח</h2>
        <p>
          כמה ניתוחים לקוח יכול להתחיל בחודש (נוסף על המגבלה של 3 ביום). המכסה מתחדשת ב־1 בכל חודש. ברירת המחדל היא {limit.default}; אפשר לקבוע ללקוח מסוים מכסה אישית בטבלה למטה.
        </p>
      </div>
      <div className="musage-limit-card__row">
        <label>
          <span>ניתוחים בחודש</span>
          <input className="input" type="number" inputMode="numeric" min={limit.min} max={limit.max} step={1} value={value} onChange={(e) => setValue(e.target.value)} disabled={busy} />
        </label>
        <button type="submit" className="btn btn--sm btn--primary" disabled={busy || value === String(limit.monthly)}>
          {busy ? 'שומר…' : 'שמירה'}
        </button>
      </div>
      {note && (
        <small className={`musage-form-note${note.error ? ' is-error' : ''}`} role="status">
          {note.text}
        </small>
      )}
    </form>
  )
}

/** The limit of one customer: a number of their own, or back to the limit of everyone. */
function CustomerLimit({ row, limit, onDone }: { row: Row; limit: Report['limit']; onDone: (changed: boolean) => void }) {
  const [value, setValue] = useState(String(row.limit))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const put = async (monthly: number | null) => {
    if (monthly !== null && (!Number.isInteger(monthly) || monthly < limit.min || monthly > limit.max)) return setError(`מספר שלם בין ${limit.min} ל־${limit.max}`)
    setBusy(true)
    setError('')
    try {
      await api(`/admin/modeling-usage/limit/${row.customerId}`, { method: 'PUT', body: { monthly } })
      onDone(true)
    } catch (err) {
      setError(fieldError(err))
      setBusy(false)
    }
  }

  return (
    <form
      className="musage-limit__edit"
      noValidate
      onSubmit={(e) => {
        e.preventDefault()
        void put(Number(value))
      }}
    >
      <input className="input" type="number" inputMode="numeric" min={limit.min} max={limit.max} step={1} value={value} onChange={(e) => setValue(e.target.value)} disabled={busy} aria-label={`מכסה חודשית של ${row.name}`} autoFocus />
      <button type="submit" className="btn btn--sm btn--primary" disabled={busy}>
        שמירה
      </button>
      {row.override !== null && (
        <button type="button" className="adm-link-btn" onClick={() => void put(null)} disabled={busy}>
          חזרה למכסה הכללית ({limit.monthly})
        </button>
      )}
      <button type="button" className="adm-link-btn" onClick={() => onDone(false)} disabled={busy}>
        ביטול
      </button>
      {error && (
        <small className="musage-form-note is-error" role="alert">
          {error}
        </small>
      )}
    </form>
  )
}
