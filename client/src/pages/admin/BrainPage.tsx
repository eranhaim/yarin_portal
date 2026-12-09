import { useCallback, useEffect, useRef, useState, type CSSProperties, type FormEvent } from 'react'
import { Link } from 'react-router'
import { AutoTextarea } from '../../components/AutoTextarea'
import { Icon } from '../../components/Icon'
import { LongText } from '../../components/LongText'
import { api, errorMessage } from '../../lib/api'
import { formatDateTime } from '../../lib/format'
import { AUDIENCE, CATEGORIES, CATEGORY } from '../../lib/knowledge'
import type { Brain, BrainCoach, BrainItem, BrainVersion, CoachPersona, KnowledgeAudience, KnowledgeCategory } from '../../lib/types'
import { contentTypeOf, putFile } from '../../lib/upload'
import { canRecord, clock, useRecorder } from '../../lib/voice'
import { AdiKnowledgeCard, AudiencePicker, CategoryPicker, GateNote, RuleForm } from './KnowledgeParts'

// The brain: everything the coaches and Adi know. Yarin and Oren add text, documents, recordings and corrections; the
// AI turns them into teaching notes that can be edited. Each item has a kind (knowledge, work method, procedure,
// criteria) and keeps its earlier versions. New knowledge reaches customers only after a check: the coaches pass
// their tests with it, and Adi's knowledge is published after a try in her test chat (PDF tasks 56–59).

const ACCEPT = 'application/pdf,.docx,.pptx,.xlsx,.txt,.md,.csv,image/*,audio/*,video/*'

