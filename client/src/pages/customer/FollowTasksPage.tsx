import { useCallback, useEffect, useRef, useState, type DragEvent } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { AutoTextarea } from '../../components/AutoTextarea'
import { FileBadge } from '../../components/FileList'
import { UploadRows, useFollowUploads } from '../../components/FollowUploads'
import { Icon } from '../../components/Icon'
import { RichText } from '../../components/RichText'
import { api, errorMessage } from '../../lib/api'
import { dueInfo, formatBytes, formatDate, formatDateTime } from '../../lib/format'
import { minutesText } from '../../lib/tasks'
import { CLOSE_ON_LABEL } from '../../lib/types'
import type { FollowFile, FollowStatus, FollowTask } from '../../lib/types'
import { LevelChip } from './TodayCard'
import './today.css'

// The customer's follow-up tasks: the personal next steps from Yarin and Oren. The customer uploads the finished
// files, hands them in together, and sees Yarin's answer here.

const STATUS: Record<FollowStatus, { label: string; tone: string }> = {
  open: { label: 'מחכה לכם', tone: 'brand' },
  returned: { label: 'חזר לתיקון', tone: 'warn' },
  submitted: { label: 'הוגש · מחכה לירין', tone: 'success' },
  done: { label: 'אושר', tone: 'success' },
}

// PDF task 20: a practice task that an AI coach suggested. The customer marks it done; Yarin and Oran do not check it.
const isPractice = (t: FollowTask) => t.source === 'coach'
const statusOf = (t: FollowTask) => (isPractice(t) ? (t.status === 'done' ? { label: 'בוצע', tone: 'success' } : { label: 'תרגול פתוח', tone: 'brand' }) : STATUS[t.status])
const PRACTICE_TAG = (
  <b className="follow-tag follow-tag--practice" title="תרגול שהמאמן הציע ואתם בחרתם. לא מירין ואורן, ולא נשלח לבדיקה.">
    תרגול מהמאמן · אוטומטי
  </b>
)

export function FollowTasksPage() {
  const { taskId } = useParams()
  const [tasks, setTasks] = useState<FollowTask[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      const res = await api<{ tasks: FollowTask[] }>('/me/follow-tasks')
      setTasks(res.tasks)
    } catch (err) {
      setError(errorMessage(err))
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const replace = useCallback((task: FollowTask) => setTasks((list) => (list ?? []).map((t) => (t.id === task.id ? task : t))), [])
  const remove = useCallback((id: string) => setTasks((list) => (list ?? []).filter((t) => t.id !== id)), [])

  if (error) {
    return (
      <div className="alert alert--error" role="alert">
        <Icon name="alert" size={18} /> {error}
      </div>
    )
  }
  if (!tasks) {
    return (
      <div className="page-loader">
        <span className="spinner" />
      </div>
    )
  }

  if (taskId) {
    const task = tasks.find((t) => t.id === taskId)
    if (!task) {
      return (
        <div className="follow-page">
          <BackLink />
          <p className="empty-note">המשימה לא נמצאה. אולי ירין ואורן מחקו אותה.</p>
        </div>
      )
    }
    return <FollowTaskView key={task.id} task={task} onTask={replace} onRemoved={remove} />
  }

  const active = tasks.filter((t) => t.status !== 'done')
  const done = tasks.filter((t) => t.status === 'done')
  return (
    <div className="follow-page">
      <header className="page-head">
        <span className="gta-eyebrow">המיקוד שלכם</span>
        <h1 className="gta-title">משימות המשך</h1>
        <p>אחרי כל פגישה, ואחרי שירין ואורן בודקים את העבודה שלכם, הם נותנים לכם את הצעד הבא. מגישים כאן את הקבצים, והם מאשרים או מחזירים עם הערות.</p>
        <Link to="/coaching" className="follow-page__coaching">
          <Icon name="users" size={15} /> הליווי האישי שלי: הפגישה הבאה וסיכומי הפגישות
          <Icon name="arrowLeft" size={14} />
        </Link>
      </header>
      {tasks.length === 0 ? (
        <p className="empty-note">עוד אין משימות המשך. כשירין ואורן יבדקו עבודה שלכם, הצעד הבא יופיע כאן ובמסך הבית.</p>
      ) : (
        <>
          {active.length > 0 ? <TaskList tasks={active} /> : <p className="empty-note">סיימתם את כל המשימות הפתוחות. כל הכבוד!</p>}
          {done.length > 0 && (
            <>
              <h2 className="section-title">הושלמו</h2>
              <TaskList tasks={done} />
            </>
          )}
        </>
      )}
    </div>
  )
}

/**
 * A task line of a meeting summary ("/focus/meeting/<meeting>/<task>"). The line becomes a full task the first time
 * somebody opens it, so the customer can read the details, attach files and hand it in like any other task.
 */
export function MeetingTaskOpener() {
  const { meetingId, taskId } = useParams()
  const navigate = useNavigate()
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let live = true
    api<{ followTaskId: string }>(`/me/meetings/${meetingId}/tasks/${taskId}/open`, { method: 'POST' })
      .then((res) => live && void navigate(`/focus/${res.followTaskId}`, { replace: true }))
      .catch((err) => live && setError(errorMessage(err)))
    return () => {
      live = false
    }
  }, [meetingId, taskId, navigate])

  if (error) {
    return (
      <div className="follow-page">
        <BackLink />
        <div className="alert alert--error" role="alert">
          <Icon name="alert" size={18} /> {error}
        </div>
        <Link to="/coaching" className="btn btn--ghost">
          <Icon name="users" size={16} /> לסיכומי הפגישות
        </Link>
      </div>
    )
  }
  return (
    <div className="page-loader">
      <span className="spinner" />
    </div>
  )
}

