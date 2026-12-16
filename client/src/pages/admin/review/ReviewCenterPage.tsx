import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useParams } from 'react-router'
import { Icon } from '../../../components/Icon'
import { api, errorMessage } from '../../../lib/api'
import type { CoachReviewView, Decision, Finding, FindingAction, ReviewTask, SourceKey } from '../../../lib/coachReview'
import { formatDateTime, formatShortDateTime } from '../../../lib/format'
import { CoachReviewCard } from '../../customer/CoachReviewCard'
import { VoiceNote } from '../VoiceNote'
import { VersionCompare } from '../WorkCompare'
import { ImproveCard } from './ImproveCard'
import './review.css'

// The coach review centre (Yarin, 15 Dec; Dor's document of the same day). One hand-in on one screen, in the order
// of the work: what changed first, then the whole work, the examiner's findings with the coach's choice on each, one
// instruction, the decision and the areas, the tasks, a preview, and one publish to every area. WhatsApp is a draft.

type Form = {
  findings: { action: FindingAction | null; edited: string }[]
  instruction: string
  worked: string
  decided: string
  internal: string
  goal: string
  decision: Decision | null
  section: string
  sourcesOff: SourceKey[]
  tasks: (Omit<ReviewTask, 'dueAt' | 'created'> & { dueAt: string; created: boolean })[]
}

const ACTIONS: { key: FindingAction; label: string; icon: 'check' | 'edit' | 'list' | 'eyeOff' | 'x' }[] = [
  { key: 'approve', label: 'אישור', icon: 'check' },
  { key: 'edit', label: 'עריכה', icon: 'edit' },
  { key: 'task', label: 'משימה', icon: 'list' },
  { key: 'internal', label: 'הערה פנימית', icon: 'eyeOff' },
  { key: 'skip', label: 'דילוג', icon: 'x' },
]

const DECISIONS: { key: Decision; label: string }[] = [
  { key: 'approve', label: 'אישור העבודה' },
  { key: 'return', label: 'החזרה לתיקון' },
  { key: 'section', label: 'החזרה של חלק אחד' },
]

const POINT_STATUS: Record<string, string> = {
  accepted: 'הלקוח קיבל',
  fixed: 'הלקוח תיקן',
  dismissed: 'נסגר',
  disputed: 'הלקוח לא מסכים',
  question: 'הלקוח שאל',
  open: 'פתוח אצל הלקוח',
}

const EVENT_LABEL: Record<string, string> = {
  opened: 'נפתחה בדיקה',
  saved: 'שמירה',
  'answer-edit': 'ניסוח תשובה',
  'answer-edit-removed': 'ניסוח תשובה הוסר',
  drafted: 'טיוטת AI',
  improved: 'שיפור עבודה ב-AI',
  'improve-applied': 'שינוי אושר לשדה',
  'improve-rejected': 'שינוי נדחה',
  'improve-undone': 'שינוי בוטל',
  example: 'נשמרה דוגמה מאושרת',
  published: 'פורסם',
  'whatsapp-copied': 'הודעת וואטסאפ הועתקה',
  'whatsapp-edited': 'הודעת וואטסאפ נערכה',
}

const SHOWN = 3
const dayOf = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('en-CA', { timeZone: 'Asia/Jerusalem' }) : '')

function formOf(r: CoachReviewView): Form {
  return {
    findings: r.findings.map((f) => ({ action: f.action, edited: f.edited })),
    instruction: r.session.instruction,
    worked: r.session.worked,
    decided: r.session.decided,
    internal: r.session.internal,
    goal: r.session.goal,
    decision: r.session.decision,
    section: r.session.section,
    sourcesOff: r.sources.filter((s) => s.available && !s.on).map((s) => s.key),
    tasks: r.session.tasks.map((t) => ({ ...t, dueAt: dayOf(t.dueAt) })),
  }
}

function bodyOf(form: Form) {
  return {
    ...form,
    findings: form.findings.map((f, index) => ({ index, action: f.action, edited: f.edited })),
    // A task without a title is not saved yet (the coach is still typing it).
    tasks: form.tasks.filter((t) => t.title.trim()).map((t) => ({ key: t.key, title: t.title, description: t.description, fieldId: t.fieldId, dueAt: t.dueAt || null })),
  }
}

