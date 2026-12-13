import { useEffect, useRef, useState } from 'react'
import { Icon } from '../../../../components/Icon'
import type { Modeling } from '../../../../lib/modeling'
import { unknownWord } from './labels'

// Small pieces that the tabs of a modeling result share.

/** What every tab gets: the modeling, whether the AI works now, and how to save a change by hand. */
export type TabProps = {
  m: Modeling
  ai: boolean
  /** Saves fields of the modeling (PATCH) and returns the new one. */
  patch: (body: Record<string, unknown>) => Promise<Modeling>
}

export const AI_OFF_HINT = 'הבינה המלאכותית לא זמינה כרגע. אפשר להמשיך לעבוד ידנית, ולנסות שוב מאוחר יותר.'

/** Copies a text; the button says "copied" for a moment. Without clipboard access it asks to copy by hand. */
export function CopyButton({ text, label, className = 'btn btn--outline btn--sm' }: { text: () => string; label: string; className?: string }) {
  const [state, setState] = useState<'idle' | 'done' | 'failed'>('idle')
  const timer = useRef(0)
  useEffect(() => () => window.clearTimeout(timer.current), [])
  const copy = () => {
    const done = (next: 'done' | 'failed') => {
      setState(next)
      window.clearTimeout(timer.current)
      timer.current = window.setTimeout(() => setState('idle'), 2200)
    }
    navigator.clipboard.writeText(text()).then(
      () => done('done'),
      () => done('failed'),
    )
  }
  return (
    <button type="button" className={className} onClick={copy} aria-live="polite">
      <Icon name={state === 'done' ? 'check' : 'copy'} size={15} /> {state === 'done' ? 'הועתק' : state === 'failed' ? 'לא הצלחנו להעתיק. סמנו והעתיקו ידנית' : label}
    </button>
  )
}

/**
 * Something the system could not know (what is seen, when it has only the words). It says so plainly, and gives
 * the customer a short field for what they saw themselves. Their words are saved when they leave the field.
 */
export function Unknown({ m, seenKey, patch, label }: { m: Modeling; seenKey: string; patch: TabProps['patch']; label: string }) {
  const saved = m.seen[seenKey] ?? ''
  const [value, setValue] = useState(saved)
  const [state, setState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle')
  const save = () => {
    if (value.trim() === saved) return
    setState('saving')
    patch({ seen: { [seenKey]: value.trim() } }).then(
      () => setState('saved'),
      () => setState('error'),
    )
  }
  return (
    <div className="mdr-unknown">
      {!saved && <span className="mdr-unknown__tag">{unknownWord(m)}</span>}
      <label className="mdr-unknown__field">
        <span className="visually-hidden">{label}: מה ראיתם?</span>
        <input className="input" value={value} maxLength={300} placeholder="ראיתם את הסרטון? כתבו כאן מה ראיתם" onChange={(e) => setValue(e.target.value)} onBlur={save} dir="auto" />
      </label>
      {saved && state === 'idle' && <small className="mdr-unknown__note">כתבתם בעצמכם</small>}
      {state === 'saving' && <small className="mdr-unknown__note">שומרים…</small>}
      {state === 'saved' && <small className="mdr-unknown__note">נשמר</small>}
      {state === 'error' && (
        <small className="mdr-unknown__note mdr-unknown__note--error" role="alert">
          השמירה לא הצליחה. נסו שוב.
        </small>
      )}
    </div>
  )
}

/** A value with its Hebrew translation under it (when there is one). */
export function Quote({ text, he }: { text: string; he?: string }) {
  return (
    <>
      <q className="mdr-quote" dir="auto">
        {text}
      </q>
      {he && he !== text && <span className="mdr-he">{he}</span>}
    </>
  )
}
