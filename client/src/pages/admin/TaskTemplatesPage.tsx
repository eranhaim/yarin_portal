import { useEffect, useState } from 'react'
import { Icon } from '../../components/Icon'
import { api, errorMessage } from '../../lib/api'
import { formatDate } from '../../lib/format'
import { LEVELS, type TaskLevel } from '../../lib/tasks'
import './workPlan.css'

// "תבניות משימות P1" (Yarin, 15 Dec, answer 11): the lines of daily sales work that the system opens for every
// customer by their sales readiness. Yarin and Oran edit the wording, the time, the level, the order and which ones
// are on. What each line measures in the customer's data (when it shows, when it counts as done) is fixed in the code.

type Template = {
  key: string
  title: string
  result: string
  minutes: number
  level: TaskLevel
  active: boolean
  order: number
  measure: { group: 'ready' | 'build'; when: string; done: string; path: string }
}
type Data = { templates: Template[]; by: string; at: string | null; saved: boolean }

const GROUPS: { key: 'ready' | 'build'; title: string; lead: string }[] = [
  { key: 'ready', title: 'מוכנים למכור', lead: 'לקוחות שמוכנים למכור, ועסק קיים מהיום הראשון.' },
  { key: 'build', title: 'עוד לא מוכנים למכור', lead: 'לקוחות שבודקים כיוון, קהל והצעה.' },
]

export function TaskTemplatesPage() {
  const [data, setData] = useState<Data | null>(null)
  const [rows, setRows] = useState<Template[]>([])
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState(false)

  const fill = (res: Data) => {
    setData(res)
    setRows(res.templates)
  }

  useEffect(() => {
    api<Data>('/admin/task-templates')
      .then(fill)
      .catch((err) => setError(errorMessage(err)))
  }, [])

  const change = (key: string, patch: Partial<Template>) => {
    setSaved(false)
    setRows((list) => list.map((t) => (t.key === key ? { ...t, ...patch } : t)))
  }
  const move = (key: string, by: -1 | 1) => {
    setSaved(false)
    setRows((list) => {
      const sorted = [...list].sort((a, b) => a.order - b.order)
      const i = sorted.findIndex((t) => t.key === key)
      const j = i + by
      if (i < 0 || j < 0 || j >= sorted.length) return list
      ;[sorted[i], sorted[j]] = [sorted[j]!, sorted[i]!]
      return sorted.map((t, n) => ({ ...t, order: n + 1 }))
    })
  }

  const save = async () => {
    setBusy(true)
    setError(null)
    try {
      fill(await api<Data>('/admin/task-templates', { method: 'PUT', body: { templates: rows.map(({ measure: _m, ...t }) => t) } }))
      setSaved(true)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  const reset = async () => {
    setBusy(true)
    setError(null)
    try {
      fill(await api<Data>('/admin/task-templates', { method: 'DELETE' }))
      setSaved(true)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="adm-page ttpl">
      <header className="adm-page__head">
        <div>
          <h1>תבניות משימות P1</h1>
          <p>עבודת המכירות היומית שהמערכת פותחת לכל לקוח לפי המוכנות למכירה.</p>
        </div>
      </header>
      {error && <div className="alert alert--error">{error}</div>}
      {!data ? (
        <span className="spinner" />
      ) : (
        <>
          {GROUPS.map((g) => (
            <section key={g.key} className="adm-card wplan">
              <h2>{g.title}</h2>
              <p className="wplan__lead">{g.lead}</p>
              <ul className="ttpl__list">
                {rows
                  .filter((t) => t.measure.group === g.key)
                  .sort((a, b) => a.order - b.order)
                  .map((t) => (
                    <li key={t.key} className={t.active ? '' : 'is-off'}>
                      <div className="ttpl__row">
                        <label className="ttpl__on">
                          <input type="checkbox" checked={t.active} onChange={(e) => change(t.key, { active: e.target.checked })} /> פעילה
                        </label>
                        <input className="input ttpl__title" value={t.title} maxLength={160} aria-label="כותרת המשימה" onChange={(e) => change(t.key, { title: e.target.value })} />
                        <span className="ttpl__move">
                          <button type="button" className="adm-link-btn" aria-label="למעלה" onClick={() => move(t.key, -1)}>
                            <Icon name="chevronUp" size={14} />
                          </button>
                          <button type="button" className="adm-link-btn" aria-label="למטה" onClick={() => move(t.key, 1)}>
                            <Icon name="chevronDown" size={14} />
                          </button>
                        </span>
                      </div>
                      <details className="wplan__fold">
                        <summary>
                          <Icon name="edit" size={14} /> תוצאה, זמן ורמה
                        </summary>
                        <div className="wplan__row">
                          <label className="field wplan__wide">
                            <span className="field__label">התוצאה הנדרשת</span>
                            <input className="input" value={t.result} maxLength={300} onChange={(e) => change(t.key, { result: e.target.value })} />
                          </label>
                          <label className="field wplan__target">
                            <span className="field__label">דקות</span>
                            <input className="input" type="number" min={5} max={240} value={t.minutes} onChange={(e) => change(t.key, { minutes: Math.min(240, Math.max(5, Math.round(Number(e.target.value) || 5))) })} />
                          </label>
                          <label className="field wplan__target">
                            <span className="field__label">רמה</span>
                            <select className="select" value={t.level} onChange={(e) => change(t.key, { level: Number(e.target.value) as TaskLevel })}>
                              {LEVELS.map((l) => (
                                <option key={l.level} value={l.level}>
                                  P{l.level} · {l.name}
                                </option>
                              ))}
                            </select>
                          </label>
                        </div>
                        <p className="wplan__note">
                          מופיעה כש: {t.measure.when}. נחשבת כבוצעה היום כש: {t.measure.done}.
                        </p>
                      </details>
                    </li>
                  ))}
              </ul>
            </section>
          ))}
          <div className="wplan__actions">
            <button type="button" className="btn btn--primary btn--sm" disabled={busy} onClick={() => void save()}>
              {busy ? <span className="spinner" /> : <Icon name="check" size={15} />} שמירת התבניות
            </button>
            {data.saved && (
              <button type="button" className="adm-link-btn" disabled={busy} onClick={() => void reset()}>
                חזרה לנוסח ההתחלתי
              </button>
            )}
            {saved && (
              <small className="wplan__saved" role="status">
                נשמר
              </small>
            )}
            {data.at && (
              <small className="wplan__hint">
                עודכן {formatDate(data.at)}
                {data.by ? ` · ${data.by}` : ''}
              </small>
            )}
          </div>
          <p className="wplan__note">כל לקוח רואה עד שלוש שורות כאלה ביום, רק כשיש בנתונים שלו עבודה בשבילן. הפולואפים מופיעים בשורה של הפולואפים, והפניות היזומות בשורה של היעד השבועי כשיש יעד.</p>
        </>
      )}
    </div>
  )
}