export function ReviewCenterPage() {
  const { id: workId = '' } = useParams()
  const [review, setReview] = useState<CoachReviewView | null>(null)
  const [form, setForm] = useState<Form | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState('')
  const [saving, setSaving] = useState<'idle' | 'dirty' | 'saving' | 'saved'>('idle')
  const timer = useRef<number | undefined>(undefined)
  const pending = useRef<Form | null>(null)
  const reviewId = useRef('')

  const adopt = useCallback((r: CoachReviewView, resetForm: boolean) => {
    reviewId.current = r.id
    setReview(r)
    if (resetForm) setForm(formOf(r))
  }, [])

  const open = useCallback(
    (named = '') => {
      setError('')
      api<{ review: CoachReviewView }>(`/admin/reviews/${workId}${named ? `?review=${named}` : ''}`)
        .then((r) => adopt(r.review, true))
        .catch((err) => setError(errorMessage(err)))
    },
    [workId, adopt],
  )
  useEffect(() => open(), [open])

  const path = (tail = '') => `/admin/reviews/${workId}${tail}?review=${reviewId.current}`

  /** Writes the waiting changes now (before the AI draft, the publish and leaving the page). */
  const flush = useCallback(async () => {
    window.clearTimeout(timer.current)
    const next = pending.current
    if (!next) return true
    pending.current = null
    setSaving('saving')
    try {
      const r = await api<{ review: CoachReviewView }>(`/admin/reviews/${workId}?review=${reviewId.current}`, { method: 'PUT', body: bodyOf(next) })
      adopt(r.review, false)
      setSaving(pending.current ? 'dirty' : 'saved')
      return true
    } catch (err) {
      setError(errorMessage(err))
      setSaving('dirty')
      return false
    }
  }, [workId, adopt])

  useEffect(() => {
    const leave = () => void flush()
    window.addEventListener('pagehide', leave)
    return () => {
      window.removeEventListener('pagehide', leave)
      leave()
    }
  }, [flush])

  const change = (patch: Partial<Form>) => {
    if (!form) return
    const next = { ...form, ...patch }
    setForm(next)
    pending.current = next
    setSaving('dirty')
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => void flush(), 900)
  }

  const act = async (name: string, tail: string, body?: unknown, resetForm = false) => {
    setBusy(name)
    setError('')
    try {
      if (!(await flush())) return
      const r = await api<{ review: CoachReviewView }>(path(tail), { method: 'POST', body })
      adopt(r.review, resetForm)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy('')
    }
  }

  if (!review || !form) {
    return error ? (
      <div className="alert alert--error" role="alert">
        <Icon name="alert" size={18} /> {error}
      </div>
    ) : (
      <div className="page-loader">
        <span className="spinner" />
      </div>
    )
  }

  const locked = review.status !== 'draft'
  const w = review.work

  return (
    <div className="rc">
      <Link to="/admin/works" className="rc__back">
        <Icon name="chevronRight" size={16} /> לכל העבודות
      </Link>

      <header className="rc__head">
        <p className="adm-muted">
          {w.customer.name} · גרסה {review.version}
          {w.submittedAt && ` · הוגשה ${formatShortDateTime(w.submittedAt)}`}
        </p>
        <h1>{w.title}</h1>
        <p className="rc__chips">
          {review.published && <span className="chip chip--success">פורסם</span>}
          {!review.published && w.stuck && <span className="chip chip--danger">נתקע אחרי 2 סבבים</span>}
          {!review.published && !w.stuck && w.human === 'requested' && <span className="chip chip--warn">ביקש/ה בדיקה אישית</span>}
          {review.outdated && <span className="chip chip--warn">הוגשה גרסה {review.newest}</span>}
        </p>
        {w.request && <p className="rc__request">״{w.request}״</p>}
      </header>

      {review.outdated && (
        <div className="alert alert--info rc__outdated">
          <span>הלקוח הגיש גרסה חדשה ({review.newest}). הבדיקה הזו היא על גרסה {review.version}.</span>
          <button type="button" className="btn btn--sm btn--primary" onClick={() => open()}>
            לבדיקה של הגרסה החדשה
          </button>
        </div>
      )}

      {error && (
        <div className="alert alert--error" role="alert">
          <Icon name="alert" size={18} /> {error}
        </div>
      )}

      {review.published && <PublishedBox review={review} busy={busy} act={act} />}

      {/* 1. What changed, first (Dor: the coach reads the change before the whole work). */}
      {review.changes ? (
        <VersionCompare compare={review.changes} />
      ) : (
        <p className="rc__first adm-muted">
          <Icon name="layers" size={16} /> גרסה ראשונה: אין גרסה קודמת להשוות.
        </p>
      )}

      <ImproveCard review={review} locked={locked} busy={busy} act={act} />

      <WholeWork review={review} locked={locked} busy={busy} act={act} />

      <Findings review={review} form={form} locked={locked} busy={busy} change={change} act={act} />

      {!locked && (
        <section className="rc__card" aria-label="הנחיה">
          <h2>ההנחיה שלך</h2>
          <p className="adm-muted">מה חשוב לך בבדיקה הזו. הטיוטה נכתבת לפיה.</p>
          <textarea className="textarea" rows={3} maxLength={6000} value={form.instruction} onChange={(e) => change({ instruction: e.target.value })} placeholder="למשל: הקהל עדיין רחב מדי; לאשר את החלק של המוצר." />
          <VoiceNote value={form.instruction} onText={(instruction) => change({ instruction })} max={6000} label="להגיד את ההנחיה בקול" />
          <details className="rc__sources">
            <summary>על מה הטיוטה נשענת</summary>
            {review.sources.map((s) => (
              <label key={s.key} className={`rc__source${s.available ? '' : ' is-off'}`}>
                <input
                  type="checkbox"
                  checked={s.available && !form.sourcesOff.includes(s.key)}
                  disabled={!s.available || s.required}
                  onChange={(e) => change({ sourcesOff: e.target.checked ? form.sourcesOff.filter((k) => k !== s.key) : [...form.sourcesOff, s.key] })}
                />
                {s.label}
                {!s.available && <small> (אין)</small>}
              </label>
            ))}
            <p className="adm-muted">
              הוראות הבדיקה של השיעור:{' '}
              <Link to={review.instruction.link}>{review.instruction.status === 'approved' ? `מאושרות (גרסה ${review.instruction.version})` : review.instruction.status === 'none' ? 'עוד אין' : 'טיוטה, לא בשימוש'}</Link>
            </p>
          </details>
          <button type="button" className="btn btn--soft" disabled={Boolean(busy)} onClick={() => void act('draft', '/draft', undefined, true)}>
            <Icon name="sparkles" size={16} /> {busy === 'draft' ? 'כותב טיוטה…' : review.session.draftedAt ? 'טיוטה חדשה (רק לשדות ריקים)' : 'טיוטה לפי ההנחיה'}
          </button>
        </section>
      )}

      <Decide review={review} form={form} locked={locked} change={change} />

      <Tasks review={review} form={form} locked={locked} change={change} />

      <details className="rc__card rc__preview">
        <summary>
          <Icon name="eye" size={16} /> מה הלקוח יראה
        </summary>
        <CoachReviewCard review={review.preview} preview />
      </details>

      {!locked && <PublishBar review={review} form={form} busy={busy} saving={saving} act={act} />}

      <History review={review} onOpen={(id) => open(id)} />
    </div>
  )
}

