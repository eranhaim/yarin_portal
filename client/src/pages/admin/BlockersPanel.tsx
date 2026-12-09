import { useCallback, useEffect, useId, useState } from 'react'
import { Link } from 'react-router'
import { AutoTextarea } from '../../components/AutoTextarea'
import { FileBadge } from '../../components/FileList'
import { Icon } from '../../components/Icon'
import { api, errorMessage } from '../../lib/api'
import { dueInfo, formatBytes, formatDateTime } from '../../lib/format'
import type { BlockerTask, CheckState, CustomerBlockers, FollowFile, FollowTask, StepKey, Submission, WorkDetail, WorkRecommend } from '../../lib/types'

// What holds the customer at the current level, at the top of the customer page (8 Dec): every open lesson and
// every open required follow-up task, what is missing in it, a quick look at the work, and one click to approve it.

const STEP: Record<StepKey, string> = { watch: 'צפייה בשיעור', quiz: 'בוחן הבנה', practice: 'תרגול', files: 'הגשה', check: 'בדיקה' }

const CHECK: Record<CheckState, { label: string; tone: string }> = {
  none: { label: 'עוד לא נבדק', tone: '' },
  fix: { label: 'הבוחן ביקש תיקונים', tone: 'warn' },
  defense: { label: 'עונה על שאלות הבוחן', tone: 'brand' },
  passed: { label: 'עבר את הבוחן', tone: 'success' },
  returned: { label: 'החזרתם לתיקון', tone: 'warn' },
  approved: { label: 'אישרתם', tone: 'success' },
  accepted: { label: 'המשיך הלאה', tone: 'warn' },
  waiting: { label: 'מחכה לכם', tone: 'danger' },
}

const RECOMMEND: Record<WorkRecommend, string> = { approve: 'לאשר', return: 'להחזיר לתיקון', note: 'לאשר עם הערה', meeting: 'לדבר בפגישה' }

type Props = {
  customerId: string
  /** The plan progress: a new value loads the list again. */
  version: unknown
  /** The files that the customer handed in, by lesson. */
  filesOf: (taskId: string) => Submission[]
  /** Something was approved: the plan, the follow-up tasks and the status load again. */
  onChanged: () => void
}

