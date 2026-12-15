import { useState, type FormEvent } from 'react'
import { Link } from 'react-router'
import { Icon } from '../../../components/Icon'
import { goalFor, MAX_MONTH_MONEY, parseAmount, signedShekels, TOO_MUCH_TEXT, type MonthTotal } from '../../../lib/business'
import { monthLabel, percent } from '../../../lib/game'
import type { FinanceCrmMonth, FinanceLesson } from '../../../lib/types'
import { Delta, Money } from './FinanceParts'

// One month at a glance: the income goal and how far it is, then four numbers that stay apart: the income in the
// table, the profit, the deals closed in the CRM (turnover) and the money collected. Then the cash flow.

type Props = {
  months: string[]
  current: string
  totals: Record<string, MonthTotal>
  crm: Record<string, FinanceCrmMonth>
  /** What the "money map" lesson says about a month: it stands in where the CRM has nothing for the month. */
  lesson?: FinanceLesson['deals']
  goals: Record<string, number>
  /** Sets the goal from the month on; null takes it away. */
  onGoal: (month: string, goal: number | null) => void
}

/** The month to open on: this month when it has income (or nothing has), else the newest month with income. */
function startMonth(months: string[], current: string, totals: Record<string, MonthTotal>) {
  if (totals[current]?.income != null) return current
  return [...months].reverse().find((m) => totals[m]?.income != null) ?? current
}

/** The days left in this month, today included. */
function daysLeft() {
  const now = new Date()
  return new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate() - now.getDate() + 1
}