type Act = (name: string, tail: string, body?: unknown, resetForm?: boolean) => Promise<void>

function WholeWork({ review, locked, busy, act }: { review: CoachReviewView; locked: boolean; busy: string; act: Act }) {
  const [editing, setEditing] = useState<{ fieldId: string; text: string } | null>(null)
  const save = async (fieldId: string, text: string) => {
    await act(`answer-${fieldId}`, '/answer-edit', { fieldId, text })
    setEditing(null)
  }
  return (
    <details className="rc__card rc__work">
      <summary>
        <Icon name="file" size={16} /> כל העבודה
      </summary>
      {review.sections.map((s) => (
        <section key={s.title} className="rc__section">
          <h3>{s.title}</h3>
          {s.fields.map((f) => (
            <div key={f.id} className="rc__field">
              <p className="rc__field-label">
                {f.label} {f.approved && <span className="chip chip--success">אושר</span>}
              </p>
              <p className="rc__answer">{f.answer || <span className="adm-muted">אין תשובה</span>}</p>
              {f.coachEdit && editing?.fieldId !== f.id && (
                <div className="rc__coach-edit">
                  <p className="rc__coach-edit-head">
                    <Icon name="edit" size={14} /> הניסוח של {f.coachEdit.by} (לא התשובה של הלקוח)
                  </p>
                  <p className="rc__answer">{f.coachEdit.text}</p>
                </div>
              )}
              {!locked &&
                (editing?.fieldId === f.id ? (
                  <div className="rc__edit-box">
                    <textarea className="textarea" rows={4} maxLength={8000} value={editing.text} onChange={(e) => setEditing({ fieldId: f.id, text: e.target.value })} />
                    <div className="rc__row">
                      <button type="button" className="btn btn--sm btn--primary" disabled={Boolean(busy)} onClick={() => void save(f.id, editing.text)}>
                        שמירת הניסוח
                      </button>
                      {f.coachEdit && (
                        <button type="button" className="btn btn--sm btn--ghost" disabled={Boolean(busy)} onClick={() => void save(f.id, '')}>
                          הסרת הניסוח
                        </button>
                      )}
                      <button type="button" className="btn btn--sm btn--ghost" onClick={() => setEditing(null)}>
                        ביטול
                      </button>
                    </div>
                  </div>
                ) : (
                  <button type="button" className="btn btn--sm btn--ghost" onClick={() => setEditing({ fieldId: f.id, text: f.coachEdit?.text ?? f.answer })}>
                    <Icon name="edit" size={14} /> {f.coachEdit ? 'לערוך את הניסוח' : 'לנסח את התשובה'}
                  </button>
                ))}
            </div>
          ))}
        </section>
      ))}
      {review.fileText && (
        <details>
          <summary>הטקסט מהקובץ</summary>
          <p className="rc__answer">{review.fileText}</p>
        </details>
      )}
      {review.files.length > 0 && <p className="adm-muted">קבצים: {review.files.join(' · ')}</p>}
    </details>
  )
}

