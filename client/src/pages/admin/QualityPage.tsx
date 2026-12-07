import { useEffect, useState, type ReactNode } from 'react'
import { Link, useSearchParams } from 'react-router'
import { Icon, type IconName } from '../../components/Icon'
import { api, errorMessage } from '../../lib/api'
import { LOCALE } from '../../lib/format'
import './quality.css'

// The management report of the service (PDF task 62): the quality and speed of the service, the time that Yarin and
// Oran put into it, where the automation still falls short, and how the participants progress, with the learning
// apart from the real business results. A number that is not known shows "אין נתונים", never 0, and numbers that a
// participant reported stay "דיווח עצמי" until the team marks them as checked.

type Num = number | null
type Person = 'yarin' | 'oren' | 'other'
type Minutes = { work: number; handIn: number; meeting: number; ticket: number; message: number }
type Point = { id: string; month: string; baseline: boolean; partial: boolean; verified: { at: string; by: string } | null; fromSheet: boolean }
type Numbers = { revenue: Num; profit: Num; leads: Num; calls: Num; deals: Num }
type Row = {
  id: string
  name: string
  track: string | null
  learning: { completed: Num; total: Num; inPeriod: number; due: number; onTime: number }
  business: { start: Point | null; latest: Point | null; from: Numbers; now: Numbers }
}
type Report = {
  period: { days: number; from: string; to: string; bucket: 'week' | 'month' }
  tracks: { key: string; label: string }[]
  service: {
    tasks: { due: number; onTime: number; late: number; overdueOpen: number; rate: Num }
    works: { checked: number; medianHours: Num; aiDrafts: number; aiChanged: number; aiChangedRate: Num }
    handIns: { answered: number; medianHours: Num }
    waiting: { works: number; handIns: number; oldestHours: Num }
    tickets: { opened: number; wins: number; done: number; open: number; medianHours: Num; byKind: { kind: string; label: string; count: number }[] }
    replies: { count: number; medianMinutes: Num }
    ai: { inquiries: number; neededPerson: number; solved: number; rate: Num }
    satisfaction: { average: Num; reports: number; scale: number }
    held: number
  }
  team: {
    minutes: Minutes
    totalMinutes: number
    perCustomerWeek: Num
    actions: { key: keyof Minutes; label: string; count: number; minutes: number; byPerson: Record<Person, number> }[]
    people: { key: Person; label: string; minutes: number }[]
    series: { label: string; minutes: number }[]
  }
  customers: {
    rows: Row[]
    summary: { count: number; learned: number; revenue: { up: number; known: number }; actions: { up: number; known: number }; missing: number; verified: number }
  }
}

const PERIODS = [
  { days: 30, label: '30 יום' },
  { days: 90, label: '3 חודשים' },
  { days: 180, label: 'חצי שנה' },
  { days: 365, label: 'שנה' },
]
const MINUTE_FIELDS: { key: keyof Minutes; label: string }[] = [
  { key: 'work', label: 'בדיקת עבודה' },
  { key: 'handIn', label: 'משוב על משימת המשך' },
  { key: 'meeting', label: 'פגישה וסיכום' },
  { key: 'ticket', label: 'טיפול בפנייה לצוות' },
  { key: 'message', label: 'הודעה ידנית למשתתף' },
]
const MISSING = 'אין נתונים'

const num = new Intl.NumberFormat(LOCALE)
const money = new Intl.NumberFormat(LOCALE, { style: 'currency', currency: 'ILS', maximumFractionDigits: 0 })
const monthName = new Intl.DateTimeFormat(LOCALE, { month: 'long', year: 'numeric', timeZone: 'UTC' })
const monthOf = (m: string) => monthName.format(new Date(`${m}-15T12:00:00Z`))

/** Hours as words: minutes under an hour, hours under two days, otherwise days. */
function duration(hours: Num): string {
  if (hours === null) return MISSING
  if (hours * 60 < 1) return 'פחות מדקה'
  if (hours < 1) return `${Math.round(hours * 60)} דק׳`
  if (hours < 48) return `${Math.round(hours * 10) / 10} שע׳`
  return `${Math.round((hours / 24) * 10) / 10} ימים`
}
const hoursOf = (minutes: number) => Math.round((minutes / 60) * 10) / 10
const pct = (n: Num) => (n === null ? MISSING : `${Math.round(n)}%`)

