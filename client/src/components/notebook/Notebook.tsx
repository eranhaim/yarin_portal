import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Link } from 'react-router'
import { api, errorMessage } from '../../lib/api'
import { formatDate } from '../../lib/format'
import type { HistoryKind, Notebook as NotebookData, NotebookEntry, NotebookFeedback, NotebookHistory, NotebookLesson, NotebookMeeting, NotebookNote, NotebookSource } from '../../lib/types'
import { Icon, type IconName } from '../Icon'
import { LongText } from '../LongText'
import './notebook.css'

// "מחברת למידה אישית" (PDF task 14): what the customer learned in their own words (insights and lesson summaries),
// the feedback they got from the examiner, Yarin and Oran and the coaches, the meeting summaries, and on top the
// points to keep practicing. The customer writes in it; the team reads the same notebook on the customer page.
// Items from before the portal that the team imported and shared (task 70) come in as "מהתיק הקודם".

type Props = {
  /** "/me/notebook" or "/admin/customers/<id>/notebook". */
  path: string
  viewer: 'customer' | 'team'
  sourceLink: (source: NotebookSource) => string | null
  /** Open the form on the summary of this lesson (from "?lesson=" on the lesson page). */
  initialLesson?: string | null
}

type Filter = 'all' | 'mine' | 'coach' | 'feedback' | 'meetings'
const PAGE = 15

const isMine = (e: NotebookEntry): e is NotebookNote => e.kind === 'insight' || e.kind === 'summary'
/** An answer of an AI coach that the customer saved from the chat (PDF task 20). */
const isCoachNote = (e: NotebookEntry): e is NotebookNote => e.kind === 'coach'
const isNote = (e: NotebookEntry): e is NotebookNote => isMine(e) || isCoachNote(e)
const isFeedback = (e: NotebookEntry) => e.kind === 'feedback' || (e.kind === 'history' && e.type === 'feedback')
const isMeeting = (e: NotebookEntry) => e.kind === 'meeting' || (e.kind === 'history' && e.type === 'meeting')
const lessonSource = (lesson: { id: string; chapterId: string }): NotebookSource => ({ kind: 'lesson', id: lesson.id, chapterId: lesson.chapterId, workId: null })

function To({ href, children }: { href: string | null; children: ReactNode }) {
  if (!href) return <>{children}</>
  return href.startsWith('#') ? <a href={href}>{children}</a> : <Link to={href}>{children}</Link>
}