function Findings({ review, form, locked, busy, change, act }: { review: CoachReviewView; form: Form; locked: boolean; busy: string; change: (p: Partial<Form>) => void; act: Act }) {
  const [all, setAll] = useState(false)
  const set = (i: number, patch: Partial<Form['findings'][number]>) => change({ findings: form.findings.map((f, j) => (j === i ? { ...f, ...patch } : f)) })
  const pick = (f: Finding, action: FindingAction) => {
    const now = form.findings[f.index]
    if (!now) return
    const next = now.action === action ? null : action
    set(f.index, { action: next, edited: next === 'edit' && !now.edited ? f.text : now.edited })
  }
  const list = all ? review.findings : review.findings.slice(0, SHOWN)
  const decided = form.findings.filter((f) => f.action).length

  return (
    <section className="rc__card" aria-label="ממצאים">
      <header className="rc__card-head">
        <h2>הממצאים</h2>
        {review.findings.length > 0 && (
          <span className="adm-muted">
            {decided}/{review.findings.length} עם החלטה
          </span>
        )}
      </header>
      {review.examiner && (
        <p className="rc__examiner">
          <b>הבודק:</b> {review.examiner.resultLabel}
          {review.examiner.headline && ` · ${review.examiner.headline}`}
        </p>
      )}
      {review.findings.length === 0 && <p className="adm-muted">אין ממצאים. אפשר לכתוב הנחיה ולבקש טיוטה, או להחליט ישר.</p>}
      <ol className="rc__findings">
        {list.map((f) => {
          const now = form.findings[f.index] ?? { action: null, edited: '' }
          return (
            <li key={f.index} className={`rc__finding${now.action ? ` is-${now.action}` : ''}`}>
              <p className="rc__finding-head">
                <span className={`chip chip--${f.level === 'must' ? 'warn' : 'brand'}`}>{f.level === 'must' ? 'חובה' : 'המלצה'}</span>
                {f.label && <b>{f.label}</b>}
                {f.from === 'draft' && <small className="adm-muted">מהטיוטה</small>}
                {f.customerStatus && <small className="adm-muted">· {POINT_STATUS[f.customerStatus] ?? f.customerStatus}</small>}
              </p>
              <p className="rc__finding-text">{f.text}</p>
              <div className="rc__actions" role="group" aria-label="מה לעשות עם הממצא">
                {ACTIONS.map((a) => (
                  <button key={a.key} type="button" disabled={locked} aria-pressed={now.action === a.key} className={`rc__action${now.action === a.key ? ' is-on' : ''}`} onClick={() => pick(f, a.key)}>
                    <Icon name={a.icon} size={14} /> {a.label}
                  </button>
                ))}
              </div>
              {now.action === 'edit' && (
                <div className="rc__edit-box">
                  <textarea className="textarea" rows={3} maxLength={2400} disabled={locked} value={now.edited} onChange={(e) => set(f.index, { edited: e.target.value })} aria-label="המשוב בניסוח שלך" />
                  {f.example ? (
                    <span className="chip chip--success">
                      <Icon name="check" size={12} /> נשמר כדוגמה מאושרת
                    </span>
                  ) : (
                    <button type="button" className="btn btn--sm btn--outline" disabled={Boolean(busy) || !now.edited.trim() || now.edited.trim() === f.text.trim()} onClick={() => void act(`example-${f.index}`, `/findings/${f.index}/example`)}>
                      <Icon name="star" size={14} /> שמירה כדוגמה מאושרת לשיעור
                    </button>
                  )}
                </div>
              )}
              {now.action === 'internal' && <p className="adm-muted rc__hint">נשאר בהיסטוריה הפנימית. הלקוח לא רואה.</p>}
              {now.action === 'task' && <p className="adm-muted rc__hint">נכנס לרשימת המשימות למטה.</p>}
            </li>
          )
        })}
      </ol>
      {review.findings.length > SHOWN && (
        <button type="button" className="btn btn--ghost btn--sm" onClick={() => setAll(!all)}>
          {all ? 'הצג פחות' : `הצג עוד (${review.findings.length - SHOWN})`}
        </button>
      )}
    </section>
  )
}