export function BlockersPanel({ customerId, version, filesOf, onChanged }: Props) {
  const [data, setData] = useState<CustomerBlockers | null | undefined>(undefined)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      const res = await api<{ blockers: CustomerBlockers | null }>(`/admin/customers/${customerId}/blockers`)
      setData(res.blockers)
    } catch (err) {
      setError(errorMessage(err))
    }
  }, [customerId])

  useEffect(() => {
    void load()
  }, [load, version])

  /** Runs an action, then loads the list (and the page) again. */
  const run = async (key: string, action: () => Promise<unknown>, done: string) => {
    setBusy(key)
    setError(null)
    setNotice(null)
    try {
      await action()
      setNotice(done)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      await load()
      onChanged()
      setBusy(null)
    }
  }

  // A lesson: approve its work (when a check waits), then mark it as done, so it does not hold the level.
  const clearTask = async (task: BlockerTask) => {
    if (task.work?.toApprove) await api(`/admin/works/${task.work.id}/decision`, { body: { action: 'approve' } })
    await api(`/admin/customers/${customerId}/plan/tasks/${task.id}`, { method: 'PATCH', body: { status: 'completed' } })
  }
  const clearHold = (hold: FollowTask) => api(`/admin/follow-tasks/${hold.id}/review`, { body: { action: 'approve' } })

  if (data === undefined) {
    return (
      <section className="adm-card blk" id="blockers" aria-busy="true">
        <h2>מה מעכב את השלב הבא</h2>
        {error ? <p className="alert alert--error">{error}</p> : <span className="spinner" />}
      </section>
    )
  }
  if (data === null) return null

  const { chapter, next, holds, tasks, level } = data
  const count = holds.length + tasks.length
  const nextLocked = next && next.state === 'locked' && !next.opened

  const approveAll = () => {
    const works = tasks.filter((t) => t.work?.toApprove).length
    const text = [
      `לאשר את כל ${count} הדברים שמעכבים את השלב „${chapter?.title ?? ''}”?`,
      works > 0 ? `${works === 1 ? 'עבודה אחת תאושר' : `${works} עבודות יאושרו`}, והלקוח יקבל הודעה על כל אישור.` : '',
      'השיעורים הפתוחים יסומנו כהושלמו, ומשימות החובה ייסגרו.',
    ]
      .filter(Boolean)
      .join('\n')
    if (!window.confirm(text)) return
    void run(
      'all',
      async () => {
        for (const hold of holds) await clearHold(hold)
        for (const task of tasks) await clearTask(task)
      },
      'הכול אושר. השלב הבא נפתח ללקוח.',
    )
  }

  const openNext = () => {
    if (!next || !window.confirm(`לפתוח ללקוח את השלב „${next.title}” עכשיו, לפני שסיים את השלב הנוכחי?`)) return
    void run('next', () => api(`/admin/customers/${customerId}/plan/chapters/${next.id}/open`, { method: 'PUT', body: { open: true } }), `השלב „${next.title}” נפתח ללקוח.`)
  }

  return (
    <section className={`adm-card blk${count > 0 ? ' blk--open' : ''}`} id="blockers" aria-labelledby="blk-title">
      <div className="adm-card__head">
        <div>
          <h2 id="blk-title">
            <Icon name="lock" size={18} /> מה מעכב את השלב הבא
            {count > 0 && <span className="blk__count">{count}</span>}
          </h2>
          {chapter ? (
            <p>
              השלב הנוכחי: <b>{chapter.title}</b> ({level.index + 1} מתוך {level.total}) · בוצעו {chapter.completed}/{chapter.total} שיעורים
            </p>
          ) : (
            <p>{level.finished ? 'הלקוח סיים את כל השלבים בתוכנית.' : 'אין שלבים בתוכנית.'}</p>
          )}
        </div>
        <div className="blk__head-actions">
          {count > 1 && (
            <button type="button" className="btn btn--primary btn--sm" disabled={busy !== null} onClick={approveAll}>
              {busy === 'all' ? <span className="spinner" /> : <Icon name="check" size={15} />} אישור הכול ({count})
            </button>
          )}
          {nextLocked && (
            <button type="button" className="btn btn--outline btn--sm" disabled={busy !== null} onClick={openNext} title="השלב הבא ייפתח ללקוח, והשיעורים הפתוחים יישארו פתוחים">
              <Icon name="external" size={15} /> פתיחת השלב הבא ידנית
            </button>
          )}
        </div>
      </div>

      {error && (
        <div className="alert alert--error" role="alert">
          <Icon name="alert" size={18} /> {error}
        </div>
      )}
      {notice && (
        <div className="alert alert--success" role="status">
          <Icon name="check" size={18} /> {notice}
        </div>
      )}

      {chapter && count === 0 && <p className="empty-note">שום דבר לא מעכב את הלקוח כרגע.</p>}

      {count > 0 && (
        <ul className="blk__list">
          {holds.map((hold) => (
            <HoldItem
              key={hold.id}
              hold={hold}
              busy={busy}
              onApprove={() => void run(hold.id, () => clearHold(hold), `„${hold.title}” אושרה.`)}
              onReturn={(note) => run(hold.id, () => api(`/admin/follow-tasks/${hold.id}/review`, { body: { action: 'return', note } }), `„${hold.title}” הוחזרה ללקוח לתיקון.`)}
            />
          ))}
          {tasks.map((task) => (
            <TaskItem
              key={task.id}
              task={task}
              files={filesOf(task.id)}
              busy={busy}
              onApprove={() => void run(task.id, () => clearTask(task), task.work?.toApprove ? `העבודה „${task.title}” אושרה.` : `„${task.title}” סומן כהושלם.`)}
              onReturn={(note) =>
                run(task.id, () => api(`/admin/works/${task.work!.id}/decision`, { body: { action: 'return', note } }), `„${task.title}” הוחזרה ללקוח לתיקון.`)
              }
              onSkip={() => void run(task.id, () => api(`/admin/customers/${customerId}/plan/tasks/${task.id}/skip`, { method: 'PUT', body: { skip: true } }), `„${task.title}” סומן כלא נדרש ללקוח.`)}
            />
          ))}
        </ul>
      )}
    </section>
  )
}

