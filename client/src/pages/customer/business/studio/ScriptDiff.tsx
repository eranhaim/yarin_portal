import { useEffect, useRef, useState } from 'react'
import { Icon } from '../../../../components/Icon'
import type { Draft } from './card'
import { diffWords, joinParts, type Change, type ScriptFlow } from './scriptFlow'
import { StateBadge } from './PartStatus'
import './scriptFlow.css'

// The review of the assistant's proposal: for each part, what is there now and what it proposes, with the changed
// words marked. The customer approves or rejects each part, or all of them. Nothing changes before an approval.

const KIND_TITLE = { fill: 'הצעה למילוי השאלות', improve: 'הצעה לשיפור החלקים', merge: 'התשובה שלכם, משולבת בחלק', rewrite: 'הצעה לשינוי בחלק', review: 'שיפור מבדיקת התסריט' } as const

export function Diff({ change, now }: { change: Change; now: string }) {
  const pieces = diffWords(now, change.after)
  return (
    <div className="sf-diff__cols">
      <div className="sf-diff__col">
        <span className="sf-diff__tag">לפני</span>
        <p className="sf-diff__text" dir="auto">
          {now.trim() ? (
            pieces
              .filter((p) => p.kind !== 'ins')
              .map((p, i) =>
                p.kind === 'del' ? (
                  <del key={i}>
                    <span className="visually-hidden">נמחק: </span>
                    {p.text}
                  </del>
                ) : (
                  <span key={i}>{p.text}</span>
                ),
              )
          ) : (
            <span className="sf-diff__empty">(ריק)</span>
          )}
        </p>
      </div>
      <div className="sf-diff__col sf-diff__col--after">
        <span className="sf-diff__tag">אחרי</span>
        <p className="sf-diff__text" dir="auto">
          {change.after.trim() ? (
            pieces
              .filter((p) => p.kind !== 'del')
              .map((p, i) =>
                p.kind === 'ins' ? (
                  <ins key={i}>
                    <span className="visually-hidden">נוסף: </span>
                    {p.text}
                  </ins>
                ) : (
                  <span key={i}>{p.text}</span>
                ),
              )
          ) : (
            <span className="sf-diff__empty">(ריק)</span>
          )}
        </p>
      </div>
    </div>
  )
}

export function ScriptDiff({ draft, flow }: { draft: Draft; flow: ScriptFlow }) {
  const head = useRef<HTMLHeadingElement>(null)
  const wrap = useRef<HTMLDivElement>(null)
  const [busy, setBusy] = useState(false)
  const { proposal, notice, undo } = flow

  // A new proposal: the focus goes to its title (and the panel comes into view).
  useEffect(() => {
    if (!flow.focusTick) return
    const el = head.current
    if (!el) return
    el.focus({ preventScroll: true })
    el.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  }, [flow.focusTick])

  /** Runs an approval or a rejection; the focus stays in the panel (the button that was pressed goes away). */
  async function run(job: () => Promise<void> | void) {
    setBusy(true)
    try {
      await job()
    } finally {
      setBusy(false)
      requestAnimationFrame(() => (head.current ?? wrap.current)?.focus({ preventScroll: true }))
    }
  }

  const all = proposal?.changes.map((c) => c.index) ?? []
  const joined = joinParts(draft.parts)
  const scriptApart = Boolean(draft.script.trim()) && Boolean(joined) && draft.script.trim() !== joined && !proposal

  return (
    <div className="sf-review-wrap" ref={wrap} tabIndex={-1}>
      <p className="sf-notice" role="status" aria-live="polite">
        {notice}
      </p>
      {(undo || scriptApart) && !proposal && notice && (
        <div className="sf-after">
          {undo && (
            <button type="button" className="btn btn--sm btn--ghost" disabled={busy} onClick={() => run(flow.undoLast)}>
              <Icon name="refresh" size={14} />
              ביטול השינוי
            </button>
          )}
          {scriptApart && joined.length <= 6000 && (
            <button type="button" className="btn btn--sm btn--ghost" disabled={busy} onClick={() => run(flow.scriptFromParts)}>
              <Icon name="copy" size={14} />
              להחליף את התסריט בחלקים
            </button>
          )}
        </div>
      )}

      {proposal && (
        <section className="sf-review" aria-labelledby="sf-review-title">
          <div className="sf-review__head">
            <h5 id="sf-review-title" ref={head} tabIndex={-1}>
              <Icon name="sparkles" size={15} />
              {KIND_TITLE[proposal.kind]}
              <span className="sf-review__count">({proposal.changes.length === 1 ? 'חלק אחד' : `${proposal.changes.length} חלקים`})</span>
            </h5>
            <p className="field__hint">שום דבר לא משתנה עד שתאשרו. לפני האישור הראשון נשמרת גרסה, ואפשר לחזור אליה ב״גרסאות״.</p>
            {proposal.local && <p className="field__hint">השילוב נעשה בלי העוזר: התשובה נכנסה כמו שהיא.</p>}
            {proposal.changes.length > 1 && (
              <div className="sf-review__all">
                <button type="button" className="btn btn--sm btn--primary" disabled={busy} onClick={() => run(() => flow.accept(all))}>
                  <Icon name="check" size={14} />
                  אישור הכול
                </button>
                <button type="button" className="btn btn--sm btn--ghost" disabled={busy} onClick={() => run(() => flow.reject(all))}>
                  <Icon name="x" size={14} />
                  דחיית הכול
                </button>
              </div>
            )}
          </div>

          <ol className="sf-review__list">
            {proposal.changes.map((c) => {
              const now = draft.parts[c.index]?.text ?? ''
              const moved = now.trim() !== c.before.trim()
              const state = !c.after.trim() ? 'missing' : c.status === 'complete' ? 'done' : c.status
              return (
                <li key={c.index} className="sf-change">
                  <div className="sf-change__head">
                    <h6>
                      {c.index + 1}. {c.title}
                    </h6>
                    <span className="sf-change__after">
                      אחרי האישור: <StateBadge state={state} />
                    </span>
                  </div>
                  {c.why && <p className="sf-change__why">{c.why}</p>}
                  {moved && (
                    <p className="sf-change__moved" role="note">
                      <Icon name="alert" size={13} />
                      שיניתם את החלק הזה אחרי ההצעה. אישור יחליף את מה שכתבתם עכשיו.
                    </p>
                  )}
                  <Diff change={c} now={now} />
                  {c.question && c.status !== 'complete' && (
                    <p className="sf-change__q">
                      <Icon name="chat" size={13} />
                      עוד חסר: {c.question}
                    </p>
                  )}
                  <div className="sf-change__btns">
                    <button type="button" className="btn btn--sm btn--primary" disabled={busy} aria-label={`אישור: ${c.title}`} onClick={() => run(() => flow.accept([c.index]))}>
                      <Icon name="check" size={14} />
                      אישור
                    </button>
                    <button type="button" className="btn btn--sm btn--ghost" disabled={busy} aria-label={`דחייה: ${c.title}`} onClick={() => run(() => flow.reject([c.index]))}>
                      <Icon name="x" size={14} />
                      דחייה
                    </button>
                  </div>
                </li>
              )
            })}
          </ol>
          {proposal.notes.length > 0 && (
            <ul className="stu-ai__notes">
              {proposal.notes.map((n, i) => (
                <li key={i}>{n}</li>
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  )
}
