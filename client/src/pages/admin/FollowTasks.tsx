import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { AutoTextarea } from '../../components/AutoTextarea'
import { FileBadge } from '../../components/FileList'
import { UploadRows, useFollowUploads } from '../../components/FollowUploads'
import { Icon } from '../../components/Icon'
import { api, errorMessage } from '../../lib/api'
import { dueInfo, formatBytes, formatDate, formatDateTime, israelDay } from '../../lib/format'
import type { FollowFile, FollowStatus, FollowTask } from '../../lib/types'
import { uploadFollowFile } from '../../lib/upload'
import { useInbox } from './inbox'

// Follow-up tasks on the admin side: Yarin and Oren give a customer a personal next step (often right after they
// check a work), add files, and approve or return what the customer hands in.

const FOLLOW_STATUS: Record<FollowStatus, { label: string; tone: string }> = {
  open: { label: 'אצל הלקוח', tone: 'brand' },
  submitted: { label: 'הוגשה · מחכה לכם', tone: 'danger' },
  returned: { label: 'חזרה לתיקון', tone: 'warn' },
  done: { label: 'אושרה', tone: 'success' },
}

const VERDICT = {
  approved: { label: 'אישרתם', tone: 'success' },
  returned: { label: 'החזרתם לתיקון', tone: 'warn' },
  replaced: { label: 'הוחלפה בגרסה חדשה', tone: '' },
} as const

type Props = {
  customerId: string
  /** From the check of a work: the panel shows only the tasks of this work, and a new task links to it. */
  workId?: string
}

