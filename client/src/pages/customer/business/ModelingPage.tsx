import { useCallback, useEffect, useState, type CSSProperties, type FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router'
import { Icon } from '../../../components/Icon'
import { LongText } from '../../../components/LongText'
import { api, errorMessage } from '../../../lib/api'
import { inspectVideo } from '../../../lib/media'
import { isRunning, TYPE_LABELS, type Modeling, type ModelingHome } from '../../../lib/modeling'
import { contentTypeOf, putFile } from '../../../lib/upload'
import { BusinessTabs } from './BusinessTabs'
import { ModelingResult } from './modeling/ModelingResult'
import { ModelingQuota } from './ModelingQuota'
import './crm.css'
import './modeling.css'

// "דוגמנות סרטון" (PDF task 13): bring a video that worked for someone else (or its text), see why it works, and get
// a new script for your business with the same structure. The work runs on the server; this page polls it.

export function ModelingPage() {
  const [params, setParams] = useSearchParams()
  const openId = params.get('id')
  const [home, setHome] = useState<ModelingHome | null>(null)
  const [error, setError] = useState('')

  const loadHome = useCallback(() => {
    api<ModelingHome>('/me/modeling')
      .then(setHome)
      .catch((err: unknown) => setError(errorMessage(err)))
  }, [])
  useEffect(loadHome, [loadHome])

  const open = (id: string | null) => {
    setError('')
    setParams(id ? { id } : {})
    if (!id) loadHome()
  }

  return (
    <div className="metric metric--biz crm mdl">
      <BusinessTabs />
      <header className="tool-head">
        <div className="tool-head__text">
          <span className="gta-eyebrow">דוגמנות סרטון</span>
          <h1 className="gta-title">{openId ? 'לוקחים סרטון שעבד, וכותבים אחד כזה לעסק שלכם' : 'מצאתם סרטון שאתם רוצים למדל?'}</h1>
          <p>העלו את הסרטון, או הדביקו את מה שנאמר בו. אנחנו ננתח את התסריט, ההוק, המבנה, הצילום והעריכה, ונבנה לכם גרסה אישית שמתאימה לעסק ולקהל היעד שלכם.</p>
        </div>
        <div className="tool-head__actions">
          <Link className="btn btn--ghost mlib-open" to="/business/content/modeling/library">
            <Icon name="layers" size={16} /> הספרייה שלי
          </Link>
          <Link className="btn btn--ghost" to="/business/content">
            <Icon name="arrowLeft" size={16} /> חזרה לניהול תוכן
          </Link>
        </div>
      </header>

      {/* The monthly limit (Stage 3); it reads the numbers again after every new analysis. */}
      <ModelingQuota key={openId ?? 'home'} />

      {error && (
        <p className="alert alert--error" role="alert">
          {error}
        </p>
      )}

      {openId ? (
        <ModelingResult id={openId} ai={home?.ai ?? true} onBack={() => open(null)} />
      ) : home ? (
        <>
          <NewModeling home={home} first={params.get('mode') === 'text' ? 'text' : undefined} onStarted={(id) => open(id)} />
          {home.items.length > 0 && (
            <section className="panel mdl-list" aria-labelledby="mdl-list-title">
              <h2 id="mdl-list-title">הדוגמנויות שלכם</h2>
              <ul>
                {home.items.map((m) => (
                  <li key={m.id}>
                    <button type="button" onClick={() => open(m.id)}>
                      <strong>{m.title}</strong>
                      <small>
                        {new Date(m.createdAt).toLocaleDateString('he-IL')}
                        {m.type && ` · ${TYPE_LABELS[m.type]}`}
                        {m.status === 'failed' ? ' · נכשלה' : isRunning(m.status) ? ' · בעבודה' : m.saved ? ' · נשמרה כפריט תוכן' : ''}
                      </small>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      ) : (
        !error && <span className="spinner" />
      )}
    </div>
  )
}

/** A pasted text that is only a link: the server can't open links (yet), so it needs the words themselves. */
const ONLY_LINK = /^\s*(https?:\/\/|www\.)\S+\s*$/i

/** Step 1: a video or its text, and (optionally) the topic of the new video. `first` comes from the link (?mode=text). */
function NewModeling({ home, first, onStarted }: { home: ModelingHome; first?: 'text'; onStarted: (id: string) => void }) {
  const [mode, setMode] = useState<'video' | 'text'>(first ?? (home.video ? 'video' : 'text'))
  const [file, setFile] = useState<File | null>(null)
  const [text, setText] = useState('')
  const [topic, setTopic] = useState('')
  const [busy, setBusy] = useState(false)
  const [uploaded, setUploaded] = useState<number | null>(null)
  const [error, setError] = useState('')
  const maxMb = Math.round(home.limits.bytes / 1024 ** 2)

  const pick = async (chosen: File | null) => {
    setError('')
    setFile(null)
    if (!chosen) return
    if (chosen.size > home.limits.bytes) {
      setError(`הסרטון גדול מדי (עד ${maxMb}MB).`)
      return
    }
    const { duration } = await inspectVideo(chosen)
    if (duration && duration > home.limits.seconds + 1) {
      setError('הסרטון ארוך מ־3 דקות. דוגמנים סרטון קצר: חתכו אותו, או הדביקו את הטקסט שלו.')
      return
    }
    setFile(chosen)
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setError('')
    setBusy(true)
    try {
      if (mode === 'text') {
        const res = await api<{ modeling: Modeling }>('/me/modeling', { body: { source: 'text', text, topic } })
        onStarted(res.modeling.id)
        return
      }
      if (!file) throw new Error('בחרו סרטון')
      const { duration } = await inspectVideo(file)
      const contentType = contentTypeOf(file, 'video')
      const res = await api<{ modeling: Modeling; upload: { url: string; headers: Record<string, string> } }>('/me/modeling', {
        body: { source: 'video', name: file.name, contentType, size: file.size, topic, ...(duration ? { seconds: duration } : {}) },
      })
      setUploaded(0)
      await putFile(res.upload.url, file, res.upload.headers, setUploaded)
      await api(`/me/modeling/${res.modeling.id}/start`, { body: {} })
      onStarted(res.modeling.id)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
      setUploaded(null)
    }
  }

  if (!home.ai) return <p className="alert alert--info">הבינה המלאכותית לא זמינה כרגע. נסו שוב מאוחר יותר.</p>
  const onlyLink = mode === 'text' && ONLY_LINK.test(text)
  const ready = mode === 'text' ? text.trim().length > 0 && !onlyLink : Boolean(file)
  return (
    <form className="panel mdl-new" onSubmit={(e) => void submit(e)}>
      <div className="mdl-new__head">
        <h2>דוגמנות חדשה</h2>
        <p className="mdl-left">
          {home.left > 0 ? `נשארו לכם היום ${home.left} מתוך ${home.limits.perDay} דוגמנויות.` : 'השתמשתם בכל הדוגמנויות של היום. מחר ממשיכים!'}
        </p>
      </div>
      <div className="mdl-modes" role="radiogroup" aria-label="מה יש לכם מהסרטון?">
        <button type="button" role="radio" aria-checked={mode === 'video'} className={mode === 'video' ? 'is-on' : ''} onClick={() => setMode('video')} disabled={!home.video || busy}>
          <Icon name="upload" size={20} />
          <b>העלאת קובץ וידאו</b>
          <small>{home.video ? 'עד 3 דקות. ננתח גם את הצילום והעריכה' : 'לא זמין כרגע'}</small>
        </button>
        <button type="button" role="radio" aria-checked={mode === 'text'} className={mode === 'text' ? 'is-on' : ''} onClick={() => setMode('text')} disabled={busy}>
          <Icon name="file" size={20} />
          <b>הדבקת תמלול</b>
          <small>מה שנאמר בסרטון, או הכיתוב שמתחתיו</small>
        </button>
      </div>
      <p className="mdl-note">
        <Icon name="alert" size={15} />
        <span>
          <b>יש לכם רק קישור מאינסטגרם או מטיקטוק?</b> עוד אין לנו אפשרות לקרוא קישור ישירות. שמרו את הסרטון לטלפון או למחשב והעלו אותו, או הדביקו את הטקסט שלו.
        </span>
      </p>

      {mode === 'video' ? (
        <label className="field">
          <span className="field__label">הסרטון (עד 3 דקות, עד {maxMb}MB)</span>
          <input className="input" type="file" accept="video/*" onChange={(e) => void pick(e.target.files?.[0] ?? null)} disabled={busy} />
        </label>
      ) : (
        <div className="field">
          <LongText
            label="מה נאמר בסרטון"
            value={text}
            onChange={setText}
            rows={6}
            maxLength={home.limits.text}
            placeholder="הדביקו כאן את התמלול של הסרטון, או את מה שנאמר בו (אפשר גם את הכיתוב שמתחתיו)."
            disabled={busy}
          />
          {onlyLink && (
            <span className="field__error" role="alert">
              זה קישור, ואנחנו עוד לא יכולים לפתוח אותו. הדביקו את המילים שנאמרות בסרטון, או העלו את הקובץ.
            </span>
          )}
        </div>
      )}

      <label className="field">
        <span className="field__label">על מה הסרטון שלכם? (לא חובה)</span>
        <input className="input" value={topic} maxLength={home.limits.topic} onChange={(e) => setTopic(e.target.value)} placeholder="למשל: למה לא כדאי להתחיל דיאטה ביום ראשון" disabled={busy} />
        <span className="field__hint">אם תשאירו ריק, נבחר נושא מתוך מה שכתבתם על הלקוח וההצעה שלכם.</span>
      </label>

      {error && (
        <p className="alert alert--error" role="alert">
          {error}
        </p>
      )}
      {uploaded !== null && <Bar share={uploaded} label={`מעלים את הסרטון… ${Math.round(uploaded * 100)}%`} />}
      <button type="submit" className="btn btn--game btn--block" disabled={busy || !ready || home.left <= 0}>
        {busy ? <span className="spinner" /> : <Icon name="sparkles" size={17} />} פרקו לי וכתבו תסריט
      </button>
    </form>
  )
}

function Bar({ share, label }: { share: number; label: string }) {
  return (
    <div className="mdl-bar" role="status">
      <span>{label}</span>
      <i style={{ '--p': `${Math.round(Math.max(0.03, Math.min(1, share)) * 100)}%` } as CSSProperties} />
    </div>
  )
}
