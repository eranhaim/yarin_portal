import { useEffect, useState } from 'react'
import { Icon } from '../../../../components/Icon'
import { api, errorMessage } from '../../../../lib/api'
import { sourceKeyLabel } from '../../../../lib/studio'
import type { ContentPart, MethodItem } from '../../../../lib/types'
import type { Draft } from './card'
import { registerPart } from './partFocus'
import './partHelp.css'

// Help under one question of the writing template (stage 1, items 2 and 3): options built only from the customer's
// own material (mapped by the team to this question, and the answers they already gave), help to phrase what they
// wrote, more options, or writing alone. The customer's text changes only by their click: an option goes in only
// when they pick it, and over what they wrote only after they say so. Without AI, the question works as before.

type Option = { text: string; from: string[] }
type Answer = { options: Option[]; rewrite: string; notes: string[]; missing: string[]; mapped: string[] }
type Mode = 'suggest' | 'phrase' | 'more'

type Props = {
  index: number
  draft: Draft
  /** The card's template (null = gone from the library: no mapping, all the material). */
  template: MethodItem | null
  onAnswer: (text: string) => void
}

const SHOWN_MAX = 15
const ANSWER_MAX = 2000

/** The template's question for a part of the card: by its name, else by its place. */
const stepOf = (template: MethodItem | null, part: ContentPart, index: number) => template?.steps.find((s) => s.title === part.title) ?? template?.steps[index]

