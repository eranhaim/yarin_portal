import { useMemo, useState, type FormEvent } from 'react'
import { Link } from 'react-router'
import { Icon } from '../../../components/Icon'
import { api, errorMessage } from '../../../lib/api'
import { bySourceOf, CRM_SOURCE_LABEL, CRM_SOURCES, dayLabel, israelDay, MAX_MONTH_MONEY, parseAmount, salesLineName, signedShekels, TOO_MUCH_TEXT } from '../../../lib/business'
import { monthLabel } from '../../../lib/game'
import type { CrmSource, FinanceLine, FinanceSale } from '../../../lib/types'
import { Money } from './FinanceParts'

// Where the money came from (Yarin, 7 Dec: "next to every payment, where the lead came from, and a way to add income
// from another source"): every payment recorded on a lead in the CRM, with the lead's source, and the income that did
// not come from a lead. The totals by source can go into the table as income lines, one per source.

const ALL = 'all'
const PAGE = 12

type Draft = { amount: string; on: string; note: string; source: CrmSource }
type Removed = { sale: FinanceSale; busy: boolean }

export function FinanceSales({
  sales,
  months,
  current,
  incomeLines,
  tableIncome,
  canFill,
  onChange,
  onFill,
}: {
  sales: FinanceSale[]
  /** The table's months, oldest first. */
  months: string[]
  current: string
  incomeLines: FinanceLine[]
  /** The income of a month in the table. */
  tableIncome: (month: string) => number | null | undefined
  /** False while the table cannot take changes (a save conflict). */
  canFill: boolean
  onChange: (sales: FinanceSale[]) => void
  onFill: (month: string, totals: Partial<Record<CrmSource, number>>) => void
}) {
  const [month, setMonth] = useState(current)
  const [shown, setShown] = useState(PAGE)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [removed, setRemoved] = useState<Removed | null>(null)
  const [removeError, setRemoveError] = useState('')

  const first = months[0] ?? current
  const inMonth = useMemo(() => (month === ALL ? sales : sales.filter((s) => s.on.startsWith(month))), [sales, month])
  const sources = useMemo(() => bySourceOf(inMonth), [inMonth])
  const total = inMonth.reduce((sum, s) => sum + s.amount, 0)
  const fromCrm = inMonth.filter((s) => s.kind === 'crm').length

  // The table against the sales: the income lines by source, and the whole income of the month.
  const single = month !== ALL
  const table = single ? tableIncome(month) : null
  const inLines = (source: CrmSource) => incomeLines.find((l) => l.name === salesLineName(source))?.values[month]
  const matches = single && CRM_SOURCES.every((source) => Math.round(inLines(source) ?? 0) === Math.round(sources.find((s) => s.source === source)?.total ?? 0))
  const others = single ? (table ?? 0) - CRM_SOURCES.reduce((sum, source) => sum + (inLines(source) ?? 0), 0) : 0

  const pick = (next: string) => {
    setMonth(next)
    setShown(PAGE)
  }

  const open = () => {
    setDraft({ amount: '', on: single && month !== current ? `${month}-01` : israelDay(), note: '', source: 'other' })
    setError('')
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!draft || busy) return
    const amount = parseAmount(draft.amount)
    if (amount === undefined || amount === null || amount < 1) return setError('כמה כסף נכנס? כתבו סכום, למשל 1,200')
    if (amount > MAX_MONTH_MONEY) return setError(TOO_MUCH_TEXT)
    if (!draft.on) return setError('בחרו את היום שבו הכסף נכנס')
    if (draft.on > israelDay()) return setError('רושמים כאן רק כסף שכבר נכנס')
    if (draft.on < `${first}-01`) return setError(`אפשר לרשום מ${monthLabel(first)} והלאה. חודש קודם מוסיפים קודם בטבלה.`)
    setBusy(true)
    try {
      const res = await api<{ sale: FinanceSale }>('/me/finance/incomes', { method: 'POST', body: { amount, on: draft.on, note: draft.note.trim().slice(0, 120), source: draft.source } })
      onChange([...sales, res.sale].sort((a, b) => b.on.localeCompare(a.on)))
      if (single && !res.sale.on.startsWith(month)) pick(res.sale.on.slice(0, 7))
      setDraft(null)
      setRemoved(null)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  const remove = async (sale: FinanceSale) => {
    setRemoveError('')
    try {
      await api(`/me/finance/incomes/${sale.id}`, { method: 'DELETE' })
      onChange(sales.filter((s) => s.id !== sale.id))
      setRemoved({ sale, busy: false })
    } catch (err) {
      setRemoveError(errorMessage(err))
    }
  }

  /** Brings back the income that was just deleted (a new record with the same details). */
  const restore = async () => {
    if (!removed || removed.busy) return
    const { sale } = removed
    setRemoved({ sale, busy: true })
    try {
      const res = await api<{ sale: FinanceSale }>('/me/finance/incomes', { method: 'POST', body: { amount: sale.amount, on: sale.on, note: sale.note, source: sale.source } })
      onChange([...sales, res.sale].sort((a, b) => b.on.localeCompare(a.on)))
      setRemoved(null)
    } catch (err) {
      setRemoved({ sale, busy: false })
      setRemoveError(errorMessage(err))
    }
  }

  const fill = () => {
    const totals: Partial<Record<CrmSource, number>> = {}
    for (const s of sources) totals[s.source] = Math.round(s.total)
    onFill(month, totals)
  }

  return (
    <section className="panel fin-sales" aria-labelledby="fin-sales-title">
      <div className="fin-panel-head">
        <h2 id="fin-sales-title">
          <Icon name="wallet" size={18} /> מאיפה הגיע הכסף
        </h2>
        {!draft && (
          <button type="button" className="btn btn--sm btn--ghost-light" onClick={open}>
            <Icon name="plus" size={15} /> הכנסה ממקור אחר
          </button>
        )}
      </div>
      <p className="fin-panel-sub">
        כל תשלום שנרשם על ליד ב<Link to="/business/crm">CRM</Link> מופיע כאן עם המקור של הליד. כסף שנכנס בלי ליד (למשל לקוח חוזר או מכירה בדוכן) רושמים כ״הכנסה ממקור אחר״.
      </p>

      {draft && (
        <form className="fin-debts__form fin-sales__form" onSubmit={submit} noValidate>
          <label className="field">
            <span className="field__label">סכום (₪)</span>
            <input className="input" inputMode="decimal" enterKeyHint="done" dir="ltr" maxLength={20} autoFocus placeholder="1,200" value={draft.amount} onChange={(e) => setDraft({ ...draft, amount: e.target.value })} />
          </label>
          <label className="field">
            <span className="field__label">מתי נכנס</span>
            <input className="input" type="date" dir="ltr" min={`${first}-01`} max={israelDay()} value={draft.on} onChange={(e) => setDraft({ ...draft, on: e.target.value })} />
          </label>
          <label className="field">
            <span className="field__label">על מה (לא חובה)</span>
            <input className="input" maxLength={120} placeholder="סדנה בבית ספר" value={draft.note} onChange={(e) => setDraft({ ...draft, note: e.target.value })} />
          </label>
          <label className="field">
            <span className="field__label">מקור</span>
            <select className="select" value={draft.source} onChange={(e) => setDraft({ ...draft, source: e.target.value as CrmSource })}>
              {CRM_SOURCES.map((s) => (
                <option key={s} value={s}>
                  {CRM_SOURCE_LABEL[s]}
                </option>
              ))}
            </select>
          </label>
          {error && (
            <p className="fin-debts__error" role="alert">
              <Icon name="alert" size={15} /> {error}
            </p>
          )}
          <div className="fin-debts__buttons">
            <button type="submit" className="btn btn--sm btn--game" disabled={busy}>
              <Icon name="check" size={15} /> {busy ? 'שומרים…' : 'הוספה'}
            </button>
            <button type="button" className="btn btn--sm btn--ghost-light" onClick={() => setDraft(null)}>
              ביטול
            </button>
          </div>
        </form>
      )}

      {(removed || removeError) && (
        <p className={`fin-sales__status${removeError ? ' fin-sales__status--error' : ''}`} role="status">
          {removeError ? (
            <>
              <Icon name="alert" size={15} /> {removeError}
            </>
          ) : (
            removed && (
              <>
                <span>
                  ההכנסה של <bdi dir="ltr">{signedShekels(removed.sale.amount)}</bdi> מ־{dayLabel(removed.sale.on)} נמחקה.
                </span>
                <button type="button" className="btn btn--sm btn--ghost-light" onClick={() => void restore()} disabled={removed.busy}>
                  החזרה
                </button>
              </>
            )
          )}
        </p>
      )}

      {sales.length === 0 ? (
        !draft && (
          <div className="fin-empty">
            <p>עוד אין תשלומים. רושמים תשלום בכרטיס של ליד ב־CRM, או מוסיפים כאן הכנסה ממקור אחר, ורואים מאיזה ערוץ הגיע כל שקל.</p>
            <Link className="btn btn--sm btn--ghost-light" to="/business/crm">
              <Icon name="users" size={15} /> ל־CRM
            </Link>
          </div>
        )
      ) : (
        <>
          <div className="fin-sales__bar">
            <label className="fin-sales__pick">
              <span className="visually-hidden">חודש</span>
              <select className="select" value={month} onChange={(e) => pick(e.target.value)}>
                {[...months].reverse().map((m) => (
                  <option key={m} value={m}>
                    {monthLabel(m)}
                  </option>
                ))}
                <option value={ALL}>כל החודשים בטבלה</option>
              </select>
            </label>
            <p className="fin-sales__sum">
              <b>
                <Money value={total} />
              </b>
              <span>
                {inMonth.length === 1 ? 'תשלום אחד' : `${inMonth.length} תשלומים`}
                {inMonth.length > 0 && fromCrm < inMonth.length && ` · ${fromCrm === 0 ? 'כולם ממקור אחר' : `${inMonth.length - fromCrm} ממקור אחר`}`}
              </span>
            </p>
          </div>

          {inMonth.length === 0 ? (
            <p className="fin-empty">אין תשלומים ב{monthLabel(month)}.</p>
          ) : (
            <>
              <ul className="fin-sales__sources" aria-label="סך הכול לפי מקור">
                {sources.map((s) => {
                  const share = total > 0 ? s.total / total : 0
                  return (
                    <li key={s.source}>
                      <span className="fin-sales__source">{CRM_SOURCE_LABEL[s.source]}</span>
                      <span className="fin-sales__track" aria-hidden="true">
                        <i style={{ inlineSize: `${Math.max(2, Math.round(share * 100))}%` }} />
                      </span>
                      <span className="fin-sales__value">
                        <Money value={s.total} />
                        <small>{Math.round(share * 100)}%</small>
                      </span>
                    </li>
                  )
                })}
              </ul>

              <div className="fin-sales__wrap">
                <table className="fin-compare__table fin-sales__table">
                  <thead>
                    <tr>
                      <th scope="col">תאריך</th>
                      <th scope="col">ממי / על מה</th>
                      <th scope="col">מקור</th>
                      <th scope="col">סכום</th>
                      <th scope="col">
                        <span className="visually-hidden">פעולות</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {inMonth.slice(0, shown).map((sale) => (
                      <tr key={`${sale.kind}-${sale.id}`}>
                        <td className="fin-sales__day">{dayLabel(sale.on)}</td>
                        <th scope="row">
                          {sale.kind === 'crm' && sale.leadId ? (
                            <Link to={`/business/crm?lead=${sale.leadId}`} className="fin-sales__who" title="פתיחת הכרטיס ב־CRM">
                              {sale.name || 'ליד בלי שם'}
                            </Link>
                          ) : (
                            <span className="fin-sales__who">{sale.note || 'הכנסה ממקור אחר'}</span>
                          )}
                          {sale.kind === 'crm' && sale.note && <small>{sale.note}</small>}
                          {sale.kind === 'other' && <small>נרשם ידנית</small>}
                        </th>
                        <td className="fin-sales__src">{CRM_SOURCE_LABEL[sale.source]}</td>
                        <td className="fin-sales__amount">
                          <Money value={sale.amount} />
                        </td>
                        <td className="fin-sales__actions">
                          {sale.kind === 'other' && (
                            <button type="button" className="icon-btn icon-btn--danger" onClick={() => void remove(sale)} aria-label={`מחיקת ההכנסה מ־${dayLabel(sale.on)}`} title="מחיקה">
                              <Icon name="trash" size={16} />
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {inMonth.length > shown && (
                <button type="button" className="btn btn--sm btn--ghost-light fin-sales__more" onClick={() => setShown((n) => n + PAGE * 4)}>
                  הצגת עוד ({inMonth.length - shown})
                </button>
              )}
            </>
          )}

          {single && (inMonth.length > 0 || !matches) && (
            <div className="fin-sales__check">
              {matches ? (
                <p>
                  <Icon name="check" size={16} /> שורות ההכנסה בטבלה לפי מקור תואמות לתשלומים של {monthLabel(month)}.
                  {others > 0 && (
                    <>
                      {' '}
                      בטבלה יש עוד <Money value={others} /> בשורות הכנסה אחרות.
                    </>
                  )}
                </p>
              ) : (
                <>
                  <p>
                    בטבלה, ההכנסות של {monthLabel(month)} הן <Money value={table ?? 0} />. התשלומים כאן: <Money value={total} />.
                  </p>
                  <button type="button" className="btn btn--sm btn--game" onClick={fill} disabled={!canFill}>
                    <Icon name="layers" size={15} /> להעביר לטבלה לפי מקור
                  </button>
                </>
              )}
            </div>
          )}
        </>
      )}
    </section>
  )
}
