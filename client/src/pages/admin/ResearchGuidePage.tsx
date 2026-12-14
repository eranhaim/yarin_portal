import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router'
import { Icon } from '../../components/Icon'
import { api, ApiError, errorMessage } from '../../lib/api'
import { LOCALE } from '../../lib/format'
import {
  formatDay,
  formatLength,
  KIND_LABELS,
  SOURCE_LABELS,
  WHO_LABELS,
  type Call,
  type CustomerResearch,
  type GuideHome,
  type ResearchCategory,
  type ResearchGuide,
  type UsageHome,
} from '../../lib/research'
import './modelingUsage.css'
import './researchGuide.css'

// "אווטאר ומחקר" for the team (Yarin's list of 12/10, items 3 and 4):
// - "המדריך ללקוח": what the customer sees next to every category of the avatar (the questions to ask, why we ask,
//   what we look for), the texts that help to get calls, the number of calls that checks an avatar, and the monthly
//   limit of AI readings. Everything starts empty: the team writes its own words, the system invents none.
// - "שימוש ועלות": the calls and the AI readings of every customer in a month, with an estimated price.
// - The calls of one customer (from a row of the table), for the mentor who prepares a meeting.

type Tab = 'guide' | 'usage'

const num = new Intl.NumberFormat(LOCALE)
const monthName = new Intl.DateTimeFormat(LOCALE, { month: 'long', year: 'numeric', timeZone: 'UTC' })
const monthLabel = (month: string) => monthName.format(new Date(`${month}-01T00:00:00Z`))
const usd = (value: number) => (value === 0 ? '$0' : value < 1 ? `$${value.toFixed(3)}` : `$${value.toFixed(2)}`)
const fieldError = (err: unknown) => (err instanceof ApiError && Object.values(err.fields)[0] ? Object.values(err.fields)[0]! : errorMessage(err))

