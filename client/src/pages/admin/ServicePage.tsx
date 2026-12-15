import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router'
import { Icon } from '../../components/Icon'
import { api, errorMessage } from '../../lib/api'

// The service centre ("ניהול שירות וביצועים", Yarin's mock-up of 15 Dec): four numbers of the week, the customers who
// need the team (each with the reason in one line and the recommended action), one green line for everyone else, and
// below, closed: what the system and Adi solved alone, what Adi handles now, what waits for us, and who learns without
// business activity.

type Tone = 'ok' | 'info' | 'warn' | 'danger'
type Row = {
  id: string
  name: string
  kind: string
  label: string
  step: number
  tone: Tone
  reason: string
  advice: string
  idleDays: number
  urgent: boolean
  learningOnly: boolean
  last: { at: string; text: string } | null
  away: { from: string; to: string; note: string }[]
}
type Snapshot = {
  builtAt: number
  week: { from: string; to: string }
  tiles: { income: number; closed: number; active: number; outreach: number; needYou: number }
  rows: Row[]
  adi: Row[]
  waiting: Row[]
  learning: Row[]
  fine: number
  solved: { id: string; name: string; what: string; by: 'adi' | 'system' | 'self'; at: string }[]
  adiAnswered: number
  modes: { serviceRemind: string; serviceAdapt: string; alerts: 'rehearsal' | 'live' }
}

const SHOWN = 4
const BY: Record<string, string> = { adi: 'עדי', system: 'המערכת', self: 'הלקוח לבד' }
const MODE: Record<string, string> = { off: 'כבויה', team: 'חזרה: רק אליכם', live: 'נשלחת ללקוחות' }
const money = (n: number) => `₪${Math.round(n).toLocaleString('he-IL')}`
const dayMonth = (iso: string) => iso.slice(0, 10).split('-').reverse().slice(0, 2).join('.')
const today = () => new Date(Date.now() + 2 * 3_600_000).toISOString().slice(0, 10)