export function BrainPage() {
  const [brain, setBrain] = useState<Brain | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [testing, setTesting] = useState(false)
  const [kind, setKind] = useState<KnowledgeCategory | 'all'>('all')
  const [who, setWho] = useState<KnowledgeAudience | 'all'>('all')

  const load = useCallback(async () => {
    try {
      setBrain(await api<Brain>('/admin/brain'))
    } catch (err) {
      setError(errorMessage(err))
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  // While the AI learns or a coach is tested, the page follows.
  const busy = brain ? brain.items.some((i) => i.status === 'processing') || brain.coaches.some((c) => c.running) : false
  useEffect(() => {
    if (!busy) return
    const timer = window.setInterval(() => void load(), 4000)
    return () => window.clearInterval(timer)
  }, [busy, load])

  const waiting = brain?.coaches.filter((c) => (c.waiting || !c.released) && !c.running) ?? []
  // "Adi" shows what Adi learns (adi and both); "the coaches" shows what they learn (coaches and both).
  const forWho = (item: BrainItem) => who === 'all' || item.audience === who || (item.audience === 'both' && who !== 'both')
  const shown = brain?.items.filter((i) => forWho(i) && (kind === 'all' || i.category === kind)) ?? []
  const count = (c: KnowledgeCategory | 'all') => brain?.items.filter((i) => forWho(i) && (c === 'all' || i.category === c)).length ?? 0

  const test = async () => {
    setTesting(true)
    setError(null)
    try {
      for (const c of waiting) await api(`/admin/lab/${c.key}/run`, { method: 'POST' })
      await load()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setTesting(false)
    }
  }

  return (
    <div className="adm-page">
      <header className="adm-page__head">
        <div>
          <h1>המוח</h1>
          <p>כל מה שהמאמנים ועדי יודעים. הוסיפו טקסט, מסמכים, מצגות, הקלטות שבהן אתם מסבירים, או תיקון לתשובה, והם ילמדו את השיטה שלכם, במילים שלכם.</p>
        </div>
      </header>

      {error && (
        <div className="alert alert--error" role="alert">
          <Icon name="alert" size={18} /> {error}
        </div>
      )}

      {!brain ? (
        !error && (
          <div className="page-loader">
            <span className="spinner" />
          </div>
        )
      ) : (
        <>
          <section className="adm-brain__sum">
            <div>
              <b>{brain.size.lessons}</b>
              <span>שיעורים</span>
              <small>{brain.size.lessonWords.toLocaleString('he-IL')} מילים של שיטה</small>
            </div>
            <div>
              <b>{brain.size.items}</b>
              <span>פריטים שהוספתם</span>
              <small>{brain.size.itemWords.toLocaleString('he-IL')} מילים</small>
            </div>
            {brain.coaches.map((c) => (
              <div key={c.key} className={`is-${c.running ? 'run' : c.waiting ? 'wait' : c.released ? 'open' : 'closed'}`}>
                <b className="adm-brain__state">
                  {c.running ? <span className="spinner" /> : <Icon name={c.waiting ? 'clock' : c.released ? 'check' : 'lock'} size={20} />}
                </b>
                <span>{c.title}</span>
                <small>{c.running ? 'בבדיקה עכשיו' : c.waiting ? 'ידע חדש מחכה לבדיקה' : c.released ? 'עובד עם כל הידע' : 'סגור עד שיעבור בדיקה'}</small>
              </div>
            ))}
          </section>

          {waiting.length > 0 && !busy && (
            <div className="adm-brain__release">
              <span>
                <strong>הידע השתנה.</strong> הלקוחות ממשיכים עם הידע הקודם, עד שהמאמנים יעברו את הבדיקות הקבועות עם החדש.
              </span>
              <button type="button" className="btn btn--primary" onClick={() => void test()} disabled={testing}>
                {testing ? <span className="spinner" /> : <Icon name="shield" size={17} />} בדיקה ופתיחה ללקוחות
              </button>
              <Link to="/admin/lab">למעבדה</Link>
            </div>
          )}

          <AdiKnowledgeCard adi={brain.adi} onChanged={load} />

          <AddKnowledge brain={brain} onAdded={load} />

          {brain.items.length === 0 ? (
            <div className="adm-empty">
              <Icon name="brain" size={40} />
              <h2>עוד לא הוספתם ידע</h2>
              <p>המאמנים כבר יודעים את מה שנלמד בשיעורים. כאן מוסיפים את כל השאר: התסריטים, ההוקים, הסיפורים והכללים שלכם.</p>
            </div>
          ) : (
            <>
              <div className="adm-brain__filters">
                <div className="adm-brain__ways" role="group" aria-label="סינון לפי סוג">
                  {(['all', ...CATEGORIES] as const).map((c) => (
                    <button key={c} type="button" aria-pressed={kind === c} onClick={() => setKind(c)}>
                      {c === 'all' ? 'הכול' : CATEGORY[c].label} <small>{count(c)}</small>
                    </button>
                  ))}
                </div>
                <select className="select" value={who} onChange={(e) => setWho(e.target.value as KnowledgeAudience | 'all')} aria-label="סינון לפי מי לומד">
                  <option value="all">כל הלומדים</option>
                  <option value="coaches">מה שהמאמנים לומדים</option>
                  <option value="adi">מה שעדי לומדת</option>
                  <option value="both">רק משותף לשניהם</option>
                </select>
              </div>
              {shown.length === 0 ? (
                <p className="empty-note">אין פריטים מהסוג הזה.</p>
              ) : (
                <div className="adm-brain__list">
                  {shown.map((item) => (
                    <ItemCard key={item.id} item={item} coaches={brain.coaches} onChanged={load} />
                  ))}
                </div>
              )}
            </>
          )}
        </>
      )}
    </div>
  )
}

function CoachPicker({ coaches, value, onChange, disabled }: { coaches: BrainCoach[]; value: CoachPersona[]; onChange: (value: CoachPersona[]) => void; disabled?: boolean }) {
  return (
    <div className="adm-content__audience">
      <span>אילו מאמנים?</span>
      {coaches.map((c) => (
        <button key={c.key} type="button" aria-pressed={value.includes(c.key)} disabled={disabled} onClick={() => onChange(value.includes(c.key) ? value.filter((v) => v !== c.key) : [...value, c.key])}>
          {c.title}
        </button>
      ))}
      <small>{value.length === 0 ? 'כל המאמנים' : 'רק מי שמסומן'}</small>
    </div>
  )
}

type Way = 'text' | 'file' | 'voice' | 'rule'
const WAYS: { key: Way; label: string; icon: 'edit' | 'upload' | 'mic' | 'check' }[] = [
  { key: 'text', label: 'טקסט', icon: 'edit' },
  { key: 'file', label: 'קבצים והקלטות', icon: 'upload' },
  { key: 'voice', label: 'מקליטים הסבר', icon: 'mic' },
  { key: 'rule', label: 'מתיקון או משוב', icon: 'check' },
]

function AddKnowledge({ brain, onAdded }: { brain: Brain; onAdded: () => Promise<void> }) {
  const [way, setWay] = useState<Way>('text')
  const [title, setTitle] = useState('')
  const [text, setText] = useState('')
  const [personas, setPersonas] = useState<CoachPersona[]>([])
  const [category, setCategory] = useState<KnowledgeCategory>('knowledge')
  const [audience, setAudience] = useState<KnowledgeAudience>('coaches')
  const [ruleKey, setRuleKey] = useState(0)
  const [saved, setSaved] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const recorder = useRecorder()
  const input = useRef<HTMLInputElement>(null)

  const addText = async (e: FormEvent) => {
    e.preventDefault()
    setBusy('שומרים…')
    setError(null)
    try {
      await api('/admin/brain/text', { body: { title, text, personas, category, audience } })
      setTitle('')
      setText('')
      await onAdded()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(null)
    }
  }

  const addFiles = async (files: File[], voice: boolean) => {
    setError(null)
    try {
      for (const file of files) {
        setBusy(`מעלים את ${file.name}…`)
        const place = await api<{ item: BrainItem; upload: { url: string; headers: Record<string, string> } }>('/admin/brain/files', {
          body: { title: files.length === 1 ? title : '', name: file.name, contentType: contentTypeOf(file), size: file.size, voice, personas, category, audience },
        })
        await putFile(place.upload.url, file, place.upload.headers, (p) => setBusy(`מעלים את ${file.name}: ${Math.round(p * 100)}%`))
        await api(`/admin/brain/${place.item.id}/learn`, { method: 'POST' })
      }
      setTitle('')
      await onAdded()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(null)
    }
  }

  const keep = async () => {
    const recording = await recorder.stop(`הסבר ${new Date().toLocaleDateString('he-IL')}`)
    if (recording) await addFiles([recording.file], true)
  }

  return (
    <section className="adm-card adm-brain__add">
      <div className="adm-brain__ways" role="tablist" aria-label="איך מוסיפים ידע">
        {WAYS.map((w) => (
          <button key={w.key} type="button" role="tab" aria-selected={way === w.key} disabled={recorder.state !== 'idle'} onClick={() => (setWay(w.key), setSaved(null))}>
            <Icon name={w.icon} size={17} /> {w.label}
          </button>
        ))}
      </div>

      {way === 'rule' ? (
        <>
          <p className="adm-brain__note">תיקון לתשובה של עדי או של מאמן, או משוב מקצועי, הופך לכלל כללי שאפשר להשתמש בו שוב עם כל משתתף. פרטים של לקוח לא נכנסים לכלל.</p>
          {saved && (
            <div className="alert alert--info">
              <Icon name="check" size={16} /> „{saved}” נשמר.
            </div>
          )}
          <RuleForm
            key={ruleKey}
            ai={brain.enabled}
            onSaved={(item) => {
              setSaved(item.title)
              setRuleKey((k) => k + 1)
              void onAdded()
            }}
          />
        </>
      ) : (
        <>
          <label className="field">
            <span className="field__label">כותרת (לא חובה)</span>
            <input className="input" value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} placeholder="למשל: 30 ההוקים שהכי עבדו לנו" />
          </label>
          <CategoryPicker value={category} onChange={setCategory} disabled={busy !== null} />
          <AudiencePicker value={audience} onChange={setAudience} disabled={busy !== null} />
          {audience !== 'adi' && <CoachPicker coaches={brain.coaches} value={personas} onChange={setPersonas} disabled={busy !== null} />}
          <GateNote audience={audience} />
        </>
      )}

      {way === 'text' && (
        <form onSubmit={(e) => void addText(e)}>
          <AutoTextarea
            className="textarea"
            rows={8}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="הדביקו כאן הכול: השיטה, שלבים, כללים, דוגמאות של הוקים ומסרים, תסריטי שיחה, סיפורים, מה לא לעשות…"
          />
          <button type="submit" className="btn btn--primary" disabled={busy !== null || text.trim().length < 30}>
            {busy ? <span className="spinner" /> : <Icon name="brain" size={17} />} {busy ?? 'להכניס למוח'}
          </button>
        </form>
      )}

      {way === 'file' && (
        <div
          className="adm-brain__drop"
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault()
            const files = [...e.dataTransfer.files]
            if (files.length && !busy) void addFiles(files, false)
          }}
        >
          <Icon name="upload" size={30} />
          <p>PDF, Word, מצגות, טבלאות, תמונות, הקלטות של הרצאות ושיחות, וסרטונים.</p>
          <button type="button" className="btn btn--primary" onClick={() => input.current?.click()} disabled={busy !== null}>
            {busy ? <span className="spinner" /> : <Icon name="plus" size={17} />} {busy ?? 'בחירת קבצים'}
          </button>
          <input
            ref={input}
            type="file"
            hidden
            multiple
            accept={ACCEPT}
            onChange={(e) => {
              const files = [...(e.target.files ?? [])]
              e.target.value = ''
              if (files.length) void addFiles(files, false)
            }}
          />
        </div>
      )}

      {way === 'voice' && (
        <div className="adm-brain__voice">
          {!canRecord() ? (
            <p>הדפדפן הזה לא תומך בהקלטה. אפשר להקליט בטלפון ולהעלות את הקובץ.</p>
          ) : recorder.state === 'idle' ? (
            <>
              <p>מסבירים בקול, כמו לתלמיד: איך אתם בונים הוק, איך עונים ל„יקר לי”, מה הסדר הנכון. המוח מקשיב וכותב מזה חומר לימוד.</p>
              <button type="button" className="btn btn--primary" onClick={() => void recorder.start()} disabled={busy !== null}>
                {busy ? <span className="spinner" /> : <Icon name="mic" size={18} />} {busy ?? 'מתחילים להקליט'}
              </button>
            </>
          ) : (
            <>
              <i className="adm-brain__level" style={{ '--l': recorder.level } as CSSProperties} aria-hidden="true" />
              <b>{clock(recorder.seconds)}</b>
              <button type="button" className="btn btn--ghost" onClick={recorder.pause}>
                <Icon name={recorder.state === 'paused' ? 'play' : 'pause'} size={16} /> {recorder.state === 'paused' ? 'המשך' : 'השהיה'}
              </button>
              <button type="button" className="btn btn--ghost" onClick={recorder.cancel}>
                ביטול
              </button>
              <button type="button" className="btn btn--primary" onClick={() => void keep()}>
                <Icon name="brain" size={17} /> סיום ולימוד
              </button>
            </>
          )}
        </div>
      )}

      {(way === 'file' || way === 'voice') && brain.speech === 'local' && <small className="adm-brain__note">הקלטות מפוענחות בשרת, וזה לוקח בערך פי ארבעה מאורך ההקלטה. אפשר לסגור את הדף, הלמידה ממשיכה.</small>}
      {(way === 'file' || way === 'voice') && brain.speech === 'off' && <small className="adm-brain__note">זיהוי הדיבור לא פעיל בשרת, לכן הקלטות לא יילמדו. מסמכים ותמונות כן.</small>}
      {(error ?? recorder.error) && (
        <div className="alert alert--error" role="alert">
          <Icon name="alert" size={18} /> {error ?? recorder.error}
        </div>
      )}
    </section>
  )
}

