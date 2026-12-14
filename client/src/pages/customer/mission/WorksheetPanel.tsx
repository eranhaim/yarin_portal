import { useEffect, useRef, useState } from 'react'
import { AutoTextarea } from '../../../components/AutoTextarea'
import { Icon } from '../../../components/Icon'
import { LongText } from '../../../components/LongText'
import { api, errorMessage } from '../../../lib/api'
import { enterToNext } from '../../../lib/fields'
import type { HumanComment, Worksheet, WorksheetAnswers, WorksheetField, WorksheetValue, WorksheetView, WorkResult } from '../../../lib/types'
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
}

type SaveState = 'idle' | 'saving' | 'saved' | 'error'

const clock = (d: Date) => d.toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit' })

export function WorksheetPanel({ taskId, worksheet, view, onView, onWork, examiner, comments = [], title }: Props) {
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
          renderField={(field) => <Field field={field} value={answers[field.id]} help={help[field.id]} onChange={(v) => change(field.id, v)} />}
        />
      ) : (
        worksheet.sections.map((section, si) => (
          <fieldset key={section.id} className="worksheet__section" style={{ animationDelay: `${si * 80}ms` }}>
            <legend>
              <span>{si + 1}</span> {section.title}
            </legend>
            {section.description && <p className="worksheet__desc">{section.description}</p>}
            {section.fields.map((field) => {
              const notes = comments.filter((c) => c.fieldId === field.id)
              const input = <Field key={field.id} field={field} value={answers[field.id]} help={help[field.id]} onChange={(v) => change(field.id, v)} />
              if (notes.length === 0) return input
              return (
                <div key={field.id} className="worksheet__commented">
                  {input}
                  <HumanComments comments={notes} labels={false} />
                </div>
              )
            })}
          </fieldset>
        ))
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
        <button type="button" className="btn btn--game" onClick={() => void submit()} disabled={busy}>
          {busy ? <span className="spinner" /> : <Icon name="check" size={18} />}
          {view.submittedAt ? 'הגשת גרסה חדשה' : examiner ? 'הגשה, ומשם לבדיקה' : 'הגשה'}
        </button>
      </footer>
    </section>
  )
}

/** One question: its label, the explanation from the lesson, the customer's earlier answers that fit it, and the answer. */
function Field({ field, value, onChange, help }: { field: WorksheetField; value: WorksheetValue | undefined; onChange: (v: WorksheetValue) => void; help?: FieldHelp }) {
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
        <div className="field worksheet__field">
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
        <div className="field worksheet__field">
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
        <div className="field worksheet__field">
          {head}
          <LongText id={id} label={field.label} rows={4} value={typeof value === 'string' ? value : ''} onChange={onChange} />
        </div>
      )
    case 'choice':
      return (
        <div className="field worksheet__field" role="radiogroup" aria-label={field.label}>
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
        <div className="field worksheet__field">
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
        <div className="field worksheet__field">
          {head}
          <ListRows field={field} value={value} min={minRows(field, help)} onChange={onChange} />
        </div>
      )
    case 'table':
      return (
        <div className="field worksheet__field">
          {head}
          <TableRows field={field} value={value} min={minRows(field, help)} onChange={onChange} />
        </div>
      )
  }
}
