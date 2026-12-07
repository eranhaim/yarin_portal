import { useMemo, useState, type ReactNode } from 'react'
import { Link } from 'react-router'
import { Icon } from '../../../components/Icon'
import { api, errorMessage } from '../../../lib/api'
import { MAX_MONTH_MONEY, measuredPlan, parseAmount, PLAN_DEFAULTS, PLAN_MIN_CALLS, PLAN_MIN_DEALS, PLAN_MIN_LEADS, planNumbers, planProgress } from '../../../lib/business'
import { formatShekels } from '../../../lib/game'
import type { CrmLead, SalesPlan, SalesPlanInput } from '../../../lib/types'

// The conversion calculator (Yarin, 7 Dec: "מחשבון המרה ויעדי פעילות"). The customer sets a monthly income goal, the
// average deal and two rates; the page shows the clients, sales calls and leads it takes in a month and in a week,
// next to the real rates of the CRM when there are enough of them. A saved goal goes to Adi, who compares the week's
// work with it. The goal is the value of the deals: not the money received, and not the profit.

type Draft = { income: string; deal: string; closeRate: number; callRate: number; weeks: number }

const WEEKS = [1, 2, 3, 4, 5]

const toDraft = (p: SalesPlanInput): Draft => ({ income: String(p.income), deal: String(p.deal), closeRate: p.closeRate, callRate: p.callRate, weeks: p.weeks })

/** A whole amount of ₪ from 1 to the monthly limit, or the reason it is not one. */
function amountOf(raw: string): { value: number | null; error: string | null } {
  const v = parseAmount(raw)
  if (v === null) return { value: null, error: null }
  if (v === undefined || v <= 0) return { value: null, error: 'כתבו סכום בשקלים' }
  if (v > MAX_MONTH_MONEY) return { value: null, error: 'יותר מ־5 מיליון ₪? בדקו שאין אפס מיותר.' }
  return { value: Math.round(v), error: null }
}

const count = (n: number, one: string, many: string) => (n === 1 ? one : `${n.toLocaleString('he-IL')} ${many}`)