function ItemCard({ item, coaches, onChanged }: { item: BrainItem; coaches: BrainCoach[]; onChanged: () => Promise<void> }) {
  const [draft, setDraft] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const act = async (work: () => Promise<unknown>) => {
    setBusy(true)
    setError(null)
    try {
      await work()
      await onChanged()
      return true
    } catch (err) {
      setError(errorMessage(err))
      return false
    } finally {
      setBusy(false)
    }
  }
  const patch = (body: Partial<Pick<BrainItem, 'title' | 'personas' | 'category' | 'audience' | 'method' | 'enabled'>>) => act(() => api(`/admin/brain/${item.id}`, { method: 'PATCH', body }))
  const words = item.method.split(/\s+/).filter(Boolean).length
  const rule = item.source === 'feedback'

  return (
    <article className={`adm-card adm-brain__item${item.enabled ? '' : ' is-off'}`}>
      <div className="adm-card__head">
        <div>
          <h2>{item.title}</h2>
          <p>
            <Icon name={rule ? 'check' : item.source === 'text' ? 'edit' : item.source === 'voice' ? 'mic' : 'file'} size={14} /> {rule ? 'כלל מתיקון' : item.fileName || 'טקסט'} · {item.by} · {formatDateTime(item.createdAt)}
            {item.status === 'ready' && ` · ${words.toLocaleString('he-IL')} מילים`}
          </p>
          <p className="adm-brain__tags">
            <span className={`adm-brain__tag is-${item.category}`}>{CATEGORY[item.category].label}</span>
            <span className="adm-brain__tag">{AUDIENCE[item.audience]}</span>
          </p>
        </div>
        <span className={`chip chip--${item.status === 'ready' ? (item.enabled ? 'success' : 'warn') : item.status === 'failed' ? 'danger' : 'brand'}`}>
          {item.status === 'ready' ? (item.enabled ? 'במוח' : 'כבוי') : item.status === 'failed' ? 'נכשל' : `לומד… ${item.progress > 0 ? `${Math.round(item.progress * 100)}%` : ''}`}
        </span>
      </div>

      {item.status === 'failed' && <div className="alert alert--error">{item.error}</div>}
      {item.status === 'ready' && (
        <>
          <details className="adm-brain__notes">
            <summary>סוג ומי לומד</summary>
            <div className="adm-brain__props">
              <CategoryPicker value={item.category} onChange={(category) => void patch({ category })} disabled={busy} />
              <AudiencePicker value={item.audience} onChange={(audience) => void patch({ audience })} disabled={busy} />
              {item.audience !== 'adi' && <CoachPicker coaches={coaches} value={item.personas} onChange={(personas) => void patch({ personas })} disabled={busy} />}
            </div>
          </details>
          {draft === null ? (
            <details className="adm-brain__notes">
              <summary>{rule ? 'הכלל' : 'מה נלמד מזה'}</summary>
              <pre>{item.method}</pre>
              {item.raw && (
                <details>
                  <summary>המקור</summary>
                  <pre>{item.raw}</pre>
                </details>
              )}
            </details>
          ) : (
            <LongText label={rule ? 'הכלל' : 'מה נלמד מזה'} rows={14} value={draft} onChange={setDraft} />
          )}
          {item.versions.length > 0 && <Versions item={item} onChanged={onChanged} />}
        </>
      )}
      {error && <div className="alert alert--error">{error}</div>}

      <div className="adm-brain__actions">
        {draft !== null ? (
          <>
            <button type="button" className="btn btn--sm btn--primary" disabled={busy} onClick={() => void patch({ method: draft }).then((ok) => ok && setDraft(null))}>
              {busy ? <span className="spinner" /> : <Icon name="check" size={15} />} שמירה
            </button>
            <button type="button" className="btn btn--sm btn--ghost" onClick={() => setDraft(null)}>
              ביטול
            </button>
          </>
        ) : (
          <>
            {item.status === 'ready' && (
              <>
                <button type="button" className="btn btn--sm btn--ghost" onClick={() => setDraft(item.method)} disabled={busy}>
                  <Icon name="edit" size={15} /> עריכה
                </button>
                <button type="button" className="btn btn--sm btn--ghost" onClick={() => void patch({ enabled: !item.enabled })} disabled={busy}>
                  {item.enabled ? 'כיבוי' : 'הפעלה'}
                </button>
              </>
            )}
            {item.status !== 'processing' && !rule && (
              <button type="button" className="btn btn--sm btn--ghost" disabled={busy} onClick={() => void act(() => api(`/admin/brain/${item.id}/learn`, { method: 'POST' }))}>
                <Icon name="refresh" size={15} /> לימוד מחדש
              </button>
            )}
            <button type="button" className="btn btn--sm btn--ghost" disabled={busy} onClick={() => window.confirm('למחוק את הפריט מהמוח? מחיקה היא סופית, עם כל הגרסאות.') && void act(() => api(`/admin/brain/${item.id}`, { method: 'DELETE' }))}>
              <Icon name="trash" size={15} /> מחיקה
            </button>
          </>
        )}
      </div>
    </article>
  )
}

