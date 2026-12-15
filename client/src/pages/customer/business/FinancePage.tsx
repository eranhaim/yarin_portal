import { useEffect, useLayoutEffect, useMemo, useRef, useState, type FocusEvent, type KeyboardEvent } from 'react'
import { flushSync } from 'react-dom'
import { Link } from 'react-router'
import { Icon } from '../../../components/Icon'
import { api, ApiError, errorMessage } from '../../../lib/api'
import {
  bySourceOf,
  cellOrigin,
  CRM_SOURCES,
  downloadCsv,
  goalFor,
  isLessonLine,
  looksTooBig,
  MAX_MONTH_MONEY,
  monthBefore,
  monthsBetween,
  newId,
  parseAmount,
  parseBlock,
  salesLineName,
  signedShekels as shekels,
  sumOf,
  TOO_MUCH_TEXT,
  totalsOf,
} from '../../../lib/business'
import { monthLabel, monthShort, percent } from '../../../lib/game'
import type { CrmSource, FinanceCrmMonth, FinanceDebt, FinanceKind, FinanceLesson, FinanceLine, FinancePersonal, FinanceResponse, FinanceSale } from '../../../lib/types'
import { useCustomer } from '../customerContext'
import { BusinessTabs } from './BusinessTabs'
import { FinanceCompare } from './FinanceCompare'
import { FinanceDebts } from './FinanceDebts'
import { FinanceLessonCard, type LessonPatch } from './FinanceLesson'
import { FinanceLink, Money } from './FinanceParts'
import { FinancePersonalTable } from './FinancePersonal'
import { FinanceSales } from './FinanceSales'
import { FinanceSummary } from './FinanceSummary'
import './finance.css'

// The money of the business (PDF task 12): the month at a glance with the income goal, the table, a comparison of two
// months, the debts, and a link to the customer's own sheet.
// The table has a line for every income, fixed expense, variable expense and debt repayment, and a column per month.
// It works like a spreadsheet (arrows, Tab, Enter, paste from Sheets or Excel, undo) and saves by itself.
// The month totals are the business metric's income and expenses, so each number has one source.

type Doc = { from: string; lines: FinanceLine[]; goals: Record<string, number>; sheetUrl: string; debts: FinanceDebt[] }
type Pos = { row: number; col: number }
/**
 * A cell being edited. `error`: why the text cannot go in. `warn`: the sum looks like an extra zero, and `warned` is
 * the text it was shown for: Enter again on the same text confirms it.
 */
type Edit = Pos & { draft: string; error: string; warn: string; warned: string | null; touch: boolean }
type SaveState = 'saved' | 'dirty' | 'saving' | 'error' | 'conflict'
type Meta = { current: string; earliest: string; saved: boolean; crm: Record<string, FinanceCrmMonth> }

const MAX_LINES = 60
/** The payments the customer chose not to put in the table now; the note comes back when they change. */
const GAP_KEY = 'fin-sales-gap'
/** An income line that is not one of the lines by source, with money in the month. */
const isOtherIncome = (l: FinanceLine, month: string) => l.kind === 'income' && !CRM_SOURCES.some((s) => l.name === salesLineName(s)) && Boolean(l.values[month])
type SalesFill = { month: string; bySource: Partial<Record<CrmSource, number>> }
const HISTORY = 50
const NOT_A_NUMBER = 'כותבים רק מספר, למשל 12,500'
const KINDS: FinanceKind[] = ['income', 'fixed', 'expense', 'debt']
const SECTION: Record<FinanceKind, { title: string; hint: string; total: string; add: string; empty: string }> = {
  income: { title: 'הכנסות', hint: 'מכירות, שירותים, כל מה שנכנס', total: 'סך הכנסות', add: 'שורת הכנסה', empty: 'עוד אין שורות הכנסה' },
  fixed: { title: 'הוצאות קבועות', hint: 'שכירות, משכורות, ביטוחים, מנויים', total: 'סך הוצאות קבועות', add: 'הוצאה קבועה', empty: 'עוד אין הוצאות קבועות' },
  expense: { title: 'הוצאות משתנות', hint: 'פרסום, חומרים, ספקים, עמלות', total: 'סך הוצאות משתנות', add: 'הוצאה משתנה', empty: 'עוד אין הוצאות משתנות' },
  debt: { title: 'החזרי חובות', hint: 'יורדים מהתזרים, לא מהרווח', total: 'סך החזרים', add: 'שורת החזר', empty: 'אין החזרים' },
}
const KIND_LABEL: Record<FinanceKind, string> = { income: 'הכנסה', fixed: 'הוצאה קבועה', expense: 'הוצאה משתנה', debt: 'החזר חוב' }