/** Why the lesson is still open, in one line. */
function taskWhy(task: BlockerTask): string {
  const work = task.work
  if (work?.toApprove) {
    if (work.human === 'requested') return 'הלקוח ביקש בדיקה שלכם.'
    if (task.check === 'waiting') return 'העבודה הוגשה ומחכה לאישור שלכם.'
    if (task.check === 'fix') return 'הבוחן ביקש תיקונים. אפשר לאשר בכל זאת.'
    if (task.check === 'defense') return 'הלקוח עונה על שאלות הבוחן. אפשר לאשר בכל זאת.'
    if (task.check === 'returned') return 'החזרתם לתיקון. הלקוח עוד לא הגיש גרסה חדשה.'
    return 'העבודה הוגשה ועוד לא נבדקה.'
  }
  if (task.complete) return 'כל השלבים בוצעו. נשאר לסמן את השיעור כהושלם.'
  if (task.steps.length === 0) return 'שיעור בלי שלבים: הלקוח מסמן אותו כבוצע.'
  const missing = task.steps.filter((s) => s.state !== 'done').map((s) => STEP[s.key])
  return `${task.started ? 'חסר' : 'הלקוח עוד לא התחיל. חסר'}: ${missing.join(', ')}.`
}

function TaskItem({
  task,
  files,
  busy,
  onApprove,
  onReturn,
  onSkip,
}: {
  task: BlockerTask
  files: Submission[]
  busy: string | null
  onApprove: () => void
  onReturn: (note: string) => Promise<void>
  onSkip: () => void
}) {
  const [view, setView] = useState(false)
  const [returning, setReturning] = useState(false)
  const work = task.work
  const due = dueInfo(task.dueAt, false)
  const working = busy === task.id
  const canView = Boolean(work) || files.length > 0
  return (
    <li className={`blk__item${work?.toApprove ? ' blk__item--work' : ''}`}>
      <div className="blk__row">
        <div className="blk__main">
          <div className="blk__title">
            <span className={`chip ${work?.toApprove ? 'chip--danger' : 'chip--brand'}`}>{work?.toApprove ? 'עבודה לאישור' : 'שיעור פתוח'}</span>
            <b>{task.title}</b>
            {task.mustPass && <span className="chip chip--warn" title="השיעור נפתח הלאה רק אחרי שהבוחן העביר או שאישרתם">חובה לעבור</span>}
            {due && <span className={`adm-due adm-due--${due.tone}`}>{due.label}</span>}
          </div>
          <p className="blk__why">{taskWhy(task)}</p>
          {task.steps.length > 0 && (
            <ul className="blk__steps" aria-label="השלבים של השיעור">
              {task.steps.map((s) => (
                <li key={s.key} className={`blk__step blk__step--${s.state === 'done' ? 'done' : 'todo'}`}>
                  <Icon name={s.state === 'done' ? 'check' : 'clock'} size={13} />
                  {STEP[s.key]}
                  {s.note && <small>{s.note}</small>}
                  <span className="visually-hidden">{s.state === 'done' ? '(בוצע)' : '(חסר)'}</span>
                </li>
              ))}
            </ul>
          )}
          {work && (
            <p className="blk__meta">
              גרסה {work.version} · הוגשה {formatDateTime(work.submittedAt)}
              {work.score !== null && (
                <>
                  {' '}
                  · ציון <b>{work.score}</b> (צריך {work.passScore})
                </>
              )}{' '}
              <span className={`chip${CHECK[task.check].tone ? ` chip--${CHECK[task.check].tone}` : ''}`}>{CHECK[task.check].label}</span>
            </p>
          )}
          {work?.request && <p className="blk__quote">„{work.request}”</p>}
        </div>
        <div className="blk__actions">
          <button
            type="button"
            className="btn btn--primary btn--sm"
            disabled={busy !== null}
            onClick={onApprove}
            title={`השיעור יסומן כהושלם ולא יעכב את השלב הבא${work?.toApprove ? '. הלקוח יקבל הודעה על האישור.' : '.'}`}
          >
            {working ? <span className="spinner" /> : <Icon name="check" size={15} />} {work?.toApprove ? 'אישור העבודה' : 'סימון כהושלם'}
          </button>
          {work && (
            <button type="button" className="btn btn--outline btn--sm" disabled={busy !== null} onClick={() => setReturning((r) => !r)} aria-expanded={returning}>
              <Icon name="arrowUp" size={15} /> החזרה לתיקון
            </button>
          )}
          {canView && (
            <button type="button" className="btn btn--ghost btn--sm" onClick={() => setView((v) => !v)} aria-expanded={view}>
              <Icon name={view ? 'chevronUp' : 'eye'} size={15} /> {view ? 'סגירה' : 'צפייה'}
            </button>
          )}
          <button type="button" className="btn btn--ghost btn--sm" disabled={busy !== null} onClick={onSkip} title="השיעור לא ייספר בהתקדמות ולא יעכב את השלב הבא">
            לא נדרש
          </button>
        </div>
      </div>
      {returning && work && <ReturnForm onCancel={() => setReturning(false)} onSend={async (note) => { await onReturn(note); setReturning(false) }} />}
      {view && (work ? <WorkPreview workId={work.id} /> : <FileRows files={files.map((s) => ({ id: s.id, fileName: s.fileName, size: s.size, at: s.createdAt, downloadUrl: s.downloadUrl }))} />)}
    </li>
  )
}