export function QualityPage() {
  const [params, setParams] = useSearchParams()
  const days = Number(params.get('days')) || 30
  const track = params.get('track') ?? ''
  const customer = params.get('customer') ?? ''
  const [tick, setTick] = useState(0)
  const [state, setState] = useState<{ key: string; report: Report | null; error: string | null }>({ key: '', report: null, error: null })
  const [people, setPeople] = useState<{ id: string; name: string }[]>([])
  const query = new URLSearchParams({ days: String(days), ...(track && { track }), ...(customer && { customerId: customer }) }).toString()
  const key = `${query}#${tick}`
  const busy = state.key !== key
  const { report, error } = state
  const load = () => setTick((n) => n + 1)

  // The state changes only when the answer comes, so the old numbers stay on the screen while the new ones load.
  useEffect(() => {
    let live = true
    api<Report>(`/admin/quality?${query}`).then(
      (res) => {
        if (!live) return
        setState({ key, report: res, error: null })
        if (!new URLSearchParams(query).has('customerId')) setPeople(res.customers.rows.map((r) => ({ id: r.id, name: r.name })))
      },
      (err: unknown) => {
        if (live) setState((s) => ({ key, report: s.report, error: errorMessage(err) }))
      },
    )
    return () => {
      live = false
    }
  }, [query, key])
  const choices = people.length > 0 ? people : (report?.customers.rows ?? []).map((r) => ({ id: r.id, name: r.name }))

  const setFilter = (key: 'days' | 'track' | 'customer', value: string) => {
    const next = new URLSearchParams(params)
    if (value && !(key === 'days' && value === '30')) next.set(key, value)
    else next.delete(key)
    if (key === 'track') next.delete('customer')
    setParams(next, { replace: true })
  }

  const verify = async (point: Point, verified: boolean) => {
    try {
      await api(`/admin/quality/reports/${point.id}/verify`, { method: 'PATCH', body: { verified } })
      load()
    } catch (err) {
      setState((s) => ({ ...s, error: errorMessage(err) }))
    }
  }

  const s = report?.service
  const t = report?.team
  const c = report?.customers
  const unit = report?.period.bucket === 'month' ? 'חודש' : 'שבוע'
  const other = t?.people.find((p) => p.key === 'other')?.minutes ?? 0

  return (
    <div className="adm-page qual">
      <header className="adm-page__head">
        <div>
          <h1>מדדי שירות והצלחה</h1>
          <p>איך השירות עובד, כמה זמן ירין ואורן משקיעים בו, איפה האוטומציה עוד לא מספיקה, ואיך המשתתפים מתקדמים: בלמידה ובעסק בנפרד.</p>
        </div>
        <div className="adm-page__actions">
          <button type="button" className="btn btn--ghost btn--sm" onClick={load} disabled={busy}>
            {busy ? <span className="spinner" /> : <Icon name="refresh" size={15} />} רענון
          </button>
        </div>
      </header>

      <section className="qual-filters" aria-label="סינון">
        <div className="qual-periods" role="radiogroup" aria-label="תקופה">
          {PERIODS.map((p) => (
            <button key={p.days} type="button" role="radio" aria-checked={days === p.days} className={days === p.days ? 'is-on' : ''} onClick={() => setFilter('days', String(p.days))}>
              {p.label}
            </button>
          ))}
        </div>
        <select className="input qual-select" value={track} onChange={(e) => setFilter('track', e.target.value)} aria-label="מסלול">
          <option value="">כל המסלולים</option>
          {report?.tracks.map((tr) => (
            <option key={tr.key} value={tr.key}>
              {tr.label}
            </option>
          ))}
        </select>
        <select className="input qual-select" value={customer} onChange={(e) => setFilter('customer', e.target.value)} aria-label="משתתף">
          <option value="">כל המשתתפים</option>
          {choices.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        {(track || customer) && (
          <button type="button" className="adm-link-btn" onClick={() => setParams(days === 30 ? new URLSearchParams() : new URLSearchParams({ days: String(days) }), { replace: true })}>
            <Icon name="x" size={13} /> ניקוי הסינון
          </button>
        )}
      </section>

      {error && (
        <div className="alert alert--error" role="alert">
          <Icon name="alert" size={18} /> {error}
        </div>
      )}

      {!report || !s || !t || !c ? (
        !error && (
          <div className="page-loader">
            <span className="spinner" />
          </div>
        )
      ) : (
        <>
          <section className="qual-section" aria-labelledby="q-service">
            <h2 id="q-service">השירות</h2>
            <div className="qual-tiles">
              <Tile icon="star" label="שביעות רצון" value={s.satisfaction.average === null ? MISSING : `${s.satisfaction.average} / ${s.satisfaction.scale}`} sub={s.satisfaction.reports ? `ממוצע של ${num.format(s.satisfaction.reports)} דוחות שבועיים של עדי` : 'עדי עוד לא כתבה דוח שבועי עם ציון בתקופה'} />
              <Tile icon="sparkles" label="פניות שעדי פתרה בלי הצוות" value={pct(s.ai.rate)} sub={s.ai.inquiries ? `${num.format(s.ai.solved)} מתוך ${num.format(s.ai.inquiries)} ימים שבהם משתתף כתב לעדי` : 'אין פניות לעדי בתקופה'} />
              <Tile icon="check" label="השלמת משימות בזמן" value={pct(s.tasks.rate)} sub={s.tasks.due ? `${num.format(s.tasks.onTime)} בזמן · ${num.format(s.tasks.late)} באיחור · ${num.format(s.tasks.overdueOpen)} עוד פתוחות` : 'אין משימות המשך עם יעד בתקופה'} />
              <Tile icon="chat" label="זמן מענה של עדי" value={s.replies.medianMinutes === null ? MISSING : duration(s.replies.medianMinutes / 60)} sub={s.replies.count ? `חציון של ${num.format(s.replies.count)} תשובות` : 'אין תשובות בתקופה'} />
              <Tile icon="file" label="זמן בדיקת עבודה" value={duration(s.works.medianHours)} sub={s.works.checked ? `חציון של ${num.format(s.works.checked)} בדיקות של הצוות` : 'אין בדיקות בתקופה'} />
              <Tile icon="target" label="זמן משוב על משימת המשך" value={duration(s.handIns.medianHours)} sub={s.handIns.answered ? `חציון של ${num.format(s.handIns.answered)} משובים` : 'אין משובים בתקופה'} />
              <Tile icon="bell" label="זמן טיפול בפנייה לצוות" value={duration(s.tickets.medianHours)} sub={`${num.format(s.tickets.done)} טופלו · ${num.format(s.tickets.open)} פתוחות עכשיו`} tone={s.tickets.open > 0 ? 'warn' : undefined} />
              <Tile
                icon="clock"
                label="ממתינות לבדיקה עכשיו"
                value={num.format(s.waiting.works + s.waiting.handIns)}
                sub={s.waiting.oldestHours === null ? 'אין עבודות שממתינות' : `הוותיקה ממתינה ${duration(s.waiting.oldestHours)}`}
                tone={s.waiting.works + s.waiting.handIns > 0 ? 'warn' : undefined}
              />
            </div>
          </section>

          <section className="qual-section" aria-labelledby="q-team">
            <h2 id="q-team">הזמן של הצוות</h2>
            <p className="qual-note">
              <Icon name="alert" size={14} /> הערכה: מספר הפעולות שנרשמו כפול הזמן הממוצע של כל פעולה. אפשר לשנות את הזמנים למטה.
            </p>
            <div className="qual-tiles">
              <Tile
                icon="clock"
                label="שעות שירות ידני"
                value={`${hoursOf(t.totalMinutes)} שע׳`}
                sub={`ב־${report.period.days} הימים האחרונים${other ? ` · מזה אחרים בצוות ${hoursOf(other)} שע׳` : ''}`}
              />
              <Tile icon="users" label="זמן שירות ידני ללקוח" value={t.perCustomerWeek === null ? MISSING : `${t.perCustomerWeek} דק׳`} sub="בשבוע, למשתתף פעיל" />
              {t.people
                .filter((p) => p.key !== 'other')
                .map((p) => (
                  <Tile key={p.key} icon="briefcase" label={p.label} value={`${hoursOf(p.minutes)} שע׳`} sub={t.totalMinutes ? `${Math.round((p.minutes / t.totalMinutes) * 100)}% מהזמן` : 'אין פעולות בתקופה'} />
                ))}
            </div>
            <div className="qual-grid">
              <div className="adm-card qual-card">
                <h3>שעות שירות ידני לפי {unit}</h3>
                <Bars series={t.series} unit={unit} />
              </div>
              <div className="adm-card qual-card">
                <h3>אילו פעולות לוקחות הכי הרבה זמן</h3>
                <ActionBars actions={t.actions} people={t.people} />
              </div>
            </div>
            <MinutesForm minutes={t.minutes} onSaved={load} />
          </section>

          <section className="qual-section" aria-labelledby="q-auto">
            <h2 id="q-auto">איפה האוטומציה עוד לא מספיקה</h2>
            <div className="qual-grid">
              <div className="adm-card qual-card">
                <h3>פניות שעדי העבירה לצוות</h3>
                {s.tickets.byKind.length === 0 ? (
                  <p className="qual-empty">אין פניות לצוות בתקופה.</p>
                ) : (
                  <ul className="qual-kinds">
                    {s.tickets.byKind.map((k) => (
                      <li key={k.kind}>
                        <span>{k.label}</span>
                        <b>{num.format(k.count)}</b>
                      </li>
                    ))}
                  </ul>
                )}
                {s.tickets.wins > 0 && <p className="qual-small">ועוד {num.format(s.tickets.wins)} עדכוני הצלחה (לא נספרים כבעיה).</p>}
              </div>
              <div className="adm-card qual-card">
                <h3>מקרים שדרשו אדם</h3>
                <ul className="qual-kinds">
                  <li>
                    <span>ימי פנייה שבהם הצוות נכנס (הודעה ידנית או פנייה לצוות)</span>
                    <b>{s.ai.inquiries ? num.format(s.ai.neededPerson) : MISSING}</b>
                  </li>
                  <li>
                    <span>בדיקות עבודה שבהן הצוות שינה את החלטת הטיוטה של ה-AI</span>
                    <b>{s.works.aiDrafts ? `${num.format(s.works.aiChanged)} מתוך ${num.format(s.works.aiDrafts)}` : MISSING}</b>
                  </li>
                  <li>
                    <span>הודעות אוטומטיות שעדי עיכבה (מניעת כפילות)</span>
                    <b>{num.format(s.held)}</b>
                  </li>
                </ul>
              </div>
            </div>
          </section>

          <section className="qual-section" aria-labelledby="q-customers">
            <h2 id="q-customers">התקדמות המשתתפים</h2>
            <p className="qual-note">
              <Icon name="flag" size={14} /> למידה (משימות בתוכנית) מוצגת בנפרד מתוצאות עסקיות. ההשוואה היא בין נקודת ההתחלה (האבחון או החודש הראשון שדווח) לבין החודש המלא האחרון. מספרים שהמשתתף דיווח
              מסומנים "דיווח עצמי" עד שמסמנים אותם כמאומתים. ללקוחות אין עדיין מלווה אחראי קבוע, ולכן הפירוק לפי ירין ואורן מופיע בזמן הצוות.
            </p>
            <div className="qual-tiles">
              <Tile icon="layers" label="התקדמו בלמידה בתקופה" value={`${c.summary.learned}/${c.summary.count}`} sub="השלימו לפחות משימה אחת בתוכנית" />
              <Tile icon="trendUp" label="שיפרו הכנסות" value={c.summary.revenue.known ? `${c.summary.revenue.up}/${c.summary.revenue.known}` : MISSING} sub={c.summary.missing ? `ל־${c.summary.missing} משתתפים חסרים נתונים להשוואה` : 'לכולם יש נתונים להשוואה'} />
              <Tile icon="phone" label="שיפור בביצוע" value={c.summary.actions.known ? `${c.summary.actions.up}/${c.summary.actions.known}` : MISSING} sub="יותר פניות, שיחות או עסקאות מבהתחלה" />
              <Tile icon="check" label="החודש האחרון אומת" value={`${c.summary.verified}/${c.summary.count}`} sub="השאר: דיווח עצמי או חסר" />
            </div>
            {c.rows.length === 0 ? (
              <div className="adm-card qual-empty">אין משתתפים פעילים שמתאימים לסינון.</div>
            ) : (
              <div className="qual-table-wrap adm-card">
                <table className="qual-table">
                  <thead>
                    <tr>
                      <th scope="col">משתתף</th>
                      <th scope="col">למידה</th>
                      <th scope="col">הכנסה</th>
                      <th scope="col">רווח</th>
                      <th scope="col">פניות</th>
                      <th scope="col">שיחות</th>
                      <th scope="col">עסקאות</th>
                      <th scope="col">מקור הנתונים</th>
                    </tr>
                  </thead>
                  <tbody>
                    {c.rows.map((r) => (
                      <tr key={r.id}>
                        <th scope="row">
                          <Link to={`/admin/customers/${r.id}`}>{r.name}</Link>
                          <small>{r.track ?? 'בלי מסלול'}</small>
                        </th>
                        <td>
                          <b>{r.learning.total === null ? MISSING : `${r.learning.completed}/${r.learning.total}`}</b>
                          <small>
                            {r.learning.inPeriod > 0 ? `+${r.learning.inPeriod} בתקופה` : 'אין משימות שהושלמו בתקופה'}
                            {r.learning.due > 0 && ` · ${r.learning.onTime}/${r.learning.due} משימות המשך בזמן`}
                          </small>
                        </td>
                        <Change from={r.business.from.revenue} now={r.business.now.revenue} money has={Boolean(r.business.latest)} />
                        <Change from={r.business.from.profit} now={r.business.now.profit} money has={Boolean(r.business.latest)} />
                        <Change from={r.business.from.leads} now={r.business.now.leads} has={Boolean(r.business.latest)} />
                        <Change from={r.business.from.calls} now={r.business.now.calls} has={Boolean(r.business.latest)} />
                        <Change from={r.business.from.deals} now={r.business.now.deals} has={Boolean(r.business.latest)} />
                        <td className="qual-source">
                          {!r.business.start ? (
                            <span className="qual-missing">{MISSING}</span>
                          ) : (
                            <>
                              <Source label="התחלה" point={r.business.start} onVerify={verify} />
                              {r.business.latest ? <Source label="עכשיו" point={r.business.latest} onVerify={verify} /> : <small className="qual-missing">אין עדיין חודש להשוואה</small>}
                            </>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  )
}

function Tile({ icon, label, value, sub, tone }: { icon: IconName; label: string; value: string; sub: ReactNode; tone?: 'warn' }) {
  const missing = value === MISSING
  return (
    <div className={`qual-tile${tone ? ` qual-tile--${tone}` : ''}`}>
      <span className="qual-tile__label">
        <Icon name={icon} size={15} /> {label}
      </span>
      <b className={missing ? 'qual-missing' : undefined}>{value}</b>
      <small>{sub}</small>
    </div>
  )
}

/** One bar per week or month (one series, so no legend). The oldest is on the right, as Hebrew is read. */
function Bars({ series, unit }: { series: { label: string; minutes: number }[]; unit: string }) {
  const hours = series.map((b) => hoursOf(b.minutes))
  const top = Math.max(...hours, 0)
  // A round top for the scale, with one line at the middle: 2, 4, 6, 8, 10, 20 …
  const step = [1, 2, 3, 4, 5, 10, 15, 20, 25, 50, 100, 200].find((n) => n * 2 >= top) ?? Math.ceil(top / 2)
  const max = step * 2
  const last = hours.length - 1
  if (top === 0) return <p className="qual-empty">אין עדיין פעולות של הצוות בתקופה.</p>
  return (
    <>
      <div className="qbars" role="img" aria-label={`שעות שירות ידני לפי ${unit}: ${series.map((b, i) => `${b.label} ${hours[i]}`).join(', ')}`}>
        <div className="qbars__grid" aria-hidden="true">
          {[max, step, 0].map((v) => (
            <span key={v}>
              <small>{v}</small>
            </span>
          ))}
        </div>
        <ol className="qbars__cols" aria-hidden="true">
          {series.map((b, i) => (
            <li key={`${b.label}-${i}`} tabIndex={0}>
              <span className="qbars__bar" style={{ height: `${(hours[i]! / max) * 100}%` }}>
                {i === last && hours[i]! > 0 && <em>{hours[i]}</em>}
              </span>
              <span className="qbars__tip">
                {unit} מ־{b.label}: <b>{hours[i]} שע׳</b>
              </span>
              <small className="qbars__x">{b.label}</small>
            </li>
          ))}
        </ol>
      </div>
      <details className="qual-details">
        <summary>הצגה כטבלה</summary>
        <table className="qual-mini">
          <thead>
            <tr>
              <th scope="col">{unit} מתאריך</th>
              <th scope="col">שעות</th>
            </tr>
          </thead>
          <tbody>
            {series.map((b, i) => (
              <tr key={`${b.label}-${i}`}>
                <td>{b.label}</td>
                <td>{hours[i]}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </>
  )
}

function ActionBars({ actions, people }: { actions: Report['team']['actions']; people: Report['team']['people'] }) {
  const top = Math.max(...actions.map((a) => a.minutes), 0)
  if (top === 0) return <p className="qual-empty">אין עדיין פעולות של הצוות בתקופה.</p>
  return (
    <ul className="qact">
      {actions.map((a) => (
        <li key={a.key}>
          <div className="qact__head">
            <span>{a.label}</span>
            <b>{hoursOf(a.minutes)} שע׳</b>
          </div>
          <span className="qact__track" aria-hidden="true">
            <span style={{ width: `${(a.minutes / top) * 100}%` }} />
          </span>
          <small>
            {num.format(a.count)} פעולות
            {a.minutes > 0 &&
              ` · ${people
                .filter((p) => a.byPerson[p.key] > 0)
                .map((p) => `${p.label} ${hoursOf(a.byPerson[p.key])}`)
                .join(' · ')}`}
          </small>
        </li>
      ))}
    </ul>
  )
}

function MinutesForm({ minutes, onSaved }: { minutes: Minutes; onSaved: () => void }) {
  const [value, setValue] = useState(minutes)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const changed = MINUTE_FIELDS.some((f) => value[f.key] !== minutes[f.key])
  const save = async () => {
    setBusy(true)
    setError(null)
    try {
      await api('/admin/quality/minutes', { method: 'PUT', body: value })
      onSaved()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }
  return (
    <details className="adm-card qual-minutes">
      <summary>
        <Icon name="clock" size={15} /> כמה דקות לוקחת כל פעולה (בממוצע)
      </summary>
      <div className="qual-minutes__fields">
        {MINUTE_FIELDS.map((f) => (
          <label key={f.key}>
            <span>{f.label}</span>
            <input
              className="input"
              type="number"
              min={0}
              max={240}
              inputMode="numeric"
              value={value[f.key]}
              onChange={(e) => setValue((v) => ({ ...v, [f.key]: Math.max(0, Math.min(240, Math.round(Number(e.target.value) || 0))) }))}
            />
          </label>
        ))}
      </div>
      {error && <p className="qual-error">{error}</p>}
      <button type="button" className="btn btn--sm btn--primary" disabled={!changed || busy} onClick={() => void save()}>
        {busy ? <span className="spinner" /> : <Icon name="check" size={14} />} שמירה
      </button>
    </details>
  )
}

/** A business number now, the start under it, and the change in words (never a color alone). */
function Change({ from, now, money: isMoney, has }: { from: Num; now: Num; money?: boolean; has: boolean }) {
  const show = (n: number) => (isMoney ? money.format(n) : num.format(n))
  if (!has) return <td>{from === null ? <span className="qual-missing">{MISSING}</span> : <><b>{show(from)}</b><small>בהתחלה</small></>}</td>
  if (now === null) return <td><span className="qual-missing">{MISSING}</span>{from !== null && <small>בהתחלה {show(from)}</small>}</td>
  if (from === null) return <td><b>{show(now)}</b><small>אין נתון התחלה</small></td>
  const diff = now - from
  const rel = from !== 0 ? Math.round((diff / Math.abs(from)) * 100) : null
  return (
    <td>
      <b>{show(now)}</b>
      <small className={diff > 0 ? 'qual-up' : diff < 0 ? 'qual-down' : undefined}>
        {diff > 0 ? <Icon name="arrowUp" size={11} /> : diff < 0 ? <Icon name="arrowDown" size={11} /> : null}
        {diff === 0 ? 'ללא שינוי' : `${diff > 0 ? 'עלייה' : 'ירידה'}${rel !== null ? ` ${Math.abs(rel)}%` : ''}`} · בהתחלה {show(from)}
      </small>
    </td>
  )
}

function Source({ label, point, onVerify }: { label: string; point: Point; onVerify: (p: Point, verified: boolean) => Promise<void> }) {
  const [busy, setBusy] = useState(false)
  const toggle = async () => {
    setBusy(true)
    await onVerify(point, !point.verified)
    setBusy(false)
  }
  return (
    <div className="qual-point">
      <span>
        {label}: {monthOf(point.month)}
        {point.baseline && ' (אבחון)'}
        {point.partial && ' (חודש חלקי)'}
      </span>
      <span className="qual-point__row">
        {point.verified ? (
          <span className="chip chip--success" title={`אומת על ידי ${point.verified.by}`}>
            <Icon name="check" size={12} /> אומת{point.verified.by ? ` · ${point.verified.by}` : ''}
          </span>
        ) : (
          <span className="chip">{point.fromSheet ? 'דיווח עצמי · טבלת הכספים' : 'דיווח עצמי'}</span>
        )}
        <button type="button" className="adm-link-btn" disabled={busy} onClick={() => void toggle()}>
          {point.verified ? 'ביטול האימות' : 'סימון כמאומת'}
        </button>
      </span>
    </div>
  )
}
