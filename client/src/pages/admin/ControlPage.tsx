import { useCallback, useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { Avatar } from '../../components/Avatar'
import { Icon, type IconName } from '../../components/Icon'
import { api, errorMessage } from '../../lib/api'
import { israelDay } from '../../lib/format'
import type { AdminIdentity } from '../../lib/types'
import { alertsChanged, markAlertsRead, tagTone } from './alerts'

// The control center (PDF tasks 34 and 36; mockups V16 and V52): the first admin screen of the day. A greeting, four
// numbers, and "מה דורש אותך היום?": only what needs Yarin or Oran now, each alert with its reason, a recommended
// action, an owner, a due date and a status, and the actions of the plan: handle, move to Oran, return to Adi,
// snooze, close. Everything else is Adi's (the green box) or on track (the last box).

type Tone = 'ok' | 'info' | 'warn' | 'danger'
type Owner = 'yarin' | 'oren' | 'both' | 'adi'
export type ControlSection = 'risk' | 'tickets' | 'team' | 'checks' | 'handins' | 'meetings' | 'overdue'
type RowState = { owner: '' | 'yarin' | 'oren' | 'adi'; state: 'open' | 'snoozed' | 'closed'; until: string | null; dueAt: string | null; by: string; at: string; seen: boolean }
export type ControlRow = {
  key: string
  section: ControlSection
  kind: string
  customer: { id: string; name: string; phone: string }
  title: string
  why: string
  tone: Tone
  tag: string
  advice: string
  owner: 'yarin' | 'oren' | 'both'
  dueAt: string | null
  id: string | null
  link: string
  at: string | null
  state: RowState | null
  parked: boolean
}
type Control = { builtAt: string; customers: number; calm: { id: string; name: string }[]; adi: { sent: number; people: number }; rows: ControlRow[]; closed: number }

type Filter = 'all' | 'risk' | 'tickets' | 'team' | 'reviews' | 'meetings' | 'overdue' | 'parked'
const FILTERS: { key: Filter; label: string; match: (r: ControlRow) => boolean }[] = [
  { key: 'all', label: 'הכול', match: () => true },
  { key: 'risk', label: 'בסיכון', match: (r) => r.section === 'risk' },
  { key: 'tickets', label: 'ממתינים למענה', match: (r) => r.section === 'tickets' },
  { key: 'team', label: 'משימות צוות', match: (r) => r.section === 'team' },
  { key: 'reviews', label: 'לבדיקה ולאישור', match: (r) => r.section === 'checks' || r.section === 'handins' },
  { key: 'meetings', label: 'פגישות קרובות', match: (r) => r.section === 'meetings' },
  { key: 'overdue', label: 'באיחור', match: (r) => r.section === 'overdue' },
]

const OWNER_HE: Record<Owner, string> = { yarin: 'ירין', oren: 'אורן', both: 'ירין ואורן', adi: 'עדי' }
const KIND_ICON: Record<string, IconName> = {
  risk: 'alert',
  check: 'eye',
  files: 'clip',
  handin: 'inbox',
  ticket: 'chat',
  team: 'list',
  meeting: 'users',
  'overdue-follow': 'flag',
  'overdue-meeting': 'users',
  'overdue-plan': 'route',
}
/** The label of the main button ("טיפול") by the kind of alert. */
const HANDLE: Record<string, string> = {
  risk: 'לכרטיס הלקוח',
  check: 'לבדיקת העבודה',
  files: 'לקבצים',
  handin: 'לאישור ההגשה',
  ticket: 'לפנייה',
  meeting: 'לכרטיס הלקוח',
  team: 'למשימה בכרטיס',
}

const hourInIsrael = () => Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Jerusalem', hour: '2-digit', hourCycle: 'h23' }).format(new Date()))
function greeting(): string {
  const h = hourInIsrael()
  return h < 5 ? 'לילה טוב' : h < 12 ? 'בוקר טוב' : h < 17 ? 'צהריים טובים' : h < 22 ? 'ערב טוב' : 'לילה טוב'
}

const dayMonth = (iso: string) => {
  const [, m, d] = israelDay(iso).split('-')
  return `${Number(d)}.${Number(m)}`
}
/** "היום", "מחר", "עבר לפני 3 ימים" or "12.12". */
function dueText(iso: string | null): { text: string; late: boolean } | null {
  if (!iso) return null
  const day = israelDay(iso)
  const today = israelDay(new Date().toISOString())
  const tomorrow = israelDay(new Date(Date.now() + 86_400_000).toISOString())
  if (day === today) return { text: 'היום', late: false }
  if (day === tomorrow) return { text: 'מחר', late: false }
  if (day < today) {
    const days = Math.round((new Date(today).getTime() - new Date(day).getTime()) / 86_400_000)
    return { text: days === 1 ? 'עבר אתמול' : `עבר לפני ${days} ימים`, late: true }
  }
  return { text: dayMonth(iso), late: false }
}

function statusText(row: ControlRow): string {
  const s = row.state
  if (!s || (s.state === 'open' && !s.owner)) return 'חדש'
  if (row.parked && s.owner === 'adi') return `אצל עדי עד ${dayMonth(s.until!)}`
  if (row.parked && s.state === 'snoozed') return `נדחה עד ${dayMonth(s.until!)}`
  if (s.owner === 'oren' || s.owner === 'yarin') return `הועבר ל${OWNER_HE[s.owner]}`
  return 'חזר לרשימה'
}

export function ControlPage({ me }: { me: AdminIdentity }) {
  const [data, setData] = useState<Control | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [filter, setFilter] = useState<Filter>('all')
  const [open, setOpen] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)

  // A link from the bell (?alert=<key>) opens that alert, in the full list.
  const [params] = useSearchParams()
  const wanted = params.get('alert')
  const [linked, setLinked] = useState<string | null>(null)
  if (wanted !== linked) {
    setLinked(wanted)
    if (wanted) {
      setOpen(wanted)
      setFilter('all')
    }
  }
  useEffect(() => {
    if (!wanted || !data) return
    document.querySelector(`[data-alert="${CSS.escape(wanted)}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' })
  }, [wanted, data])

  const load = useCallback(
    (fresh = false) =>
      api<Control>(`/admin/control${fresh ? '?fresh=1' : ''}`)
        .then((res) => {
          setData(res)
          setError(null)
          // A fresh list may have fewer alerts (a ticket handled): the bell follows.
          if (fresh) alertsChanged()
        })
        .catch((err) => setError(errorMessage(err))),
    [],
  )

  useEffect(() => {
    void load()
  }, [load])

  const refresh = async () => {
    setBusy(true)
    await load(true)
    setBusy(false)
  }

  /** An action changed one alert: put its new state in place (a closed alert leaves the list). */
  const changed = (row: ControlRow, message: string) => {
    setNote(message)
    alertsChanged()
    setData((d) => d && { ...d, rows: row.state?.state === 'closed' && row.parked ? d.rows.filter((r) => r.key !== row.key) : d.rows.map((r) => (r.key === row.key ? row : r)) })
    if (row.parked) setOpen(null)
  }

  const rows = data?.rows ?? []
  const active = rows.filter((r) => !r.parked)
  const parked = rows.filter((r) => r.parked)
  const count = (f: Filter) => (f === 'parked' ? parked.length : active.filter(FILTERS.find((x) => x.key === f)!.match).length)
  const shown = filter === 'parked' ? parked : active.filter(FILTERS.find((x) => x.key === filter)!.match)
  const risk = rows.filter((r) => r.section === 'risk').length
  const reviews = rows.filter((r) => r.section === 'checks' || r.section === 'handins').length
  const personal = rows.filter((r) => r.section === 'tickets').length
  const first = me.owner ? '' : (me.name.trim().split(/\s+/)[0] ?? '')

  return (
    <div className="adm-page ctl">
      <header className="ctl__hello">
        <div>
          <h1>
            {greeting()}
            {first && `, ${first}`}
          </h1>
          <p>תמונת מצב של מערך הליווי שלך</p>
        </div>
        <button type="button" className="btn btn--ghost btn--sm" onClick={() => void refresh()} disabled={busy} title="רענון">
          {busy ? <span className="spinner" /> : <Icon name="refresh" size={16} />} רענון
        </button>
      </header>

      {error && (
        <div className="alert alert--error" role="alert">
          <Icon name="alert" size={18} /> {error}
        </div>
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
            <Kpi label="לקוחות פעילים" value={data.customers} to="/admin/customers" />
            <Kpi label="בסיכון עזיבה" value={risk} tone="danger" onClick={() => setFilter('risk')} />
            <Kpi label="עבודות לבדיקה" value={reviews} tone="gold" onClick={() => setFilter('reviews')} />
            <Kpi label="דורשים התערבות אישית" value={personal} tone="gold" onClick={() => setFilter('tickets')} />
          </div>

          <section className="ctl__today" aria-labelledby="ctl-today">
            <h2 id="ctl-today">מה דורש אותך היום?</h2>
            <div className="ctl__filters" role="radiogroup" aria-label="סינון">
              {[...FILTERS.map((f) => f.key), 'parked' as const].map((key) => {
                const n = count(key)
                if (key !== 'all' && key !== filter && n === 0) return null
                const label = key === 'parked' ? 'נדחו ואצל עדי' : FILTERS.find((f) => f.key === key)!.label
                return (
                  <button key={key} type="button" role="radio" aria-checked={filter === key} onClick={() => setFilter(key)}>
                    {label} <span>{n}</span>
                  </button>
                )
              })}
            </div>

            {note && (
              <p className="ctl__note" role="status">
                <Icon name="check" size={16} /> {note}
              </p>
            )}

            {shown.length === 0 ? (
              <div className="ctl__clear">
                <Icon name="check" size={22} />
                <div>
                  <b>{filter === 'parked' ? 'אין התראות שנדחו.' : filter === 'all' ? 'שום דבר לא מחכה לך כרגע.' : 'אין כאן כלום כרגע.'}</b>
                  <small>{filter === 'all' ? 'אין לקוחות בסיכון, אין עבודות או פניות שמחכות ואין משימות באיחור.' : 'בחרו „הכול” כדי לראות את שאר הרשימה.'}</small>
                </div>
              </div>
            ) : (
              <ul className="ctl__list">
                {shown.map((r) => (
                  <Alert
                    key={r.key}
                    row={r}
                    open={open === r.key}
                    onToggle={() => {
                      // Opening an alert here is reading it: it stops being new in the bell.
                      if (open !== r.key && r.state?.seen !== true) void markAlertsRead([r.key])
                      setOpen((k) => (k === r.key ? null : r.key))
                    }}
                    onChanged={changed}
                    onReload={() => void load(true)}
                  />
                ))}
              </ul>
            )}
          </section>

          <section className="ctl__adi">
            <span className="ctl__adi-icon" aria-hidden="true">
              <Icon name="sparkles" size={20} />
            </span>
            <div>
              <b>עדי מנהלת את יתר הפעילות</b>
              <small>מעקבים, תזכורות, שאלות והדרכת ביצוע.</small>
              <small>
                {data.adi.sent
                  ? `השבוע עדי שלחה ${data.adi.sent === 1 ? 'הודעה אחת' : `${data.adi.sent} הודעות`} ל-${data.adi.people === 1 ? 'לקוח אחד' : `${data.adi.people} לקוחות`}.`
                  : 'השבוע עדי עוד לא שלחה הודעות.'}
                {parked.some((r) => r.state?.owner === 'adi') && ` ${parked.filter((r) => r.state?.owner === 'adi').length} התראות הוחזרו אליה.`}
              </small>
            </div>
            <Link to="/admin/adi" className="btn btn--ghost btn--sm">
              לעדי <Icon name="chevronLeft" size={15} />
            </Link>
          </section>

          {data.calm.length > 0 && (
            <section className="ctl__calm">
              <h2>
                <Icon name="check" size={17} /> מתקדמים בלי צורך בהתערבות שלכם
              </h2>
              <div>
                {data.calm.map((c) => (
                  <Link key={c.id} to={`/admin/customers/${c.id}`} className="ctl__person">
                    <Avatar name={c.name} url={null} size={26} />
                    {c.name}
                  </Link>
                ))}
              </div>
            </section>
          )}
        </>
      )}
    </div>
  )
}

function Kpi({ label, value, tone, to, onClick }: { label: string; value: number; tone?: 'danger' | 'gold'; to?: string; onClick?: () => void }) {
  const body = (
    <>
      <span>{label}</span>
      <b>{value}</b>
    </>
  )
  const className = `ctl__kpi${tone && value > 0 ? ` is-${tone}` : ''}`
  return to ? (
    <Link to={to} className={className}>
      {body}
    </Link>
  ) : (
    <button type="button" className={className} onClick={onClick}>
      {body}
    </button>
  )
}

type AlertProps = { row: ControlRow; open: boolean; onToggle: () => void; onChanged: (row: ControlRow, message: string) => void; onReload: () => void }

function Alert({ row, open, onToggle, onChanged, onReload }: AlertProps) {
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [snooze, setSnooze] = useState(false)
  const page = `/admin/customers/${row.customer.id}`
  const phone = row.customer.phone.replace(/[^\d+]/g, '')
  const owner: Owner = row.state?.owner || row.owner
  const due = dueText(row.state?.dueAt ?? row.dueAt)

  const act = async (action: 'oren' | 'yarin' | 'adi' | 'snooze' | 'close' | 'reopen', days?: number) => {
    setBusy(action)
    setError(null)
    try {
      const res = await api<{ row: ControlRow }>('/admin/control/action', { body: { key: row.key, action, days } })
      const first = row.customer.name.split(/\s+/)[0]
      const message = {
        oren: `ההתראה של ${first} הועברה לאורן.`,
        yarin: `ההתראה של ${first} הועברה לירין.`,
        adi: `ההתראה של ${first} חזרה לעדי ל-3 ימים.`,
        snooze: `ההתראה של ${first} נדחתה.`,
        close: `ההתראה של ${first} נסגרה.`,
        reopen: `ההתראה של ${first} חזרה לרשימה.`,
      }[action]
      setSnooze(false)
      onChanged(res.row, message)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(null)
    }
  }

  // "טופל" on an Adi ticket, "בוצעה" on a team task (task 36): the thing itself is done, and the alert leaves.
  const markDone = async () => {
    if (!row.id) return
    setBusy('done')
    try {
      if (row.kind === 'team') await api(`/admin/team-tasks/${row.id}`, { method: 'PATCH', body: { status: 'done' } })
      else await api(`/admin/adi/tickets/${row.id}`, { method: 'PATCH', body: { status: 'done' } })
      onReload()
    } catch (err) {
      setError(errorMessage(err))
      setBusy(null)
    }
  }

  return (
    <li className={`ctl__alert is-${row.tone}${open ? ' is-open' : ''}`} data-alert={row.key}>
      <button type="button" className="ctl__head" onClick={onToggle} aria-expanded={open}>
        <Avatar name={row.customer.name} url={null} size={38} />
        <span className="ctl__text">
          <b>{row.customer.name}</b>
          <small>{row.title}</small>
        </span>
        <span className="ctl__side">
          <span className={`ctl__tag is-${tagTone(row)}`}>{row.tag}</span>
          {(owner === 'yarin' || owner === 'oren') && !row.parked && <small className="ctl__owner">אצל {OWNER_HE[owner]}</small>}
        </span>
        <Icon name={open ? 'chevronUp' : 'chevronLeft'} size={18} />
      </button>

      {open && (
        <div className="ctl__body">
          {row.why && <p className="ctl__why">{row.why}</p>}
          <p className="ctl__advice">
            <Icon name={KIND_ICON[row.kind] ?? 'flag'} size={16} />
            <span>
              <b>מה מומלץ: </b>
              {row.advice}
            </span>
          </p>
          <dl className="ctl__meta">
            <div>
              <dt>אחראי</dt>
              <dd>{OWNER_HE[owner]}</dd>
            </div>
            {due && (
              <div>
                <dt>{row.section === 'overdue' || row.section === 'team' ? 'תאריך היעד' : row.section === 'meetings' ? 'מתי' : 'עד'}</dt>
                <dd className={due.late && row.section !== 'overdue' ? 'is-late' : undefined}>{due.text}</dd>
              </div>
            )}
            <div>
              <dt>סטטוס</dt>
              <dd>{statusText(row)}</dd>
            </div>
          </dl>
          {error && <p className="ctl__error">{error}</p>}

          <div className="ctl__actions">
            <Link to={row.link} className="btn btn--primary btn--sm">
              <Icon name="check" size={15} /> טיפול · {HANDLE[row.kind] ?? 'למשימה'}
            </Link>
            {(row.kind === 'ticket' || row.kind === 'team') && (
              <button type="button" className="btn btn--outline btn--sm" onClick={() => void markDone()} disabled={Boolean(busy)}>
                {busy === 'done' ? <span className="spinner" /> : <Icon name="check" size={15} />} {row.kind === 'team' ? 'בוצעה' : 'טופל'}
              </button>
            )}
            {row.kind === 'risk' && phone && (
              <a href={`tel:${phone}`} className="btn btn--outline btn--sm">
                <Icon name="phone" size={15} /> חיוג
              </a>
            )}
            {row.parked ? (
              <button type="button" className="btn btn--outline btn--sm" onClick={() => void act('reopen')} disabled={Boolean(busy)}>
                {busy === 'reopen' ? <span className="spinner" /> : <Icon name="refresh" size={15} />} החזרה לרשימה
              </button>
            ) : (
              <>
                {owner === 'oren' ? (
                  <button type="button" className="btn btn--outline btn--sm" onClick={() => void act('yarin')} disabled={Boolean(busy)}>
                    {busy === 'yarin' ? <span className="spinner" /> : <Icon name="users" size={15} />} העברה לירין
                  </button>
                ) : (
                  <button type="button" className="btn btn--outline btn--sm" onClick={() => void act('oren')} disabled={Boolean(busy)}>
                    {busy === 'oren' ? <span className="spinner" /> : <Icon name="users" size={15} />} העברה לאורן
                  </button>
                )}
                {row.kind !== 'team' && (
                  <button type="button" className="btn btn--outline btn--sm" onClick={() => void act('adi')} disabled={Boolean(busy)} title="עדי ממשיכה לעקוב, וההתראה יורדת מהרשימה ל-3 ימים">
                    {busy === 'adi' ? <span className="spinner" /> : <Icon name="sparkles" size={15} />} החזרה לעדי
                  </button>
                )}
                <button type="button" className="btn btn--ghost btn--sm" onClick={() => setSnooze((v) => !v)} aria-expanded={snooze} disabled={Boolean(busy)}>
                  <Icon name="clock" size={15} /> דחייה
                </button>
                <button type="button" className="btn btn--ghost btn--sm" onClick={() => void act('close')} disabled={Boolean(busy)} title={row.kind === 'risk' ? 'נסגר לשבוע. אם הסיכון נשאר, ההתראה תחזור.' : 'נסגר. ההתראה לא תחזור.'}>
                  {busy === 'close' ? <span className="spinner" /> : <Icon name="x" size={15} />} סגירה
                </button>
              </>
            )}
            {row.link !== page && (
              <Link to={page} className="btn btn--ghost btn--sm">
                <Icon name="users" size={15} /> ללקוח
              </Link>
            )}
          </div>
          {snooze && (
            <div className="ctl__snooze" role="group" aria-label="לדחות עד">
              <span>לדחות עד:</span>
              {[
                [1, 'מחר'],
                [3, 'עוד 3 ימים'],
                [7, 'שבוע הבא'],
              ].map(([days, label]) => (
                <button key={days} type="button" className="btn btn--outline btn--sm" onClick={() => void act('snooze', days as number)} disabled={Boolean(busy)}>
                  {label}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </li>
  )
}