export function CrmPlan({
  leads,
  today,
  saved,
  financeGoal,
  onSaved,
}: {
  leads: CrmLead[]
  today: string
  saved: SalesPlan | null
  /** The income goal of this month on the money page, if there is one. */
  financeGoal: number | null
  onSaved: (plan: SalesPlan | null) => void
}) {
  const measured = useMemo(() => measuredPlan(leads, today), [leads, today])
  const progress = useMemo(() => planProgress(leads, today), [leads, today])
  const [draft, setDraft] = useState<Draft>(() =>
    saved
      ? toDraft(saved)
      : {
          income: financeGoal ? String(financeGoal) : '',
          deal: measured.deal ? String(measured.deal) : '',
          closeRate: Math.max(1, measured.closeRate ?? PLAN_DEFAULTS.closeRate),
          callRate: Math.max(1, measured.callRate ?? PLAN_DEFAULTS.callRate),
          weeks: PLAN_DEFAULTS.weeks,
        },
  )
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState<{ text: string; undo?: SalesPlan; error?: boolean } | null>(null)

  const income = amountOf(draft.income)
  const deal = amountOf(draft.deal)
  const input: SalesPlanInput | null =
    income.value !== null && deal.value !== null ? { income: income.value, deal: deal.value, closeRate: draft.closeRate, callRate: draft.callRate, weeks: draft.weeks } : null
  const numbers = input ? planNumbers(input) : null
  const dirty = input !== null && (!saved || (['income', 'deal', 'closeRate', 'callRate', 'weeks'] as const).some((k) => saved[k] !== input[k]))
  // Yarin: when the CRM does not have enough real numbers yet, say that the calculator is an assumption only.
  const realRates = measured.closeRate !== null && measured.callRate !== null && measured.closeRate === draft.closeRate && measured.callRate === draft.callRate

  const set = (patch: Partial<Draft>) => {
    setDraft((d) => ({ ...d, ...patch }))
    setStatus(null)
  }

  const save = async () => {
    if (!input || busy) return
    setBusy(true)
    try {
      const res = await api<{ plan: SalesPlan }>('/me/crm/plan', { method: 'PUT', body: input })
      onSaved(res.plan)
      setStatus({ text: 'היעד נשמר. עדי תשווה את העבודה של כל שבוע ליעד השבועי.' })
    } catch (err) {
      setStatus({ text: errorMessage(err), error: true })
    } finally {
      setBusy(false)
    }
  }

  const remove = async () => {
    if (!saved || busy) return
    setBusy(true)
    try {
      await api('/me/crm/plan', { method: 'DELETE' })
      onSaved(null)
      setStatus({ text: 'היעד נמחק. עדי לא תשווה יותר את העבודה ליעד.', undo: saved })
    } catch (err) {
      setStatus({ text: errorMessage(err), error: true })
    } finally {
      setBusy(false)
    }
  }

  const restore = async (plan: SalesPlan) => {
    setBusy(true)
    try {
      const { savedAt: _savedAt, ...body } = plan
      const res = await api<{ plan: SalesPlan }>('/me/crm/plan', { method: 'PUT', body })
      onSaved(res.plan)
      setDraft(toDraft(res.plan))
      setStatus(null)
    } catch (err) {
      setStatus({ text: errorMessage(err), error: true })
    } finally {
      setBusy(false)
    }
  }

  const rateField = (key: 'closeRate' | 'callRate', label: string, real: number | null, missing: ReactNode) => (
    <div className="crm-plan__rate">
      <label className="crm-plan__rate-head" htmlFor={`crm-plan-${key}`}>
        <span className="field__label">{label}</span>
        <b dir="ltr">{draft[key]}%</b>
      </label>
      <input
        id={`crm-plan-${key}`}
        className="crm-plan__range"
        type="range"
        min={1}
        max={100}
        step={1}
        value={draft[key]}
        aria-valuetext={`${draft[key]}%`}
        onChange={(e) => set({ [key]: Number(e.target.value) })}
      />
      {real !== null ? (
        <p className="crm-plan__real">
          <Icon name="chart" size={14} />
          <span>
            ב־CRM שלכם: <b dir="ltr">{real}%</b>
          </span>
          {real !== draft[key] && (
            <button type="button" className="crm-plan__use" onClick={() => set({ [key]: Math.max(1, real) })}>
              להשתמש במספר הזה
            </button>
          )}
        </p>
      ) : (
        <p className="crm-plan__real crm-plan__real--none">{missing}</p>
      )}
    </div>
  )

  const weekRow = (label: string, done: number, goal: number) => {
    const met = done >= goal
    return (
      <li className={met ? 'is-met' : ''}>
        <span>{label}</span>
        <span className="crm-plan__track" aria-hidden="true">
          <i style={{ width: `${Math.min(100, goal > 0 ? (done / goal) * 100 : 0)}%` }} />
        </span>
        <b>
          {done} / {goal}
        </b>
        {met ? <Icon name="check" size={15} /> : <span className="crm-plan__gap">עוד {goal - done}</span>}
      </li>
    )
  }

  return (
    <section className="panel crm-plan" id="crm-plan" aria-labelledby="crm-plan-title">
      <header className="crm-numbers__head">
        <div>
          <h2 id="crm-plan-title" className="panel__title">
            <Icon name="target" size={20} />
            מחשבון יעדים: כמה פניות צריך
          </h2>
          <p>כתבו כמה אתם רוצים למכור בחודש. המחשבון מראה כמה לקוחות, שיחות מכירה ופניות צריך בחודש ובכל שבוע. שנו את המספרים ובדקו תרחישים.</p>
        </div>
        {saved && (
          <span className="crm-plan__badge">
            <Icon name="check" size={15} />
            יש לכם יעד שמור · עדי עוקבת
          </span>
        )}
      </header>

      <div className="crm-plan__grid">
        <div className="crm-plan__inputs">
          <div className="crm-plan__money">
            <label className="field">
              <span className="field__label">יעד הכנסה חודשי (₪)</span>
              <input
                className="input"
                inputMode="decimal"
                dir="ltr"
                maxLength={20}
                placeholder="15,000"
                value={draft.income}
                aria-invalid={income.error ? true : undefined}
                onChange={(e) => set({ income: e.target.value })}
              />
              {income.error ? (
                <span className="field__error">{income.error}</span>
              ) : (
                financeGoal !== null &&
                income.value !== financeGoal && (
                  <span className="field__hint">
                    בעמוד הכסף היעד הוא {formatShekels(financeGoal)}.{' '}
                    <button type="button" className="crm-plan__use" onClick={() => set({ income: String(financeGoal) })}>
                      להשתמש בו
                    </button>
                  </span>
                )
              )}
            </label>
            <label className="field">
              <span className="field__label">מחיר ממוצע לעסקה (₪)</span>
              <input
                className="input"
                inputMode="decimal"
                dir="ltr"
                maxLength={20}
                placeholder="2,000"
                value={draft.deal}
                aria-invalid={deal.error ? true : undefined}
                onChange={(e) => set({ deal: e.target.value })}
              />
              {deal.error ? (
                <span className="field__error">{deal.error}</span>
              ) : measured.deal !== null ? (
                deal.value !== measured.deal && (
                  <span className="field__hint">
                    העסקה הממוצעת ב־CRM: {formatShekels(measured.deal)}.{' '}
                    <button type="button" className="crm-plan__use" onClick={() => set({ deal: String(measured.deal) })}>
                      להשתמש בה
                    </button>
                  </span>
                )
              ) : (
                <span className="field__hint">
                  {measured.deals === 0 ? 'אחרי 3 עסקאות עם שווי ב־CRM נראה כאן את הממוצע שלכם.' : `יש ${count(measured.deals, 'עסקה אחת', 'עסקאות')} עם שווי ב־CRM. מ־${PLAN_MIN_DEALS} נראה כאן ממוצע.`}
                </span>
              )}
            </label>
          </div>

          {rateField(
            'closeRate',
            'אחוז סגירה משיחות מכירה',
            measured.closeRate,
            <>
              עוד אין מספיק נתונים ב־CRM: צריך {PLAN_MIN_CALLS} שיחות מכירה שהסתיימו, ויש {measured.decided}.
            </>,
          )}
          {rateField(
            'callRate',
            'אחוז פניות שהופכות לשיחות',
            measured.callRate,
            <>
              עוד אין מספיק נתונים ב־CRM: צריך {PLAN_MIN_LEADS} פניות ב־3 החודשים האחרונים, ויש {measured.leads}.
            </>,
          )}

          <label className="field crm-plan__weeks">
            <span className="field__label">שבועות עבודה בחודש</span>
            <select className="select" value={draft.weeks} onChange={(e) => set({ weeks: Number(e.target.value) })}>
              {WEEKS.map((w) => (
                <option key={w} value={w}>
                  {w === 1 ? 'שבוע אחד' : `${w} שבועות`}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="crm-plan__result" aria-live="polite">
          {numbers ? (
            <>
              <ol className="crm-plan__funnel" aria-label="מה צריך בחודש">
                <li className="crm-plan__step crm-plan__step--leads">
                  <b>{numbers.month.leads.toLocaleString('he-IL')}</b> פניות
                </li>
                <li className="crm-plan__step crm-plan__step--calls">
                  <b>{numbers.month.calls.toLocaleString('he-IL')}</b> שיחות מכירה
                </li>
                <li className="crm-plan__step crm-plan__step--clients">
                  <b>{numbers.month.clients.toLocaleString('he-IL')}</b> לקוחות
                </li>
              </ol>
              <p className="crm-plan__per">בחודש, כדי להגיע ל־{formatShekels(input!.income)} בעסקאות.</p>

              <div className="crm-plan__week">
                <h3>
                  היעד השבועי <small>לפי חודש עבודה של {draft.weeks === 1 ? 'שבוע אחד' : `${draft.weeks} שבועות`}</small>
                </h3>
                <p className="crm-plan__week-goal">
                  {numbers.week.leads} פניות · {numbers.week.calls} שיחות · {numbers.week.clients} לקוחות
                </p>
                <h4>7 הימים האחרונים</h4>
                <ul className="crm-plan__progress">
                  {weekRow('פניות חדשות', progress.week.leads, numbers.week.leads)}
                  {weekRow('שיחות שנקבעו', progress.week.calls, numbers.week.calls)}
                  {weekRow('לקוחות חדשים', progress.week.clients, numbers.week.clients)}
                </ul>
              </div>
            </>
          ) : (
            <p className="crm-plan__empty">
              <Icon name="target" size={22} />
              כתבו יעד הכנסה ומחיר ממוצע לעסקה, ונראה כאן כמה פניות, שיחות ולקוחות צריך.
            </p>
          )}
        </div>
      </div>

      <p className={`crm-plan__basis${realRates ? ' is-real' : ''}`}>
        <Icon name={realRates ? 'chart' : 'bulb'} size={16} />
        {realRates
          ? 'אחוזי ההמרה הם אלה שנמדדו ב־CRM שלכם ב־3 החודשים האחרונים. זה עדיין לא מבטיח תוצאה, אבל זה מבוסס על העבודה שלכם.'
          : 'החישוב מבוסס על ההנחות שהוזנו בלבד, ולא על נתונים שנמדדו. זו לא תחזית מובטחת.'}
      </p>

      <div className="crm-plan__apart">
        <span className="crm-plan__apart-title">החודש, כל מספר בנפרד:</span>
        <span>
          שווי עסקאות שנסגרו <b>{formatShekels(progress.dealValue)}</b>
        </span>
        <span>
          כסף שהתקבל בפועל <b>{formatShekels(progress.received)}</b>
        </span>
        <span>
          רווח: <Link to="/business/money">בעמוד הכסף</Link>, אחרי ההוצאות
        </span>
        <small>היעד במחשבון הוא שווי העסקאות. כסף נכנס לפעמים בתשלומים, והרווח הוא מה שנשאר אחרי ההוצאות.</small>
      </div>

      <div className="crm-plan__actions">
        <button type="button" className="btn btn--primary" disabled={!dirty || busy} onClick={() => void save()}>
          <Icon name="check" size={16} />
          {saved ? 'לשמור את השינויים' : 'לשמור כיעד שלי'}
        </button>
        {saved && dirty && (
          <button type="button" className="btn btn--ghost" disabled={busy} onClick={() => set(toDraft(saved))}>
            חזרה ליעד השמור
          </button>
        )}
        {saved && !dirty && (
          <button type="button" className="btn btn--ghost crm-plan__remove" disabled={busy} onClick={() => void remove()}>
            מחיקת היעד
          </button>
        )}
        {status && (
          <p className={`crm-plan__status${status.error ? ' crm-plan__status--error' : ''}`} role="status">
            {status.text}
            {status.undo && (
              <button type="button" className="crm-plan__use" disabled={busy} onClick={() => void restore(status.undo!)}>
                החזרה
              </button>
            )}
          </p>
        )}
        {!status && saved && dirty && <p className="crm-plan__status">יש שינויים שלא נשמרו. עדי עובדת עם היעד השמור.</p>}
      </div>
    </section>
  )
}