/** Where the task came from: a meeting ("מהפגישה עם ירין ב-7.12") or the check of a lesson. */
function sourceLabel(t: FollowTask): string {
  if (!t.sourceTitle) return ''
  return t.source === 'meeting' ? `מ${t.sourceTitle} · ` : `מתוך „${t.sourceTitle}” · `
}

function BackLink() {
  return (
    <Link to="/focus" className="follow-page__back">
      <Icon name="chevronRight" size={16} /> לכל משימות ההמשך
    </Link>
  )
}

function TaskList({ tasks }: { tasks: FollowTask[] }) {
  return (
    <ul className="follow-list">
      {tasks.map((t, i) => {
        const due = t.status === 'done' ? null : dueInfo(t.dueAt, t.status === 'submitted')
        return (
          <li key={t.id} style={{ animationDelay: `${i * 50}ms` }}>
            <Link to={`/focus/${t.id}`} className={`follow-list__item is-${t.status}`}>
              <span className="follow-list__text">
                <strong>{t.title}</strong>
                <small>
                  {sourceLabel(t)}
                  {t.status === 'done' && t.doneAt ? `${isPractice(t) ? 'בוצע' : 'אושר'} ${formatDate(t.doneAt)}` : `${isPractice(t) ? 'נוסף' : 'ניתנה'} ${formatDate(t.createdAt)}`}
                </small>
              </span>
              <span className="follow-card__tags">
                {!t.seen && <b className="follow-tag follow-tag--new">חדש</b>}
                {isPractice(t) && PRACTICE_TAG}
                {!isPractice(t) && t.status !== 'done' && <LevelChip level={t.level} short />}
                {t.required && t.status !== 'done' && <b className="follow-tag follow-tag--required" title="השלב הבא נפתח אחרי שירין ואורן יאשרו את המשימה">משימת חובה</b>}
                {due && <small className={`follow-card__due is-${due.tone}`}>{due.label}</small>}
                <span className={`chip chip--${statusOf(t).tone}`}>{statusOf(t).label}</span>
              </span>
              <Icon name="chevronLeft" size={18} />
            </Link>
          </li>
        )
      })}
    </ul>
  )
}