function Decide({ review, form, locked, change }: { review: CoachReviewView; form: Form; locked: boolean; change: (p: Partial<Form>) => void }) {
  return (
    <section className="rc__card" aria-label="החלטה">
      <h2>ההחלטה</h2>
      <div className="rc__decisions" role="radiogroup" aria-label="ההחלטה">
        {DECISIONS.map((d) => (
          <button key={d.key} type="button" role="radio" aria-checked={form.decision === d.key} disabled={locked} className={`rc__decision${form.decision === d.key ? ` is-on is-${d.key}` : ''}`} onClick={() => change({ decision: d.key })}>
            {d.label}
          </button>
        ))}
      </div>
      {form.decision === 'section' && (
        <label className="field">
          <span className="field__label">איזה חלק חוזר</span>
          <select className="select" disabled={locked} value={form.section} onChange={(e) => change({ section: e.target.value })}>
            <option value="">בחרו חלק</option>
            {review.sections.map((s) => (
              <option key={s.title} value={s.title}>
                {s.title}
              </option>
            ))}
          </select>
        </label>
      )}
      <Area label="על מה עבדנו" value={form.worked} max={4000} locked={locked} onChange={(worked) => change({ worked })} />
      <Area label="מה החלטנו" value={form.decided} max={4000} locked={locked} onChange={(decided) => change({ decided })} />
      <Area label="המטרה" value={form.goal} max={2000} locked={locked} onChange={(goal) => change({ goal })} rows={2} />
      <Area label="פנימי, לא נשלח ללקוח" value={form.internal} max={4000} locked={locked} onChange={(internal) => change({ internal })} internal />
    </section>
  )
}

