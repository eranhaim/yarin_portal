import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { flushSync } from 'react-dom'
import { Link } from 'react-router'
import { Icon } from '../../../components/Icon'
import { api, ApiError, errorMessage } from '../../../lib/api'
import { downloadCsv, formatAmount, monthBefore, monthsBetween, newId, parseAmount, parseBlock, totalsOf } from '../../../lib/business'
import { formatShekels, monthLabel, monthShort, percent } from '../../../lib/game'
import type { FinanceKind, FinanceLine, FinanceResponse } from '../../../lib/types'
import { useCustomer } from '../customerContext'
import { BusinessTabs } from './BusinessTabs'
import './finance.css'

// The finance table: a line for every income and every expense, a column for every month.
// It works like a spreadsheet (arrows, Tab, Enter, paste from Sheets or Excel, undo) and saves by itself.
// The month totals are the business metric's income and expenses, so each number has one source.

type Doc = { from: string; lines: FinanceLine[] }
type Pos = { row: number; col: number }
type Edit = Pos & { draft: string; invalid: boolean; touch: boolean }
type SaveState = 'saved' | 'dirty' | 'saving' | 'error' | 'conflict'
type Meta = { current: string; earliest: string; saved: boolean }

const MAX_LINES = 60
const HISTORY = 50
const KINDS: FinanceKind[] = ['income', 'expense']
const SECTION: Record<FinanceKind, { title: string; total: string; add: string; empty: string }> = {
  income: { title: 'הכנסות', total: 'סך הכנסות', add: 'שורת הכנסה', empty: 'עוד אין שורות הכנסה' },
  expense: { title: 'הוצאות', total: 'סך הוצאות', add: 'שורת הוצאה', empty: 'עוד אין שורות הוצאה' },
}

/** Income lines first, then expenses: the order of the rows on the screen. */
const ordered = (lines: FinanceLine[]) => [...lines.filter((l) => l.kind === 'income'), ...lines.filter((l) => l.kind === 'expense')]

const sumOf = (values: (number | null | undefined)[]) =>
  values.reduce<number | null>((sum, v) => (typeof v === 'number' ? (sum ?? 0) + v : sum), null)

const cellId = (row: number, col: number) => `fin-${row}-${col}`

/** "₪12,500", and "−₪300" for a loss. */
const shekels = (value: number) => (value < 0 ? `−${formatShekels(-value)}` : formatShekels(value))

/** "₪12,500" (or "−₪300"), left to right inside the Hebrew line. */
function Money({ value, empty = '' }: { value: number | null | undefined; empty?: string }) {
  if (typeof value !== 'number') return empty ? <span className="sheet__none">{empty}</span> : null
  return (
    <bdi dir="ltr" className={value < 0 ? 'sheet__neg' : undefined}>
      {value < 0 && '−'}
      <span className="sheet__cur">₪</span>
      {formatAmount(Math.abs(value))}
    </bdi>
  )
}

function UndoGlyph({ redo = false }: { redo?: boolean }) {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={redo ? { transform: 'scaleX(-1)' } : undefined}>
      <path d="M9 14 4 9l5-5" />
      <path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />
    </svg>
  )
}

