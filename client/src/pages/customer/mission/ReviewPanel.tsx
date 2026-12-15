import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Link } from 'react-router'
import { AutoTextarea } from '../../../components/AutoTextarea'
import { Icon } from '../../../components/Icon'
import { api, errorMessage } from '../../../lib/api'
import { sendOnEnter } from '../../../lib/fields'
import { formatDateTime } from '../../../lib/format'
import type { MyAttempt, MyReview, MyTask, ReviewPoint, ReviewResult, WorkResult, WorksheetView } from '../../../lib/types'
import { HumanComments } from './HumanComments'

// The check (Yarin, 2026-12-15): the examiner is a business companion, not a grader. Practical work gets one of
// three results and no number: approved, approved with a recommendation, or a substantive fix. Only the last one
// blocks. A fix is closed right here, one at a time: a ready answer to accept with one click, or one focused
// question. Nothing that was approved is handed in again. After two rounds that did not pass, the work can go to
// Yarin's personal check. A decision of Yarin and Oran always wins over the examiner.

type Props = {
  task: MyTask
  view: WorksheetView
  onWork: (result: WorkResult) => void
  /** Opens the work, at the answer of a point when it has one. */
  onFix: (fieldId?: string) => void
  /** Where the customer goes after work that passed: the next step of this task, or the next task. */
  next?: { label: string; to?: string; go?: () => void } | null
}

type Busy = 'review' | 'reply' | 'point' | 'other' | null

const READING = ['קורא את העבודה…', 'פותח את הקבצים שצירפתם…', 'משווה למה שנלמד בשיעור…', 'בודק מול הנתונים של העסק…', 'מנסח את הצעד הבא…']
const CRITERION = { met: 'יש', partial: 'חלקי', missing: 'חסר' } as const
const RESULT_LABEL: Record<ReviewResult, string> = { approved: 'אושר', recommend: 'אושר עם המלצה לשיפור', fix: 'נדרש תיקון מהותי' }
const HEADLINE: Record<ReviewResult, string> = { approved: 'העבודה מאושרת', recommend: 'העבודה מאושרת, ויש המלצה אחת לשיפור', fix: 'נשאר תיקון אחד לפני שמתקדמים' }
const NEXT: Record<ReviewResult, string> = {
  approved: 'אפשר להתקדם למשימה הבאה.',
  recommend: 'אפשר להתקדם למשימה הבאה. ההמלצה למטה תשפר את העבודה, והיא לא חובה.',
  fix: 'סגרו את התיקון שמופיע למטה. לרוב מספיק לאשר את ההצעה המוכנה, או לענות על שאלה אחת.',
}
const CLOSED: ReviewPoint['status'][] = ['accepted', 'dismissed', 'fixed']
const PENDING: ReviewPoint['status'][] = ['edited', 'answered']
const FOLLOW = { fixed: 'תוקן', partly: 'תוקן חלקית', open: 'עדיין פתוח' } as const

