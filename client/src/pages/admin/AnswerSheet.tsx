import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Icon } from '../../components/Icon'
import type { HumanComment, WorkField } from '../../lib/types'

// Feedback on a question and on a sentence, like comments in a shared document (Yarin's chat, 7 Dec): every answer of
// the work stands on its own with a "comment" button, and words marked inside an answer open a comment with those
// words as its quote. The comment goes to the same list as the AI draft's comments; the customer sees it next to the
// same answer, with the quote.

/** The longest quote the decision route takes. */
const QUOTE_MAX = 600
/** The most comments in one check (the same limit as the comment list). */
export const MAX_COMMENTS = 12

type Picked = { fieldId: string; quote: string; top: number; left: number }

const holderOf = (node: Node | null) => (node instanceof Element ? node : (node?.parentElement ?? null))?.closest<HTMLElement>('[data-quote-field]') ?? null

/**
 * Wraps answers that can be quoted: each element with data-quote-field="<field id>" is one answer. Marking words inside
 * one answer shows a small button under them. A mark across two answers shows nothing.
 */
export function QuotePicker({ children, onPick, full }: { children: ReactNode; onPick: (fieldId: string, quote: string) => void; full: boolean }) {
  const box = useRef<HTMLDivElement>(null)
  const [picked, setPicked] = useState<Picked | null>(null)

  useEffect(() => {
    const read = () => {
      const root = box.current
      const sel = window.getSelection()
      if (!root || !sel || sel.isCollapsed || sel.rangeCount === 0) return setPicked(null)
      const range = sel.getRangeAt(0)
      const start = holderOf(range.startContainer)
      if (!start || start !== holderOf(range.endContainer) || !root.contains(start)) return setPicked(null)
      const quote = sel.toString().trim()
      if (quote.length < 2) return setPicked(null)
      const rect = range.getBoundingClientRect()
      const outer = root.getBoundingClientRect()
      setPicked({
        fieldId: start.dataset.quoteField ?? '',
        quote: quote.length > QUOTE_MAX ? `${quote.slice(0, QUOTE_MAX - 1)}…` : quote,
        top: rect.bottom - outer.top + 6,
        left: Math.min(Math.max(rect.left + rect.width / 2 - outer.left, 90), outer.width - 90),
      })
    }
    document.addEventListener('selectionchange', read)
    return () => document.removeEventListener('selectionchange', read)
  }, [])

  const pick = () => {
    if (!picked) return
    onPick(picked.fieldId, picked.quote)
    window.getSelection()?.removeAllRanges()
    setPicked(null)
  }

  return (
    <div ref={box} className="adm-quote">
      {children}
      {picked && (
        <button
          type="button"
          className="btn btn--sm btn--primary adm-quote__btn"
          style={{ top: picked.top, left: picked.left }}
          // The mark stays while the button is pressed.
          onMouseDown={(e) => e.preventDefault()}
          onClick={pick}
          disabled={full}
          title={full ? `אפשר עד ${MAX_COMMENTS} הערות בבדיקה אחת` : 'הערה חדשה על המילים שסימנתם'}
        >
          <Icon name="chat" size={15} /> הערה על המשפט
        </button>
      )}
    </div>
  )
}

type Props = {
  fields: WorkField[]
  comments: HumanComment[]
  /** A new comment on an answer; quote '' = on the whole answer. */
  onComment: (fieldId: string, quote: string) => void
  /** Go to a comment in the list below. */
  onOpen: (index: number) => void
  full: boolean
}

/** The newest version of the work, answer by answer, with the comments on each answer and its quotes marked. */
export function AnswerSheet({ fields, comments, onComment, onOpen, full }: Props) {
  return (
    <div className="adm-sheet">
      <p className="adm-sheet__hint">
        <Icon name="bulb" size={15} /> סמנו מילים בתוך תשובה כדי להגיב עליהן, או לחצו על "הערה" ליד שאלה.
      </p>
      {fields.map((f, n) => {
        const head = f.section && (n === 0 || fields[n - 1].section !== f.section) ? f.section : null
        const notes = comments.flatMap((c, i) => (c.fieldId === f.id ? [{ c, i }] : []))
        return (
          <div key={f.id} className="adm-sheet__item">
            {head && <h4 className="adm-sheet__section">{head}</h4>}
            <article className={`adm-answer${notes.length ? ' has-notes' : ''}`}>
              <header className="adm-answer__head">
                <h5>{f.label}</h5>
                <button type="button" className="btn btn--sm btn--ghost" disabled={full} onClick={() => onComment(f.id, '')} title={full ? `אפשר עד ${MAX_COMMENTS} הערות בבדיקה אחת` : 'הערה על כל התשובה'}>
                  <Icon name="plus" size={14} /> הערה
                </button>
              </header>
              {f.answer ? (
                <p className="adm-answer__text" data-quote-field={f.id}>
                  {marked(
                    f.answer,
                    notes.map((n) => n.c.quote),
                  )}
                </p>
              ) : (
                <p className="adm-answer__empty">לא מולא</p>
              )}
              {notes.length > 0 && (
                <ul className="adm-answer__notes">
                  {notes.map(({ c, i }) => (
                    <li key={i}>
                      <button type="button" className={`adm-answer__note is-${c.level}`} onClick={() => onOpen(i)}>
                        <b>{c.level === 'must' ? 'חובה לתקן' : 'המלצה'}</b>
                        <span>{c.problem.trim() || c.fix.trim() || 'הערה חדשה: כתבו אותה ברשימת ההערות'}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </article>
          </div>
        )
      })}
    </div>
  )
}

/** The answer with the first place of each quote marked. A quote that is not in the answer (the AI said it in other words) marks nothing. */
function marked(text: string, quotes: string[]): ReactNode {
  const ranges: [number, number][] = []
  for (const raw of quotes) {
    const q = raw.replace(/…$/, '').trim()
    if (q.length < 2) continue
    const at = text.indexOf(q)
    if (at !== -1) ranges.push([at, at + q.length])
  }
  if (ranges.length === 0) return text
  ranges.sort((a, b) => a[0] - b[0])
  const merged: [number, number][] = []
  for (const r of ranges) {
    const last = merged.at(-1)
    if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1])
    else merged.push([...r])
  }
  const parts: ReactNode[] = []
  let from = 0
  merged.forEach(([a, b], i) => {
    if (a > from) parts.push(text.slice(from, a))
    parts.push(<mark key={i}>{text.slice(a, b)}</mark>)
    from = b
  })
  if (from < text.length) parts.push(text.slice(from))
  return parts
}
