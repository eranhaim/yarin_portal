import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { Icon, type IconName } from '../../components/Icon'
import { api, errorMessage } from '../../lib/api'
import { formatShortDateTime, LOCALE } from '../../lib/format'
import './actionLog.css'

// The log of automatic actions (PDF task 68): what Adi and the system did, what was sent, to whom, when, and whether
// it worked. Phone numbers are not shown here; the WhatsApp page has the technical details.

type Group = 'customers' | 'adi' | 'team' | 'access'
type Result = 'done' | 'queued' | 'rehearsal' | 'skipped' | 'failed'

type Row = {
  id: string
  at: string
  group: Group
  kind: string
  to: string
  customerId: string | null
  customerName: string
  actor: string
  text: string
  result: Result
  detail: string
  due: string | null
}

type Summary = {
  week: { sent: number; queued: number; failed: number; rehearsal: number; held: number }
  customers: { id: string; name: string; active: boolean }[]
}

const GROUPS: { key: Group | ''; label: string; icon: IconName }[] = [
  { key: '', label: 'הכול', icon: 'list' },
  { key: 'adi', label: 'עדי', icon: 'sparkles' },
  { key: 'customers', label: 'הודעות מערכת ללקוחות', icon: 'send' },
  { key: 'team', label: 'לצוות', icon: 'bell' },
  { key: 'access', label: 'צפייה כלקוח', icon: 'eye' },
]

const RESULTS: { key: Result; label: string; chip: string; icon: IconName }[] = [
  { key: 'done', label: 'נשלח / בוצע', chip: 'chip--success', icon: 'check' },
  { key: 'queued', label: 'בתור', chip: 'chip--warn', icon: 'clock' },
  { key: 'rehearsal', label: 'חזרה (רק לצוות)', chip: 'chip--brand', icon: 'eye' },
  { key: 'skipped', label: 'עוכב / לא נשלח', chip: '', icon: 'pause' },
  { key: 'failed', label: 'נכשל', chip: 'chip--danger', icon: 'alert' },
]
const RESULT = Object.fromEntries(RESULTS.map((r) => [r.key, r])) as Record<Result, (typeof RESULTS)[number]>

const KIND: Record<string, string> = {
  'adi.weekStart': 'עדי · פתיחת שבוע',
  'adi.midWeek': 'עדי · בקרת אמצע שבוע',
  'adi.weekEnd': 'עדי · סיכום שבועי',
  'adi.noTasks': 'עדי · תזכורת משימות',
  'adi.noReply': 'עדי · תזכורת כשאין תשובה',
  'adi.followUp': 'עדי · בדיקה שהבקשה קיבלה מענה',
  'adi.prep': 'עדי · הכנה לפגישה',
  'adi.overdue': 'עדי · בדיקת משימה מהפגישה',
  'adi.followTask': 'עדי · בדיקת משימת המשך',
  'adi.serviceRemind': 'עדי · שירות: תזכורת ביצוע',
  'adi.serviceAdapt': 'עדי · שירות: בירור חסם',
  'adi.reply': 'עדי · תשובה ללקוח',
  'adi.intro': 'עדי · היכרות',
  'adi.team': 'הודעה מהצוות (דרך עדי)',
  'adi.rehearsal': 'עדי · חזרה: ההודעה הגיעה רק לצוות',
  'adi.broadcast': 'הודעה לכל המשתתפים (דרך עדי)',
  adi: 'עדי',
  'wa.welcome': 'הודעת פתיחה עם פרטי כניסה',
  'wa.decision': 'התשובה שלכם על עבודה',
  'wa.reminder': 'תזכורת כשאין פעילות',
  'wa.monthly': 'תזכורת למספרי החודש',
  'wa.adminRequest': 'לצוות · בקשה או העברה',
  'wa.adminLead': 'לצוות · ליד חדש',
  'wa.adminDigest': 'לצוות · סיכום בוקר',
  'wa.adminAi': 'לצוות · מצב ה-AI',
  'wa.adminAdi': 'לצוות · עדכון מעדי',
  'wa.test': 'הודעת בדיקה',
  'log.teamAlert': 'העברה לחבר צוות',
  'log.serviceAlert': 'מרכז השירות · התראה למלווה',
  'log.viewAsCustomer': 'צפייה בפורטל כלקוח',
  'log.adiHeld': 'עדי עיכבה הודעה (מניעת כפילות)',
  'log.calendarFeed': 'קישור ליומן (נוצר או בוטל)',
  'log.meetingBrief': 'תדריך של עדי לפני פגישה',
  'log.googleCalendar': 'חיבור ליומן גוגל',
  'log.rewardDecision': 'החלטה על פרס (אישור, דחייה או מסירה)',
  'log.historyImport': 'ייבוא היסטוריה לתיק לקוח (או ביטול ייבוא)',
  'log.autoDraft': 'הודעה אוטומטית שנעצרה (ניסיון או אישור אנושי)',
  'log.privacy': 'שינוי בהרשאות ובפרטיות',
  'log.knowledge': 'ידע מאושר (כלל מתיקון, חזרה לגרסה, פרסום לעדי)',
  'log.broadcast': 'הודעה לכל המשתתפים (נוצרה, הסתיימה, נעצרה או דילגה על משתתף)',
}

