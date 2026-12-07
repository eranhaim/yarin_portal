import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { Link } from 'react-router'
import { Icon } from '../../components/Icon'
import { api, errorMessage } from '../../lib/api'
import { formatDateTime } from '../../lib/format'
import type { AdiLevel, AdiMessageMode, AdiNewMessage, AdiOverview, AdiOwner, AdiRow, AdiSettings, AdiSlot, AdiTemplate, AdiTestResult, AdiTicket } from '../../lib/types'
import { ago, BLOCK_REASON, DAYS, LEVEL, OWNER, StatusChip, TICKET_KIND, TicketHandoff, WITH } from './adiParts'

// Adi: in five minutes every morning Yarin and Oren know what happens with every participant.

type Tab = 'today' | 'test' | 'settings'
const ORDER: AdiLevel[] = ['red', 'orange', 'yellow', 'green']

export function AdiPage() {
  const [data, setData] = useState<AdiOverview | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [tab, setTab] = useState<Tab>('today')

  const load = async () => {
    try {
      setData(await api<AdiOverview>('/admin/adi'))
    } catch (err) {
      setError(errorMessage(err))
    }
  }
  useEffect(() => {
    void load()
  }, [])

  const state = !data
    ? null
    : !data.configured
      ? 'Green API לא מוגדר בשרת: עדי לא שולחת ולא מקבלת הודעות.'
      : !data.whatsappOn
        ? 'ההודעות של עדי כבויות בדף הוואטסאפ.'
        : data.settings.audience === 'none'
          ? 'עדי כבויה: היא לא כותבת לאף לקוח. אפשר להפעיל אותה בלשונית ההגדרות.'
          : null

  return (
    <div className="adm-page">
      <header className="adm-page__head">
        <div>
          <h1>עדי · מנהלת הצלחת לקוחות</h1>
          <p>
            עדי מלווה את הלקוחות בוואטסאפ בין הפגישות: שלוש הודעות קבועות בשבוע, תשובות להודעות שלהם, תזכורת כשמשהו נתקע, ודוח שבועי לכל לקוח. היא עובדת לפי סיכומי הפגישות שאתם כותבים בכרטיס הלקוח. כל מה שצריך אתכם מגיע לכאן ולוואטסאפ של ירין.
          </p>
        </div>
      </header>

      {error && (
        <div className="alert alert--error" role="alert">
          <Icon name="alert" size={18} /> {error}
        </div>
      )}
      {state && <div className="alert alert--info">{state}</div>}
      {data && !data.ai && <div className="alert alert--error">הבינה המלאכותית לא זמינה כרגע: עדי שולחת את הטקסטים הקבועים, ותענה להודעות כשהיא תחזור.</div>}

      <div className="adm-tabs" role="tablist" aria-label="עדי">
        {(
          [
            ['today', 'תמונת מצב', data?.tickets.length ?? 0],
            ['test', 'שיחת ניסיון', 0],
            ['settings', 'הגדרות והודעות', 0],
          ] as const
        ).map(([key, label, count]) => (
          <button key={key} type="button" role="tab" aria-selected={tab === key} className="adm-tab" onClick={() => setTab(key)}>
            {label}
            {count > 0 && <span className="adm-tab__count">{count}</span>}
          </button>
        ))}
      </div>

      {!data ? (
        !error && (
          <div className="page-loader">
            <span className="spinner" />
          </div>
        )
      ) : tab === 'today' ? (
        <Today data={data} onChange={() => void load()} />
      ) : tab === 'test' ? (
        <TestChat customers={data.customers} />
      ) : (
        <SettingsForm data={data} onSaved={(settings) => setData({ ...data, settings })} />
      )}
    </div>
  )
}

// ---------- Today ----------

