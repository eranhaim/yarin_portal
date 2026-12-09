import { useEffect, useState, type FormEvent } from 'react'
import { AutoTextarea } from '../../components/AutoTextarea'
import { Icon } from '../../components/Icon'
import { api, errorMessage } from '../../lib/api'
import { formatDate, israelDay } from '../../lib/format'
import { alertsChanged } from './alerts'

// Internal team tasks on a customer (PDF task 36): what Yarin or Oran must do for this customer, who owns it and by
// when. The customer never sees them. An open task shows in the control center on its day and stays there until it
// is done (in red when it is a few days late).

type Owner = 'yarin' | 'oren' | 'both'
type Status = 'open' | 'doing' | 'done'
type TeamTask = {
  id: string
  customerId: string
  title: string
  note: string
  owner: Owner
  dueAt: string | null
  status: Status
  createdBy: string
  createdAt: string
  doneAt: string | null
  doneBy: string
}
type Patch = Partial<Pick<TeamTask, 'title' | 'note' | 'owner' | 'status'>> & { dueAt?: string | null }

const OWNER_HE: Record<Owner, string> = { both: 'ירין ואורן', yarin: 'ירין', oren: 'אורן' }
const DAY = 86_400_000
const dayOf = (ms: number) => israelDay(new Date(ms).toISOString())

/** "להיום", "עד מחר", "באיחור של 3 ימים" or "עד 12.12", with the tone of its chip. */
function dueChip(iso: string | null): { text: string; tone: 'info' | 'wait' | 'warn' | 'danger' } | null {
  if (!iso) return null
  const day = israelDay(iso)
  const today = dayOf(Date.now())
  if (day === today) return { text: 'להיום', tone: 'info' }
  if (day === dayOf(Date.now() + DAY)) return { text: 'עד מחר', tone: 'wait' }
  if (day < today) {
    const days = Math.round((new Date(today).getTime() - new Date(day).getTime()) / DAY)
    return { text: days === 1 ? 'באיחור של יום' : `באיחור של ${days === 2 ? 'יומיים' : `${days} ימים`}`, tone: days >= 3 ? 'danger' : 'warn' }
  }
  const [, m, d] = day.split('-')
  return { text: `עד ${Number(d)}.${Number(m)}`, tone: 'wait' }
}

/** Open tasks by date (late first; no date last), then the newest. */
const byDue = (a: TeamTask, b: TeamTask) => (a.dueAt ?? '9999').localeCompare(b.dueAt ?? '9999') || b.createdAt.localeCompare(a.createdAt)