/** The earlier versions of one item, and the way back to one of them (PDF task 58). */
function Versions({ item, onChanged }: { item: BrainItem; onChanged: () => Promise<void> }) {
  const [full, setFull] = useState<BrainVersion[] | null>(null)
  const [open, setOpen] = useState<number | null>(null)
  const [busy, setBusy] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)

  const load = async () => {
    if (full) return
    try {
      setFull((await api<{ versions: BrainVersion[] }>(`/admin/brain/${item.id}/versions`)).versions)
    } catch (err) {
      setError(errorMessage(err))
    }
  }

  const restore = async (index: number) => {
    if (!window.confirm('להחזיר את הגרסה הזו? הגרסה של עכשיו נשמרת ברשימה, כך ששום דבר לא הולך לאיבוד.')) return
    setBusy(index)
    setError(null)
    try {
      await api(`/admin/brain/${item.id}/versions/${index}/restore`, { method: 'POST' })
      setFull(null)
      setOpen(null)
      await onChanged()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(null)
    }
  }

  return (
    <details className="adm-brain__notes" onToggle={(e) => e.currentTarget.open && void load()}>
      <summary>גרסאות קודמות ({item.versions.length})</summary>
      <ul className="adm-versions">
        {item.versions.map((v) => {
          const text = full?.find((f) => f.index === v.index)
          return (
            <li key={v.index}>
              <span>
                <b>{formatDateTime(v.at)}</b> · {v.by || 'המערכת'} · {v.why} · {CATEGORY[v.category].label} · {v.words.toLocaleString('he-IL')} מילים
              </span>
              <span className="adm-versions__actions">
                <button type="button" className="btn btn--sm btn--ghost" disabled={!text} onClick={() => setOpen(open === v.index ? null : v.index)}>
                  <Icon name="eye" size={14} /> {open === v.index ? 'הסתרה' : 'הצגה'}
                </button>
                <button type="button" className="btn btn--sm btn--ghost" disabled={busy !== null} onClick={() => void restore(v.index)}>
                  {busy === v.index ? <span className="spinner" /> : <Icon name="refresh" size={14} />} חזרה לגרסה הזו
                </button>
              </span>
              {open === v.index && text && (
                <pre>
                  {text.title !== item.title && `${text.title}\n\n`}
                  {text.method}
                </pre>
              )}
            </li>
          )
        })}
      </ul>
      {error && <div className="alert alert--error">{error}</div>}
    </details>
  )
}