function FollowTaskView({ task, onTask, onRemoved }: { task: FollowTask; onTask: (task: FollowTask) => void; onRemoved: (id: string) => void }) {
  const base = `/me/follow-tasks/${task.id}`
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [sent, setSent] = useState(false)
  const [dragOver, setDragOver] = useState(false)
  const picker = useRef<HTMLInputElement>(null)
  const { uploads, busy: uploading, start, dismiss } = useFollowUploads(base, onTask)
  const latest = task.handIns.at(-1)
  const due = task.status === 'done' ? null : dueInfo(task.dueAt, task.status === 'submitted')
  // Yarin, 15 Dec: the customer marks the task as done and hands it in for a check. A file or a note is welcome,
  // but a task with nothing to upload ("call three leads") is handed in with one click.
  const plain = task.draft.length === 0 && note.trim().length === 0
  // The details open on a click (three lines show first), so the page starts with the title and the one action.
  const long = task.description.length > 220 || task.description.split('\n').length > 3
  const [open, setOpen] = useState(!long)

  // Opening the task marks it as seen ("new" goes away, on the home screen too).
  const seen = task.seen
  useEffect(() => {
    if (seen) return
    api<{ task: FollowTask }>(`${base}/seen`, { method: 'POST' })
      .then((res) => onTask(res.task))
      .catch(() => undefined)
  }, [base, seen, onTask])

  const removeDraft = async (file: FollowFile) => {
    if (!window.confirm(`להסיר את „${file.fileName}”?`)) return
    setError(null)
    try {
      const res = await api<{ task: FollowTask }>(`${base}/files/${file.id}`, { method: 'DELETE' })
      onTask(res.task)
    } catch (err) {
      setError(errorMessage(err))
    }
  }

  const handIn = async () => {
    setBusy(true)
    setError(null)
    try {
      const res = await api<{ task: FollowTask }>(`${base}/hand-in`, { body: { note } })
      onTask(res.task)
      setNote('')
      setSent(true)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  if (isPractice(task)) return <PracticeView task={task} onTask={onTask} onRemoved={onRemoved} />

  const onDrop = (e: DragEvent) => {
    e.preventDefault()
    setDragOver(false)
    void start([...e.dataTransfer.files])
  }

  return (
    <div className="follow-page">
      <BackLink />
      <header className="follow-view__head">
        <span className="follow-card__tags">
          <span className={`chip chip--${STATUS[task.status].tone}`}>{STATUS[task.status].label}</span>
          {task.status !== 'done' && <LevelChip level={task.level} />}
          {task.required && task.status !== 'done' && <b className="follow-tag follow-tag--required" title="השלב הבא נפתח אחרי שירין ואורן יאשרו את המשימה">משימת חובה</b>}
          {due && <small className={`follow-card__due is-${due.tone}`}>{due.label}</small>}
        </span>
        <h1 className="gta-title">{task.title}</h1>
        <p>
          מאת {task.by || 'ירין ואורן'} · {formatDate(task.createdAt)}
          {task.sourceTitle && (task.source === 'meeting' ? ` · מ${task.sourceTitle}` : ` · אחרי השיעור „${task.sourceTitle}”`)}
          {task.minutes && task.status !== 'done' ? ` · בערך ${minutesText(task.minutes)}` : ''}
        </p>
      </header>

      {task.status === 'returned' && latest?.feedback && (
        <div className="follow-view__callout is-fix">
          <Icon name="edit" size={18} />
          <div>
            <b>{latest.feedbackBy || 'ירין ואורן'} ביקשו לתקן:</b>
            <RichText text={latest.feedback} />
          </div>
        </div>
      )}
      {task.status === 'done' && (
        <div className="follow-view__callout is-done">
          <Icon name="check" size={18} />
          <div>
            <b>המשימה אושרה{task.doneAt ? ` ב־${formatDate(task.doneAt)}` : ''}. כל הכבוד!</b>
            {latest?.verdict === 'approved' && latest.feedback && <RichText text={latest.feedback} />}
          </div>
        </div>
      )}

      <section className="panel follow-view__brief">
        <h2 className="panel__title">
          <Icon name="list" size={18} /> מה לעשות
        </h2>
        {task.result && task.status !== 'done' && (
          <p className="follow-result">
            <small>התוצאה הנדרשת</small>
            {task.result}
          </p>
        )}
        {task.description ? (
          <div className={`follow-details${open ? ' is-open' : ''}`}>
            <div className="follow-details__body" id={`details-${task.id}`}>
              <RichText text={task.description} />
            </div>
            {long && (
              <button type="button" className="follow-details__toggle" onClick={() => setOpen((v) => !v)} aria-expanded={open} aria-controls={`details-${task.id}`}>
                <Icon name={open ? 'chevronUp' : 'chevronDown'} size={16} /> {open ? 'לסגור את הפירוט' : 'לפתוח את כל הפירוט'}
              </button>
            )}
          </div>
        ) : (
          <p className="follow-view__muted">אין פירוט נוסף. הכותרת אומרת הכול.</p>
        )}
        {task.link && task.status !== 'done' && (
          <Link to={task.link} className="btn btn--game follow-view__go">
            <Icon name="arrowLeft" size={17} /> מעבר למקום שבו מבצעים
          </Link>
        )}
        {task.files.length > 0 && (
          <>
            <h3 className="follow-view__sub">קבצים מירין ואורן</h3>
            <FileRows files={task.files} />
          </>
        )}
      </section>

      {task.status !== 'done' && (
        <section className="cx-paper cx-homework follow-view__handin" aria-labelledby={`handin-${task.id}`}>
          <header className="cx-homework__head">
            <span className="cx-homework__icon" aria-hidden="true">
              <Icon name="upload" size={22} />
            </span>
            <div>
              <h2 id={`handin-${task.id}`}>{task.status === 'returned' ? 'הגשה מתוקנת' : task.status === 'submitted' ? 'גרסה חדשה' : 'ההגשה שלכם'}</h2>
              <p>
                {task.status === 'submitted'
                  ? 'כבר הגשתם, וירין ואורן יענו כאן. רוצים לשנות משהו? אפשר להגיש גרסה חדשה במקום.'
                  : !task.needsApproval
                    ? 'המשימה הזאת לא צריכה אישור שלנו: סיימתם? לחצו „ביצעתי” והיא נסגרת.'
                    : 'סיימתם? לחצו „ביצעתי”. יש קובץ או משהו לספר? צרפו וכתבו, וירין ואורן יקבלו את הכול יחד ויאשרו או יחזירו עם הערות.'}
              </p>
              {task.closeOn && (
                <p className="follow-view__auto">
                  <Icon name="check" size={15} /> נסגרת לבד כשתרשמו {task.closeOn === 'finance' ? '' : `${task.closeCount} `}
                  {CLOSE_ON_LABEL[task.closeOn]}.
                </p>
              )}
            </div>
          </header>

          {sent && (
            <div className="cx-homework__sent" role="status">
              <Icon name="check" size={20} /> הוגש! ירין ואורן יבדקו ויענו כאן.
            </div>
          )}
          {error && (
            <div className="alert alert--error" role="alert">
              <Icon name="alert" size={18} /> {error}
            </div>
          )}

          {task.draft.length > 0 && <FileRows files={task.draft} onRemove={(f) => void removeDraft(f)} />}
          <UploadRows uploads={uploads} onDismiss={dismiss} />

          <div
            className={`cx-homework__drop${dragOver ? ' is-over' : ''}`}
            onDragOver={(e) => {
              e.preventDefault()
              setDragOver(true)
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={onDrop}
          >
            <div className="cx-homework__actions">
              <button type="button" className="btn btn--outline" onClick={() => picker.current?.click()} disabled={uploading}>
                {uploading ? <span className="spinner" /> : <Icon name="clip" size={18} />}
                {uploading ? 'מעלים…' : 'צירוף קבצים'}
              </button>
              <span>או גררו קבצים לכאן · עד 5GB לקובץ</span>
            </div>
            <label className="field">
              <span className="field__label">
                מה עשיתם <small>(לא חובה)</small>
              </span>
              <AutoTextarea rows={3} maxLength={20000} value={note} onChange={(e) => setNote(e.target.value)} placeholder="למשל: תיקנתי את המחירון ושיניתי את הכותרת לפי ההערה" />
            </label>
            <div className="cx-homework__actions">
              <button type="button" className="btn btn--game" onClick={() => void handIn()} disabled={busy || uploading}>
                {busy ? <span className="spinner" /> : <Icon name={plain ? 'check' : 'send'} size={18} />} {!task.needsApproval ? 'ביצעתי · סגירת המשימה' : plain ? 'ביצעתי · הגשה לבדיקה' : 'הגשה לירין ואורן'}
              </button>
              {task.draft.length > 0 && <span>{task.draft.length === 1 ? 'קובץ אחד מוכן להגשה' : `${task.draft.length} קבצים מוכנים להגשה`}</span>}
            </div>
            <input
              ref={picker}
              type="file"
              multiple
              hidden
              onChange={(e) => {
                const picked = [...(e.target.files ?? [])]
                e.target.value = ''
                setSent(false)
                void start(picked)
              }}
            />
          </div>
        </section>
      )}

      {task.handIns.length > 0 && (
        <section className="panel">
          <h2 className="panel__title">
            <Icon name="clock" size={18} /> ההגשות שלכם
          </h2>
          <ol className="follow-history">
            {[...task.handIns].reverse().map((h) => (
              <li key={h.id}>
                <header>
                  <b>הגשה {h.number}</b>
                  <small>{formatDateTime(h.at)}</small>
                  <span className={`chip chip--${h.verdict === 'approved' ? 'success' : h.verdict === 'returned' ? 'warn' : 'brand'}`}>
                    {h.verdict === 'approved' ? 'אושר' : h.verdict === 'returned' ? 'חזר לתיקון' : h.verdict === 'replaced' ? 'הוחלף בגרסה חדשה' : 'מחכה לירין'}
                  </span>
                </header>
                {h.note && <RichText text={h.note} className="follow-history__note" />}
                {h.files.length > 0 && <FileRows files={h.files} />}
                {h.feedback && (
                  <div className="follow-history__feedback">
                    <b>{h.feedbackBy || 'ירין ואורן'}:</b>
                    <RichText text={h.feedback} />
                  </div>
                )}
              </li>
            ))}
          </ol>
        </section>
      )}
    </div>
  )
}

/** A practice task from a coach: the customer marks it done or removes it. Nothing to hand in. */
function PracticeView({ task, onTask, onRemoved }: { task: FollowTask; onTask: (task: FollowTask) => void; onRemoved: (id: string) => void }) {
  const base = `/me/follow-tasks/${task.id}`
  const navigate = useNavigate()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const done = task.status === 'done'

  const mark = async () => {
    setBusy(true)
    setError(null)
    try {
      const res = await api<{ task: FollowTask }>(`${base}/done`, { body: { done: !done } })
      onTask(res.task)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  const drop = async () => {
    if (!window.confirm('להסיר את התרגול מהמשימות שלכם?')) return
    setBusy(true)
    setError(null)
    try {
      await api(base, { method: 'DELETE' })
      onRemoved(task.id)
      void navigate('/focus')
    } catch (err) {
      setError(errorMessage(err))
      setBusy(false)
    }
  }

  return (
    <div className="follow-page">
      <BackLink />
      <header className="follow-view__head">
        <span className="follow-card__tags">
          <span className={`chip chip--${statusOf(task).tone}`}>{statusOf(task).label}</span>
          {PRACTICE_TAG}
        </span>
        <h1 className="gta-title">{task.title}</h1>
        <p>
          {task.by || 'המאמן'} · {formatDate(task.createdAt)}
          {task.sourceTitle && ` · מהשיחה „${task.sourceTitle}”`}
        </p>
      </header>

      {done && (
        <div className="follow-view__callout is-done">
          <Icon name="check" size={18} />
          <div>
            <b>סימנתם שתרגלתם{task.doneAt ? ` ב־${formatDate(task.doneAt)}` : ''}. כל הכבוד!</b>
          </div>
        </div>
      )}

      <section className="panel follow-view__brief">
        <h2 className="panel__title">
          <Icon name="list" size={18} /> מה לתרגל
        </h2>
        {task.description ? <RichText text={task.description} /> : <p className="follow-view__muted">אין פירוט נוסף.</p>}
        {error && (
          <div className="alert alert--error" role="alert">
            <Icon name="alert" size={18} /> {error}
          </div>
        )}
        <div className="follow-view__practice">
          <button type="button" className={`btn ${done ? 'btn--ghost' : 'btn--game'}`} onClick={() => void mark()} disabled={busy}>
            {busy ? <span className="spinner" /> : <Icon name={done ? 'refresh' : 'check'} size={17} />} {done ? 'החזרה לפתוח' : 'סימון כבוצע'}
          </button>
          {task.coachSessionId && (
            <Link className="btn btn--ghost" to={`/coach/${task.coachSessionId}`}>
              <Icon name="chat" size={17} /> לשיחה עם המאמן
            </Link>
          )}
          <button type="button" className="btn btn--ghost" onClick={() => void drop()} disabled={busy}>
            <Icon name="trash" size={17} /> הסרה
          </button>
        </div>
        <p className="follow-view__muted">זה תרגול אוטומטי שהמאמן הציע. הוא לא נשלח לבדיקה של ירין ואורן, ואין צורך להגיש קבצים.</p>
      </section>
    </div>
  )
}

function FileRows({ files, onRemove }: { files: FollowFile[]; onRemove?: (file: FollowFile) => void }) {
  return (
    <ul className="cx-homework__list">
      {files.map((f) => (
        <li key={f.id} className="cx-homework__item">
          <FileBadge fileName={f.fileName} />
          <div className="cx-homework__text">
            <span className="cx-homework__name">
              <bdi>{f.fileName}</bdi>
            </span>
            <span className="cx-homework__meta">
              <span className="ltr">{formatBytes(f.size)}</span>
            </span>
          </div>
          {f.url && (
            <a className="icon-btn" href={f.url} target="_blank" rel="noreferrer" aria-label={`פתיחת ${f.fileName}`} title="פתיחה">
              <Icon name="eye" size={17} />
            </a>
          )}
          {f.downloadUrl && (
            <a className="icon-btn" href={f.downloadUrl} aria-label={`הורדת ${f.fileName}`} title="הורדה">
              <Icon name="download" size={17} />
            </a>
          )}
          {onRemove && (
            <button type="button" className="icon-btn icon-btn--danger" onClick={() => onRemove(f)} aria-label={`הסרת ${f.fileName}`} title="הסרה">
              <Icon name="trash" size={17} />
            </button>
          )}
        </li>
      ))}
    </ul>
  )
}