export function FinancePage() {
  const { applyGame } = useCustomer()
  const [doc, setDocState] = useState<Doc | null>(null)
  const [meta, setMeta] = useState<Meta | null>(null)
  const [loadError, setLoadError] = useState('')
  const [active, setActive] = useState<Pos>({ row: 0, col: 1 })
  const [edit, setEditState] = useState<Edit | null>(null)
  const [save, setSave] = useState<SaveState>('saved')
  const [saveError, setSaveError] = useState('')
  const [notice, setNotice] = useState<{ text: string; undo?: boolean } | null>(null)
  const [history, setHistory] = useState({ undo: 0, redo: 0 })

  const docRef = useRef<Doc | null>(null)
  const editRef = useRef<Edit | null>(null)
  const undoStack = useRef<Doc[]>([])
  const redoStack = useRef<Doc[]>([])
  const rev = useRef(0)
  const pending = useRef<Doc | null>(null)
  const saving = useRef(false)
  const conflicted = useRef(false)
  const timer = useRef<number | undefined>(undefined)
  const gridRef = useRef<HTMLTableElement>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const reveal = useRef(false)
  const scrolled = useRef(false)
  const pointer = useRef('mouse')
  const handlers = useRef({ flush: async () => {}, paste: (_e: ClipboardEvent) => {}, copy: (_e: ClipboardEvent) => {} })

  const setDoc = (next: Doc) => {
    docRef.current = next
    setDocState(next)
  }
  const setEdit = (next: Edit | null) => {
    editRef.current = next
    setEditState(next)
  }
  const syncHistory = () => setHistory({ undo: undoStack.current.length, redo: redoStack.current.length })

  const load = (res: FinanceResponse) => {
    rev.current = res.sheet.rev
    pending.current = null
    conflicted.current = false
    undoStack.current = []
    redoStack.current = []
    syncHistory()
    setDoc({ from: res.sheet.from, lines: ordered(res.sheet.lines) })
    setMeta({ current: res.current, earliest: res.earliest, saved: res.sheet.saved })
    setSave('saved')
  }

  useEffect(() => {
    let off = false
    api<FinanceResponse>('/me/finance')
      .then((res) => !off && load(res))
      .catch((err) => !off && setLoadError(errorMessage(err)))
    return () => {
      off = true
    }
  }, [])

  // ---------- Saving: one request at a time, always the newest copy ----------

  async function flush() {
    window.clearTimeout(timer.current)
    const next = pending.current
    if (saving.current || !next || conflicted.current) return
    pending.current = null
    saving.current = true
    setSave('saving')
    try {
      const res = await api<FinanceResponse>('/me/finance', { method: 'PUT', body: { rev: rev.current, from: next.from, lines: next.lines } })
      rev.current = res.sheet.rev
      if (res.game) applyGame(res.game)
      setMeta((m) => m && { ...m, saved: true })
      saving.current = false
      if (pending.current) void flush()
      else setSave('saved')
    } catch (err) {
      saving.current = false
      if (err instanceof ApiError && err.status === 409) {
        conflicted.current = true
        pending.current = null
        setSave('conflict')
        return
      }
      pending.current ??= next
      setSaveError(errorMessage(err))
      setSave('error')
      // No connection or a server error: try again soon. Bad data waits for the next change.
      if (!(err instanceof ApiError) || err.status === 0 || err.status >= 500) timer.current = window.setTimeout(() => void flush(), 4000)
    }
  }

  const queueSave = (next: Doc) => {
    pending.current = next
    setSave('dirty')
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => void flush(), 800)
  }

  /** Every change goes through here: it can be undone, and it is saved. */
  const apply = (next: Doc) => {
    const prev = docRef.current
    if (!prev || conflicted.current) return
    undoStack.current = [...undoStack.current.slice(-(HISTORY - 1)), prev]
    redoStack.current = []
    syncHistory()
    setDoc(next)
    queueSave(next)
  }

  const step = (back: boolean) => {
    const from = back ? undoStack : redoStack
    const to = back ? redoStack : undoStack
    const target = from.current.pop()
    if (!target || !docRef.current || conflicted.current) return
    if (editRef.current) setEdit(null)
    to.current.push(docRef.current)
    syncHistory()
    setDoc(target)
    queueSave(target)
  }

  const reload = async () => {
    try {
      load(await api<FinanceResponse>('/me/finance'))
    } catch (err) {
      setSaveError(errorMessage(err))
    }
  }

  useLayoutEffect(() => {
    handlers.current.flush = flush
  })

  // Leaving the page saves what is left; closing the tab with unsaved changes asks first.
  useEffect(() => {
    // The same object for the page's whole life; its functions change on every render.
    const latest = handlers.current
    const onLeave = (e: BeforeUnloadEvent) => {
      if (!pending.current && !saving.current) return
      void latest.flush()
      e.preventDefault()
    }
    window.addEventListener('beforeunload', onLeave)
    return () => {
      window.removeEventListener('beforeunload', onLeave)
      void latest.flush()
    }
  }, [])

  useEffect(() => {
    if (!notice) return
    const t = window.setTimeout(() => setNotice(null), 7000)
    return () => window.clearTimeout(t)
  }, [notice])

  // ---------- The grid ----------

  const months = useMemo(() => (doc && meta ? monthsBetween(doc.from, meta.current) : []), [doc, meta])
  const lines = useMemo(() => doc?.lines ?? [], [doc])
  const totals = useMemo(() => totalsOf(lines, months), [lines, months])
  const lastCol = months.length
  const pos: Pos = { row: Math.max(0, Math.min(active.row, lines.length - 1)), col: Math.max(0, Math.min(active.col, lastCol)) }
  const activeLine = lines[pos.row]

  const writeCell = (p: Pos, raw: string): boolean => {
    const d = docRef.current
    const line = d?.lines[p.row]
    if (!d || !line) return true
    if (p.col === 0) {
      const name = raw.trim().slice(0, 60)
      if (name !== line.name) apply({ ...d, lines: d.lines.map((l, i) => (i === p.row ? { ...l, name } : l)) })
      return true
    }
    const month = months[p.col - 1]
    if (!month) return true
    const value = parseAmount(raw)
    if (value === undefined) return false
    if ((line.values[month] ?? null) === value) return true
    const values = { ...line.values }
    if (value === null) delete values[month]
    else values[month] = value
    apply({ ...d, lines: d.lines.map((l, i) => (i === p.row ? { ...l, values } : l)) })
    return true
  }

  const startEdit = (p: Pos, typed: string | null, touch = false) => {
    const line = docRef.current?.lines[p.row]
    if (!line || conflicted.current) return
    const value = p.col === 0 ? line.name : line.values[months[p.col - 1] ?? '']
    setActive({ row: p.row, col: p.col })
    setEdit({ ...p, draft: typed ?? (value === undefined ? '' : String(value)), invalid: false, touch })
  }

  /** Ends the edit. Returns false (and keeps editing) when the text is not a number. */
  const finishEdit = (keep: boolean, refocus = true): boolean => {
    const e = editRef.current
    if (!e) return true
    if (keep && !writeCell(e, e.draft)) {
      setEdit({ ...e, invalid: true })
      return false
    }
    setEdit(null)
    if (refocus) gridRef.current?.focus({ preventScroll: true })
    return true
  }

  const moveTo = (p: Pos) => {
    reveal.current = true
    setActive({ row: Math.max(0, Math.min(p.row, lines.length - 1)), col: Math.max(0, Math.min(p.col, lastCol)) })
  }

  /** Tab goes to the next cell and on to the next row. Returns false at the end of the table. */
  const tabMove = (back: boolean, from: Pos = pos): boolean => {
    let { row, col } = from
    col += back ? -1 : 1
    if (col > lastCol) {
      col = 0
      row++
    } else if (col < 0) {
      col = lastCol
      row--
    }
    if (row < 0 || row >= lines.length) return false
    moveTo({ row, col })
    return true
  }

  const onGridKey = (e: KeyboardEvent<HTMLTableElement>) => {
    if (e.target !== e.currentTarget || editRef.current) return
    const mod = e.ctrlKey || e.metaKey
    const key = e.key.toLowerCase()
    if (mod && key === 'z') {
      e.preventDefault()
      step(!e.shiftKey)
      return
    }
    if (mod && key === 'y') {
      e.preventDefault()
      step(false)
      return
    }
    if (!lines.length) return
    switch (e.key) {
      case 'ArrowUp':
        moveTo({ ...pos, row: pos.row - 1 })
        break
      case 'ArrowDown':
        moveTo({ ...pos, row: pos.row + 1 })
        break
      // Right to left: the next month is on the left.
      case 'ArrowLeft':
        moveTo({ ...pos, col: pos.col + 1 })
        break
      case 'ArrowRight':
        moveTo({ ...pos, col: pos.col - 1 })
        break
      case 'Home':
        moveTo({ ...pos, col: 0 })
        break
      case 'End':
        moveTo({ ...pos, col: lastCol })
        break
      case 'Tab':
        if (!tabMove(e.shiftKey)) return
        break
      case 'Enter':
      case 'F2':
        startEdit(pos, null)
        break
      case 'Delete':
      case 'Backspace':
        writeCell(pos, '')
        break
      default:
        if (e.key.length !== 1 || mod || e.altKey) return
        startEdit(pos, e.key)
    }
    e.preventDefault()
  }

  const onEditKey = (e: KeyboardEvent<HTMLInputElement>) => {
    const cur = editRef.current
    if (!cur) return
    if (e.key === 'Escape') {
      e.preventDefault()
      finishEdit(false)
    } else if (e.key === 'Enter' || e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault()
      const next = { row: cur.row + (e.key === 'ArrowUp' || (e.key === 'Enter' && e.shiftKey) ? -1 : 1), col: cur.col }
      const inside = next.row >= 0 && next.row < lines.length
      // On a phone the keyboard stays open: Enter goes on to the cell below.
      if (cur.touch && e.key === 'Enter') {
        if (!finishEdit(true, !inside)) return
        if (inside) startEdit(next, null, true)
        return
      }
      if (finishEdit(true)) moveTo(next)
    } else if (e.key === 'Tab') {
      e.preventDefault()
      if (finishEdit(true)) tabMove(e.shiftKey, cur)
    }
  }

  const onEditBlur = () => {
    if (!editRef.current) return
    if (!finishEdit(true, false)) {
      setEdit(null)
      setNotice({ text: 'מה שנכתב בתא הוא לא מספר, אז התא נשאר כמו שהיה.' })
    }
  }

  const onCellClick = (p: Pos) => {
    const e = editRef.current
    if (e && e.row === p.row && e.col === p.col) return
    if (pointer.current === 'touch' || pointer.current === 'pen') {
      // The keyboard opens only when the field gets focus inside the tap.
      flushSync(() => startEdit(p, null, true))
      return
    }
    if (pos.row === p.row && pos.col === p.col && document.activeElement === gridRef.current) startEdit(p, null)
    else setActive(p)
  }

  // ---------- Paste and copy ----------

  /** A block from Sheets or Excel, from the active cell on. Rows stay in the same section and add lines when needed. */
  const pasteBlock = (block: string[][]) => {
    const d = docRef.current
    if (!d || conflicted.current) return
    const start = d.lines.length ? pos : { row: 0, col: 0 }
    const kind: FinanceKind = d.lines[start.row]?.kind ?? 'income'
    const copy = d.lines.map((l) => ({ ...l, values: { ...l.values } }))
    const section = copy.filter((l) => l.kind === kind)
    const first = d.lines.length ? section.indexOf(copy[start.row]!) : 0
    let filled = 0
    let skipped = 0
    let added = 0
    block.forEach((cells, i) => {
      let line = section[first + i]
      if (!line) {
        if (copy.length + added >= MAX_LINES) {
          skipped += cells.filter((c) => c.trim()).length
          return
        }
        line = { id: newId(), kind, name: '', values: {} }
        section.push(line)
        added++
      }
      cells.forEach((raw, j) => {
        const col = start.col + j
        if (col === 0) {
          line.name = raw.trim().slice(0, 60)
          filled++
          return
        }
        const month = months[col - 1]
        const value = parseAmount(raw)
        if (!month || value === undefined) {
          if (raw.trim()) skipped++
          return
        }
        if (value === null) delete line.values[month]
        else line.values[month] = value
        filled++
      })
    })
    const others = copy.filter((l) => l.kind !== kind)
    apply({ ...d, lines: kind === 'income' ? [...section, ...others] : [...others, ...section] })
    const parts = [filled === 1 ? 'הודבק תא אחד' : `הודבקו ${filled} תאים`]
    if (added) parts.push(added === 1 ? 'נוספה שורה' : `נוספו ${added} שורות`)
    if (skipped) parts.push(skipped === 1 ? 'תא אחד לא היה מספר או יצא מהטבלה, ודילגנו עליו' : `${skipped} תאים לא היו מספר או יצאו מהטבלה, ודילגנו עליהם`)
    setNotice({ text: `${parts.join(', ')}.`, undo: true })
  }

  useLayoutEffect(() => {
    handlers.current.paste = (e: ClipboardEvent) => {
      const grid = gridRef.current
      if (!grid || !grid.contains(document.activeElement)) return
      const block = parseBlock(e.clipboardData?.getData('text/plain') ?? '')
      const single = block.length <= 1 && (block[0]?.length ?? 0) <= 1
      // One value while editing goes into the field, like any text.
      if (editRef.current && single) return
      e.preventDefault()
      if (!block.length) return
      if (editRef.current) setEdit(null)
      pasteBlock(block)
      grid.focus({ preventScroll: true })
    }
    handlers.current.copy = (e: ClipboardEvent) => {
      const line = docRef.current?.lines[pos.row]
      if (document.activeElement !== gridRef.current || editRef.current || !line || !e.clipboardData) return
      e.preventDefault()
      const value = pos.col === 0 ? line.name : line.values[months[pos.col - 1] ?? '']
      e.clipboardData.setData('text/plain', value === undefined ? '' : String(value))
    }
  })

  useEffect(() => {
    const paste = (e: ClipboardEvent) => handlers.current.paste(e)
    const copy = (e: ClipboardEvent) => handlers.current.copy(e)
    document.addEventListener('paste', paste)
    document.addEventListener('copy', copy)
    return () => {
      document.removeEventListener('paste', paste)
      document.removeEventListener('copy', copy)
    }
  }, [])

  // The newest months are at the far end (on the left): start there.
  useLayoutEffect(() => {
    const el = scrollRef.current
    if (!el || scrolled.current) return
    scrolled.current = true
    el.scrollLeft = -el.scrollWidth
  })

  useEffect(() => {
    if (!reveal.current) return
    reveal.current = false
    document.getElementById(cellId(pos.row, pos.col))?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  })

  // ---------- Lines and months ----------

  const addLine = (kind: FinanceKind) => {
    const d = docRef.current
    if (!d || d.lines.length >= MAX_LINES) return
    const line: FinanceLine = { id: newId(), kind, name: '', values: {} }
    const next = ordered([...d.lines, line])
    const touch = pointer.current === 'touch'
    // On a phone the field gets focus inside the tap, so the keyboard opens.
    flushSync(() => {
      apply({ ...d, lines: next })
      startEdit({ row: next.indexOf(line), col: 0 }, null, touch)
    })
    reveal.current = true
  }

  const moveLine = (dir: -1 | 1) => {
    const d = docRef.current
    const line = d?.lines[pos.row]
    const other = d?.lines[pos.row + dir]
    if (!d || !line || !other || other.kind !== line.kind) return
    const next = [...d.lines]
    next[pos.row] = other
    next[pos.row + dir] = line
    apply({ ...d, lines: next })
    moveTo({ row: pos.row + dir, col: pos.col })
  }

  const removeLine = () => {
    const d = docRef.current
    const line = d?.lines[pos.row]
    if (!d || !line) return
    apply({ ...d, lines: d.lines.filter((_, i) => i !== pos.row) })
    setNotice({ text: `השורה ״${line.name || 'בלי שם'}״ נמחקה.`, undo: true })
  }

  const addPastMonth = () => {
    const d = docRef.current
    if (!d || !meta || d.from <= meta.earliest) return
    apply({ ...d, from: monthBefore(d.from) })
    requestAnimationFrame(() => scrollRef.current?.scrollTo({ left: 0, behavior: 'smooth' }))
  }

  if (loadError) {
    return (
      <div className="metric metric--biz">
        <BusinessTabs />
        <div className="alert alert--error">
          <Icon name="alert" size={18} /> {loadError}
        </div>
      </div>
    )
  }
  if (!doc || !meta) {
    return (
      <div className="metric metric--biz">
        <BusinessTabs />
        <div className="page-loader">
          <span className="spinner" />
        </div>
      </div>
    )
  }

  const { current } = meta
  const profitOf = (m: string) => {
    const t = totals[m]
    return t && t.income !== null && t.expenses !== null ? t.income - t.expenses : null
  }
  const incomeTotal = sumOf(months.map((m) => totals[m]?.income))
  const expenseTotal = sumOf(months.map((m) => totals[m]?.expenses))
  const profitMonths = months.filter((m) => profitOf(m) !== null)
  const profitTotal = sumOf(profitMonths.map(profitOf))
  const profitIncome = sumOf(profitMonths.map((m) => totals[m]?.income))
  const marginOf = (profit: number | null, income: number | null | undefined) => (profit !== null && income ? profit / income : null)
  const expensesOnly = months.filter((m) => totals[m]?.income === null && totals[m]?.expenses !== null)
  const hasValues = lines.some((l) => Object.keys(l.values).length > 0)

  // The stat tiles: the newest month with income, the month before it, and this year so far.
  const focus = [...months].reverse().find((m) => totals[m]?.income !== null) ?? null
  const before = focus ? months[months.indexOf(focus) - 1] : undefined
  const year = current.slice(0, 4)
  const yearMonths = months.filter((m) => m.startsWith(year) && totals[m]?.income !== null)

  const exportCsv = () => {
    const rows: (string | number | null)[][] = [['שורה', 'סוג', ...months.map(monthLabel), 'סה״כ']]
    for (const line of lines) {
      const values = months.map((m) => line.values[m] ?? null)
      rows.push([line.name, line.kind === 'income' ? 'הכנסה' : 'הוצאה', ...values, sumOf(values)])
    }
    rows.push(['סך הכנסות', '', ...months.map((m) => totals[m]?.income ?? null), incomeTotal])
    rows.push(['סך הוצאות', '', ...months.map((m) => totals[m]?.expenses ?? null), expenseTotal])
    rows.push(['רווח', '', ...months.map(profitOf), profitTotal])
    downloadCsv(`טבלת-הכספים-${current}.csv`, rows)
  }

  const renderCell = (line: FinanceLine, row: number, col: number) => {
    const month = col === 0 ? null : months[col - 1]!
    const isActive = pos.row === row && pos.col === col
    const editing = edit && edit.row === row && edit.col === col ? edit : null
    const className = ['sheet__cell', col === 0 ? 'sheet__name' : 'sheet__num', month === current && 'is-current', isActive && 'is-active', editing && 'is-editing']
      .filter(Boolean)
      .join(' ')
    const content = editing ? (
      <input
        className={`sheet__input${editing.invalid ? ' is-invalid' : ''}`}
        autoFocus
        value={editing.draft}
        dir={col === 0 ? 'auto' : 'ltr'}
        inputMode={col === 0 ? 'text' : 'decimal'}
        enterKeyHint="next"
        maxLength={col === 0 ? 60 : 40}
        aria-label={col === 0 ? 'שם השורה' : `${line.name || 'שורה בלי שם'}, ${monthLabel(month!)}`}
        aria-invalid={editing.invalid || undefined}
        title={editing.invalid ? 'כותבים רק מספר, למשל 12,500' : undefined}
        onFocus={(e) => {
          const el = e.currentTarget
          if (editing.touch) el.select()
          else el.setSelectionRange(el.value.length, el.value.length)
        }}
        onChange={(e) => setEdit({ ...editing, draft: e.target.value, invalid: false })}
        onKeyDown={onEditKey}
        onBlur={onEditBlur}
      />
    ) : col === 0 ? (
      <span className={line.name ? 'sheet__label' : 'sheet__label sheet__placeholder'}>{line.name || 'שורה בלי שם'}</span>
    ) : (
      <Money value={line.values[month!]} />
    )
    const props = {
      id: cellId(row, col),
      className,
      'aria-selected': isActive,
      onClick: () => onCellClick({ row, col }),
      onDoubleClick: () => startEdit({ row, col }, null),
    }
    return col === 0 ? (
      <th key={col} scope="row" {...props}>
        {content}
      </th>
    ) : (
      <td key={col} {...props}>
        {content}
      </td>
    )
  }

  const saveChip = {
    saved: meta.saved ? { icon: 'check' as const, text: 'נשמר' } : { icon: 'edit' as const, text: 'טיוטה, נשמרת בשינוי הראשון' },
    dirty: { icon: 'edit' as const, text: 'יש שינויים' },
    saving: { icon: 'refresh' as const, text: 'שומרים…' },
    error: { icon: 'alert' as const, text: 'לא נשמר' },
    conflict: { icon: 'alert' as const, text: 'לא נשמר' },
  }[save]

  return (
    <div className="metric metric--biz finance">
      <BusinessTabs />

      <header className="tool-head">
        <div className="tool-head__text">
          <span className="gta-eyebrow">טבלת הכספים</span>
          <h1 className="gta-title">כל שקל, חודש אחרי חודש</h1>
          <p>שורה לכל הכנסה ולכל הוצאה. סך ההכנסות וההוצאות של כל חודש נכנס לבד למדד העסק.</p>
        </div>
      </header>

      {focus && (
        <ul className="stat-row tool-stats">
          <li>
            <small>
              הכנסות ב{monthLabel(focus)}
              {focus === current && ' (עד עכשיו)'}
            </small>
            <b>{shekels(totals[focus]!.income!)}</b>
            {focus === current ? (
              // The month is not over: a percent against a whole month would mislead.
              <span>{before && totals[before]?.income != null ? `ב${monthLabel(before)}: ${shekels(totals[before]!.income!)}` : 'החודש עוד לא נגמר'}</span>
            ) : (
              <Delta value={totals[focus]!.income!} base={before ? totals[before]?.income : null} month={before} />
            )}
          </li>
          <li>
            <small>רווח ב{monthLabel(focus)}</small>
            <b>{profitOf(focus) === null ? '—' : shekels(profitOf(focus)!)}</b>
            <span>{profitOf(focus) === null ? 'חסרות ההוצאות של החודש' : `${percent(marginOf(profitOf(focus), totals[focus]!.income))} מההכנסות`}</span>
          </li>
          <li>
            <small>הכנסות מתחילת {year}</small>
            <b>{shekels(sumOf(yearMonths.map((m) => totals[m]?.income)) ?? 0)}</b>
            <span>{yearMonths.length === 1 ? 'חודש אחד בטבלה' : `${yearMonths.length} חודשים בטבלה`}</span>
          </li>
        </ul>
      )}

      {!meta.saved && (
        <p className="tool-note tool-note--info">
          <Icon name="sparkles" size={18} />
          {hasValues
            ? 'מילאנו את הטבלה מראש במספרים מהעדכונים החודשיים שלכם. שנו, פרקו לשורות או הוסיפו, והכול יישמר לבד.'
            : 'הכנו כמה שורות שכיחות. תנו להן שמות משלכם, הוסיפו שורות ומלאו סכומים. הכול נשמר לבד.'}
        </p>
      )}

      {save === 'conflict' && (
        <div className="alert alert--error finance__alert" role="alert">
          <Icon name="alert" size={18} />
          <span>הטבלה השתנתה בחלון אחר, ולכן השינויים האחרונים כאן לא נשמרו. טענו את הגרסה החדשה והמשיכו ממנה.</span>
          <button type="button" className="btn btn--sm" onClick={() => void reload()}>
            טוענים את הגרסה החדשה
          </button>
        </div>
      )}
      {save === 'error' && (
        <div className="alert alert--error finance__alert" role="alert">
          <Icon name="alert" size={18} />
          <span>{saveError} השינויים שמורים במסך, ונשלח אותם שוב.</span>
          <button type="button" className="btn btn--sm" onClick={() => void flush()}>
            לשמור עכשיו
          </button>
        </div>
      )}

      <section className="panel finance__panel">
        <div className="sheet-bar">
          <div className="sheet-bar__group">
            <span className={`save-chip save-chip--${save}`} role="status" aria-live="polite">
              <Icon name={saveChip.icon} size={15} /> {saveChip.text}
            </span>
            <button type="button" className="icon-btn" onClick={() => step(true)} disabled={!history.undo} aria-label="ביטול הפעולה האחרונה (Ctrl+Z)" title="ביטול (Ctrl+Z)">
              <UndoGlyph />
            </button>
            <button type="button" className="icon-btn" onClick={() => step(false)} disabled={!history.redo} aria-label="ביצוע מחדש (Ctrl+Y)" title="ביצוע מחדש (Ctrl+Y)">
              <UndoGlyph redo />
            </button>
          </div>

          {activeLine && (
            <div className="sheet-bar__group sheet-bar__line" aria-label="השורה המסומנת">
              <span className="sheet-bar__name">{activeLine.name || 'שורה בלי שם'}</span>
              <button type="button" className="icon-btn" onClick={() => moveLine(-1)} disabled={lines[pos.row - 1]?.kind !== activeLine.kind} aria-label="להעלות את השורה" title="להעלות">
                <Icon name="arrowUp" size={17} />
              </button>
              <button type="button" className="icon-btn" onClick={() => moveLine(1)} disabled={lines[pos.row + 1]?.kind !== activeLine.kind} aria-label="להוריד את השורה" title="להוריד">
                <Icon name="arrowDown" size={17} />
              </button>
              <button type="button" className="icon-btn icon-btn--danger" onClick={removeLine} aria-label="למחוק את השורה" title="למחוק את השורה">
                <Icon name="trash" size={17} />
              </button>
            </div>
          )}

          <div className="sheet-bar__group sheet-bar__end">
            <button type="button" className="btn btn--sm btn--ghost-light" onClick={addPastMonth} disabled={doc.from <= meta.earliest}>
              <Icon name="plus" size={15} /> חודש קודם
            </button>
            <button type="button" className="btn btn--sm btn--ghost-light" onClick={exportCsv}>
              <Icon name="download" size={15} /> CSV
            </button>
          </div>
        </div>

        <div className="sheet-scroll" ref={scrollRef}>
          <table
            ref={gridRef}
            className="sheet"
            role="grid"
            aria-label="טבלת הכספים"
            tabIndex={0}
            aria-activedescendant={lines.length && !edit ? cellId(pos.row, pos.col) : undefined}
            onKeyDown={onGridKey}
            onPointerDown={(e) => {
              pointer.current = e.pointerType
            }}
          >
            <thead>
              <tr>
                <th scope="col" className="sheet__name sheet__corner">
                  שורה
                </th>
                {months.map((m) => (
                  <th key={m} scope="col" className={`sheet__num${m === current ? ' is-current' : ''}`}>
                    {monthShort(m)}
                    {m === current && <small>החודש</small>}
                  </th>
                ))}
                <th scope="col" className="sheet__num sheet__sum">
                  סה״כ
                </th>
              </tr>
            </thead>
            {KINDS.map((kind) => {
              const field = kind === 'income' ? 'income' : 'expenses'
              const count = lines.filter((l) => l.kind === kind).length
              return (
                <tbody key={kind} className={`sheet__group sheet__group--${kind}`}>
                  <tr className="sheet__section">
                    <th scope="rowgroup" className="sheet__name">
                      <span>{SECTION[kind].title}</span>
                      <button type="button" className="sheet__add" onClick={() => addLine(kind)} disabled={lines.length >= MAX_LINES} aria-label={`הוספת ${SECTION[kind].add}`}>
                        <Icon name="plus" size={14} />
                        <span>{SECTION[kind].add}</span>
                      </button>
                    </th>
                    <td colSpan={months.length + 1} />
                  </tr>
                  {lines.map((line, row) =>
                    line.kind !== kind ? null : (
                      <tr key={line.id} className={pos.row === row ? 'is-active-row' : undefined}>
                        {renderCell(line, row, 0)}
                        {months.map((_, i) => renderCell(line, row, i + 1))}
                        <td className="sheet__num sheet__sum">
                          <Money value={sumOf(months.map((m) => line.values[m]))} />
                        </td>
                      </tr>
                    ),
                  )}
                  {count === 0 && (
                    <tr className="sheet__blank">
                      <th scope="row" className="sheet__name">
                        {SECTION[kind].empty}
                      </th>
                      <td colSpan={months.length + 1} />
                    </tr>
                  )}
                  <tr className="sheet__total">
                    <th scope="row" className="sheet__name">
                      {SECTION[kind].total}
                    </th>
                    {months.map((m) => (
                      <td key={m} className={`sheet__num${m === current ? ' is-current' : ''}`}>
                        <Money value={totals[m]?.[field]} empty="—" />
                      </td>
                    ))}
                    <td className="sheet__num sheet__sum">
                      <Money value={kind === 'income' ? incomeTotal : expenseTotal} empty="—" />
                    </td>
                  </tr>
                </tbody>
              )
            })}
            <tfoot>
              <tr className="sheet__profit">
                <th scope="row" className="sheet__name">
                  רווח
                </th>
                {months.map((m) => (
                  <td key={m} className={`sheet__num${m === current ? ' is-current' : ''}`}>
                    <Money value={profitOf(m)} empty="—" />
                  </td>
                ))}
                <td className="sheet__num sheet__sum">
                  <Money value={profitTotal} empty="—" />
                </td>
              </tr>
              <tr className="sheet__ratio">
                <th scope="row" className="sheet__name">
                  אחוז רווח
                </th>
                {months.map((m) => (
                  <td key={m} className={`sheet__num${m === current ? ' is-current' : ''}`}>
                    {percent(marginOf(profitOf(m), totals[m]?.income))}
                  </td>
                ))}
                <td className="sheet__num sheet__sum">{percent(marginOf(profitTotal, profitIncome))}</td>
              </tr>
              <tr className="sheet__ratio">
                <th scope="row" className="sheet__name">
                  שינוי בהכנסה
                </th>
                {months.map((m, i) => (
                  <td key={m} className={`sheet__num${m === current ? ' is-current' : ''}`}>
                    <Trend value={totals[m]?.income} base={i > 0 ? totals[months[i - 1]!]?.income : null} partial={m === current} />
                  </td>
                ))}
                <td className="sheet__num sheet__sum" />
              </tr>
            </tfoot>
          </table>
        </div>

        <p className="sheet-help sheet-help--keys">
          <Icon name="bulb" size={16} />
          <span>
            חיצים, Tab ו־Enter כדי לזוז. מקלידים כדי לכתוב. <kbd>Ctrl</kbd>+<kbd>V</kbd> מדביק טבלה שלמה מגוגל שיטס או מאקסל. <kbd>Ctrl</kbd>+<kbd>Z</kbd> מבטל. אפשר גם לכתוב חשבון, למשל 1200+350.
          </span>
        </p>
        <p className="sheet-help sheet-help--touch">
          <Icon name="bulb" size={16} />
          <span>נוגעים בתא כדי לכתוב בו, ו־Enter עובר לשורה הבאה. גוררים את הטבלה הצידה כדי לראות עוד חודשים.</span>
        </p>
      </section>

      {expensesOnly.length > 0 && (
        <p className="tool-note tool-note--warn">
          <Icon name="alert" size={18} />
          <span>
            ב{expensesOnly.map(monthLabel).join(', ')} יש הוצאות בלי הכנסות, ולכן {expensesOnly.length === 1 ? 'החודש הזה לא נכנס' : 'החודשים האלה לא נכנסים'} למדד העסק. אם באמת לא היו הכנסות, כתבו 0 באחת משורות
            ההכנסה.
          </span>
        </p>
      )}

      <p className="tool-note">
        <Icon name="layers" size={18} />
        <span>
          מקור אחד לכל מספר: סך ההכנסות וסך ההוצאות של כל חודש עוברים לבד ל<Link to="/business">מדד העסק</Link>. בעדכון החודשי הם מופיעים נעולים, ושם ממלאים רק פניות, שיחות
          ולקוחות.
        </span>
      </p>

      {notice && (
        <div className="tool-toast" role="status">
          <span>{notice.text}</span>
          {notice.undo && history.undo > 0 && (
            <button
              type="button"
              className="btn btn--sm btn--ghost-light"
              onClick={() => {
                step(true)
                setNotice(null)
              }}
            >
              ביטול
            </button>
          )}
        </div>
      )}
    </div>
  )
}

