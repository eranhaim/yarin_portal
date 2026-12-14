import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Icon } from '../../../../components/Icon'
import { textDir } from '../../../../lib/fields'
import type { Worksheet, WorksheetAnswers, WorksheetField, WorksheetValue } from '../../../../lib/types'
import { cellText, hasValue, rowHasText } from './help'

// Read mode (Yarin's list of 12/10, item 1): the answers as a clean document, by the parts of the worksheet.
// Questions without an answer are left out and listed at the end. A pencil next to an answer opens only that
// answer for editing, right in the document.

type Props = {
  title?: string
  worksheet: Worksheet
  answers: WorksheetAnswers
  /** The edit form of one question (the same one as in edit mode). */
  renderField: (field: WorksheetField) => ReactNode
  /** Saves what waits, when an inline edit ends. */
  onDone: () => void
  /** To the full edit mode. */
  onEditAll: () => void
}

export function ReadDoc({ title, worksheet, answers, renderField, onDone, onEditAll }: Props) {
  const [editing, setEditing] = useState<string[]>([])
  const jump = useRef<string | null>(null)
  const fields = worksheet.sections.flatMap((s) => s.fields)
  const empty = fields.filter((f) => !hasValue(answers[f.id]) && !editing.includes(f.id))
  const done = fields.filter((f) => hasValue(answers[f.id])).length

  useEffect(() => {
    if (!jump.current) return
    const node = document.getElementById(`wsdoc-${jump.current}`)
    jump.current = null
    node?.scrollIntoView({ block: 'center', behavior: 'smooth' })
    const input = node?.querySelector<HTMLElement>('textarea, input, button[role="radio"], button[aria-pressed]')
    input?.focus({ preventScroll: true })
    // The cursor goes to the end of the answer: the customer continues to write from there.
    if (input instanceof HTMLTextAreaElement) input.setSelectionRange(input.value.length, input.value.length)
  }, [editing])

  const open = (id: string) => {
    jump.current = id
    setEditing((list) => (list.includes(id) ? list : [...list, id]))
  }
  const close = (id: string) => {
    onDone()
    setEditing((list) => list.filter((x) => x !== id))
  }

  if (done === 0 && editing.length === 0) {
    return (
      <div className="wsdoc wsdoc--empty">
        <Icon name="file" size={26} />
        <p>המסמך שלכם ייבנה כאן מהתשובות. עוד לא כתבתם תשובה.</p>
        <button type="button" className="btn btn--sm btn--game" onClick={onEditAll}>
          <Icon name="edit" size={15} /> מתחילים לכתוב
        </button>
      </div>
    )
  }

  return (
    <article className="wsdoc">
      <header className="wsdoc__head">
        {title && <h3 className="wsdoc__title">{title}</h3>}
        <p className="wsdoc__sub">
          {done} מתוך {fields.length} שאלות מולאו
        </p>
      </header>

      {worksheet.sections.map((section, si) => {
        const shown = section.fields.filter((f) => hasValue(answers[f.id]) || editing.includes(f.id))
        if (shown.length === 0) return null
        return (
          <section key={section.id} className="wsdoc__section">
            <h4 className="wsdoc__cat">
              <span>{si + 1}</span> {section.title}
            </h4>
            {shown.map((field) =>
              editing.includes(field.id) ? (
                <div key={field.id} id={`wsdoc-${field.id}`} className="wsdoc__edit">
                  {renderField(field)}
                  <button type="button" className="btn btn--sm btn--game wsdoc__done" onClick={() => close(field.id)}>
                    <Icon name="check" size={15} /> סיום העריכה
                  </button>
                </div>
              ) : (
                <div key={field.id} id={`wsdoc-${field.id}`} className="wsdoc__item">
                  <div className="wsdoc__q">
                    <h5>{field.label}</h5>
                    <button type="button" className="wsdoc__pen" onClick={() => open(field.id)} aria-label={`עריכת התשובה: ${field.label}`} title="עריכת התשובה הזו">
                      <Icon name="edit" size={14} /> <span>עריכה</span>
                    </button>
                  </div>
                  <ReadAnswer field={field} value={answers[field.id]} />
                </div>
              ),
            )}
          </section>
        )
      })}

      {empty.length > 0 && (
        <details className="wsdoc__missing">
          <summary>
            <Icon name="chevronDown" size={15} /> {empty.length === 1 ? 'שאלה אחת עוד לא מולאה' : `${empty.length} שאלות עוד לא מולאו`}
          </summary>
          <ul>
            {empty.map((field) => (
              <li key={field.id}>
                <button type="button" onClick={() => open(field.id)}>
                  <Icon name="plus" size={13} /> {field.label}
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}
    </article>
  )
}

function ReadAnswer({ field, value }: { field: WorksheetField; value: WorksheetValue | undefined }) {
  if (field.type === 'table' && Array.isArray(value)) {
    const rows = (value as string[][]).filter((row) => Array.isArray(row) && rowHasText(row))
    // A table of one column pair reads best as a real table; a wide one as a card per row.
    return (
      <div className="wsdoc__rows">
        {rows.map((row, r) => (
          <dl key={r} className="wsdoc__row">
            {field.columns.map((col, c) =>
              cellText(row[c]).trim() ? (
                <div key={col}>
                  <dt>{col}</dt>
                  <dd dir={textDir(cellText(row[c]))}>{cellText(row[c])}</dd>
                </div>
              ) : null,
            )}
          </dl>
        ))}
      </div>
    )
  }
  if (Array.isArray(value)) {
    const items = (value as string[]).map((v) => cellText(v).trim()).filter(Boolean)
    return field.type === 'list' ? (
      <ol className="wsdoc__list">
        {items.map((item, i) => (
          <li key={i} dir={textDir(item)}>
            {item}
          </li>
        ))}
      </ol>
    ) : (
      <ul className="wsdoc__tags">
        {items.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
    )
  }
  return (
    <p className="wsdoc__text" dir={textDir(String(value ?? ''))}>
      {String(value ?? '')}
    </p>
  )
}