export function ReviewPanel({ task, view, onWork, onFix, next = null }: Props) {
  const [busy, setBusy] = useState<Busy>(null)
  const [message, setMessage] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [asking, setAsking] = useState(false)
  const [question, setQuestion] = useState('')
  const [reason, setReason] = useState('')
  const [adding, setAdding] = useState(false)
  const end = useRef<HTMLDivElement>(null)
  const { review } = view
  const { check, fresh } = task.flow
  const newest = view.attempts.at(-1)?.number ?? 0
  // A file uploaded after the newest version is a new version: the old review stays out of the way until it is checked.
  const current = review && review.attempt >= newest && !fresh ? review : null
  const version = fresh ? newest + 1 : Math.max(newest, 1)
  const lastAt = view.attempts.at(-1)?.submittedAt
  const freshFiles = fresh && lastAt ? task.submissions.filter((s) => new Date(s.createdAt) > new Date(lastAt)) : []
  // The work must be handed in as the task asks (the worksheet, the video, or both) before the check.
  const missing = task.flow.steps.find((s) => (s.key === 'files' || s.key === 'practice') && s.state !== 'done')
  const ready = !missing && (Boolean(view.submittedAt) || task.submissions.length > 0)
  // Yarin and Oran approved the work: their decision is the result, and the examiner's fixes no longer apply.
  const coachApproved = check === 'approved'
  const waitingCoach = view.human?.status === 'requested'

  useEffect(() => {
    if (view.chat.length > 1) end.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
  }, [view.chat.length])

  const act = async (kind: Exclude<Busy, null>, path: string, body?: unknown) => {
    setBusy(kind)
    setError(null)
    try {
      onWork(await api<WorkResult>(`/me/tasks/${task.id}/${path}`, { method: 'POST', body }))
      return true
    } catch (err) {
      setError(errorMessage(err))
      return false
    } finally {
      setBusy(null)
    }
  }

  // The check runs on the server; this screen asks for the answer, also after the customer left and came back.
  const following = view.reviewing
  const latest = useRef({ onWork, completed: task.completed })
  useEffect(() => {
    latest.current = { onWork, completed: task.completed }
  })
  useEffect(() => {
    if (!following) return
    let stopped = false
    const timer = window.setInterval(() => {
      api<WorkResult>(`/me/tasks/${task.id}/review`)
        .then((res) => {
          if (stopped || res.view.reviewing) return
          const done = res.plan.chapters.some((c) => c.tasks.some((t) => t.id === task.id && t.completed))
          latest.current.onWork({ ...res, completed: done && !latest.current.completed })
        })
        // A lost connection is not a failed check; the next try asks again.
        .catch(() => undefined)
    }, 4000)
    return () => {
      stopped = true
      window.clearInterval(timer)
    }
  }, [following, task.id])
  const reading = following || busy === 'review'

  const reply = async (e: FormEvent) => {
    e.preventDefault()
    if (!message.trim()) return
    if (await act('reply', 'review/reply', { message })) setMessage('')
  }

  const askHuman = async (e: FormEvent) => {
    e.preventDefault()
    if (await act('other', 'human-check', { message: question })) {
      setAsking(false)
      setQuestion('')
    }
  }

  const fault = !reading ? view.reviewError : null
  // The responsible coach (Yarin, 15 Dec): their first name, or "המלווה שלכם" when none is set.
  const coach = view.coach || 'המלווה שלכם'
  // After two rounds that did not pass, the next step is a different kind of help, not a third round.
  const offerCoach = Boolean(current && !coachApproved && view.canPass && !view.stuck && !waitingCoach)
  const passed = coachApproved || (current ? current.result !== 'fix' : false)
  // One main action under the result: go on when the work passed, or go to the one fix.
  const action: ReactNode = !current ? null : passed || (view.stuck && !task.mustPass) ? (
    next ? (
      next.to ? (
        <Link to={next.to} className="btn btn--game btn--lg verdict__go">
          {next.label} <Icon name="chevronLeft" size={18} />
        </Link>
      ) : (
        <button type="button" className="btn btn--game btn--lg verdict__go" onClick={next.go}>
          {next.label} <Icon name="chevronLeft" size={18} />
        </button>
      )
    ) : null
  ) : offerCoach ? (
    <>
      <button type="button" className="btn btn--game btn--lg verdict__go verdict__go--long" disabled={busy !== null} onClick={() => void act('other', 'review/escalate', { message: reason })}>
        {busy === 'other' ? <span className="spinner" /> : <Icon name="users" size={18} />} העברה לבדיקה אישית של {coach}
      </button>
      {adding ? (
        <label className="field verdict__message">
          <span className="field__label">מה חשוב ש{coach === 'המלווה שלכם' ? 'המלווה' : coach} ידע? (לא חובה)</span>
          <AutoTextarea rows={2} maxLength={600} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="למשל: לא ברור לי מה ההבדל בין כאב לתוצאה" />
        </label>
      ) : (
        <button type="button" className="fix__link" onClick={() => setAdding(true)}>
          להוסיף הודעה ל{coach}
        </button>
      )}
    </>
  ) : view.stuck || waitingCoach ? null : current.old ? (
    <button type="button" className="btn btn--game btn--lg verdict__go" onClick={() => onFix()}>
      <Icon name="edit" size={18} /> לתיקון בעבודה
    </button>
  ) : (
    <button type="button" className="btn btn--game btn--lg verdict__go" onClick={() => document.getElementById('fixes')?.scrollIntoView({ behavior: 'smooth', block: 'start' })}>
      <Icon name="edit" size={18} /> לתיקון
    </button>
  )

  return (
    <div className="check">
      {!coachApproved && <HumanNote view={view} mustPass={Boolean(task.mustPass)} coach={coach} />}

      {/* A file that did not open is said first: it is a fault of the system, not a result. */}
      {fault && (
        <section className="panel check__fault" role="alert">
          <h2 className="panel__title">
            <Icon name="alert" size={18} /> תקלה טכנית, לא הערכה של העבודה
          </h2>
          <p>{fault}</p>
          <small>העבודה שלכם שמורה.</small>
        </section>
      )}

      {reading ? (
        <Reading />
      ) : check === 'waiting' ? (
        <section className="panel check__start">
          <Icon name="users" size={34} />
          <h2>העבודה אצל ירין ואורן</h2>
          <p>
            {task.mustPass
              ? 'הבוחן לא פתוח כרגע, אז הם יעברו על העבודה בעצמם. המשימה תיסגר כשהם יאשרו אותה, וההערות יופיעו כאן.'
              : 'הבוחן לא פתוח כרגע, אז הם יעברו על העבודה בעצמם. אפשר להמשיך למשימה הבאה, וההערות יופיעו כאן.'}
          </p>
        </section>
      ) : !current ? (
        <section className="panel check__start">
          <Icon name="sparkles" size={34} />
          <h2>{version > 1 ? `בדיקה של גרסה ${version}` : 'בדיקה של הבוחן'}</h2>
          {review && version > 1 ? (
            <p>הבוחן יבדוק קודם את מה שביקש בגרסה הקודמת, ויגיד מה נסגר. מה שכבר אושר נשאר מאושר, ואין צורך להגיש אותו שוב.</p>
          ) : (
            <p>
              {task.flow.handIn === 'video'
                ? 'הבוחן צופה בסרטון, משווה למה שנלמד בשיעור, ואומר מה עובד ומה לשפר בטייק הבא.'
                : task.flow.handIn === 'both'
                  ? 'הבוחן בודק את התכנון במסך העבודה ואת הביצוע בסרטון, ואומר אם אפשר להתקדם ומה ישפר את העבודה.'
                  : 'הבוחן קורא את העבודה, ואומר אם אפשר להתקדם ומה ישפר אותה. אין ציון: יש אישור, המלצה, או תיקון אחד ממוקד.'}
            </p>
          )}
          {freshFiles.length > 0 && (
            <p className="check__fresh">
              <Icon name="upload" size={15} /> בגרסה הזו: <bdi>{freshFiles.map((f) => f.fileName).join(', ')}</bdi>
            </p>
          )}
          <button type="button" className="btn btn--game btn--lg" onClick={() => void act('review', 'review')} disabled={!ready}>
            <Icon name="sparkles" size={18} /> מתחילים בדיקה
          </button>
          {!ready && <small>{missing?.note ? `${missing.note}. ` : ''}קודם הגישו את העבודה.</small>}
          {(task.rubric ?? []).length > 0 && (
            <details className="check__what">
              <summary>על מה הבוחן מסתכל</summary>
              <ul className="check__rubric">
                {task.rubric!.map((r) => (
                  <li key={r}>{r}</li>
                ))}
              </ul>
            </details>
          )}
        </section>
      ) : (
        <Verdict review={current} attempts={view.attempts} coach={coachApproved ? view.human?.by || 'ירין ואורן' : null} mustPass={Boolean(task.mustPass)} stuck={Boolean(view.stuck)} offer={offerCoach} action={action} coachName={coach} />
      )}

      {coachApproved && <HumanNote view={view} mustPass={Boolean(task.mustPass)} coach={coach} />}

      {offerCoach && !reading && current && (current.block?.what || current.block?.help) && (
        <section className="panel check__stuck">
          <h2 className="panel__title">
            <Icon name="compass" size={18} /> מה נראה שעוצר
          </h2>
          {current.block.what && <p>{current.block.what}</p>}
          {current.block.help && (
            <details className="check__more">
              <summary>רוצים לנסות שוב לבד? הנה עזרה מסוג אחר</summary>
              <p>{current.block.help}</p>
            </details>
          )}
        </section>
      )}

      {current && !reading && !coachApproved && (
        <Points
          key={current.attempt}
          task={task}
          view={view}
          review={current}
          busy={busy}
          onFix={onFix}
          onPoint={(id, action, text) => act('point', `review/points/${id}`, { action, text })}
          onRecheck={() => void act('review', 'review/recheck')}
        />
      )}

      {/* A defense that was opened before 2026-12-15 stays readable, and can be finished. */}
      {current && view.chat.length > 0 && !reading && (
        <section className="panel check__defense">
          <h2 className="panel__title">
            <Icon name="bulb" size={18} /> כמה שאלות על העבודה
          </h2>
          <div className="chat" aria-live="polite">
            {view.chat.map((turn, i) => (
              <div key={i} className={`chat__msg chat__msg--${turn.role}`}>
                {turn.role === 'assistant' && <span className="chat__who">הבוחן</span>}
                <p>{turn.text}</p>
              </div>
            ))}
            {busy === 'reply' && (
              <div className="chat__msg chat__msg--assistant chat__typing" aria-label="הבוחן כותב">
                <i />
                <i />
                <i />
              </div>
            )}
            <div ref={end} />
          </div>
          {!current.finishedAt && (
            <form className="chat__form" onSubmit={(e) => void reply(e)}>
              <AutoTextarea
                rows={3}
                maxShare={0.4}
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                placeholder="דוגמה אמיתית, מספר או משפט של לקוח…"
                aria-label="התשובה שלכם לבוחן"
                onKeyDown={(e) => sendOnEnter(e, () => void reply(e))}
              />
              <button type="submit" className="btn btn--game" disabled={busy !== null || !message.trim()}>
                <Icon name="send" size={18} /> שליחה
              </button>
            </form>
          )}
          {current.finishedAt && current.finalNote && (
            <p className="check__final">
              <Icon name="trophy" size={18} /> {current.finalNote}
            </p>
          )}
        </section>
      )}

      {error && (
        <div className="alert alert--error" role="alert">
          <Icon name="alert" size={18} /> {error}
        </div>
      )}

      {ready && !waitingCoach && check !== 'waiting' && !coachApproved && (
        <div className="check__human">
          {asking ? (
            <form onSubmit={(e) => void askHuman(e)}>
              <AutoTextarea
                rows={2}
                maxLength={1000}
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                aria-label="על מה להסתכל (לא חובה)"
                placeholder="למשל: האם המחיר נכון, והאם הכותרת ברורה"
              />
              <button type="submit" className="btn btn--sm" disabled={busy !== null}>
                {busy === 'other' && <span className="spinner" />} שליחה
              </button>
              <button type="button" className="btn btn--sm btn--ghost-light" onClick={() => setAsking(false)}>
                ביטול
              </button>
            </form>
          ) : (
            <button type="button" className="check__ask" onClick={() => setAsking(true)}>
              <Icon name="users" size={15} /> לבקש מירין ואורן להסתכל על העבודה
            </button>
          )}
        </div>
      )}
    </div>
  )
}

