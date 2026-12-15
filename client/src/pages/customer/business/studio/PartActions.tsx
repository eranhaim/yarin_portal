import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import { Icon, type IconName } from '../../../../components/Icon'
import { api, errorMessage } from '../../../../lib/api'
import { loadStudio } from '../../../../lib/studio'
import type { Draft } from './card'
import { partState, type FilledPart, type ScriptFlow } from './scriptFlow'
import './partActions.css'

// Stage 2: actions on one written part of the template (shorten, expand, simplify, more emotion, more personal, an
// example from life). The assistant's text never goes in by itself: it comes as a proposal (before and after) in the
// review panel, and the customer approves or rejects it. On a computer the actions are a row of chips; on a phone, one
// "פעולות" button opens them as a menu. Without the assistant the same actions stay: each one shows how to do it by
// hand (a short tip), so the customer is never left without a next step.

export type RewriteAction = 'shorten' | 'expand' | 'simplify' | 'emotion' | 'personal' | 'example'

/** `byHand`: how the customer does the same change alone, when the assistant is off. */
const ACTIONS: { action: RewriteAction; label: string; icon: IconName; hint: string; byHand: string }[] = [
  { action: 'shorten', label: 'קיצור', icon: 'scissors', hint: 'אותו רעיון, בפחות מילים', byHand: 'מחקו משפט שחוזר על רעיון שכבר נאמר, ומילים כמו ״בעצם״ ו״למעשה״. רעיון אחד בכל משפט.' },
  { action: 'expand', label: 'הרחבה', icon: 'plus', hint: 'עוד משפט או שניים, רק ממה שכתבתם ובחרתם', byHand: 'הוסיפו משפט אחד: מה קרה אחר כך, או למה זה חשוב. רק ממה שבאמת קרה.' },
  { action: 'simplify', label: 'פישוט', icon: 'list', hint: 'משפטים קצרים ומילים של יום-יום', byHand: 'פרקו משפט ארוך לשניים, והחליפו מילה מקצועית במילה של יום-יום.' },
  { action: 'emotion', label: 'חיזוק רגשי', icon: 'heart', hint: 'לתת שם לרגש, בלי דרמה שאין', byHand: 'תנו שם לרגש: מה הרגשתם, או מה הלקוח הרגיש, באותו רגע. בלי להגזים.' },
  { action: 'personal', label: 'יותר אישי', icon: 'mic', hint: 'בגוף ראשון, כמו שיחה עם צופה אחד', byHand: 'כתבו בגוף ראשון, כאילו אתם מדברים עם אדם אחד: ״אני״, ״אתה״, ״את״.' },
  { action: 'example', label: 'דוגמה מהחיים', icon: 'pin', hint: 'דוגמה אמיתית מהחומר שלכם, לא ממוצאת', byHand: 'הוסיפו מקרה אחד אמיתי מהעבודה שלכם, עם פרט אחד שזוכרים.' },
]

const LABEL = Object.fromEntries(ACTIONS.map((a) => [a.action, a.label])) as Record<RewriteAction, string>

/** Whether the assistant works for this customer (the studio data is loaded once per visit). */
function useAiWorks(): boolean | null {
  const [works, setWorks] = useState<boolean | null>(null)
  useEffect(() => {
    let live = true
    loadStudio()
      .then((s) => live && setWorks(s.ai.works))
      .catch(() => live && setWorks(false))
    return () => {
      live = false
    }
  }, [])
  return works
}

type Props = { draft: Draft; index: number; flow: ScriptFlow }

