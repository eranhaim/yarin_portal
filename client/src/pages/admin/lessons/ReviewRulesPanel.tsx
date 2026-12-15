import { useEffect, useState } from 'react'
import { Icon } from '../../../components/Icon'
import { api, errorMessage } from '../../../lib/api'
import type { InstructionFields, ReviewRules } from '../../../lib/coachReview'
import { formatShortDateTime } from '../../../lib/format'
import '../review/review.css'

// The review instructions of one lesson (Yarin, 15 Dec: 8 fields). A draft does not reach the examiner; only the
// approved version does, from the next check. The approved examples (from the review centre) are listed below.

const STATUS = {
  none: { label: 'אין הוראות עדיין', tone: 'brand' },
  draft: { label: 'טיוטה, עוד לא בשימוש', tone: 'warn' },
  approved: { label: 'מאושר, בשימוש בבדיקה', tone: 'success' },
  changed: { label: 'יש שינויים שלא אושרו', tone: 'warn' },
} as const

const SHOWN = 3

export function ReviewRulesPanel({ taskId }: { taskId: string }) {
  const [rules, setRules] = useState<ReviewRules | null>(null)
  const [draft, setDraft] = useState<InstructionFields | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState('')
  const [allExamples, setAllExamples] = useState(false)

  const take = (r: ReviewRules) => {
    setRules(r)
    setDraft(r.instruction.draft)
  }

  useEffect(() => {
    api<ReviewRules>(`/admin/review-rules/${taskId}`)
      .then(take)
      .catch((err) => setError(errorMessage(err)))
  }, [taskId])

  if (error && !rules) return <div className="alert alert--error">{error}</div>
  if (!rules || !draft) {
    return (
      <div className="page-loader">
        <span className="spinner" />
      </div>
    )
  }

  const dirty = rules.fields.some((f) => draft[f.key] !== rules.instruction.draft[f.key])
  const status = STATUS[rules.instruction.status]
  const approved = rules.instruction.approved

  const run = async (path: string, method: 'PUT' | 'POST' | 'PATCH', body?: unknown, note = '') => {
    setBusy(true)
    setError('')
    setSaved('')
    try {
      take(await api<ReviewRules>(path, { method, body }))
      setSaved(note)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }
  const save = () => run(`/admin/review-rules/${taskId}`, 'PUT', { fields: draft }, 'הטיוטה נשמרה')
  const approve = async () => {
    if (dirty) {
      setBusy(true)
      try {
        await api(`/admin/review-rules/${taskId}`, { method: 'PUT', body: { fields: draft } })
      } catch (err) {
        setError(errorMessage(err))
        setBusy(false)
        return
      }
    }
    await run(`/admin/review-rules/${taskId}/approve`, 'POST', undefined, 'ההוראות אושרו. הבדיקה הבאה של השיעור משתמשת בהן.')
  }
  const toggle = (id: string, enabled: boolean) => run(`/admin/review-rules/${taskId}/examples/${id}`, 'PATCH', { enabled })

  const examples = allExamples ? rules.examples : rules.examples.slice(0, SHOWN)
  const inPrompt = new Set(rules.examples.filter((e) => e.enabled).slice(0, rules.examplesInPrompt).map((e) => e.id))

  return (
    <div className="rr">
      <header className="rr__head">
        <h2>הוראות בדיקה לשיעור</h2>
        <p className="adm-muted">מה הבודק והמלווה מחפשים בשיעור הזה. רק גרסה מאושרת נכנסת לבדיקה.</p>
        <p className={`chip chip--${status.tone}`}>{status.label}</p>
        {approved && (
          <p className="adm-muted rr__meta">
            גרסה {approved.version} · אושרה ע״י {approved.by}
            {approved.at && ` · ${formatShortDateTime(approved.at)}`}
          </p>
        )}
        {rules.instruction.draftSource === 'ai' && rules.instruction.status !== 'approved' && (
          <p className="alert alert--info">הטיוטה נכתבה ע״י AI מתוך תוכן השיעור. קראו, תקנו ואשרו.</p>
        )}
      </header>

      {rules.fields.map((f) => (
        <label key={f.key} className="field">
          <span className="field__label">{f.label}</span>
          <span className="field__hint">{f.hint}</span>
          <textarea className="textarea" rows={3} value={draft[f.key]} maxLength={4000} onChange={(e) => setDraft({ ...draft, [f.key]: e.target.value })} />
        </label>
      ))}

      {error && <div className="alert alert--error">{error}</div>}
      {saved && <div className="alert alert--success">{saved}</div>}
      <div className="rr__actions">
        <button type="button" className="btn btn--primary" disabled={busy || (!dirty && rules.instruction.status === 'approved')} onClick={() => void approve()}>
          <Icon name="check" size={16} /> אישור ההוראות
        </button>
        <button type="button" className="btn btn--outline" disabled={busy || !dirty} onClick={() => void save()}>
          שמירת טיוטה
        </button>
      </div>

      <section className="rr__examples">
        <h3>דוגמאות מאושרות ({rules.examples.length})</h3>
        <p className="adm-muted">
          תיקונים של מלווים למשוב של הבודק. {rules.examplesInPrompt} האחרונות שפעילות נכנסות לבדיקה.
        </p>
        {rules.examples.length === 0 && <p className="adm-muted">עוד אין. במרכז הבדיקה: עריכה של ממצא ואז "שמירה כדוגמה מאושרת".</p>}
        <ul className="rr__list">
          {examples.map((e) => (
            <li key={e.id} className={`rr__example${e.enabled ? '' : ' is-off'}`}>
              <p className="rr__example-head">
                <b>{e.fieldLabel || 'כללי'}</b>
                {inPrompt.has(e.id) && <span className="chip chip--success">בבדיקה</span>}
                <small className="adm-muted">
                  {e.by} · {formatShortDateTime(e.at)}
                </small>
              </p>
              <details>
                <summary>המשוב המתוקן</summary>
                {e.answer && <p className="rr__quote">תשובה: {e.answer}</p>}
                {e.examiner && <p className="rr__quote rr__quote--old">הבודק כתב: {e.examiner}</p>}
                <p className="rr__quote">{e.corrected}</p>
              </details>
              <button type="button" className="btn btn--ghost btn--sm" disabled={busy} onClick={() => void toggle(e.id, !e.enabled)}>
                {e.enabled ? 'להפסיק להשתמש' : 'להחזיר לשימוש'}
              </button>
            </li>
          ))}
        </ul>
        {rules.examples.length > SHOWN && (
          <button type="button" className="btn btn--ghost btn--sm" onClick={() => setAllExamples(!allExamples)}>
            {allExamples ? 'הצג פחות' : `הצג עוד (${rules.examples.length - SHOWN})`}
          </button>
        )}
      </section>

      {rules.instruction.history.length > 0 && (
        <details className="rr__history">
          <summary>גרסאות קודמות ({rules.instruction.history.length})</summary>
          <ul>
            {rules.instruction.history.map((h) => (
              <li key={h.version}>
                גרסה {h.version} · {h.by} {h.at && `· ${formatShortDateTime(h.at)}`}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  )
}
