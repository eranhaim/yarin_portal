import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { AutoTextarea } from '../../components/AutoTextarea'
import { Icon } from '../../components/Icon'
import { api, errorMessage } from '../../lib/api'
import { formatDate, formatDateTime } from '../../lib/format'
import type { AdiCustomerView, AdiLevel, AdiReport } from '../../lib/types'
import { AdiBlocks, AdiMeetings } from './AdiMeetings'
import { DraftCard } from './DraftCard'
import { LEVEL_LABEL, LEVELS } from './privacyLabels'
import './privacy.css'
import { ago, LEVEL, OWNER, ReportCard, StatusChip, TICKET_KIND, TicketHandoff } from './adiParts'

// Adi in the customer's card: status, the latest weekly report, the WhatsApp conversation, what she remembers,
// and a box to write to the customer.

const MEDIA: Record<string, string> = { voice: '🎤 הודעה קולית', image: '🖼️ תמונה', video: '🎬 וידאו', file: '📎 קובץ', other: '' }
const KIND_LABEL: Record<string, string> = {
  welcome: 'הודעת פתיחה',
  intro: 'היכרות',
  weekStart: 'פתיחת שבוע',
  midWeek: 'בקרת התקדמות',
  weekEnd: 'סיכום שבועי',
  noTasks: 'תזכורת משימות',
  noReply: 'לא עונה',
  followUp: 'בדיקת מענה',
  prep: 'הכנה לפגישה',
  overdue: 'בדיקת משימה מהפגישה',
  followTask: 'בדיקת משימת המשך',
}

