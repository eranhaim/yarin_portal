import { useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router'
import { AutoTextarea } from '../../components/AutoTextarea'
import { Icon } from '../../components/Icon'
import { RichText } from '../../components/RichText'
import { api, errorMessage } from '../../lib/api'
import { formatDate, formatDateTime, israelDay, israelInput } from '../../lib/format'
import { LEVELS, type TaskLevel } from '../../lib/tasks'
import type { AdiCustomerView, AdiMeeting, AdiOwner } from '../../lib/types'
import { BLOCK_REASON, WITH } from './adiParts'
import { MeetingDraftBox, type DraftFields } from './MeetingDraftBox'
import './workPlan.css'

// The meetings with Yarin and Oren in the customer's card: the next meeting, and a summary after each meeting
// (Yarin's six fields). Adi works from them: she follows the tasks, does not ask what a summary already answers,
// and prepares the participant the day before the next meeting.

type Props = { customerId: string; data: AdiCustomerView; onChange: () => Promise<void> }

export function AdiMeetings({ customerId, data, onChange }: Props) {
  const [editing, setEditing] = useState<AdiMeeting | 'new' | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const navigate = useNavigate()
  const thread = data.thread
  // The server sends only a meeting that did not pass yet.
  const upcoming = thread?.nextMeetingAt ?? null

  const run = async (key: string, task: () => Promise<unknown>) => {
    setBusy(key)
    setError(null)
    try {
      await task()
      await onChange()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(null)
    }
  }

  // A line of a summary opens as a full task (files, hand-ins, approve or return). It is made the first time
  // somebody opens it; the summary alone still gives the customer no new task.
  const openTask = (meetingId: string, taskId: string, followTaskId: string | null) => {
    if (followTaskId) {
      void navigate(`/admin/follow?task=${followTaskId}`)
      return
    }
    setBusy(`open-${taskId}`)
    setError(null)
    api<{ followTaskId: string }>(`/admin/adi/meetings/${meetingId}/tasks/${taskId}/open`, { method: 'POST' })
      .then((res) => void navigate(`/admin/follow?task=${res.followTaskId}`))
      .catch((err) => {
        setError(errorMessage(err))
        setBusy(null)
      })
  }

  return (
    <div className="adi-meetings">
      <div className="adi-meetings__head">
        <h3 className="adi-panel__sub">פגישות וסיכומים</h3>
        {editing === null && (
          <button type="button" className="btn btn--sm btn--primary" onClick={() => setEditing('new')}>
            <Icon name="plus" size={15} /> סיכום פגישה חדש
          </button>
        )}
      </div>

      <NextMeeting at={upcoming} who={thread?.nextMeetingWith || 'both'} url={thread?.nextMeetingUrl ?? ''} busy={busy !== null} onSave={(body) => run('next', () => api(`/admin/adi/customers/${customerId}`, { method: 'PATCH', body: { nextMeeting: body } }))} />

      {error && <div className="alert alert--error">{error}</div>}

      {editing !== null && (
        <MeetingForm
          customerId={customerId}
          meeting={editing === 'new' ? null : editing}
          onCancel={() => setEditing(null)}
          onSaved={async () => {
            setEditing(null)
            await onChange()
          }}
        />
      )}

      {data.meetings.length === 0 && editing === null ? (
        <p className="empty-note">עוד אין סיכומי פגישות. אחרי כל פגישה כתבו סיכום קצר: עדי עובדת לפיו ולא שואלת את הלקוח מה שכבר כתוב בו.</p>
      ) : (
        <ul className="adi-meetings__list">
          {data.meetings.map((m) => (
            <li key={m.id} className="adi-meeting">
              <header className="adi-meeting__head">
                <b>
                  פגישה עם {WITH[m.with]} · {formatDate(m.at)}
                </b>
                {m.by && <small>כתב/ה: {m.by}</small>}
                {m.shared === false && <span className="chip">רק לצוות</span>}
                {m.recordingUrl && /^https?:\/\//i.test(m.recordingUrl) && (
                  <a href={m.recordingUrl} target="_blank" rel="noopener noreferrer" className="adm-link-btn">
                    <Icon name="play" size={13} /> הקלטה
                  </a>
                )}
                <span className="adi-meeting__actions">
                  <button type="button" className="icon-btn" title="עריכה" aria-label="עריכת הסיכום" onClick={() => setEditing(m)} disabled={busy !== null}>
                    <Icon name="edit" size={15} />
                  </button>
                  <button
                    type="button"
                    className="icon-btn"
                    title="מחיקה"
                    aria-label="מחיקת הסיכום"
                    disabled={busy !== null}
                    onClick={() => window.confirm('למחוק את סיכום הפגישה?') && void run(`del-${m.id}`, () => api(`/admin/adi/meetings/${m.id}`, { method: 'DELETE' }))}
                  >
                    <Icon name="trash" size={15} />
                  </button>
                </span>
              </header>
              <dl className="adi-meeting__fields">
                {m.workedOn && <Field label="על מה עבדנו" text={m.workedOn} />}
                {m.decisions && <Field label="מה החלטנו" text={m.decisions} />}
                {m.problem && <Field label="הבעיה המרכזית" text={m.problem} />}
                {m.goal && <Field label="המטרה עד הפגישה הבאה" text={m.goal} />}
                {m.personal && <Field label="דגשים אישיים ומנטליים" text={m.personal} />}
              </dl>
              {m.tasks.length > 0 && (
                <div className="adi-meeting__tasks">
                  <b>המשימות שקיבל{m.due ? ` · עד ${formatDate(m.due)}` : ''}</b>
                  <ul>
                    {m.tasks.map((t) => (
                      <li key={t.id} className={t.doneAt ? 'is-done' : ''}>
                        <label className="toggle">
                          <input
                            type="checkbox"
                            checked={Boolean(t.doneAt)}
                            disabled={busy !== null}
                            onChange={(e) => void run(`task-${t.id}`, () => api(`/admin/adi/meetings/${m.id}/tasks/${t.id}`, { method: 'PATCH', body: { done: e.target.checked } }))}
                          />
                          <span>
                            {t.level ? <b className={`chip adm-level adm-level--${t.level}`}>P{t.level}</b> : null} {t.text}
                            {t.doneAt ? <small>בוצע {formatDate(t.doneAt)}</small> : t.checkedAt ? <small>עדי בדקה איתו {formatDate(t.checkedAt)}</small> : null}
                          </span>
                        </label>
                        {t.details && (
                          <details className="adi-task-details">
                            <summary>פירוט</summary>
                            <RichText text={t.details} />
                          </details>
                        )}
                        <button type="button" className="adm-link-btn" disabled={busy !== null} onClick={() => openTask(m.id, t.id, t.followTaskId ?? null)}>
                          <Icon name="clip" size={13} /> קבצים, הגשות ובדיקה
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function Field({ label, text }: { label: string; text: string }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{text}</dd>
    </div>
  )
}

/** The next meeting: Adi tells the participant its time when asked, and prepares them the day before. */
function NextMeeting({ at, who, url, busy, onSave }: { at: string | null; who: AdiOwner; url: string; busy: boolean; onSave: (body: { at: string; with: AdiOwner } | null) => Promise<void> }) {
  const [open, setOpen] = useState(false)
  const [value, setValue] = useState(israelInput(at))
  const [person, setPerson] = useState<AdiOwner>(who)

  if (!open) {
    return (
      <div className="adi-next">
        <Icon name="clock" size={16} />
        <span>{at ? `הפגישה הבאה: ${formatDateTime(at)} עם ${WITH[who]}` : 'לא נקבעה פגישה הבאה'}</span>
        {at && url && (
          <a className="adm-link-btn" href={url} target="_blank" rel="noreferrer">
            Google Meet
          </a>
        )}
        <button type="button" className="adm-link-btn" onClick={() => (setValue(israelInput(at)), setPerson(who), setOpen(true))} disabled={busy}>
          {at ? 'שינוי' : 'קביעה'}
        </button>
        {at && (
          <button type="button" className="adm-link-btn" onClick={() => void onSave(null)} disabled={busy}>
            ביטול
          </button>
        )}
      </div>
    )
  }
  return (
    <form
      className="adi-next adi-next--edit"
      onSubmit={(e) => {
        e.preventDefault()
        if (value) void onSave({ at: value, with: person }).then(() => setOpen(false))
      }}
    >
      <label className="field">
        <span className="field__label">מועד (שעון ישראל)</span>
        <input className="input ltr" type="datetime-local" value={value} onChange={(e) => setValue(e.target.value)} required />
      </label>
      <label className="field">
        <span className="field__label">עם</span>
        <select className="select" value={person} onChange={(e) => setPerson(e.target.value as AdiOwner)}>
          {(['yarin', 'oren', 'both'] as const).map((k) => (
            <option key={k} value={k}>
              {WITH[k]}
            </option>
          ))}
        </select>
      </label>
      <button type="submit" className="btn btn--sm btn--primary" disabled={busy || !value}>
        <Icon name="check" size={15} /> שמירה
      </button>
      <button type="button" className="btn btn--sm btn--ghost" onClick={() => setOpen(false)}>
        ביטול
      </button>
      <p className="adi-hint">יום לפני הפגישה עדי כותבת ללקוח הכנה אישית: מה עשה מאז הפגישה הקודמת, מה פתוח ומה להכין. לפגישה ביום ראשון ההכנה יוצאת ביום שישי בבוקר.</p>
    </form>
  )
}

const today = () => israelDay(new Date().toISOString())

type TaskDraft = { id?: string; text: string; details: string; level: TaskLevel | null }
const EMPTY_TASK: TaskDraft = { text: '', details: '', level: null }

/** A long or multi-line text becomes a short title (the first line) and the details (all of it). */
function splitTask(raw: string): TaskDraft {
  const text = raw.trim()
  const first = (text.split('\n').find((line) => line.trim()) ?? '').replace(/^\s*(\d{1,3}[.)]|[-•*])\s+/, '').trim()
  if (!text.includes('\n') && text.length <= 160) return { text, details: '', level: null }
  const title = first.length > 120 ? `${first.slice(0, 117).trimEnd()}…` : first
  return { text: title, details: text, level: null }
}

function MeetingForm({ customerId, meeting, onCancel, onSaved }: { customerId: string; meeting: AdiMeeting | null; onCancel: () => void; onSaved: () => Promise<void> }) {
  const [at, setAt] = useState(meeting ? israelDay(meeting.at) : today())
  const [person, setPerson] = useState<AdiOwner>(meeting?.with ?? 'yarin')
  const [workedOn, setWorkedOn] = useState(meeting?.workedOn ?? '')
  const [problem, setProblem] = useState(meeting?.problem ?? '')
  const [tasks, setTasks] = useState<TaskDraft[]>(meeting?.tasks.length ? meeting.tasks.map((t) => ({ id: t.id, text: t.text, details: t.details ?? '', level: t.level ?? null })) : [EMPTY_TASK])
  // The rows whose details are open (a row with details opens by itself).
  const [openRows, setOpenRows] = useState<Set<number>>(() => new Set())
  const setTask = (i: number, patch: Partial<TaskDraft>) => setTasks((list) => list.map((x, j) => (j === i ? { ...x, ...patch } : x)))
  const [due, setDue] = useState(meeting?.due ? israelDay(meeting.due) : '')
  const [goal, setGoal] = useState(meeting?.goal ?? '')
  const [personal, setPersonal] = useState(meeting?.personal ?? '')
  const [decisions, setDecisions] = useState(meeting?.decisions ?? '')
  const [recordingUrl, setRecordingUrl] = useState(meeting?.recordingUrl ?? '')
  const [shared, setShared] = useState(meeting?.shared ?? true)
  const [next, setNext] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // The AI draft (PDF task 48) fills the fields; the mentor reads, corrects and saves.
  const applyDraft = (d: DraftFields) => {
    const typed = [workedOn, problem, goal, personal, decisions, ...tasks.map((t) => t.text + t.details)].some((v) => v.trim())
    if (typed && !window.confirm('הטיוטה מוכנה. להחליף בה את מה שכבר כתוב בטופס?')) return
    setWorkedOn(d.workedOn)
    setDecisions(d.decisions)
    setProblem(d.problem)
    setTasks(d.tasks.length ? d.tasks.map((text) => splitTask(text)) : [EMPTY_TASK])
    if (d.due) setDue(d.due)
    setGoal(d.goal)
    setPersonal(d.personal)
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    const body = {
      at,
      with: person,
      workedOn,
      problem,
      tasks: tasks.map((t) => ({ ...t, text: t.text.trim(), details: t.details.trim() })).filter((t) => t.text),
      due,
      goal,
      personal,
      decisions,
      recordingUrl: recordingUrl.trim(),
      shared,
      ...(next ? { nextMeeting: { at: next, with: person } } : {}),
    }
    try {
      if (meeting) await api(`/admin/adi/meetings/${meeting.id}`, { method: 'PUT', body })
      else await api(`/admin/adi/customers/${customerId}/meetings`, { body })
      await onSaved()
    } catch (err) {
      setError(errorMessage(err))
      setBusy(false)
    }
  }

  return (
    <form className="adi-meeting-form" onSubmit={submit}>
      <h4>{meeting ? 'עריכת סיכום הפגישה' : 'סיכום פגישה'}</h4>
      <div className="adi-meeting-form__row">
        <label className="field">
          <span className="field__label">תאריך הפגישה</span>
          <input className="input ltr" type="date" value={at} onChange={(e) => setAt(e.target.value)} required />
        </label>
        <label className="field">
          <span className="field__label">עם</span>
          <select className="select" value={person} onChange={(e) => setPerson(e.target.value as AdiOwner)}>
            {(['yarin', 'oren', 'both'] as const).map((k) => (
              <option key={k} value={k}>
                {WITH[k]}
              </option>
            ))}
          </select>
        </label>
      </div>
      {!meeting && <MeetingDraftBox customerId={customerId} day={at} person={person} onDraft={applyDraft} />}
      <Text label="על מה עבדנו" value={workedOn} onChange={setWorkedOn} max={3000} />
      <Text label="מה החלטנו" value={decisions} onChange={setDecisions} max={2000} />
      <Text label="הבעיה המרכזית" hint="רק לכם ולעדי." value={problem} onChange={setProblem} max={2000} />
      <fieldset className="adi-meeting-form__tasks">
        <legend className="field__label">המשימות שקיבל</legend>
        <small className="adi-hint">כותרת קצרה לכל משימה. את ההסבר המלא (שורות, מספור, קישורים) כותבים ב„פירוט”, בלי הגבלת אורך. הלקוח רואה את הכותרת ופותח את הפירוט בלחיצה.</small>
        {tasks.map((t, i) => {
          const open = openRows.has(i) || t.details.length > 0
          return (
            <div key={t.id ?? `new-${i}`} className="adi-task-row">
              <div className="adi-meeting-form__task">
                <input
                  className="input"
                  value={t.text}
                  maxLength={400}
                  placeholder={`משימה ${i + 1}: כותרת קצרה`}
                  aria-label={`משימה ${i + 1}`}
                  onChange={(e) => setTask(i, { text: e.target.value })}
                  onPaste={(e) => {
                    // A long message pasted into the title: the first line is the title, all of it goes to the details.
                    const pasted = e.clipboardData.getData('text')
                    if (!t.text.trim() && (pasted.trim().includes('\n') || pasted.length > 160)) {
                      e.preventDefault()
                      const split = splitTask(pasted)
                      setTask(i, { text: split.text, details: split.details })
                    }
                  }}
                />
                <select className="select adi-task-row__level" value={t.level ?? ''} aria-label={`רמת החשיבות של משימה ${i + 1}`} onChange={(e) => setTask(i, { level: e.target.value === '' ? null : (Number(e.target.value) as TaskLevel) })}>
                  <option value="">רמה אוטומטית</option>
                  {LEVELS.map((l) => (
                    <option key={l.level} value={l.level} title={l.what}>
                      P{l.level} · {l.name}
                    </option>
                  ))}
                </select>
                <button type="button" className="icon-btn" title="הסרה" aria-label={`הסרת משימה ${i + 1}`} onClick={() => setTasks(tasks.length > 1 ? tasks.filter((_, j) => j !== i) : [EMPTY_TASK])}>
                  <Icon name="x" size={15} />
                </button>
              </div>
              {open ? (
                <AutoTextarea className="textarea" rows={3} value={t.details} placeholder="פירוט: מה בדיוק לעשות, לפי הסדר, ומה להגיש" aria-label={`הפירוט של משימה ${i + 1}`} onChange={(e) => setTask(i, { details: e.target.value })} />
              ) : (
                <button type="button" className="adm-link-btn" onClick={() => setOpenRows(new Set([...openRows, i]))}>
                  <Icon name="plus" size={13} /> פירוט
                </button>
              )}
            </div>
          )
        })}
        {tasks.length < 30 && (
          <button type="button" className="adm-link-btn" onClick={() => setTasks([...tasks, EMPTY_TASK])}>
            <Icon name="plus" size={14} /> עוד משימה
          </button>
        )}
      </fieldset>
      <div className="adi-meeting-form__row">
        <label className="field">
          <span className="field__label">תאריך יעד למשימות</span>
          <input className="input ltr" type="date" value={due} onChange={(e) => setDue(e.target.value)} />
        </label>
        <label className="field">
          <span className="field__label">
            הפגישה הבאה <small>(ריק = בלי שינוי)</small>
          </span>
          <input className="input ltr" type="datetime-local" value={next} onChange={(e) => setNext(e.target.value)} />
        </label>
      </div>
      <Text label="המטרה עד הפגישה הבאה" value={goal} onChange={setGoal} max={2000} />
      <Text label="דגשים אישיים ומנטליים" hint="עדי משתמשת בזה לטון ולעידוד, ולא מצטטת את זה ללקוח." value={personal} onChange={setPersonal} max={2000} />
      <label className="field">
        <span className="field__label">
          קישור להקלטה <small>(זום, דרייב או יוטיוב לא רשום)</small>
        </span>
        <input className="input ltr" type="url" value={recordingUrl} maxLength={500} placeholder="https://" onChange={(e) => setRecordingUrl(e.target.value)} />
      </label>
      <label className="toggle">
        <input type="checkbox" checked={shared} onChange={(e) => setShared(e.target.checked)} />
        <span>להציג ללקוח באזור „הליווי האישי שלי”</span>
      </label>
      <p className="adi-hint">
        {shared
          ? 'הלקוח רואה: על מה עבדנו, מה החלטנו, המטרה, המשימות וההקלטה. הבעיה המרכזית והדגשים האישיים נשארים רק לכם ולעדי. המשימות לא נפתחות ללקוח כמשימות המשך.'
          : 'הסיכום נשאר רק לכם ולעדי. המשימות לא נפתחות ללקוח כמשימות המשך.'}
      </p>
      {error && <div className="alert alert--error">{error}</div>}
      <div className="adi-meeting-form__actions">
        <button type="submit" className="btn btn--primary" disabled={busy}>
          {busy ? <span className="spinner" /> : <Icon name="check" size={16} />} שמירה
        </button>
        <button type="button" className="btn btn--ghost" onClick={onCancel} disabled={busy}>
          ביטול
        </button>
      </div>
      <p className="adi-hint">אם יש תאריך יעד והמשימות לא סומנו כבוצעו, יום אחרי התאריך עדי שואלת את הלקוח מה עצר אותו ועוזרת לפי הסיבה.</p>
    </form>
  )
}

function Text({ label, hint, value, onChange, max }: { label: string; hint?: string; value: string; onChange: (v: string) => void; max: number }) {
  return (
    <label className="field">
      <span className="field__label">
        {label} {hint && <small>{hint}</small>}
      </span>
      <AutoTextarea className="textarea" rows={2} value={value} maxLength={max} onChange={(e) => onChange(e.target.value)} />
    </label>
  )
}

/** Tasks that do not move, and why (what Adi found out in the conversation). */
export function AdiBlocks({ data, onResolve, busy }: { data: AdiCustomerView; onResolve: (id: string) => void; busy: boolean }) {
  const blocks = (data.thread?.blocks ?? []).filter((b) => !b.resolvedAt)
  return (
    <>
      <h3 className="adi-panel__sub">משימות שלא זזות</h3>
      {blocks.length === 0 ? (
        <p className="empty-note">אין.</p>
      ) : (
        <ul className="adi-list adi-list--items">
          {blocks
            .slice()
            .reverse()
            .map((b) => (
              <li key={b.id}>
                <span>
                  {b.task}
                  <small>
                    {BLOCK_REASON[b.reason]}
                    {b.detail ? `: ${b.detail}` : ''} · {formatDate(b.at)}
                  </small>
                </span>
                <button type="button" className="icon-btn" title="זז שוב" aria-label="המשימה זזה שוב" onClick={() => onResolve(b.id)} disabled={busy}>
                  <Icon name="check" size={15} />
                </button>
              </li>
            ))}
        </ul>
      )}
    </>
  )
}