function HoldItem({ hold, busy, onApprove, onReturn }: { hold: FollowTask; busy: string | null; onApprove: () => void; onReturn: (note: string) => Promise<void> }) {
  const [view, setView] = useState(false)
  const [returning, setReturning] = useState(false)
  const latest = hold.handIns[hold.handIns.length - 1] ?? null
  const waiting = hold.status === 'submitted' && latest && !latest.verdict ? latest : null
  const due = dueInfo(hold.dueAt, false)
  const why = waiting ? 'הלקוח הגיש. מחכה לאישור שלכם.' : hold.status === 'returned' ? 'החזרתם לתיקון. מחכה להגשה חדשה.' : 'הלקוח עוד לא הגיש.'
  return (
    <li className={`blk__item${waiting ? ' blk__item--work' : ''}`}>
      <div className="blk__row">
        <div className="blk__main">
          <div className="blk__title">
            <span className={`chip ${waiting ? 'chip--danger' : 'chip--warn'}`}>משימת חובה</span>
            <b>{hold.title}</b>
            {due && <span className={`adm-due adm-due--${due.tone}`}>{due.label}</span>}
          </div>
          <p className="blk__why">{why}</p>
          {waiting && (
            <p className="blk__meta">
              הגשה {waiting.number} · {formatDateTime(waiting.at)}
              {waiting.files.length > 0 && ` · ${waiting.files.length === 1 ? 'קובץ אחד' : `${waiting.files.length} קבצים`}`}
            </p>
          )}
        </div>
        <div className="blk__actions">
          <button type="button" className="btn btn--primary btn--sm" disabled={busy !== null} onClick={onApprove} title="המשימה תיסגר ולא תעכב את השלב הבא">
            {busy === hold.id ? <span className="spinner" /> : <Icon name="check" size={15} />} אישור המשימה
          </button>
          {waiting && (
            <button type="button" className="btn btn--outline btn--sm" disabled={busy !== null} onClick={() => setReturning((r) => !r)} aria-expanded={returning}>
              <Icon name="arrowUp" size={15} /> החזרה לתיקון
            </button>
          )}
          <button type="button" className="btn btn--ghost btn--sm" onClick={() => setView((v) => !v)} aria-expanded={view}>
            <Icon name={view ? 'chevronUp' : 'eye'} size={15} /> {view ? 'סגירה' : 'צפייה'}
          </button>
        </div>
      </div>
      {returning && <ReturnForm onCancel={() => setReturning(false)} onSend={async (note) => { await onReturn(note); setReturning(false) }} />}
      {view && (
        <div className="blk__preview">
          {hold.description && <p className="blk__text">{hold.description}</p>}
          {latest ? (
            <>
              <h3>
                ההגשה האחרונה ({latest.number}) · {formatDateTime(latest.at)}
              </h3>
              {latest.note && <p className="blk__text">{latest.note}</p>}
              <FileRows files={latest.files} />
            </>
          ) : (
            <p className="adm-muted">עוד אין הגשה.</p>
          )}
          <a href="#follow" className="blk__more">
            לכל משימות ההמשך <Icon name="chevronLeft" size={14} />
          </a>
        </div>
      )}
    </li>
  )
}