export function AdiCustomerPanel({ customerId, name }: { customerId: string; name: string }) {
  const [data, setData] = useState<AdiCustomerView | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [draft, setDraft] = useState('')
  const [olderOpen, setOlderOpen] = useState(false)
  const section = useRef<HTMLElement>(null)
  const chat = useRef<HTMLDivElement>(null)

  const load = useCallback(async () => {
    try {
      setData(await api<AdiCustomerView>(`/admin/adi/customers/${customerId}`))
    } catch (err) {
      setError(errorMessage(err))
    }
  }, [customerId])

  useEffect(() => {
    void load()
  }, [load])

  // Coming from Adi's page (#adi): scroll to this section once it has content.
  useEffect(() => {
    if (data && window.location.hash === '#adi') section.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }, [data])

  useEffect(() => {
    if (chat.current) chat.current.scrollTop = chat.current.scrollHeight
  }, [data?.messages.length])

  const act = async (key: string, run: () => Promise<unknown>) => {
    setBusy(key)
    setError(null)
    try {
      await run()
      await load()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(null)
    }
  }

  const patch = (body: Record<string, unknown>) => act('patch', () => api(`/admin/adi/customers/${customerId}`, { method: 'PATCH', body }))

  const send = (e: FormEvent) => {
    e.preventDefault()
    if (!draft.trim()) return
    void act('send', async () => {
      await api(`/admin/adi/customers/${customerId}/send`, { body: { text: draft.trim() } })
      setDraft('')
    })
  }

  if (!data) {
    return (
      <section className="adm-card adi-panel" id="adi" ref={section}>
        <h2>עדי</h2>
        {error ? <div className="alert alert--error">{error}</div> : <span className="spinner" />}
      </section>
    )
  }

  const thread = data.thread
  const [latest, ...older] = data.reports
  const open = thread?.commitments.filter((c) => !c.doneAt) ?? []
  const tickets = data.tickets.filter((t) => t.status === 'open')

  return (
    <section className="adm-card adi-panel" id="adi" ref={section}>
      <div className="adm-card__head">
        <div>
          <h2>עדי · מנהלת הצלחת לקוחות</h2>
          <p className="adi-panel__state">
            {thread?.status ? <StatusChip level={thread.status} /> : <span className="chip">עוד אין סטטוס</span>} {thread?.statusReason}
            {thread?.pinned && <small> (נקבע ידנית, לשבוע)</small>}
          </p>
          {!data.talking && <p className="adi-hint">עדי לא כותבת ללקוח הזה (אין מספר נייד, או שהוא מחוץ לקהל שבהגדרות של עדי).</p>}
        </div>
        <div className="adi-panel__actions">
          <select
            className="select"
            value={thread?.pinned ? (thread.status ?? '') : ''}
            onChange={(e) => void patch({ status: e.target.value ? (e.target.value as AdiLevel) : null })}
            disabled={busy !== null}
            aria-label="סטטוס"
          >
            <option value="">סטטוס: לפי עדי</option>
            {(['green', 'yellow', 'orange', 'red'] as const).map((l) => (
              <option key={l} value={l}>
                {LEVEL[l].label} (ידני)
              </option>
            ))}
          </select>
          <select
            className="select"
            value={thread?.automation ?? ''}
            onChange={(e) => void patch({ automation: e.target.value })}
            disabled={busy !== null}
            aria-label="רמת האוטומציה ללקוח"
            title="הודעות אוטומטיות ללקוח הזה: ניסיון (לא יוצאות), אישור אנושי (מחכות לכם) או אוטומטי"
          >
            <option value="">אוטומציה: כמו כולם</option>
            {LEVELS.map((l) => (
              <option key={l.key} value={l.key}>
                אוטומציה: {LEVEL_LABEL[l.key]}
              </option>
            ))}
          </select>
          <label className="toggle">
            <input type="checkbox" checked={Boolean(thread?.paused)} onChange={(e) => void patch({ paused: e.target.checked })} disabled={busy !== null} />
            השהיית עדי
          </label>
          <button type="button" className="btn btn--sm" onClick={() => void act('report', () => api(`/admin/adi/customers/${customerId}/report`, { method: 'POST' }))} disabled={busy !== null}>
            {busy === 'report' ? <span className="spinner" /> : <Icon name="chart" size={15} />} דוח שבועי עכשיו
          </button>
        </div>
      </div>

      {error && <div className="alert alert--error">{error}</div>}

      {tickets.length > 0 && (
        <ul className="adi-tickets adi-tickets--compact">
          {tickets.map((t) => (
            <li key={t.id} className={`adi-ticket adi-ticket--${t.kind}${t.context || t.recommendation ? ' adi-ticket--handoff' : ''}`}>
              <div className="adi-ticket__meta">
                <span className="chip chip--warn">{TICKET_KIND[t.kind]}</span>
                <span>{OWNER[t.owner]}</span>
                <time>{ago(t.createdAt)}</time>
              </div>
              <p>{t.text}</p>
              <TicketHandoff ticket={t} />
              <button type="button" className="btn btn--sm" disabled={busy !== null} onClick={() => void act(t.id, () => api(`/admin/adi/tickets/${t.id}`, { method: 'PATCH', body: { status: 'done' } }))}>
                <Icon name="check" size={15} /> טופל
              </button>
            </li>
          ))}
        </ul>
      )}

      <div className="adi-panel__grid">
        <div className="adi-panel__main">
          {latest ? <ReportCard report={latest} /> : <p className="empty-note">עוד אין דוח שבועי. הדוח נכתב ביום שישי בבוקר, או בכפתור „דוח שבועי עכשיו”.</p>}
          {older.length > 0 && (
            <div className="adi-older">
              <button type="button" className="adm-link-btn" onClick={() => setOlderOpen((v) => !v)}>
                <Icon name={olderOpen ? 'chevronUp' : 'chevronDown'} size={14} /> דוחות קודמים ({older.length})
              </button>
              {olderOpen && older.map((r: AdiReport) => <ReportCard key={r.id} report={r} name={name} />)}
            </div>
          )}

          <AdiMeetings customerId={customerId} data={data} onChange={load} />

          <h3 className="adi-panel__sub">השיחה בוואטסאפ</h3>
          <div className="adi-chat adi-chat--real" ref={chat}>
            {data.messages.length === 0 && <p className="empty-note">עוד אין הודעות.</p>}
            {data.messages.map((m) => (
              <div key={m.id} className={`adi-msg adi-msg--${m.role}`}>
                <p className={`adi-bubble adi-bubble--${m.role === 'customer' ? 'customer' : m.role === 'team' ? 'team' : 'adi'}`}>
                  {m.media && MEDIA[m.media] && <span className="adi-bubble__media">{MEDIA[m.media]}</span>}
                  {m.text}
                </p>
                <small>
                  {m.role === 'team' ? `${m.kind === 'broadcast' ? 'הודעה לכל המשתתפים · ' : ''}${m.by || 'הצוות'} · ` : m.role === 'adi' && KIND_LABEL[m.kind] ? `${KIND_LABEL[m.kind]} · ` : ''}
                  {formatDateTime(m.at)}
                  {m.delivery?.status === 'queued' && ` · ממתינה (יוצאת ${formatDateTime(m.delivery.sendAfter)})`}
                  {m.delivery?.status === 'failed' && ` · לא נשלחה: ${m.delivery.error}`}
                </small>
                {m.knowledge.length > 0 && <small className="adi-msg__knowledge">נשענה על: {m.knowledge.join(' · ')}</small>}
              </div>
            ))}
          </div>
          <form className="adi-send" onSubmit={send}>
            <AutoTextarea className="textarea" rows={2} value={draft} onChange={(e) => setDraft(e.target.value)} placeholder={`הודעה ל${name} בוואטסאפ (נחתמת בשם שלכם)`} disabled={!data.talking} />
            <button type="submit" className="btn btn--primary" disabled={busy !== null || !draft.trim() || !data.talking}>
              {busy === 'send' ? <span className="spinner" /> : <Icon name="send" size={16} />} שליחה
            </button>
          </form>
          <p className="adi-hint">אחרי הודעה שלכם עדי לא עונה ללקוח שלוש שעות, כדי לא להיכנס לשיחה שלכם.</p>

          {data.drafts.length > 0 && (
            <div className="adi-drafts">
              <h3 className="adi-panel__sub">
                הודעות שלא יצאו לבד{' '}
                {data.drafts.some((d) => d.state === 'pending') && <span className="chip chip--warn">{data.drafts.filter((d) => d.state === 'pending').length} מחכות</span>}
              </h3>
              <ul className="prv-drafts prv-drafts--compact">
                {data.drafts.map((d) => (
                  <DraftCard key={d.id} draft={d} showCustomer={false} onDone={() => void load()} />
                ))}
              </ul>
            </div>
          )}
        </div>

        <aside className="adi-panel__side">
          <h3 className="adi-panel__sub">התחייבויות פתוחות</h3>
          {open.length === 0 ? (
            <p className="empty-note">אין.</p>
          ) : (
            <ul className="adi-list adi-list--items">
              {open.map((c) => (
                <li key={c.id}>
                  <span>
                    {c.text}
                    <small>
                      {formatDate(c.at)}
                      {c.due ? ` · עד ${formatDate(c.due)}` : ''}
                    </small>
                  </span>
                  <button type="button" className="icon-btn" title="בוצע" aria-label="בוצע" onClick={() => void patch({ doneCommitment: c.id })}>
                    <Icon name="check" size={15} />
                  </button>
                  <button type="button" className="icon-btn" title="מחיקה" aria-label="מחיקה" onClick={() => void patch({ removeCommitment: c.id })}>
                    <Icon name="trash" size={15} />
                  </button>
                </li>
              ))}
            </ul>
          )}
          <AdiBlocks data={data} busy={busy !== null} onResolve={(id) => void patch({ resolveBlock: id })} />
          {thread?.week && (thread.week.achievement || thread.week.blocker) && (
            <>
              <h3 className="adi-panel__sub">השבוע</h3>
              {thread.week.achievement && <p>הישג: {thread.week.achievement}</p>}
              {thread.week.blocker && <p>חסם: {thread.week.blocker}</p>}
            </>
          )}
          <h3 className="adi-panel__sub">מה עדי זוכרת</h3>
          {!thread || thread.notes.length === 0 ? (
            <p className="empty-note">עוד כלום.</p>
          ) : (
            <ul className="adi-list adi-list--items">
              {thread.notes
                .slice()
                .reverse()
                .map((n) => (
                  <li key={n.id}>
                    <span>{n.text}</span>
                    <button type="button" className="icon-btn" title="מחיקה" aria-label="מחיקה" onClick={() => void patch({ removeNote: n.id })}>
                      <Icon name="trash" size={15} />
                    </button>
                  </li>
                ))}
            </ul>
          )}
        </aside>
      </div>
    </section>
  )
}
