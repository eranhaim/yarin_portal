import { useState, type FormEvent } from 'react'
import { Icon } from '../../../components/Icon'
import { MAX_MONTH_MONEY, newId, parseAmount, signedShekels, TOO_MUCH_TEXT } from '../../../lib/business'
import type { FinanceDebt } from '../../../lib/types'

// Loans and debts: what is left to pay, the monthly payment, and about when it ends.
// The payment of each month goes into the table (the debt repayments part): it comes off the cash flow, not the profit.

const MAX_DEBTS = 20
const MAX_LEFT = 50_000_000

type Draft = { id: string | null; name: string; left: string; monthly: string }

/** "about 8 more months" from what is left and the monthly payment. */
function monthsLeft(debt: FinanceDebt) {
  if (!debt.monthly || debt.left <= 0) return null
  const n = Math.ceil(debt.left / debt.monthly)
  if (n > 120) return 'יותר מ־10 שנים'
  if (n === 1) return 'עוד חודש אחד'
  return `עוד כ־${n} חודשים`
}

/** `added`: the debt that is new, so the table gets a repayment line for it. */
export function FinanceDebts({ debts, onChange }: { debts: FinanceDebt[]; onChange: (debts: FinanceDebt[], added?: FinanceDebt) => void }) {
  const [draft, setDraft] = useState<Draft | null>(null)
  const [error, setError] = useState('')
  const left = debts.reduce((sum, d) => sum + d.left, 0)
  const monthly = debts.reduce((sum, d) => sum + (d.monthly ?? 0), 0)

  const open = (debt?: FinanceDebt) => {
    setDraft(debt ? { id: debt.id, name: debt.name, left: String(debt.left), monthly: debt.monthly === null ? '' : String(debt.monthly) } : { id: null, name: '', left: '', monthly: '' })
    setError('')
  }

  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (!draft) return
    const name = draft.name.trim().slice(0, 60)
    const leftValue = parseAmount(draft.left)
    const monthlyValue = parseAmount(draft.monthly)
    if (!name) return setError('תנו לחוב שם, למשל ״הלוואה מהבנק״')
    if (leftValue === undefined || leftValue === null || leftValue < 0) return setError('כמה נשאר לשלם? כתבו סכום, למשל 45,000')
    if (leftValue > MAX_LEFT) return setError('הסכום גבוה מדי. בדקו שאין אפס מיותר.')
    if (monthlyValue === undefined || (monthlyValue !== null && monthlyValue < 0)) return setError('ההחזר החודשי הוא סכום, למשל 1,500')
    if (monthlyValue !== null && monthlyValue > MAX_MONTH_MONEY) return setError(TOO_MUCH_TEXT)
    const origin = debts.find((d) => d.id === draft.id)?.origin
    const debt: FinanceDebt = { id: draft.id ?? newId(), name, left: Math.round(leftValue), monthly: monthlyValue === null ? null : Math.round(monthlyValue), ...(origin ? { origin } : {}) }
    if (draft.id) onChange(debts.map((d) => (d.id === draft.id ? debt : d)))
    else onChange([...debts, debt], debt)
    setDraft(null)
  }

  return (
    <section className="panel fin-debts" aria-labelledby="fin-debts-title">
      <div className="fin-panel-head">
        <h2 id="fin-debts-title">
          <Icon name="briefcase" size={18} /> חובות והתחייבויות
        </h2>
        {debts.length > 0 && !draft && debts.length < MAX_DEBTS && (
          <button type="button" className="btn btn--sm btn--ghost-light" onClick={() => open()}>
            <Icon name="plus" size={15} /> הוספה
          </button>
        )}
      </div>
      <p className="fin-panel-sub">הלוואות, חובות לספקים ותשלומים פתוחים. ההחזר החודשי יורד מהתזרים, לא מהרווח.</p>

      {debts.length === 0 && !draft && (
        <div className="fin-empty">
          <p>אין חובות רשומים. יש הלוואה או חוב? רשמו אותם כאן, ותראו כמה נשאר ומתי זה נגמר.</p>
          <button type="button" className="btn btn--sm btn--ghost-light" onClick={() => open()}>
            <Icon name="plus" size={15} /> הוספת חוב או הלוואה
          </button>
        </div>
      )}

      {debts.length > 0 && (
        <ul className="fin-debts__list">
          {debts.map((debt) => (
            <li key={debt.id} className={draft?.id === debt.id ? 'is-editing' : undefined}>
              <div className="fin-debts__main">
                <b>{debt.name || 'חוב בלי שם'}</b>
                <span>
                  נשארו <bdi dir="ltr">{signedShekels(debt.left)}</bdi>
                  {debt.monthly ? (
                    <>
                      {' · '}
                      <bdi dir="ltr">{signedShekels(debt.monthly)}</bdi> בחודש
                    </>
                  ) : null}
                </span>
                {debt.left <= 0 ? (
                  <span className="fin-chip fin-chip--good">
                    <Icon name="check" size={13} /> שולם
                  </span>
                ) : (
                  monthsLeft(debt) && <small>{monthsLeft(debt)}</small>
                )}
                {debt.origin?.startsWith('l02:') && !debt.origin.startsWith('l02:gone:') && (
                  <span className="fin-chip fin-chip--info" title="החוב הגיע מהשיעור ״מפת הכסף״. תיקון בשיעור מעדכן אותו, חוץ ממה ששיניתם כאן.">
                    <Icon name="map" size={12} /> מהשיעור
                  </span>
                )}
              </div>
              <div className="fin-debts__actions">
                <button type="button" className="icon-btn" onClick={() => open(debt)} aria-label={`עריכת ${debt.name || 'החוב'}`} title="עריכה">
                  <Icon name="edit" size={16} />
                </button>
                <button
                  type="button"
                  className="icon-btn icon-btn--danger"
                  onClick={() => onChange(debts.filter((d) => d.id !== debt.id))}
                  aria-label={`מחיקת ${debt.name || 'החוב'}`}
                  title="מחיקה"
                >
                  <Icon name="trash" size={16} />
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}

      {draft && (
        <form className="fin-debts__form" onSubmit={submit} noValidate>
          <label className="field">
            <span className="field__label">שם</span>
            <input className="input" maxLength={60} autoFocus placeholder="הלוואה מהבנק" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
          </label>
          <label className="field">
            <span className="field__label">נשאר לשלם (₪)</span>
            <input className="input" inputMode="decimal" dir="ltr" maxLength={20} placeholder="45,000" value={draft.left} onChange={(e) => setDraft({ ...draft, left: e.target.value })} />
          </label>
          <label className="field">
            <span className="field__label">החזר חודשי (₪)</span>
            <input className="input" inputMode="decimal" dir="ltr" maxLength={20} placeholder="1,500" value={draft.monthly} onChange={(e) => setDraft({ ...draft, monthly: e.target.value })} />
          </label>
          {error && (
            <p className="fin-debts__error" role="alert">
              <Icon name="alert" size={15} /> {error}
            </p>
          )}
          <div className="fin-debts__buttons">
            <button type="submit" className="btn btn--sm btn--game">
              <Icon name="check" size={15} /> {draft.id ? 'שמירה' : 'הוספה'}
            </button>
            <button type="button" className="btn btn--sm btn--ghost-light" onClick={() => setDraft(null)}>
              ביטול
            </button>
          </div>
        </form>
      )}

      {debts.length > 0 && (
        <p className="fin-debts__total">
          <span>
            סך הכול נשארו <b dir="ltr">{signedShekels(left)}</b>
          </span>
          {monthly > 0 && (
            <span>
              החזרים של <b dir="ltr">{signedShekels(monthly)}</b> בחודש
            </span>
          )}
        </p>
      )}
      {debts.length > 0 && <p className="fin-panel-sub">את ההחזר של כל חודש רושמים בטבלה, בחלק ״החזרי חובות״, כדי שהתזרים יהיה מדויק.</p>}
    </section>
  )
}
