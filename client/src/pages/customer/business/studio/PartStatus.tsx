import { useId, useState } from 'react'
import { AutoTextarea } from '../../../../components/AutoTextarea'
import { Icon } from '../../../../components/Icon'
import { api, errorMessage } from '../../../../lib/api'
import type { ContentPart } from '../../../../lib/types'
import type { Draft } from './card'
import { localMerge, partQuestion, partState, STATE_EMOJI, STATE_LABEL, type FilledPart, type PartState, type ScriptFlow } from './scriptFlow'
import './scriptFlow.css'

// The state of each part of the template (🟢 הושלם / 🟡 דורש דיוק / 🔴 חסר מידע) in place of [brackets], the progress
// meter above the parts, and the focused question under a part that is not complete: the customer answers, and
// "שלב בתסריט" weaves the answer into the part (as a proposal to approve, like every change of the assistant).

export function StateBadge({ state }: { state: PartState }) {
  return (
    <span className={`sf-badge sf-badge--${state}`}>
      <span aria-hidden>{STATE_EMOJI[state]}</span>
      {STATE_LABEL[state]}
    </span>
  )
}

export function ScriptProgress({ parts, flow }: { parts: ContentPart[]; flow: ScriptFlow }) {
  const states = parts.map((p, i) => partState(p, flow.flags[i]))
  const total = states.length
  const done = states.filter((s) => s === 'done').length
  const needs = states.filter((s) => s === 'needs').length
  const missing = states.filter((s) => s === 'missing').length
  const label = `${done} מתוך ${total} חלקים הושלמו`
  const pct = total ? Math.round((done / total) * 100) : 0
  return (
    <div className="sf-progress">
      <div className="sf-progress__top">
        <strong id="sf-progress-label">{label}</strong>
        <span className="sf-progress__counts">
          {needs > 0 && (
            <span>
              <span aria-hidden>{STATE_EMOJI.needs}</span> {needs} {STATE_LABEL.needs}
            </span>
          )}
          {missing > 0 && (
            <span>
              <span aria-hidden>{STATE_EMOJI.missing}</span> {missing} {STATE_LABEL.missing}
            </span>
          )}
        </span>
      </div>
      <div className="sf-progress__bar" role="progressbar" aria-labelledby="sf-progress-label" aria-valuemin={0} aria-valuemax={total} aria-valuenow={done} aria-valuetext={label}>
        <span style={{ width: `${pct}%` }} />
      </div>
    </div>
  )
}

type FixProps = { draft: Draft; index: number; flow: ScriptFlow }

/** The focused question of a part that is missing or needs work, with an answer box and "שלב בתסריט". */
export function PartFix({ draft, index, flow }: FixProps) {
  const id = useId()
  const [open, setOpen] = useState(false)
  const [answer, setAnswer] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const part = draft.parts[index]
  if (!part) return null
  const flag = flow.flags[index]
  const state = partState(part, flag)
  if (state === 'done') return null
  const question = partQuestion(part, flag)
  const waiting = flow.proposal?.changes.some((c) => c.index === index)

  async function merge() {
    const text = answer.trim()
    if (!text || !part) return
    setBusy(true)
    setError('')
    try {
      const out = await api<FilledPart>('/me/content/ai/merge', {
        method: 'POST',
        body: {
          title: draft.title,
          hook: draft.hook,
          picks: draft.picks,
          parts: draft.parts.map((p) => ({ title: p.title, question: p.question.slice(0, 600), text: p.text })),
          index,
          question: question.slice(0, 300),
          answer: text,
          videoTypeId: draft.videoTypeId,
          templateId: draft.templateId,
        },
      })
      flow.receive('merge', [{ ...out, index }])
    } catch (err) {
      // Without the assistant, the answer goes in as it is (still as a proposal to approve).
      setError(`${errorMessage(err)} הכנו שילוב פשוט של התשובה: בדקו ואשרו.`)
      flow.receive('merge', [{ index, text: localMerge(part.text, text).slice(0, 2000), status: 'complete', question: '', why: 'התשובה שלכם, כמו שהיא (בלי העוזר)' }], [], true)
    } finally {
      setBusy(false)
    }
    setAnswer('')
    setOpen(false)
  }

  return (
    <div className={`sf-fix sf-fix--${state}`}>
      <p className="sf-fix__q" id={`${id}-q`}>
        <Icon name="chat" size={14} />
        <span>{question}</span>
      </p>
      {waiting ? (
        <p className="field__hint">יש הצעה לחלק הזה שמחכה לאישור, למטה.</p>
      ) : open ? (
        <div className="sf-fix__form">
          <label className="visually-hidden" htmlFor={`${id}-a`}>
            התשובה שלכם לשאלה
          </label>
          <AutoTextarea
            id={`${id}-a`}
            aria-describedby={`${id}-q`}
            rows={2}
            maxLength={1500}
            value={answer}
            placeholder="ענו בקצרה, במילים שלכם"
            autoFocus
            onChange={(e) => setAnswer(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                // Closes the answer box only (not the whole card).
                e.preventDefault()
                e.stopPropagation()
                setOpen(false)
              } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                // Ctrl/Cmd+Enter weaves the answer in (and does not send the whole card).
                e.preventDefault()
                void merge()
              }
            }}
          />
          <div className="sf-fix__btns">
            <button type="button" className="btn btn--sm btn--primary" disabled={!answer.trim() || busy} onClick={merge}>
              {busy ? <span className="spinner" aria-hidden /> : <Icon name="sparkles" size={14} />}
              שלב בתסריט
            </button>
            <button type="button" className="btn btn--sm btn--ghost" disabled={busy} onClick={() => setOpen(false)}>
              ביטול
            </button>
          </div>
          {busy && (
            <p className="field__hint" role="status">
              משלבים את התשובה בחלק…
            </p>
          )}
        </div>
      ) : (
        <button type="button" className="sf-fix__open" onClick={() => setOpen(true)}>
          <Icon name="edit" size={13} />
          לענות על השאלה
        </button>
      )}
      {error && (
        <p className="field__error" role="alert">
          {error}
        </p>
      )}
    </div>
  )
}