const GROUP_ICON: Record<Group, IconName> = { adi: 'sparkles', customers: 'send', team: 'bell', access: 'eye' }

const dayName = new Intl.DateTimeFormat(LOCALE, { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Asia/Jerusalem' })
const dayKey = (iso: string) => new Date(iso).toLocaleDateString('en-CA', { timeZone: 'Asia/Jerusalem' })
const time = new Intl.DateTimeFormat(LOCALE, { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Jerusalem' })

function dayTitle(key: string): string {
  const today = dayKey(new Date().toISOString())
  const yesterday = dayKey(new Date(Date.now() - 86_400_000).toISOString())
  if (key === today) return 'היום'
  if (key === yesterday) return 'אתמול'
  return dayName.format(new Date(`${key}T12:00:00Z`))
}

export function ActionLogPage() {
  const [params, setParams] = useSearchParams()
  const group = (params.get('group') ?? '') as Group | ''
  const result = (params.get('result') ?? '') as Result | ''
  const customer = params.get('customer') ?? ''
  const [summary, setSummary] = useState<Summary | null>(null)
  const [rows, setRows] = useState<Row[] | null>(null)
  const [next, setNext] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [open, setOpen] = useState<Set<string>>(new Set())

  const query = useCallback(
    (before?: string) => {
      const q = new URLSearchParams()
      if (group) q.set('group', group)
      if (result) q.set('result', result)
      if (customer) q.set('customer', customer)
      if (before) q.set('before', before)
      return `/admin/action-log?${q.toString()}`
    },
    [group, result, customer],
  )

  const load = useCallback(async () => {
    setBusy(true)
    setError(null)
    try {
      const res = await api<{ rows: Row[]; next: string | null }>(query())
      setRows(res.rows)
      setNext(res.next)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }, [query])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    api<Summary>('/admin/action-log/summary')
      .then(setSummary)
      .catch(() => undefined)
  }, [])

  const more = async () => {
    if (!next) return
    setBusy(true)
    try {
      const res = await api<{ rows: Row[]; next: string | null }>(query(next))
      setRows((list) => [...(list ?? []), ...res.rows.filter((r) => !list?.some((o) => o.id === r.id))])
      setNext(res.next)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  const setFilter = (key: 'group' | 'result' | 'customer', value: string) => {
    const nextParams = new URLSearchParams(params)
    if (value) nextParams.set(key, value)
    else nextParams.delete(key)
    setParams(nextParams, { replace: true })
  }

  const days = useMemo(() => {
    const out: { key: string; rows: Row[] }[] = []
    for (const row of rows ?? []) {
      const key = dayKey(row.at)
      const last = out.at(-1)
      if (last?.key === key) last.rows.push(row)
      else out.push({ key, rows: [row] })
    }
    return out
  }, [rows])

  const toggle = (id: string) =>
    setOpen((set) => {
      const copy = new Set(set)
      if (copy.has(id)) copy.delete(id)
      else copy.add(id)
      return copy
    })

  const customerName = summary?.customers.find((c) => c.id === customer)?.name

  return (
    <div className="adm-page alog">
      <header className="adm-page__head">
        <div>
          <h1>יומן פעולות אוטומטיות</h1>
          <p>מה עדי והמערכת עשו: מה נשלח, למי, מתי, והאם זה הצליח. גם הודעות שעדי עיכבה כדי שלקוח לא יקבל שתי הודעות צמודות או אותה הודעה פעמיים.</p>
        </div>
        <div className="adm-page__actions">
          <Link to="/admin/whatsapp" className="btn btn--ghost btn--sm">
            <Icon name="phone" size={15} /> הגדרות הוואטסאפ
          </Link>
          <button type="button" className="btn btn--ghost btn--sm" onClick={() => void load()} disabled={busy}>
            <Icon name="refresh" size={15} /> רענון
          </button>
        </div>
      </header>

      {summary && (
        <section className="alog-week" aria-label="שבעת הימים האחרונים">
          <span className="alog-week__title">7 הימים האחרונים</span>
          <WeekTile label="נשלחו" value={summary.week.sent} tone="ok" icon="check" onClick={() => setFilter('result', 'done')} />
          <WeekTile label="בתור" value={summary.week.queued} tone="warn" icon="clock" onClick={() => setFilter('result', 'queued')} />
          <WeekTile label="נכשלו" value={summary.week.failed} tone={summary.week.failed > 0 ? 'bad' : 'muted'} icon="alert" onClick={() => setFilter('result', 'failed')} />
          <WeekTile label="חזרות (רק לצוות)" value={summary.week.rehearsal} tone="info" icon="eye" onClick={() => setFilter('result', 'rehearsal')} />
          <WeekTile label="עדי עיכבה" value={summary.week.held} tone="muted" icon="pause" onClick={() => setFilter('result', 'skipped')} />
        </section>
      )}

      <section className="alog-filters" aria-label="סינון">
        <div className="alog-groups" role="tablist">
          {GROUPS.map((g) => (
            <button key={g.key} type="button" role="tab" aria-selected={group === g.key} className={group === g.key ? 'is-on' : ''} onClick={() => setFilter('group', g.key)}>
              <Icon name={g.icon} size={14} /> {g.label}
            </button>
          ))}
        </div>
        <select className="input alog-select" value={result} onChange={(e) => setFilter('result', e.target.value)} aria-label="תוצאה">
          <option value="">כל התוצאות</option>
          {RESULTS.map((r) => (
            <option key={r.key} value={r.key}>
              {r.label}
            </option>
          ))}
        </select>
        <select className="input alog-select" value={customer} onChange={(e) => setFilter('customer', e.target.value)} aria-label="לקוח">
          <option value="">כל הלקוחות</option>
          {summary?.customers.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
              {c.active ? '' : ' (לא פעיל)'}
            </option>
          ))}
        </select>
        {(group || result || customer) && (
          <button type="button" className="adm-link-btn" onClick={() => setParams(new URLSearchParams(), { replace: true })}>
            <Icon name="x" size={13} /> ניקוי הסינון
          </button>
        )}
      </section>

      {customer && customerName && (
        <p className="alog-for">
          <Icon name="users" size={15} /> רק הפעולות של <Link to={`/admin/customers/${customer}`}>{customerName}</Link>
        </p>
      )}

      {error && (
        <div className="alert alert--error" role="alert">
          <Icon name="alert" size={18} /> {error}
        </div>
      )}

      {rows === null ? (
        !error && (
          <div className="page-loader">
            <span className="spinner" />
          </div>
        )
      ) : rows.length === 0 ? (
        <div className="adm-card alog-empty">
          <Icon name="list" size={22} />
          <p>אין פעולות שמתאימות לסינון.</p>
        </div>
      ) : (
        <div className="alog-days">
          {days.map((day) => (
            <section key={day.key} className="alog-day">
              <h2 className="alog-day__title">{dayTitle(day.key)}</h2>
              <ol className="alog-list">
                {day.rows.map((row) => {
                  const r = RESULT[row.result]
                  const expanded = open.has(row.id)
                  const long = row.text.length > 160 || row.text.includes('\n')
                  return (
                    <li key={row.id} className={`alog-row alog-row--${row.result}`}>
                      <time className="alog-row__time" dateTime={row.at}>
                        {time.format(new Date(row.at))}
                      </time>
                      <span className={`alog-row__icon alog-row__icon--${row.group}`} aria-hidden="true">
                        <Icon name={GROUP_ICON[row.group]} size={15} />
                      </span>
                      <div className="alog-row__body">
                        <div className="alog-row__head">
                          <b>{KIND[row.kind] ?? row.kind}</b>
                          <span className={`chip ${r.chip} alog-row__result`}>
                            <Icon name={r.icon} size={12} /> {row.kind === 'log.adiHeld' ? 'עוכבה' : r.label}
                          </span>
                        </div>
                        <div className="alog-row__who">
                          {row.customerId && row.customerName ? (
                            <Link to={`/admin/customers/${row.customerId}`}>{row.customerName}</Link>
                          ) : (
                            row.to && <span>{row.to}</span>
                          )}
                          {row.customerId && row.to && row.to !== row.customerName && <span>· אל {row.to}</span>}
                          {row.actor && row.actor !== 'המערכת' && <span>· על ידי {row.actor}</span>}
                          {row.due && <span>· יוצאת ב-{formatShortDateTime(row.due)}</span>}
                        </div>
                        {row.text && (
                          <p className={`alog-row__text${long && !expanded ? ' is-clamped' : ''}`} dir="auto">
                            {row.text}
                          </p>
                        )}
                        {long && (
                          <button type="button" className="adm-link-btn alog-row__more" onClick={() => toggle(row.id)} aria-expanded={expanded}>
                            {expanded ? 'פחות' : 'כל ההודעה'}
                          </button>
                        )}
                        {row.detail && <small className={`alog-row__detail${row.result === 'failed' ? ' is-bad' : ''}`}>{row.detail}</small>}
                      </div>
                    </li>
                  )
                })}
              </ol>
            </section>
          ))}
          {next && (
            <button type="button" className="btn btn--ghost alog-more" onClick={() => void more()} disabled={busy}>
              {busy ? <span className="spinner" /> : <Icon name="chevronDown" size={16} />} פעולות קודמות
            </button>
          )}
        </div>
      )}
    </div>
  )
}

function WeekTile({ label, value, tone, icon, onClick }: { label: string; value: number; tone: 'ok' | 'warn' | 'bad' | 'info' | 'muted'; icon: IconName; onClick: () => void }) {
  return (
    <button type="button" className={`alog-tile alog-tile--${tone}`} onClick={onClick}>
      <Icon name={icon} size={16} />
      <b>{value}</b>
      <span>{label}</span>
    </button>
  )
}