/** The customer's follow-up tasks, with a form for a new one. */
export function FollowTasksPanel({ customerId, workId }: Props) {
  const [tasks, setTasks] = useState<FollowTask[] | null>(null)
  const [adding, setAdding] = useState(false)
  const [openId, setOpenId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      const query = workId ? `?workId=${workId}` : ''
      const res = await api<{ tasks: FollowTask[] }>(`/admin/customers/${customerId}/follow-tasks${query}`)
      setTasks(res.tasks)
    } catch (err) {
      setError(errorMessage(err))
    }
  }, [customerId, workId])

  useEffect(() => {
    void load()
  }, [load])

  const replace = (task: FollowTask) => setTasks((list) => (list ?? []).map((t) => (t.id === task.id ? task : t)))

  return (
    <div className="follow-admin">
      <div className="follow-admin__head">
        <p>
          {workId
            ? 'הצעד הבא של הלקוח אחרי העבודה הזאת. הוא רואה את המשימה במסך הבית, מגיש קבצים, ואתם מאשרים או מחזירים.'
            : 'צעדים אישיים שנתתם ללקוח. הוא רואה אותם במסך הבית, מגיש קבצים, ואתם מאשרים או מחזירים.'}
        </p>
        {!adding && (
          <button type="button" className="btn btn--sm btn--primary" onClick={() => setAdding(true)}>
            <Icon name="plus" size={15} /> משימת המשך
          </button>
        )}
      </div>

      {error && (
        <div className="alert alert--error" role="alert">
          <Icon name="alert" size={18} /> {error}
        </div>
      )}

      {adding && (
        <FollowTaskForm
          customerId={customerId}
          workId={workId ?? null}
          onCancel={() => setAdding(false)}
          onSaved={(task, uploadError) => {
            setTasks((list) => [task, ...(list ?? [])])
            setAdding(false)
            setOpenId(task.id)
            setError(uploadError)
          }}
        />
      )}

      {tasks === null ? (
        !error && <span className="spinner" />
      ) : tasks.length === 0 ? (
        !adding && <p className="empty-note">{workId ? 'עוד אין משימות המשך מהעבודה הזאת.' : 'עוד אין משימות המשך ללקוח.'}</p>
      ) : (
        <ul className="follow-admin__list">
          {tasks.map((t) => (
            <li key={t.id} className={`follow-row${openId === t.id ? ' is-open' : ''}`}>
              <button type="button" className="follow-row__head" aria-expanded={openId === t.id} onClick={() => setOpenId(openId === t.id ? null : t.id)}>
                <span className="follow-row__title">
                  <strong>{t.title}</strong>
                  <small>
                    {t.source === 'coach' ? 'תרגול שהמאמן הציע (אוטומטי, הלקוח מסמן) · ' : ''}
                    {t.sourceTitle ? `מתוך „${t.sourceTitle}” · ` : ''}
                    {formatDate(t.createdAt)}
                    {t.handIns.length > 0 && ` · ${t.handIns.length === 1 ? 'הגשה אחת' : `${t.handIns.length} הגשות`}`}
                  </small>
                </span>
                <TaskChips task={t} />
                <Icon name={openId === t.id ? 'chevronUp' : 'chevronDown'} size={18} />
              </button>
              {openId === t.id && (
                <div className="follow-row__body">
                  <FollowTaskDetail
                    task={t}
                    onTask={replace}
                    onDeleted={() => {
                      setTasks((list) => (list ?? []).filter((x) => x.id !== t.id))
                      setOpenId(null)
                    }}
                  />
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

export function TaskChips({ task }: { task: FollowTask }) {
  const due = task.status === 'done' ? null : dueInfo(task.dueAt, false)
  return (
    <span className="follow-chips">
      {task.priority === 'high' && task.status !== 'done' && <span className="chip chip--danger">דחוף</span>}
      {task.required && task.status !== 'done' && (
        <span className="chip chip--warn" title="השלב הבא של הלקוח נפתח רק אחרי שהמשימה מאושרת">
          <Icon name="lock" size={12} /> משימת חובה
        </span>
      )}
      {due && <span className={`chip${due.tone === 'danger' || due.tone === 'warn' ? ` chip--${due.tone}` : ''}`}>{due.label}</span>}
      <span className={`chip chip--${FOLLOW_STATUS[task.status].tone}`}>{FOLLOW_STATUS[task.status].label}</span>
    </span>
  )
}

type FormProps = {
  customerId: string
  workId: string | null
  /** Editing: the task's current details. */
  task?: FollowTask
  onCancel: () => void
  /** uploadError: the task was saved, but a file did not upload. */
  onSaved: (task: FollowTask, uploadError: string | null) => void
}

export function FollowTaskForm({ customerId, workId, task, onCancel, onSaved }: FormProps) {
  const [title, setTitle] = useState(task?.title ?? '')
  const [description, setDescription] = useState(task?.description ?? '')
  const [urgent, setUrgent] = useState(task?.priority === 'high')
  const [required, setRequired] = useState(task?.required ?? false)
  const [due, setDue] = useState(task ? israelDay(task.dueAt) : '')
  const [files, setFiles] = useState<File[]>([])
  const [progress, setProgress] = useState<{ name: string; value: number } | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const picker = useRef<HTMLInputElement>(null)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    const body = { title, description, priority: urgent ? 'high' : 'normal', dueAt: due || null, required }
    let saved: FollowTask
    try {
      const res = task
        ? await api<{ task: FollowTask }>(`/admin/follow-tasks/${task.id}`, { method: 'PUT', body })
        : await api<{ task: FollowTask }>(`/admin/customers/${customerId}/follow-tasks`, { body: { ...body, workId } })
      saved = res.task
    } catch (err) {
      setError(errorMessage(err))
      setBusy(false)
      return
    }
    // The files go up after the task exists (they are stored under its id).
    const failed: string[] = []
    for (const file of files) {
      try {
        setProgress({ name: file.name, value: 0 })
        saved = await uploadFollowFile({ base: `/admin/follow-tasks/${saved.id}`, file, onProgress: (value) => setProgress({ name: file.name, value }) })
      } catch {
        failed.push(file.name)
      }
    }
    setProgress(null)
    onSaved(saved, failed.length ? `המשימה נשמרה, אבל ${failed.length === 1 ? `הקובץ „${failed[0]}” לא עלה` : `${failed.length} קבצים לא עלו`}. פתחו את המשימה ונסו שוב.` : null)
  }

  return (
    <form className="follow-form" onSubmit={(e) => void submit(e)}>
      {!task && <h4>משימת המשך חדשה</h4>}
      <label className="field">
        <span className="field__label">כותרת</span>
        <input className="input" value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} placeholder="למשל: לתקן את המחירון לפי ההערות" required autoFocus />
      </label>
      <label className="field">
        <span className="field__label">מה בדיוק לעשות</span>
        <AutoTextarea
          className="textarea"
          rows={4}
          maxLength={4000}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="ההערות שלכם, הצעדים, ומה להגיש בסוף"
        />
      </label>
      <div className="follow-form__row">
        <label className="field">
          <span className="field__label">
            עד מתי <small>(לא חובה)</small>
          </span>
          <input className="input" type="date" value={due} onChange={(e) => setDue(e.target.value)} />
        </label>
        <label className="toggle follow-form__urgent">
          <input type="checkbox" checked={urgent} onChange={(e) => setUrgent(e.target.checked)} />
          <span>דחוף: המשימה עולה ראשונה אצל הלקוח</span>
        </label>
        <label className="toggle follow-form__urgent">
          <input type="checkbox" checked={required} onChange={(e) => setRequired(e.target.checked)} />
          <span>משימת חובה: השלב הבא נפתח רק אחרי שהיא מאושרת</span>
        </label>
      </div>
      {!task && (
        <div className="follow-form__files">
          <button type="button" className="btn btn--sm btn--outline" onClick={() => picker.current?.click()} disabled={busy}>
            <Icon name="clip" size={15} /> צירוף קבצים
          </button>
          {files.map((f, i) => (
            <span key={`${f.name}-${i}`} className="chip">
              <bdi>{f.name}</bdi>
              <button type="button" className="follow-form__unpick" onClick={() => setFiles(files.filter((_, j) => j !== i))} aria-label={`הסרת ${f.name}`} disabled={busy}>
                <Icon name="x" size={12} />
              </button>
            </span>
          ))}
          <input
            ref={picker}
            type="file"
            multiple
            hidden
            onChange={(e) => {
              const picked = [...(e.target.files ?? [])]
              e.target.value = ''
              setFiles((list) => [...list, ...picked])
            }}
          />
        </div>
      )}
      {progress && (
        <div className="follow-form__progress">
          <small>
            מעלים <bdi>{progress.name}</bdi> · <span className="ltr">{Math.round(progress.value * 100)}%</span>
          </small>
          <div className="progress">
            <div className="progress__bar" style={{ width: `${progress.value * 100}%` }} />
          </div>
        </div>
      )}
      {error && <div className="alert alert--error">{error}</div>}
      <div className="follow-form__actions">
        <button type="submit" className="btn btn--primary btn--sm" disabled={busy || !title.trim()}>
          {busy ? <span className="spinner" /> : <Icon name="check" size={15} />} {task ? 'שמירה' : 'נתינת המשימה ללקוח'}
        </button>
        <button type="button" className="btn btn--ghost btn--sm" onClick={onCancel} disabled={busy}>
          ביטול
        </button>
      </div>
    </form>
  )
}

type DetailProps = {
  task: FollowTask
  onTask: (task: FollowTask) => void
  onDeleted: () => void
}

/** One task: the details, Yarin's files, the hand-ins, and the answer to the newest hand-in. */
export function FollowTaskDetail({ task, onTask, onDeleted }: DetailProps) {
  const { refresh } = useInbox()
  const [editing, setEditing] = useState(false)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const picker = useRef<HTMLInputElement>(null)
  const base = `/admin/follow-tasks/${task.id}`
  const { uploads, busy: uploading, start, dismiss } = useFollowUploads(base, onTask)
  const latest = task.handIns.at(-1)
  const waiting = latest && !latest.verdict ? latest : null

  const run = async (key: string, action: () => Promise<void>) => {
    setBusy(key)
    setError(null)
    try {
      await action()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(null)
    }
  }

  const review = (action: 'approve' | 'return' | 'reopen') =>
    run(action, async () => {
      const res = await api<{ task: FollowTask }>(`${base}/review`, { body: { action, note } })
      onTask(res.task)
      setNote('')
      void refresh()
    })

  const removeFile = (file: FollowFile) =>
    window.confirm(`למחוק את „${file.fileName}”?`) &&
    void run(`file-${file.id}`, async () => {
      const res = await api<{ task: FollowTask }>(`${base}/files/${file.id}`, { method: 'DELETE' })
      onTask(res.task)
    })

  const remove = () =>
    window.confirm(`למחוק את המשימה „${task.title}” עם כל הקבצים וההגשות שלה?`) &&
    void run('delete', async () => {
      await api(base, { method: 'DELETE' })
      void refresh()
      onDeleted()
    })

  if (editing) {
    return (
      <FollowTaskForm
        customerId={task.customerId}
        workId={task.workId}
        task={task}
        onCancel={() => setEditing(false)}
        onSaved={(saved) => {
          onTask(saved)
          setEditing(false)
        }}
      />
    )
  }

  return (
    <div className="follow-detail">
      <div className="follow-detail__top">
        <p className="follow-detail__meta">
          נתנו: {task.by || 'ירין ואורן'} · {formatDateTime(task.createdAt)}
          {task.dueAt && ` · עד ${formatDate(task.dueAt)}`}
          {task.doneAt && ` · אושרה ${formatDate(task.doneAt)}`}
        </p>
        <span className="follow-detail__actions">
          <button type="button" className="icon-btn" title="עריכה" aria-label="עריכת המשימה" onClick={() => setEditing(true)} disabled={busy !== null}>
            <Icon name="edit" size={15} />
          </button>
          <button type="button" className="icon-btn icon-btn--danger" title="מחיקה" aria-label="מחיקת המשימה" onClick={remove} disabled={busy !== null}>
            <Icon name="trash" size={15} />
          </button>
        </span>
      </div>
      {task.description && <p className="follow-detail__text">{task.description}</p>}

      <div className="follow-detail__block">
        <div className="follow-detail__block-head">
          <b>הקבצים שלכם</b>
          <button type="button" className="btn btn--sm btn--soft" onClick={() => picker.current?.click()} disabled={uploading}>
            {uploading ? <span className="spinner" /> : <Icon name="upload" size={15} />} הוספת קבצים
          </button>
          <input
            ref={picker}
            type="file"
            multiple
            hidden
            onChange={(e) => {
              const picked = [...(e.target.files ?? [])]
              e.target.value = ''
              void start(picked)
            }}
          />
        </div>
        {task.files.length > 0 ? <AdminFiles files={task.files} onRemove={removeFile} /> : <small className="follow-detail__none">אין קבצים. אפשר לצרף דוגמה, תבנית או את התיקונים שלכם.</small>}
        <UploadRows uploads={uploads} onDismiss={dismiss} />
      </div>

      {task.draft.length > 0 && (
        <div className="follow-detail__block">
          <b>הלקוח העלה ועוד לא הגיש</b>
          <AdminFiles files={task.draft} />
        </div>
      )}

      <div className="follow-detail__block">
        <b>ההגשות של הלקוח</b>
        {task.handIns.length === 0 ? (
          <small className="follow-detail__none">הלקוח עוד לא הגיש.</small>
        ) : (
          <ol className="follow-handins">
            {[...task.handIns].reverse().map((h) => (
              <li key={h.id} className={h === waiting ? 'is-waiting' : ''}>
                <header>
                  <b>הגשה {h.number}</b>
                  <small>{formatDateTime(h.at)}</small>
                  {h.verdict ? <span className={`chip${VERDICT[h.verdict].tone ? ` chip--${VERDICT[h.verdict].tone}` : ''}`}>{VERDICT[h.verdict].label}</span> : <span className="chip chip--danger">מחכה לכם</span>}
                </header>
                {h.note && <p className="follow-handins__note">„{h.note}”</p>}
                {h.files.length > 0 && <AdminFiles files={h.files} />}
                {h.feedback && (
                  <p className="follow-handins__feedback">
                    <b>{h.feedbackBy || 'אתם'}:</b> {h.feedback}
                  </p>
                )}
              </li>
            ))}
          </ol>
        )}
      </div>

      {error && <div className="alert alert--error">{error}</div>}

      <div className="adm-decision follow-detail__decision">
        {task.status !== 'done' && (
          <AutoTextarea
            className="textarea"
            rows={2}
            maxLength={4000}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder={waiting ? 'הערה ללקוח: מה טוב, ומה בדיוק לתקן' : 'הערה ללקוח (לא חובה)'}
            aria-label="הערה ללקוח"
          />
        )}
        <div>
          {task.status === 'done' ? (
            <button type="button" className="btn btn--outline btn--sm" disabled={busy !== null} onClick={() => void review('reopen')}>
              {busy === 'reopen' ? <span className="spinner" /> : <Icon name="refresh" size={15} />} פתיחה מחדש
            </button>
          ) : (
            <>
              <button type="button" className="btn btn--primary btn--sm" disabled={busy !== null} onClick={() => void review('approve')}>
                {busy === 'approve' ? <span className="spinner" /> : <Icon name="check" size={15} />} {waiting ? 'אישור וסגירה' : 'סגירה כבוצעה'}
              </button>
              {waiting && (
                <button type="button" className="btn btn--outline btn--sm" disabled={busy !== null || !note.trim()} onClick={() => void review('return')}>
                  {busy === 'return' ? <span className="spinner" /> : <Icon name="edit" size={15} />} החזרה לתיקון
                </button>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  )
}

function AdminFiles({ files, onRemove }: { files: FollowFile[]; onRemove?: (file: FollowFile) => void }) {
  return (
    <ul className="adm-subs">
      {files.map((f) => (
        <li key={f.id} className="adm-subs__item">
          <FileBadge fileName={f.fileName} />
          <span className="adm-subs__text">
            <bdi>{f.fileName}</bdi>
            <small className="ltr">{formatBytes(f.size)}</small>
          </span>
          {f.downloadUrl && (
            <a className="btn btn--sm" href={f.downloadUrl}>
              <Icon name="download" size={15} /> הורדה
            </a>
          )}
          {onRemove && (
            <button type="button" className="icon-btn icon-btn--danger" onClick={() => onRemove(f)} aria-label={`מחיקת ${f.fileName}`} title="מחיקה">
              <Icon name="trash" size={15} />
            </button>
          )}
        </li>
      ))}
    </ul>
  )
}