export function ServicePage() {
  const [data, setData] = useState<Snapshot | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [all, setAll] = useState(false)
  const [note, setNote] = useState<string | null>(null)

  const load = useCallback(
    (fresh = false) =>
      api<Snapshot>(`/admin/service${fresh ? '?fresh=1' : ''}`)
        .then((res) => {
          setData(res)
          setError(null)
        })
        .catch((err) => setError(errorMessage(err))),
    [],
  )
  useEffect(() => {
    void load()
  }, [load])

  const act = async (key: string, run: () => Promise<unknown>, done: string) => {
    setBusy(key)
    setNote(null)
    try {
      await run()
      await load(true)
      setNote(done)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(null)
    }
  }

  const runNow = () => act('run', () => api('/admin/service/run', { method: 'POST' }), 'הבדיקה רצה עכשיו על כל הלקוחות.')
  const setAlerts = (mode: 'rehearsal' | 'live') =>
    act('alerts', () => api('/admin/service/alerts', { method: 'PUT', body: { mode } }), mode === 'live' ? 'ההתראות למלווים יישלחו בוואטסאפ.' : 'ההתראות למלווים במצב חזרה.')

  const rows = data ? (all ? data.rows : data.rows.slice(0, SHOWN)) : []

  return (
    <div className="adm-page ctl svc">
      <header className="ctl__hello">
        <div>
          <h1>שירות וביצועים</h1>
          <p>מי צריך אותך, ומה המערכת ועדי עושות בלעדייך</p>
        </div>
        <button type="button" className="btn btn--ghost btn--sm" onClick={() => void load(true)} disabled={busy !== null} title="רענון">
          <Icon name="refresh" size={16} /> רענון
        </button>
      </header>

      {error && (
        <div className="alert alert--error" role="alert">
          <Icon name="alert" size={18} /> {error}
        </div>
      )}
      {note && (
        <p className="ctl__note" role="status">
          <Icon name="check" size={16} /> {note}
        </p>
      )}

      {!data ? (
        !error && (
          <div className="page-loader">
            <span className="spinner" />
          </div>
        )
      ) : (
        <>
          <div className="ctl__kpis">
            <div className="ctl__kpi">
              <span>סליקות לקוחות השבוע</span>
              <b>{money(data.tiles.income)}</b>
            </div>
            <div className="ctl__kpi">
              <span>לקוחות שסגרו השבוע</span>
              <b>
                {data.tiles.closed}/{data.tiles.active}
              </b>
            </div>
            <div className="ctl__kpi">
              <span>פניות שבוצעו</span>
              <b>{data.tiles.outreach}</b>
            </div>
            <div className={`ctl__kpi${data.tiles.needYou ? ' is-danger' : ''}`}>
              <span>דורשים התערבות שלך</span>
              <b>{data.tiles.needYou}</b>
            </div>
          </div>

          <section className="ctl__today" aria-labelledby="svc-need">
            <h2 id="svc-need">לקוחות שדורשים טיפול</h2>
            {data.rows.length === 0 ? (
              <p className="svc__empty">אף לקוח לא צריך אותך כרגע.</p>
            ) : (
              <ul className="svc__list">
                {rows.map((r) => (
                  <ServiceItem key={r.id} row={r} onChanged={(msg) => void load(true).then(() => setNote(msg))} />
                ))}
              </ul>
            )}
            {data.rows.length > SHOWN && (
              <button type="button" className="btn btn--outline btn--sm svc__more" onClick={() => setAll(!all)}>
                {all ? 'הצג פחות' : `הצג עוד ${data.rows.length - SHOWN}`}
              </button>
            )}
            <p className="svc__fine">
              <Icon name="check" size={16} /> {data.fine} לקוחות נוספים אינם דורשים התערבות כרגע.
            </p>
          </section>

          <details className="svc__box">
            <summary>
              מה המערכת ועדי פתרו לבד <span>{data.solved.length + data.adiAnswered}</span>
            </summary>
            <p className="svc__line">עדי ענתה ל-{data.adiAnswered} הודעות של לקוחות בשבוע האחרון, בלי להעביר אליכם.</p>
            {data.solved.length === 0 ? (
              <p className="svc__line">עוד אין עיכובים שנפתרו בשבועיים האחרונים.</p>
            ) : (
              <ul className="svc__mini">
                {data.solved.slice(0, 8).map((s, i) => (
                  <li key={`${s.id}-${i}`}>
                    <Link to={`/admin/customers/${s.id}`}>{s.name}</Link> <span>{s.what}</span> <small>{`${BY[s.by]}, ${dayMonth(s.at)}`}</small>
                  </li>
                ))}
              </ul>
            )}
          </details>

          <MiniBox title="בטיפול של עדי" hint="יום או יומיים בלי ביצוע: עדי מזכירה ומבררת מה עוצר." rows={data.adi} />
          <MiniBox title="ממתינים לבדיקה שלנו" hint="עבודה שמחכה לכם אינה אי-ביצוע של הלקוח." rows={data.waiting} />
          <MiniBox title="לומדים בלי עשייה עסקית" hint="5 שיעורים ומעלה בשבועיים, בלי לידים, בלי הכנסות ובלי משימות עסקיות." rows={data.learning} />

          <details className="svc__box">
            <summary>איך זה עובד</summary>
            <ul className="svc__rules">
              <li>יום עבודה בלי ביצוע: עדי מזכירה ({MODE[data.modes.serviceRemind] ?? data.modes.serviceRemind}).</li>
              <li>יומיים: עדי מבררת מה עוצר ומקטינה את המשימה ({MODE[data.modes.serviceAdapt] ?? data.modes.serviceAdapt}).</li>
              <li>3 ימים בלי התקדמות: המלווה מקבל התראה.</li>
              <li>7 ימים בלי מענה ובלי פעילות: בדיקת נשירה אישית.</li>
              <li>תסכול, רצון להפסיק או תלונה: התראה מיד.</li>
              <li>שישי, שבת, חגים וחופשה לא נספרים. לקוח שעובד במערכת, ב-CRM או מכניס כסף אינו בסיכון, גם אם לא עונה לעדי.</li>
            </ul>
            <p className="svc__line">
              ההודעות של עדי נקבעות ב<Link to="/admin/adi">הגדרות עדי</Link>. התראות למלווים בוואטסאפ: {data.modes.alerts === 'live' ? 'פעילות' : 'מצב חזרה (רק בפעמון וביומן)'}.
            </p>
            <div className="svc__actions">
              <button type="button" className="btn btn--outline btn--sm" disabled={busy !== null} onClick={() => void setAlerts(data.modes.alerts === 'live' ? 'rehearsal' : 'live')}>
                {busy === 'alerts' && <span className="spinner" />}
                {data.modes.alerts === 'live' ? 'החזרת ההתראות למצב חזרה' : 'הפעלת התראות בוואטסאפ'}
              </button>
              <button type="button" className="btn btn--ghost btn--sm" disabled={busy !== null} onClick={() => void runNow()}>
                {busy === 'run' && <span className="spinner" />} בדיקה עכשיו
              </button>
            </div>
          </details>
        </>
      )}
    </div>
  )
}