/** The rows on the screen: income, fixed, variable, repayments; inside a kind, the order the customer set. */
const ordered = (lines: FinanceLine[]) => KINDS.flatMap((kind) => lines.filter((l) => l.kind === kind))

const cellId = (row: number, col: number) => `fin-${row}-${col}`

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
  const [sales, setSales] = useState<FinanceSale[]>([])
  const [gapSeen, setGapSeen] = useState(() => localStorage.getItem(GAP_KEY) ?? '')
  // The "money map" lesson fills the tables (Yarin, 14 Dec): what the page shows about it, and the personal money.
  const [lesson, setLesson] = useState<FinanceLesson | null>(null)
  const [personal, setPersonal] = useState<FinancePersonal>({ rev: 0, lines: [], debts: [] })
  const [lessonBusy, setLessonBusy] = useState(false)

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
    setDoc({ from: res.sheet.from, lines: ordered(res.sheet.lines), goals: res.sheet.goals ?? {}, sheetUrl: res.sheet.sheetUrl ?? '', debts: res.sheet.debts ?? [] })
    setMeta({ current: res.current, earliest: res.earliest, saved: res.sheet.saved, crm: res.crm ?? {} })
    if (res.sales) setSales(res.sales)
    if (res.lesson !== undefined) setLesson(res.lesson)
    if (res.personal) setPersonal(res.personal)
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
      const res = await api<FinanceResponse>('/me/finance', {
        method: 'PUT',
        body: { rev: rev.current, from: next.from, lines: next.lines, goals: next.goals, sheetUrl: next.sheetUrl, debts: next.debts },
      })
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

  /**
   * A choice about the lesson's numbers (its months, numbers that waited, lines to bring back). The server writes the
   * table, so what is typed here is saved first, and the answer is the new table.
   */
  const lessonAction = async (patch: LessonPatch) => {
    if (lessonBusy || conflicted.current) return
    if (editRef.current) setEdit(null)
    setLessonBusy(true)
    try {
      void flush()
      for (let i = 0; i < 40 && (saving.current || pending.current); i++) await new Promise((done) => window.setTimeout(done, 100))
      if (saving.current || pending.current || conflicted.current) {
        setNotice({ text: 'הטבלה עוד לא נשמרה. נסו שוב בעוד רגע.' })
        return
      }
      const res = await api<FinanceResponse>('/me/finance/lesson', { method: 'POST', body: patch })
      load(res)
      if (res.game) applyGame(res.game)
      setNotice({
        text: patch.pick
          ? patch.pick.value === 'lesson'
            ? 'המספר מהשיעור נכנס לתא, ומעכשיו הוא מתעדכן מהשיעור'
            : 'השארנו את המספר שלכם'
          : patch.restore
            ? 'מה שהסרתם חזר מהשיעור'
            : patch.choice
              ? patch.choice.value === 'add'
                ? 'המספרים של השיעור נוספו לחודש'
                : 'השארנו את המספרים שלכם'
              : 'החודשים של השיעור עודכנו',
      })
    } catch (err) {
      setNotice({ text: errorMessage(err) })
    } finally {
      setLessonBusy(false)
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
    if (value === undefined || (value !== null && Math.abs(value) > MAX_MONTH_MONEY)) return false
    if ((line.values[month] ?? null) === value) return true
    const values = { ...line.values }
    if (value === null) delete values[month]
    else values[month] = value
    apply({ ...d, lines: d.lines.map((l, i) => (i === p.row ? { ...l, values } : l)) })
    return true
  }

  /** The usual size of a sum in a cell: the line's other months, or else the section's totals in other months. */
  const usualFor = (line: FinanceLine, month: string): number | null => {
    const others = months.filter((m) => m !== month)
    for (const values of [others.map((m) => line.values[m]), others.map((m) => totals[m]?.[line.kind])]) {
      const sizes = values.filter((v): v is number => typeof v === 'number' && v !== 0).map(Math.abs)
      if (sizes.length) return Math.max(...sizes)
    }
    return null
  }

  /** Why a typed sum cannot go in (`error`), or why it needs a second look (`warn`). Null when it is fine. */
  const checkCell = (p: Pos, raw: string): { error: string } | { warn: string } | null => {
    const line = docRef.current?.lines[p.row]
    const month = months[p.col - 1]
    if (p.col === 0 || !line || !month) return null
    const value = parseAmount(raw)
    if (value === undefined) return { error: NOT_A_NUMBER }
    if (value === null || value === (line.values[month] ?? null)) return null
    if (Math.abs(value) > MAX_MONTH_MONEY) return { error: TOO_MUCH_TEXT }
    if (looksTooBig(value, usualFor(line, month))) return { warn: `${shekels(value)} בחודש אחד? זה הרבה יותר מהרגיל כאן. בדקו שאין אפס מיותר.` }
    return null
  }

  const startEdit = (p: Pos, typed: string | null, touch = false) => {
    const line = docRef.current?.lines[p.row]
    if (!line || conflicted.current) return
    const value = p.col === 0 ? line.name : line.values[months[p.col - 1] ?? '']
    setActive({ row: p.row, col: p.col })
    setEdit({ ...p, draft: typed ?? (value === undefined ? '' : String(value)), error: '', warn: '', warned: null, touch })
  }

  /**
   * Ends the edit. Returns false (and keeps editing) when the text is not a number or too big, and the first time a
   * sum looks like an extra zero: the second Enter on the same text writes it.
   */
  const finishEdit = (keep: boolean, refocus = true): boolean => {
    const e = editRef.current
    if (!e) return true
    if (keep) {
      const check = checkCell(e, e.draft)
      if (check && 'error' in check) {
        setEdit({ ...e, error: check.error, warn: '' })
        return false
      }
      if (check && 'warn' in check && e.warned !== e.draft) {
        setEdit({ ...e, warn: check.warn, warned: e.draft })
        return false
      }
      if (!writeCell(e, e.draft)) {
        setEdit({ ...e, error: NOT_A_NUMBER })
        return false
      }
    }
    setEdit(null)
    if (refocus) gridRef.current?.focus({ preventScroll: true })
    return true
  }

  /** The "yes, the sum is right" button of the warning. */
  const confirmBig = () => {
    const e = editRef.current
    if (!e) return
    setEdit({ ...e, warned: e.draft })
    finishEdit(true)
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

  const onEditBlur = (e: FocusEvent<HTMLInputElement>) => {
    // A press on the "the sum is right" button keeps the edit open: the button confirms it.
    if (!editRef.current || (e.relatedTarget instanceof Element && e.relatedTarget.closest('.sheet__bubble'))) return
    if (!finishEdit(true, false)) {
      const failed = editRef.current
      setEdit(null)
      setNotice({
        text: failed?.warn
          ? 'הסכום הגדול לא נשמר, והתא נשאר כמו שהיה. אם הסכום נכון, כתבו אותו שוב ואשרו.'
          : failed?.error === TOO_MUCH_TEXT
            ? 'סכום של יותר מ־5 מיליון ₪ בחודש לא נכנס, והתא נשאר כמו שהיה.'
            : 'מה שנכתב בתא הוא לא מספר, אז התא נשאר כמו שהיה.',
      })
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
    let tooBig = 0
    const big: number[] = []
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
        // Above 5 million ₪ is a typo: it stays out. A sum far above the line's others goes in, with a warning.
        if (value !== null && Math.abs(value) > MAX_MONTH_MONEY) {
          tooBig++
          return
        }
        if (value !== null && looksTooBig(value, usualFor(line, month))) big.push(value)
        if (value === null) delete line.values[month]
        else line.values[month] = value
        filled++
      })
    })
    const others = copy.filter((l) => l.kind !== kind)
    const changed = filled > 0 || added > 0
    if (changed) apply({ ...d, lines: ordered([...others, ...section]) })
    const parts = [!changed ? 'לא הודבק כלום' : filled === 1 ? 'הודבק תא אחד' : `הודבקו ${filled} תאים`]
    if (added) parts.push(added === 1 ? 'נוספה שורה' : `נוספו ${added} שורות`)
    if (skipped) parts.push(skipped === 1 ? 'תא אחד לא היה מספר או יצא מהטבלה, ודילגנו עליו' : `${skipped} תאים לא היו מספר או יצאו מהטבלה, ודילגנו עליהם`)
    if (tooBig) parts.push(tooBig === 1 ? 'סכום אחד של יותר מ־5 מיליון ₪ לא נכנס' : `${tooBig} סכומים של יותר מ־5 מיליון ₪ לא נכנסו`)
    let text = changed || parts.length === 1 ? `${parts.join(', ')}.` : `${parts[0]}: ${parts.slice(1).join(', ')}.`
    if (big.length) text += ` שימו לב: ${big.length === 1 ? `${shekels(big[0]!)} גדול` : `${big.length} סכומים גדולים`} הרבה יותר מהרגיל. בדקו שאין אפס מיותר.`
    setNotice({ text, undo: changed })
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

  /** Moves the marked line to another kind (fixed and variable expenses, for one). It goes to the end of that part. */
  const setKind = (kind: FinanceKind) => {
    const d = docRef.current
    const line = d?.lines[pos.row]
    if (!d || !line || line.kind === kind) return
    const moved = { ...line, kind }
    const next = ordered([...d.lines.filter((l) => l !== line), moved])
    apply({ ...d, lines: next })
    moveTo({ row: next.indexOf(moved), col: pos.col })
  }

  const setGoal = (month: string, goal: number | null) => {
    const d = docRef.current
    if (!d) return
    apply({ ...d, goals: { ...d.goals, [month]: goal ?? 0 } })
    setNotice({ text: goal === null ? 'היעד הוסר.' : `היעד נשמר: ${shekels(goal)} בחודש, מ${monthLabel(month)} והלאה.`, undo: true })
  }

  const setDebts = (debts: FinanceDebt[], added?: FinanceDebt) => {
    const d = docRef.current
    if (!d) return
    // A new debt gets its repayment line in the table, unless there is one with its name.
    // The monthly payment goes into this month at once, so the cash flow counts it.
    const line =
      added && meta && d.lines.length < MAX_LINES && !d.lines.some((l) => l.kind === 'debt' && l.name === added.name)
        ? { id: newId(), kind: 'debt' as const, name: added.name, values: added.monthly ? { [meta.current]: added.monthly } : {} }
        : null
    apply({ ...d, debts, lines: line ? ordered([...d.lines, line]) : d.lines })
    if (line)
      setNotice({
        text: added?.monthly
          ? `נוספה לטבלה שורת החזר ״${line.name}״, עם ההחזר של החודש. בחודשים הבאים רשמו בה כמה החזרתם בפועל.`
          : `נוספה לטבלה שורת החזר ״${line.name}״. רשמו בה את ההחזר של כל חודש.`,
        undo: true,
      })
  }

  /**
   * The payments of months by source go into the table: one income line per source ("מכירות · אינסטגרם"), set to the
   * month's total. A source with no payment in a month is emptied in its line. One undo takes it all back.
   */
  const fillFromSales = (fills: SalesFill[]) => {
    const d = docRef.current
    if (!d || fills.length === 0) return
    const next = d.lines.map((l) => ({ ...l, values: { ...l.values } }))
    let skipped = 0
    for (const { month, bySource } of fills) {
      for (const source of CRM_SOURCES) {
        const amount = bySource[source]
        const name = salesLineName(source)
        let line = next.find((l) => l.kind === 'income' && l.name === name)
        if (!line) {
          if (!amount) continue
          if (next.length >= MAX_LINES) {
            skipped += 1
            continue
          }
          line = { id: newId(), kind: 'income', name, values: {} }
          next.push(line)
        }
        if (amount) line.values[month] = amount
        else delete line.values[month]
      }
    }
    apply({ ...d, lines: ordered(next) })
    const what = fills.length === 1 ? `התשלומים של ${monthLabel(fills[0]!.month)}` : `התשלומים של ${fills.length} חודשים`
    const month = fills.find((f) => next.some((l) => isOtherIncome(l, f.month)))?.month
    const others = month ? next.filter((l) => isOtherIncome(l, month)) : []
    setNotice({
      text:
        skipped > 0
          ? `אין מקום לעוד שורות בטבלה (עד ${MAX_LINES}), ולכן ${skipped === 1 ? 'מקור אחד לא נכנס' : 'כמה מקורות לא נכנסו'}. מחקו שורה שלא צריך ונסו שוב.`
          : month && others.length > 0
            ? `${what} נכנסו לטבלה לפי מקור. יש ב${monthLabel(month)} עוד ${others.length === 1 ? 'שורת הכנסה' : `${others.length} שורות הכנסה`} (${others
                .slice(0, 2)
                .map((l) => `״${l.name || 'בלי שם'}״`)
                .join(', ')}): אם אותו כסף רשום גם שם, מחקו אותו משם כדי שלא ייספר פעמיים.`
            : `${what} נכנסו לטבלה, שורה לכל מקור.`,
      undo: true,
    })
  }

  const setSheetUrl = (sheetUrl: string) => {
    const d = docRef.current
    if (!d || d.sheetUrl === sheetUrl) return
    apply({ ...d, sheetUrl })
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
  /** The cash flow: the profit, less the debt repayments. */
  const flowOf = (m: string) => {
    const profit = profitOf(m)
    return profit === null ? null : profit - (totals[m]?.debt ?? 0)
  }
  const kindTotal = (kind: FinanceKind) => sumOf(months.map((m) => totals[m]?.[kind]))
  const profitMonths = months.filter((m) => profitOf(m) !== null)
  const profitTotal = sumOf(profitMonths.map(profitOf))
  const flowTotal = sumOf(profitMonths.map(flowOf))
  const profitIncome = sumOf(profitMonths.map((m) => totals[m]?.income))
  const marginOf = (profit: number | null, income: number | null | undefined) => (profit !== null && income ? profit / income : null)
  const expensesOnly = months.filter((m) => totals[m]?.income === null && totals[m]?.expenses !== null)
  const hasValues = lines.some((l) => Object.keys(l.values).length > 0)
  const hasGoal = months.some((m) => goalFor(doc.goals, m) !== null)
  const hasDebt = lines.some((l) => l.kind === 'debt')
  // Sums above the limit from before it (the 10 million ₪ bug): the server refuses to save them, so they are marked.
  const flagged = lines.flatMap((line) => months.filter((m) => Math.abs(line.values[m] ?? 0) > MAX_MONTH_MONEY).map((m) => ({ line, month: m })))

  // No double entry: the payments of the CRM and the other income, by source, against the table's lines by source.
  // A month that already has income in other lines is left to the customer (that money may be there already).
  const gaps = months.flatMap((month) => {
    const bySource: Partial<Record<CrmSource, number>> = {}
    for (const s of bySourceOf(sales.filter((sale) => sale.on.startsWith(month)))) bySource[s.source] = Math.round(s.total)
    const paid = sumOf(Object.values(bySource)) ?? 0
    const inLine = (source: CrmSource) => Math.round(lines.find((l) => l.kind === 'income' && l.name === salesLineName(source))?.values[month] ?? 0)
    if (paid <= 0 || CRM_SOURCES.every((source) => inLine(source) === (bySource[source] ?? 0))) return []
    return [{ month, bySource, paid, mixed: lines.some((l) => isOtherIncome(l, month)) }]
  })
  const ready = gaps.filter((g) => !g.mixed)
  const gapSign = ready.map((g) => `${g.month}:${g.paid}`).join('|')
  const showGap = ready.length > 0 && gapSign !== gapSeen && save !== 'conflict'
  const dismissGap = () => {
    localStorage.setItem(GAP_KEY, gapSign)
    setGapSeen(gapSign)
  }

  const exportCsv = () => {
    const rows: (string | number | null)[][] = [['שורה', 'סוג', ...months.map(monthLabel), 'סה״כ']]
    for (const line of lines) {
      const values = months.map((m) => line.values[m] ?? null)
      rows.push([line.name, KIND_LABEL[line.kind], ...values, sumOf(values)])
    }
    for (const kind of KINDS) rows.push([SECTION[kind].total, '', ...months.map((m) => totals[m]?.[kind] ?? null), kindTotal(kind)])
    rows.push(['רווח', '', ...months.map(profitOf), profitTotal])
    rows.push(['תזרים', '', ...months.map(flowOf), flowTotal])
    if (hasGoal) rows.push(['יעד הכנסות', '', ...months.map((m) => goalFor(doc.goals, m)), null])
    downloadCsv(`כספים-${current}.csv`, rows)
  }

  const renderCell = (line: FinanceLine, row: number, col: number) => {
    const month = col === 0 ? null : months[col - 1]!
    const isActive = pos.row === row && pos.col === col
    const editing = edit && edit.row === row && edit.col === col ? edit : null
    const tooBig = month !== null && Math.abs(line.values[month] ?? 0) > MAX_MONTH_MONEY
    // Where the number comes from: the lesson wrote it, or the customer changed it here (a dot, and the words in the title).
    const origin = month === null ? null : cellOrigin(line, month)
    const className = [
      'sheet__cell',
      col === 0 ? 'sheet__name' : 'sheet__num',
      month === current && 'is-current',
      isActive && 'is-active',
      editing && 'is-editing',
      tooBig && 'is-flagged',
      origin && !editing && `is-${origin.mark}`,
    ]
      .filter(Boolean)
      .join(' ')
    const message = editing ? editing.error || editing.warn : ''
    const content = editing ? (
      <>
        <input
          className={`sheet__input${editing.error ? ' is-invalid' : editing.warn ? ' is-warn' : ''}`}
          autoFocus
          value={editing.draft}
          dir={col === 0 ? 'auto' : 'ltr'}
          inputMode={col === 0 ? 'text' : 'decimal'}
          enterKeyHint="next"
          maxLength={col === 0 ? 60 : 40}
          aria-label={col === 0 ? 'שם השורה' : `${line.name || 'שורה בלי שם'}, ${monthLabel(month!)}`}
          aria-invalid={Boolean(editing.error) || undefined}
          aria-describedby={message ? 'fin-cell-message' : undefined}
          onFocus={(e) => {
            const el = e.currentTarget
            if (editing.touch) el.select()
            else el.setSelectionRange(el.value.length, el.value.length)
          }}
          onChange={(e) => setEdit({ ...editing, draft: e.target.value, error: '', warn: '' })}
          onKeyDown={onEditKey}
          onBlur={onEditBlur}
        />
        {message && (
          <span className={`sheet__bubble${editing.error ? '' : ' sheet__bubble--warn'}`} id="fin-cell-message" role="alert">
            <span>{message}</span>
            {!editing.error && (
              // The field keeps the focus (a blur would drop the sum), so the press does not move it. The click stays
              // here: on the cell it would open the edit again.
              <button
                type="button"
                className="btn btn--sm"
                onPointerDown={(e) => e.preventDefault()}
                onMouseDown={(e) => e.preventDefault()}
                onClick={(e) => {
                  e.stopPropagation()
                  confirmBig()
                }}
                onDoubleClick={(e) => e.stopPropagation()}
              >
                כן, הסכום נכון
              </button>
            )}
          </span>
        )}
      </>
    ) : col === 0 ? (
      <span className={line.name ? 'sheet__label' : 'sheet__label sheet__placeholder'}>
        {isLessonLine(line.origin) && (
          <span className="fin-from" title="השורה הגיעה מהשיעור ״מפת הכסף״. תיקון בשיעור מעדכן אותה, חוץ מתאים ששיניתם כאן.">
            <Icon name="map" size={12} />
            <span className="visually-hidden">מהשיעור: </span>
          </span>
        )}
        {line.name || 'שורה בלי שם'}
      </span>
    ) : (
      <Money value={line.values[month!]} />
    )
    const props = {
      id: cellId(row, col),
      className,
      'aria-selected': isActive,
      title: origin && !editing ? origin.title : undefined,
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
          <span className="gta-eyebrow">כספים</span>
          <h1 className="gta-title">כל שקל, חודש אחרי חודש</h1>
          <p>הכנסות, הוצאות, רווח ותזרים במקום אחד. סך ההכנסות וההוצאות של כל חודש נכנס לבד למדד העסק.</p>
        </div>
        {/* Yarin, 10 Dec, item 6: the profit of one deal, the average deal and a complementary service. */}
        <div className="tool-head__actions">
          <Link to="/business/money/profit" className="btn btn--sm">
            <Icon name="wallet" size={16} /> מחשבון רווח לעסקה
          </Link>
        </div>
      </header>

      <FinanceSummary months={months} current={current} totals={totals} crm={meta.crm} lesson={lesson?.deals} goals={doc.goals} onGoal={setGoal} />

      {lesson && (
        <FinanceLessonCard lesson={lesson} totals={totals} personal={personal} current={current} earliest={meta.earliest} busy={lessonBusy || save === 'conflict'} onAction={(patch) => void lessonAction(patch)} />
      )}

      {showGap && (
        <div className="fin-gap" role="status">
          <Icon name="layers" size={18} />
          <div className="fin-gap__text">
            <b>יש תשלומים שעוד לא בטבלה</b>
            <span>
              {ready
                .slice(-3)
                .map((g) => `${monthLabel(g.month)}: ${shekels(g.paid)}`)
                .join(' · ')}
              {ready.length > 3 && ` ועוד ${ready.length - 3}`}. הם נרשמו ב־CRM או כהכנסה ממקור אחר. בלחיצה אחת הם נכנסים לטבלה, שורת הכנסה לכל מקור, בלי להקליד שוב.
            </span>
            {gaps.length > ready.length && (
              <small>
                ב{gaps
                  .filter((g) => g.mixed)
                  .map((g) => monthLabel(g.month))
                  .join(', ')}{' '}
                יש כבר הכנסות בשורות אחרות, ולכן לא נגענו בהם. אפשר להעביר אותם ב״מאיפה הגיע הכסף״ למטה.
              </small>
            )}
          </div>
          <div className="fin-gap__buttons">
            <button type="button" className="btn btn--sm btn--game" onClick={() => fillFromSales(ready.map(({ month, bySource }) => ({ month, bySource })))}>
              <Icon name="check" size={15} /> להכניס לטבלה
            </button>
            <button type="button" className="btn btn--sm btn--ghost-light" onClick={dismissGap}>
              לא עכשיו
            </button>
          </div>
        </div>
      )}

      {flagged.length > 0 && (
        <div className="alert alert--error finance__alert" role="alert">
          <Icon name="alert" size={18} />
          <span>
            יש בטבלה {flagged.length === 1 ? 'סכום' : `${flagged.length} סכומים`} של יותר מ־5 מיליון ₪ בחודש (
            {flagged
              .slice(0, 3)
              .map((f) => `${f.line.name || 'שורה בלי שם'}, ${monthLabel(f.month)}`)
              .join('; ')}
            ). זה כנראה אפס מיותר. תקנו {flagged.length === 1 ? 'אותו' : 'אותם'} כדי שהטבלה תישמר.
          </span>
        </div>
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
              <label className="sheet-bar__kind">
                <span className="visually-hidden">סוג השורה</span>
                <select className="select" value={activeLine.kind} onChange={(e) => setKind(e.target.value as FinanceKind)}>
                  {KINDS.map((k) => (
                    <option key={k} value={k}>
                      {KIND_LABEL[k]}
                    </option>
                  ))}
                </select>
              </label>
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
              const count = lines.filter((l) => l.kind === kind).length
              // No debts: the part is only its title, with the add button.
              const bare = kind === 'debt' && count === 0
              return (
                <tbody key={kind} className={`sheet__group sheet__group--${kind}`}>
                  <tr className="sheet__section">
                    <th scope="rowgroup" className="sheet__name">
                      <span>{SECTION[kind].title}</span>
                      <button type="button" className="sheet__add" onClick={() => addLine(kind)} disabled={lines.length >= MAX_LINES} aria-label={`הוספת ${SECTION[kind].add}`} title={`הוספת ${SECTION[kind].add}`}>
                        <Icon name="plus" size={14} />
                        <span>שורה</span>
                      </button>
                    </th>
                    <td colSpan={months.length + 1} className="sheet__hint">
                      {SECTION[kind].hint}
                    </td>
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
                  {count === 0 && !bare && (
                    <tr className="sheet__blank">
                      <th scope="row" className="sheet__name">
                        {SECTION[kind].empty}
                      </th>
                      <td colSpan={months.length + 1} />
                    </tr>
                  )}
                  {!bare && (
                    <tr className="sheet__total">
                      <th scope="row" className="sheet__name">
                        {SECTION[kind].total}
                      </th>
                      {months.map((m) => (
                        <td key={m} className={`sheet__num${m === current ? ' is-current' : ''}`}>
                          <Money value={totals[m]?.[kind]} empty="—" />
                        </td>
                      ))}
                      <td className="sheet__num sheet__sum">
                        <Money value={kindTotal(kind)} empty="—" />
                      </td>
                    </tr>
                  )}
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
              <tr className="sheet__profit sheet__flow">
                <th scope="row" className="sheet__name">
                  תזרים
                  <small>{hasDebt ? 'רווח פחות החזרים' : 'הכסף שנשאר בפועל'}</small>
                </th>
                {months.map((m) => (
                  <td key={m} className={`sheet__num${m === current ? ' is-current' : ''}`}>
                    <Money value={flowOf(m)} empty="—" />
                  </td>
                ))}
                <td className="sheet__num sheet__sum">
                  <Money value={flowTotal} empty="—" />
                </td>
              </tr>
              {hasGoal && (
                <tr className="sheet__ratio">
                  <th scope="row" className="sheet__name">
                    מהיעד
                  </th>
                  {months.map((m) => {
                    const goal = goalFor(doc.goals, m)
                    const income = totals[m]?.income
                    return (
                      <td key={m} className={`sheet__num${m === current ? ' is-current' : ''}`} title={goal ? `יעד: ${shekels(goal)}` : undefined}>
                        {goal && typeof income === 'number' ? (
                          <span className={income >= goal ? 'sheet__goal sheet__goal--met' : 'sheet__goal'}>
                            {income >= goal && <Icon name="check" size={13} />}
                            {Math.round((income / goal) * 100)}%
                          </span>
                        ) : (
                          <span className="sheet__none">—</span>
                        )}
                      </td>
                    )
                  })}
                  <td className="sheet__num sheet__sum" />
                </tr>
              )}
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

      <FinanceSales
        sales={sales}
        months={months}
        current={current}
        incomeLines={lines.filter((l) => l.kind === 'income')}
        tableIncome={(m) => totals[m]?.income}
        canFill={save !== 'conflict'}
        onChange={setSales}
        onFill={(month, bySource) => fillFromSales([{ month, bySource }])}
      />

      <div className="fin-duo">
        <FinanceCompare months={months} current={current} totals={totals} crm={meta.crm} />
        <FinanceDebts debts={doc.debts} onChange={setDebts} />
      </div>

      {(lesson || personal.lines.length > 0 || personal.debts.length > 0) && (
        <FinancePersonalTable personal={personal} lessonMonths={lesson?.filled ? lesson.months : []} current={current} onSaved={setPersonal} onStale={() => void reload()} />
      )}

      <FinanceLink url={doc.sheetUrl} onChange={setSheetUrl} />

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
