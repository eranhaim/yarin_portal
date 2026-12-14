import { useCallback, useEffect, useState } from 'react'
import { AutoTextarea } from '../../../components/AutoTextarea'
import { Icon } from '../../../components/Icon'
import { KIND_LABEL } from '../../../components/complaints/status'
import { api, errorMessage } from '../../../lib/api'
import { formatShortDateTime } from '../../../lib/format'
import { reportsWord, TASK_STATUS, type DevTask } from './types'

// "משימות פיתוח": what the team approved from the feedback, in the order that the fix agent takes it. The team can
// change the order and the words, or take a task out of the queue.

export function TasksView({ onChanged }: { onChanged: () => void }) {
  const [all, setAll] = useState(false)
  const [tasks, setTasks] = useState<DevTask[] | null>(null)
  const [error, setError] = useState('')

  const load = useCallback(() => {
    setError('')
    api<{ tasks: DevTask[] }>(`/admin/complaints/tasks${all ? '?show=all' : ''}`)
      .then((res) => setTasks(res.tasks))
      .catch((err) => setError(errorMessage(err)))
  }, [all])

  useEffect(() => {
    load()
  }, [load])

  const changed = () => {
    load()
    onChanged()
  }

  const queued = tasks?.filter((t) => t.status === 'queued') ?? []
  return (
    <section className="fbk__section" aria-label="משימות פיתוח">
      <div className="fbk__bar">
        <p className="adm-muted">המשימות שאישרתם, לפי הסדר. סוכן התיקונים מתחיל מהראשונה. משימה נסגרת לבד כשכל הדיווחים שלה נסגרו.</p>
        <label className="fbk__toggle">
          <input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /> גם משימות שנסגרו
        </label>
      </div>
      {error && <div className="alert alert--error">{error}</div>}
      {!tasks && !error && (
        <div className="cmpl__empty">
          <span className="spinner" />
        </div>
      )}
      {tasks && tasks.length === 0 && (
        <div className="cmpl__empty">
          <Icon name="list" size={22} />
          <p>{all ? 'עוד לא אושרו משימות פיתוח.' : 'אין משימות בתור. משימה נפתחת כשמאשרים נושא ב"לפי נושא".'}</p>
        </div>
      )}
      {tasks && tasks.length > 0 && (
        <ol className="fbk__tasks">
          {tasks.map((t) => (
            <TaskRow key={t.id} task={t} first={queued[0]?.id === t.id} last={queued.at(-1)?.id === t.id} place={t.status === 'queued' ? queued.findIndex((q) => q.id === t.id) + 1 : 0} onChanged={changed} />
          ))}
        </ol>
      )}
    </section>
  )
}

function TaskRow({ task: t, first, last, place, onChanged }: { task: DevTask; first: boolean; last: boolean; place: number; onChanged: () => void }) {
  const [edit, setEdit] = useState(false)
  const [title, setTitle] = useState(t.title)
  const [description, setDescription] = useState(t.description)
  const [busy, setBusy] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [error, setError] = useState('')
  const status = TASK_STATUS[t.status]
  const kind = KIND_LABEL[t.kind]

  const patch = async (body: Record<string, unknown>) => {
    setBusy(true)
    setError('')
    try {
      await api(`/admin/complaints/tasks/${t.id}`, { method: 'PATCH', body })
      setEdit(false)
      onChanged()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <li className={`fbk__task fbk__task--${t.status}`}>
      <div className="fbk__task-n" aria-label={place ? `מקום ${place} בתור` : status.label}>
        {place ? place : <Icon name={t.status === 'done' ? 'check' : 'x'} size={16} />}
      </div>
      <div className="fbk__task-main">
        <div className="fbk__task-top">
          <span className={`chip ${status.chip}`}>{status.label}</span>
          <span className="fbk__kind">
            <Icon name={kind.icon} size={14} /> {kind.label}
          </span>
          <span className="fbk__n">
            #{t.number} · {reportsWord(t.reports.total)}
            {t.status === 'queued' && t.reports.open !== t.reports.total ? `, ${t.reports.open} פתוחים` : ''}
          </span>
        </div>
        {edit ? (
          <div className="fbk__task-edit">
            <label className="field">
              <span className="field__label">שם המשימה</span>
              <input className="input" value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} />
            </label>
            <label className="field">
              <span className="field__label">מה לעשות</span>
              <AutoTextarea className="textarea" rows={4} maxLength={3000} value={description} onChange={(e) => setDescription(e.target.value)} />
            </label>
            <div className="fbk__actions">
              <button type="button" className="btn btn--primary btn--sm" disabled={busy || title.trim().length < 3} onClick={() => void patch({ title: title.trim(), description: description.trim() })}>
                {busy ? <span className="spinner" /> : <Icon name="check" size={15} />} שמירה
              </button>
              <button
                type="button"
                className="btn btn--ghost btn--sm"
                disabled={busy}
                onClick={() => {
                  setTitle(t.title)
                  setDescription(t.description)
                  setEdit(false)
                }}
              >
                ביטול
              </button>
            </div>
          </div>
        ) : (
          <>
            <h3>{t.title}</h3>
            <p className="fbk__place">{t.place}</p>
            {t.description && <p className="fbk__desc">{t.description}</p>}
            <small className="adm-muted">
              אישר {t.approvedBy || 'הצוות'}, {formatShortDateTime(t.createdAt)}
              {t.closedAt && ` · נסגר ${formatShortDateTime(t.closedAt)}`}
            </small>
          </>
        )}
        {error && <div className="alert alert--error">{error}</div>}
      </div>
      {t.status === 'queued' && !edit && (
        <div className="fbk__task-act">
          <button type="button" className="help-icon-btn" disabled={busy || first} onClick={() => void patch({ move: 'up' })} aria-label="להקדים בתור" title="להקדים בתור">
            <Icon name="arrowUp" size={16} />
          </button>
          <button type="button" className="help-icon-btn" disabled={busy || last} onClick={() => void patch({ move: 'down' })} aria-label="לדחות בתור" title="לדחות בתור">
            <Icon name="arrowDown" size={16} />
          </button>
          <button type="button" className="help-icon-btn" disabled={busy} onClick={() => setEdit(true)} aria-label="עריכת המשימה" title="עריכה">
            <Icon name="edit" size={16} />
          </button>
          {confirming ? (
            <button type="button" className="btn btn--outline btn--sm fbk__sure" disabled={busy} onClick={() => void patch({ cancel: true })} onBlur={() => setConfirming(false)}>
              להוציא מהתור?
            </button>
          ) : (
            <button type="button" className="help-icon-btn" disabled={busy} onClick={() => setConfirming(true)} aria-label="הוצאה מהתור" title="הוצאה מהתור: הדיווחים של הלקוחות יחזרו לחכות לאישור">
              <Icon name="trash" size={16} />
            </button>
          )}
        </div>
      )}
    </li>
  )
}