export function TeamTasksPanel({ customerId, name }: { customerId: string; name: string }) {
  const [tasks, setTasks] = useState<TeamTask[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [title, setTitle] = useState('')
  const [owner, setOwner] = useState<Owner>('both')
  const [today] = useState(() => dayOf(Date.now()))
  const [dueDay, setDueDay] = useState(() => dayOf(Date.now() + DAY))
  const [adding, setAdding] = useState(false)
  const [openId, setOpenId] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)

  useEffect(() => {
    let live = true
    api<{ tasks: TeamTask[] }>(`/admin/customers/${customerId}/team-tasks`)
      .then((res) => live && setTasks(res.tasks))
      .catch((err) => live && setError(errorMessage(err)))
    return () => {
      live = false
    }
  }, [customerId])

  const add = async (e: FormEvent) => {
    e.preventDefault()
    if (!title.trim()) return
    setAdding(true)
    setError(null)
    try {
      const res = await api<{ task: TeamTask }>(`/admin/customers/${customerId}/team-tasks`, { body: { title, owner, dueAt: dueDay || null } })
      setTasks((list) => [res.task, ...(list ?? [])])
      setTitle('')
      alertsChanged()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setAdding(false)
    }
  }

  const update = async (task: TeamTask, patch: Patch) => {
    setBusy(task.id)
    setError(null)
    try {
      const res = await api<{ task: TeamTask }>(`/admin/team-tasks/${task.id}`, { method: 'PATCH', body: patch })
      setTasks((list) => list && list.map((t) => (t.id === task.id ? res.task : t)))
      if (patch.status === 'done') setOpenId(null)
      alertsChanged()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(null)
    }
  }

  const remove = async (task: TeamTask) => {
    if (!window.confirm(`למחוק את המשימה „${task.title}”?`)) return
    setBusy(task.id)
    try {
      await api(`/admin/team-tasks/${task.id}`, { method: 'DELETE' })
      setTasks((list) => list && list.filter((t) => t.id !== task.id))
      alertsChanged()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(null)
    }
  }

  const open = (tasks ?? []).filter((t) => t.status !== 'done').sort(byDue)
  const done = (tasks ?? []).filter((t) => t.status === 'done')
  const first = name.trim().split(/\s+/)[0] ?? name

  return (
    <section className="adm-card tt" id="team">
      <div className="adm-card__head">
        <div>
          <h2>משימות צוות</h2>
          <p>מה ירין ואורן צריכים לעשות עבור {first}. הלקוח לא רואה את הרשימה הזו.</p>
        </div>
        {open.length > 0 && <span className="tt__count">{open.length === 1 ? 'משימה פתוחה אחת' : `${open.length} פתוחות`}</span>}
      </div>

      <form className="tt__add" onSubmit={(e) => void add(e)}>
        <label className="visually-hidden" htmlFor="tt-title">
          משימה חדשה
        </label>
        <input id="tt-title" className="input tt__title" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="מה צריך לעשות?" maxLength={200} />
        <label className="tt__field">
          <span>אחראי</span>
          <select className="select" value={owner} onChange={(e) => setOwner(e.target.value as Owner)}>
            {(Object.keys(OWNER_HE) as Owner[]).map((o) => (
              <option key={o} value={o}>
                {OWNER_HE[o]}
              </option>
            ))}
          </select>
        </label>
        <label className="tt__field">
          <span>עד</span>
          <input type="date" className="input" value={dueDay} min={today} onChange={(e) => setDueDay(e.target.value)} />
        </label>
        <button type="submit" className="btn btn--primary" disabled={adding || !title.trim()}>
          {adding ? <span className="spinner" /> : <Icon name="plus" size={16} />} הוספה
        </button>
      </form>

      {error && (
        <p className="tt__error" role="alert">
          <Icon name="alert" size={15} /> {error}
        </p>
      )}

      {!tasks ? (
        !error && (
          <div className="tt__empty">
            <span className="spinner" />
          </div>
        )
      ) : open.length === 0 ? (
        <p className="tt__empty">
          <Icon name="check" size={18} /> אין משימות צוות פתוחות. משימה עם תאריך תופיע גם במרכז השליטה ביום שלה.
        </p>
      ) : (
        <ul className="tt__list">
          {open.map((t) => {
            const chip = dueChip(t.dueAt)
            const expanded = openId === t.id
            return (
              <li key={t.id} className={`tt__item${chip ? ` is-${chip.tone}` : ''}${expanded ? ' is-open' : ''}`}>
                <div className="tt__row">
                  <button type="button" className="tt__done" onClick={() => void update(t, { status: 'done' })} disabled={busy === t.id} aria-label={`סימון „${t.title}” כבוצעה`} title="בוצעה">
                    {busy === t.id ? <span className="spinner" /> : <Icon name="check" size={16} />}
                  </button>
                  <button type="button" className="tt__main" onClick={() => setOpenId(expanded ? null : t.id)} aria-expanded={expanded}>
                    <b>{t.title}</b>
                    <span className="tt__meta">
                      {chip && <span className={`ctl__tag is-${chip.tone}`}>{chip.text}</span>}
                      {t.status === 'doing' && <span className="ctl__tag is-info">בטיפול</span>}
                      <small>אצל {OWNER_HE[t.owner]}</small>
                    </span>
                  </button>
                  <Icon name={expanded ? 'chevronUp' : 'chevronDown'} size={18} />
                </div>
                {expanded && <TaskEdit task={t} busy={busy === t.id} onUpdate={(patch) => void update(t, patch)} onRemove={() => void remove(t)} />}
              </li>
            )
          })}
        </ul>
      )}

      {done.length > 0 && (
        <details className="tt__history">
          <summary>בוצעו ({done.length})</summary>
          <ul>
            {done.map((t) => (
              <li key={t.id}>
                <Icon name="check" size={15} />
                <span>
                  {t.title}
                  <small>
                    {t.doneBy && `${t.doneBy}, `}
                    {t.doneAt && formatDate(t.doneAt)}
                  </small>
                </span>
                <button type="button" className="btn btn--ghost btn--sm" onClick={() => void update(t, { status: 'open' })} disabled={busy === t.id}>
                  החזרה
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  )
}

function TaskEdit({ task, busy, onUpdate, onRemove }: { task: TeamTask; busy: boolean; onUpdate: (patch: Patch) => void; onRemove: () => void }) {
  const [note, setNote] = useState(task.note)
  return (
    <div className="tt__edit">
      <div className="tt__fields">
        <label className="tt__field">
          <span>אחראי</span>
          <select className="select" value={task.owner} disabled={busy} onChange={(e) => onUpdate({ owner: e.target.value as Owner })}>
            {(Object.keys(OWNER_HE) as Owner[]).map((o) => (
              <option key={o} value={o}>
                {OWNER_HE[o]}
              </option>
            ))}
          </select>
        </label>
        <label className="tt__field">
          <span>תאריך יעד</span>
          <input type="date" className="input" value={israelDay(task.dueAt)} disabled={busy} onChange={(e) => onUpdate({ dueAt: e.target.value || null })} />
        </label>
        <label className="tt__field">
          <span>סטטוס</span>
          <select className="select" value={task.status} disabled={busy} onChange={(e) => onUpdate({ status: e.target.value as Status })}>
            <option value="open">פתוחה</option>
            <option value="doing">בטיפול</option>
            <option value="done">בוצעה</option>
          </select>
        </label>
      </div>
      <label className="tt__field">
        <span>הערה לצוות</span>
        <AutoTextarea className="textarea" rows={2} value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} onBlur={() => note.trim() !== task.note && onUpdate({ note })} placeholder="פרטים, קישור או מה כבר נעשה" />
      </label>
      <div className="tt__foot">
        <small>
          {task.createdBy ? `נפתחה על ידי ${task.createdBy}` : 'נפתחה'} ב-{formatDate(task.createdAt)}
        </small>
        <button type="button" className="btn btn--danger-soft btn--sm" onClick={onRemove} disabled={busy}>
          <Icon name="trash" size={15} /> מחיקה
        </button>
      </div>
    </div>
  )
}