/** The last six months, the newest first, as "YYYY-MM" (Israel time). */
function lastMonths(): string[] {
  const now = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem', year: 'numeric', month: '2-digit' }).format(new Date())
  const [y, m] = now.split('-').map(Number)
  return Array.from({ length: 6 }, (_, i) => {
    const d = new Date(Date.UTC(y!, m! - 1 - i, 1))
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`
  })
}

export function ResearchGuidePage() {
  const [params, setParams] = useSearchParams()
  const tab: Tab = params.get('tab') === 'usage' || params.get('customer') ? 'usage' : 'guide'
  const customer = params.get('customer') ?? ''
  const call = params.get('call') ?? ''

  const go = (next: Record<string, string>) => setParams(next, { replace: false })

  return (
    <div className="adm-page musage rsg">
      <header className="adm-page__head">
        <div>
          <h1>אווטאר ומחקר</h1>
          <p>השאלות והנוסחים שהלקוחות רואים ליד האווטאר, והשימוש בתיעוד השיחות.</p>
        </div>
      </header>

      <div className="adm-tabs" role="tablist" aria-label="אווטאר ומחקר">
        <button type="button" role="tab" className="adm-tab" aria-selected={tab === 'guide'} onClick={() => go({})}>
          המדריך ללקוח
        </button>
        <button type="button" role="tab" className="adm-tab" aria-selected={tab === 'usage'} onClick={() => go({ tab: 'usage' })}>
          שימוש ועלות
        </button>
      </div>

      {tab === 'guide' ? (
        <GuideEditor />
      ) : customer ? (
        <CustomerCalls key={customer} customerId={customer} callId={call} onBack={() => go({ tab: 'usage' })} onOpen={(id) => go(id ? { customer, call: id } : { customer })} />
      ) : (
        <Usage onOpen={(id) => go({ customer: id })} />
      )}
    </div>
  )
}

// ---------- The guide ----------

function GuideEditor() {
  const [home, setHome] = useState<GuideHome | null>(null)
  const [guide, setGuide] = useState<ResearchGuide | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<{ text: string; error?: boolean } | null>(null)

  useEffect(() => {
    api<GuideHome>('/admin/research-guide')
      .then((res) => {
        // Only the first answer fills the form: a second answer never replaces what was typed meanwhile.
        setHome((now) => now ?? res)
        setGuide((now) => now ?? res.guide)
      })
      .catch((err: unknown) => setError(errorMessage(err)))
  }, [])

  if (error)
    return (
      <div className="alert alert--error" role="alert">
        {error}
      </div>
    )
  if (!home || !guide)
    return (
      <div className="page-loader">
        <span className="spinner" />
      </div>
    )

  const dirty = JSON.stringify(guide) !== JSON.stringify(home.guide)
  const limits = home.limits
  const setCategory = (key: ResearchCategory, patch: Partial<ResearchGuide['categories'][ResearchCategory]>) => {
    setNote(null)
    setGuide({ ...guide, categories: { ...guide.categories, [key]: { ...guide.categories[key], ...patch } } })
  }
  const setOutreach = (patch: Partial<ResearchGuide['outreach']>) => {
    setNote(null)
    setGuide({ ...guide, outreach: { ...guide.outreach, ...patch } })
  }
  const filled = (key: ResearchCategory) => guide.categories[key].questions.filter((q) => q.trim()).length

  const save = async (e: FormEvent) => {
    e.preventDefault()
    if (!Number.isInteger(guide.targetCalls) || guide.targetCalls < limits.targetMin || guide.targetCalls > limits.targetMax) return setNote({ text: `מספר השיחות לאימות: מספר שלם בין ${limits.targetMin} ל־${limits.targetMax}`, error: true })
    if (!Number.isInteger(guide.monthly) || guide.monthly < limits.monthlyMin || guide.monthly > limits.monthlyMax) return setNote({ text: `המכסה החודשית: מספר שלם בין ${limits.monthlyMin} ל־${limits.monthlyMax}`, error: true })
    setBusy(true)
    setNote(null)
    try {
      const body: ResearchGuide = {
        ...guide,
        categories: Object.fromEntries(home.categories.map((c) => [c.key, { ...guide.categories[c.key], questions: guide.categories[c.key].questions.map((q) => q.trim()).filter(Boolean) }])) as ResearchGuide['categories'],
      }
      const res = await api<GuideHome>('/admin/research-guide', { method: 'PUT', body })
      setHome(res)
      setGuide(res.guide)
      setNote({ text: 'נשמר. הלקוחות רואים את השינוי בתוך כחצי דקה.' })
    } catch (err) {
      setNote({ text: fieldError(err), error: true })
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="rsg-form" noValidate onSubmit={(e) => void save(e)}>
      <p className="musage-note">
        <Icon name="alert" size={16} />
        <span>
          <b>המערכת לא ממציאה תוכן.</b> כל שדה כאן מתחיל ריק, ורק מה שתכתבו מוצג ללקוחות. קטגוריה בלי שאלות מציגה ללקוח רק את השאלות של דף העבודה מהשיעור.
        </span>
      </p>

      <section className="adm-card rsg-card" aria-labelledby="rsg-cats">
        <div>
          <h2 id="rsg-cats">שאלות לכל קטגוריה באווטאר</h2>
          <p className="rsg-hint">אילו שאלות הלקוח שואל את קהל היעד, למה שואלים אותן, ומה מחפשים בתשובה. שאלה בכל שורה.</p>
        </div>
        <div className="rsg-cats">
          {home.categories.map((c) => {
            const g = guide.categories[c.key]
            const count = filled(c.key)
            return (
              <details key={c.key} className="rsg-cat">
                <summary>
                  <Icon name="chevronDown" size={16} />
                  <b>{c.label}</b>
                  <span className={`rsg-count${count === 0 ? ' is-empty' : ''}`}>{count === 0 ? 'ריק' : count === 1 ? 'שאלה אחת' : `${count} שאלות`}</span>
                </summary>
                <div className="rsg-cat__body">
                  <label className="rsg-field">
                    <span>השאלות ששואלים (שאלה בכל שורה, עד {limits.questions})</span>
                    <textarea
                      className="input"
                      rows={Math.max(4, g.questions.length + 1)}
                      value={g.questions.join('\n')}
                      onChange={(e) => setCategory(c.key, { questions: e.target.value.split('\n').slice(0, limits.questions).map((q) => q.slice(0, limits.question)) })}
                      placeholder="עוד לא נכתבו שאלות. כתבו כאן את השאלות של הקורס, שאלה בכל שורה."
                      disabled={busy}
                    />
                  </label>
                  <label className="rsg-field">
                    <span>למה שואלים</span>
                    <textarea className="input" rows={2} maxLength={limits.text} value={g.why} onChange={(e) => setCategory(c.key, { why: e.target.value })} placeholder="ריק: הלקוח לא יראה הסבר." disabled={busy} />
                  </label>
                  <label className="rsg-field">
                    <span>מה מחפשים בתשובה</span>
                    <textarea className="input" rows={2} maxLength={limits.text} value={g.lookFor} onChange={(e) => setCategory(c.key, { lookFor: e.target.value })} placeholder="ריק: הלקוח לא יראה הסבר." disabled={busy} />
                  </label>
                </div>
              </details>
            )
          })}
        </div>
      </section>

      <section className="adm-card rsg-card" aria-labelledby="rsg-out">
        <div>
          <h2 id="rsg-out">איך משיגים שיחות</h2>
          <p className="rsg-hint">הלקוח רואה את שלושת הנוסחים בלשונית "איך משיגים שיחות", עם כפתור העתקה. שדה ריק לא מוצג.</p>
        </div>
        <label className="rsg-field">
          <span>למי פונים</span>
          <textarea className="input" rows={4} maxLength={limits.outreach} value={guide.outreach.who} onChange={(e) => setOutreach({ who: e.target.value })} placeholder="ריק. כתבו כאן למי כדאי לפנות לשיחת מחקר." disabled={busy} />
        </label>
        <label className="rsg-field">
          <span>הודעת פנייה</span>
          <textarea className="input" rows={5} maxLength={limits.outreach} value={guide.outreach.message} onChange={(e) => setOutreach({ message: e.target.value })} placeholder="ריק. כתבו כאן את נוסח הפנייה שהלקוח יעתיק." disabled={busy} />
        </label>
        <label className="rsg-field">
          <span>הודעת המשך (פולואפ)</span>
          <textarea className="input" rows={4} maxLength={limits.outreach} value={guide.outreach.followUp} onChange={(e) => setOutreach({ followUp: e.target.value })} placeholder="ריק. כתבו כאן מה שולחים למי שלא ענה." disabled={busy} />
        </label>
      </section>

      <section className="adm-card rsg-card" aria-labelledby="rsg-nums">
        <h2 id="rsg-nums">מספרים</h2>
        <div className="rsg-nums">
          <label className="rsg-field">
            <span>כמה שיחות מחקר מאמתות אווטאר</span>
            <input className="input" type="number" inputMode="numeric" min={limits.targetMin} max={limits.targetMax} step={1} value={Number.isNaN(guide.targetCalls) ? '' : guide.targetCalls} onChange={(e) => setGuide({ ...guide, targetCalls: e.target.value === '' ? Number.NaN : Number(e.target.value) })} disabled={busy} />
            <small>עד אז הלקוח יכול להמשיך עם אווטאר ראשוני שמסומן "השערה".</small>
          </label>
          <label className="rsg-field">
            <span>ניתוחי AI של שיחות בחודש, לכל לקוח</span>
            <input className="input" type="number" inputMode="numeric" min={limits.monthlyMin} max={limits.monthlyMax} step={1} value={Number.isNaN(guide.monthly) ? '' : guide.monthly} onChange={(e) => setGuide({ ...guide, monthly: e.target.value === '' ? Number.NaN : Number(e.target.value) })} disabled={busy} />
            <small>המכסה מתחדשת ב־1 בכל חודש. תיעוד שיחה בלי AI לא נספר.</small>
          </label>
        </div>
      </section>

      <div className="rsg-save">
        {note && (
          <small className={`musage-form-note${note.error ? ' is-error' : ''}`} role="status">
            {note.text}
          </small>
        )}
        {dirty && !note && <small className="rsg-dirty">יש שינויים שלא נשמרו</small>}
        <button type="submit" className="btn btn--primary" disabled={busy || !dirty}>
          {busy ? 'שומר…' : 'שמירה'}
        </button>
      </div>
    </form>
  )
}

// ---------- The use of a month ----------

function Usage({ onOpen }: { onOpen: (customerId: string) => void }) {
  const [months] = useState(lastMonths)
  const [month, setMonth] = useState(months[0]!)
  const [report, setReport] = useState<UsageHome | null>(null)
  const [error, setError] = useState('')

  const read = useCallback(
    () =>
      api<UsageHome>(`/admin/research-usage?month=${month}`)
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

  return (
    <>
      <div className="rsg-bar">
        <select className="input musage-month" value={month} onChange={(e) => setMonth(e.target.value)} aria-label="חודש">
          {months.map((m) => (
            <option key={m} value={m}>
              {monthLabel(m)}
            </option>
          ))}
        </select>
      </div>

      <p className="musage-note">
        <Icon name="alert" size={16} />
        <span>
          <b>העלות היא הערכה, לא חשבונית.</b> היא מחושבת מהטוקנים של כל קריאה לפי מחירון המודל, בדולרים. העלות של זיהוי הדיבור בהקלטות לא כלולה. מספר השיחות והדקות הוא של כל הזמן; הניתוחים והעלות הם של החודש שנבחר.
        </span>
      </p>

      {error && (
        <div className="alert alert--error" role="alert">
          {error}
        </div>
      )}

      {!report ? (
        !error && (
          <div className="page-loader">
            <span className="spinner" />
          </div>
        )
      ) : (
        <>
          <section className="musage-tiles rsg-tiles" aria-label={`סיכום ${monthLabel(report.month)}`}>
            <div className="musage-tile">
              <span className="musage-tile__label">ניתוחי AI בחודש</span>
              <b>{num.format(report.total.readings)}</b>
              <small>מכסה ללקוח: {num.format(report.limit)} בחודש</small>
            </div>
            <div className="musage-tile">
              <span className="musage-tile__label">עלות החודש (הערכה)</span>
              <b>
                <bdi dir="ltr">≈ {usd(report.total.costUsd)}</bdi>
              </b>
              {report.total.unpriced > 0 && <small>{num.format(report.total.unpriced)} קריאות במחיר של מודל ברירת המחדל</small>}
            </div>
            <div className="musage-tile">
              <span className="musage-tile__label">לקוחות עם שיחות</span>
              <b>{num.format(report.rows.filter((r) => r.calls > 0).length)}</b>
            </div>
          </section>

          {report.rows.length === 0 ? (
            <div className="adm-card musage-empty">עוד אף לקוח לא תיעד שיחה.</div>
          ) : (
            <div className="adm-card musage-table-wrap">
              <table className="musage-table">
                <thead>
                  <tr>
                    <th scope="col">לקוח</th>
                    <th scope="col" className="is-num">
                      שיחות
                    </th>
                    <th scope="col" className="is-num">
                      דקות הקלטה
                    </th>
                    <th scope="col" className="is-num">
                      ניתוחי AI בחודש
                    </th>
                    <th scope="col" className="is-num">
                      טוקנים
                    </th>
                    <th scope="col" className="is-num">
                      עלות (הערכה)
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {report.rows.map((r, i) => (
                    <tr key={r.customerId ?? `gone-${i}`} className={r.readings === 0 ? 'is-idle' : undefined}>
                      <th scope="row" data-label="לקוח">
                        {r.customerId ? (
                          <button type="button" className="adm-link-btn" onClick={() => onOpen(r.customerId!)}>
                            {r.name}
                          </button>
                        ) : (
                          <span className="musage-muted">{r.name}</span>
                        )}
                      </th>
                      <td className="is-num" data-label="שיחות">
                        {num.format(r.calls)}
                      </td>
                      <td className="is-num" data-label="דקות הקלטה">
                        {num.format(r.minutes)}
                      </td>
                      <td className="is-num" data-label="ניתוחי AI בחודש">
                        {num.format(r.readings)}
                      </td>
                      <td className="is-num" data-label="טוקנים">
                        {num.format(r.tokens)}
                      </td>
                      <td className="is-num musage-cost" data-label="עלות (הערכה)">
                        <bdi dir="ltr">≈ {usd(r.costUsd)}</bdi>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </>
  )
}

// ---------- The calls of one customer ----------

function CustomerCalls({ customerId, callId, onBack, onOpen }: { customerId: string; callId: string; onBack: () => void; onOpen: (callId: string) => void }) {
  const [home, setHome] = useState<CustomerResearch | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    api<CustomerResearch>(`/admin/customers/${customerId}/research`)
      .then(setHome)
      .catch((err: unknown) => setError(errorMessage(err)))
  }, [customerId])

  if (error)
    return (
      <>
        <button type="button" className="adm-link-btn rsg-back" onClick={onBack}>
          <Icon name="chevronRight" size={15} /> חזרה לטבלה
        </button>
        <div className="alert alert--error" role="alert">
          {error}
        </div>
      </>
    )
  if (!home)
    return (
      <div className="page-loader">
        <span className="spinner" />
      </div>
    )

  const labelOf = new Map(home.categories.map((c) => [c.key, c.label]))
  if (callId) return <CallReader key={callId} customerId={customerId} callId={callId} labelOf={labelOf} onBack={() => onOpen('')} />

  const s = home.state
  return (
    <>
      <button type="button" className="adm-link-btn rsg-back" onClick={onBack}>
        <Icon name="chevronRight" size={15} /> חזרה לטבלה
      </button>
      <section className="adm-card rsg-card">
        <div className="rsg-who">
          <h2>
            השיחות של <Link to={`/admin/customers/${customerId}`}>{home.name}</Link>
          </h2>
          <span className={`rsg-state${s.validated ? ' is-ok' : s.hypothesis ? ' is-wait' : ''}`}>{s.validated ? 'האווטאר אומת בשיחות' : s.hypothesis ? `אווטאר ראשוני (השערה): ${s.calls} מתוך ${s.target} שיחות` : `${s.calls} מתוך ${s.target} שיחות מחקר`}</span>
        </div>
        <p className="rsg-hint">שיחה יכולה לכלול דברים שאמר אדם שלישי. פתחו אותה רק כשזה נחוץ להכנת פגישה.</p>
        {home.calls.length === 0 ? (
          <p className="musage-muted">הלקוח עוד לא תיעד שיחות.</p>
        ) : (
          <ul className="rsg-calls">
            {home.calls.map((c) => (
              <li key={c.id}>
                <button type="button" className="rsg-call" onClick={() => onOpen(c.id)}>
                  <span className="rsg-call__main">
                    <b>{c.title || KIND_LABELS[c.kind]}</b>
                    <small>
                      {KIND_LABELS[c.kind]} · {formatDay(c.on)}
                      {c.who ? ` · ${WHO_LABELS[c.who]}` : ''} · {SOURCE_LABELS[c.source]}
                      {c.seconds ? ` · ${formatLength(c.seconds)}` : ''}
                    </small>
                  </span>
                  <span className="rsg-call__side">
                    {c.status === 'listening' ? 'בתמלול' : c.status === 'failed' ? 'התמלול נכשל' : c.added > 0 ? `${c.added} באווטאר` : c.proposed > 0 ? `${c.proposed} מחכים לאישור` : ''}
                    <Icon name="chevronLeft" size={15} />
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="adm-card rsg-card">
        <h2>מה הלקוח הוסיף לאווטאר</h2>
        {home.items.length === 0 ? (
          <p className="musage-muted">עוד אין פריטים שנוספו משיחות או ידנית.</p>
        ) : (
          <div className="rsg-items">
            {home.categories
              .filter((c) => home.items.some((i) => i.category === c.key))
              .map((c) => (
                <div key={c.key} className="rsg-items__cat">
                  <h3>{c.label}</h3>
                  <ul>
                    {home.items
                      .filter((i) => i.category === c.key)
                      .map((i) => (
                        <li key={i.id}>
                          <span>{i.text}</span>
                          {i.quote && <q>{i.quote}</q>}
                          <small>{i.source === 'call' ? `מתוך: ${i.callTitle || 'שיחה'}` : 'נוסף ידנית'}</small>
                        </li>
                      ))}
                  </ul>
                </div>
              ))}
          </div>
        )}
      </section>
    </>
  )
}

function CallReader({ customerId, callId, labelOf, onBack }: { customerId: string; callId: string; labelOf: Map<ResearchCategory, string>; onBack: () => void }) {
  const [call, setCall] = useState<Call | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    api<{ call: Call }>(`/admin/customers/${customerId}/research/calls/${callId}`)
      .then((res) => setCall(res.call))
      .catch((err: unknown) => setError(errorMessage(err)))
  }, [customerId, callId])

  const back = (
    <button type="button" className="adm-link-btn rsg-back" onClick={onBack}>
      <Icon name="chevronRight" size={15} /> חזרה לשיחות של הלקוח
    </button>
  )
  if (error)
    return (
      <>
        {back}
        <div className="alert alert--error" role="alert">
          {error}
        </div>
      </>
    )
  if (!call)
    return (
      <div className="page-loader">
        <span className="spinner" />
      </div>
    )

  const added = call.findings.filter((f) => f.state === 'added')
  const proposed = call.findings.filter((f) => f.state === 'proposed')
  return (
    <>
      {back}
      <section className="adm-card rsg-card">
        <div>
          <h2>{call.title || KIND_LABELS[call.kind]}</h2>
          <p className="rsg-hint">
            {KIND_LABELS[call.kind]} · {formatDay(call.on)}
            {call.who ? ` · ${WHO_LABELS[call.who]}` : ''} · {SOURCE_LABELS[call.source]}
            {call.seconds ? ` · ${formatLength(call.seconds)}` : ''}
          </p>
        </div>
        {call.audioUrl && <audio className="rsg-audio" controls preload="none" src={call.audioUrl} />}
        {call.summary && (
          <div>
            <h3>סיכום ה-AI</h3>
            <p className="rsg-text">{call.summary}</p>
          </div>
        )}
        {[
          { title: 'נכנסו לאווטאר', list: added },
          { title: 'מחכים לאישור הלקוח', list: proposed },
        ]
          .filter((g) => g.list.length > 0)
          .map((g) => (
            <div key={g.title}>
              <h3>{g.title}</h3>
              <ul className="rsg-findings">
                {g.list.map((f) => (
                  <li key={f.id}>
                    <b>{labelOf.get(f.category) ?? f.category}</b>
                    <span>{f.text}</span>
                    {f.quote && <q>{f.quote}</q>}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        <div>
          <h3>התמלול</h3>
          {call.transcript ? <p className="rsg-text rsg-transcript">{call.transcript}</p> : <p className="musage-muted">{call.status === 'listening' ? 'ההקלטה בתמלול.' : 'אין תמלול.'}</p>}
        </div>
      </section>
    </>
  )
}
