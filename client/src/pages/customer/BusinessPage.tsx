import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router'
import { Icon } from '../../components/Icon'
import { api, errorMessage } from '../../lib/api'
import { formatAmount, looksTooBig, MAX_MONTH_MONEY, TOO_MUCH_TEXT } from '../../lib/business'
import { currentMonth, formatShekels, monthLabel, monthShort, percent, RANKS } from '../../lib/game'
import type { BusinessNumbers, BusinessSummary, CrmMonth, GameSummary } from '../../lib/types'
import { BusinessTabs } from './business/BusinessTabs'
import { useCustomer } from './customerContext'
import './metrics.css'

// The second metric: how the business really performs. Leads, sales calls, customers, income and profit,
// month by month against the starting point. Income and expenses can come from the finance table, and the funnel
// from the CRM; a number that the customer types in the monthly update always wins.

type FunnelKey = 'leads' | 'calls' | 'deals'
const CRM_NAME = 'CRM ומכירות'

export function BusinessPage() {
  const { game, applyGame, plan } = useCustomer()
  // "/business?update=1" (from "ההתקדמות שלי") opens the update of the month that waits, and scrolls to it.
  const [params] = useSearchParams()
  const fromLink = params.has('update')
  const [month, setMonth] = useState<string | null>(() => (fromLink ? (game?.business.due ?? null) : null))
  const scrolled = useRef(false)
  useEffect(() => {
    if (!fromLink || month === null || scrolled.current) return
    scrolled.current = true
    document.getElementById('report')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }, [fromLink, month])
  const [liveFunnel, setLiveFunnel] = useState(false)
  if (!game) {
    return (
      <div className="page-loader">
        <span className="spinner" />
      </div>
    )
  }
  const { business } = game
  const { latest, baseline } = business
  // The month that runs now, as the CRM counts it so far. It shows only when it is newer than the last update.
  const liveMonth = Object.keys(business.crm).sort().at(-1) ?? null
  const live = liveMonth && latest && liveMonth > latest.month ? { month: liveMonth, crm: business.crm[liveMonth]! } : null
  const showLive = live !== null && liveFunnel

  return (
    <div className="metric metric--biz">
      <BusinessTabs />
      <header className="metric__hero">
        <div className="metric__hero-text">
          <span className="gta-eyebrow">מדד העסק</span>
          <h1 className="gta-title">איך העסק מתפקד</h1>
          <p>תוצאות אמיתיות, פעם בחודש. המדד הזה נפרד מהלמידה: קודם לומדים ומתרגלים, ואז רואים כאן את השינוי.</p>
          {latest ? (
            <div className="metric__big">
              <b>{formatShekels(latest.revenue)}</b>
              <div>
                <span>
                  הכנסה ב{monthLabel(latest.month)} {baseline && baseline.month !== latest.month && <Change from={baseline.revenue} to={latest.revenue} />}
                </span>
                <span>
                  דרגה: <strong>{business.rank.label}</strong>
                  {business.next && (
                    <>
                      {' '}
                      · עוד {formatShekels(business.next.min - latest.revenue)} ל{business.next.label}
                    </>
                  )}
                </span>
              </div>
            </div>
          ) : (
            <div className="metric__empty">
              <p>עוד אין נתונים. האבחון קובע את נקודת ההתחלה של העסק.</p>
              {plan && !plan.route.diagnosed && (
                <Link to="/diagnosis" className="btn btn--game">
                  לאבחון העסק
                </Link>
              )}
            </div>
          )}
        </div>
      </header>

      {business.due && month === null && (
        <div className="due-note">
          <Icon name="clock" size={20} />
          <span>
            <b>{monthLabel(business.due)} מחכה לעדכון.</b> שתי דקות, וככה נראה אם העבודה משנה את העסק.
          </span>
          <button type="button" className="btn btn--game btn--sm" onClick={() => setMonth(business.due)}>
            מעדכנים
          </button>
        </div>
      )}

      {latest && (
        <>
          <ul className="stat-row">
            <Stat label="פניות" value={latest.leads} base={baseline?.leads} show={(v) => v.toLocaleString('he-IL')} />
            <Stat label="שיחות מכירה" value={latest.calls} base={baseline?.calls} show={(v) => v.toLocaleString('he-IL')} />
            <Stat label="לקוחות חדשים" value={latest.deals} base={baseline?.deals} show={(v) => v.toLocaleString('he-IL')} />
            <Stat label="רווח" value={latest.profit} base={baseline?.profit} show={formatShekels} note={latest.margin === null ? undefined : `${percent(latest.margin)} מההכנסה`} />
          </ul>

          <div className="metric__split">
            <section className="panel">
              <h2 className="panel__title">
                <Icon name="chart" size={18} /> הכנסה ורווח
              </h2>
              <RevenueChart business={business} />
            </section>
            <section className="panel">
              <div className="funnel-head">
                <h2 className="panel__title">
                  <Icon name="route" size={18} /> המשפך
                </h2>
                {live && (
                  <div className="funnel-switch" role="group" aria-label="החודש של המשפך">
                    <button type="button" aria-pressed={!showLive} onClick={() => setLiveFunnel(false)}>
                      {monthShort(latest.month)}
                    </button>
                    <button type="button" aria-pressed={showLive} onClick={() => setLiveFunnel(true)}>
                      {monthShort(live.month)} עד היום
                    </button>
                  </div>
                )}
              </div>
              {showLive ? <LiveFunnel month={live.month} crm={live.crm} /> : <Funnel numbers={latest} />}
            </section>
          </div>

          {business.insights.length > 0 && (
            <ul className="insights">
              {business.insights.map((i) => (
                <li key={i.text} className={`insights__item insights__item--${i.tone}`}>
                  <Icon name={i.tone === 'good' ? 'trendUp' : i.tone === 'warn' ? 'alert' : 'bulb'} size={18} /> {i.text}
                </li>
              ))}
            </ul>
          )}
        </>
      )}

      <section className="panel">
        <h2 className="panel__title">
          <Icon name="flag" size={18} /> הדרך לבוס
        </h2>
        <p className="metric__sub">הדרגה נקבעת רק לפי ההכנסה בחודש האחרון שדיווחתם.</p>
        <ol className="ladder">
          {RANKS.map((rank, i) => (
            <li key={rank.label} className={`ladder__rung${latest && i <= business.rank.index ? ' is-reached' : ''}${latest && i === business.rank.index ? ' is-current' : ''}`}>
              <b>{rank.label}</b>
              <span>{rank.min === 0 ? 'מתחילים' : formatShekels(rank.min)}</span>
            </li>
          ))}
        </ol>
      </section>

      <ReportForm key={month ?? 'new'} business={business} month={month ?? business.due ?? currentMonth()} open={month !== null} onDone={() => setMonth(null)} onSaved={applyGame} onEdit={setMonth} />
    </div>
  )
}