export function PartHelp({ index, draft, template, onAnswer }: Props) {
  const part = draft.parts[index]!
  const keys = stepOf(template, part, index)?.sources ?? []
  const keyList = keys.join(',')
  const [busy, setBusy] = useState<Mode | ''>('')
  const [error, setError] = useState('')
  const [options, setOptions] = useState<Option[]>([])
  const [shown, setShown] = useState<string[]>([])
  const [missing, setMissing] = useState<string[]>([])
  /** The phrased answer that waits for "replace". */
  const [preview, setPreview] = useState<{ text: string; notes: string[] } | null>(null)
  /** An option that waits for the customer's choice: add after their text, or instead of it. */
  const [asking, setAsking] = useState<number | null>(null)
  /** The answer before the last change from here, for "undo". */
  const [undo, setUndo] = useState<{ before: string; after: string } | null>(null)
  const [status, setStatus] = useState('')

  useEffect(() => {
    registerPart(index, { title: part.title, keys: keyList ? keyList.split(',') : [] })
    return () => registerPart(index, undefined)
  }, [index, part.title, keyList])

  function reset() {
    setOptions([])
    setMissing([])
    setPreview(null)
    setAsking(null)
    setError('')
  }

  async function ask(mode: Mode) {
    setBusy(mode)
    setError('')
    setStatus('')
    setAsking(null)
    if (mode !== 'phrase') setPreview(null)
    try {
      const out = await api<Answer>('/me/content/ai/part', {
        method: 'POST',
        body: {
          mode,
          templateId: draft.templateId,
          index,
          title: part.title,
          question: part.question,
          answer: part.text,
          parts: draft.parts.map((p) => ({ title: p.title, text: p.text })),
          idea: draft.title.slice(0, 120),
          videoTypeId: draft.videoTypeId,
          picks: draft.picks,
          shown: mode === 'more' ? shown.slice(-SHOWN_MAX) : [],
        },
      })
      setMissing(out.missing)
      if (mode === 'phrase') {
        if (out.rewrite.trim() && out.rewrite.trim() !== part.text.trim()) setPreview({ text: out.rewrite.trim(), notes: out.notes })
        else setStatus('הניסוח שלכם כבר טוב. אין מה לשנות.')
      } else {
        setOptions(out.options)
        setShown((list) => [...list, ...out.options.map((o) => o.text)].slice(-SHOWN_MAX))
        if (!out.options.length && !out.missing.length) setStatus(mode === 'more' ? 'אין עוד אפשרויות שונות מהחומר שלכם.' : 'לא מצאנו אפשרות מתאימה בחומר שלכם.')
      }
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy('')
    }
  }

  function put(text: string, how: 'add' | 'replace') {
    const before = part.text
    const next = how === 'add' && before.trim() ? `${before.trimEnd()}\n${text}` : text
    if (next.length > ANSWER_MAX) {
      setError('התשובה תהיה ארוכה מדי. קצרו אותה ונסו שוב.')
      return
    }
    setUndo({ before, after: next })
    onAnswer(next)
    setAsking(null)
    setStatus(how === 'add' && before.trim() ? 'נוסף בסוף התשובה. אפשר לערוך.' : 'נכנס לתשובה. אפשר לערוך.')
  }

  function pick(i: number) {
    const option = options[i]
    if (!option) return
    if (part.text.trim()) setAsking(asking === i ? null : i)
    else put(option.text, 'replace')
  }

  function alone() {
    reset()
    setStatus('')
    const box = document.getElementById(`stu-part-${index}`)
    if (box instanceof HTMLTextAreaElement) {
      box.focus()
      box.setSelectionRange(box.value.length, box.value.length)
    }
  }

  const hasText = Boolean(part.text.trim())
  const mapped = keys.map(sourceKeyLabel)

  return (
    <div className="ph" data-part-help={index}>
      <div className="ph__row" role="group" aria-label={`עזרה בשאלה: ${part.title}`}>
        <button type="button" className="ph__btn ph__btn--main" disabled={Boolean(busy)} onClick={() => ask('suggest')} title={mapped.length ? `מתוך: ${mapped.join(', ')}` : 'מתוך האווטאר, מי אני והתשובות שכבר כתבתם'}>
          {busy === 'suggest' ? <span className="spinner ph__spin" /> : <Icon name="sparkles" size={14} />}
          הציעו מהמקורות שלי
        </button>
        <button type="button" className="ph__btn" disabled={Boolean(busy) || !hasText} onClick={() => ask('phrase')} title={hasText ? undefined : 'כתבו קודם תשובה, גם במילים פשוטות'}>
          {busy === 'phrase' ? <span className="spinner ph__spin" /> : <Icon name="chat" size={14} />}
          עזרו לנסח
        </button>
        {(options.length > 0 || busy === 'more') && (
          <button type="button" className="ph__btn" disabled={Boolean(busy)} onClick={() => ask('more')}>
            {busy === 'more' ? <span className="spinner ph__spin" /> : <Icon name="refresh" size={14} />}
            עוד אפשרויות
          </button>
        )}
        <button type="button" className="ph__btn ph__btn--quiet" onClick={alone}>
          <Icon name="edit" size={14} />
          כתיבה עצמאית
        </button>
      </div>

      <span className="ph__status" role="status" aria-live="polite">
        {busy ? (busy === 'phrase' ? 'מנסחים…' : mapped.length ? `מחפשים ב: ${mapped.join(', ')}…` : 'מחפשים בחומר שלכם…') : status}
        {!busy && undo && undo.after === part.text && (
          <button
            type="button"
            className="ph__link"
            onClick={() => {
              onAnswer(undo.before)
              setUndo(null)
              setStatus('התשובה חזרה למה שהיה.')
            }}
          >
            לבטל
          </button>
        )}
      </span>
      {error && (
        <span className="field__error" role="alert">
          {error}
        </span>
      )}

      {(options.length > 0 || missing.length > 0) && mapped.length > 0 && <span className="ph__where">לשאלה הזאת מחפשים ב: {mapped.join(', ')}</span>}

      {options.length > 0 && (
        <ul className="ph__opts" aria-label="אפשרויות לתשובה">
          {options.map((o, i) => (
            <li key={`${i}-${o.text}`} className={`ph__opt${asking === i ? ' is-asking' : ''}`}>
              <p className="ph__text">{o.text}</p>
              {o.from.length > 0 && <span className="ph__from">מתוך: {o.from.join(' · ')}</span>}
              {asking === i ? (
                <span className="ph__ask">
                  <span>כבר כתבתם כאן משהו.</span>
                  <button type="button" className="btn btn--sm btn--primary" onClick={() => put(o.text, 'add')}>
                    להוסיף בסוף
                  </button>
                  <button type="button" className="btn btn--sm btn--ghost" onClick={() => put(o.text, 'replace')}>
                    להחליף את מה שכתבתי
                  </button>
                  <button type="button" className="ph__link" onClick={() => setAsking(null)}>
                    ביטול
                  </button>
                </span>
              ) : (
                <button type="button" className="btn btn--sm btn--ghost ph__use" onClick={() => pick(i)}>
                  <Icon name="plus" size={13} />
                  {hasText ? 'הוספה' : 'להכניס'}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      {preview && (
        <div className="ph__preview" role="region" aria-label="הניסוח המוצע">
          <span className="ph__label">הניסוח המוצע</span>
          <p className="ph__text">{preview.text}</p>
          {preview.notes.length > 0 && (
            <ul className="ph__notes">
              {preview.notes.map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
          )}
          <span className="ph__ask">
            <button
              type="button"
              className="btn btn--sm btn--primary"
              onClick={() => {
                put(preview.text, 'replace')
                setPreview(null)
              }}
            >
              החלפה
            </button>
            <button type="button" className="btn btn--sm btn--ghost" onClick={() => setPreview(null)}>
              ביטול
            </button>
          </span>
        </div>
      )}

      {missing.length > 0 && (
        <ul className="ph__missing">
          {missing.map((m) => (
            <li key={m}>
              <Icon name="alert" size={13} />
              {m}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