export function Notebook({ path, viewer, sourceLink, initialLesson = null }: Props) {
  const [data, setData] = useState<NotebookData | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [version, setVersion] = useState(0)
  const [filter, setFilter] = useState<Filter>('all')
  const [shown, setShown] = useState(PAGE)
  const team = viewer === 'team'
  const reload = () => setVersion((v) => v + 1)

  useEffect(() => {
    let live = true
    api<NotebookData>(path)
      .then((d) => {
        if (!live) return
        setData(d)
        setError(null)
      })
      .catch((err: unknown) => live && setError(errorMessage(err)))
    return () => {
      live = false
    }
  }, [path, version])

  const counts = useMemo(() => {
    const entries = data?.entries ?? []
    return {
      all: entries.length,
      mine: entries.filter(isMine).length,
      coach: entries.filter(isCoachNote).length,
      feedback: entries.filter(isFeedback).length,
      meetings: entries.filter(isMeeting).length,
    }
  }, [data])

  if (error && !data) return <p className="alert alert--error">{error}</p>
  if (!data) {
    return (
      <div className="nb__loading">
        <span className="spinner" />
      </div>
    )
  }

  const entries = data.entries.filter(
    (e) => filter === 'all' || (filter === 'mine' ? isMine(e) : filter === 'coach' ? isCoachNote(e) : filter === 'feedback' ? isFeedback(e) : isMeeting(e)),
  )
  const filters: { key: Filter; label: string }[] = [
    { key: 'all', label: 'הכל' },
    { key: 'mine', label: team ? 'מה שהלקוח כתב' : 'מה שכתבתי' },
    ...(counts.coach > 0 || filter === 'coach' ? [{ key: 'coach' as const, label: 'מהמאמנים' }] : []),
    { key: 'feedback', label: 'משוב' },
    { key: 'meetings', label: 'פגישות' },
  ]

  return (
    <div className="nb">
      <Practice data={data} team={team} sourceLink={sourceLink} />
      {!team && <Composer path={path} lessons={data.lessons} notes={data.entries.filter(isMine)} initialLesson={initialLesson} onSaved={reload} />}

      <section className="nb__feed" aria-label="הרשומות במחברת">
        <div className="nb__filters" role="group" aria-label="מה להציג">
          {filters.map((f) => (
            <button
              key={f.key}
              type="button"
              aria-pressed={filter === f.key}
              className={filter === f.key ? 'is-active' : ''}
              onClick={() => {
                setFilter(f.key)
                setShown(PAGE)
              }}
            >
              {f.label} <span className="ltr">{counts[f.key]}</span>
            </button>
          ))}
        </div>
        {entries.length === 0 ? (
          <p className="nb__empty">
            {filter === 'all'
              ? team
                ? 'הלקוח עוד לא כתב במחברת, ועוד אין משוב על העבודות שלו.'
                : 'המחברת עוד ריקה. כתבו תובנה ראשונה, או סכמו שיעור שסיימתם.'
              : filter === 'coach'
                ? 'עוד אין תשובות שמורות מהמאמנים. בשיחה עם מאמן, לחצו „שמירה במחברת” מתחת לתשובה.'
                : filter === 'mine'
                ? team
                  ? 'הלקוח עוד לא כתב תובנות או סיכומים.'
                  : 'עוד לא כתבתם כאן. מה הדבר אחד שלקחתם מהשיעור האחרון?'
                : filter === 'feedback'
                  ? 'עוד אין משוב. הוא יגיע לכאן לבד, אחרי בדיקה של עבודה או תרגול עם מאמן.'
                  : 'עוד אין סיכומי פגישות.'}
          </p>
        ) : (
          <ol className="nb__entries">
            {entries.slice(0, shown).map((e) => (
              <li key={`${e.kind}:${e.id}`}>
                {isNote(e) ? (
                  <NoteCard note={e} path={path} team={team} sourceLink={sourceLink} onChanged={reload} />
                ) : e.kind === 'feedback' ? (
                  <FeedbackCard item={e} sourceLink={sourceLink} />
                ) : e.kind === 'history' ? (
                  <HistoryCard item={e} />
                ) : (
                  <MeetingCard item={e} />
                )}
              </li>
            ))}
          </ol>
        )}
        {entries.length > shown && (
          <button type="button" className="btn btn--ghost btn--sm nb__more" onClick={() => setShown((n) => n + PAGE)}>
            עוד רשומות ({entries.length - shown})
          </button>
        )}
      </section>
    </div>
  )
}

// ---------- "להמשיך לתרגל" ----------

const FROM_ICON: Record<NotebookFeedback['from'], IconName> = { examiner: 'sparkles', team: 'chat', coach: 'target' }

const PRACTICE_FIRST = 3

function Practice({ data, team, sourceLink }: { data: NotebookData; team: boolean; sourceLink: Props['sourceLink'] }) {
  const [all, setAll] = useState(false)
  const items = all ? data.practice : data.practice.slice(0, PRACTICE_FIRST)
  const hidden = data.practice.length - PRACTICE_FIRST
  return (
    <section className="nb__practice" aria-labelledby="nb-practice">
      <header>
        <h3 id="nb-practice">
          <Icon name="target" size={18} /> להמשיך לתרגל
        </h3>
        <p>{team ? 'הנקודות לשיפור מהמשוב האחרון של הלקוח.' : 'הנקודות לשיפור מהמשוב האחרון שקיבלתם. בחרו אחת ותרגלו אותה השבוע.'}</p>
      </header>
      {data.practice.length === 0 ? (
        <p className="nb__practice-empty">
          {team ? 'עוד אין נקודות לשיפור.' : 'עוד אין נקודות לשיפור. אחרי בדיקה של עבודה או תרגול עם מאמן, הן יופיעו כאן לבד.'}
        </p>
      ) : (
        <ul>
          {items.map((p) => (
            <li key={p.text}>
              <Icon name={FROM_ICON[p.from]} size={15} />
              <div>
                <span>{p.text}</span>
                <small>
                  <To href={sourceLink(p.source)}>
                    {p.by} · {p.title}
                  </To>
                </small>
              </div>
            </li>
          ))}
        </ul>
      )}
      {hidden > 0 && (
        <button type="button" className="nb__toggle" aria-expanded={all} onClick={() => setAll((v) => !v)}>
          <Icon name={all ? 'chevronUp' : 'chevronDown'} size={14} /> {all ? 'פחות נקודות' : `עוד ${hidden} נקודות`}
        </button>
      )}
    </section>
  )
}