/** A short note to the customer: what to fix. */
function ReturnForm({ onSend, onCancel }: { onSend: (note: string) => Promise<void>; onCancel: () => void }) {
  const [note, setNote] = useState('')
  const [sending, setSending] = useState(false)
  const id = useId()
  return (
    <form
      className="blk__return"
      onSubmit={(e) => {
        e.preventDefault()
        if (!note.trim()) return
        setSending(true)
        void onSend(note.trim()).finally(() => setSending(false))
      }}
    >
      <label className="visually-hidden" htmlFor={id}>
        מה לתקן
      </label>
      <AutoTextarea id={id} className="textarea" rows={3} maxLength={4000} value={note} onChange={(e) => setNote(e.target.value)} placeholder="כתבו ללקוח מה לתקן" required />
      <div className="blk__return-actions">
        <button type="submit" className="btn btn--primary btn--sm" disabled={sending || !note.trim()}>
          {sending ? <span className="spinner" /> : <Icon name="send" size={15} />} שליחה ללקוח
        </button>
        <button type="button" className="btn btn--ghost btn--sm" onClick={onCancel}>
          ביטול
        </button>
      </div>
    </form>
  )
}

/** The work in short: the AI's summary, the answers and the files, with a link to the full check. */
function WorkPreview({ workId }: { workId: string }) {
  const [work, setWork] = useState<WorkDetail | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    api<{ work: WorkDetail }>(`/admin/works/${workId}`)
      .then((res) => setWork(res.work))
      .catch((err) => setError(errorMessage(err)))
  }, [workId])

  if (error) return <p className="alert alert--error blk__preview">{error}</p>
  if (!work) {
    return (
      <div className="blk__preview">
        <span className="spinner" />
      </div>
    )
  }
  const summary = work.summary
  return (
    <div className="blk__preview">
      {summary && (summary.snapshot || summary.why) && (
        <div className="blk__summary">
          {summary.snapshot && <p>{summary.snapshot}</p>}
          {!summary.decided && (
            <p>
              <b>ההמלצה: {RECOMMEND[summary.recommend]}.</b> {summary.why}
            </p>
          )}
          {summary.open.length > 0 && (
            <>
              <h3>מה עוד פתוח</h3>
              <ul>
                {summary.open.slice(0, 5).map((item, i) => (
                  <li key={i}>
                    {item.text}
                    {item.note && <small> · {item.note}</small>}
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}
      {work.text && (
        <>
          <h3>התשובות של הלקוח</h3>
          <div className="blk__text blk__text--scroll">{work.text}</div>
        </>
      )}
      <FileRows files={work.files.map((s) => ({ id: s.id, fileName: s.fileName, size: s.size, at: s.createdAt, downloadUrl: s.downloadUrl }))} />
      <Link to={`/admin/works?work=${work.id}`} className="blk__more">
        לבדיקה המלאה <Icon name="chevronLeft" size={14} />
      </Link>
    </div>
  )
}

function FileRows({ files }: { files: Pick<FollowFile, 'id' | 'fileName' | 'size' | 'at' | 'downloadUrl'>[] }) {
  if (files.length === 0) return null
  return (
    <ul className="adm-subs">
      {files.map((f) => (
        <li key={f.id} className="adm-subs__item">
          <FileBadge fileName={f.fileName} />
          <span className="adm-subs__text">
            <bdi>{f.fileName}</bdi>
            <small>
              {formatDateTime(f.at)} · <span className="ltr">{formatBytes(f.size)}</span>
            </small>
          </span>
          {f.downloadUrl && (
            <a className="btn btn--sm" href={f.downloadUrl}>
              <Icon name="download" size={15} /> הורדה
            </a>
          )}
        </li>
      ))}
    </ul>
  )
}