function Area({ label, value, max, locked, onChange, rows = 3, internal = false }: { label: string; value: string; max: number; locked: boolean; onChange: (v: string) => void; rows?: number; internal?: boolean }) {
  return (
    <label className={`field${internal ? ' rc__internal' : ''}`}>
      <span className="field__label">
        {internal && <Icon name="eyeOff" size={14} />} {label}
      </span>
      <textarea className="textarea" rows={rows} maxLength={max} disabled={locked} value={value} onChange={(e) => onChange(e.target.value)} />
    </label>
  )
}

function Tasks({ review, form, locked, change }: { review: CoachReviewView; form: Form; locked: boolean; change: (p: Partial<Form>) => void }) {
  const fields = review.sections.flatMap((s) => s.fields)
  const fromFindings = review.findings.filter((f) => form.findings[f.index]?.action === 'task')
  const set = (i: number, patch: Partial<Form['tasks'][number]>) => change({ tasks: form.tasks.map((t, j) => (j === i ? { ...t, ...patch } : t)) })
  return (
    <section className="rc__card" aria-label="משימות">
      <h2>המשימות</h2>
      {fromFindings.length > 0 && (
        <p className="adm-muted">
          + {fromFindings.length} {fromFindings.length === 1 ? 'משימה' : 'משימות'} מהממצאים
        </p>
      )}
      {form.tasks.map((t, i) => (
        <div key={t.key || i} className="rc__task">
          <input className="input" disabled={locked || t.created} maxLength={300} placeholder="מה עושים" value={t.title} onChange={(e) => set(i, { title: e.target.value })} aria-label="כותרת המשימה" />
          <textarea className="textarea" rows={2} disabled={locked || t.created} maxLength={8000} placeholder="פירוט (לא חובה)" value={t.description} onChange={(e) => set(i, { description: e.target.value })} aria-label="פירוט המשימה" />
          <div className="rc__row">
            <select className="select" disabled={locked || t.created} value={t.fieldId} onChange={(e) => set(i, { fieldId: e.target.value })} aria-label="שדה בעבודה">
              <option value="">בלי שדה</option>
              {fields.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.label.slice(0, 60)}
                </option>
              ))}
            </select>
            <input className="input" type="date" disabled={locked || t.created} value={t.dueAt} onChange={(e) => set(i, { dueAt: e.target.value })} aria-label="עד מתי" />
            {!locked && !t.created && (
              <button type="button" className="btn btn--ghost btn--sm" onClick={() => change({ tasks: form.tasks.filter((_, j) => j !== i) })} aria-label="הסרת המשימה">
                <Icon name="trash" size={14} />
              </button>
            )}
          </div>
        </div>
      ))}
      {!locked && form.tasks.length < 12 && (
        <button type="button" className="btn btn--outline btn--sm" onClick={() => change({ tasks: [...form.tasks, { key: '', title: '', description: '', fieldId: '', dueAt: '', created: false }] })}>
          <Icon name="plus" size={14} /> משימה
        </button>
      )}
    </section>
  )
}