function Change({ from, to }: { from: number; to: number }) {
  if (from <= 0) return null
  const change = to / from - 1
  if (Math.abs(change) < 0.01) return <em className="change">בלי שינוי מנקודת ההתחלה</em>
  return (
    <em className={`change change--${change > 0 ? 'up' : 'down'}`}>
      {change > 0 ? '+' : '−'}
      {Math.round(Math.abs(change) * 100)}% מנקודת ההתחלה
    </em>
  )
}

function Stat({ label, value, base, show, note }: { label: string; value: number | null; base: number | null | undefined; show: (v: number) => string; note?: string }) {
  return (
    <li>
      <small>{label}</small>
      <b>{value === null ? '—' : show(value)}</b>
      <span>{note ?? (base != null && value !== null && base !== value ? `נקודת ההתחלה: ${show(base)}` : value === null ? 'עוד לא עדכנתם' : ' ')}</span>
    </li>
  )
}

/** A small mark for a number that comes from the CRM: an icon and words, never color alone. */
function FromCrm() {
  return (
    <span className="from-crm">
      <Icon name="users" size={12} />
      מ־{CRM_NAME}
    </span>
  )
}

type FunnelStep = { key: FunnelKey; label: string; value: number | null; rate: number | null }

function FunnelSteps({ steps, fromCrm, foot }: { steps: FunnelStep[]; fromCrm: FunnelKey[]; foot: string | null }) {
  const top = Math.max(1, ...steps.map((s) => s.value ?? 0))
  return (
    <ol className="funnel">
      {steps.map((s) => (
        <li key={s.key}>
          <span className="funnel__label">{s.label}</span>
          <span className="funnel__bar">
            <i style={{ width: `${Math.max(4, ((s.value ?? 0) / top) * 100)}%` }} />
          </span>
          <b>{s.value ?? '—'}</b>
          <small>
            {s.rate === null ? '' : `${percent(s.rate)} מהשלב הקודם`}
            {s.rate !== null && fromCrm.includes(s.key) && ' · '}
            {fromCrm.includes(s.key) && <FromCrm />}
          </small>
        </li>
      ))}
      {foot && <li className="funnel__note">{foot}</li>}
    </ol>
  )
}

