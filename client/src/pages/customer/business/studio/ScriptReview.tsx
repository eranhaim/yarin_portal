import { useRef, useState } from 'react'
import { Icon } from '../../../../components/Icon'
import { api, errorMessage } from '../../../../lib/api'
import { GOAL_LABEL } from '../../../../lib/studio'
import type { StudioData } from '../../../../lib/types'
import type { Draft, SetDraft } from './card'
import { Diff } from './ScriptDiff'
import type { ScriptFlow } from './scriptFlow'
import {
  checkable,
  fixApplied,
  fixFresh,
  joinReview,
  localReview,
  noCtaChosen,
  snapshotOf,
  targetLabel,
  targetText,
  type AiReview,
  type Fix,
  type Point,
  type Review,
  type Snapshot,
  type Target,
} from './reviewRules'
import './scriptReview.css'

// "בדקו את התסריט שלי" (Stage 2): three cards: what already works, what to strengthen (each point leads to its part)
// and improvements. The rule checks show at once; the assistant adds depth when it is on. "החלו שיפור" never writes:
// a part goes to the approval panel of the parts, and the hook, the script or the call to action open "לפני / אחרי"
// here, with "אישור" and "דחייה".

type Props = {
  draft: Draft
  set: SetDraft
  studio: StudioData
  flow?: ScriptFlow
}

type Run = { seen: Snapshot; local: Review; ai: AiReview | null; busy: boolean; error: string }

/** Moves the focus to the field of a target, in the open card. */
function focusTarget(from: HTMLElement | null, t: Target) {
  const root: ParentNode = from?.closest('dialog') ?? document
  let el: HTMLElement | null = null
  if (t.kind === 'hook') el = root.querySelector('#cnt-hook')
  else if (t.kind === 'part') el = root.querySelector(`#stu-part-${t.index}`)
  else if (t.kind === 'script') el = root.querySelector('textarea[aria-label="תסריט"]')
  else {
    const label = [...root.querySelectorAll('.field__label')].find((l) => l.textContent?.trim().startsWith('קריאה לפעולה'))
    el = label?.closest('.field')?.querySelector('input, textarea') ?? null
  }
  if (!el) return
  el.scrollIntoView({ block: 'center', behavior: 'smooth' })
  el.focus({ preventScroll: true })
}