function ServiceItem({ row, onChanged }: { row: Row; onChanged: (message: string) => void }) {
  const [away, setAway] = useState(false)
  const [from, setFrom] = useState(today())
  const [to, setTo] = useState(today())
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const save = async () => {
    setBusy(true)
    setError(null)
    try {
      await api(`/admin/service/customers/${row.id}/away`, { method: 'POST', body: { from, to, note: text } })
      setAway(false)
      onChanged(`החופשה של ${row.name} נשמרה. הימים האלה לא נספרים.`)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <li className={`svc__item is-${row.tone}`}>
      <span className="svc__dot" aria-hidden="true" />
      <div className="svc__text">
        <div className="svc__head">
          <Link to={`/admin/customers/${row.id}`}>{row.name}</Link>
          <span className={`ctl__tag is-${row.tone === 'danger' ? 'danger' : row.tone === 'warn' ? 'warn' : 'info'}`}>{row.label}</span>
        </div>
        <p>{row.reason}</p>
        {row.advice && (
          <p className="svc__advice">
            פעולה מומלצת: <b>{row.advice}</b>
          </p>
        )}
        {row.last && <small>{row.last.text}</small>}
        {row.away.length > 0 && <small>{`בחופשה: ${row.away.map((a) => `${dayMonth(a.from)}–${dayMonth(a.to)}`).join(', ')}`}</small>}
        {away ? (
          <div className="svc__away">
            <label>
              מ־
              <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
            </label>
            <label>
              עד
              <input type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} />
            </label>
            <input type="text" value={text} maxLength={120} placeholder="סיבה (לא חובה)" onChange={(e) => setText(e.target.value)} />
            <button type="button" className="btn btn--primary btn--sm" disabled={busy || !from || !to} onClick={() => void save()}>
              {busy && <span className="spinner" />} שמירה
            </button>
            <button type="button" className="btn btn--ghost btn--sm" onClick={() => setAway(false)}>
              ביטול
            </button>
            {error && <small className="svc__error">{error}</small>}
          </div>
        ) : (
          <button type="button" className="svc__link" onClick={() => setAway(true)}>
            סימון חופשה
          </button>
        )}
      </div>
    </li>
  )
}

function MiniBox({ title, hint, rows }: { title: string; hint: string; rows: Row[] }) {
  return (
    <details className="svc__box">
      <summary>
        {title} <span>{rows.length}</span>
      </summary>
      <p className="svc__line">{hint}</p>
      {rows.length > 0 && (
        <ul className="svc__mini">
          {rows.slice(0, 12).map((r) => (
            <li key={r.id}>
              <Link to={`/admin/customers/${r.id}`}>{r.name}</Link> <span>{r.reason || r.label}</span>
              {r.last && <small>{r.last.text}</small>}
            </li>
          ))}
        </ul>
      )}
    </details>
  )
}