function PublishBar({ review, form, busy, saving, act }: { review: CoachReviewView; form: Form; busy: string; saving: string; act: Act }) {
  const [sure, setSure] = useState(false)
  const open = form.findings.filter((f) => !f.action).length
  const missing = !form.decision ? 'בחרו החלטה' : form.decision === 'section' && !form.section ? 'בחרו איזה חלק חוזר' : ''
  return (
    <div className="rc__publish">
      <p className="adm-muted rc__saving">{saving === 'saving' ? 'שומר…' : saving === 'dirty' ? 'יש שינויים…' : saving === 'saved' ? 'נשמר' : ''}</p>
      {sure ? (
        <div className="rc__sure">
          <p>
            {open > 0 ? `${open} ממצאים בלי החלטה ייחשבו "דילוג". ` : ''}
            הבדיקה תפורסם ללקוח בכל המקומות (משימה, יומן בדיקות, משימות).
          </p>
          <div className="rc__row">
            <button type="button" className="btn btn--primary" disabled={Boolean(busy)} onClick={() => void act('publish', '/publish').then(() => setSure(false))}>
              <Icon name="send" size={16} /> {busy === 'publish' ? 'מפרסם…' : 'פרסום עכשיו'}
            </button>
            <button type="button" className="btn btn--ghost" onClick={() => setSure(false)}>
              עוד לא
            </button>
          </div>
        </div>
      ) : (
        <button type="button" className="btn btn--primary btn--block" disabled={Boolean(busy) || Boolean(missing) || review.outdated} onClick={() => setSure(true)}>
          {missing || (review.outdated ? 'יש גרסה חדשה יותר' : 'פרסום הבדיקה')}
        </button>
      )}
    </div>
  )
}

function PublishedBox({ review, busy, act }: { review: CoachReviewView; busy: string; act: Act }) {
  const [text, setText] = useState(review.whatsapp?.text ?? '')
  const [copyError, setCopyError] = useState('')
  const p = review.published
  if (!p) return null
  const copy = async () => {
    setCopyError('')
    try {
      await navigator.clipboard.writeText(text)
      await act('whatsapp', '/whatsapp', { text, status: 'copied' })
    } catch {
      setCopyError('ההעתקה לא הצליחה. סמנו את הטקסט והעתיקו ידנית.')
    }
  }
  const DECISION = { approve: 'אושרה', return: 'חזרה לתיקון', section: `חלק חזר לתיקון: ${p.section}` }
  return (
    <section className="rc__card rc__published" aria-label="פורסם">
      <p className="rc__published-head">
        <Icon name="check" size={18} /> פורסם ע״י {p.by} · {formatDateTime(p.at)} · העבודה {DECISION[p.decision]}
      </p>
      <p className="adm-muted">
        {p.comments} הערות · {p.tasks} משימות · הלקוח רואה את הבדיקה בעמוד {review.customerLink}
      </p>
      {review.whatsapp && (
        <details className="rc__whatsapp">
          <summary>
            הודעת וואטסאפ: {review.whatsapp.status === 'copied' ? `הועתקה ${review.whatsapp.at ? formatShortDateTime(review.whatsapp.at) : ''} (לא נשלחה מכאן)` : 'טיוטה, לא נשלחה'}
          </summary>
          <textarea className="textarea" rows={5} maxLength={2000} value={text} onChange={(e) => setText(e.target.value)} aria-label="טיוטת ההודעה" />
          <button type="button" className="btn btn--outline btn--sm" disabled={Boolean(busy)} onClick={() => void copy()}>
            <Icon name="copy" size={14} /> העתקה
          </button>
          {copyError && <p className="alert alert--error">{copyError}</p>}
        </details>
      )}
    </section>
  )
}

function History({ review, onOpen }: { review: CoachReviewView; onOpen: (id: string) => void }) {
  const { reviews, events } = review.history
  if (!reviews.length && !events.length) return null
  return (
    <details className="rc__card rc__history">
      <summary>
        <Icon name="clock" size={16} /> היסטוריה
      </summary>
      {reviews.length > 0 && (
        <ul className="rc__history-list">
          {reviews.map((r) => (
            <li key={r.id}>
              <button type="button" className="btn btn--ghost btn--sm" onClick={() => onOpen(r.id)}>
                גרסה {r.version} · {r.coach} · {r.status === 'published' ? `פורסם ${r.publishedAt ? formatShortDateTime(r.publishedAt) : ''}` : 'טיוטה'}
              </button>
            </li>
          ))}
        </ul>
      )}
      <ul className="rc__history-list">
        {events.map((e, i) => (
          <li key={i}>
            <small className="adm-muted">{formatShortDateTime(e.at)}</small> {e.by} · {EVENT_LABEL[e.action] ?? e.action}
            {e.detail && ` · ${e.detail}`}
          </li>
        ))}
      </ul>
    </details>
  )
}
