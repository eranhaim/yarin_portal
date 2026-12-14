import { useState } from 'react'
import { Link } from 'react-router'
import { Icon } from '../../../../components/Icon'
import { textDir } from '../../../../lib/fields'
import type { WorksheetField, WorksheetValue } from '../../../../lib/types'
import { answerText, putOption, type FieldHelp, type FieldOption } from './help'

// The customer's own earlier answers that fit this question (Yarin's list of 12/10, item 5). One click puts an
// answer in; the customer then edits it freely. Nothing they wrote is replaced: text is added after their text.
// When the source is still empty, they see what is missing and where to fill it, never an invented answer.

type Props = {
  field: WorksheetField
  help: FieldHelp
  value: WorksheetValue | undefined
  onChange: (value: WorksheetValue) => void
}

const FIRST = 3

/** "שיעור 04" from the lesson's full title. */
const lessonName = (from: string) => {
  const head = from.split(' · ')[0]!.trim()
  return head.length <= 22 ? head : `${head.slice(0, 21)}…`
}

const norm = (text: string) => text.replace(/\s+/g, ' ').trim()

export function FieldSources({ field, help, value, onChange }: Props) {
  const [all, setAll] = useState(false)
  // The undo holds the answer as it was after the insert: once the customer edits the answer, the undo goes away,
  // so it can never remove text that they typed.
  const [undo, setUndo] = useState<{ before: WorksheetValue | undefined; after: string } | null>(null)
  const [note, setNote] = useState('')

  const groups: { column: number; title: string; options: FieldOption[] }[] = [
    ...(help.options.length ? [{ column: -1, title: '', options: help.options }] : []),
    ...(field.type === 'table' ? help.columns.map((c) => ({ column: c.index, title: field.columns[c.index] ?? '', options: c.options })) : []),
  ].filter((g) => g.options.length)
  const total = groups.reduce((n, g) => n + g.options.length, 0)
  if (total === 0 && help.asks.length === 0) return null

  const inAnswer = norm(answerText(value))
  const put = (option: FieldOption, column: number) => {
    const next = putOption(field, value, option.text, column)
    if (next === null) {
      setNote('אין מקום לשורה נוספת.')
      return
    }
    setUndo({ before: value, after: JSON.stringify(next) })
    setNote('נוסף לתשובה. אפשר לערוך.')
    onChange(next)
  }

  const canUndo = undo !== null && JSON.stringify(value) === undo.after
  let left = all ? Infinity : FIRST
  return (
    <div className="wsx-src">
      {total > 0 && (
        <>
          <p className="wsx-src__title">
            <Icon name="layers" size={14} /> מהתשובות שכבר כתבתם <small>לחיצה מוסיפה לתשובה</small>
          </p>
          {groups.map((group) => {
            const shown = group.options.slice(0, Math.max(0, left))
            left -= shown.length
            if (!shown.length) return null
            return (
              <div key={group.column} className="wsx-src__group">
                {group.title && <span className="wsx-src__col">לעמודה „{group.title}”</span>}
                <ul className="wsx-src__list">
                  {shown.map((option) => {
                    const used = inAnswer.includes(norm(option.text))
                    return (
                      <li key={`${group.column}.${option.id}`}>
                        <button type="button" className="wsx-src__opt" disabled={used} onClick={() => put(option, group.column)} title={used ? 'כבר בתשובה' : 'הוספה לתשובה'}>
                          <span className="wsx-src__plus" aria-hidden="true">
                            <Icon name={used ? 'check' : 'plus'} size={13} />
                          </span>
                          <span className="wsx-src__text" dir={textDir(option.text)}>
                            {option.text}
                          </span>
                          <span className="wsx-src__meta">
                            {option.label}
                            {option.taskId && ` · ${lessonName(option.from)}`}
                            {option.status === 'approved' && <em className="wsx-src__ok">אושר</em>}
                            {option.status === 'draft' && <em className="wsx-src__draft">טיוטה</em>}
                          </span>
                        </button>
                      </li>
                    )
                  })}
                </ul>
              </div>
            )
          })}
          <div className="wsx-src__foot">
            {total > FIRST && (
              <button type="button" className="wsx-src__more" onClick={() => setAll((v) => !v)} aria-expanded={all}>
                <Icon name={all ? 'chevronUp' : 'chevronDown'} size={14} /> {all ? 'פחות' : `עוד ${total - FIRST}`}
              </button>
            )}
            <span className="wsx-src__note" role="status">
              {canUndo || note === 'בוטל.' || note.startsWith('אין') ? note : ''}
            </span>
            {canUndo && (
              <button
                type="button"
                className="wsx-src__more"
                onClick={() => {
                  onChange(undo?.before ?? (field.type === 'list' || field.type === 'table' ? [] : ''))
                  setUndo(null)
                  setNote('בוטל.')
                }}
              >
                ביטול ההוספה
              </button>
            )}
          </div>
        </>
      )}
      {total === 0 &&
        help.asks.map((ask) => (
          <p key={ask.label} className="wsx-src__ask">
            <Icon name="bulb" size={14} />
            <span>
              כאן היו מופיעות התשובות שלכם מ„{ask.label}”, אבל הן עוד לא מולאו.
              {ask.question && ask.question !== ask.label && (
                <>
                  {' '}
                  השאלה שם: <q>{ask.question}</q>
                </>
              )}{' '}
              אפשר לענות כאן ישירות
              {ask.lesson ? (
                <>
                  , או <Link to={`/level/${ask.lesson.chapterId}/task/${ask.lesson.taskId}`}>למלא קודם את {lessonName(ask.lesson.title)}</Link>.
                </>
              ) : (
                '.'
              )}
            </span>
          </p>
        ))}
    </div>
  )
}
