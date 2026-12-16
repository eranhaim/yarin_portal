import { useEffect, useRef, useState, type RefObject } from 'react'
import { AutoTextarea } from '../../../components/AutoTextarea'
import { Icon } from '../../../components/Icon'
import { LongText } from '../../../components/LongText'
import { TeamBadge } from '../../../components/TeamBadge'
import { api, errorMessage } from '../../../lib/api'
import { enterToNext } from '../../../lib/fields'
import type { HumanComment, ReviewPoint, Worksheet, WorksheetAnswers, WorksheetField, WorksheetValue, WorksheetView, WorkResult } from '../../../lib/types'
import { HumanComments } from './HumanComments'
import { FieldGuide } from './worksheet/FieldGuide'
import { FieldSources } from './worksheet/FieldSources'
import { countFilled, minRows, useWorksheetHelp, type FieldHelp } from './worksheet/help'
import { ReadDoc } from './worksheet/ReadDoc'
import { ListRows, TableRows } from './worksheet/Rows'
import './worksheet/worksheet.css'

// The in-app work screen ("מסך עבודה"): the Word worksheet as a form. Answers save automatically.

type Props = {
  taskId: string
  worksheet: Worksheet
  view: WorksheetView
  onView: (view: WorksheetView) => void
  /** The work was handed in (a new version). */
  onWork: (result: WorkResult) => void
  /** Whether an AI check follows. */
  examiner: boolean
  /** The comments of Yarin and Oren's check, shown next to their answers. */
  comments?: HumanComment[]
  /** The name of the lesson: the title of the document in read mode. */
  title?: string
  /** The examiner's open points, shown next to their answers. */
  advice?: ReviewPoint[]
  /** The answers (field ids) that were approved and did not change since: they show "אושר". */
  approved?: string[]
  /** The answer to open the screen on (a field id): the customer came from a point of the feedback. */
  target?: string | null
  /** Filled with a function that saves at once what waits for the timer (before something else writes the answers). */
  saveNow?: RefObject<(() => Promise<void>) | null>
}

type SaveState = 'idle' | 'saving' | 'saved' | 'error'

const clock = (d: Date) => d.toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit' })

