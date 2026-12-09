import { useState, type FormEvent } from 'react'
import { Icon } from '../../../components/Icon'
import { Modal } from '../../../components/Modal'
import { errorMessage } from '../../../lib/api'
import { CRM_LOST_REASON_LABEL, CRM_LOST_REASONS, dayLabel, formatAmount, israelDay, MAX_MONTH_MONEY, parseAmount, TOO_MUCH_TEXT } from '../../../lib/business'
import { formatShekels } from '../../../lib/game'
import type { CrmLead, CrmLostReason } from '../../../lib/types'
import type { LeadFields } from './CrmDialog'

// The next step of a lead in one place, with no full card to open:
// - CrmOutcome: under a lead on today's list, "what happened" (talked, no answer, a message) and what comes next
//   (a day to try again, a booked call, a deal, no deal). One tap saves the log entry and the next day together.
// - CrmStepSheet: a short sheet after a stage change that needs one more detail: the deal value and the money that
//   came in (a deal), the reason (no deal), or the day (a booked call, a follow-up after the price).

export type Outcome = 'talked' | 'noanswer' | 'message'
/** What comes after the contact: a day to try again (null: no day), a booked call on a day, or a new stage. */
export type OutcomeNext = { day: string | null } | { meeting: string } | { status: 'won' | 'lost' | 'unfit' }
/** The stages that open the sheet. */
export type SheetStatus = 'won' | 'lost' | 'meeting' | 'followup'

const OUTCOMES: { key: Outcome; label: string; icon: 'phone' | 'x' | 'chat' }[] = [
  { key: 'talked', label: 'דיברנו', icon: 'phone' },
  { key: 'noanswer', label: 'לא ענו', icon: 'x' },
  { key: 'message', label: 'כתבתי הודעה', icon: 'chat' },
]

const NEXT_DAYS: { label: string; days: number }[] = [
  { label: 'מחר', days: 1 },
  { label: '3 ימים', days: 3 },
  { label: 'שבוע', days: 7 },
]

/** The day chips of a follow-up after the price. */
const FOLLOW_DAYS: { label: string; days: number }[] = [
  { label: 'מחר', days: 1 },
  { label: 'בעוד 3 ימים', days: 3 },
  { label: 'בעוד שבוע', days: 7 },
]

/** The day chips of a booked call: today counts too (a call later today). */
const CALL_DAYS: { label: string; days: number }[] = [
  { label: 'היום', days: 0 },
  { label: 'מחר', days: 1 },
  { label: 'בעוד 3 ימים', days: 3 },
]

