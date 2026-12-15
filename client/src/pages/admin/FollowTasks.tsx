import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { AutoTextarea } from '../../components/AutoTextarea'
import { FileBadge } from '../../components/FileList'
import { UploadRows, useFollowUploads } from '../../components/FollowUploads'
import { Icon } from '../../components/Icon'
import { RichText } from '../../components/RichText'
import { api, ApiError, errorMessage } from '../../lib/api'
import { dueInfo, formatBytes, formatDate, formatDateTime, israelDay } from '../../lib/format'
import { FOLLOW_CHANGED, LEVELS, LEVELS_CHANGED, levelName, minutesText, TASK_PLACES, type TaskLevel } from '../../lib/tasks'
import { CLOSE_ON_LABEL } from '../../lib/types'
import type { FollowCloseOn, FollowFile, FollowStatus, FollowTask } from '../../lib/types'
import { uploadFollowFile } from '../../lib/upload'
import { useInbox } from './inbox'
import './workPlan.css'

// Follow-up tasks on the admin side: Yarin and Oren give a customer a personal next step (often right after they
// check a work), add files, and approve or return what the customer hands in.

const FOLLOW_STATUS: Record<FollowStatus, { label: string; tone: string }> = {
  open: { label: 'אצל הלקוח', tone: 'brand' },
  submitted: { label: 'הוגשה · מחכה לכם', tone: 'danger' },
  returned: { label: 'חזרה לתיקון', tone: 'warn' },
  done: { label: 'אושרה', tone: 'success' },
}

