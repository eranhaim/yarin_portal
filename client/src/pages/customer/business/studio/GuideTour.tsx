import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { Icon } from '../../../../components/Icon'
import type { ContentStage } from '../../../../lib/types'
import { CARD_TOUR, type TourStep } from './GuideSteps'

// The guided tour of the content card (8 steps): a ring around one part of the card and a short note beside it, with
// back / next / skip. It lives in the browser's popover layer, so it shows above the card's <dialog>, and a dim layer
// under it keeps the card still while the tour runs. A step whose part is not on screen (no template yet, the assistant
// is off) points at the nearest part that is there, and says what will show up; with nothing at all, the note stands alone.

type Props = {
  steps?: TourStep[]
  /** Opens a section of the card (only its view; the card's stage stays). */
  openStage: (stage: ContentStage) => void
  onClose: () => void
}

type Box = { top: number; left: number; width: number; height: number }

const PAD = 6
const EDGE = 12
const GAP = 12
const PHONE = 640

const visible = (el: Element) => el.getClientRects().length > 0

function sameBox(a: Box | null, b: Box | null) {
  if (!a || !b) return a === b
  return Math.abs(a.top - b.top) < 0.5 && Math.abs(a.left - b.left) < 0.5 && Math.abs(a.width - b.width) < 0.5 && Math.abs(a.height - b.height) < 0.5
}

