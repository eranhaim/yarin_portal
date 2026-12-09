import { useState } from 'react'
import { AutoTextarea } from '../../components/AutoTextarea'
import { Icon } from '../../components/Icon'
import { api, errorMessage } from '../../lib/api'
import { israelDay } from '../../lib/format'
import type { HumanComment, ReviewDraft, WorkDetail } from '../../lib/types'
import { VoiceNote } from './VoiceNote'

// Yarin's own check, in the work modal: an AI draft in his style (from his past checks), comments next to the
// answers (what is wrong, why it matters, how to fix it, what the fixed answer must contain), and personal next
// steps. Nothing goes to the customer until he presses a decision button.

export type TaskPick = { on: boolean; title: string; description: string; priority: 'high' | 'normal'; dueAt: string }
export type Composer = {
  comments: HumanComment[]
  tasks: TaskPick[]
  fixes: ReviewDraft['fixes']
  /** What the draft suggests; null = no draft. */
  verdict: 'approve' | 'return' | null
  points: string
}

export const emptyComposer = (): Composer => ({ comments: [], tasks: [], fixes: [], verdict: null, points: '' })

const dayIn = (days: number) => israelDay(new Date(Date.now() + days * 86_400_000).toISOString())

/** The state of the editor when the modal opens: the saved draft of this version, or the check that was sent. */
export function composerOf(work: WorkDetail): Composer {
  if (work.draft) return fromDraft(work.draft)
  if (work.human?.status === 'returned') return { ...emptyComposer(), comments: work.human.comments ?? [] }
  return emptyComposer()
}

function fromDraft(draft: ReviewDraft): Composer {
  return {
    comments: draft.comments,
    // The draft's ideas for follow-up tasks start off (Eran, 2026-12-09: no follow-up task reaches a customer by itself).
    tasks: draft.tasks.map((t) => ({ on: false, title: t.title, description: t.description, priority: t.priority, dueAt: dayIn(t.dueInDays) })),
    fixes: draft.fixes,
    verdict: draft.verdict,
    points: draft.points,
  }
}

/** Yarin's points for the draft, typed or spoken (PDF task 44). */
const POINTS_MAX = 6000

export const newComment = (): HumanComment => ({ fieldId: '', label: '', quote: '', problem: '', why: '', fix: '', output: '', level: 'must' })

const FIX_STATUS = {
  fixed: { label: 'תוקן', tone: 'success' },
  partly: { label: 'חלקית', tone: 'warn' },
  open: { label: 'לא תוקן', tone: 'danger' },
} as const

type Props = {
  work: WorkDetail
  value: Composer
  onChange: (value: Composer) => void
  /** The draft's general message goes to the note box of the decision. */
  onNote: (note: string) => void
  /** A new draft was saved (the summary at the top reads it). */
  onDraft?: () => void
}

