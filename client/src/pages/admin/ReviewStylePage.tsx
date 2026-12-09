import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { AutoTextarea } from '../../components/AutoTextarea'
import { Icon } from '../../components/Icon'
import { LongText } from '../../components/LongText'
import { api, errorMessage } from '../../lib/api'
import { formatDateTime } from '../../lib/format'
import type { ReviewExample } from '../../lib/types'
import { WorkTabs } from './WorksPage'

// "Yarin's style": what the AI drafts of a check learn from. His own words about how he checks, and examples:
// checks he pasted from the past, and every check he sends in the app (with the draft he started from).

type StyleData = { guide: string; examples: ReviewExample[]; counts: { pasted: number; sent: number } }

export function ReviewStylePage() {
  const [data, setData] = useState<StyleData | null>(null)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      setData(await api<StyleData>('/admin/review-style'))
      setError(null)
    } catch (err) {
      setError(errorMessage(err))
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const remove = async (example: ReviewExample) => {
    if (!window.confirm('למחוק את הדוגמה? הטיוטות הבאות לא ילמדו ממנה.')) return
    try {
      await api(`/admin/review-style/examples/${example.id}`, { method: 'DELETE' })
      await load()
    } catch (err) {
      setError(errorMessage(err))
    }
  }

  return (
    <div className="adm-page">
      <header className="adm-page__head">
        <div>
          <h1>הסגנון של ירין</h1>
          <p>הטיוטות של הבדיקה לומדות מכאן: מהמילים שלכם על איך אתם בודקים, ומבדיקות שכתבתם. כל בדיקה שאתם שולחים באפליקציה נשמרת כאן לבד, יחד עם הטיוטה שממנה התחלתם.</p>
        </div>
      </header>
      <WorkTabs />

      {error && (
        <div className="alert alert--error" role="alert">
          <Icon name="alert" size={18} /> {error}
        </div>
      )}
      {!data ? (
        !error && (
          <div className="page-loader">
            <span className="spinner" />
          </div>
        )
      ) : (
        <div className="adm-style">
          <GuideForm initial={data.guide} />
          <ExampleForm onAdded={load} />
          <section className="adm-card adm-style__examples">
            <h2 className="adm-style__title">
              <Icon name="file" size={18} /> הדוגמאות
              <small>
                {data.counts.pasted} שהדבקתם · {data.counts.sent} שנשלחו באפליקציה
              </small>
            </h2>
            {data.examples.length === 0 ? (
              <p className="empty-note">עוד אין דוגמאות. הדביקו כמה בדיקות שכתבתם בעבר, או שלחו בדיקה מתוך עבודה.</p>
            ) : (
              <ul className="adm-style__list">
                {data.examples.map((e) => (
                  <li key={e.id}>
                    <details>
                      <summary>
                        <span className={`chip${e.source === 'pasted' ? ' chip--brand' : ''}`}>{e.source === 'pasted' ? 'הודבקה' : e.draft ? (e.edited ? 'נשלחה · שיניתם את הטיוטה' : 'נשלחה · כמו הטיוטה') : 'נשלחה'}</span>
                        <b>{e.taskTitle || 'בלי שם משימה'}</b>
                        <small>
                          {e.by && `${e.by} · `}
                          {formatDateTime(e.createdAt)}
                        </small>
                      </summary>
                      <div className="adm-style__body">
                        {e.work && (
                          <>
                            <h4>העבודה</h4>
                            <pre>{e.work}</pre>
                          </>
                        )}
                        {e.draft && e.edited && (
                          <>
                            <h4>הטיוטה</h4>
                            <pre>{e.draft}</pre>
                          </>
                        )}
                        <h4>{e.source === 'pasted' ? 'הבדיקה' : 'מה שנשלח'}</h4>
                        <pre>{e.final}</pre>
                        <button type="button" className="btn btn--sm btn--ghost" onClick={() => void remove(e)}>
                          <Icon name="trash" size={15} /> מחיקה
                        </button>
                      </div>
                    </details>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}
    </div>
  )
}

function GuideForm({ initial }: { initial: string }) {
  const [guide, setGuide] = useState(initial)
  const [state, setState] = useState<'idle' | 'busy' | 'saved'>('idle')
  const [error, setError] = useState<string | null>(null)

  const save = async (e: FormEvent) => {
    e.preventDefault()
    setState('busy')
    setError(null)
    try {
      await api('/admin/review-style', { method: 'PUT', body: { guide } })
      setState('saved')
    } catch (err) {
      setError(errorMessage(err))
      setState('idle')
    }
  }

  return (
    <form className="adm-card adm-style__guide" onSubmit={(e) => void save(e)}>
      <h2 className="adm-style__title">
        <Icon name="edit" size={18} /> איך אני בודק
      </h2>
      <p className="adm-style__hint">במילים שלכם: על מה אתם מסתכלים קודם, מה מחזיר עבודה, ואיך אתם מדברים עם הלקוח. למשל: „קודם כל העסק. תשובה שמתאימה לכל עסק חוזרת לתיקון. אני תמיד אומר מה בדיוק לכתוב במקום.”</p>
      <LongText
        label="איך אני בודק"
        rows={8}
        maxLength={6000}
        value={guide}
        onChange={(text) => {
          setGuide(text)
          setState('idle')
        }}
      />
      {error && (
        <div className="alert alert--error" role="alert">
          <Icon name="alert" size={18} /> {error}
        </div>
      )}
      <div className="adm-style__actions">
        <button type="submit" className="btn btn--primary" disabled={state === 'busy'}>
          {state === 'busy' ? <span className="spinner" /> : <Icon name="check" size={16} />} שמירה
        </button>
        {state === 'saved' && <span className="adm-style__saved">נשמר</span>}
      </div>
    </form>
  )
}

function ExampleForm({ onAdded }: { onAdded: () => Promise<void> }) {
  const [taskTitle, setTaskTitle] = useState('')
  const [work, setWork] = useState('')
  const [final, setFinal] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const add = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await api('/admin/review-style/examples', { body: { taskTitle, work, final } })
      setTaskTitle('')
      setWork('')
      setFinal('')
      await onAdded()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="adm-card adm-style__add" onSubmit={(e) => void add(e)}>
      <h2 className="adm-style__title">
        <Icon name="plus" size={18} /> בדיקה שכתבתם בעבר
      </h2>
      <p className="adm-style__hint">הדביקו בדיקה שכתבתם ללקוח (בוואטסאפ, במסמך או בהערות). עם העבודה שעליה כתבתם, הטיוטות לומדות טוב יותר. אל תכניסו שמות או טלפונים של לקוחות.</p>
      <label className="field">
        <span className="field__label">המשימה (לא חובה)</span>
        <input className="input" maxLength={200} value={taskTitle} onChange={(e) => setTaskTitle(e.target.value)} placeholder="למשל: הצעה שאי אפשר לסרב לה" />
      </label>
      <label className="field">
        <span className="field__label">העבודה של הלקוח (לא חובה)</span>
        <AutoTextarea className="textarea" rows={4} maxLength={4000} value={work} onChange={(e) => setWork(e.target.value)} />
      </label>
      <div className="field">
        <span className="field__label">הבדיקה שכתבתם</span>
        <LongText label="הבדיקה שכתבתם" rows={6} maxLength={8000} value={final} onChange={setFinal} required minLength={20} />
      </div>
      {error && (
        <div className="alert alert--error" role="alert">
          <Icon name="alert" size={18} /> {error}
        </div>
      )}
      <div className="adm-style__actions">
        <button type="submit" className="btn btn--primary" disabled={busy || final.trim().length < 20}>
          {busy ? <span className="spinner" /> : <Icon name="plus" size={16} />} הוספה
        </button>
      </div>
    </form>
  )
}
