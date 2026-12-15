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
  emptyReview,
  fixApplied,
  LEVEL_EMOJI,
  LEVEL_LABEL,
  liveReview,
  noCtaChosen,
  skipPoint,
  targetKey,
  targetLabel,
  targetText,
  type CheckAnswer,
  type CriterionState,
  type Fix,
  type Point,
  type Status,
  type Target,
} from './reviewRules'
import './scriptReview.css'

// "בדקו את התסריט שלי": a check with a clear end (Yarin, 2026-12-13).
//   - Every point is a must (תיקון חובה) or a recommendation (שיפור מומלץ). With no open must the script is ready
//     to shoot, and the card shows "התסריט מוכן לצילום" with the criteria that it meets and the button to the shoot.
//   - The check has a memory (it is kept on the card): a repeat check first says what was fixed, and it does not look
//     again at text that it already accepted. An approved fix closes its point at once, with no new check.
//   - A recommendation never blocks: "לא עכשיו" lets it go, and it does not come back.
// The result shows little at one time (the owner's rule): the level, one short line and the one next step. The musts
// come one at a time, and the recommendations, the criteria and the rest open on a click. "מוכן לצילום" is as short
// as Yarin's mock-up: the criteria, the last word and the button.
// The rule checks are counted from the card as it is now, also with the assistant off. A fix never writes by itself:
// a part goes to the approval panel of the parts, and the other fields open "לפני / אחרי" here.

type Props = {
  draft: Draft
  set: SetDraft
  studio: StudioData
  flow?: ScriptFlow
  /** Moves the card to the shoot stage (and saves it). Without it the button does not show. */
  onShoot?: () => void
}

/** What one check brought, beside the memory that the card keeps. */
type Run = { busy: boolean; error: string; strengths: string[]; questions: string[]; followUp: CheckAnswer['followUp']; repeat: boolean }

const HEAD: Record<Status, { title: string; sub: string }> = {
  fix: { title: 'לפני הצילום: תיקון חובה', sub: 'אחרי התיקון נבדוק רק את מה ששיניתם, לא את כל התסריט מחדש.' },
  improve: { title: 'התסריט טוב, אפשר לצלם', sub: 'יש שיפור מומלץ למטה. הוא לא חובה.' },
  ready: { title: 'התסריט מוכן לצילום', sub: 'כל הקריטריונים המהותיים מתקיימים.' },
}
const FINAL_READY = 'התסריט מעביר את המסר בצורה ברורה. אין צורך בתיקונים נוספים. עכשיו הזמן לצלם.'
/** How many strengths show before "הצג עוד". */
const FEW = 3
const CRITERION_NOTE: Record<CriterionState, string> = { met: '', better: 'אפשר לשפר', must: 'דורש תיקון', self: 'לבדיקה שלכם' }

/** Moves the focus to the field of a target, in the open card. */
function focusTarget(from: HTMLElement | null, t: Target) {
  const root: ParentNode = from?.closest('dialog') ?? document
  let el: HTMLElement | null = null
  if (t.kind === 'hook') el = root.querySelector('#cnt-hook')
  else if (t.kind === 'part') el = root.querySelector(`#stu-part-${t.index}`)
  else if (t.kind === 'script') el = root.querySelector('textarea[aria-label="תסריט"]')
  else el = root.querySelector('#cnt-cta')
  if (!el) return
  el.scrollIntoView({ block: 'center', behavior: 'smooth' })
  el.focus({ preventScroll: true })
}