export function FinanceSummary({ months, current, totals, crm, lesson, goals, onGoal }: Props) {
  const [picked, setPicked] = useState(() => startMonth(months, current, totals))
  const [draft, setDraft] = useState<string | null>(null)
  const [error, setError] = useState('')
  const month = months.includes(picked) ? picked : current
  const index = months.indexOf(month)
  const before = index > 0 ? months[index - 1] : undefined

  const t = totals[month]
  const income = t?.income ?? null
  const profit = t && t.income !== null && t.expenses !== null ? t.income - t.expenses : null
  const flow = profit === null ? null : profit - (t?.debt ?? 0)
  const deals = crm[month]
  const fromLesson = deals ? undefined : lesson?.[month]
  const goal = goalFor(goals, month)
  const isCurrent = month === current

  const openGoal = () => {
    setDraft(goal ? String(goal) : '')
    setError('')
  }
  const saveGoal = (e: FormEvent) => {
    e.preventDefault()
    const value = parseAmount(draft ?? '')
    if (value === undefined || value === null || value <= 0) {
      setError('כתבו סכום, למשל 40,000')
      return
    }
    if (value > MAX_MONTH_MONEY) {
      setError(TOO_MUCH_TEXT)
      return
    }
    onGoal(month, Math.round(value))
    setDraft(null)
  }

  return (
    <section className="panel fin-glance" aria-labelledby="fin-glance-title">
      <div className="fin-glance__head">
        <h2 id="fin-glance-title">{isCurrent ? 'החודש במבט אחד' : `${monthLabel(month)} במבט אחד`}</h2>
        <label className="fin-glance__pick">
          <span className="visually-hidden">החודש שמוצג</span>
          <select className="select" value={month} onChange={(e) => setPicked(e.target.value)}>
            {[...months].reverse().map((m) => (
              <option key={m} value={m}>
                {monthLabel(m)}
                {m === current ? ' (החודש)' : ''}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="fin-goal">
        {draft !== null ? (
          <form className="fin-goal__form" onSubmit={saveGoal} noValidate>
            <label className="field">
              <span className="field__label">יעד הכנסות חודשי (₪)</span>
              <input
                className="input"
                inputMode="decimal"
                dir="ltr"
                autoFocus
                maxLength={20}
                placeholder="40,000"
                value={draft}
                aria-invalid={Boolean(error) || undefined}
                aria-describedby="fin-goal-hint"
                onChange={(e) => {
                  setDraft(e.target.value)
                  setError('')
                }}
              />
              <span className="field__hint" id="fin-goal-hint">
                {error ? (
                  <span className="fin-goal__error" role="alert">
                    <Icon name="alert" size={13} /> {error}
                  </span>
                ) : (
                  `מ${monthLabel(month)} והלאה, עד שתשנו אותו.`
                )}
              </span>
            </label>
            <div className="fin-goal__actions">
              <button type="submit" className="btn btn--sm btn--game">
                <Icon name="check" size={15} /> שמירת היעד
              </button>
              <button type="button" className="btn btn--sm btn--ghost-light" onClick={() => setDraft(null)}>
                ביטול
              </button>
              {goal !== null && (
                <button
                  type="button"
                  className="btn btn--sm btn--ghost-light"
                  onClick={() => {
                    onGoal(month, null)
                    setDraft(null)
                  }}
                >
                  בלי יעד
                </button>
              )}
            </div>
          </form>
        ) : goal === null ? (
          <div className="fin-goal__empty">
            <Icon name="target" size={22} />
            <p>
              <b>עוד אין יעד הכנסות חודשי.</b> יעד ברור אומר לכם כמה מכירות צריך החודש, ואיפה אתם עומדים בכל רגע.
            </p>
            <button type="button" className="btn btn--game" onClick={openGoal}>
              <Icon name="target" size={17} /> קביעת יעד חודשי
            </button>
          </div>
        ) : (
          <GoalProgress goal={goal} income={income} isCurrent={isCurrent} past={month < current} onEdit={openGoal} />
        )}
      </div>

      <ul className="stat-row tool-stats fin-glance__stats">
        <li>
          <small>הכנסות</small>
          <b>{income === null ? '—' : signedShekels(income)}</b>
          {income === null ? (
            <span>עוד לא נרשמו בטבלה</span>
          ) : isCurrent ? (
            <span>החודש עוד לא נגמר</span>
          ) : (
            <Delta value={income} base={before ? totals[before]?.income : null} month={before} />
          )}
        </li>
        <li>
          <small>רווח</small>
          <b>{profit === null ? '—' : signedShekels(profit)}</b>
          <span>{profit === null ? (income === null ? 'אין עדיין הכנסות' : 'חסרות ההוצאות של החודש') : `${percent(income ? profit / income : null)} מההכנסות`}</span>
        </li>
        <li>
          <small>מחזור עסקאות</small>
          <b>{deals ? signedShekels(deals.value) : typeof fromLesson?.value === 'number' ? signedShekels(fromLesson.value) : '—'}</b>
          {deals ? (
            <span>{deals.deals === 1 ? 'עסקה אחת נסגרה ב־CRM' : `${deals.deals} עסקאות נסגרו ב־CRM`}</span>
          ) : typeof fromLesson?.value === 'number' ? (
            <span>שווי העסקאות שכתבתם בשיעור ״מפת הכסף״</span>
          ) : (
            <span>
              מתעדכן מ<Link to="/business/crm">ה־CRM</Link>
            </span>
          )}
        </li>
        <li>
          <small>נגבה בפועל</small>
          <b>{deals ? signedShekels(deals.collected) : typeof fromLesson?.collected === 'number' ? signedShekels(fromLesson.collected) : '—'}</b>
          <span>{!deals && typeof fromLesson?.collected === 'number' ? 'כסף שהתקבל, כפי שכתבתם בשיעור ״מפת הכסף״' : 'תשלומים שנרשמו ב־CRM'}</span>
        </li>
      </ul>

      <div className="fin-glance__flow">
        <Icon name="wallet" size={18} />
        <span>
          <b>תזרים:</b>{' '}
          {flow === null ? (
            'יופיע כשיהיו בטבלה הכנסות והוצאות של החודש.'
          ) : (
            <>
              <Money value={flow} /> נשארו לכם בפועל{t?.debt ? ', אחרי ההוצאות והחזרי החובות.' : ', אחרי ההוצאות.'}
            </>
          )}
        </span>
      </div>

      <p className="fin-glance__note">
        ארבעה מספרים, ארבע משמעויות: הכנסה היא מה שרשום בטבלה, מחזור הוא שווי העסקאות שנסגרו, נגבה הוא מה שכבר שולם, ורווח הוא מה שנשאר אחרי ההוצאות.
      </p>
    </section>
  )
}

function GoalProgress({ goal, income, isCurrent, past, onEdit }: { goal: number; income: number | null; isCurrent: boolean; past: boolean; onEdit: () => void }) {
  const reached = income ?? 0
  const share = reached / goal
  const left = goal - reached
  const status =
    share >= 1
      ? { tone: 'good', icon: 'check' as const, label: 'הגעתם ליעד', text: left < 0 ? `ועברתם אותו ב־${signedShekels(-left)}` : '' }
      : isCurrent
        ? { tone: 'info', icon: 'clock' as const, label: 'בדרך ליעד', text: `עוד ${signedShekels(left)} ב־${daysLeft()} הימים שנשארו בחודש` }
        : past
          ? { tone: 'warn', icon: 'alert' as const, label: 'לא הגיע ליעד', text: `חסרו ${signedShekels(left)}` }
          : { tone: 'info', icon: 'clock' as const, label: 'בדרך ליעד', text: `עוד ${signedShekels(left)}` }
  return (
    <div className="fin-goal__progress">
      <div className="fin-goal__row">
        <span>יעד הכנסות</span>
        <b>
          <Money value={goal} />
        </b>
        <button type="button" className="fin-goal__edit" onClick={onEdit}>
          <Icon name="edit" size={14} /> שינוי
        </button>
      </div>
      <div className="fin-goal__bar" role="progressbar" aria-label="ההכנסות מתוך היעד" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(100, Math.round(share * 100))}>
        <span style={{ inlineSize: `${Math.min(100, share * 100)}%` }} />
      </div>
      <p className="fin-goal__status">
        <span className={`fin-chip fin-chip--${status.tone}`}>
          <Icon name={status.icon} size={13} /> {status.label}
        </span>
        <span>
          {Math.round(share * 100)}% מהיעד{status.text && ` · ${status.text}`}
        </span>
      </p>
    </div>
  )
}
