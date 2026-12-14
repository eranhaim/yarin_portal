import { useEffect, useRef, useState, type RefObject } from 'react'
import { Icon } from '../../../../components/Icon'
import { LongText } from '../../../../components/LongText'
import type { WorksheetField, WorksheetValue } from '../../../../lib/types'
import { cellText, filledRows, MAX_ROWS, shownRows } from './help'

// Lists and tables of the work screen (Yarin's list of 12/10, item 1): one row to start with, a plus that adds the
// next one, and a counter when the task asks for a minimum.

type Props = {
  field: WorksheetField
  value: WorksheetValue | undefined
  /** The smallest number of rows that the task asks for (0 = none). */
  min: number
  onChange: (value: WorksheetValue) => void
}

/** How many rows show: the rows with text, and the ones that the customer opened with the plus. */
function useRowCount(value: WorksheetValue | undefined) {
  const [opened, setOpened] = useState(() => shownRows(value))
  const count = Math.min(MAX_ROWS, Math.max(opened, shownRows(value)))
  return { count, setCount: setOpened }
}

/** After the plus: the cursor goes to the new row. Returns the function that asks for it. */
function useFocusNew(box: RefObject<HTMLDivElement | null>, count: number) {
  const want = useRef(false)
  useEffect(() => {
    if (!want.current) return
    want.current = false
    const rows = box.current?.querySelectorAll<HTMLElement>('[data-wsx-row]')
    rows?.[rows.length - 1]?.querySelector<HTMLTextAreaElement>('textarea')?.focus()
  }, [box, count])
  return () => {
    want.current = true
  }
}

function RowsFoot({ done, min, count, word, onAdd }: { done: number; min: number; count: number; word: string; onAdd: () => void }) {
  const met = min >= 2 && done >= min
  return (
    <div className="wsx-rows__foot">
      <button type="button" className="wsx-rows__add" onClick={onAdd} disabled={count >= MAX_ROWS}>
        <Icon name="plus" size={15} /> הוספת {word}
      </button>
      {min >= 2 && (
        <span className={`wsx-rows__meter${met ? ' is-met' : ''}`} role="status">
          <span className="wsx-rows__bar" aria-hidden="true">
            <span style={{ inlineSize: `${Math.min(100, Math.round((done / min) * 100))}%` }} />
          </span>
          {met && <Icon name="check" size={13} />}
          <span>
            {done} מתוך {min}
            {!met && <small> · המשימה מבקשת לפחות {min}</small>}
          </span>
        </span>
      )}
    </div>
  )
}

export function ListRows({ field, value, min, onChange }: Props) {
  const { count, setCount } = useRowCount(value)
  const box = useRef<HTMLDivElement>(null)
  const askFocus = useFocusNew(box, count)
  const rows = Array.from({ length: count }, (_, i) => (Array.isArray(value) ? cellText((value as string[])[i]) : ''))
  const remove = (i: number) => {
    onChange(rows.filter((_, j) => j !== i))
    setCount(Math.max(1, count - 1))
  }
  return (
    <div className="wsx-rows" ref={box}>
      <ol className="worksheet__list wsx-rows__list">
        {rows.map((row, i) => (
          <li key={i} data-wsx-row>
            <LongText label={`${field.label} ${i + 1}`} rows={1} value={row} onChange={(text) => onChange(rows.map((r, j) => (j === i ? text : r)))} />
            {count > 1 && (
              <button type="button" className="wsx-rows__remove" onClick={() => remove(i)} aria-label={`הסרת פריט ${i + 1}`} title="הסרת הפריט">
                <Icon name="x" size={14} />
              </button>
            )}
          </li>
        ))}
      </ol>
      <RowsFoot
        done={filledRows(rows)}
        min={min}
        count={count}
        word="פריט"
        onAdd={() => {
          askFocus()
          setCount(count + 1)
        }}
      />
    </div>
  )
}

export function TableRows({ field, value, min, onChange }: Props) {
  const { count, setCount } = useRowCount(value)
  const box = useRef<HTMLDivElement>(null)
  const askFocus = useFocusNew(box, count)
  const grid = Array.from({ length: count }, (_, r) => field.columns.map((_, c) => (Array.isArray(value) && Array.isArray(value[r]) ? cellText((value as string[][])[r]![c]) : '')))
  const remove = (r: number) => {
    onChange(grid.filter((_, i) => i !== r))
    setCount(Math.max(1, count - 1))
  }
  return (
    <div className="wsx-rows" ref={box}>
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
              <tr key={r} data-wsx-row>
                <td className="worksheet__row-num" data-row={`שורה ${r + 1}`}>
                  <span>{r + 1}</span>
                  {count > 1 && (
                    <button type="button" className="wsx-rows__remove" onClick={() => remove(r)} aria-label={`הסרת שורה ${r + 1}`} title="הסרת השורה">
                      <Icon name="x" size={14} />
                    </button>
                  )}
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
      <RowsFoot
        done={filledRows(grid)}
        min={min}
        count={count}
        word="שורה"
        onAdd={() => {
          askFocus()
          setCount(count + 1)
        }}
      />
    </div>
  )
}
