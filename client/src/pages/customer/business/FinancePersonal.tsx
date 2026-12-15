import { useState } from 'react'
import { Icon } from '../../../components/Icon'
import { api, ApiError, errorMessage } from '../../../lib/api'
import { cellOrigin, isLessonLine, MAX_MONTH_MONEY, monthBefore, newId, parseAmount, signedShekels, totalsOf, TOO_MUCH_TEXT } from '../../../lib/business'
import { monthLabel, monthShort } from '../../../lib/game'
import type { FinanceDebt, FinanceKind, FinanceLine, FinancePersonal } from '../../../lib/types'
import { Money } from './FinanceParts'

// The customer's personal money (Yarin, 14 Dec: "personal and business income apart"): the income and the expenses
// of the home, and personal loans. It is its own table. Nothing of it goes into the business numbers.
// Its lines come from the "money map" lesson, and the customer can change and add here (a changed number stays theirs).
// It opens small: three numbers of the newest month. The lines, the loans and the editing open on a click.

const MAX_LINES = 60
const MAX_DEBTS = 20
const MAX_LEFT = 50_000_000
const KINDS: FinanceKind[] = ['income', 'fixed', 'expense', 'debt']
const KIND_TITLE: Record<FinanceKind, string> = { income: 'הכנסות אישיות', fixed: 'הוצאות קבועות', expense: 'הוצאות משתנות', debt: 'החזרי הלוואות' }
const KIND_LABEL: Record<FinanceKind, string> = { income: 'הכנסה', fixed: 'הוצאה קבועה', expense: 'הוצאה משתנה', debt: 'החזר הלוואה' }

type DraftLine = { id: string; kind: FinanceKind; name: string; cells: Record<string, string>; from: FinanceLine | null }
type DraftDebt = { id: string; name: string; left: string; monthly: string; origin?: string }
type Draft = { lines: DraftLine[]; debts: DraftDebt[] }

type Props = {
  personal: FinancePersonal
  /** The three months of the lesson (the columns to start from). */
  lessonMonths: string[]
  current: string
  onSaved: (personal: FinancePersonal) => void
  /** The table changed somewhere else: load the page again. */
  onStale: () => void
}

const text = (value: number | undefined) => (typeof value === 'number' ? String(value) : '')