export function WorksheetPanel({ taskId, worksheet, view, onView, onWork, examiner, comments = [], title, advice = [], approved = [], saveNow, target = null }: Props) {
  // The explanations, the minimums and the customer's earlier answers that fit each question (empty until loaded).
  const help = useWorksheetHelp(taskId)
  const [answers, setAnswers] = useState<WorksheetAnswers>(view.answers)
  const [save, setSave] = useState<SaveState>('idle')
  const [savedAt, setSavedAt] = useState<Date | null>(null)
  /** Read mode: the answers as plain text, easy to read before an edit or a hand-in. */
  const [reading, setReading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const timer = useRef<number | null>(null)
  const latest = useRef(answers)
  // One part of the document in view at a time, not the whole document as a wall. The screen opens on the part
  // that the customer came for: the answer of a point, a part with a note, or the first part that is not full.
  const sections = worksheet.sections
  const [part, setPart] = useState(() => {
    const has = (test: (id: string) => boolean) => sections.findIndex((s) => s.fields.some((f) => test(f.id)))
    const noted = new Set([...advice.map((p) => p.fieldId), ...comments.map((c) => c.fieldId)])
    const empty = (id: string) => {
      const value = view.answers[id]
      return value === undefined || (Array.isArray(value) ? value.length === 0 : String(value).trim() === '')
    }
    const started = Object.keys(view.answers).length > 0
    const first = [target ? has((id) => id === target) : -1, has((id) => noted.has(id)), started ? has(empty) : -1].find((i) => i >= 0)
    return first ?? 0
  })
  const top = useRef<HTMLDivElement>(null)
  const goPart = (index: number) => {
    setPart(Math.max(0, Math.min(sections.length - 1, index)))
    window.requestAnimationFrame(() => top.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }))
  }
  const last = part >= sections.length - 1

  const persist = async (value: WorksheetAnswers, keepalive = false) => {
    setSave('saving')
    try {
      const res = await api<{ view: WorksheetView }>(`/me/tasks/${taskId}/worksheet`, { method: 'PUT', body: { answers: value }, keepalive })
      onView(res.view)
      setSave('saved')
      setSavedAt(new Date())
    } catch {
      setSave('error')
    }
  }

  /** Save now what waits for the timer (the screen closes, the tab hides). */
  const flush = (keepalive = false) => {
    if (!timer.current) return
    window.clearTimeout(timer.current)
    timer.current = null
    void persist(latest.current, keepalive)
  }

  // Save a moment after the last change, and right away when the page closes or the tab goes to the background
  // (a phone that locks, a switch to WhatsApp). keepalive lets the request finish after the page is gone.
  useEffect(() => {
    const hide = () => {
      if (document.visibilityState === 'hidden') flush(true)
    }
    const leave = () => flush(true)
    document.addEventListener('visibilitychange', hide)
    window.addEventListener('pagehide', leave)
    return () => {
      document.removeEventListener('visibilitychange', hide)
      window.removeEventListener('pagehide', leave)
      flush()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    if (!saveNow) return
    saveNow.current = async () => {
      if (!timer.current) return
      window.clearTimeout(timer.current)
      timer.current = null
      await persist(latest.current)
    }
    return () => {
      saveNow.current = null
    }
  })

  /** The document as a Word file, with the latest answers saved first. */
  const exportWord = async () => {
    if (timer.current) {
      window.clearTimeout(timer.current)
      timer.current = null
      await persist(latest.current)
    }
    window.location.assign(`/api/me/tasks/${taskId}/worksheet/docx`)
  }

  const change = (id: string, value: WorksheetValue) => {
    const next = { ...latest.current, [id]: value }
    latest.current = next
    setAnswers(next)
    setSave('idle')
    if (timer.current) window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => {
      timer.current = null
      void persist(next)
    }, 1200)
  }

  const submit = async () => {
    if (timer.current) window.clearTimeout(timer.current)
    timer.current = null
    setBusy(true)
    setError(null)
    try {
      const result = await api<WorkResult>(`/me/tasks/${taskId}/worksheet/submit`, { body: { answers: latest.current } })
      setSave('saved')
      window.scrollTo({ top: 0, behavior: 'smooth' })
      onWork(result)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  const filled = countFilled(worksheet, answers)

  return (
    <section className="panel worksheet">
      <header className="panel__head">
        <div>
          <h2>מסך העבודה</h2>
          {worksheet.intro && <p>{worksheet.intro}</p>}
        </div>
        <div className="worksheet__status">
          <span className={`worksheet__save worksheet__save--${save}`} aria-live="polite">
            {save === 'saving'
              ? 'שומרים…'
              : save === 'error'
                ? 'השמירה נכשלה'
                : savedAt
                  ? `נשמר ב-${clock(savedAt)}`
                  : 'נשמר אוטומטית'}
          </span>
          {save === 'error' && (
            <button type="button" className="worksheet__retry" onClick={() => void persist(latest.current)}>
              <Icon name="refresh" size={14} /> לנסות שוב
            </button>
          )}
          <span className="worksheet__count">
            {filled.done}/{filled.total} שדות
          </span>
        </div>
      </header>

      <div className="worksheet__modes" role="group" aria-label="איך להציג">
        <button type="button" aria-pressed={!reading} onClick={() => setReading(false)}>
          <Icon name="edit" size={15} /> עריכה
        </button>
        <button
          type="button"
          aria-pressed={reading}
          onClick={() => {
            flush()
            setReading(true)
          }}
        >
          <Icon name="eye" size={15} /> קריאה
        </button>
      </div>

      {reading ? (
        <ReadDoc
          title={title}
          worksheet={worksheet}
          answers={answers}
          onDone={() => flush()}
          onEditAll={() => setReading(false)}
          renderField={(field) => <Field taskId={taskId} field={field} value={answers[field.id]} help={help[field.id]} onChange={(v) => change(field.id, v)} />}
        />
      ) : (
        <>
          <div ref={top} className="ws-parts__top" />
          {sections.length > 1 && (
            <nav className="ws-parts" aria-label="חלקי המסמך">
              {sections.map((section, si) => {
                const noted = section.fields.some((f) => advice.some((p) => p.fieldId === f.id) || comments.some((c) => c.fieldId === f.id))
                return (
                  <button key={section.id} type="button" className={`ws-parts__step${si === part ? ' is-open' : ''}${noted ? ' is-noted' : ''}`} aria-current={si === part ? 'step' : undefined} aria-label={`חלק ${si + 1}: ${section.title}${noted ? ', יש הערה' : ''}`} onClick={() => setPart(si)}>
                    {si + 1}
                  </button>
                )
              })}
              <small>
                חלק {part + 1} מתוך {sections.length}
              </small>
            </nav>
          )}
          {sections.slice(part, part + 1).map((section) => (
            <fieldset key={section.id} className="worksheet__section">
              <legend>
                <span>{part + 1}</span> {section.title}
              </legend>
              {section.description && <p className="worksheet__desc">{section.description}</p>}
              {section.fields.map((field) => {
                const notes = comments.filter((c) => c.fieldId === field.id)
                const points = advice.filter((p) => p.fieldId === field.id)
                // "Approved" holds for the answer as it was saved: it goes away while the customer rewrites it.
                const ok = approved.includes(field.id) && points.length === 0 && JSON.stringify(answers[field.id]) === JSON.stringify(view.answers[field.id])
                const input = <Field key={field.id} taskId={taskId} field={field} value={answers[field.id]} help={help[field.id]} approved={ok} onChange={(v) => change(field.id, v)} />
                if (notes.length === 0 && points.length === 0) return input
                return (
                  <div key={field.id} className="worksheet__commented">
                    {input}
                    <HumanComments comments={notes} labels={false} />
                    {points.map((p) => (
                      <div key={p.id} className={`ws-advice is-${p.level}`}>
                        <b>{p.level === 'must' ? 'תיקון מהותי' : 'המלצה, לא חובה'}</b>
                        {p.missing && <p>{p.missing}</p>}
                        {p.now && (
                          <p>
                            <b>מה לעשות עכשיו: </b>
                            {p.now}
                          </p>
                        )}
                      </div>
                  ))}
                </div>
              )
            })}
          </fieldset>
          ))}
          {sections.length > 1 && (
            <div className="ws-parts__nav">
              {part > 0 && (
                <button type="button" className="btn btn--ghost-light" onClick={() => goPart(part - 1)}>
                  <Icon name="chevronRight" size={17} /> הקודם
                </button>
              )}
              {!last && (
                <button type="button" className="btn btn--game" onClick={() => goPart(part + 1)}>
                  לחלק הבא <Icon name="chevronLeft" size={17} />
                </button>
              )}
            </div>
          )}
        </>
      )}

      {error && (
        <div className="alert alert--error" role="alert">
          <Icon name="alert" size={18} /> {error}
        </div>
      )}

      <footer className="worksheet__footer">
        <button type="button" className="btn btn--sm btn--ghost-light worksheet__export" onClick={() => void exportWord()}>
          <Icon name="download" size={15} /> הורדה כקובץ Word
        </button>
        {view.attempts.length > 0 && <span className="worksheet__submitted">הגשתם גרסה {view.attempts.length}. אפשר לשפר ולהגיש שוב.</span>}
        <button type="button" className={`btn ${reading || last ? 'btn--game' : 'btn--ghost-light'}`} onClick={() => void submit()} disabled={busy}>
          {busy ? <span className="spinner" /> : <Icon name="check" size={18} />}
          {view.submittedAt ? 'הגשת גרסה חדשה' : examiner ? 'הגשה, ומשם לבדיקה' : 'הגשה'}
        </button>
      </footer>
    </section>
  )
}

/** One question: its label, the explanation from the lesson, the customer's earlier answers that fit it, and the answer. */
function Field({ taskId, field, value, onChange, help, approved = false }: { taskId: string; field: WorksheetField; value: WorksheetValue | undefined; onChange: (v: WorksheetValue) => void; help?: FieldHelp; approved?: boolean }) {
  const [explain, setExplain] = useState(false)
  const id = `ws-${field.id}`
  const guide = help?.guide ?? null
  const head = (
    <>
      <div className="wsx-head">
        <label className="field__label" htmlFor={id}>
          {field.label}
          {field.help && <small className="worksheet__help">{field.help}</small>}
        </label>
        <TeamBadge k={`ws:${taskId}:${field.id}`} />
        {approved && (
          <span className="ws-ok" title="התשובה אושרה. אין צורך להגיש אותה שוב.">
            <Icon name="check" size={13} /> אושר
          </span>
        )}
        {guide && (
          <button type="button" className="wsx-explain" aria-expanded={explain} aria-controls={`${id}-guide`} onClick={() => setExplain((v) => !v)}>
            <Icon name="bulb" size={14} /> {explain ? 'סגירת ההסבר' : 'הסבר מהשיעור'}
          </button>
        )}
      </div>
      {guide && explain && <FieldGuide id={`${id}-guide`} guide={guide} />}
      {help && <FieldSources field={field} help={help} value={value} onChange={onChange} />}
    </>
  )

  switch (field.type) {
    case 'short':
      // One line that wraps: a "short" answer that runs long stays in view. Enter moves to the next field.
      return (
        <div data-field={field.id} className="field worksheet__field">
          {head}
          <AutoTextarea
            id={id}
            className="textarea worksheet__short"
            rows={1}
            autoComplete="off"
            enterKeyHint="next"
            value={value === undefined ? '' : String(value)}
            onChange={(e) => onChange(e.target.value)}
            onKeyDown={(e) => enterToNext(e, '.worksheet')}
          />
        </div>
      )
    case 'number':
      return (
        <div data-field={field.id} className="field worksheet__field">
          {head}
          <input
            id={id}
            className="input"
            type="number"
            inputMode="decimal"
            autoComplete="off"
            enterKeyHint="next"
            value={value === undefined ? '' : String(value)}
            onChange={(e) => onChange(e.target.value)}
            onKeyDown={(e) => enterToNext(e, '.worksheet')}
          />
        </div>
      )
    case 'long':
      return (
        <div data-field={field.id} className="field worksheet__field">
          {head}
          <LongText id={id} label={field.label} rows={4} value={typeof value === 'string' ? value : ''} onChange={onChange} />
        </div>
      )
    case 'choice':
      return (
        <div data-field={field.id} className="field worksheet__field" role="radiogroup" aria-label={field.label}>
          {head}
          <div className="worksheet__choices">
            {field.options.map((option) => (
              <button key={option} type="button" role="radio" aria-checked={value === option} className="worksheet__choice" onClick={() => onChange(option)}>
                {option}
              </button>
            ))}
          </div>
        </div>
      )
    case 'checklist': {
      const selected = Array.isArray(value) ? (value as string[]) : []
      return (
        <div data-field={field.id} className="field worksheet__field">
          {head}
          <div className="worksheet__choices">
            {field.options.map((option) => {
              const on = selected.includes(option)
              return (
                <button
                  key={option}
                  type="button"
                  aria-pressed={on}
                  className="worksheet__choice"
                  onClick={() => onChange(on ? selected.filter((o) => o !== option) : [...selected, option])}
                >
                  {on && <Icon name="check" size={14} />} {option}
                </button>
              )
            })}
          </div>
        </div>
      )
    }
    case 'list':
      return (
        <div data-field={field.id} className="field worksheet__field">
          {head}
          <ListRows field={field} value={value} min={minRows(field, help)} onChange={onChange} />
        </div>
      )
    case 'table':
      return (
        <div data-field={field.id} className="field worksheet__field">
          {head}
          <TableRows field={field} value={value} min={minRows(field, help)} onChange={onChange} />
        </div>
      )
  }
}