function Today({ data, onChange }: { data: AdiOverview; onChange: () => void }) {
  const [busy, setBusy] = useState<string | null>(null)
  const counts = useMemo(() => Object.fromEntries(ORDER.map((l) => [l, data.customers.filter((c) => c.status === l).length])) as Record<AdiLevel, number>, [data])
  const rows = useMemo(() => [...data.customers].sort((a, b) => ORDER.indexOf(a.status) - ORDER.indexOf(b.status) || b.openTickets - a.openTickets), [data])

  const done = async (ticket: AdiTicket) => {
    setBusy(ticket.id)
    try {
      await api(`/admin/adi/tickets/${ticket.id}`, { method: 'PATCH', body: { status: 'done' } })
      onChange()
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="adi-today">
      <section className="adi-counts" aria-label="סיכום">
        {ORDER.map((l) => (
          <div key={l} className={`adi-count adi-count--${l}`}>
            <b>{counts[l]}</b>
            <span>{LEVEL[l].label}</span>
          </div>
        ))}
        <div className="adi-count adi-count--tickets">
          <b>{data.tickets.length}</b>
          <span>מחכים לכם</span>
        </div>
      </section>

      <section className="adm-card">
        <div className="adm-card__head">
          <h2>מה מחכה לכם</h2>
        </div>
        {data.tickets.length === 0 ? (
          <p className="empty-note">אין כרגע שום דבר פתוח. כשלקוח יבקש עזרה, ישתף קושי או יסגור עסקה, זה יופיע כאן.</p>
        ) : (
          <ul className="adi-tickets">
            {data.tickets.map((t) => (
              <li key={t.id} className={`adi-ticket adi-ticket--${t.kind}${t.context || t.recommendation ? ' adi-ticket--handoff' : ''}`}>
                <div className="adi-ticket__meta">
                  <span className={`chip ${t.kind === 'urgent' || t.kind === 'leave' || t.kind === 'negative' ? 'chip--danger' : t.kind === 'win' ? 'chip--success' : 'chip--warn'}`}>{TICKET_KIND[t.kind]}</span>
                  <Link to={`/admin/customers/${t.customerId}#adi`}>{t.customerName}</Link>
                  <span>{OWNER[t.owner]}</span>
                  <time>{ago(t.createdAt)}</time>
                </div>
                <p>{t.text}</p>
                <TicketHandoff ticket={t} />
                <button type="button" className="btn btn--sm" onClick={() => void done(t)} disabled={busy === t.id}>
                  {busy === t.id ? <span className="spinner" /> : <Icon name="check" size={15} />} טופל
                </button>
              </li>
            ))}
          </ul>
        )}
        <p className="adi-hint">אחרי „טופל” עדי בודקת עם הלקוח למחרת שהוא באמת קיבל מענה.</p>
      </section>

      <section className="adm-card">
        <div className="adm-card__head">
          <h2>כל הלקוחות</h2>
        </div>
        <ul className="adi-rows">
          {rows.map((c) => (
            <Row key={c.id} row={c} />
          ))}
        </ul>
      </section>
    </div>
  )
}

function Row({ row }: { row: AdiRow }) {
  const r = row.report
  return (
    <li className={`adi-row adi-row--${row.status}`}>
      <Link to={`/admin/customers/${row.id}#adi`} className="adi-row__link">
        <div className="adi-row__who">
          <strong>{row.name}</strong>
          {row.company && <small>{row.company}</small>}
        </div>
        <div className="adi-row__state">
          <StatusChip level={row.status} small />
          <span>{row.reason}</span>
        </div>
        <div className="adi-row__meta">
          {row.openTickets > 0 && <span className="chip chip--warn">{row.openTickets} פתוחים</span>}
          {!row.talking && <span className="chip">{row.phone ? 'מחוץ לקהל של עדי' : 'אין טלפון'}</span>}
          {row.paused && <span className="chip">עדי מושהית</span>}
          {row.nextMeetingAt && <span className="chip">פגישה: {formatDateTime(row.nextMeetingAt)}</span>}
          <span>{row.lastInboundAt ? `כתב/ה לעדי ${ago(row.lastInboundAt)}` : 'עוד לא כתב/ה לעדי'}</span>
          <span>{row.idleDays === 0 ? 'פעיל/ה היום במערכת' : `פעילות אחרונה במערכת ${ago(new Date(Date.now() - row.idleDays * 86_400_000).toISOString())}`}</span>
          {r && (
            <span>
              דוח אחרון: {r.tasks !== null ? `ביצוע ${r.tasks}%` : ''}
              {r.deals !== null ? ` · ${r.deals} עסקאות` : ''}
              {r.revenue !== null ? ` · ₪${Math.round(r.revenue).toLocaleString('he-IL')}` : ''}
            </span>
          )}
        </div>
      </Link>
    </li>
  )
}

// ---------- Test chat ----------

const PREVIEWS: { kind: 'weekStart' | 'midWeek' | 'weekEnd' | 'noTasks' | 'noReply' | AdiNewMessage; label: string }[] = [
  { kind: 'weekStart', label: 'ראשון: פתיחת שבוע' },
  { kind: 'midWeek', label: 'שלישי: בקרת התקדמות' },
  { kind: 'weekEnd', label: 'חמישי: סיכום שבועי' },
  { kind: 'noTasks', label: 'לא מתקדם במשימות' },
  { kind: 'noReply', label: 'לא עונה' },
  { kind: 'prep', label: 'הכנה לפגישה' },
  { kind: 'overdue', label: 'משימה מהפגישה שלא בוצעה' },
  { kind: 'followTask', label: 'משימת המשך באיחור או בתיקון' },
]

function TestChat({ customers }: { customers: AdiRow[] }) {
  const [customerId, setCustomerId] = useState(customers[0]?.id ?? '')
  const [messages, setMessages] = useState<{ role: 'customer' | 'adi'; text: string }[]>([])
  const [draft, setDraft] = useState('')
  const [result, setResult] = useState<AdiTestResult | null>(null)
  const [preview, setPreview] = useState<{ label: string; text: string } | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const send = async (e: FormEvent) => {
    e.preventDefault()
    if (!draft.trim() || !customerId) return
    const next = [...messages, { role: 'customer' as const, text: draft.trim() }]
    setMessages(next)
    setDraft('')
    setBusy('chat')
    setError(null)
    try {
      const res = await api<{ result: AdiTestResult }>('/admin/adi/test', { body: { customerId, messages: next.slice(-40) } })
      setResult(res.result)
      if (res.result.reply.trim()) setMessages([...next, { role: 'adi', text: res.result.reply.trim() }])
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(null)
    }
  }

  const showPreview = async (kind: (typeof PREVIEWS)[number]['kind'], label: string) => {
    setBusy(kind)
    setError(null)
    try {
      const res = await api<{ text: string }>(`/admin/adi/customers/${customerId}/preview`, { body: { kind } })
      setPreview({ label, text: res.text })
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="adi-test">
      <section className="adm-card adi-test__chat">
        <div className="adm-card__head">
          <h2>שיחת ניסיון</h2>
          <button type="button" className="btn btn--ghost btn--sm" onClick={() => (setMessages([]), setResult(null))} disabled={messages.length === 0}>
            <Icon name="refresh" size={15} /> שיחה חדשה
          </button>
        </div>
        <p className="adi-hint">כתבו כאילו אתם הלקוח. עדי עונה כאן בלבד: שום דבר לא נשלח בוואטסאפ ושום דבר לא נשמר. היא רואה את הנתונים האמיתיים של הלקוח שבחרתם.</p>
        <label className="field">
          <span className="field__label">הלקוח</span>
          <select className="select" value={customerId} onChange={(e) => (setCustomerId(e.target.value), setMessages([]), setResult(null), setPreview(null))}>
            {customers.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        <div className="adi-chat" aria-live="polite">
          {messages.length === 0 && <p className="empty-note">למשל: „היי עדי, השבוע היה קשה, לא הספקתי כלום”.</p>}
          {messages.map((m, i) => (
            <p key={i} className={`adi-bubble adi-bubble--${m.role === 'adi' ? 'adi' : 'customer'}`}>
              {m.text}
            </p>
          ))}
          {busy === 'chat' && (
            <p className="adi-bubble adi-bubble--adi adi-bubble--typing">
              <span className="spinner" /> עדי כותבת…
            </p>
          )}
        </div>
        {error && <div className="alert alert--error">{error}</div>}
        <form className="adi-send" onSubmit={send}>
          <textarea className="textarea" rows={2} value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="ההודעה של הלקוח…" onKeyDown={(e) => e.key === 'Enter' && !e.shiftKey && (e.preventDefault(), void send(e))} />
          <button type="submit" className="btn btn--primary" disabled={busy !== null || !draft.trim()}>
            <Icon name="send" size={16} /> שליחה
          </button>
        </form>
      </section>

      <aside className="adi-test__side">
        {result && (
          <section className="adm-card">
            <h2>מה עדי הבינה</h2>
            <p>
              <StatusChip level={result.status.level} small /> {result.status.reason}
            </p>
            {result.alerts.length > 0 && (
              <>
                <h3>הייתה מעבירה אליכם</h3>
                <ul className="adi-list">
                  {result.alerts.map((a, i) => (
                    <li key={i}>
                      <b>
                        {TICKET_KIND[a.kind]} {OWNER[a.owner]}:
                      </b>{' '}
                      {a.text}
                    </li>
                  ))}
                </ul>
              </>
            )}
            {result.blocks.length > 0 && (
              <>
                <h3>משימות שלא זזות</h3>
                <ul className="adi-list">
                  {result.blocks.map((b, i) => (
                    <li key={i}>
                      <b>{b.task}:</b> {BLOCK_REASON[b.reason]}
                      {b.detail ? ` (${b.detail})` : ''}
                    </li>
                  ))}
                </ul>
              </>
            )}
            {result.commitments.length > 0 && (
              <>
                <h3>התחייבויות שרשמה</h3>
                <ul className="adi-list">
                  {result.commitments.map((c, i) => (
                    <li key={i}>{c.text}</li>
                  ))}
                </ul>
              </>
            )}
            {result.blocker && (
              <p>
                <b>חסם:</b> {result.blocker}
              </p>
            )}
            {!result.reply.trim() && <p className="adi-hint">עדי החליטה שלא צריך לענות על ההודעה הזו.</p>}
          </section>
        )}
        <section className="adm-card">
          <h2>איך ייראו ההודעות הקבועות</h2>
          <p className="adi-hint">ההודעה כפי שעדי הייתה כותבת ללקוח הזה עכשיו, לפי הטקסט של ירין.</p>
          <div className="adi-previews">
            {PREVIEWS.map((p) => (
              <button key={p.kind} type="button" className="btn btn--sm" onClick={() => void showPreview(p.kind, p.label)} disabled={busy !== null || !customerId}>
                {busy === p.kind && <span className="spinner" />} {p.label}
              </button>
            ))}
          </div>
          {preview && (
            <div className="adi-preview">
              <b>{preview.label}</b>
              <p className="adi-bubble adi-bubble--adi">{preview.text}</p>
            </div>
          )}
        </section>
      </aside>
    </div>
  )
}

// ---------- Settings ----------

const SLOT_LABEL: Record<AdiSlot, { label: string; hint: string }> = {
  weekStart: { label: 'פתיחת שבוע', hint: 'הגדרת יעדים ויצירת מחויבות' },
  midWeek: { label: 'בקרת התקדמות', hint: 'בקרת ביצוע, זיהוי קשיים והסרת חסמים' },
  weekEnd: { label: 'סיכום שבועי', hint: 'סיכום, מדידת תוצאות והפקת לקחים' },
}

const TEMPLATE_LABEL: Record<AdiTemplate, { label: string; hint: string }> = {
  welcome: { label: 'הודעת פתיחה ללקוח חדש', hint: 'נשלחת כשיוצרים לקוח עם טלפון, עם פרטי הכניסה. חובה: {סיסמה}.' },
  intro: { label: 'היכרות עם לקוח קיים', hint: 'ללקוחות שכבר במערכת ועוד לא הכירו את עדי.' },
  weekStart: { label: 'יום ראשון: פתיחת שבוע', hint: '' },
  midWeek: { label: 'יום שלישי: בקרת התקדמות', hint: '' },
  weekEnd: { label: 'יום חמישי: סיכום שבועי', hint: 'התשובות ממלאות את הדוח השבועי.' },
  noTasks: { label: 'לקוח שלא מבצע משימות', hint: '' },
  noReply: { label: 'לקוח שלא עונה להודעות', hint: '' },
  followUp: { label: 'בדיקה שהלקוח קיבל מענה', hint: '{נושא} = מה שביקש.' },
  prep: { label: 'יום לפני פגישה: הכנה', hint: '{מי} = עם מי הפגישה, {מתי} = היום והשעה. עדי מוסיפה מה עשה ומה פתוח, לפי סיכום הפגישה הקודמת.' },
  overdue: { label: 'משימה מהפגישה שלא בוצעה', hint: '{משימה} = המשימות הפתוחות, {תאריך} = תאריך היעד.' },
  followTask: { label: 'בדיקת משימת המשך', hint: '{משימה} = שם המשימה, {מצב} = תאריך היעד שעבר או ההחזרה לתיקון. עדי מוסיפה עזרה מעשית לפי תיאור המשימה.' },
  win: { label: 'דוגמה: לקוח שסגר עסקה', hint: 'דוגמה לטון. עדי מתאימה אותה לשיחה.' },
  stuck: { label: 'דוגמה: לקוח שמרגיש שלא מתקדם', hint: 'דוגמה לטון.' },
  push: { label: 'דוגמה: לקוח שצריך דחיפה מנטלית', hint: 'דוגמה לטון.' },
}

const MODE_LABEL: Record<AdiMessageMode, string> = { off: 'כבויה', team: 'חזרה: רק אליכם', live: 'נשלחת ללקוחות' }
const MODE_MESSAGE: Record<AdiNewMessage, { label: string; hint: string }> = {
  prep: { label: 'הכנה לפגישה', hint: 'יום לפני פגישה שנקבעה בכרטיס הלקוח' },
  overdue: { label: 'משימה מהפגישה שלא בוצעה', hint: 'יום אחרי תאריך היעד שבסיכום הפגישה' },
  followTask: { label: 'משימת המשך באיחור או בתיקון', hint: 'חצי יום אחרי תאריך היעד, או 3 ימים אחרי החזרה לתיקון. פעם אחת לכל מצב.' },
}

function SettingsForm({ data, onSaved }: { data: AdiOverview; onSaved: (s: AdiSettings) => void }) {
  const [draft, setDraft] = useState<AdiSettings>(data.settings)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState<string | null>(null)

  const save = async () => {
    setBusy(true)
    setError(null)
    setMessage(null)
    try {
      const res = await api<{ settings: AdiSettings }>('/admin/adi/settings', { method: 'PUT', body: draft })
      setDraft(res.settings)
      onSaved(res.settings)
      setMessage('ההגדרות נשמרו.')
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  const copy = async (key: string, text: string) => {
    await navigator.clipboard.writeText(text).catch(() => undefined)
    setCopied(key)
    setTimeout(() => setCopied(null), 1500)
  }

  return (
    <div className="adi-settings">
      <section className="adm-card">
        <h2>למי עדי כותבת</h2>
        {(
          [
            ['all', 'לכל הלקוחות הפעילים', 'כל לקוח עם תוכנית, מספר נייד והודעות וואטסאפ פעילות.'],
            ['selected', 'רק ללקוחות שבחרתם', 'למשל לתקופת ניסיון.'],
            ['none', 'לאף אחד', 'עדי כבויה. שיחת הניסיון עדיין עובדת.'],
          ] as const
        ).map(([key, label, hint]) => (
          <label key={key} className="toggle adi-choice">
            <input type="radio" name="audience" checked={draft.audience === key} onChange={() => setDraft({ ...draft, audience: key })} />
            <span>
              {label}
              <small>{hint}</small>
            </span>
          </label>
        ))}
        {draft.audience === 'selected' && (
          <fieldset className="adi-pick">
            {data.customers.map((c) => (
              <label key={c.id} className="toggle">
                <input
                  type="checkbox"
                  checked={draft.selected.includes(c.id)}
                  onChange={(e) => setDraft({ ...draft, selected: e.target.checked ? [...draft.selected, c.id] : draft.selected.filter((id) => id !== c.id) })}
                />
                {c.name} {!c.phone && <small>(אין טלפון)</small>}
              </label>
            ))}
          </fieldset>
        )}
      </section>

      <section className="adm-card">
        <h2>מתי</h2>
        <div className="adi-slots">
          {(Object.keys(SLOT_LABEL) as AdiSlot[]).map((key) => (
            <SlotRow key={key} label={SLOT_LABEL[key].label} hint={SLOT_LABEL[key].hint} value={draft.slots[key]} onChange={(v) => setDraft({ ...draft, slots: { ...draft.slots, [key]: v } })} />
          ))}
          <SlotRow label="דוח שבועי לירין ולאורן" hint="לכל לקוח, ובוואטסאפ של ירין סיכום קצר" value={draft.report} onChange={(v) => setDraft({ ...draft, report: v })} />
        </div>
        <div className="adi-numbers">
          <label className="field">
            <span className="field__label">תזכורת כשאין התקדמות במשימות אחרי (ימים)</span>
            <input className="input" type="number" min={2} max={30} value={draft.noTasksDays} onChange={(e) => setDraft({ ...draft, noTasksDays: Number(e.target.value) })} />
          </label>
          <label className="field">
            <span className="field__label">הודעה כשלקוח לא עונה אחרי (ימים)</span>
            <input className="input" type="number" min={2} max={30} value={draft.noReplyDays} onChange={(e) => setDraft({ ...draft, noReplyDays: Number(e.target.value) })} />
          </label>
        </div>
        <p className="adi-hint">עדי כותבת מיוזמתה רק בין 09:00 ל-20:00, לא בשישי אחרי הצהריים ולא בשבת, והודעה יזומה אחת ביום לכל היותר מעבר להודעות הקבועות. תשובות להודעות של לקוח יוצאות עד 23:00.</p>
      </section>

      <section className="adm-card">
        <h2>הודעות חדשות: בדיקה לפני שהן יוצאות</h2>
        <p className="adi-hint">
          הודעה אוטומטית חדשה מתחילה במצב חזרה: עדי כותבת אותה, אבל היא מגיעה רק אליכם בוואטסאפ, עם הכיתוב „חזרה”. כשההודעות נראות לכם נכון, מעבירים ל„נשלחת ללקוחות”. כל אירוע נשלח פעם אחת בלבד.
        </p>
        <div className="adi-modes">
          {(Object.keys(MODE_MESSAGE) as AdiNewMessage[]).map((key) => (
            <div key={key} className="adi-mode">
              <span>
                <b>{MODE_MESSAGE[key].label}</b>
                <small>{MODE_MESSAGE[key].hint}</small>
              </span>
              <select className="select" value={draft.modes[key]} onChange={(e) => setDraft({ ...draft, modes: { ...draft.modes, [key]: e.target.value as AdiMessageMode } })} aria-label={`המצב של ${MODE_MESSAGE[key].label}`}>
                {(Object.keys(MODE_LABEL) as AdiMessageMode[]).map((m) => (
                  <option key={m} value={m}>
                    {MODE_LABEL[m]}
                  </option>
                ))}
              </select>
            </div>
          ))}
        </div>
        <div className="adi-numbers">
          <label className="field">
            <span className="field__label">שעת ההכנה, יום לפני הפגישה</span>
            <input className="input ltr" type="time" value={draft.prepTime} onChange={(e) => setDraft({ ...draft, prepTime: e.target.value })} />
          </label>
          <label className="field">
            <span className="field__label">מי מטפל בנושאי תשלומים</span>
            <select className="select" value={draft.paymentsOwner} onChange={(e) => setDraft({ ...draft, paymentsOwner: e.target.value as AdiOwner })}>
              {(['yarin', 'oren', 'both'] as const).map((k) => (
                <option key={k} value={k}>
                  {WITH[k]}
                </option>
              ))}
            </select>
          </label>
        </div>
        <p className="adi-hint">שאלה או בעיה בתשלום: עדי לא מבטיחה הסדר ולא משנה תנאים. היא אומרת ללקוח שהיא מעבירה את זה, ושולחת התראה למי שמוגדר כאן.</p>
      </section>

      <section className="adm-card">
        <h2>ההודעות</h2>
        <label className="toggle">
          <input type="checkbox" checked={draft.personalize} onChange={(e) => setDraft({ ...draft, personalize: e.target.checked })} />
          <span>
            עדי מתאימה כל הודעה ללקוח
            <small>שומרת על המבנה והטון של הטקסט, ומוסיפה פרט אמיתי או שניים (היעדים שהגדיר, המשימה שמחכה). כבוי: הטקסט נשלח כמו שהוא.</small>
          </span>
        </label>
        <p className="adi-hint">
          {'{שם}'} = השם הפרטי. {'{זכר|נקבה}'} = הצורה לפי הלקוח (בכרטיס הלקוח: פנייה בזכר או בנקבה). בהודעת הפתיחה: {'{קישור}'}, {'{אימייל}'}, {'{סיסמה}'}.
        </p>
        {(Object.keys(TEMPLATE_LABEL) as AdiTemplate[]).map((key) => (
          <label key={key} className="field">
            <span className="field__label">
              {TEMPLATE_LABEL[key].label} {TEMPLATE_LABEL[key].hint && <small>{TEMPLATE_LABEL[key].hint}</small>}
            </span>
            <textarea className="textarea adi-template" rows={Math.min(14, draft.templates[key].split('\n').length + 1)} value={draft.templates[key]} onChange={(e) => setDraft({ ...draft, templates: { ...draft.templates, [key]: e.target.value } })} />
          </label>
        ))}
      </section>

      <section className="adm-card">
        <h2>הפרופיל של עדי בוואטסאפ</h2>
        <p className="adi-hint">Green API לא יכול לשנות את השם והתיאור של החשבון. מגדירים אותם פעם אחת בטלפון המחובר: וואטסאפ ← הגדרות ← הפרופיל.</p>
        {(
          [
            ['name', 'שם', data.profile.name],
            ['about', 'תיאור (אודות)', data.profile.about],
          ] as const
        ).map(([key, label, text]) => (
          <div key={key} className="adi-profile">
            <span>
              <b>{label}</b>
              {text}
            </span>
            <button type="button" className="btn btn--sm" onClick={() => void copy(key, text)}>
              <Icon name={copied === key ? 'check' : 'copy'} size={15} /> {copied === key ? 'הועתק' : 'העתקה'}
            </button>
          </div>
        ))}
      </section>

      {error && <div className="alert alert--error">{error}</div>}
      {message && <div className="alert alert--info">{message}</div>}
      <div className="adi-save">
        <button type="button" className="btn btn--primary btn--lg" onClick={() => void save()} disabled={busy}>
          {busy ? <span className="spinner" /> : <Icon name="check" size={18} />} שמירה
        </button>
      </div>
    </div>
  )
}

function SlotRow({ label, hint, value, onChange }: { label: string; hint: string; value: { day: number; time: string; on: boolean }; onChange: (v: { day: number; time: string; on: boolean }) => void }) {
  return (
    <div className={`adi-slot${value.on ? '' : ' is-off'}`}>
      <label className="toggle">
        <input type="checkbox" checked={value.on} onChange={(e) => onChange({ ...value, on: e.target.checked })} />
        <span>
          {label}
          <small>{hint}</small>
        </span>
      </label>
      <select className="select" value={value.day} onChange={(e) => onChange({ ...value, day: Number(e.target.value) })} disabled={!value.on} aria-label={`היום של ${label}`}>
        {DAYS.map((d, i) => (
          <option key={d} value={i}>
            יום {d}
          </option>
        ))}
      </select>
      <input className="input ltr" type="time" value={value.time} onChange={(e) => onChange({ ...value, time: e.target.value })} disabled={!value.on} aria-label={`השעה של ${label}`} />
    </div>
  )
}