const CHECK_LABEL = { approved: 'אושר', returned: 'הוחזר לתיקון', note: 'הערה' } as const

function HumanNote({ view, mustPass, coach }: { view: WorksheetView; mustPass: boolean; coach: string }) {
  const human = view.human
  const current = human && human.status !== 'requested' ? human : null
  // Every earlier check stays here: a new check never hides the feedback before it (PDF task 39).
  const earlier = (view.checks ?? []).filter((c) => !current || c.at !== current.at)
  return (
    <>
      {human?.status === 'requested' && (
        <div className="check__note check__note--wait">
          <Icon name="clock" size={17} />
          {view.stuck ? (
            <div>
              <b>העבודה עברה לבדיקה אישית של {coach}.</b>
              <p>{mustPass ? 'אין צורך בעוד סבב תיקון. בינתיים ממשיכים לשיעורים הבאים, והמשימה תיסגר כשהעבודה תאושר.' : 'אין צורך בעוד סבב תיקון. בינתיים ממשיכים למשימה הבאה, והתשובה תופיע כאן.'}</p>
            </div>
          ) : (
            'ביקשתם מירין ואורן להסתכל. התשובה תופיע כאן.'
          )}
        </div>
      )}
      {current && (
        <div className={`check__note check__note--${current.status}`}>
          <Icon name={current.status === 'approved' ? 'shield' : 'edit'} size={18} />
          <div>
            <b>
              {current.status === 'approved' ? 'אושר' : 'הערות'} של {current.by || 'ירין ואורן'}
            </b>
            {current.note && <p>{current.note}</p>}
            <HumanComments comments={current.comments ?? []} />
            {current.at && <small>{formatDateTime(current.at)}</small>}
          </div>
        </div>
      )}
      {earlier.length > 0 && (
        <details className="check__history">
          <summary>
            {current ? 'הבדיקות הקודמות' : 'הבדיקות של ירין ואורן'} ({earlier.length})
          </summary>
          <ol>
            {earlier.map((c, i) => (
              <li key={`${c.at}-${i}`}>
                <p className="check__history-head">
                  <b>{CHECK_LABEL[c.status]}</b> · גרסה {c.attempt} · {c.by || 'ירין ואורן'} · <small>{formatDateTime(c.at)}</small>
                </p>
                {c.note && <p className="check__history-note">{c.note}</p>}
                <HumanComments comments={c.comments} />
              </li>
            ))}
          </ol>
        </details>
      )}
    </>
  )
}

