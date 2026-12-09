import { useEffect, useRef, useState } from 'react'
import { AutoTextarea } from '../../components/AutoTextarea'
import { Icon } from '../../components/Icon'
import { Modal } from '../../components/Modal'
import { api, errorMessage } from '../../lib/api'
import { formatDate } from '../../lib/format'
import type { HistoryDraft, HistoryImport, HistoryItem, HistoryKind, HistorySource } from '../../lib/types'
import './history.css'

// "ייבוא היסטוריית לקוחות קיימים" (PDF task 70): the history from before the portal in the customer's file.
// The team pastes text, uploads Word / PDF / text files or gives a Google Docs link; the text is split into items
// (by the AI, by the days in the text, or as one item); the team checks the items and only then saves them.
// "הלקוח רואה" puts an item in the customer's notebook; "ה-AI קורא" lets the coaches, Adi and the work check use it.

const KIND_LABEL: Record<HistoryKind, string> = {
  meeting: 'סיכום פגישה',
  feedback: 'משוב',
  decision: 'החלטה',
  progress: 'התקדמות',
  note: 'הערה פנימית',
}
const KINDS = Object.keys(KIND_LABEL) as HistoryKind[]
const KIND_TONE: Record<HistoryKind, string> = { meeting: 'chip--brand', feedback: 'chip--success', decision: 'chip--warn', progress: 'chip--success', note: '' }

const MAX_TEXT = 150_000
const MAX_FILE = 20 * 1024 * 1024
const ACCEPT = '.docx,.pdf,.txt,.md,.pptx,.xlsx,.csv,.srt,.vtt'
const PAGE = 20

type Mode = 'ai' | 'days' | 'one'
const MODES: { key: Mode; label: string; hint: string }[] = [
  { key: 'ai', label: 'חלוקה חכמה (AI)', hint: 'ה-AI מחלק לפי פגישות, נושאים ותאריכים. הוא לא משנה אף מילה בטקסט.' },
  { key: 'days', label: 'לפי תאריכים', hint: 'שורה שמתחילה בתאריך חדש פותחת פריט חדש (צ׳אט WhatsApp: פריט ליום). בלי AI.' },
  { key: 'one', label: 'פריט אחד', hint: 'כל הטקסט נשמר כפריט אחד.' },
]

type Draft = HistoryDraft & { key: number; shared: boolean; aiUse: boolean }
type Data = { items: HistoryItem[]; imports: HistoryImport[] }

/** Today as yyyy-mm-dd (the last day a history item can have). */
const todayIso = () => new Date().toISOString().slice(0, 10)

const dayLabel = (day: string) => (day ? formatDate(`${day}T12:00:00Z`) : 'ללא תאריך')