export function CheckComposer({ work, value, onChange, onNote, onDraft }: Props) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const set = (patch: Partial<Composer>) => onChange({ ...value, ...patch })
  const setComment = (i: number, patch: Partial<HumanComment>) => set({ comments: value.comments.map((c, j) => (j === i ? { ...c, ...patch } : c)) })
  const setTask = (i: number, patch: Partial<TaskPick>) => set({ tasks: value.tasks.map((t, j) => (j === i ? { ...t, ...patch } : t)) })
  const must = value.comments.filter((c) => c.level === 'must').length

  const draft = async () => {
    const edited = value.comments.length > 0
    if (edited && !window.confirm('הטיוטה החדשה תחליף את ההערות שכתבתם כאן. להמשיך?')) return
    setBusy(true)
    setError(null)
    try {
      const res = await api<{ draft: ReviewDraft }>(`/admin/works/${work.id}/draft`, { body: { points: value.points } })
      onChange(fromDraft(res.draft))
      onNote(res.draft.note)
      onDraft?.()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="adm-check" aria-label="הבדיקה שלכם">
      <header className="adm-check__head">
        <div>
          <h3>הבדיקה שלכם</h3>
          <p>הערות ליד התשובות: מה חסר, למה זה חשוב לעסק, איך לתקן, ומה צריך להופיע כדי לאשר.</p>
        </div>
      </header>

      <div className="adm-check__draft">
        <div className="adm-check__points">
          <AutoTextarea
            className="textarea"
            rows={2}
            maxLength={POINTS_MAX}
            value={value.points}
            onChange={(e) => set({ points: e.target.value })}
            placeholder="על מה לשים דגש (לא חובה, אפשר גם בקול). למשל: הקהל עדיין כללי מדי, וחסר מחיר להצעה."
            aria-label="נקודות לטיוטה"
          />
          <VoiceNote value={value.points} onText={(points) => set({ points })} max={POINTS_MAX} label="להגיד את הדגשים בקול" />
        </div>
        <button type="button" className="btn btn--primary" disabled={busy} onClick={() => void draft()}>
          {busy ? <span className="spinner" /> : <Icon name="sparkles" size={16} />}
          {busy ? 'כותב טיוטה…' : value.verdict ? 'טיוטה חדשה' : 'טיוטה בסגנון ירין'}
        </button>
      </div>
      {busy && <p className="adm-check__wait">קורא את העבודה, את העסק ואת הבדיקות הקודמות. זה לוקח עד דקה.</p>}
      {error && (
        <div className="alert alert--error" role="alert">
          <Icon name="alert" size={18} /> {error}
        </div>
      )}

      {value.verdict && (
        <p className={`adm-check__verdict is-${value.verdict}`}>
          <Icon name={value.verdict === 'approve' ? 'check' : 'edit'} size={16} />
          {value.verdict === 'approve' ? 'הטיוטה ממליצה לאשר.' : `הטיוטה ממליצה להחזיר לתיקון (${must} ${must === 1 ? 'הערת חובה' : 'הערות חובה'}).`} ההחלטה שלכם.
        </p>
      )}

      {value.fixes.length > 0 && (
        <div className="adm-check__fixes">
          <h4>מה תוקן מהבדיקה הקודמת</h4>
          <ul>
            {value.fixes.map((f, i) => (
              <li key={i}>
                <span className={`chip chip--${FIX_STATUS[f.status].tone}`}>{FIX_STATUS[f.status].label}</span>
                <span>
                  <b>{f.item}</b>
                  {f.note && <small>{f.note}</small>}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <ol className="adm-comments">
        {value.comments.map((c, i) => (
          <li key={i} id={`adm-comment-${i}`} className={`adm-comment is-${c.level}`}>
            <div className="adm-comment__head">
              <select className="select" value={c.fieldId} onChange={(e) => setComment(i, { fieldId: e.target.value, label: work.fields.find((f) => f.id === e.target.value)?.label ?? '' })} aria-label="על איזו תשובה">
                <option value="">כל העבודה</option>
                {work.fields.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.label.length > 70 ? `${f.label.slice(0, 70)}…` : f.label}
                  </option>
                ))}
              </select>
              <div className="adm-comment__level" role="radiogroup" aria-label="סוג ההערה">
                {(['must', 'nice'] as const).map((level) => (
                  <button key={level} type="button" role="radio" aria-checked={c.level === level} onClick={() => setComment(i, { level })}>
                    {level === 'must' ? 'חובה לתקן' : 'המלצה'}
                  </button>
                ))}
              </div>
              <button type="button" className="icon-btn icon-btn--danger" onClick={() => set({ comments: value.comments.filter((_, j) => j !== i) })} aria-label="מחיקת ההערה" title="מחיקת ההערה">
                <Icon name="trash" size={16} />
              </button>
            </div>
            {c.quote && (
              <div className="adm-comment__quoted">
                <blockquote className="adm-comment__quote">„{c.quote}”</blockquote>
                <button type="button" className="icon-btn" onClick={() => setComment(i, { quote: '' })} aria-label="להסיר את הציטוט" title="להסיר את הציטוט (ההערה תהיה על כל התשובה)">
                  <Icon name="x" size={14} />
                </button>
              </div>
            )}
            <label className="adm-comment__field">
              <span>מה חסר או לא נכון</span>
              <AutoTextarea className="textarea" rows={2} maxLength={1200} value={c.problem} onChange={(e) => setComment(i, { problem: e.target.value })} />
            </label>
            <label className="adm-comment__field">
              <span>למה זה חשוב לעסק</span>
              <AutoTextarea className="textarea" rows={1} maxLength={1200} value={c.why} onChange={(e) => setComment(i, { why: e.target.value })} />
            </label>
            <label className="adm-comment__field">
              <span>איך לתקן</span>
              <AutoTextarea className="textarea" rows={2} maxLength={1200} value={c.fix} onChange={(e) => setComment(i, { fix: e.target.value })} />
            </label>
            <label className="adm-comment__field">
              <span>מה צריך להופיע כדי לאשר</span>
              <AutoTextarea className="textarea" rows={1} maxLength={1200} value={c.output} onChange={(e) => setComment(i, { output: e.target.value })} />
            </label>
          </li>
        ))}
      </ol>
      <button type="button" className="btn btn--sm btn--outline adm-check__add" disabled={value.comments.length >= 12} onClick={() => set({ comments: [...value.comments, newComment()] })}>
        <Icon name="plus" size={15} /> הערה
      </button>

      {value.tasks.length > 0 && (
        <div className="adm-check__tasks">
          <h4>משימות המשך שהטיוטה מציעה</h4>
          <p>הן כבויות. רק משימה שסימנתם נפתחת ללקוח, יחד עם ההחלטה.</p>
          <ul>
            {value.tasks.map((t, i) => (
              <li key={i} className={t.on ? '' : 'is-off'}>
                <label className="adm-check__pick">
                  <input type="checkbox" checked={t.on} onChange={(e) => setTask(i, { on: e.target.checked })} />
                  <span className="visually-hidden">לפתוח את המשימה</span>
                </label>
                <div>
                  <input className="input" maxLength={200} value={t.title} onChange={(e) => setTask(i, { title: e.target.value })} aria-label="כותרת המשימה" disabled={!t.on} />
                  <AutoTextarea className="textarea" rows={2} maxLength={4000} value={t.description} onChange={(e) => setTask(i, { description: e.target.value })} aria-label="מה לעשות" disabled={!t.on} />
                  <div className="adm-check__task-meta">
                    <label className="toggle">
                      <input type="checkbox" checked={t.priority === 'high'} onChange={(e) => setTask(i, { priority: e.target.checked ? 'high' : 'normal' })} disabled={!t.on} />
                      דחוף
                    </label>
                    <label>
                      עד
                      <input className="input" type="date" value={t.dueAt} onChange={(e) => setTask(i, { dueAt: e.target.value })} disabled={!t.on} />
                    </label>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  )
}

/** The comments and the checked tasks, as the decision route takes them. */
export function decisionExtras(value: Composer) {
  return {
    comments: value.comments.filter((c) => c.problem.trim() || c.fix.trim() || c.output.trim()),
    tasks: value.tasks.filter((t) => t.on && t.title.trim()).map((t) => ({ title: t.title, description: t.description, priority: t.priority, dueAt: t.dueAt || null })),
  }
}