export function PartActions({ draft, index, flow }: Props) {
  const id = useId()
  const works = useAiWorks()
  const [busy, setBusy] = useState<RewriteAction | null>(null)
  const [error, setError] = useState('')
  const [open, setOpen] = useState(false)
  /** Without the assistant: the action whose "how to do it by hand" tip shows. */
  const [tip, setTip] = useState<RewriteAction | null>(null)
  const wrap = useRef<HTMLDivElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const toggle = useRef<HTMLButtonElement>(null)
  const part = draft.parts[index]

  // The phone menu closes on a tap outside it.
  useEffect(() => {
    if (!open) return
    const onDown = (e: PointerEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', onDown)
    return () => document.removeEventListener('pointerdown', onDown)
  }, [open])

  // The first item takes the focus when the menu opens.
  useEffect(() => {
    if (open) menu.current?.querySelector<HTMLButtonElement>('[role=menuitem]')?.focus()
  }, [open])

  if (!part || !part.text.trim() || works === null) return null
  const waiting = flow.proposal?.changes.some((c) => c.index === index) ?? false

  async function run(action: RewriteAction) {
    if (!part) return
    setOpen(false)
    // The assistant is off: the action shows how to do the change by hand.
    if (!works) {
      setTip((t) => (t === action ? null : action))
      return
    }
    setBusy(action)
    setError('')
    try {
      const out = await api<FilledPart>('/me/content/ai/rewrite', {
        method: 'POST',
        body: {
          action,
          title: draft.title,
          hook: draft.hook,
          picks: draft.picks,
          parts: draft.parts.map((p) => ({ title: p.title, question: p.question.slice(0, 600), text: p.text })),
          index,
          videoTypeId: draft.videoTypeId,
          templateId: draft.templateId,
        },
      })
      flow.receive('rewrite', [{ ...out, index, why: out.why ? `${LABEL[action]}: ${out.why}` : LABEL[action] }])
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(null)
    }
  }

  function onMenuKey(e: KeyboardEvent) {
    const items = [...(menu.current?.querySelectorAll<HTMLButtonElement>('[role=menuitem]') ?? [])]
    const at = items.indexOf(document.activeElement as HTMLButtonElement)
    if (e.key === 'Escape') {
      // Closes the menu only (not the whole card).
      e.preventDefault()
      e.stopPropagation()
      setOpen(false)
      toggle.current?.focus()
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      const next = (at + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length
      items[next]?.focus()
    } else if (e.key === 'Home' || e.key === 'End') {
      e.preventDefault()
      items[e.key === 'Home' ? 0 : items.length - 1]?.focus()
    } else if (e.key === 'Tab') setOpen(false)
  }

  const disabled = Boolean(busy) || waiting
  const reason = waiting ? 'יש הצעה לחלק הזה שמחכה לאישור, למטה' : undefined

  return (
    <div className="pa" ref={wrap}>
      <div className="pa__row" role="group" aria-label={`פעולות על „${part.title}”`}>
        <span className="pa__lead" aria-hidden>
          לשנות:
        </span>
        {ACTIONS.map((a) => (
          <button key={a.action} type="button" className={`pa__chip${tip === a.action ? ' is-on' : ''}`} disabled={disabled} aria-pressed={works ? undefined : tip === a.action} title={reason ?? a.hint} onClick={() => run(a.action)}>
            {busy === a.action ? <span className="spinner pa__spin" aria-hidden /> : <Icon name={a.icon} size={13} />}
            {a.label}
          </button>
        ))}
      </div>

      <div className="pa__phone">
        <button
          ref={toggle}
          type="button"
          className="pa__chip pa__toggle"
          aria-haspopup="menu"
          aria-expanded={open}
          aria-controls={`${id}-menu`}
          disabled={disabled}
          title={reason}
          onClick={() => setOpen((o) => !o)}
        >
          {busy ? <span className="spinner pa__spin" aria-hidden /> : <Icon name={works ? 'sparkles' : 'bulb'} size={13} />}
          {busy ? `${LABEL[busy]}…` : works ? 'פעולות' : 'איך לשפר'}
          <Icon name="chevronDown" size={13} />
        </button>
        {open && (
          <div className="pa__menu" role="menu" id={`${id}-menu`} ref={menu} aria-label={`פעולות על „${part.title}”`} onKeyDown={onMenuKey}>
            {ACTIONS.map((a) => (
              <button key={a.action} type="button" role="menuitem" className="pa__item" onClick={() => run(a.action)}>
                <Icon name={a.icon} size={15} />
                <span>
                  <b>{a.label}</b>
                  <small>{a.hint}</small>
                </span>
              </button>
            ))}
          </div>
        )}
      </div>

      {!works && tip && (
        <p className="pa__tip" role="status">
          <Icon name="bulb" size={14} />
          <span>
            <b>{LABEL[tip]}, לבד:</b> {ACTIONS.find((a) => a.action === tip)?.byHand} <small>העוזר לא זמין כרגע, אז השינוי נשאר בידיים שלכם.</small>
          </span>
        </p>
      )}
      {busy && (
        <p className="field__hint pa__status" role="status">
          העוזר עובד על „{LABEL[busy]}”. ההצעה תופיע למטה, לאישור שלכם.
        </p>
      )}
      {/* PartFix says it under a part that is not complete. */}
      {waiting && !busy && partState(part, flow.flags[index]) === 'done' && <p className="field__hint pa__status">יש הצעה לחלק הזה שמחכה לאישור, למטה.</p>}
      {error && (
        <p className="field__error" role="alert">
          {error}
        </p>
      )}
    </div>
  )
}
