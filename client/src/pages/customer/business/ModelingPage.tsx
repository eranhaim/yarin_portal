import { useCallback, useEffect, useState, type CSSProperties, type FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router'
import { Icon } from '../../../components/Icon'
import { LongText } from '../../../components/LongText'
import { api, errorMessage } from '../../../lib/api'
import { inspectVideo } from '../../../lib/media'
import { isRunning, TYPE_LABELS, VISUAL_LABELS, type Modeling, type ModelingHome, type ModelingScript } from '../../../lib/modeling'
import { contentTypeOf, putFile } from '../../../lib/upload'
import { BusinessTabs } from './BusinessTabs'
import { ModelingQuota } from './ModelingQuota'
import './crm.css'
import './modeling.css'

// "דוגמנות סרטון" (PDF task 13): bring a video that worked for someone else (or its text), see why it works, and get
// a new script for your business with the same structure. The work runs on the server; this page polls it.

type Edit = Pick<ModelingScript, 'title' | 'hook' | 'body' | 'cta'>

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
        <ModelingView id={openId} onBack={() => open(null)} />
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

/** Steps 2-5: the progress, the breakdown, the script to edit, and saving it as a content card. */
function ModelingView({ id, onBack }: { id: string; onBack: () => void }) {
  const [m, setM] = useState<Modeling | null>(null)
  const [edit, setEdit] = useState<Edit | null>(null)
  const [dirty, setDirty] = useState(false)
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState(false)
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState('')

  const take = useCallback((next: Modeling) => {
    setM(next)
    if (next.status === 'ready' && next.script) setEdit((old) => old ?? { title: next.script!.title, hook: next.script!.hook, body: next.script!.body, cta: next.script!.cta })
  }, [])

  useEffect(() => {
    api<{ modeling: Modeling }>(`/me/modeling/${id}`)
      .then((res) => take(res.modeling))
      .catch((err: unknown) => setError(errorMessage(err)))
  }, [id, take])

  // The work runs on the server: ask every 4 seconds until it ends (also after leaving and coming back).
  const running = m ? isRunning(m.status) : false
  useEffect(() => {
    if (!running) return
    let stopped = false
    const timer = window.setInterval(() => {
      api<{ modeling: Modeling }>(`/me/modeling/${id}`)
        .then((res) => !stopped && take(res.modeling))
        .catch(() => undefined)
    }, 4000)
    return () => {
      stopped = true
      window.clearInterval(timer)
    }
  }, [running, id, take])

  const change = (field: keyof Edit) => (value: string) => {
    setEdit((old) => (old ? { ...old, [field]: value } : old))
    setDirty(true)
    setSaved(false)
  }

  const saveEdit = async (): Promise<boolean> => {
    if (!dirty || !edit) return true
    const res = await api<{ modeling: Modeling }>(`/me/modeling/${id}`, { method: 'PATCH', body: edit })
    setM(res.modeling)
    setDirty(false)
    return true
  }

  const toContent = async () => {
    setError('')
    setBusy(true)
    try {
      await saveEdit()
      const res = await api<{ modeling: Modeling }>(`/me/modeling/${id}/content`, { body: {} })
      setM(res.modeling)
      setSaved(true)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  const retry = async () => {
    setError('')
    setBusy(true)
    try {
      const res = await api<{ modeling: Modeling }>(`/me/modeling/${id}/retry`, { body: {} })
      take(res.modeling)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  const copy = () => {
    if (!edit) return
    navigator.clipboard
      .writeText(edit.body)
      .then(() => {
        setCopied(true)
        window.setTimeout(() => setCopied(false), 1600)
      })
      .catch(() => setError('ההעתקה לא הצליחה. סמנו את הטקסט והעתיקו ידנית.'))
  }

  const back = (
    <button type="button" className="btn btn--ghost btn--sm mdl-back" onClick={onBack}>
      <Icon name="chevronRight" size={16} /> דוגמנות חדשה
    </button>
  )
  if (!m)
    return error ? (
      <>
        {back}
        <p className="alert alert--error">{error}</p>
      </>
    ) : (
      <span className="spinner" />
    )

  if (isRunning(m.status) || m.status === 'uploading') return <Working m={m} />

  if (m.status === 'failed')
    return (
      <section className="panel mdl-failed">
        {back}
        <p className="alert alert--error" role="alert">
          {m.error || 'משהו השתבש בדרך. נסו שוב.'}
        </p>
        {error && <p className="alert alert--error">{error}</p>}
        {m.canRetry && (
          <button type="button" className="btn btn--game" onClick={() => void retry()} disabled={busy}>
            {busy ? <span className="spinner" /> : <Icon name="refresh" size={16} />} לנסות שוב
          </button>
        )}
      </section>
    )

  const a = m.analysis
  return (
    <>
      {back}
      {a && (
        <section className="panel mdl-breakdown" aria-labelledby="mdl-breakdown-title">
          <h2 id="mdl-breakdown-title">הפירוק של הסרטון</h2>
          {a.summary && <p className="mdl-summary">{a.summary}</p>}
          <div className="mdl-tags">
            <span className="chip chip--brand" title={a.typeWhy}>
              סוג: {TYPE_LABELS[a.type]}
            </span>
            <span className="chip" title={a.visualWhy}>
              קונספט: {VISUAL_LABELS[a.visual]}
            </span>
          </div>
          <dl className="mdl-facts">
            <dt>ההוק (3 השניות הראשונות)</dt>
            <dd>
              {a.hook.text && <q>{a.hook.text}</q>}
              {a.hook.visual && <span>מה רואים: {a.hook.visual}</span>}
              <span>למה זה עובד: {a.hook.why}</span>
            </dd>
            <dt>למה הסוג הזה</dt>
            <dd>{a.typeWhy}</dd>
            <dt>איך זה מצולם</dt>
            <dd>{a.visualWhy}</dd>
            <dt>קריאה לפעולה</dt>
            <dd>{a.cta}</dd>
            <dt>קצב</dt>
            <dd>{a.pace}</dd>
          </dl>
          <h3>המבנה, לפי הסדר</h3>
          <ol className="mdl-beats">
            {a.beats.map((b, i) => (
              <li key={i}>
                <strong>{b.name}</strong> {b.text}
              </li>
            ))}
          </ol>
          <div className="mdl-copy">
            <div>
              <h3>
                <Icon name="check" size={15} /> מה להעתיק
              </h3>
              <ul>
                {a.copy.map((t, i) => (
                  <li key={i}>{t}</li>
                ))}
              </ul>
            </div>
            <div>
              <h3>
                <Icon name="x" size={15} /> מה לא להעתיק
              </h3>
              <ul>
                {a.avoid.map((t, i) => (
                  <li key={i}>{t}</li>
                ))}
              </ul>
            </div>
          </div>
        </section>
      )}

      {m.script && edit && (
        <section className="panel mdl-script" aria-labelledby="mdl-script-title">
          <h2 id="mdl-script-title">התסריט החדש שלכם</h2>
          <p className="field__hint">מה שבסוגריים מרובעים [כך] הוא פרט שחסר לנו. החליפו אותו בפרט האמיתי לפני הצילום.</p>
          {m.script.questions.length > 0 && (
            <div className="alert alert--info">
              <strong>כדי להשלים את התסריט:</strong>
              <ul>
                {m.script.questions.map((q, i) => (
                  <li key={i}>{q}</li>
                ))}
              </ul>
            </div>
          )}
          <label className="field">
            <span className="field__label">כותרת (הרעיון בשורה אחת)</span>
            <input className="input" value={edit.title} maxLength={120} onChange={(e) => change('title')(e.target.value)} />
          </label>
          <label className="field">
            <span className="field__label">ההוק (המשפט הראשון)</span>
            <input className="input" value={edit.hook} maxLength={300} onChange={(e) => change('hook')(e.target.value)} />
          </label>
          <div className="field">
            <LongText label="התסריט" value={edit.body} onChange={change('body')} rows={14} maxLength={6000} className="mdl-body" />
          </div>
          <label className="field">
            <span className="field__label">קריאה לפעולה</span>
            <input className="input" value={edit.cta} maxLength={300} onChange={(e) => change('cta')(e.target.value)} />
          </label>
          {m.script.shots && (
            <div className="mdl-shots">
              <h3>
                <Icon name="video" size={15} /> איך לצלם
              </h3>
              <p>{m.script.shots}</p>
            </div>
          )}
          {error && (
            <p className="alert alert--error" role="alert">
              {error}
            </p>
          )}
          <div className="mdl-actions">
            <button type="button" className="btn btn--game" onClick={() => void toContent()} disabled={busy || !edit.title.trim()}>
              {busy ? <span className="spinner" /> : <Icon name="plus" size={16} />} {m.contentId ? 'עדכון פריט התוכן' : 'שמירה כפריט תוכן'}
            </button>
            <button type="button" className="btn btn--outline" onClick={copy}>
              <Icon name={copied ? 'check' : 'copy'} size={16} /> {copied ? 'הועתק' : 'העתקת התסריט'}
            </button>
          </div>
          {saved && (
            <p className="alert alert--success" role="status">
              נשמר בעמודת „תסריט” בלוח התוכן. <Link to="/business/content">לניהול התוכן</Link>
            </p>
          )}
        </section>
      )}
    </>
  )
}

/** Step 2: the server reads the video and writes. The bar moves by the server's progress, and by the clock. */
function Working({ m }: { m: Modeling }) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [])
  const passed = Math.max(0, (now - new Date(m.stepAt).getTime()) / 1000)
  const video = m.source === 'video'
  // Reading the video is the first half (when there is a video); writing takes about a minute and a half.
  const writing = Math.min(0.95, passed / 100)
  const share =
    m.status === 'listening'
      ? 0.05 + 0.4 * Math.max(m.progress, Math.min(0.9, passed / Math.max(20, m.eta)))
      : video
        ? 0.45 + 0.5 * writing
        : 0.05 + 0.9 * writing
  const label = m.status === 'listening' ? 'צופים בסרטון ומקשיבים למה שנאמר בו…' : 'מפרקים את הסרטון וכותבים לכם תסריט…'
  return (
    <section className="panel mdl-working">
      <Bar share={share} label={label} />
      <p>זה לוקח בערך דקה או שתיים. אפשר לצאת ולחזור: התוצאה תחכה כאן, ברשימת הדוגמנויות.</p>
    </section>
  )
}