export function GuideTour({ steps = CARD_TOUR, openStage, onClose }: Props) {
  const titleId = useId()
  const layer = useRef<HTMLDivElement>(null)
  const bubble = useRef<HTMLDivElement>(null)
  const nextBtn = useRef<HTMLButtonElement>(null)
  const target = useRef<Element | null>(null)
  const until = useRef<Element | null>(null)
  const [index, setIndex] = useState(0)
  const [ring, setRing] = useState<Box | null>(null)
  const [spot, setSpot] = useState<{
    top: number
    left: number
    width: number
  } | null>(null)
  const [fallback, setFallback] = useState(false)
  const step = steps[index]
  const last = index === steps.length - 1

  const close = useCallback(() => onClose(), [onClose])
  const go = useCallback((to: number) => setIndex(Math.max(0, Math.min(steps.length - 1, to))), [steps.length])

  // The layer goes to the browser's top layer (above the open <dialog>); the focus moves to "next".
  useLayoutEffect(() => {
    const el = layer.current
    if (el && typeof el.showPopover === 'function' && !el.matches(':popover-open')) el.showPopover()
    const before = document.activeElement as HTMLElement | null
    return () => {
      if (el && typeof el.hidePopover === 'function' && el.matches(':popover-open')) el.hidePopover()
      before?.focus?.({ preventScroll: true })
    }
  }, [])

  // Each step: open its section, then find its part (after the section has drawn) and bring it into view.
  useEffect(() => {
    if (step.stage) openStage(step.stage)
    target.current = null
    until.current = null
    let frame = 0
    // A section that has just opened may draw its parts a little later: look for the first (best) part for up to
    // ~0.5 s before settling for a later one.
    let tries = 0
    const find = () => {
      const root = layer.current?.closest('dialog') ?? document
      let found: Element | undefined
      let at = 0
      for (const [i, sel] of step.targets.entries()) {
        found = [...root.querySelectorAll(sel)].find(visible)
        at = i
        if (found) break
      }
      if ((at > 0 || !found) && tries++ < 30) {
        frame = requestAnimationFrame(find)
        return
      }
      target.current = found ?? null
      const end = found && step.until ? found.querySelector(step.until) : null
      until.current = end && visible(end) ? end : null
      setFallback(Boolean(found) && at > 0)
      const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
      // A tall part shows from its top (the center of it says little); a short one goes to the middle.
      const tall = found ? found.getBoundingClientRect().height > window.innerHeight * 0.55 : false
      found?.scrollIntoView({
        block: tall ? 'start' : 'center',
        behavior: reduce ? 'auto' : 'smooth',
      })
    }
    frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(find)
    })
    return () => cancelAnimationFrame(frame)
    // openStage is stable enough for a step; the step object changes only with the index.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [index])

  // The ring and the note follow the part while the card scrolls or changes size (one measure a frame, only while open).
  useEffect(() => {
    let frame = 0
    let lastRing: Box | null = null
    let lastSpot: { top: number; left: number; width: number } | null = null
    const tick = () => {
      const vw = document.documentElement.clientWidth
      const vh = window.innerHeight
      const el = target.current
      let box: Box | null = null
      if (el && el.isConnected) {
        const r = el.getBoundingClientRect()
        const end = until.current?.isConnected ? until.current.getBoundingClientRect().bottom : r.bottom
        const top = Math.max(EDGE / 2, r.top - PAD)
        const bottom = Math.min(vh - EDGE / 2, Math.min(end, r.bottom) + PAD)
        const left = Math.max(EDGE / 2, r.left - PAD)
        const right = Math.min(vw - EDGE / 2, r.right + PAD)
        if (bottom > top && right > left) box = { top, left, width: right - left, height: bottom - top }
      }
      const b = bubble.current
      const bw = Math.min(vw < PHONE ? vw - EDGE * 2 : 360, vw - EDGE * 2)
      const bh = b?.offsetHeight ?? 0
      let next: { top: number; left: number; width: number }
      if (!box) {
        next = {
          width: bw,
          left: (vw - bw) / 2,
          top: Math.max(EDGE, (vh - bh) / 2),
        }
      } else {
        // Below the part, or above it; a part taller than the screen keeps the note at the bottom.
        const below = box.top + box.height + GAP
        const above = box.top - GAP - bh
        const top = below + bh <= vh - EDGE ? below : above >= EDGE ? above : vh - EDGE - bh
        // RTL: the note lines up with the part's right edge, inside the screen.
        const left = vw < PHONE ? EDGE : Math.max(EDGE, Math.min(box.left + box.width - bw, vw - bw - EDGE))
        next = { top: Math.max(EDGE, top), left, width: bw }
      }
      if (!sameBox(box, lastRing)) {
        lastRing = box
        setRing(box)
      }
      if (!lastSpot || Math.abs(lastSpot.top - next.top) > 0.5 || Math.abs(lastSpot.left - next.left) > 0.5 || lastSpot.width !== next.width) {
        lastSpot = next
        setSpot(next)
      }
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [])

  // Keys: Escape ends the tour (and only the tour, not the card); the arrows move (RTL: left is forward); Tab stays in the note.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        close()
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault()
        e.stopPropagation()
        const forward = e.key === 'ArrowLeft'
        if (forward && last) close()
        else go(index + (forward ? 1 : -1))
      } else if (e.key === 'Tab') {
        const items = [...(bubble.current?.querySelectorAll<HTMLElement>('button:not([disabled])') ?? [])]
        if (!items.length) return
        const at = items.indexOf(document.activeElement as HTMLElement)
        e.preventDefault()
        items[(at + (e.shiftKey ? -1 : 1) + items.length) % items.length].focus()
      }
    }
    document.addEventListener('keydown', onKey, true)
    return () => document.removeEventListener('keydown', onKey, true)
  }, [close, go, index, last])

  // The note is hidden until it has a place; then "next" gets the focus (once: later steps keep the same button).
  const placed = spot !== null
  useEffect(() => {
    if (placed) nextBtn.current?.focus({ preventScroll: true })
  }, [placed])

  const style: CSSProperties = spot ? { top: spot.top, left: spot.left, width: spot.width } : { visibility: 'hidden' }

  return (
    <div ref={layer} className={`gt${ring ? '' : ' gt--alone'}`} popover="manual" data-testid="card-tour">
      {ring && (
        <div
          className="gt__ring"
          style={{
            top: ring.top,
            left: ring.left,
            width: ring.width,
            height: ring.height,
          }}
          aria-hidden
        />
      )}
      <div ref={bubble} className="gt__note" style={style} role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <div className="gt__top">
          <span className="gt__count">
            {index + 1} מתוך {steps.length}
          </span>
          <button type="button" className="gt__skip" onClick={close}>
            דלגו על הסיור
          </button>
        </div>
        <h3 className="gt__title" id={titleId}>
          {step.title}
        </h3>
        <p className="gt__text" aria-live="polite">
          {step.text}
          {fallback && step.missing && <span className="gt__missing">{step.missing}</span>}
        </p>
        <div className="gt__dots" aria-hidden>
          {steps.map((s, i) => (
            <span key={s.title} className={i === index ? 'is-on' : i < index ? 'is-done' : ''} />
          ))}
        </div>
        <div className="gt__btns">
          <button ref={nextBtn} type="button" className="btn btn--sm btn--game" onClick={() => (last ? close() : go(index + 1))}>
            {last ? 'סיום' : 'הבא'}
            {!last && <Icon name="chevronLeft" size={15} />}
          </button>
          {index > 0 && (
            <button type="button" className="btn btn--sm btn--ghost-light" onClick={() => go(index - 1)}>
              <Icon name="chevronRight" size={15} />
              הקודם
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
