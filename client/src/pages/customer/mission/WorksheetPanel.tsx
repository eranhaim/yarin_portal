import { useEffect, useRef, useState } from 'react'
import { AutoTextarea } from '../../../components/AutoTextarea'
import { Icon } from '../../../components/Icon'
import { LongText } from '../../../components/LongText'
import { api, errorMessage } from '../../../lib/api'
import { enterToNext, textDir } from '../../../lib/fields'
import type { HumanComment, Worksheet, WorksheetAnswers, WorksheetField, WorksheetValue, WorksheetView, WorkResult } from '../../../lib/types'
import { HumanComments } from './HumanComments'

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
}

type SaveState = 'idle' | 'saving' | 'saved' | 'error'

const clock = (d: Date) => d.toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit' })

export function WorksheetPanel({ taskId, worksheet, view, onView, onWork, examiner, comments = [] }: Props) {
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
        <ReadView worksheet={worksheet} answers={answers} onEdit={() => setReading(false)} />
      ) : (
        worksheet.sections.map((section, si) => (
          <fieldset key={section.id} className="worksheet__section" style={{ animationDelay: `${si * 80}ms` }}>
            <legend>
              <span>{si + 1}</span> {section.title}
            </legend>
            {section.description && <p className="worksheet__desc">{section.description}</p>}
            {section.fields.map((field) => {
              const notes = comments.filter((c) => c.fieldId === field.id)
              const input = <Field key={field.id} field={field} value={answers[field.id]} onChange={(v) => change(field.id, v)} />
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

function hasValue(v: WorksheetValue | undefined): boolean {
  return Array.isArray(v)
    ? v.some((row) => (Array.isArray(row) ? row.some((c) => c.trim()) : String(row).trim()))
    : v !== undefined && String(v).trim() !== ''
}

function countFilled(ws: Worksheet, answers: WorksheetAnswers) {
  let total = 0
  let done = 0
  for (const section of ws.sections) {
    for (const field of section.fields) {
      total++
      if (hasValue(answers[field.id])) done++
    }
  }
  return { total, done }
}

/** The answers as a clean document: questions, answers, and each table row as a card. */
function ReadView({ worksheet, answers, onEdit }: { worksheet: Worksheet; answers: WorksheetAnswers; onEdit: () => void }) {
  return (
    <div className="worksheet__read">
      {worksheet.sections.map((section, si) => (
        <section key={section.id} className="worksheet__read-section">
          <h3>
            <span>{si + 1}</span> {section.title}
          </h3>
          {section.fields.map((field) => (
            <div key={field.id} className="worksheet__read-field">
              <h4>{field.label}</h4>
              <ReadAnswer field={field} value={answers[field.id]} onEdit={onEdit} />
            </div>
          ))}
        </section>
      ))}
    </div>
  )
}

function ReadAnswer({ field, value, onEdit }: { field: WorksheetField; value: WorksheetValue | undefined; onEdit: () => void }) {
  if (!hasValue(value)) {
    return (
      <button type="button" className="worksheet__read-empty" onClick={onEdit}>
        לא מולא עדיין · לעריכה
      </button>
    )
  }
  if (field.type === 'table' && Array.isArray(value)) {
    const rows = (value as string[][]).filter((row) => Array.isArray(row) && row.some((c) => String(c ?? '').trim()))
    return (
      <div className="worksheet__read-rows">
        {rows.map((row, r) => (
          <dl key={r} className="worksheet__read-row">
            {field.columns.map((col, c) =>
              String(row[c] ?? '').trim() ? (
                <div key={col}>
                  <dt>{col}</dt>
                  <dd dir={textDir(row[c])}>{row[c]}</dd>
                </div>
              ) : null,
            )}
          </dl>
        ))}
      </div>
    )
  }
  if (Array.isArray(value)) {
    const items = (value as string[]).map((v) => String(v ?? '').trim()).filter(Boolean)
    return field.type === 'list' ? (
      <ol className="worksheet__read-list">
        {items.map((item, i) => (
          <li key={i} dir={textDir(item)}>
            {item}
          </li>
        ))}
      </ol>
    ) : (
      <p className="worksheet__read-text">{items.join(' · ')}</p>
    )
  }
  return (
    <p className="worksheet__read-text" dir={textDir(String(value))}>
      {String(value)}
    </p>
  )
}

function Field({ field, value, onChange }: { field: WorksheetField; value: WorksheetValue | undefined; onChange: (v: WorksheetValue) => void }) {
  const label = (
    <span className="field__label">
      {field.label}
      {field.help && <small className="worksheet__help">{field.help}</small>}
    </span>
  )

  switch (field.type) {
    case 'short':
      // One line that wraps: a "short" answer that runs long stays in view. Enter moves to the next field.
      return (
        <label className="field worksheet__field">
          {label}
          <AutoTextarea
            className="textarea worksheet__short"
            rows={1}
            autoComplete="off"
            enterKeyHint="next"
            value={value === undefined ? '' : String(value)}
            onChange={(e) => onChange(e.target.value)}
            onKeyDown={(e) => enterToNext(e, '.worksheet')}
          />
        </label>
      )
    case 'number':
      return (
        <label className="field worksheet__field">
          {label}
          <input
            className="input"
            type="number"
            inputMode="decimal"
            autoComplete="off"
            enterKeyHint="next"
            value={value === undefined ? '' : String(value)}
            onChange={(e) => onChange(e.target.value)}
            onKeyDown={(e) => enterToNext(e, '.worksheet')}
          />
        </label>
      )
    case 'long':
      return (
        <div className="field worksheet__field">
          {label}
          <LongText label={field.label} rows={4} value={typeof value === 'string' ? value : ''} onChange={onChange} />
        </div>
      )
    case 'choice':
      return (
        <div className="field worksheet__field" role="radiogroup" aria-label={field.label}>
          {label}
          <div className="worksheet__choices">
            {field.options.map((option) => (
              <button
                key={option}
                type="button"
                role="radio"
                aria-checked={value === option}
                className="worksheet__choice"
                onClick={() => onChange(option)}
              >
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
          {label}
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
    case 'list': {
      const rows = Array.from({ length: field.rows }, (_, i) => (Array.isArray(value) ? String((value as string[])[i] ?? '') : ''))
      return (
        <div className="field worksheet__field">
          {label}
          <ol className="worksheet__list">
            {rows.map((row, i) => (
              <li key={i}>
                <LongText label={`${field.label} ${i + 1}`} rows={1} value={row} onChange={(text) => onChange(rows.map((r, j) => (j === i ? text : r)))} />
              </li>
            ))}
          </ol>
        </div>
      )
    }
    case 'table': {
      const grid = Array.from({ length: field.rows }, (_, r) =>
        field.columns.map((_, c) => (Array.isArray(value) && Array.isArray(value[r]) ? String((value as string[][])[r]![c] ?? '') : '')),
      )
      return (
        <div className="field worksheet__field">
          {label}
          <div className="worksheet__table-wrap">
            <table className="worksheet__table">
              <thead>
                <tr>
                  <th aria-label="שורה" />
                  {field.columns.map((col) => (
                    <th key={col} scope="col">
                      {col}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {grid.map((row, r) => (
                  <tr key={r}>
                    <td className="worksheet__row-num" data-row={`שורה ${r + 1}`}>
                      <span>{r + 1}</span>
                    </td>
                    {row.map((cell, c) => (
                      <td key={c} data-label={field.columns[c]}>
                        <LongText
                          label={`${field.columns[c]} · שורה ${r + 1}`}
                          rows={2}
                          value={cell}
                          onChange={(text) => onChange(grid.map((rr, ri) => (ri === r ? rr.map((cc, ci) => (ci === c ? text : cc)) : rr)))}
                        />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )
    }
  }
}
