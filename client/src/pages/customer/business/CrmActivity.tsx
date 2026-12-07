import { useState, type FormEvent } from 'react'
import { Icon } from '../../../components/Icon'
import { errorMessage } from '../../../lib/api'
import { CRM_LOG_ICON, CRM_LOG_KINDS, CRM_LOG_LABEL, dayLabel, formatAmount, parseAmount } from '../../../lib/business'
import { formatShekels } from '../../../lib/game'
import type { CrmLead, CrmLogKind } from '../../../lib/types'

// The lead card's log (calls, meetings, messages) and the money that came in for the deal.
// Each entry saves at once, apart from the "save" button of the card.

/** Sends one change of the log or the payments: a path under the lead ("/log", "/payments/<id>") and a method. */
export type SendActivity = (path: string, method: 'POST' | 'DELETE', body?: Record<string, unknown>) => Promise<void>

const LOG_SHOWN = 5

export function CrmLog({ lead, today, send }: { lead: CrmLead; today: string; send: SendActivity }) {
  const [kind, setKind] = useState<CrmLogKind>('call')
  const [on, setOn] = useState(today)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [all, setAll] = useState(false)
  const [confirm, setConfirm] = useState<string | null>(null)

  async function add(e: FormEvent) {
    e.preventDefault()
    if (!on) {
      setError('מתי זה היה?')
      return
    }
    setBusy(true)
    setError(null)
    try {
      await send('/log', 'POST', { kind, on, note: note.trim() })
      setNote('')
      setOn(today)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  async function remove(id: string) {
    if (confirm !== id) {
      setConfirm(id)
      return
    }
    setConfirm(null)
    try {
      await send(`/log/${id}`, 'DELETE')
    } catch (err) {
      setError(errorMessage(err))
    }
  }

  const shown = all ? lead.log : lead.log.slice(0, LOG_SHOWN)
  const moves = lead.status === 'new' || lead.status === 'talking' || lead.status === 'fit'

  return (
    <section className="crm-act" aria-labelledby="crm-log-title">
      <h3 id="crm-log-title" className="crm-act__title">
        <Icon name="phone" size={16} />
        יומן קשר
        {lead.log.length > 0 && <small>{lead.log.length === 1 ? 'רישום אחד' : `${lead.log.length} רישומים`}</small>}
      </h3>

      <form className="crm-act__form crm-act__form--log" onSubmit={add} noValidate>
        <div className="crm-act__kinds" role="radiogroup" aria-label="מה היה">
          {CRM_LOG_KINDS.map((k) => (
            <label key={k} className={`crm-act__kind${kind === k ? ' is-on' : ''}`}>
              <input type="radio" name="crm-log-kind" value={k} checked={kind === k} onChange={() => setKind(k)} />
              <Icon name={CRM_LOG_ICON[k]} size={14} />
              {CRM_LOG_LABEL[k]}
            </label>
          ))}
        </div>
        <input className="input crm-date crm-act__day-input" type="date" value={on} max={today} onChange={(e) => setOn(e.target.value)} aria-label="מתי" />
        <input className="input crm-act__note-input" value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} placeholder="מה היה? (לא חובה)" aria-label="מה היה" />
        <button type="submit" className="btn btn--sm btn--game crm-act__go" disabled={busy}>
          <Icon name="plus" size={15} />
          רישום
        </button>
      </form>
      {error && (
        <p className="field__error" role="alert">
          {error}
        </p>
      )}
      {moves && <p className="crm-act__hint">שיחה מעבירה פנייה חדשה לשלב "בשיחה", ופגישה מעבירה אותה לשלב "נקבעה שיחה". פולואפ נשמר בהיסטוריה בלי לשנות שלב.</p>}

      {lead.log.length > 0 && (
        <ul className="crm-act__list">
          {shown.map((entry) => (
            <li key={entry.id} className="crm-act__item">
              <Icon name={CRM_LOG_ICON[entry.kind]} size={15} />
              <b>{CRM_LOG_LABEL[entry.kind]}</b>
              <span className="crm-act__day">{entry.on === today ? 'היום' : dayLabel(entry.on)}</span>
              <span className="crm-act__text">{entry.note}</span>
              <button
                type="button"
                className={`crm-act__remove${confirm === entry.id ? ' is-confirm' : ''}`}
                onClick={() => void remove(entry.id)}
                onBlur={() => setConfirm((c) => (c === entry.id ? null : c))}
                aria-label={confirm === entry.id ? 'לחצו שוב כדי למחוק' : `מחיקת ה${CRM_LOG_LABEL[entry.kind]} מ־${dayLabel(entry.on)}`}
              >
                {confirm === entry.id ? 'למחוק?' : <Icon name="x" size={14} />}
              </button>
            </li>
          ))}
        </ul>
      )}
      {lead.log.length > LOG_SHOWN && (
        <button type="button" className="crm-more" onClick={() => setAll((a) => !a)}>
          {all ? 'פחות' : `הצגת כל ${lead.log.length}`}
        </button>
      )}
    </section>
  )
}

export function CrmPayments({ lead, today, send }: { lead: CrmLead; today: string; send: SendActivity }) {
  const [amount, setAmount] = useState('')
  const [on, setOn] = useState(today)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [confirm, setConfirm] = useState<string | null>(null)

  const left = lead.value !== null ? Math.max(0, lead.value - lead.collected) : 0

  async function add(e: FormEvent) {
    e.preventDefault()
    const value = parseAmount(amount)
    if (value === undefined || value === null || value < 1) {
      setError('כתבו סכום במספרים, למשל 1,500')
      return
    }
    if (!on) {
      setError('מתי הכסף נכנס?')
      return
    }
    setBusy(true)
    setError(null)
    try {
      await send('/payments', 'POST', { amount: value, on })
      setAmount('')
      setOn(today)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  async function remove(id: string) {
    if (confirm !== id) {
      setConfirm(id)
      return
    }
    setConfirm(null)
    try {
      await send(`/payments/${id}`, 'DELETE')
    } catch (err) {
      setError(errorMessage(err))
    }
  }

  return (
    <section className="crm-act" aria-labelledby="crm-pay-title">
      <h3 id="crm-pay-title" className="crm-act__title">
        <Icon name="wallet" size={16} />
        כסף שנכנס
      </h3>
      <p className="crm-act__sum">
        {lead.value !== null ? (
          <>
            נגבו <b>{formatShekels(lead.collected)}</b> מתוך {formatShekels(lead.value)}
            {left > 0 ? ` · נשארו ${formatShekels(left)}` : lead.collected > 0 ? ' · הכול נגבה' : ''}
          </>
        ) : (
          <>
            נגבו <b>{formatShekels(lead.collected)}</b>. הוסיפו את שווי העסקה כדי לראות כמה נשאר.
          </>
        )}
      </p>

      <form className="crm-act__form crm-act__form--pay" onSubmit={add} noValidate>
        <input
          className="input crm-dialog__money crm-act__amount"
          inputMode="decimal"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          placeholder="סכום ₪"
          aria-label="כמה נכנס, בשקלים"
        />
        <input className="input crm-date crm-act__day-input" type="date" value={on} max={today} onChange={(e) => setOn(e.target.value)} aria-label="מתי הכסף נכנס" />
        <button type="submit" className="btn btn--sm btn--game crm-act__go" disabled={busy}>
          <Icon name="plus" size={15} />
          רישום תשלום
        </button>
        {left > 0 && (
          <button type="button" className="crm-quick-days__btn" onClick={() => setAmount(formatAmount(left))}>
            כל היתרה ({formatShekels(left)})
          </button>
        )}
      </form>
      {error && (
        <p className="field__error" role="alert">
          {error}
        </p>
      )}

      {lead.payments.length > 0 && (
        <ul className="crm-act__list">
          {lead.payments.map((p) => (
            <li key={p.id} className="crm-act__item">
              <Icon name="check" size={15} />
              <b>{formatShekels(p.amount)}</b>
              <span className="crm-act__day">{p.on === today ? 'היום' : dayLabel(p.on)}</span>
              <span className="crm-act__text" />
              <button
                type="button"
                className={`crm-act__remove${confirm === p.id ? ' is-confirm' : ''}`}
                onClick={() => void remove(p.id)}
                onBlur={() => setConfirm((c) => (c === p.id ? null : c))}
                aria-label={confirm === p.id ? 'לחצו שוב כדי למחוק' : `מחיקת התשלום של ${formatShekels(p.amount)}`}
              >
                {confirm === p.id ? 'למחוק?' : <Icon name="x" size={14} />}
              </button>
            </li>
          ))}
        </ul>
      )}
      <p className="crm-act__hint">כל תשלום נספר בחודש שבו נכנס. שווי העסקה הוא המחזור, והתשלומים הם הכסף שכבר בבנק.</p>
    </section>
  )
}