/** The level of a task for the team: P1–P4, and "אוטומטי" when the rule chose it. */
export function AdminLevel({ level, manual }: { level: TaskLevel; manual: boolean }) {
  return (
    <span className={`chip adm-level adm-level--${level}`} title={`${levelName(level)}${manual ? ' · קבעתם ידנית' : ' · נקבע אוטומטית לפי כלל'}`}>
      P{level}
      {!manual && <small>אוטו׳</small>}
    </span>
  )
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
    // A level that was changed in the work plan of the customer shows here too.
    const again = () => void load()
    window.addEventListener(LEVELS_CHANGED, again)
    return () => window.removeEventListener(LEVELS_CHANGED, again)
  }, [load])

  // The work plan of the customer (the panel above) reads the list again after every change here.
  const changed = () => window.dispatchEvent(new Event(FOLLOW_CHANGED))
  const replace = (task: FollowTask) => {
    setTasks((list) => (list ?? []).map((t) => (t.id === task.id ? task : t)))
    changed()
  }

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
            changed()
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
                      changed()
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
      {task.status !== 'done' && task.source !== 'coach' && <AdminLevel level={task.level} manual={task.levelManual} />}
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
  // '' is "by rule": the server chooses the level from the words of the task.
  const [level, setLevel] = useState<'' | TaskLevel>(task?.levelManual ? task.level : '')
  const [minutes, setMinutes] = useState(task?.minutes ? String(task.minutes) : '')
  const [result, setResult] = useState(task?.result ?? '')
  const [link, setLink] = useState(task?.link ?? '')
  // Yarin, 15 Dec: every task says whether it needs our approval. An action task can close by itself.
  const [closeOn, setCloseOn] = useState<FollowCloseOn | ''>(task?.closeOn ?? '')
  const [closeCount, setCloseCount] = useState(String(task?.closeCount ?? 1))
  const [approval, setApproval] = useState(task ? task.needsApproval : true)
  const [otherLink, setOtherLink] = useState(!!task?.link && !TASK_PLACES.some((x) => x.path === task.link))
  // A task like this one is already open: the team sees it and decides.
  const [similar, setSimilar] = useState<string | null>(null)
  const [preview, setPreview] = useState(false)
  const [files, setFiles] = useState<File[]>([])
  const [progress, setProgress] = useState<{ name: string; value: number } | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const picker = useRef<HTMLInputElement>(null)

  const save = async (force: boolean) => {
    setBusy(true)
    setError(null)
    setSimilar(null)
    const mins = Math.round(Number(minutes))
    const body = {
      title,
      description,
      priority: urgent ? 'high' : 'normal',
      dueAt: due || null,
      required,
      level: level === '' ? null : level,
      minutes: minutes.trim() && mins >= 1 ? Math.min(600, mins) : null,
      result,
      link: link.trim(),
      needsApproval: approval,
      closeOn: closeOn || null,
      closeCount: Math.min(500, Math.max(1, Math.round(Number(closeCount)) || 1)),
    }
    let saved: FollowTask
    try {
      const res = task
        ? await api<{ task: FollowTask }>(`/admin/follow-tasks/${task.id}`, { method: 'PUT', body })
        : await api<{ task: FollowTask }>(`/admin/customers/${customerId}/follow-tasks`, { body: { ...body, workId, force } })
      saved = res.task
    } catch (err) {
      if (err instanceof ApiError && err.status === 409 && err.fields.similar) setSimilar(err.fields.similar)
      else setError(errorMessage(err))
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

  const submit = (e: FormEvent) => {
    e.preventDefault()
    void save(false)
  }

  return (
    <form className="follow-form" onSubmit={submit}>
      {!task && <h4>משימת המשך חדשה</h4>}
      <label className="field">
        <span className="field__label">כותרת</span>
        <input className="input" value={title} maxLength={300} onChange={(e) => setTitle(e.target.value)} placeholder="כותרת קצרה. למשל: לתקן את המחירון לפי ההערות" required autoFocus />
      </label>
      <div className="field">
        <label className="field__label" htmlFor={`task-details-${task?.id ?? 'new'}`}>
          הפירוט המלא <small>(בלי הגבלת אורך. שורות, מספור 1. 2. 3., נקודות עם - , קישורים ו־*הדגשה* נשמרים)</small>
        </label>
        <AutoTextarea
          id={`task-details-${task?.id ?? 'new'}`}
          className="textarea"
          rows={5}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="ההערות שלכם, הצעדים לפי הסדר, קישורים, ומה להגיש בסוף"
        />
        {description.trim() && (
          <button type="button" className="btn btn--ghost btn--sm follow-form__preview-btn" onClick={() => setPreview((v) => !v)} aria-expanded={preview}>
            <Icon name="eye" size={14} /> {preview ? 'לסגור את התצוגה' : 'כך הלקוח יראה את זה'}
          </button>
        )}
        {preview && description.trim() && <RichText text={description} className="follow-form__preview" />}
      </div>
      <label className="field">
        <span className="field__label">
          התוצאה הנדרשת <small>(מה צריך להיות מוכן בסוף. לא חובה)</small>
        </span>
        <input className="input" value={result} maxLength={1000} onChange={(e) => setResult(e.target.value)} placeholder="למשל: מחירון מעודכן בקובץ PDF" />
      </label>
      <div className="follow-form__row">
        <label className="field">
          <span className="field__label">רמת חשיבות</span>
          <select className="input" value={level} onChange={(e) => setLevel(e.target.value === '' ? '' : (Number(e.target.value) as TaskLevel))}>
            <option value="">אוטומטי לפי כלל{task && !task.levelManual ? ` (עכשיו P${task.level})` : ''}</option>
            {LEVELS.map((l) => (
              <option key={l.level} value={l.level} title={l.what}>
                P{l.level} · {l.name}
              </option>
            ))}
          </select>
        </label>
        <label className="field follow-form__minutes">
          <span className="field__label">
            זמן משוער בדקות <small>(לא חובה)</small>
          </span>
          <input className="input" type="number" inputMode="numeric" min={1} max={600} value={minutes} onChange={(e) => setMinutes(e.target.value)} placeholder="30" />
        </label>
        <label className="field">
          <span className="field__label">
            איפה מבצעים <small>(קישור ישיר ללקוח)</small>
          </span>
          <select
            className="input"
            value={otherLink ? 'other' : link}
            onChange={(e) => {
              const v = e.target.value
              setOtherLink(v === 'other')
              setLink(v === 'other' ? '' : v)
            }}
          >
            <option value="">במשימה עצמה (הגשה כאן)</option>
            {TASK_PLACES.map((x) => (
              <option key={x.path} value={x.path}>
                {x.label}
              </option>
            ))}
            <option value="other">עמוד אחר בפורטל…</option>
          </select>
        </label>
        {otherLink && (
          <label className="field">
            <span className="field__label">כתובת העמוד בפורטל</span>
            <input className="input ltr" dir="ltr" value={link} maxLength={300} onChange={(e) => setLink(e.target.value)} placeholder="/level/..." />
          </label>
        )}
      </div>
      <div className="follow-form__row">
        <label className="field">
          <span className="field__label">
            עד מתי <small>(לא חובה)</small>
          </span>
          <input className="input" type="date" value={due} onChange={(e) => setDue(e.target.value)} />
        </label>
        <label className="toggle follow-form__urgent">
          <input type="checkbox" checked={urgent} onChange={(e) => setUrgent(e.target.checked)} />
          <span>דחוף: לפחות P2 (כשהרמה אוטומטית)</span>
        </label>
        <label className="toggle follow-form__urgent">
          <input type="checkbox" checked={required} onChange={(e) => setRequired(e.target.checked)} />
          <span>משימת חובה: השלב הבא נפתח רק אחרי שהיא מאושרת</span>
        </label>
      </div>
      <div className="follow-form__row">
        <label className="field">
          <span className="field__label">
            נסגרת לבד כשנרשם במערכת <small>(משימת פעולה)</small>
          </span>
          <select
            className="input"
            value={closeOn}
            onChange={(e) => {
              const v = e.target.value as FollowCloseOn | ''
              setCloseOn(v)
              // An action task that closes by itself needs no approval, unless the team ticks it again.
              if (v && !closeOn) setApproval(false)
              if (!v && closeOn) setApproval(true)
            }}
          >
            <option value="">לא, הלקוח מסמן שביצע</option>
            {(Object.keys(CLOSE_ON_LABEL) as FollowCloseOn[]).map((k) => (
              <option key={k} value={k}>
                {CLOSE_ON_LABEL[k]}
              </option>
            ))}
          </select>
        </label>
        {closeOn && closeOn !== 'finance' && (
          <label className="field follow-form__minutes">
            <span className="field__label">כמה</span>
            <input className="input" type="number" inputMode="numeric" min={1} max={500} value={closeCount} onChange={(e) => setCloseCount(e.target.value)} />
          </label>
        )}
        <label className="toggle follow-form__urgent">
          <input type="checkbox" checked={approval} onChange={(e) => setApproval(e.target.checked)} />
          <span>צריכה את האישור שלנו כדי להיסגר</span>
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
      {similar && (
        <div className="alert alert--info follow-form__similar" role="alert">
          <div>
            <b>משימה דומה כבר פתוחה אצל הלקוח:</b> {similar}
            <br />
            <small>כדי שלא תהיה כפילות, עדיף לעדכן את המשימה הקיימת. אם זו משימה אחרת, אפשר לתת אותה בכל זאת.</small>
          </div>
          <button type="button" className="btn btn--outline btn--sm" onClick={() => void save(true)} disabled={busy}>
            לתת בכל זאת
          </button>
        </div>
      )}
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
      {(task.result || task.minutes || task.link) && (
        <p className="follow-detail__facts">
          {task.result && (
            <span>
              <b>התוצאה הנדרשת:</b> {task.result}
            </span>
          )}
          {task.minutes ? (
            <span>
              <b>זמן משוער:</b> {minutesText(task.minutes)}
            </span>
          ) : null}
          {task.link && (
            <span>
              <b>מבצעים ב:</b> {TASK_PLACES.find((x) => x.path === task.link)?.label ?? <bdi className="ltr">{task.link}</bdi>}
            </span>
          )}
        </p>
      )}
      {task.description && <RichText text={task.description} className="follow-detail__text" />}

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
                {h.note && <RichText text={h.note} className="follow-handins__note" />}
                {h.files.length > 0 && <AdminFiles files={h.files} />}
                {h.feedback && (
                  <div className="follow-handins__feedback">
                    <b>{h.feedbackBy || 'אתם'}:</b>
                    <RichText text={h.feedback} />
                  </div>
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