/** What happened with a lead on today's list, and what comes next. Every button of the second part saves. */
export function CrmOutcome({ lead, first, onRecord }: { lead: CrmLead; first: Outcome; onRecord: (outcome: Outcome, note: string, next: OutcomeNext) => Promise<void> }) {
  const [outcome, setOutcome] = useState<Outcome>(first)
  const [note, setNote] = useState('')
  const [booking, setBooking] = useState(false)
  const [callDay, setCallDay] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const save = async (next: OutcomeNext) => {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await onRecord(outcome, note.trim(), next)
    } catch (err) {
      setError(errorMessage(err))
      setBusy(false)
    }
  }

  const reached = outcome !== 'noanswer'
  const group = `crm-outcome-${lead.id}`

  return (
    <div className="crm-outcome">
      <div className="crm-outcome__top">
        <div className="crm-act__kinds" role="radiogroup" aria-label={`מה היה עם ${lead.name}`}>
          {OUTCOMES.map((o) => (
            <label key={o.key} className={`crm-act__kind${outcome === o.key ? ' is-on' : ''}`}>
              <input type="radio" name={group} value={o.key} checked={outcome === o.key} onChange={() => setOutcome(o.key)} />
              <Icon name={o.icon} size={14} />
              {o.label}
            </label>
          ))}
        </div>
        <input
          className="input crm-outcome__note"
          value={note}
          maxLength={200}
          onChange={(e) => setNote(e.target.value)}
          placeholder={reached ? 'מה סיכמנו? (לא חובה)' : 'הערה (לא חובה)'}
          aria-label="הערה לרישום"
          enterKeyHint="done"
        />
      </div>

      {booking ? (
        <div className="crm-outcome__row" role="group" aria-label="מתי השיחה">
          <span className="crm-today__next-label">מתי השיחה?</span>
          {CALL_DAYS.map((d) => (
            <button key={d.days} type="button" className="crm-chip-btn" disabled={busy} onClick={() => void save({ meeting: israelDay(d.days) })}>
              {d.label}
            </button>
          ))}
          <input className="input crm-date crm-outcome__day" type="date" min={israelDay()} value={callDay} onChange={(e) => setCallDay(e.target.value)} aria-label="יום אחר" />
          <button type="button" className="crm-chip-btn crm-chip-btn--done" disabled={busy || !callDay} onClick={() => void save({ meeting: callDay })}>
            <Icon name="check" size={14} />
            שמירה
          </button>
          <button type="button" className="crm-link" onClick={() => setBooking(false)}>
            חזרה
          </button>
        </div>
      ) : (
        <>
          <div className="crm-outcome__row" role="group" aria-label="מתי לחזור שוב">
            <span className="crm-today__next-label">שוב בעוד</span>
            {NEXT_DAYS.map((n) => (
              <button key={n.days} type="button" className="crm-chip-btn" disabled={busy} onClick={() => void save({ day: israelDay(n.days) })}>
                {n.label}
              </button>
            ))}
            <button type="button" className="crm-chip-btn" disabled={busy} onClick={() => void save({ day: null })} title="רושם את מה שהיה, בלי יום לחזור">
              בלי תאריך
            </button>
          </div>
          <div className="crm-outcome__row" role="group" aria-label="או צעד בשלבים">
            <span className="crm-today__next-label">או</span>
            {reached && (
              <button type="button" className="crm-chip-btn crm-chip-btn--step" disabled={busy} onClick={() => setBooking(true)}>
                <Icon name="calendar" size={14} />
                נקבעה שיחה
              </button>
            )}
            {reached && (
              <button type="button" className="crm-chip-btn crm-chip-btn--done" disabled={busy} onClick={() => void save({ status: 'won' })}>
                <Icon name="trophy" size={14} />
                נסגר!
              </button>
            )}
            <button type="button" className="crm-chip-btn" disabled={busy} onClick={() => void save({ status: 'lost' })}>
              לא נסגר
            </button>
            <button type="button" className="crm-chip-btn" disabled={busy} onClick={() => void save({ status: 'unfit' })}>
              לא מתאים
            </button>
          </div>
        </>
      )}
      {error && (
        <p className="field__error" role="alert">
          {error}
        </p>
      )}
    </div>
  )
}

type Paid = 'none' | 'all' | 'part'

/**
 * The detail that a stage change asks for, right after it: the deal (its value and the money that came in), the reason
 * a deal did not close (and an optional day to try again later), or the day of a booked call or a follow-up.
 * "Later" closes it; the stage stays as it is.
 */