function Funnel({ numbers }: { numbers: BusinessNumbers }) {
  if (numbers.leads === null && numbers.calls === null && numbers.deals === null) {
    return (
      <p className="empty-note">
        הוסיפו פניות, שיחות ולקוחות חדשים לעדכון החודשי, או נהלו אותם ב־<Link to="/business/crm">{CRM_NAME}</Link> והם ייספרו כאן לבד.
      </p>
    )
  }
  return (
    <FunnelSteps
      steps={[
        { key: 'leads', label: 'פניות', value: numbers.leads, rate: null },
        { key: 'calls', label: 'שיחות', value: numbers.calls, rate: numbers.leadToCall },
        { key: 'deals', label: 'לקוחות', value: numbers.deals, rate: numbers.callToDeal },
      ]}
      fromCrm={numbers.fromCrm}
      foot={numbers.averageDeal === null ? null : `עסקה ממוצעת: ${formatShekels(numbers.averageDeal)}`}
    />
  )
}

/** The month that runs now, from the CRM alone: it is not in the monthly update yet. */
function LiveFunnel({ month, crm }: { month: string; crm: CrmMonth }) {
  const ratio = (from: number, to: number) => (from > 0 ? to / from : null)
  return (
    <>
      <FunnelSteps
        steps={[
          { key: 'leads', label: 'פניות', value: crm.leads, rate: null },
          { key: 'calls', label: 'שיחות', value: crm.calls, rate: ratio(crm.leads, crm.calls) },
          { key: 'deals', label: 'לקוחות', value: crm.deals, rate: ratio(crm.calls, crm.deals) },
        ]}
        fromCrm={['leads', 'calls', 'deals']}
        foot={crm.value > 0 ? `נסגרו עסקאות בשווי ${formatShekels(crm.value)}` : null}
      />
      <p className="funnel-live-note">
        ספירה של {monthLabel(month)} עד היום, מ־<Link to="/business/crm">{CRM_NAME}</Link>. כשתעדכנו את החודש, המספרים האלה ייכנסו אליו לבד.
      </p>
    </>
  )
}