/** The check takes up to a minute, so the screen says what is happening. */
function Reading() {
  const [line, setLine] = useState(0)
  useEffect(() => {
    const timer = window.setInterval(() => setLine((n) => Math.min(n + 1, READING.length - 1)), 6000)
    return () => window.clearInterval(timer)
  }, [])
  return (
    <section className="panel check__reading" role="status">
      <span className="spinner" />
      <strong>{READING[line]}</strong>
      <small>בדרך כלל עד דקה. אם צירפתם סרטון, זה יכול לקחת כמה דקות. אפשר לצאת מהמסך ולחזור, הבדיקה ממשיכה.</small>
    </section>
  )
}

/** A text that stays short on the screen: a long one opens on a click. */
function More({ text, className, lines = 3 }: { text: string; className: string; lines?: number }) {
  const [open, setOpen] = useState(false)
  // About 45 characters fit in one line on a phone.
  const long = text.length > lines * 45 || text.split('\n').length > lines
  return (
    <>
      <p className={`${className}${long && !open ? ' is-clamped' : ''}`} style={long && !open ? { WebkitLineClamp: lines } : undefined}>
        {text}
      </p>
      {long && (
        <button type="button" className="fix__link more__toggle" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
          {open ? 'הצג פחות' : 'הצג עוד'}
        </button>
      )}
    </>
  )
}

