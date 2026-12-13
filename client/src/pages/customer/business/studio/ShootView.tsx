import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { Icon } from '../../../../components/Icon'
import { shootPoints, spokenText, type Spoken } from './scriptText'

// The shooting screen (Yarin, stage 2): the whole screen, dark, with big text to read in front of the camera.
// The points or the full script, a bigger or smaller font, and an optional slow scroll (a simple teleprompter):
// space or a tap starts and stops it, Escape closes. The screen stays on while it is open, where the browser can.

export type ShootMode = 'points' | 'script'

type Props = { spoken: Spoken; mode: ShootMode; onClose: () => void }

type Prefs = { size: number; speed: number }
const PREFS_KEY = 'cnt-shoot-view'
const SIZE = { min: 22, max: 72, step: 4 }
const SPEED = { min: 1, max: 10 }
const DEFAULTS: Prefs = { size: 38, speed: 3 }

const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n))

function readPrefs(): Prefs {
  try {
    const raw = JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}') as Partial<Prefs>
    return {
      size: clamp(Number(raw.size) || DEFAULTS.size, SIZE.min, SIZE.max),
      speed: clamp(Number(raw.speed) || DEFAULTS.speed, SPEED.min, SPEED.max),
    }
  } catch {
    return DEFAULTS
  }
}

/** Keeps the screen on while the shooting screen is open (where the browser allows it). */
function useWakeLock() {
  useEffect(() => {
    if (!('wakeLock' in navigator)) return
    let lock: WakeLockSentinel | null = null
    let live = true
    const request = async () => {
      if (document.visibilityState !== 'visible') return
      try {
        const got = await navigator.wakeLock.request('screen')
        if (live) lock = got
        else void got.release()
      } catch {
        // Not allowed (low battery, a frame, an old browser): the screen just follows its own settings.
      }
    }
    void request()
    // The lock ends when the tab is hidden; it comes back with the tab.
    document.addEventListener('visibilitychange', request)
    return () => {
      live = false
      document.removeEventListener('visibilitychange', request)
      lock?.release().catch(() => undefined)
    }
  }, [])
}