/** Income per month, split into what stays (profit) and what goes (expenses), against the next rank. */
function RevenueChart({ business }: { business: BusinessSummary }) {
  const months = business.history.slice(-8)
  const goal = business.next?.min ?? 100_000
  const max = Math.max(goal, ...months.map((m) => m.revenue)) * 1.12
  const height = (value: number) => `${(Math.max(0, value) / max) * 100}%`
  return (
    <figure className="columns">
      <div className="columns__plot">
        <span className="columns__goal" style={{ bottom: height(goal) }}>
          <span>
            {business.next?.label ?? 'הבוס'} · {formatShekels(goal)}
          </span>
        </span>
        {months.map((m, i) => {
          const profit = m.profit === null ? null : Math.max(0, Math.min(m.profit, m.revenue))
          return (
            <div
              key={m.month}
              className="columns__month"
              tabIndex={0}
              aria-label={`${monthLabel(m.month)}: הכנסה ${formatShekels(m.revenue)}${m.profit === null ? '' : `, רווח ${formatShekels(m.profit)}`}`}
            >
              <span className="columns__bar" style={{ height: height(m.revenue) }}>
                {i === months.length - 1 && <b>{formatShekels(m.revenue)}</b>}
                {profit === null ? (
                  <i className="columns__income" style={{ flex: 1 }} />
                ) : (
                  <>
                    {m.revenue > profit && <i className="columns__cost" style={{ flex: m.revenue - profit }} />}
                    {profit > 0 && <i className="columns__income" style={{ flex: profit }} />}
                  </>
                )}
              </span>
              <span className="columns__tip" role="tooltip">
                <strong>{monthLabel(m.month)}</strong>
                <span>הכנסה {formatShekels(m.revenue)}</span>
                <span>רווח {m.profit === null ? 'לא עודכן' : formatShekels(m.profit)}</span>
              </span>
              <small>{m.baseline ? 'התחלה' : monthShort(m.month)}</small>
            </div>
          )
        })}
      </div>
      <figcaption>
        <span>
          <i className="columns__income" /> נשאר (רווח)
        </span>
        <span>
          <i className="columns__cost" /> הוצאות
        </span>
      </figcaption>
    </figure>
  )
}

type FormProps = {
  business: BusinessSummary
  month: string
  open: boolean
  onDone: () => void
  onSaved: (game: GameSummary) => void
  onEdit: (month: string) => void
}

const FIELDS = [
  { key: 'revenue', label: 'הכנסה', help: 'כל מה שנכנס לעסק', unit: '₪' },
  { key: 'expenses', label: 'הוצאות', help: 'בלי המשכורת שלכם', unit: '₪' },
  { key: 'leads', label: 'פניות חדשות', help: 'הודעות, טלפונים, טפסים', unit: '' },
  { key: 'calls', label: 'שיחות מכירה', help: 'שיחה אמיתית, לא רק הודעה', unit: '' },
  { key: 'deals', label: 'לקוחות חדשים ששילמו', help: '', unit: '' },
] as const
type FieldKey = (typeof FIELDS)[number]['key']