export function CrmStepSheet({
  lead,
  status,
  today,
  onClose,
  onFields,
  onPay,
}: {
  lead: CrmLead
  status: SheetStatus
  today: string
  onClose: () => void
  /** Saves fields of the lead. Throws when the server says no. */
  onFields: (changes: Partial<LeadFields>) => Promise<unknown>
  /** Records money that came in for the deal. Throws when the server says no. */
  onPay: (amount: number, on: string) => Promise<void>
}) {
  const [value, setValue] = useState(lead.value !== null ? formatAmount(lead.value) : '')
  const [paid, setPaid] = useState<Paid>('none')
  const [part, setPart] = useState('')
  const [reason, setReason] = useState<CrmLostReason | null>(lead.lostReason)
  /** For no deal: try again in this many days (null: not at all). Timing as the reason suggests three months. */
  const [again, setAgain] = useState<number | null>(lead.lostReason === 'timing' ? 91 : null)
  const [day, setDay] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const run = async (work: () => Promise<unknown>) => {
    setBusy(true)
    setError('')
    try {
      await work()
      onClose()
    } catch (err) {
      setError(errorMessage(err))
      setBusy(false)
    }
  }

  // ---------- A deal ----------
  const dealValue = parseAmount(value)
  const left = typeof dealValue === 'number' ? Math.max(0, dealValue - lead.collected) : 0
  const saveDeal = (e: FormEvent) => {
    e.preventDefault()
    if (dealValue === undefined || (dealValue !== null && dealValue < 0)) return setError('כתבו את שווי העסקה במספרים, למשל 4,500')
    if (dealValue !== null && dealValue > MAX_MONTH_MONEY) return setError(TOO_MUCH_TEXT)
    let pay = 0
    if (paid === 'all') {
      if (dealValue === null) return setError('כתבו קודם את שווי העסקה')
      pay = left
    } else if (paid === 'part') {
      const amount = parseAmount(part)
      if (amount === undefined || amount === null || amount < 1) return setError('כמה שולם? כתבו סכום, למשל 1,500')
      if (amount > MAX_MONTH_MONEY) return setError(TOO_MUCH_TEXT)
      pay = amount
    }
    void run(async () => {
      if (dealValue !== lead.value) await onFields({ value: dealValue })
      if (pay > 0) await onPay(pay, today)
    })
  }

  // ---------- No deal ----------
  const pickReason = (r: CrmLostReason) => {
    setReason(r)
    if (r === 'timing' && again === null) setAgain(91)
  }
  const saveLost = (e: FormEvent) => {
    e.preventDefault()
    void run(() => onFields({ lostReason: reason, ...(again ? { followUpOn: israelDay(again) } : {}) }))
  }

  // ---------- A day ----------
  const saveDay = (next: string) => {
    if (!next) return
    void run(() => onFields({ followUpOn: next }))
  }

  const title =
    status === 'won' ? `עסקה עם ${lead.name}` : status === 'lost' ? `${lead.name} לא נסגר/ה` : status === 'meeting' ? `שיחה עם ${lead.name}` : `פולואפ אל ${lead.name}`
  const formId = `crm-step-${lead.id}`
  const footer =
    status === 'won' || status === 'lost' ? (
      <>
        <span className="crm-dialog__spacer" />
        <button type="button" className="btn btn--ghost-light" onClick={onClose} disabled={busy}>
          אחר כך
        </button>
        <button type="submit" form={formId} className="btn btn--game" disabled={busy}>
          <Icon name="check" size={16} />
          שמירה
        </button>
      </>
    ) : (
      <>
        <span className="crm-dialog__spacer" />
        <button type="button" className="btn btn--ghost-light" onClick={onClose} disabled={busy}>
          אחר כך
        </button>
      </>
    )

  return (
    <Modal open onClose={onClose} title={title} footer={footer}>
      {status === 'won' && (
        <form id={formId} className="crm-step" onSubmit={saveDeal} noValidate>
          <p className="crm-step__lead">
            <Icon name="trophy" size={17} />
            כל הכבוד! עוד שני פרטים, והעסקה נכנסת למספרים של החודש.
          </p>
          <label className="field">
            <span className="field__label">
              שווי העסקה <small>(₪)</small>
            </span>
            <input className="input crm-dialog__money" inputMode="decimal" autoFocus={lead.value === null} value={value} placeholder="למשל 4,500" onChange={(e) => setValue(e.target.value)} />
          </label>
          <fieldset className="crm-step__group">
            <legend className="field__label">
              כמה כסף כבר נכנס? {lead.collected > 0 && <small>(נגבו עד עכשיו {formatShekels(lead.collected)})</small>}
            </legend>
            <div className="crm-act__kinds" role="radiogroup">
              {(
                [
                  ['none', 'עוד לא'],
                  ['all', lead.collected > 0 ? 'כל היתרה' : 'הכול'],
                  ['part', 'חלק'],
                ] as const
              ).map(([key, label]) => (
                <label key={key} className={`crm-act__kind${paid === key ? ' is-on' : ''}`}>
                  <input type="radio" name={`${formId}-paid`} value={key} checked={paid === key} onChange={() => setPaid(key)} />
                  {label}
                  {key === 'all' && left > 0 && <small className="crm-step__sum">{formatShekels(left)}</small>}
                </label>
              ))}
            </div>
            {paid === 'part' && (
              <input className="input crm-dialog__money crm-step__part" inputMode="decimal" autoFocus value={part} placeholder="כמה נכנס, ₪" aria-label="כמה כסף נכנס, בשקלים" onChange={(e) => setPart(e.target.value)} />
            )}
            <span className="field__hint">
              {paid === 'none' ? 'כשהכסף ייכנס, רושמים אותו בכרטיס של הפנייה.' : `התשלום נרשם להיום, ${dayLabel(today)}, ומופיע בדף הכספים עם המקור של הפנייה.`}
            </span>
          </fieldset>
          {error && (
            <p className="field__error" role="alert">
              {error}
            </p>
          )}
        </form>
      )}

      {status === 'lost' && (
        <form id={formId} className="crm-step" onSubmit={saveLost} noValidate>
          <fieldset className="crm-step__group">
            <legend className="field__label">למה זה לא נסגר?</legend>
            <div className="crm-step__chips" role="radiogroup">
              {CRM_LOST_REASONS.map((r) => (
                <label key={r} className={`crm-stage-pick crm-stage-pick--lost${reason === r ? ' is-on' : ''}`}>
                  <input type="radio" name={`${formId}-reason`} value={r} checked={reason === r} onChange={() => pickReason(r)} />
                  {CRM_LOST_REASON_LABEL[r]}
                </label>
              ))}
            </div>
            <span className="field__hint">כשיש כמה פניות, רואים ב״מה עובד״ מה הסיבה שחוזרת הכי הרבה.</span>
          </fieldset>
          <fieldset className="crm-step__group">
            <legend className="field__label">לנסות שוב בעתיד?</legend>
            <div className="crm-act__kinds" role="radiogroup">
              {(
                [
                  [null, 'לא'],
                  [30, 'בעוד חודש'],
                  [91, 'בעוד 3 חודשים'],
                ] as const
              ).map(([days, label]) => (
                <label key={label} className={`crm-act__kind${again === days ? ' is-on' : ''}`}>
                  <input type="radio" name={`${formId}-again`} checked={again === days} onChange={() => setAgain(days)} />
                  {label}
                </label>
              ))}
            </div>
            {again !== null && <span className="field__hint">ב־{dayLabel(israelDay(again))} הפנייה תחזור לרשימה של היום.</span>}
          </fieldset>
          {error && (
            <p className="field__error" role="alert">
              {error}
            </p>
          )}
        </form>
      )}

      {(status === 'meeting' || status === 'followup') && (
        <div className="crm-step">
          <p className="crm-step__lead">
            <Icon name="calendar" size={17} />
            {status === 'meeting' ? 'מתי השיחה? ביום הזה הפנייה תופיע ברשימה של היום.' : 'הם שמעו את המחיר. מתי לחזור אליהם?'}
          </p>
          <div className="crm-step__chips">
            {(status === 'meeting' ? CALL_DAYS : FOLLOW_DAYS).map((d) => (
              <button key={d.days} type="button" className="crm-chip-btn" disabled={busy} onClick={() => saveDay(israelDay(d.days))}>
                {d.label}
              </button>
            ))}
          </div>
          <div className="crm-step__other">
            <input className="input crm-date" type="date" min={today} value={day} onChange={(e) => setDay(e.target.value)} aria-label="יום אחר" />
            <button type="button" className="btn btn--sm btn--game" disabled={busy || !day} onClick={() => saveDay(day)}>
              <Icon name="check" size={15} />
              שמירה
            </button>
          </div>
          {error && (
            <p className="field__error" role="alert">
              {error}
            </p>
          )}
        </div>
      )}
    </Modal>
  )
}