function Delta({ value, base, month }: { value: number; base: number | null | undefined; month: string | undefined }) {
  if (!month || typeof base !== 'number' || base <= 0) return <span>אין חודש קודם להשוואה</span>
  const change = value / base - 1
  if (Math.abs(change) < 0.005) return <span>כמו ב{monthLabel(month)}</span>
  return (
    <span className={`change change--${change > 0 ? 'up' : 'down'}`}>
      <Icon name={change > 0 ? 'arrowUp' : 'arrowDown'} size={14} />
      {change > 0 ? 'עלייה' : 'ירידה'} של {Math.round(Math.abs(change) * 100)}% מ{monthLabel(month)}
    </span>
  )
}

/** The change from the month before. The current month is not over yet, so it shows without a good or bad color. */
function Trend({ value, base, partial }: { value: number | null | undefined; base: number | null | undefined; partial: boolean }) {
  if (typeof value !== 'number' || typeof base !== 'number' || base <= 0) return <span className="sheet__none">—</span>
  const change = value / base - 1
  if (Math.abs(change) < 0.005) return <span className="sheet__flat">0%</span>
  return (
    <span className={`sheet__trend sheet__trend--${partial ? 'partial' : change > 0 ? 'up' : 'down'}`} title={partial ? 'החודש עוד לא נגמר' : undefined}>
      <Icon name={change > 0 ? 'arrowUp' : 'arrowDown'} size={13} />
      {Math.round(Math.abs(change) * 100)}%
    </span>
  )
}