type VerdictProps = {
  review: MyReview
  attempts: MyAttempt[]
  coach: string | null
  mustPass: boolean
  stuck: boolean
  /** The rounds and the second way did not pass: the next action is the responsible coach's personal check. */
  offer: boolean
  action: ReactNode
  /** The responsible coach's name for the texts (or "המלווה שלכם"). */
  coachName: string
}

/**
 * The result as one clear status: a headline, a short explanation, the next action and one button. No number.
 * Everything else (what improved, the earlier points, the criteria) opens on a click.
 */
function Verdict({ review, attempts, coach, mustPass, stuck, offer, action, coachName }: VerdictProps) {
  const result: ReviewResult = coach ? 'approved' : review.result
  const passed = result !== 'fix'
  const headline = coach ? `העבודה אושרה על ידי ${coach}` : review.headline || HEADLINE[result]
  const toCoach = `סבבי התיקון לא סגרו את הנקודה, וכאן צריך החלטה מקצועית. העבירו את העבודה ל${coachName}, ובינתיים ממשיכים ${mustPass ? 'לשיעורים הבאים' : 'למשימה הבאה'}.`
  // The second way (Yarin, 15 Dec): the points below hold a ready fix or one question, so nobody waits for a person.
  const secondWay = 'הכנו לכם דרך אחרת בנקודות למטה: תשובה מוכנה לאישור בלחיצה, או שאלה אחת. בלי עוד סבב ארוך.'
  const next = coach
    ? NEXT.approved
    : offer && !passed
      ? toCoach
      : stuck && !passed
        ? `העבודה אצל ${coachName}. אין צורך בעוד סבב תיקון, ואפשר להמשיך ${mustPass ? 'לשיעורים הבאים' : 'למשימה הבאה'}.`
        : review.second && !passed
          ? secondWay
          : review.next || (review.old && result === 'fix' ? 'תקנו במסך העבודה את מה שמופיע למטה, והגישו שוב לבדיקה.' : NEXT[result])
  const checked = attempts.filter((a) => a.result !== null)
  const more = Boolean(review.criteria.length > 0 || checked.length > 1 || review.filesRead.length > 0 || review.progress || review.followUp.length > 0 || review.strengths.length > 0 || (coach && review.summary))
  return (
    <section className={`panel verdict verdict--${result}`}>
      <p className="verdict__tag">{coach ? 'אושר' : RESULT_LABEL[result]}</p>
      <h2 className="verdict__title">
        <span className="verdict__icon" aria-hidden="true">
          <Icon name={passed ? 'check' : 'edit'} size={17} />
        </span>
        {headline}
      </h2>
      {!coach && review.summary && <More text={review.summary} className="verdict__summary" />}
      <p className="verdict__next">
        <b>הפעולה הבאה שלך:</b>
        {next}
      </p>
      {action}
      <small className="verdict__keep">אין צורך להגיש שוב את מה שכבר אושר.</small>
      {review.filesSkipped.length > 0 && (
        <small className="check__files check__files--warn">
          לא הצלחנו לפתוח: <bdi>{review.filesSkipped.join(', ')}</bdi>. זו תקלה טכנית ולא חלק מההערכה.
        </small>
      )}
      {more && (
        <details className="verdict__more">
          <summary>{coach ? 'מה כתב הבוחן על הגרסה הזו' : 'פרטים נוספים'}</summary>
          {coach && review.summary && <p>{review.summary}</p>}
          {!coach && review.progress && (
            <p className="check__progress">
              <Icon name="trendUp" size={16} /> {review.progress}
            </p>
          )}
          {!coach && review.followUp.length > 0 && (
            <ul className="verdict__follow" aria-label="מה קרה עם ההערות של הסבב הקודם">
              {review.followUp.map((f, i) => (
                <li key={i} className={`is-${f.status}`}>
                  <b>{FOLLOW[f.status]}</b>
                  <span>
                    {f.item}
                    {f.note && <small>{f.note}</small>}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {!coach && review.strengths.length > 0 && (
            <p className="check__strengths">
              <Icon name="star" size={15} /> {review.strengths.join(' · ')}
            </p>
          )}
          {checked.length > 1 && (
            <ol className="verdict__versions">
              {checked.map((a) => (
                <li key={a.number}>
                  גרסה {a.number}: <b>{RESULT_LABEL[a.result!]}</b>
                </li>
              ))}
            </ol>
          )}
          {review.criteria.length > 0 && (
            <details className="verdict__criteria">
              <summary>הפירוט המקצועי, לפי קריטריון</summary>
              <ul className="check__criteria">
                {review.criteria.map((c, i) => (
                  <li key={i} className={`check__criterion check__criterion--${c.status}`}>
                    <span className="check__mark">{c.status === 'met' ? <Icon name="check" size={14} /> : c.status === 'partial' ? '½' : <Icon name="x" size={14} />}</span>
                    <div>
                      <strong>
                        {c.criterion} <em>{CRITERION[c.status]}</em>
                      </strong>
                      {c.evidence && <q>{c.evidence.replace(/^["'״„”]+|["'״„”]+$/g, '')}</q>}
                      {c.fix && c.status !== 'met' && <p>{c.fix}</p>}
                    </div>
                  </li>
                ))}
              </ul>
            </details>
          )}
          {review.filesRead.length > 0 && (
            <small className="check__files">
              נבדקו גם: <bdi>{review.filesRead.join(', ')}</bdi>
            </small>
          )}
        </details>
      )}
    </section>
  )
}

type PointsProps = {
  task: MyTask
  view: WorksheetView
  review: MyReview
  busy: Busy
  onFix: (fieldId?: string) => void
  onPoint: (id: string, action: 'accept' | 'edit' | 'answer' | 'dismiss', text?: string) => Promise<boolean>
  onRecheck: () => void
}

/** The points of the feedback, one at a time: substantive fixes first, then recommendations. */
function Points({ task, view, review, busy, onFix, onPoint, onRecheck }: PointsProps) {
  const points = review.points
  // An answer to the examiner's question that became a ready answer still needs one click from the customer.
  const offered = (p: ReviewPoint) => p.status === 'answered' && Boolean(p.proposal)
  const firstOpen = points.findIndex((p) => p.status === 'open' || offered(p))
  const [picked, setPicked] = useState<number | null>(null)
  if (points.length === 0) return null
  const index = picked !== null && picked < points.length ? picked : firstOpen >= 0 ? firstOpen : 0
  const point = points[index]!
  const must = points.filter((p) => p.level === 'must' && !CLOSED.includes(p.status))
  const pending = points.filter((p) => PENDING.includes(p.status) && !offered(p))
  // Every substantive fix was written by the customer: only a focused check is left.
  const waiting = must.length > 0 && must.every((p) => PENDING.includes(p.status) && !offered(p))
  const fields = (task.worksheet?.sections ?? []).flatMap((s) => s.fields)
  const field = fields.find((f) => f.id === point.fieldId)
  const isText = field?.type === 'short' || field?.type === 'long'
  const answer = view.answers[point.fieldId]

  // A review from before the three results: its notes have no ready answers, the fix is a new version.
  if (review.old) {
    return (
      <section className="panel check__fix">
        <h2 className="panel__title">
          <Icon name="edit" size={18} /> {review.result === 'fix' ? 'מה לתקן' : 'המלצות לשיפור (לא חובה)'}
        </h2>
        <ol>
          {points.map((p) => (
            <li key={p.id}>{p.now}</li>
          ))}
        </ol>
      </section>
    )
  }

  return (
    <section className="panel fixes" id="fixes">
      <header className="fixes__head">
        <h2 className="panel__title">
          <Icon name="edit" size={18} /> {review.result === 'fix' ? (points.length === 1 ? 'התיקון' : 'התיקונים, אחד בכל פעם') : points.length === 1 ? 'המלצה לשיפור' : 'המלצות לשיפור'}
        </h2>
        {points.length > 1 && (
          <ol className="fixes__steps" aria-label="ההערות">
            {points.map((p, i) => (
              <li key={p.id}>
                <button
                  type="button"
                  className={`fixes__step${i === index ? ' is-open' : ''}${CLOSED.includes(p.status) ? ' is-closed' : PENDING.includes(p.status) && !offered(p) ? ' is-pending' : ''}`}
                  aria-current={i === index ? 'step' : undefined}
                  aria-label={`הערה ${i + 1} מתוך ${points.length}${CLOSED.includes(p.status) ? ', נסגרה' : ''}`}
                  onClick={() => setPicked(i)}
                >
                  {CLOSED.includes(p.status) ? <Icon name="check" size={13} /> : i + 1}
                </button>
              </li>
            ))}
          </ol>
        )}
      </header>

      <PointCard
        key={point.id}
        point={point}
        number={index + 1}
        total={points.length}
        isText={isText}
        current={typeof answer === 'string' ? answer : ''}
        busy={busy !== null}
        onFix={onFix}
        onAct={async (action, text) => {
          const ok = await onPoint(point.id, action, text)
          // The next open point comes by itself.
          if (ok) setPicked(null)
          return ok
        }}
      />

      {pending.length > 0 && (
        <div className={`fixes__recheck${waiting ? ' is-ready' : ''}`}>
          <p>
            {waiting
              ? 'עדכנתם את מה שנדרש. הבוחן יבדוק עכשיו רק את התיקון, בלי לפתוח מחדש את מה שכבר אושר.'
              : review.result === 'fix'
                ? 'מה שעדכנתם נשמר. אפשר לסגור את שאר התיקונים, או לבקש בדיקה ממוקדת כבר עכשיו.'
                : 'מה שעדכנתם נשמר בעבודה. רוצים שהבוחן יסתכל על השיפור? זה לא חובה.'}
          </p>
          <button type="button" className={`btn ${waiting ? 'btn--game btn--lg' : 'btn--ghost-light'}`} disabled={busy !== null} onClick={onRecheck}>
            <Icon name="sparkles" size={17} /> בדיקה ממוקדת של התיקון
          </button>
        </div>
      )}
    </section>
  )
}

type CardProps = {
  point: ReviewPoint
  number: number
  total: number
  /** The answer of the point is plain text, so it can be fixed right here. */
  isText: boolean
  /** The answer as it is now. */
  current: string
  busy: boolean
  onFix: (fieldId?: string) => void
  onAct: (action: 'accept' | 'edit' | 'answer' | 'dismiss', text?: string) => Promise<boolean>
}

const DONE: Partial<Record<ReviewPoint['status'], string>> = {
  accepted: 'ההצעה אושרה ונכנסה לתשובה. הנקודה סגורה.',
  edited: 'התשובה המעודכנת נשמרה. היא מחכה לבדיקה ממוקדת.',
  answered: 'התשובה שלכם נשמרה בעבודה. היא מחכה לבדיקה ממוקדת.',
  dismissed: 'דילגתם על ההמלצה. אפשר לחזור אליה מתי שרוצים.',
  fixed: 'תוקן.',
}

/** One point: what is missing, what to do now, how. The fix is done here, without handing in the task again. */
function PointCard({ point, number, total, isText, current, busy, onFix, onAct }: CardProps) {
  const [editing, setEditing] = useState(false)
  const [text, setText] = useState('')
  const [reply, setReply] = useState('')
  const [why, setWhy] = useState(false)
  const done = point.status !== 'open'
  // An answer to the examiner's question that became a ready answer still waits for the customer's approval.
  const offer = point.proposal && point.status !== 'accepted' && point.status !== 'fixed' && point.status !== 'edited' && point.status !== 'dismissed'
  const asks = point.question && point.status === 'open'
  // The action is right here (a ready answer or a question), so "how" opens only on a click.
  const ready = Boolean(offer || asks)

  const startEdit = (from: string) => {
    setText(from)
    setEditing(true)
  }
  const saveEdit = async (e: FormEvent) => {
    e.preventDefault()
    if (!text.trim()) return
    if (await onAct('edit', text.trim())) setEditing(false)
  }
  const sendReply = async (e: FormEvent) => {
    e.preventDefault()
    if (!reply.trim()) return
    if (await onAct('answer', reply.trim())) setReply('')
  }

  return (
    <article className={`fix fix--${point.level}${done && !offer ? ' is-done' : ''}`}>
      <p className="fix__head">
        <b className="fix__tag">{point.level === 'must' ? 'תיקון מהותי' : 'המלצה, לא חובה'}</b>
        {point.label && <span className="fix__label">{point.label}</span>}
        {total > 1 && (
          <small>
            {number} מתוך {total}
          </small>
        )}
      </p>

      <dl className="fix__body">
        {point.missing && (
          <div>
            <dt>מה חסר?</dt>
            <dd>{point.missing}</dd>
          </div>
        )}
        {point.now && (
          <div>
            <dt>מה לעשות עכשיו?</dt>
            <dd>{point.now}</dd>
          </div>
        )}
        {point.how && !ready && (
          <div>
            <dt>איך מבצעים את זה?</dt>
            <dd>{point.how}</dd>
          </div>
        )}
      </dl>

      {done && !offer && (
        <p className="fix__done" role="status">
          <Icon name="check" size={15} /> {DONE[point.status]}
        </p>
      )}
      {point.status === 'answered' && point.answer && !editing && (
        <p className="fix__mine">
          <b>עניתם: </b>
          {point.answer}
        </p>
      )}

      {offer && !editing && (
        <div className="fix__offer">
          <p className="fix__offer-title">
            <Icon name="sparkles" size={15} /> {point.status === 'answered' ? 'לפי התשובה שלכם, כך תיראה התשובה המלאה' : 'הצעה מוכנה, מהנתונים שלכם'}
          </p>
          <More text={point.proposal} className="fix__proposal" lines={5} />
          <button type="button" className="btn btn--game btn--lg" disabled={busy} onClick={() => void onAct('accept')}>
            {busy ? <span className="spinner" /> : <Icon name="check" size={17} />} אישור ההצעה
          </button>
          <div className="fix__actions">
            <button type="button" className="fix__link" disabled={busy} onClick={() => startEdit(point.proposal)}>
              עריכה
            </button>
            {point.reason && (
              <button type="button" className="fix__link" aria-expanded={why} onClick={() => setWhy((v) => !v)}>
                למה זה שונה?
              </button>
            )}
          </div>
          {why && point.reason && <p className="fix__reason">{point.reason}</p>}
        </div>
      )}

      {asks && !editing && (
        <form className="fix__ask" onSubmit={(e) => void sendReply(e)}>
          <label className="field">
            <span className="field__label">{point.question}</span>
            <AutoTextarea rows={2} maxLength={4000} value={reply} onChange={(e) => setReply(e.target.value)} placeholder="כמה מילים מספיקות. התשובה נכנסת ישר לעבודה." onKeyDown={(e) => sendOnEnter(e, () => void sendReply(e))} />
          </label>
          <button type="submit" className="btn btn--game" disabled={busy || !reply.trim()}>
            {busy ? <span className="spinner" /> : <Icon name="send" size={16} />} שליחת התשובה
          </button>
        </form>
      )}

      {editing && (
        <form className="fix__edit" onSubmit={(e) => void saveEdit(e)}>
          <label className="field">
            <span className="field__label">{point.label || 'התשובה'}</span>
            <AutoTextarea rows={3} maxLength={8000} value={text} onChange={(e) => setText(e.target.value)} />
          </label>
          <div className="fix__actions">
            <button type="submit" className="btn btn--game" disabled={busy || !text.trim()}>
              {busy ? <span className="spinner" /> : <Icon name="check" size={16} />} שמירה בתשובה
            </button>
            <button type="button" className="btn btn--ghost-light" onClick={() => setEditing(false)}>
              ביטול
            </button>
          </div>
        </form>
      )}

      {(point.why || (point.how && ready)) && !editing && (
        <div className="fix__more">
          {point.how && ready && (
            <details className="fix__why">
              <summary>איך מבצעים את זה?</summary>
              <p>{point.how}</p>
            </details>
          )}
          {point.why && (
            <details className="fix__why">
              <summary>ההסבר המקצועי</summary>
              <p>{point.why}</p>
            </details>
          )}
        </div>
      )}

      {!editing && (
        <div className="fix__foot">
          {isText && !offer && !asks && point.status !== 'accepted' && point.status !== 'fixed' && (
            <button type="button" className="btn btn--sm btn--ghost-light" disabled={busy} onClick={() => startEdit(current)}>
              <Icon name="edit" size={15} /> לתקן את התשובה כאן
            </button>
          )}
          <button type="button" className="btn btn--sm btn--ghost-light" onClick={() => onFix(point.fieldId || undefined)}>
            <Icon name="pin" size={15} /> {point.fieldId ? 'למקום במסמך' : 'לעבודה'}
          </button>
          {point.level === 'nice' && point.status === 'open' && (
            <button type="button" className="fix__link" disabled={busy} onClick={() => void onAct('dismiss')}>
              לדלג על ההמלצה
            </button>
          )}
        </div>
      )}
    </article>
  )
}