export function ScriptReview({ draft, set, studio, flow }: Props) {
  const [run, setRun] = useState<Run | null>(null)
  /** The fix whose "לפני / אחרי" is open (hook, script, call to action). */
  const [open, setOpen] = useState<string | null>(null)
  /** What each handled fix left: rejected, sent to the parts panel, or approved here (with the text before, for "ביטול"). */
  const [handled, setHandled] = useState<Record<string, { how: 'rejected' | 'sent' | 'approved'; undo?: string }>>({})
  const [notice, setNotice] = useState('')
  const box = useRef<HTMLDivElement>(null)
  const aiOn = studio.ai.works
  const can = checkable(draft)

  async function check() {
    const seen = snapshotOf(draft)
    const local = localReview(draft, flow?.flags)
    setRun({ seen, local, ai: null, busy: aiOn, error: '' })
    setOpen(null)
    setHandled({})
    setNotice('')
    requestAnimationFrame(() => box.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }))
    if (!aiOn) return
    const withTemplate = Boolean(draft.templateId && draft.parts.length)
    try {
      const ai = await api<AiReview>('/me/content/ai/review', {
        method: 'POST',
        body: {
          title: draft.title,
          goal: draft.goal ? GOAL_LABEL[draft.goal] : '',
          hook: draft.hook,
          script: draft.script,
          cta: draft.cta,
          noCta: noCtaChosen(draft),
          picks: draft.picks,
          parts: withTemplate ? draft.parts.map((p) => ({ title: p.title, question: p.question.slice(0, 600), text: p.text })) : [],
          checks: local.gaps.map((g) => g.text).slice(0, 20),
          videoTypeId: draft.videoTypeId,
          templateId: withTemplate ? draft.templateId : null,
        },
      })
      setRun((r) => (r && r.seen === seen ? { ...r, ai, busy: false } : r))
    } catch (err) {
      setRun((r) => (r && r.seen === seen ? { ...r, busy: false, error: errorMessage(err) } : r))
    }
  }

  const review = run ? joinReview(run.local, run.ai, run.seen) : null
  const now = snapshotOf(draft)
  const changed = Boolean(run && (['hook', 'cta', 'script'] as const).some((k) => run.seen[k].trim() !== now[k].trim()))
  const partsChanged = Boolean(run && (run.seen.parts.length !== now.parts.length || run.seen.parts.some((p, i) => p.trim() !== (now.parts[i] ?? '').trim())))

  /** "החלו שיפור": a part goes to the approval panel of the parts; the other targets open "לפני / אחרי" here. */
  function apply(f: Fix) {
    if (f.target.kind === 'part' && flow) {
      flow.receive('review', [{ index: f.target.index, text: f.after, status: 'complete', question: '', why: f.why || f.title }])
      setHandled((h) => ({ ...h, [f.id]: { how: 'sent' } }))
      setNotice('ההצעה מחכה לאישור שלכם בחלונית ההצעות, ליד השאלות. שום דבר לא משתנה בלי אישור.')
      return
    }
    setOpen((o) => (o === f.id ? null : f.id))
  }

  async function approve(f: Fix) {
    const before = targetText(draft, f.target)
    if (f.target.kind === 'script') await flow?.keep('לפני בדיקת התסריט')
    if (f.target.kind === 'hook') set('hook', f.after.slice(0, 300))
    else if (f.target.kind === 'cta') set('cta', f.after.slice(0, 300))
    else if (f.target.kind === 'script') set('script', f.after.slice(0, 6000))
    setHandled((h) => ({ ...h, [f.id]: { how: 'approved', undo: before } }))
    setOpen(null)
    setNotice('השינוי נכנס לכרטיס. כדי לשמור, לחצו ״שמירה״.')
  }

  function undo(f: Fix) {
    const was = handled[f.id]?.undo
    if (was === undefined || !fixApplied(draft, f)) return
    if (f.target.kind === 'hook') set('hook', was)
    else if (f.target.kind === 'cta') set('cta', was)
    else if (f.target.kind === 'script') set('script', was)
    setHandled((h) => ({ ...h, [f.id]: { how: 'rejected' } }))
    setNotice('השינוי בוטל. הטקסט חזר למה שהיה.')
  }

  function reject(f: Fix) {
    setHandled((h) => ({ ...h, [f.id]: { how: 'rejected' } }))
    setOpen(null)
  }

  const jump = (t?: Target) =>
    t ? (
      <button type="button" className="sr-target" onClick={(e) => focusTarget(e.currentTarget, t)} title="מעבר לשדה">
        {targetLabel(draft, t)}
        <Icon name="chevronLeft" size={12} />
      </button>
    ) : null

  const pointList = (points: Point[], empty: string) =>
    points.length ? (
      <ul className="sr-list">
        {points.map((p, i) => (
          <li key={i}>
            <span>
              {p.text}
              {p.ai && <span className="sr-ai" title="מהעוזר">העוזר</span>}
            </span>
            {jump(p.target)}
          </li>
        ))}
      </ul>
    ) : (
      <p className="sr-empty">{empty}</p>
    )

  function fixCard(f: Fix) {
    const state = handled[f.id]
    const applied = fixApplied(draft, f)
    const fresh = fixFresh(draft, f)
    const isOpen = open === f.id && fresh && !applied
    return (
      <li key={f.id} className={`sr-fix${applied ? ' is-done' : ''}`}>
        <div className="sr-fix__head">
          <b>{f.title}</b>
          {f.ai && <span className="sr-ai" title="מהעוזר">העוזר</span>}
          {jump(f.target)}
        </div>
        {f.why && <p className="sr-fix__why">{f.why}</p>}
        {isOpen && (
          <div className="sr-fix__diff">
            <Diff change={{ index: -1, title: f.title, before: f.before, after: f.after, why: f.why, status: 'complete', question: '' }} now={targetText(draft, f.target)} />
            <div className="sf-change__btns">
              <button type="button" className="btn btn--sm btn--primary" onClick={() => void approve(f)}>
                <Icon name="check" size={14} />
                אישור
              </button>
              <button type="button" className="btn btn--sm btn--ghost" onClick={() => reject(f)}>
                <Icon name="x" size={14} />
                דחייה
              </button>
            </div>
          </div>
        )}
        <div className="sr-fix__foot">
          {applied ? (
            <>
              <span className="sr-done">
                <Icon name="check" size={13} />
                הוחל
              </span>
              {state?.how === 'approved' && state.undo !== undefined && (
                <button type="button" className="crm-quick-days__btn" onClick={() => undo(f)}>
                  <Icon name="refresh" size={13} />
                  ביטול
                </button>
              )}
            </>
          ) : !fresh ? (
            <span className="sr-stale">הטקסט כאן השתנה מאז הבדיקה. בדקו שוב כדי לקבל הצעה עדכנית.</span>
          ) : state?.how === 'rejected' ? (
            <span className="sr-stale">נדחה. הטקסט שלכם נשאר כמו שהוא.</span>
          ) : state?.how === 'sent' && flow?.proposal?.changes.some((c) => f.target.kind === 'part' && c.index === f.target.index) ? (
            <span className="sr-wait">
              <Icon name="clock" size={13} />
              מחכה לאישור בחלונית ההצעות
            </span>
          ) : (
            !isOpen && (
              <button type="button" className="btn btn--sm btn--ghost sr-apply" onClick={() => apply(f)}>
                <Icon name="sparkles" size={14} />
                החלו שיפור
              </button>
            )
          )}
        </div>
      </li>
    )
  }

  return (
    <div className="sr" ref={box}>
      <div className="sr__bar">
        <button type="button" className="btn btn--sm sr__go" disabled={!can || Boolean(run?.busy)} title={can ? undefined : 'כתבו קודם הוק, תסריט או תשובה לשאלה'} onClick={() => void check()}>
          {run?.busy ? <span className="spinner" aria-hidden /> : <Icon name="list" size={14} />}
          {run ? 'לבדוק שוב' : 'בדקו את התסריט שלי'}
        </button>
        <span className="sr__hint">{can ? 'מה עובד, מה לחזק, ומה אפשר לשפר. שום דבר לא משתנה בלי אישור שלכם.' : 'כתבו קודם הוק, תסריט או תשובה לשאלה, ואז נבדוק.'}</span>
      </div>

      {review && run && (
        <div className="sr__out" aria-live="polite">
          {(changed || partsChanged) && <p className="sr__changed">התסריט השתנה מאז הבדיקה. כדי לבדוק את הגרסה החדשה, לחצו ״לבדוק שוב״.</p>}
          {run.busy && (
            <p className="field__hint sr__status">
              <span className="spinner" aria-hidden /> הבדיקה המהירה מוכנה. העוזר קורא את התסריט ומוסיף עומק…
            </p>
          )}
          {run.error && <p className="field__error">העוזר לא הצליח הפעם ({run.error}). הבדיקה המהירה למטה עדיין נכונה.</p>}

          <section className="sr-card sr-card--good" aria-labelledby="sr-good">
            <h5 id="sr-good">
              <Icon name="check" size={15} />
              מה כבר עובד
            </h5>
            {pointList(review.strengths, 'עוד אין מה לציין. אחרי שתכתבו עוד, בדקו שוב.')}
          </section>

          <section className="sr-card sr-card--gap" aria-labelledby="sr-gap">
            <h5 id="sr-gap">
              <Icon name="target" size={15} />
              מה כדאי לחזק {review.gaps.length > 0 && <small>({review.gaps.length})</small>}
            </h5>
            {pointList(review.gaps, 'לא מצאנו נקודה לחיזוק.')}
          </section>

          <section className="sr-card sr-card--fix" aria-labelledby="sr-fix">
            <h5 id="sr-fix">
              <Icon name="sparkles" size={15} />
              שיפור מוצע
            </h5>
            {review.fixes.length ? (
              <ul className="sr-fixes">{review.fixes.map(fixCard)}</ul>
            ) : (
              <p className="sr-empty">
                {run.busy
                  ? 'העוזר מכין הצעות…'
                  : !aiOn
                    ? 'בלי העוזר אין הצעת ניסוח. אפשר לתקן לבד לפי הנקודות למעלה.'
                    : 'אין שיפור שאפשר להציע בלי פרטים חדשים מכם.'}
              </p>
            )}
            {review.questions.length > 0 && (
              <div className="sr-ask">
                <b>כדי להציע עוד בלי להמציא, חסר לנו:</b>
                <ol>
                  {review.questions.map((q, i) => (
                    <li key={i}>{q}</li>
                  ))}
                </ol>
                <span>ענו בתוך החלק המתאים בתסריט, ואז בדקו שוב.</span>
              </div>
            )}
          </section>
          {notice && <p className="sr__notice">{notice}</p>}
        </div>
      )}
    </div>
  )
}