export function ScriptReview({ draft, set, studio, flow, onShoot }: Props) {
  // A card that was checked before opens with its result: the customer sees where the script stands at once.
  const [run, setRun] = useState<Run | null>(() => (draft.review?.status ? { busy: false, error: '', strengths: [], questions: [], followUp: [], repeat: false } : null))
  /** The fix whose "לפני / אחרי" is open (hook, script, call to action). */
  const [open, setOpen] = useState<string | null>(null)
  /** What each handled fix left: rejected, sent to the parts panel, or approved here (with the text before, for "ביטול"). */
  const [handled, setHandled] = useState<Record<string, { how: 'rejected' | 'sent' | 'approved'; undo?: string }>>({})
  /** `waits`: the notice is about a proposal in the parts panel, and it goes when the panel is done. */
  const [notice, setNotice] = useState<{ text: string; waits?: boolean } | null>(null)
  /** The must that shows now: they come one at a time. */
  const [at, setAt] = useState(0)
  const [allGood, setAllGood] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const aiOn = studio.ai.works
  const can = checkable(draft)
  const live = liveReview(draft, flow?.flags)

  async function check() {
    const empty = { strengths: [], questions: [], followUp: [], repeat: false }
    setOpen(null)
    setHandled({})
    setNotice(null)
    setAt(0)
    const show = () => requestAnimationFrame(() => box.current?.querySelector('.sr-verdict')?.scrollIntoView({ block: 'start', behavior: 'smooth' }))
    if (!aiOn) {
      // The rule checks only: the card keeps that it was checked, and what the customer let go.
      set('review', { ...(draft.review ?? emptyReview()), at: new Date().toISOString() })
      setRun({ busy: false, error: '', ...empty })
      show()
      return
    }
    setRun({ busy: true, error: '', ...empty })
    requestAnimationFrame(() => box.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }))
    const withTemplate = Boolean(draft.templateId && draft.parts.length)
    try {
      const out = await api<CheckAnswer>('/me/content/ai/review', {
        method: 'POST',
        body: {
          title: draft.title,
          goal: draft.goal ? GOAL_LABEL[draft.goal] : '',
          message: draft.message,
          hook: draft.hook,
          script: draft.script,
          cta: draft.cta,
          noCta: noCtaChosen(draft),
          picks: draft.picks,
          parts: withTemplate ? draft.parts.map((p) => ({ title: p.title, question: p.question.slice(0, 600), text: p.text })) : [],
          checks: live.points.filter((p) => !p.ai).map((p) => p.text).slice(0, 20),
          videoTypeId: draft.videoTypeId,
          templateId: withTemplate ? draft.templateId : null,
          previous: draft.review,
        },
      })
      set('review', out.review)
      setRun({ busy: false, error: '', strengths: out.strengths, questions: out.questions, followUp: out.followUp, repeat: out.repeat })
      show()
    } catch (err) {
      if (!draft.review) set('review', emptyReview())
      setRun({ busy: false, error: errorMessage(err), ...empty })
    }
  }

  /** "הציגו את התיקון": a part goes to the approval panel of the parts; the other targets open "לפני / אחרי" here. */
  function apply(f: Fix) {
    if (f.target.kind === 'part' && flow) {
      flow.receive('review', [{ index: f.target.index, text: f.after, status: 'complete', question: '', why: f.why || f.title }])
      setHandled((h) => ({ ...h, [f.id]: { how: 'sent' } }))
      setNotice({ text: 'ההצעה מחכה לאישור שלכם בחלונית ההצעות, ליד השאלות.', waits: true })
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
    setNotice({ text: 'השינוי נכנס לכרטיס, והנקודה נסגרה.' })
  }

  function undo(f: Fix) {
    const was = handled[f.id]?.undo
    if (was === undefined || !fixApplied(draft, f)) return
    if (f.target.kind === 'hook') set('hook', was)
    else if (f.target.kind === 'cta') set('cta', was)
    else if (f.target.kind === 'script') set('script', was)
    setHandled((h) => ({ ...h, [f.id]: { how: 'rejected' } }))
    setNotice({ text: 'השינוי בוטל. הטקסט חזר למה שהיה.' })
  }

  function reject(f: Fix) {
    setHandled((h) => ({ ...h, [f.id]: { how: 'rejected' } }))
    setOpen(null)
  }

  /** "לא עכשיו": the recommendation goes, and it does not come back in the next checks. */
  function skip(p: Point) {
    set('review', skipPoint(draft.review, p.id))
    setOpen(null)
    setNotice({ text: 'הורדנו את ההמלצה. היא לא תחזור בבדיקה הבאה.' })
  }

  const jump = (t?: Target) =>
    t ? (
      <button type="button" className="sr-target" onClick={(e) => focusTarget(e.currentTarget, t)} title="מעבר לשדה">
        {targetLabel(draft, t)}
        <Icon name="chevronLeft" size={12} />
      </button>
    ) : null

  function fixBox(p: Point, f: Fix, main = false) {
    const state = handled[f.id]
    const stale = f.ai && live.edited.some((t) => targetKey(t) === targetKey(f.target))
    const isOpen = open === f.id && !stale
    const waiting = state?.how === 'sent' && flow?.proposal?.changes.some((c) => f.target.kind === 'part' && c.index === f.target.index)
    return (
      <div className="sr-point__fix">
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
          {stale ? (
            <span className="sr-stale">שיניתם את הטקסט כאן. בדקו שוב, ונבדוק רק את השינוי.</span>
          ) : waiting ? (
            <span className="sr-wait">
              <Icon name="clock" size={13} />
              מחכה לאישור בחלונית ההצעות
            </span>
          ) : (
            !isOpen && (
              <button type="button" className={`btn btn--sm ${main ? 'btn--primary' : 'btn--ghost'} sr-apply`} onClick={() => apply(f)}>
                <Icon name="sparkles" size={14} />
                {state?.how === 'rejected' ? 'להציג שוב את התיקון המוצע' : `תיקון מוצע: ${f.title}`}
              </button>
            )
          )}
          {p.level === 'better' && !isOpen && (
            <button type="button" className="crm-quick-days__btn" onClick={() => skip(p)}>
              לא עכשיו
            </button>
          )}
        </div>
      </div>
    )
  }

  /** One point. `main`: the must that shows now, where the next step is the one main action. */
  function pointBody(p: Point, main = false) {
    return (
      <>
        <div className="sr-point__head">
          {!main && (
            <span className={`sr-level sr-level--${p.level}`}>
              <span aria-hidden>{LEVEL_EMOJI[p.level]}</span> {LEVEL_LABEL[p.level]}
            </span>
          )}
          {p.ai && <span className="sr-ai" title="מהעוזר">העוזר</span>}
          {jump(p.target)}
        </div>
        <p className="sr-point__text">{p.text}</p>
        {p.todo && (
          <p className="sr-point__todo">
            <b>מה עושים עכשיו:</b> {p.todo}
          </p>
        )}
        {p.fix ? (
          fixBox(p, p.fix, main)
        ) : main && p.target ? (
          <div className="sr-fix__foot">
            <button type="button" className="btn btn--sm btn--primary sr-field" onClick={(e) => focusTarget(e.currentTarget, p.target!)}>
              <Icon name="edit" size={14} />
              לתקן בשדה
            </button>
          </div>
        ) : (
          p.level === 'better' && (
            <div className="sr-fix__foot">
              <button type="button" className="crm-quick-days__btn" onClick={() => skip(p)}>
                לא עכשיו
              </button>
            </div>
          )
        )}
      </>
    )
  }

  const pointCard = (p: Point) => (
    <li key={p.id} className={`sr-point sr-point--${p.level}`}>
      {pointBody(p)}
    </li>
  )

  const musts = live.points.filter((p) => p.level === 'must')
  const betters = live.points.filter((p) => p.level === 'better')
  const fixed = run?.followUp.filter((f) => f.state === 'done') ?? []
  const stillOpen = run?.followUp.filter((f) => f.state === 'open') ?? []
  const head = HEAD[live.status]
  const now = musts[Math.min(at, musts.length - 1)]
  const nowAt = now ? musts.indexOf(now) : 0
  const met = live.criteria.filter((c) => c.state === 'met').length
  const strengths = [...live.strengths, ...(run?.strengths ?? []).map((text) => ({ text, ai: true, target: undefined }))]
  const criteria = (
    <ul className="sr-crit" aria-label="הקריטריונים של תסריט שמוכן לצילום">
      {live.criteria.map((c) => (
        <li key={c.key} className={`sr-crit__row is-${c.state}`}>
          <Icon name={c.state === 'met' ? 'check' : c.state === 'self' ? 'eye' : 'alert'} size={14} />
          <span>{c.label}</span>
          {CRITERION_NOTE[c.state] && <small>{CRITERION_NOTE[c.state]}</small>}
        </li>
      ))}
    </ul>
  )
  const title = live.status === 'fix' ? (musts.length === 1 ? 'לפני הצילום: תיקון חובה אחד' : `לפני הצילום: ${musts.length} תיקוני חובה`) : !live.checked && live.status === 'ready' ? 'הבדיקה המהירה עברה, אפשר לצלם' : head.title
  const sub =
    live.status === 'ready' && !live.checked
      ? live.edited.length
        ? 'שיניתם את התסריט אחרי הבדיקה של העוזר. אפשר לצלם, ואפשר לבדוק שוב: נבדוק רק את מה שהשתנה.'
        : `${aiOn ? 'זו הבדיקה המהירה.' : 'העוזר לא זמין כרגע.'} ארבע נקודות נשארות לבדיקה שלכם.`
      : live.status === 'fix' && musts.length > 1
        ? 'מתחילים מהראשון. אחרי התיקון נבדוק רק את מה ששיניתם.'
        : head.sub
  const final = live.status === 'fix' ? '' : live.final || (live.checked && live.status === 'ready' ? FINAL_READY : '')
  const inShoot = draft.stage !== 'idea' && draft.stage !== 'script'

  return (
    <div className="sr" ref={box}>
      <div className="sr__bar">
        <button type="button" className="btn btn--sm sr__go" disabled={!can || Boolean(run?.busy)} title={can ? undefined : 'כתבו קודם הוק, תסריט או תשובה לשאלה'} onClick={() => void check()}>
          {run?.busy ? <span className="spinner" aria-hidden /> : <Icon name="list" size={14} />}
          {run ? 'לבדוק שוב' : 'בדקו את התסריט שלי'}
        </button>
        <span className="sr__hint">
          {!can
            ? 'כתבו קודם הוק, תסריט או תשובה לשאלה, ואז נבדוק.'
            : run
              ? 'בדיקה חוזרת בודקת רק מה שתוקן ומה שהשתנה.'
              : 'תיקוני חובה, שיפורים מומלצים, או ״מוכן לצילום״. שום דבר לא משתנה בלי אישור שלכם.'}
        </span>
      </div>

      {run && (
        <div className="sr__out" aria-live="polite">
          {run.busy && (
            <p className="field__hint sr__status">
              <span className="spinner" aria-hidden /> {draft.review?.ai ? 'העוזר בודק מה תוקן ומה השתנה מאז הבדיקה הקודמת…' : 'הבדיקה המהירה מוכנה. העוזר קורא את התסריט…'}
            </p>
          )}
          {run.error && <p className="field__error">העוזר לא הצליח הפעם ({run.error}). הבדיקה המהירה למטה עדיין נכונה.</p>}
          {run.repeat && !run.busy && <p className="sr__notice">התסריט לא השתנה מאז הבדיקה האחרונה, אז התוצאה נשארת כמו שהיא.</p>}

          <section className={`sr-verdict sr-verdict--${live.status}`} aria-labelledby="sr-verdict-title">
            <div className="sr-verdict__head">
              <span className="sr-verdict__mark" aria-hidden>
                <Icon name={live.status === 'fix' ? 'alert' : 'check'} size={18} />
              </span>
              <div>
                <h5 id="sr-verdict-title">{title}</h5>
                <p>{sub}</p>
              </div>
            </div>

            {/* A must is open: one at a time, with its one next step. */}
            {live.status === 'fix' && now && (
              <div className="sr-now sr-point sr-point--must" aria-label="התיקון הבא">
                {musts.length > 1 && (
                  <div className="sr-now__step">
                    <b>
                      תיקון {nowAt + 1} מתוך {musts.length}
                    </b>
                    <button type="button" className="crm-quick-days__btn" onClick={() => setAt((nowAt + 1) % musts.length)}>
                      לתיקון הבא
                      <Icon name="chevronLeft" size={12} />
                    </button>
                  </div>
                )}
                {pointBody(now, true)}
              </div>
            )}

            {live.status === 'ready' && criteria}
            {final && (
              <div className="sr-final">
                <b>הפידבק הסופי</b>
                <p>{final}</p>
              </div>
            )}
            {live.status !== 'fix' && onShoot && (
              <button type="button" className="btn btn--primary sr-shoot" onClick={onShoot}>
                <Icon name="video" size={16} />
                {inShoot ? 'להכנה לצילום' : 'מעבר לשלב הצילום'}
              </button>
            )}
            {live.status !== 'ready' && (
              <details className="sr-fold sr-fold--crit">
                <summary>
                  הקריטריונים: {met} מתוך {live.criteria.length} מתקיימים
                </summary>
                {criteria}
              </details>
            )}
          </section>

          {run.questions.length > 0 && live.status === 'fix' && (
            <details className="sr-fold sr-ask" open={Boolean(now && !now.fix)}>
              <summary>כדי להציע תיקון בלי להמציא, חסר לנו פרט</summary>
              <ol>
                {run.questions.map((q, i) => (
                  <li key={i}>{q}</li>
                ))}
              </ol>
              <span>ענו בתוך החלק המתאים בתסריט, ואז בדקו שוב.</span>
            </details>
          )}

          {betters.length > 0 && (
            <details className="sr-fold sr-fold--better">
              <summary>
                <span aria-hidden>{LEVEL_EMOJI.better}</span> {betters.length === 1 ? 'שיפור מומלץ אחד' : `${betters.length} שיפורים מומלצים`} <small>לא חובה</small>
              </summary>
              <ul className="sr-points">{betters.map(pointCard)}</ul>
            </details>
          )}

          {(fixed.length > 0 || stillOpen.length > 0) && (
            <details className="sr-fold sr-follow">
              <summary>
                מהבדיקה הקודמת: {[fixed.length ? (fixed.length === 1 ? 'תיקון אחד נסגר' : `${fixed.length} תיקונים נסגרו`) : '', stillOpen.length ? (stillOpen.length === 1 ? 'אחד עדיין פתוח' : `${stillOpen.length} עדיין פתוחים`) : ''].filter(Boolean).join(', ')}
              </summary>
              <ul>
                {fixed.map((f) => (
                  <li key={f.id} className="is-done">
                    <Icon name="check" size={13} />
                    <span>
                      <b>תוקן.</b> {f.text}
                    </span>
                  </li>
                ))}
                {stillOpen.map((f) => (
                  <li key={f.id} className="is-open">
                    <Icon name="clock" size={13} />
                    <span>
                      <b>עדיין פתוח.</b> {f.text}
                    </span>
                  </li>
                ))}
              </ul>
            </details>
          )}

          {live.applied.length > 0 && (
            <details className="sr-fold">
              <summary>
                <Icon name="check" size={14} />
                {live.applied.length === 1 ? 'תיקון אחד שאישרתם' : `${live.applied.length} תיקונים שאישרתם`}
              </summary>
              <ul className="sr-applied" aria-label="תיקונים שאישרתם">
                {live.applied.map((p) => (
                  <li key={p.id}>
                    <span className="sr-done">
                      <Icon name="check" size={13} />
                      אושר: {p.fix?.title}
                    </span>
                    {p.fix && handled[p.fix.id]?.how === 'approved' && handled[p.fix.id]?.undo !== undefined && (
                      <button type="button" className="crm-quick-days__btn" onClick={() => undo(p.fix!)}>
                        <Icon name="refresh" size={13} />
                        ביטול
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </details>
          )}

          {strengths.length > 0 && live.status !== 'ready' && (
            <details className="sr-fold sr-good">
              <summary>
                <Icon name="check" size={14} />
                מה כבר עובד
              </summary>
              <ul className="sr-list">
                {(allGood ? strengths : strengths.slice(0, FEW)).map((s, i) => (
                  <li key={i}>
                    <span>
                      {s.text}
                      {s.ai && <span className="sr-ai" title="מהעוזר">העוזר</span>}
                    </span>
                    {jump(s.target)}
                  </li>
                ))}
              </ul>
              {!allGood && strengths.length > FEW && (
                <button type="button" className="crm-quick-days__btn sr-more" onClick={() => setAllGood(true)}>
                  הצג עוד ({strengths.length - FEW})
                </button>
              )}
            </details>
          )}
          {notice && (!notice.waits || flow?.proposal) && <p className="sr__notice">{notice.text}</p>}
        </div>
      )}
    </div>
  )
}
