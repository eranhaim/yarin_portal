import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { Icon, type IconName } from '../../../../components/Icon'
import { spokenSeconds, wordCount } from './card'
import { formatSeconds, pointsText, shootPoints, spokenText, type ScriptView, type Spoken } from './scriptText'
import './scriptViews.css'

// Stage 2 of the script work (Yarin, stage 2): three ways to look at the same card. "שאלות" is the template with its
// questions, "תסריט מלא" is the hook, the script and the call to action as one text, and "נקודות לצילום" is a short
// list to hold in front of the camera (scriptText.ts builds it from the customer's own words, without the assistant).

const VIEWS: { view: ScriptView; label: string; icon: IconName }[] = [
  { view: 'questions', label: 'שאלות', icon: 'list' },
  { view: 'script', label: 'תסריט מלא', icon: 'file' },
  { view: 'points', label: 'נקודות לצילום', icon: 'video' },
]

async function copyToClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    // An older browser, or no permission: the hidden text box way.
    const box = document.createElement('textarea')
    box.value = text
    box.setAttribute('readonly', '')
    box.style.position = 'fixed'
    box.style.opacity = '0'
    // Inside a modal <dialog> the rest of the page is inert, so the box goes next to the button that was pressed.
    ;(document.activeElement?.parentElement ?? document.body).appendChild(box)
    box.select()
    let ok = false
    try {
      ok = document.execCommand('copy')
    } catch {
      ok = false
    }
    box.remove()
    return ok
  }
}

/** A "העתקה" button that says "הועתק" for a moment. */
export function CopyButton({ text, label = 'העתקה' }: { text: string; label?: string }) {
  const [state, setState] = useState<'idle' | 'done' | 'failed'>('idle')
  const timer = useRef<number | undefined>(undefined)
  useEffect(() => () => window.clearTimeout(timer.current), [])
  async function copy() {
    const ok = await copyToClipboard(text)
    setState(ok ? 'done' : 'failed')
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setState('idle'), 2200)
  }
  return (
    <button type="button" className={`crm-chip-btn sv-copy${state === 'done' ? ' is-done' : ''}`} onClick={copy} disabled={!text.trim()}>
      <Icon name={state === 'done' ? 'check' : 'copy'} size={14} />
      <span aria-live="polite">{state === 'done' ? 'הועתק' : state === 'failed' ? 'לא הועתק, נסו שוב' : label}</span>
    </button>
  )
}

/** The words and the time of everything said in front of the camera. */
export function SpokenMeter({ spoken }: { spoken: Spoken }) {
  const text = spokenText(spoken)
  const words = wordCount(text)
  return (
    <p className="sv-meter" title="ההוק, התסריט והקריאה לפעולה יחד, בקצב דיבור רגיל">
      <Icon name="clock" size={14} />
      {words ? (
        <>
          <b>{words}</b> מילים · בערך <b>{formatSeconds(spokenSeconds(text))}</b> מול המצלמה
        </>
      ) : (
        'עוד אין טקסט לצילום'
      )}
    </p>
  )
}

type TabsProps = { view: ScriptView; onView: (view: ScriptView) => void; spoken: Spoken; panelId: string }

/** The switch between the three views, with the words and time beside it. */
export function ScriptViewTabs({ view, onView, spoken, panelId }: TabsProps) {
  const refs = useRef<(HTMLButtonElement | null)[]>([])

  function onKey(e: KeyboardEvent<HTMLDivElement>) {
    const i = VIEWS.findIndex((v) => v.view === view)
    // The page is right to left: the left arrow goes to the next tab.
    const step = { ArrowLeft: 1, ArrowRight: -1 }[e.key]
    let next = step === undefined ? -1 : (i + step + VIEWS.length) % VIEWS.length
    if (e.key === 'Home') next = 0
    if (e.key === 'End') next = VIEWS.length - 1
    if (next < 0) return
    e.preventDefault()
    onView(VIEWS[next]!.view)
    refs.current[next]?.focus()
  }

  return (
    <div className="sv-bar">
      <div className="sv-tabs" role="tablist" aria-label="תצוגת התסריט" onKeyDown={onKey}>
        {VIEWS.map((v, i) => (
          <button
            key={v.view}
            ref={(node) => {
              refs.current[i] = node
            }}
            type="button"
            role="tab"
            id={`${panelId}-tab-${v.view}`}
            aria-selected={view === v.view}
            aria-controls={panelId}
            tabIndex={view === v.view ? 0 : -1}
            className={`sv-tab${view === v.view ? ' is-on' : ''}`}
            onClick={() => onView(v.view)}
          >
            <Icon name={v.icon} size={15} />
            {v.label}
          </button>
        ))}
      </div>
      <SpokenMeter spoken={spoken} />
    </div>
  )
}

/** The tools above the full script: copy all of it, or open the shooting screen. */
export function ScriptToolbar({ spoken, onShoot }: { spoken: Spoken; onShoot: () => void }) {
  const text = spokenText(spoken)
  return (
    <div className="sv-tools">
      <p className="sv-tools__hint">ההוק, התסריט והקריאה לפעולה, ברצף אחד. כל שינוי כאן נשמר באותו כרטיס.</p>
      <div className="sv-tools__btns">
        <CopyButton text={text} label="העתקת הכול" />
        <button type="button" className="crm-chip-btn" onClick={onShoot} disabled={!text}>
          <Icon name="fullscreen" size={14} />
          מסך צילום
        </button>
      </div>
    </div>
  )
}

/** The "נקודות לצילום" view: read only, built from the card's own text. */
export function ScriptPoints({ spoken, onShoot, onEdit }: { spoken: Spoken; onShoot: () => void; onEdit: () => void }) {
  const points = shootPoints(spoken)
  const fromParts = !spoken.script.trim() && points.some((p) => p.kind === 'body')
  if (!points.length) {
    return (
      <div className="sv-points sv-points--empty">
        <Icon name="video" size={22} />
        <p>עוד אין מה להציג. כתבו הוק ותסריט, או ענו על השאלות, והנקודות יופיעו כאן.</p>
        <button type="button" className="btn btn--sm btn--ghost" onClick={onEdit}>
          <Icon name="edit" size={14} />
          לכתיבה
        </button>
      </div>
    )
  }
  return (
    <div className="sv-points">
      <div className="sv-tools">
        <p className="sv-tools__hint">
          {fromParts ? 'הנקודות נבנו מהתשובות לשאלות (עוד אין תסריט).' : 'משפט ראשון מכל שורה בתסריט.'} כדי לשנות, ערכו את הטקסט ב״תסריט מלא״.
        </p>
        <div className="sv-tools__btns">
          <CopyButton text={pointsText(points)} />
          <button type="button" className="crm-chip-btn" onClick={onShoot}>
            <Icon name="fullscreen" size={14} />
            מסך צילום
          </button>
        </div>
      </div>
      <ol className="sv-list">
        {points.map((p, i) => (
          <li key={i} className={`sv-point sv-point--${p.kind}`}>
            <span className="sv-point__mark" aria-hidden>
              {p.kind === 'hook' ? <Icon name="flame" size={14} /> : p.kind === 'cta' ? <Icon name="megaphone" size={14} /> : p.n}
            </span>
            <span className="sv-point__body">
              {p.label && <small>{p.label}</small>}
              <span dir="auto">{p.text}</span>
            </span>
          </li>
        ))}
      </ol>
    </div>
  )
}