export function HistoryPanel({ customerId, name }: { customerId: string; name: string }) {
  const [data, setData] = useState<Data | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [tick, setTick] = useState(0)
  const [filter, setFilter] = useState<HistoryKind | 'all'>('all')
  const [shown, setShown] = useState(PAGE)
  const [importing, setImporting] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const first = name.trim().split(/\s+/)[0] ?? name

  useEffect(() => {
    let live = true
    api<Data>(`/admin/customers/${customerId}/history`)
      .then((res) => {
        if (!live) return
        setData(res)
        setError(null)
      })
      .catch((err: unknown) => live && setError(errorMessage(err)))
    return () => {
      live = false
    }
  }, [customerId, tick])

  const reload = () => setTick((t) => t + 1)

  const replace = (item: HistoryItem) => setData((d) => d && { ...d, items: d.items.map((i) => (i.id === item.id ? item : i)) })
  const drop = (id: string) => setData((d) => d && { ...d, items: d.items.filter((i) => i.id !== id) })

  const undoImport = async (imp: HistoryImport) => {
    if (!window.confirm(`לבטל את הייבוא מ-${formatDate(imp.at)}? ${imp.count} הפריטים שלו יימחקו מהתיק.`)) return
    try {
      await api(`/admin/customers/${customerId}/history/imports/${imp.id}`, { method: 'DELETE' })
      setNotice(`הייבוא בוטל: ${imp.count} פריטים נמחקו.`)
      reload()
    } catch (err) {
      setError(errorMessage(err))
    }
  }

  const items = data?.items ?? []
  const counts = new Map<HistoryKind, number>()
  for (const item of items) counts.set(item.kind, (counts.get(item.kind) ?? 0) + 1)
  // A filter for a kind that has no items left (after a delete or an undo) shows everything.
  const active = filter !== 'all' && counts.has(filter) ? filter : 'all'
  const visible = items.filter((i) => active === 'all' || i.kind === active)
  const sharedCount = items.filter((i) => i.shared).length

  return (
    <section className="adm-card hist" id="history">
      <div className="adm-card__head">
        <div>
          <h2>היסטוריה מלפני הפורטל</h2>
          <p>סיכומי פגישות, משובים, החלטות והתקדמות מהתקופה שלפני הפורטל. ה-AI קורא אותם (כשמסומן), והלקוח רואה במחברת רק את מה שמסומן „הלקוח רואה”.</p>
        </div>
        <button type="button" className="btn btn--primary" onClick={() => setImporting(true)}>
          <Icon name="upload" size={16} /> ייבוא היסטוריה
        </button>
      </div>

      {notice && (
        <p className="hist__notice" role="status">
          <Icon name="check" size={15} /> {notice}
        </p>
      )}
      {error && (
        <p className="hist__error" role="alert">
          <Icon name="alert" size={15} /> {error}
        </p>
      )}

      {!data ? (
        !error && (
          <div className="hist__empty">
            <span className="spinner" />
          </div>
        )
      ) : items.length === 0 ? (
        <p className="hist__empty">
          <Icon name="clock" size={18} /> עוד לא יובאה היסטוריה של {first}. אפשר להדביק טקסט, להעלות קבצי Word, PDF או טקסט, או לתת קישור ל-Google Docs.
        </p>
      ) : (
        <>
          <div className="hist__bar">
            <div className="hist__filters" role="group" aria-label="סוג">
              <button
                type="button"
                aria-pressed={active === 'all'}
                onClick={() => {
                  setFilter('all')
                  setShown(PAGE)
                }}
              >
                הכל <span className="ltr">{items.length}</span>
              </button>
              {KINDS.filter((k) => counts.has(k)).map((k) => (
                <button
                  key={k}
                  type="button"
                  aria-pressed={active === k}
                  onClick={() => {
                    setFilter(k)
                    setShown(PAGE)
                  }}
                >
                  {KIND_LABEL[k]} <span className="ltr">{counts.get(k)}</span>
                </button>
              ))}
            </div>
            <small className="hist__summary">
              {sharedCount === 0 ? 'הלקוח לא רואה אף פריט' : sharedCount === items.length ? 'הלקוח רואה את כל הפריטים' : `הלקוח רואה ${sharedCount} מתוך ${items.length}`}
            </small>
          </div>
          <ol className="hist__list">
            {visible.slice(0, shown).map((item) => (
              <li key={item.id}>
                <SavedItem item={item} onChange={replace} onRemove={drop} onError={setError} />
              </li>
            ))}
          </ol>
          {visible.length > shown && (
            <button type="button" className="btn btn--ghost btn--sm hist__more" onClick={() => setShown((n) => n + PAGE)}>
              עוד פריטים ({visible.length - shown})
            </button>
          )}
        </>
      )}

      {data && data.imports.length > 0 && (
        <details className="hist__imports">
          <summary>
            ייבואים ({data.imports.length}) <small>אפשר לבטל ייבוא שלם שהשתבש</small>
          </summary>
          <ul>
            {data.imports.map((imp) => (
              <li key={imp.id}>
                <span>
                  <b>{formatDate(imp.at)}</b> · {imp.count} פריטים · {imp.by || 'הצוות'}
                  {imp.sourceName && <small> · {imp.sourceName}</small>}
                </span>
                <button type="button" className="btn btn--ghost btn--sm" onClick={() => void undoImport(imp)}>
                  <Icon name="trash" size={14} /> ביטול הייבוא
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}

      <ImportDialog
        key={tick}
        open={importing}
        customerId={customerId}
        first={first}
        onClose={() => setImporting(false)}
        onSaved={(count, shared) => {
          setImporting(false)
          setFilter('all')
          setNotice(`נשמרו ${count} פריטים בתיק של ${first}. ${shared === 0 ? 'הלקוח לא רואה אותם.' : `הלקוח רואה ${shared} מהם במחברת.`}`)
          reload()
        }}
      />
    </section>
  )
}

// ---------- A saved item ----------

function SavedItem({ item, onChange, onRemove, onError }: { item: HistoryItem; onChange: (item: HistoryItem) => void; onRemove: (id: string) => void; onError: (message: string) => void }) {
  const [open, setOpen] = useState(false)
  const [editing, setEditing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [form, setForm] = useState<HistoryDraft>({ kind: item.kind, day: item.day, title: item.title, text: item.text })
  const long = item.text.length > 320 || item.text.split('\n').length > 4

  const patch = async (body: Partial<HistoryDraft & { shared: boolean; aiUse: boolean }>) => {
    setBusy(true)
    try {
      const res = await api<{ item: HistoryItem }>(`/admin/history/${item.id}`, { method: 'PATCH', body })
      onChange(res.item)
      return true
    } catch (err) {
      onError(errorMessage(err))
      return false
    } finally {
      setBusy(false)
    }
  }

  const remove = async () => {
    if (!window.confirm(`למחוק את „${item.title}” מהתיק?`)) return
    setBusy(true)
    try {
      await api(`/admin/history/${item.id}`, { method: 'DELETE' })
      onRemove(item.id)
    } catch (err) {
      onError(errorMessage(err))
      setBusy(false)
    }
  }

  if (editing) {
    return (
      <article className="hist-item is-editing">
        <DraftFields value={form} onChange={(v) => setForm((f) => ({ ...f, ...v }))} idPrefix={`hist-${item.id}`} />
        <div className="hist-item__actions">
          <button
            type="button"
            className="btn btn--primary btn--sm"
            disabled={busy || !form.title.trim() || !form.text.trim()}
            onClick={() => void patch(form).then((ok) => ok && setEditing(false))}
          >
            {busy ? <span className="spinner" /> : <Icon name="check" size={14} />} שמירה
          </button>
          <button
            type="button"
            className="btn btn--ghost btn--sm"
            onClick={() => {
              setForm({ kind: item.kind, day: item.day, title: item.title, text: item.text })
              setEditing(false)
            }}
          >
            ביטול
          </button>
        </div>
      </article>
    )
  }

  return (
    <article className="hist-item">
      <header className="hist-item__head">
        <span className={`chip ${KIND_TONE[item.kind]}`}>{KIND_LABEL[item.kind]}</span>
        <b className="hist-item__title">{item.title}</b>
        <small className="hist-item__day">{dayLabel(item.day)}</small>
      </header>
      <p className={`hist-item__text${long && !open ? ' is-clamped' : ''}`}>{item.text}</p>
      {long && (
        <button type="button" className="hist__toggle" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
          <Icon name={open ? 'chevronUp' : 'chevronDown'} size={14} /> {open ? 'פחות' : 'הכל'}
        </button>
      )}
      <footer className="hist-item__foot">
        <label className="toggle hist-item__switch">
          <input type="checkbox" checked={item.shared} disabled={busy} onChange={(e) => void patch({ shared: e.target.checked })} />
          <span>הלקוח רואה</span>
        </label>
        <label className="toggle hist-item__switch">
          <input type="checkbox" checked={item.aiUse} disabled={busy} onChange={(e) => void patch({ aiUse: e.target.checked })} />
          <span>ה-AI קורא</span>
        </label>
        <span className="hist-item__by">{item.sourceName ? `${item.sourceName} · ` : ''}יובא ע״י {item.by || 'הצוות'}</span>
        <button type="button" className="icon-btn" onClick={() => setEditing(true)} aria-label={`עריכת „${item.title}”`} title="עריכה">
          <Icon name="edit" size={16} />
        </button>
        <button type="button" className="icon-btn" onClick={() => void remove()} disabled={busy} aria-label={`מחיקת „${item.title}”`} title="מחיקה">
          <Icon name="trash" size={16} />
        </button>
      </footer>
    </article>
  )
}

function DraftFields({ value, onChange, idPrefix }: { value: HistoryDraft; onChange: (v: Partial<HistoryDraft>) => void; idPrefix: string }) {
  return (
    <div className="hist-fields">
      <label className="field">
        <span className="field__label">סוג</span>
        <select className="select" value={value.kind} onChange={(e) => onChange({ kind: e.target.value as HistoryKind })}>
          {KINDS.map((k) => (
            <option key={k} value={k}>
              {KIND_LABEL[k]}
            </option>
          ))}
        </select>
      </label>
      <label className="field">
        <span className="field__label">תאריך</span>
        <input type="date" className="input" value={value.day} max={todayIso()} onChange={(e) => onChange({ day: e.target.value })} />
      </label>
      <label className="field hist-fields__title">
        <span className="field__label">כותרת</span>
        <input className="input" value={value.title} maxLength={200} onChange={(e) => onChange({ title: e.target.value })} />
      </label>
      <label className="field hist-fields__text" htmlFor={`${idPrefix}-text`}>
        <span className="field__label">הטקסט</span>
        <AutoTextarea id={`${idPrefix}-text`} className="textarea" rows={5} value={value.text} maxLength={20_000} onChange={(e) => onChange({ text: e.target.value })} />
      </label>
    </div>
  )
}

// ---------- The import ----------

type Source = { name: string; kind: 'file' | 'link' }

function ImportDialog({ open, customerId, first, onClose, onSaved }: { open: boolean; customerId: string; first: string; onClose: () => void; onSaved: (count: number, shared: number) => void }) {
  const [step, setStep] = useState<'source' | 'review'>('source')
  const [text, setText] = useState('')
  const [typed, setTyped] = useState(false)
  const [sources, setSources] = useState<Source[]>([])
  const [link, setLink] = useState('')
  const [mode, setMode] = useState<Mode>('ai')
  const [reading, setReading] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [drafts, setDrafts] = useState<Draft[]>([])
  const fileInput = useRef<HTMLInputElement>(null)
  const nextKey = useRef(1)

  const append = (name: string, body: string, kind: Source['kind']) => {
    setText((t) => `${t.trim() ? `${t.trim()}\n\n` : ''}--- ${name} ---\n${body}`)
    setSources((list) => [...list, { name, kind }])
  }

  const readFiles = async (files: FileList | null) => {
    if (!files?.length) return
    setError(null)
    for (const file of Array.from(files)) {
      if (file.size > MAX_FILE) {
        setError(`הקובץ ${file.name} גדול מ-20MB.`)
        continue
      }
      setReading(file.name)
      try {
        const res = await api<{ name: string; text: string }>(
          `/admin/customers/${customerId}/history/read-file?name=${encodeURIComponent(file.name)}&type=${encodeURIComponent(file.type)}`,
          { raw: file },
        )
        append(res.name, res.text, 'file')
      } catch (err) {
        setError(errorMessage(err))
      }
    }
    setReading(null)
    if (fileInput.current) fileInput.current.value = ''
  }

  const readLink = async () => {
    if (!link.trim()) return
    setError(null)
    setReading('Google Docs')
    try {
      const res = await api<{ name: string; text: string }>(`/admin/customers/${customerId}/history/read-link`, { body: { url: link } })
      append(res.name, res.text, 'link')
      setLink('')
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setReading(null)
    }
  }

  const split = async () => {
    setBusy(true)
    setError(null)
    try {
      const res = await api<{ items: HistoryDraft[] }>(`/admin/customers/${customerId}/history/split`, { body: { text, mode } })
      if (res.items.length === 0) {
        setError('לא נמצא טקסט לייבוא.')
        return
      }
      setDrafts(res.items.map((item) => ({ ...item, key: nextKey.current++, shared: item.kind !== 'note', aiUse: true })))
      setStep('review')
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  const sourceKind = (): HistorySource => {
    const kinds = new Set<string>(sources.map((s) => s.kind))
    if (typed) kinds.add('paste')
    if (kinds.size > 1) return 'mixed'
    return (([...kinds][0] as HistorySource | undefined) ?? 'paste')
  }

  const save = async () => {
    setBusy(true)
    setError(null)
    try {
      const items = drafts.map(({ kind, day, title, text: body, shared, aiUse }) => ({ kind, day, title: title.trim(), text: body.trim(), shared, aiUse }))
      const res = await api<{ saved: number }>(`/admin/customers/${customerId}/history`, {
        body: { source: sourceKind(), sourceName: sources.map((s) => s.name).join(', ').slice(0, 300), items },
      })
      onSaved(res.saved, items.filter((i) => i.shared).length)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  const update = (key: number, patch: Partial<Draft>) => setDrafts((list) => list.map((d) => (d.key === key ? { ...d, ...patch } : d)))
  const tooLong = text.length > MAX_TEXT
  const invalid = drafts.some((d) => !d.title.trim() || !d.text.trim())
  const sharedCount = drafts.filter((d) => d.shared).length

  const footer =
    step === 'source' ? (
      <>
        <button type="button" className="btn btn--ghost" onClick={onClose}>
          ביטול
        </button>
        <button type="button" className="btn btn--primary" disabled={busy || reading !== null || !text.trim() || tooLong} onClick={() => void split()}>
          {busy ? <span className="spinner" /> : <Icon name="layers" size={16} />} {busy && mode === 'ai' ? 'ה-AI מחלק…' : 'חלוקה לפריטים'}
        </button>
      </>
    ) : (
      <>
        <button type="button" className="btn btn--ghost" onClick={() => setStep('source')} disabled={busy}>
          <Icon name="chevronRight" size={16} /> חזרה לטקסט
        </button>
        <button type="button" className="btn btn--primary" disabled={busy || drafts.length === 0 || invalid} onClick={() => void save()}>
          {busy ? <span className="spinner" /> : <Icon name="check" size={16} />} שמירה בתיק ({drafts.length})
        </button>
      </>
    )

  return (
    <Modal open={open} onClose={onClose} title={step === 'source' ? `ייבוא היסטוריה של ${first}` : `בדיקה לפני שמירה · ${drafts.length} פריטים`} size="xl" footer={footer}>
      {error && (
        <p className="alert alert--error hist-dialog__error" role="alert">
          {error}
        </p>
      )}
      {step === 'source' ? (
        <div className="hist-dialog">
          <div className="hist-dialog__sources">
            <div className="hist-dialog__source">
              <b>
                <Icon name="file" size={16} /> קבצים
              </b>
              <small>Word, PDF, PowerPoint, Excel או טקסט. אפשר כמה קבצים יחד.</small>
              <input ref={fileInput} type="file" multiple accept={ACCEPT} className="visually-hidden" id="hist-files" onChange={(e) => void readFiles(e.target.files)} />
              <label htmlFor="hist-files" className={`btn btn--ghost btn--sm${reading ? ' is-disabled' : ''}`} aria-disabled={reading !== null}>
                <Icon name="upload" size={14} /> בחירת קבצים
              </label>
            </div>
            <div className="hist-dialog__source">
              <b>
                <Icon name="external" size={16} /> קישור ל-Google Docs
              </b>
              <small>מסמך ששותף ב„כל מי שיש לו את הקישור”.</small>
              <div className="hist-dialog__link">
                <input
                  className="input ltr"
                  type="url"
                  dir="ltr"
                  placeholder="https://docs.google.com/document/d/…"
                  value={link}
                  onChange={(e) => setLink(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault()
                      void readLink()
                    }
                  }}
                  aria-label="קישור ל-Google Docs"
                />
                <button type="button" className="btn btn--ghost btn--sm" disabled={!link.trim() || reading !== null} onClick={() => void readLink()}>
                  קריאה
                </button>
              </div>
            </div>
          </div>

          {reading && (
            <p className="hist-dialog__reading" role="status">
              <span className="spinner" /> קורא את {reading}…
            </p>
          )}
          {sources.length > 0 && (
            <ul className="hist-dialog__read" aria-label="מה נקרא">
              {sources.map((s, i) => (
                <li key={`${s.name}-${i}`} className="chip">
                  <Icon name={s.kind === 'file' ? 'file' : 'external'} size={12} /> {s.name}
                </li>
              ))}
            </ul>
          )}

          <label className="field">
            <span className="field__label">
              הטקסט לייבוא <small>אפשר להדביק כאן סיכומים, משובים או ייצוא של צ׳אט WhatsApp. כל קובץ וקישור נוסף לסוף הטקסט.</small>
            </span>
            <AutoTextarea
              className="textarea hist-dialog__text"
              rows={12}
              value={text}
              aria-invalid={tooLong}
              onChange={(e) => {
                setText(e.target.value)
                setTyped(true)
              }}
              placeholder={'12.3.25 פגישה ראשונה\nעבדנו על ההצעה…\n\n26.3.25 משוב על דף המכירה\n…'}
            />
            <span className={`field__hint${tooLong ? ' field__error' : ''}`}>
              <span className="ltr">{text.length.toLocaleString('he-IL')}</span> / <span className="ltr">{MAX_TEXT.toLocaleString('he-IL')}</span> תווים
              {tooLong && ' · ארוך מדי: חלקו לכמה ייבואים'}
            </span>
          </label>

          <fieldset className="hist-dialog__modes">
            <legend>איך לחלק לפריטים</legend>
            {MODES.map((m) => (
              <label key={m.key} className={`hist-mode${mode === m.key ? ' is-active' : ''}`}>
                <input type="radio" name="hist-mode" value={m.key} checked={mode === m.key} onChange={() => setMode(m.key)} />
                <span>
                  <b>{m.label}</b>
                  <small>{m.hint}</small>
                </span>
              </label>
            ))}
          </fieldset>
        </div>
      ) : (
        <div className="hist-dialog">
          <div className="hist-dialog__review-bar">
            <p>שום דבר עוד לא נשמר. בדקו את הסוג, התאריך והכותרת של כל פריט. „הערה פנימית” לא מוצגת ללקוח מראש.</p>
            <div className="hist-dialog__bulk">
              <small>
                הלקוח יראה {sharedCount} מתוך {drafts.length}
              </small>
              <button type="button" className="btn btn--ghost btn--sm" onClick={() => setDrafts((list) => list.map((d) => ({ ...d, shared: true })))}>
                <Icon name="eye" size={14} /> להציג הכל
              </button>
              <button type="button" className="btn btn--ghost btn--sm" onClick={() => setDrafts((list) => list.map((d) => ({ ...d, shared: false })))}>
                <Icon name="eyeOff" size={14} /> רק לצוות
              </button>
            </div>
          </div>
          <ol className="hist-dialog__drafts">
            {drafts.map((d, i) => (
              <li key={d.key} className="hist-draft">
                <div className="hist-draft__head">
                  <span className="hist-draft__n ltr">{i + 1}</span>
                  <label className="toggle">
                    <input type="checkbox" checked={d.shared} onChange={(e) => update(d.key, { shared: e.target.checked })} />
                    <span>הלקוח רואה</span>
                  </label>
                  <label className="toggle">
                    <input type="checkbox" checked={d.aiUse} onChange={(e) => update(d.key, { aiUse: e.target.checked })} />
                    <span>ה-AI קורא</span>
                  </label>
                  <button type="button" className="icon-btn" onClick={() => setDrafts((list) => list.filter((x) => x.key !== d.key))} aria-label={`הסרת פריט ${i + 1}`} title="הסרה">
                    <Icon name="trash" size={16} />
                  </button>
                </div>
                <DraftFields value={d} onChange={(v) => update(d.key, v)} idPrefix={`draft-${d.key}`} />
              </li>
            ))}
          </ol>
        </div>
      )}
    </Modal>
  )
}