// ---------- Writing ----------

type ComposerProps = { path: string; lessons: NotebookLesson[]; notes: NotebookNote[]; initialLesson: string | null; onSaved: () => void }

function Composer({ path, lessons, notes, initialLesson, onSaved }: ComposerProps) {
  const known = initialLesson && lessons.some((l) => l.id === initialLesson) ? initialLesson : null
  const summaryOf = (taskId: string) => notes.find((n) => n.kind === 'summary' && n.taskId === taskId)?.text ?? ''
  const [kind, setKind] = useState<'insight' | 'summary'>(known ? 'summary' : 'insight')
  const [lesson, setLesson] = useState(known ?? '')
  const [text, setText] = useState(() => (known ? summaryOf(known) : ''))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  const ref = useRef<HTMLFormElement>(null)

  useEffect(() => {
    if (known) ref.current?.scrollIntoView({ block: 'center' })
  }, [known])

  const editing = kind === 'summary' && lesson !== '' && notes.some((n) => n.kind === 'summary' && n.taskId === lesson)
  const textLabel = kind === 'summary' ? (editing ? 'הסיכום שלכם (אפשר לעדכן)' : 'הסיכום שלכם') : 'מה הבנתם?'
  const chapters = useMemo(() => {
    const map = new Map<string, { title: string; lessons: NotebookLesson[] }>()
    for (const l of lessons) {
      const group = map.get(l.chapterId) ?? { title: l.chapterTitle, lessons: [] }
      group.lessons.push(l)
      map.set(l.chapterId, group)
    }
    return [...map.values()]
  }, [lessons])

  const pickKind = (next: 'insight' | 'summary') => {
    setKind(next)
    setError(null)
    if (next === 'summary' && lesson && !text.trim()) setText(summaryOf(lesson))
  }
  const pickLesson = (next: string) => {
    setLesson(next)
    setError(null)
    // A lesson that already has a summary: open it for editing.
    if (kind === 'summary') setText(next ? summaryOf(next) : '')
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (kind === 'summary' && !lesson) {
      setError('בחרו את השיעור שאתם מסכמים')
      return
    }
    setBusy(true)
    setError(null)
    try {
      await api(path, { body: { kind, text, taskId: lesson || null } })
      setText('')
      if (kind === 'insight') setLesson('')
      setSaved(true)
      window.setTimeout(() => setSaved(false), 2500)
      onSaved()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form ref={ref} className="nb__compose" onSubmit={(e) => void submit(e)}>
      <div className="nb__kinds" role="radiogroup" aria-label="מה כותבים">
        <button type="button" role="radio" aria-checked={kind === 'insight'} onClick={() => pickKind('insight')}>
          <Icon name="bulb" size={15} /> תובנה
        </button>
        <button type="button" role="radio" aria-checked={kind === 'summary'} onClick={() => pickKind('summary')}>
          <Icon name="edit" size={15} /> סיכום שיעור
        </button>
      </div>
      <label className="field">
        <span className="field__label">{kind === 'summary' ? 'השיעור' : 'השיעור (לא חובה)'}</span>
        <select className="select" value={lesson} disabled={busy} onChange={(e) => pickLesson(e.target.value)}>
          <option value="">{kind === 'summary' ? 'בחרו שיעור' : 'תובנה כללית'}</option>
          {chapters.map((c) => (
            <optgroup key={c.title} label={c.title}>
              {c.lessons.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.done ? '✓ ' : ''}
                  {l.title}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
      </label>
      <div className="field">
        <span className="field__label" id="nb-text-label">
          {textLabel}
        </span>
        <LongText
          label={textLabel}
          aria-labelledby="nb-text-label"
          rows={kind === 'summary' ? 5 : 3}
          maxLength={6000}
          required
          disabled={busy}
          value={text}
          placeholder={kind === 'summary' ? 'מה היה הרעיון המרכזי? מה תעשו אחרת בעסק בעקבותיו?' : 'משפט אחד שתרצו לזכור. למשל: אני לא מוריד מחיר, אני מוסיף ערך.'}
          onChange={setText}
        />
      </div>
      {error && <p className="field__error">{error}</p>}
      <div className="nb__compose-actions">
        <button type="submit" className="btn btn--primary btn--sm" disabled={busy || !text.trim()}>
          {busy ? 'שומרים…' : editing ? 'עדכון הסיכום' : 'שמירה במחברת'}
        </button>
        {saved && (
          <span className="nb__saved" role="status">
            <Icon name="check" size={15} /> נשמר במחברת
          </span>
        )}
      </div>
    </form>
  )
}

// ---------- The entries ----------

function NoteCard({ note, path, team, sourceLink, onChanged }: { note: NotebookNote; path: string; team: boolean; sourceLink: Props['sourceLink']; onChanged: () => void }) {
  const [editing, setEditing] = useState(false)
  const [text, setText] = useState(note.text)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const summary = note.kind === 'summary'
  const coach = note.kind === 'coach'
  const changed = new Date(note.updatedAt).getTime() - new Date(note.at).getTime() > 60_000

  const save = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await api(`${path}/${note.id}`, { method: 'PATCH', body: { text } })
      setEditing(false)
      onChanged()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }
  const remove = async () => {
    if (!window.confirm(summary ? 'למחוק את הסיכום של השיעור?' : coach ? 'למחוק את התשובה השמורה?' : 'למחוק את התובנה?')) return
    try {
      await api(`${path}/${note.id}`, { method: 'DELETE' })
      onChanged()
    } catch (err) {
      setError(errorMessage(err))
    }
  }

  return (
    <article className={`nb-card nb-card--${note.kind}`}>
      <header className="nb-card__head">
        <span className="nb-card__icon">
          <Icon name={summary ? 'edit' : coach ? 'target' : 'bulb'} size={17} />
        </span>
        <div className="nb-card__title">
          <b>{summary ? 'סיכום שיעור' : coach ? note.title || 'תשובה מהמאמן' : 'תובנה'}</b>
          <small>
            {coach && note.coachSessionId && (
              <>
                <To href={sourceLink({ kind: 'coach', id: note.coachSessionId })}>לשיחה המלאה</To> ·{' '}
              </>
            )}
            {note.lesson && (
              <>
                <To href={sourceLink(lessonSource(note.lesson))}>{note.lesson.title}</To> ·{' '}
              </>
            )}
            {formatDate(note.at)}
            {changed && ' (עודכן)'}
          </small>
        </div>
      </header>
      {editing ? (
        <form className="nb-card__edit" onSubmit={(e) => void save(e)}>
          <LongText
            label={summary ? 'עריכת הסיכום' : coach ? 'עריכת התשובה השמורה' : 'עריכת התובנה'}
            rows={coach ? 8 : 4}
            maxLength={coach ? 12000 : 6000}
            required
            autoFocus
            value={text}
            disabled={busy}
            onChange={setText}
          />
          <div className="nb__compose-actions">
            <button type="submit" className="btn btn--primary btn--sm" disabled={busy || !text.trim()}>
              שמירה
            </button>
            <button
              type="button"
              className="btn btn--ghost btn--sm"
              disabled={busy}
              onClick={() => {
                setEditing(false)
                setText(note.text)
              }}
            >
              ביטול
            </button>
          </div>
        </form>
      ) : (
        <p className="nb-card__text">{note.text}</p>
      )}
      {error && <p className="field__error">{error}</p>}
      {!team && !editing && (
        <div className="nb-card__actions">
          <button type="button" className="btn btn--ghost btn--sm" onClick={() => setEditing(true)}>
            <Icon name="edit" size={14} /> עריכה
          </button>
          <button type="button" className="btn btn--ghost btn--sm nb-card__delete" onClick={() => void remove()}>
            <Icon name="trash" size={14} /> מחיקה
          </button>
        </div>
      )}
    </article>
  )
}

const VERDICT = { approved: { label: 'אושר', tone: 'ok' }, returned: { label: 'הוחזר לתיקון', tone: 'warn' } } as const

// A long feedback opens short (the text in a few lines, the first two points); one tap shows all of it.
const isLong = (item: NotebookFeedback) => item.text.length > 260 || item.points.length > 2 || item.points.length + item.keep.length > 4

function FeedbackCard({ item, sourceLink }: { item: NotebookFeedback; sourceLink: Props['sourceLink'] }) {
  const head = item.from === 'examiner' ? 'המשוב של הבוחן' : item.from === 'team' ? `המשוב של ${item.by}` : `תרגול עם ${item.by}`
  const long = isLong(item)
  const [open, setOpen] = useState(false)
  const short = long && !open
  const points = short ? item.points.slice(0, 2) : item.points
  return (
    <article className={`nb-card nb-card--feedback is-${item.from}`}>
      <header className="nb-card__head">
        <span className="nb-card__icon">
          <Icon name={FROM_ICON[item.from]} size={17} />
        </span>
        <div className="nb-card__title">
          <b>{head}</b>
          <small>
            <To href={sourceLink(item.source)}>{item.title}</To>
            {item.at && <> · {formatDate(item.at)}</>}
          </small>
        </div>
        {item.verdict && <span className={`nb-chip is-${VERDICT[item.verdict].tone}`}>{VERDICT[item.verdict].label}</span>}
        {item.score !== null && <span className="nb-card__score ltr">{item.score}</span>}
      </header>
      {item.text && <p className={`nb-card__text${short ? ' is-clamped' : ''}`}>{item.text}</p>}
      {points.length > 0 && (
        <div className="nb-card__list">
          <small>מה לשפר</small>
          <ul>
            {points.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        </div>
      )}
      {item.keep.length > 0 && !short && (
        <div className="nb-card__list is-keep">
          <small>מה עבד טוב</small>
          <ul>
            {item.keep.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        </div>
      )}
      {item.next && (
        <div className="nb-card__list">
          <small>הצעד הבא</small>
          <p>{item.next}</p>
        </div>
      )}
      {long && (
        <button type="button" className="nb__toggle" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
          <Icon name={open ? 'chevronUp' : 'chevronDown'} size={14} /> {open ? 'פחות' : 'כל המשוב'}
        </button>
      )}
    </article>
  )
}

const HISTORY_LABEL: Record<HistoryKind, string> = {
  meeting: 'סיכום פגישה',
  feedback: 'משוב',
  decision: 'החלטה',
  progress: 'התקדמות',
  note: 'הערה',
}

/** An item from before the portal (task 70): what Yarin and Oran wrote then, as they wrote it. */
function HistoryCard({ item }: { item: NotebookHistory }) {
  const long = item.text.length > 420 || item.text.split('\n').length > 5
  const [open, setOpen] = useState(false)
  return (
    <article className="nb-card nb-card--history">
      <header className="nb-card__head">
        <span className="nb-card__icon">
          <Icon name="clock" size={17} />
        </span>
        <div className="nb-card__title">
          <b>{item.title}</b>
          <small>
            {HISTORY_LABEL[item.type]} · מהתיק הקודם{item.at ? ` · ${formatDate(item.at)}` : ''}
          </small>
        </div>
      </header>
      <p className={`nb-card__text${long && !open ? ' is-clamped' : ''}`}>{item.text}</p>
      {long && (
        <button type="button" className="nb__toggle" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
          <Icon name={open ? 'chevronUp' : 'chevronDown'} size={14} /> {open ? 'פחות' : 'הכל'}
        </button>
      )}
    </article>
  )
}

function MeetingCard({ item }: { item: NotebookMeeting }) {
  const parts: { label: string; text: string }[] = [
    { label: 'על מה עבדנו', text: item.workedOn },
    { label: 'מה החלטנו', text: item.decisions },
    { label: 'היעד', text: item.goal },
  ].filter((p) => p.text.trim())
  return (
    <article className="nb-card nb-card--meeting">
      <header className="nb-card__head">
        <span className="nb-card__icon">
          <Icon name="users" size={17} />
        </span>
        <div className="nb-card__title">
          <b>סיכום פגישה</b>
          <small>
            {item.title} · {formatDate(item.at)}
          </small>
        </div>
      </header>
      {parts.map((p) => (
        <div key={p.label} className="nb-card__list">
          <small>{p.label}</small>
          <p>{p.text}</p>
        </div>
      ))}
      {item.tasks.length > 0 && (
        <div className="nb-card__list">
          <small>המשימות מהפגישה</small>
          <ul>
            {item.tasks.map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ul>
        </div>
      )}
    </article>
  )
}