function ReportForm({ business, month: startMonth, open, onDone, onSaved, onEdit }: FormProps) {
  const [shown, setShown] = useState(open || business.history.length === 0)
  const [month, setMonth] = useState(startMonth)
  const valuesOf = (key: string): Record<FieldKey, string> => {
    const existing = business.history.find((h) => h.month === key)
    // A funnel number that the CRM filled in stays empty here: empty keeps it coming from the CRM.
    const text = (field: FieldKey, v: number | null | undefined) => (v == null || existing?.fromCrm.includes(field as FunnelKey) ? '' : String(v))
    return {
      revenue: text('revenue', existing?.revenue),
      expenses: text('expenses', existing?.expenses),
      leads: text('leads', existing?.leads),
      calls: text('calls', existing?.calls),
      deals: text('deals', existing?.deals),
    }
  }
  const [values, setValues] = useState(() => valuesOf(startMonth))
  const [note, setNote] = useState(() => business.history.find((h) => h.month === startMonth)?.note ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  /** A sum that looks too big (the 10M mistake): the customer confirms it once before it saves. */
  const [check, setCheck] = useState<string | null>(null)
  const current = business.history.find((h) => h.month === month)
  /** Income and expenses that the finance table writes: shown here, changed there. */
  const fromSheet = (key: FieldKey) => (key === 'revenue' || key === 'expenses') && (current?.sheet.includes(key) ?? false)
  /** What the CRM counted in the month: the number that an empty funnel field uses. */
  const crmCount = (key: FieldKey): number | null => {
    if (key === 'revenue' || key === 'expenses') return null
    const counted = business.crm[month] ?? current?.crm
    return counted ? counted[key] : null
  }

  /** The largest income (or expenses) of the other months: what "usual" means for this business. */
  const usualOf = (key: 'revenue' | 'expenses') => {
    const others = business.history.filter((h) => h.month !== month).map((h) => h[key] ?? 0)
    return others.length ? Math.max(...others) : null
  }

  /** `sure`: the customer already confirmed a sum that looks too big. */
  const save = async (sure: boolean) => {
    setError(null)
    const number = (key: FieldKey) => (values[key].trim() === '' ? null : Number(values[key].replace(/[^\d]/g, '')))
    // A total that the finance table owns is not sent: the server keeps the table's number.
    const revenue = fromSheet('revenue') ? 0 : (number('revenue') ?? 0)
    const expenses = fromSheet('expenses') ? null : number('expenses')
    if (revenue > MAX_MONTH_MONEY || (expenses ?? 0) > MAX_MONTH_MONEY) {
      setError(TOO_MUCH_TEXT)
      return
    }
    const big = (['revenue', 'expenses'] as const).filter((key) => !fromSheet(key) && looksTooBig(key === 'revenue' ? revenue : (expenses ?? 0), usualOf(key)))
    if (big.length > 0 && !sure) {
      const what = big.length === 2 ? 'ההכנסה וההוצאות גבוהות' : big[0] === 'revenue' ? `ההכנסה (${formatShekels(revenue)}) גבוהה` : `ההוצאות (${formatShekels(expenses ?? 0)}) גבוהות`
      setCheck(`${what} בהרבה מבחודשים אחרים. בדקו שאין אפס מיותר.`)
      return
    }
    setCheck(null)
    setBusy(true)
    try {
      const res = await api<{ game: GameSummary }>('/me/business/reports', {
        body: { month, revenue, expenses, leads: number('leads'), calls: number('calls'), deals: number('deals'), note },
      })
      onSaved(res.game)
      setShown(false)
      onDone()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="panel report" id="report">
      <div className="panel__head">
        <div>
          <h2>העדכון החודשי</h2>
          <p>רק אתם, ירין ואורן רואים את הנתונים האלה.</p>
        </div>
        {!shown && (
          <button type="button" className="btn btn--game" onClick={() => setShown(true)}>
            <Icon name="plus" size={17} /> עדכון חודש
          </button>
        )}
      </div>
      {shown && (
        <form
          className="report__form"
          onSubmit={(e) => {
            e.preventDefault()
            void save(false)
          }}
          onChange={() => setCheck(null)}
        >
          <label className="field">
            <span className="field__label">חודש</span>
            <input
              className="input"
              type="month"
              value={month}
              max={currentMonth()}
              required
              onChange={(e) => {
                setMonth(e.target.value)
                setValues(valuesOf(e.target.value))
                setNote(business.history.find((h) => h.month === e.target.value)?.note ?? '')
              }}
            />
          </label>
          {FIELDS.map((f) => {
            const locked = fromSheet(f.key)
            const counted = crmCount(f.key)
            const hint = `report-${f.key}-hint`
            return (
              <label key={f.key} className="field">
                <span className="field__label">
                  {f.label} {f.unit && `(${f.unit})`}
                  {f.help && <small>{f.help}</small>}
                </span>
                {locked ? (
                  <>
                    <input className="input report__locked" readOnly value={formatAmount(current?.[f.key] ?? 0)} aria-describedby={hint} />
                    <span className="field__hint" id={hint}>
                      <Icon name="wallet" size={13} /> מתעדכן ב<Link to="/business/money">טבלת הכספים</Link>
                    </span>
                  </>
                ) : (
                  <>
                    <input
                      className="input"
                      inputMode="numeric"
                      value={values[f.key]}
                      placeholder={counted === null ? undefined : String(counted)}
                      required={f.key === 'revenue'}
                      aria-describedby={counted === null ? undefined : hint}
                      onChange={(e) => setValues({ ...values, [f.key]: e.target.value.replace(/[^\d]/g, '') })}
                    />
                    {counted !== null && (
                      <span className="field__hint" id={hint}>
                        <Icon name="users" size={13} /> ריק = {counted} מ־{CRM_NAME}
                      </span>
                    )}
                  </>
                )}
              </label>
            )
          })}
          <label className="field report__note">
            <span className="field__label">מה קרה החודש? (לא חובה)</span>
            <textarea className="textarea" rows={2} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} />
          </label>
          {error && (
            <div className="alert alert--error" role="alert">
              <Icon name="alert" size={18} /> {error}
            </div>
          )}
          {check && (
            <div className="alert alert--info report__check" role="alert">
              <Icon name="alert" size={18} />
              <span>{check}</span>
              <button type="button" className="btn btn--sm btn--ghost-light" disabled={busy} onClick={() => void save(true)}>
                כן, הסכום נכון
              </button>
            </div>
          )}
          <div className="report__actions">
            <button type="submit" className="btn btn--game" disabled={busy}>
              {busy ? <span className="spinner" /> : <Icon name="check" size={18} />} שמירה
            </button>
            {business.history.length > 0 && (
              <button
                type="button"
                className="btn btn--ghost-light"
                onClick={() => {
                  setShown(false)
                  onDone()
                }}
              >
                ביטול
              </button>
            )}
          </div>
        </form>
      )}
      {business.history.length > 0 && !shown && (
        <div className="report__table-wrap">
          <table className="report__table">
            <thead>
              <tr>
                <th>חודש</th>
                <th>הכנסה</th>
                <th>רווח</th>
                <th>פניות</th>
                <th>שיחות</th>
                <th>לקוחות</th>
                <th aria-label="עריכה" />
              </tr>
            </thead>
            <tbody>
              {[...business.history].reverse().map((h) => (
                <tr key={h.month}>
                  <td>
                    {monthLabel(h.month)} {h.baseline && <em>נקודת ההתחלה</em>}
                  </td>
                  <td>
                    {formatShekels(h.revenue)}
                    {h.sheet.includes('revenue') && <SourceMark icon="wallet" label="מטבלת הכספים" />}
                  </td>
                  <td>
                    {h.profit === null ? '—' : formatShekels(h.profit)}
                    {h.profit !== null && h.sheet.includes('expenses') && <SourceMark icon="wallet" label="ההוצאות מטבלת הכספים" />}
                  </td>
                  {(['leads', 'calls', 'deals'] as const).map((key) => (
                    <td key={key}>
                      {h[key] ?? '—'}
                      {h.fromCrm.includes(key) && <SourceMark icon="users" label={`מ־${CRM_NAME}`} />}
                    </td>
                  ))}
                  <td>
                    <button type="button" className="icon-btn" aria-label={`עריכת ${monthLabel(h.month)}`} onClick={() => onEdit(h.month)}>
                      <Icon name="edit" size={16} />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {business.history.some((h) => h.sheet.length > 0 || h.fromCrm.length > 0) && (
            <p className="report__legend">
              <span>
                <Icon name="wallet" size={13} /> מטבלת הכספים
              </span>
              <span>
                <Icon name="users" size={13} /> מ־{CRM_NAME}
              </span>
              <span>מספר שתכתבו בעדכון החודשי מחליף את מה שנספר שם.</span>
            </p>
          )}
        </div>
      )}
    </section>
  )
}

/** Where a number in the history came from: an icon, with its words for screen readers and on hover. */
function SourceMark({ icon, label }: { icon: 'wallet' | 'users'; label: string }) {
  return (
    <span className="report__src" title={label}>
      <Icon name={icon} size={12} />
      <span className="visually-hidden">{label}</span>
    </span>
  )
}
