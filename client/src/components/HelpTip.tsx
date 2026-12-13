import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import './HelpTip.css'

// A small "?" next to a label: a tap (or Enter) opens a short explanation, Escape or a tap outside closes it.
// It uses the browser's popover layer, so it shows above an open <dialog> too, and it never widens the page.

type Props = {
  /** What the tip explains, for screen readers ("הסבר: <label>"). */
  label: string
  children: ReactNode
}

const GAP = 8
const EDGE = 12

export function HelpTip({ label, children }: Props) {
  const id = useId()
  const btn = useRef<HTMLButtonElement>(null)
  const tip = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)

  function place() {
    const b = btn.current?.getBoundingClientRect()
    const t = tip.current
    if (!b || !t) return
    const vw = document.documentElement.clientWidth
    const vh = window.innerHeight
    const w = Math.min(300, vw - EDGE * 2)
    t.style.width = `${w}px`
    const left = Math.max(EDGE, Math.min(b.left + b.width / 2 - w / 2, vw - w - EDGE))
    const h = t.offsetHeight
    const below = b.bottom + GAP + h <= vh - EDGE || b.top - GAP - h < EDGE
    t.style.left = `${left}px`
    t.style.top = `${below ? b.bottom + GAP : b.top - GAP - h}px`
    t.dataset.side = below ? 'below' : 'above'
  }

  // A tip that is open closes when the page under it scrolls (it would float away from its "?").
  useEffect(() => {
    if (!open) return
    const close = (e: Event) => {
      if (tip.current?.contains(e.target as Node)) return
      tip.current?.hidePopover?.()
    }
    window.addEventListener('scroll', close, true)
    window.addEventListener('resize', close)
    return () => {
      window.removeEventListener('scroll', close, true)
      window.removeEventListener('resize', close)
    }
  }, [open])

  return (
    <>
      <button
        ref={btn}
        type="button"
        className={`help-tip${open ? ' is-open' : ''}`}
        popoverTarget={id}
        aria-label={`הסבר: ${label}`}
        aria-expanded={open}
        // Inside a <label>: a tap on the "?" must not also move the cursor to the field.
        onClick={(e) => e.stopPropagation()}
      >
        ?
      </button>
      <div
        ref={tip}
        id={id}
        popover="auto"
        className="help-tip__pop"
        onToggle={(e) => {
          const isOpen = (e.nativeEvent as ToggleEvent).newState === 'open'
          setOpen(isOpen)
          if (isOpen) place()
        }}
        // A tap on the text must not reach a <label> around the tip (it would focus the field).
        onClick={(e) => {
          e.preventDefault()
          e.stopPropagation()
        }}
      >
        <b className="help-tip__title">{label}</b>
        <div className="help-tip__text">{children}</div>
      </div>
    </>
  )
}