export function FinancePersonalTable({ personal, lessonMonths, current, onSaved, onStale }: Props) {
  const [draft, setDraft] = useState<Draft | null>(null)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [shown, setShown] = useState(false)

  // The columns: the months of the lesson and every month that holds a number; with none, the last three months.
  const used = new Set([...lessonMonths, ...personal.lines.flatMap((l) => Object.keys(l.values))])
  const months = used.size ? [...used].filter((m) => m <= current).sort() : [monthBefore(monthBefore(current)), monthBefore(current), current]
  const totals = totalsOf(personal.lines, months)
  const empty = personal.lines.length === 0 && personal.debts.length === 0
  // The numbers at the top: the newest month that has personal income (else the newest month).
  const topMonth = [...months].reverse().find((m) => totals[m]?.income != null) ?? months[months.length - 1]!
  const top = totals[topMonth]
  const topOut = top?.expenses == null && top?.debt == null ? null : (top.expenses ?? 0) + (top.debt ?? 0)

  const open = () => {
    setDraft({
      lines: personal.lines.map((l) => ({ id: l.id, kind: l.kind, name: l.name, cells: Object.fromEntries(months.map((m) => [m, text(l.values[m])])), from: l })),
      debts: personal.debts.map((d) => ({ id: d.id, name: d.name, left: String(d.left), monthly: d.monthly === null ? '' : String(d.monthly), origin: d.origin })),
    })
    setError('')
    setShown(true)
  }
  const setLine = (id: string, change: Partial<DraftLine>) => setDraft((d) => d && { ...d, lines: d.lines.map((l) => (l.id === id ? { ...l, ...change } : l)) })
  const setDebt = (id: string, change: Partial<DraftDebt>) => setDraft((d) => d && { ...d, debts: d.debts.map((x) => (x.id === id ? { ...x, ...change } : x)) })

  const save = async () => {
    if (!draft) return
    const lines: FinanceLine[] = []
    for (const l of draft.lines) {
      const name = l.name.trim().slice(0, 60)
      const values: Record<string, number> = { ...(l.from?.values ?? {}) }
      for (const m of months) {
        const value = parseAmount(l.cells[m] ?? '')
        const where = `״${name || 'שורה בלי שם'}״, ${monthLabel(m)}`
        if (value === undefined || (value !== null && value < 0)) return setError(`${where}: כותבים רק סכום, למשל 4,500`)
        if (value !== null && value > MAX_MONTH_MONEY) return setError(`${where}: ${TOO_MUCH_TEXT}`)
        if (value === null) delete values[m]
        else values[m] = value
      }
      lines.push({ id: l.id, kind: l.kind, name, values })
    }
    const debts: FinanceDebt[] = []
    for (const d of draft.debts) {
      const name = d.name.trim().slice(0, 60)
      const left = parseAmount(d.left)
      const monthly = parseAmount(d.monthly)
      if (!name) return setError('תנו להלוואה שם, למשל ״משכנתה״')
      if (left === undefined || left === null || left < 0) return setError(`״${name}״: כמה נשאר לשלם? כתבו סכום`)
      if (left > MAX_LEFT) return setError(`״${name}״: הסכום גבוה מדי. בדקו שאין אפס מיותר.`)
      if (monthly === undefined || (monthly !== null && monthly < 0)) return setError(`״${name}״: ההחזר החודשי הוא סכום, למשל 1,500`)
      if (monthly !== null && monthly > MAX_MONTH_MONEY) return setError(`״${name}״: ${TOO_MUCH_TEXT}`)
      debts.push({ id: d.id, name, left: Math.round(left), monthly: monthly === null ? null : Math.round(monthly) })
    }
    setSaving(true)
    setError('')
    try {
      const res = await api<{ personal: FinancePersonal }>('/me/finance/personal', { method: 'PUT', body: { rev: personal.rev, lines, debts } })
      onSaved(res.personal)
      setDraft(null)
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        setDraft(null)
        onStale()
      } else setError(errorMessage(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <section className="panel fin-personal" id="fin-personal" aria-labelledby="fin-personal-title">
      <div className="fin-panel-head">
        <h2 id="fin-personal-title">
          <Icon name="home" size={18} /> הכסף האישי שלי
        </h2>
        {!draft && !empty && shown && (
          <button type="button" className="btn btn--sm btn--ghost-light" onClick={open}>
            <Icon name="edit" size={15} /> עריכה
          </button>
        )}
      </div>
      <p className="fin-panel-sub">ההכנסות וההוצאות של הבית, בנפרד מהעסק. הן לא נכנסות למדד העסק.</p>

      {!draft && !empty && (
        <>
          <ul className="stat-row tool-stats fin-lesson__stats" aria-label={monthLabel(topMonth)}>
            {(
              [
                ['הכנסות', top?.income],
                ['הוצאות והחזרים', topOut],
                ['נשאר', top?.income == null ? null : top.income - (topOut ?? 0)],
              ] as [string, number | null | undefined][]
            ).map(([label, value]) => (
              <li key={label}>
                <small>{label}</small>
                <b>{typeof value === 'number' ? signedShekels(value) : '—'}</b>
                <span>{monthShort(topMonth)}</span>
              </li>
            ))}
          </ul>
          <button type="button" className="fin-fold__toggle" aria-expanded={shown} onClick={() => setShown(!shown)}>
            <Icon name={shown ? 'chevronUp' : 'chevronDown'} size={16} /> {shown ? 'הסתרת הפירוט' : 'כל השורות וההלוואות'}
          </button>
        </>
      )}

      {empty && !draft && (
        <div className="fin-empty">
          <p>עוד אין כאן שורות. מה שתכתבו בשיעור ״מפת הכסף״ על הכסף האישי ייכנס לכאן לבד, ואפשר גם להוסיף כאן.</p>
          <button type="button" className="btn btn--sm btn--ghost-light" onClick={open}>
            <Icon name="plus" size={15} /> הוספת שורה אישית
          </button>
        </div>
      )}

      {!draft && !empty && shown && (
        <>
          <div className="fin-map__wrap">
            <table className="fin-map fin-map--lines">
              <caption className="visually-hidden">הכסף האישי לפי חודשים</caption>
              <thead>
                <tr>
                  <td />
                  {months.map((m) => (
                    <th scope="col" key={m}>
                      {monthShort(m)}
                    </th>
                  ))}
                </tr>
              </thead>
              {KINDS.map((kind) => {
                const lines = personal.lines.filter((l) => l.kind === kind)
                if (!lines.length) return null
                return (
                  <tbody key={kind}>
                    <tr className="fin-map__section">
                      <th scope="colgroup" colSpan={months.length + 1}>
                        {KIND_TITLE[kind]}
                      </th>
                    </tr>
                    {lines.map((l) => (
                      <tr key={l.id}>
                        <th scope="row">
                          {isLessonLine(l.origin) && (
                            <span className="fin-from" title="השורה הגיעה מהשיעור ״מפת הכסף״">
                              <Icon name="map" size={12} />
                              <span className="visually-hidden">מהשיעור: </span>
                            </span>
                          )}
                          {l.name || 'שורה בלי שם'}
                        </th>
                        {months.map((m) => {
                          const origin = cellOrigin(l, m)
                          return (
                            <td key={m} className={origin ? `is-${origin.mark}` : undefined} title={origin?.title}>
                              <Money value={l.values[m]} empty="—" />
                            </td>
                          )
                        })}
                      </tr>
                    ))}
                    {lines.length > 1 && (
                      <tr className="fin-map__strong">
                        <th scope="row">סך הכול</th>
                        {months.map((m) => (
                          <td key={m}>
                            <Money value={totals[m]?.[kind]} empty="—" />
                          </td>
                        ))}
                      </tr>
                    )}
                  </tbody>
                )
              })}
              <tfoot>
                <tr className="fin-map__strong">
                  <th scope="row">נשאר בסוף החודש</th>
                  {months.map((m) => {
                    const t = totals[m]
                    return (
                      <td key={m}>
                        <Money value={t?.income == null ? null : t.income - (t.expenses ?? 0) - (t.debt ?? 0)} empty="—" />
                      </td>
                    )
                  })}
                </tr>
              </tfoot>
            </table>
          </div>
          {personal.debts.length > 0 && (
            <ul className="fin-debts__list fin-personal__debts">
              {personal.debts.map((d) => (
                <li key={d.id}>
                  <div className="fin-debts__main">
                    <b>{d.name}</b>
                    <span>
                      נשאר לשלם {signedShekels(d.left)}
                      {d.monthly ? ` · ${signedShekels(d.monthly)} בחודש` : ''}
                    </span>
                    {isLessonLine(d.origin) && (
                      <span className="fin-chip fin-chip--info">
                        <Icon name="map" size={12} /> מהשיעור
                      </span>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </>
      )}

      {draft && (
        <form
          className="fin-personal__form"
          noValidate
          onSubmit={(e) => {
            e.preventDefault()
            void save()
          }}
        >
          {draft.lines.map((l) => (
            <fieldset className="fin-personal__line" key={l.id}>
              <legend className="visually-hidden">{l.name || 'שורה חדשה'}</legend>
              <div className="fin-personal__top">
                <input className="input" maxLength={60} placeholder="שם השורה, למשל שכר דירה" aria-label="שם השורה" value={l.name} onChange={(e) => setLine(l.id, { name: e.target.value })} />
                <select className="select" aria-label="סוג השורה" value={l.kind} onChange={(e) => setLine(l.id, { kind: e.target.value as FinanceKind })}>
                  {KINDS.map((k) => (
                    <option key={k} value={k}>
                      {KIND_LABEL[k]}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className="icon-btn icon-btn--danger"
                  aria-label={`מחיקת ${l.name || 'השורה'}`}
                  title="מחיקה"
                  onClick={() => setDraft((d) => d && { ...d, lines: d.lines.filter((x) => x.id !== l.id) })}
                >
                  <Icon name="trash" size={16} />
                </button>
              </div>
              <div className="fin-personal__cells">
                {months.map((m) => (
                  <label key={m}>
                    <span>{monthShort(m)}</span>
                    <input
                      className="input"
                      inputMode="decimal"
                      dir="ltr"
                      maxLength={20}
                      placeholder="—"
                      value={l.cells[m] ?? ''}
                      onChange={(e) => setLine(l.id, { cells: { ...l.cells, [m]: e.target.value } })}
                    />
                  </label>
                ))}
              </div>
            </fieldset>
          ))}
          {draft.lines.length < MAX_LINES && (
            <button
              type="button"
              className="btn btn--sm btn--ghost-light"
              onClick={() => setDraft((d) => d && { ...d, lines: [...d.lines, { id: newId(), kind: 'expense', name: '', cells: {}, from: null }] })}
            >
              <Icon name="plus" size={15} /> שורה אישית
            </button>
          )}

          <h3 className="fin-personal__sub">הלוואות והתחייבויות אישיות</h3>
          {draft.debts.map((d) => (
            <fieldset className="fin-personal__line" key={d.id}>
              <legend className="visually-hidden">{d.name || 'הלוואה חדשה'}</legend>
              <div className="fin-personal__top">
                <input className="input" maxLength={60} placeholder="שם, למשל הלוואה לרכב" aria-label="שם ההלוואה" value={d.name} onChange={(e) => setDebt(d.id, { name: e.target.value })} />
                <button
                  type="button"
                  className="icon-btn icon-btn--danger"
                  aria-label={`מחיקת ${d.name || 'ההלוואה'}`}
                  title="מחיקה"
                  onClick={() => setDraft((x) => x && { ...x, debts: x.debts.filter((y) => y.id !== d.id) })}
                >
                  <Icon name="trash" size={16} />
                </button>
              </div>
              <div className="fin-personal__cells">
                <label>
                  <span>נשאר לשלם</span>
                  <input className="input" inputMode="decimal" dir="ltr" maxLength={20} value={d.left} onChange={(e) => setDebt(d.id, { left: e.target.value })} />
                </label>
                <label>
                  <span>החזר חודשי</span>
                  <input className="input" inputMode="decimal" dir="ltr" maxLength={20} placeholder="—" value={d.monthly} onChange={(e) => setDebt(d.id, { monthly: e.target.value })} />
                </label>
              </div>
            </fieldset>
          ))}
          {draft.debts.length < MAX_DEBTS && (
            <button type="button" className="btn btn--sm btn--ghost-light" onClick={() => setDraft((d) => d && { ...d, debts: [...d.debts, { id: newId(), name: '', left: '', monthly: '' }] })}>
              <Icon name="plus" size={15} /> הלוואה אישית
            </button>
          )}

          {error && (
            <p className="fin-debts__error" role="alert">
              <Icon name="alert" size={15} /> {error}
            </p>
          )}
          <div className="fin-lesson__buttons">
            <button type="submit" className="btn btn--sm btn--game" disabled={saving}>
              <Icon name="check" size={15} /> {saving ? 'שומרים…' : 'שמירה'}
            </button>
            <button type="button" className="btn btn--sm btn--ghost-light" onClick={() => setDraft(null)} disabled={saving}>
              ביטול
            </button>
          </div>
        </form>
      )}
    </section>
  )
}