export function ShootView({ spoken, mode: initialMode, onClose }: Props) {
  const ref = useRef<HTMLDialogElement>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const [mode, setMode] = useState<ShootMode>(initialMode)
  const [prefs, setPrefs] = useState<Prefs>(readPrefs)
  const [playing, setPlaying] = useState(false)
  const [atEnd, setAtEnd] = useState(false)
  useWakeLock()

  const points = shootPoints(spoken)
  const lines = spokenText(spoken)
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)

  useEffect(() => {
    const dialog = ref.current
    if (dialog && !dialog.open) dialog.showModal()
  }, [])

  useEffect(() => {
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify(prefs))
    } catch {
      // Not kept; the defaults come back next time.
    }
  }, [prefs])

  // The slow scroll: the speed follows the font size, so the reading pace stays the same when the text grows.
  useEffect(() => {
    if (!playing) return
    const node = scroller.current
    if (!node) return
    const perSecond = prefs.speed * prefs.size * 0.22
    let last = performance.now()
    let carry = 0
    let frame = 0
    const step = (now: number) => {
      carry += ((now - last) / 1000) * perSecond
      last = now
      const whole = Math.floor(carry)
      carry -= whole
      if (whole) node.scrollTop += whole
      if (node.scrollTop + node.clientHeight >= node.scrollHeight - 2) {
        setPlaying(false)
        setAtEnd(true)
        return
      }
      frame = requestAnimationFrame(step)
    }
    frame = requestAnimationFrame(step)
    return () => cancelAnimationFrame(frame)
  }, [playing, prefs.speed, prefs.size])

  function toggle() {
    if (!playing && atEnd) {
      scroller.current?.scrollTo({ top: 0 })
      setAtEnd(false)
    }
    setPlaying((p) => !p)
  }

  // A new text starts from the top.
  function show(next: ShootMode) {
    setMode(next)
    setPlaying(false)
    setAtEnd(false)
    scroller.current?.scrollTo({ top: 0 })
  }

  const resize = (by: number) => setPrefs((p) => ({ ...p, size: clamp(p.size + by, SIZE.min, SIZE.max) }))

  function onKey(e: KeyboardEvent<HTMLDialogElement>) {
    const target = e.target as HTMLElement
    // A focused button already answers to space and Enter by itself.
    if (target.tagName === 'BUTTON') return
    if (e.key === ' ' || e.key === 'Spacebar') {
      e.preventDefault()
      toggle()
    } else if (e.key === '+' || e.key === '=') {
      e.preventDefault()
      resize(SIZE.step)
    } else if (e.key === '-' || e.key === '_') {
      e.preventDefault()
      resize(-SIZE.step)
    }
  }

  return (
    <dialog
      ref={ref}
      className={`shoot${playing ? ' is-playing' : ''}`}
      aria-label="מסך צילום"
      onCancel={(e) => {
        // React passes cancel up its own tree: stop it, or the card dialog around this one closes too.
        e.preventDefault()
        e.stopPropagation()
        onClose()
      }}
      onKeyDown={onKey}
    >
      <div
        ref={scroller}
        className="shoot__text"
        style={{ fontSize: `${prefs.size}px` }}
        onClick={toggle}
        onScroll={(e) => {
          const node = e.currentTarget
          if (!playing) setAtEnd(node.scrollTop + node.clientHeight >= node.scrollHeight - 2)
        }}
        tabIndex={0}
        aria-label={playing ? 'הטקסט גולל. לחיצה או רווח עוצרים.' : 'לחיצה או רווח מתחילים גלילה איטית.'}
      >
        {mode === 'points' ? (
          <ol className="shoot__points">
            {points.map((p, i) => (
              <li key={i} className={`shoot__point shoot__point--${p.kind}`}>
                <span className="shoot__mark" aria-hidden>
                  {p.kind === 'hook' ? 'הוק' : p.kind === 'cta' ? 'סיום' : p.n}
                </span>
                <span dir="auto">{p.text}</span>
              </li>
            ))}
          </ol>
        ) : (
          <div className="shoot__script">
            {lines.map((line, i) => (
              <p key={i} dir="auto">
                {line}
              </p>
            ))}
          </div>
        )}
        {!points.length && !lines.length && <p className="shoot__empty">עוד אין טקסט לצילום.</p>}
      </div>

      <div className="shoot__bar" role="toolbar" aria-label="כלי מסך הצילום">
        <button type="button" className="shoot__btn shoot__close" onClick={onClose} aria-label="סגירת מסך הצילום (Escape)">
          <Icon name="x" size={20} />
        </button>
        <div className="shoot__modes" role="group" aria-label="מה מציגים">
          <button type="button" className={`shoot__seg${mode === 'points' ? ' is-on' : ''}`} aria-pressed={mode === 'points'} onClick={() => show('points')}>
            נקודות
          </button>
          <button type="button" className={`shoot__seg${mode === 'script' ? ' is-on' : ''}`} aria-pressed={mode === 'script'} onClick={() => show('script')}>
            תסריט מלא
          </button>
        </div>
        <div className="shoot__group" role="group" aria-label="גודל הטקסט">
          <button type="button" className="shoot__btn" onClick={() => resize(-SIZE.step)} disabled={prefs.size <= SIZE.min} aria-label="טקסט קטן יותר">
            <span aria-hidden>א-</span>
          </button>
          <button type="button" className="shoot__btn" onClick={() => resize(SIZE.step)} disabled={prefs.size >= SIZE.max} aria-label="טקסט גדול יותר">
            <span aria-hidden>א+</span>
          </button>
        </div>
        <button type="button" className="shoot__btn shoot__play" onClick={toggle} aria-label={playing ? 'עצירת הגלילה' : atEnd ? 'מההתחלה' : 'גלילה איטית'}>
          <Icon name={playing ? 'pause' : atEnd ? 'refresh' : 'play'} size={20} />
          <span>{playing ? 'עצירה' : atEnd ? 'מההתחלה' : 'גלילה'}</span>
        </button>
        <label className="shoot__speed">
          <span>מהירות</span>
          <input
            type="range"
            min={SPEED.min}
            max={SPEED.max}
            value={prefs.speed}
            onChange={(e) => setPrefs((p) => ({ ...p, speed: Number(e.target.value) }))}
            aria-valuetext={`מהירות ${prefs.speed} מתוך ${SPEED.max}`}
          />
        </label>
      </div>
    </dialog>
  )
}
