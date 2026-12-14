import { useEffect, useState } from 'react'
import { AutoTextarea } from '../../components/AutoTextarea'
import { Icon } from '../../components/Icon'
import { api, errorMessage } from '../../lib/api'
import type { Worksheet } from '../../lib/types'
import './worksheetSetup.css'

// For each question of a lesson's work screen (Yarin's list of 12/10, items 1 and 5): the explanation from the lesson
// (what to enter, why we ask, how to reach the answer, an example), the smallest number of rows, and which earlier
// answers of the customer show under it. Yarin and Oran write and choose; a part that is empty is not shown to the
// customer. The AI button only drafts the explanations from the lesson's own material: nothing is saved until "save".

type Key = { key: string; label: string }
type ColumnKeys = { index: number; sources: Key[] }
type FieldSetup = {
  fieldId: string
  min: number | null
  defaultMin: number
  what: string
  why: string
  how: string
  example: string
  auto: boolean
  sources: Key[]
  columns: ColumnKeys[]
  automatic: { sources: Key[]; columns: ColumnKeys[] }
}
type Setup = { fields: FieldSetup[]; updatedBy: string; updatedAt: string | null }
type Catalog = {
  groups: { label: string; keys: Key[] }[]
  lessons: { taskId: string; title: string; fields: { id: string; label: string; columns: string[] }[] }[]
}
type Loaded = { setup: Setup; catalog: Catalog; ai: boolean; material: boolean }

const PARTS: { key: 'what' | 'why' | 'how' | 'example'; title: string; hint: string }[] = [
  { key: 'what', title: 'מה כותבים כאן', hint: 'מה צריך להזין בתשובה.' },
  { key: 'why', title: 'למה שואלים את זה', hint: 'מה התשובה נותנת לעסק ולהמשך התהליך.' },
  { key: 'how', title: 'איך מגיעים לתשובה', hint: 'הדרך, כמו שאתם מלמדים אותה בשיעור.' },
  { key: 'example', title: 'דוגמה לתשובה טובה', hint: 'דוגמה מהשיעור.' },
]

const hasGuide = (f: FieldSetup) => PARTS.some((p) => f[p.key].trim())
const short = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text)

export function WorksheetSetupEditor({ url, worksheet }: { url: string; worksheet: Worksheet }) {
  const [open, setOpen] = useState(false)
  const [data, setData] = useState<Loaded | null>(null)
  const [fields, setFields] = useState<FieldSetup[]>([])
  /** The parts that the AI drafted and nobody saved yet ("fieldId.part"). */
  const [drafted, setDrafted] = useState<string[]>([])
  const [dirty, setDirty] = useState(false)
  const [busy, setBusy] = useState<'save' | 'draft' | null>(null)
  const [message, setMessage] = useState<{ kind: 'info' | 'error'; text: string } | null>(null)
  const ids = worksheet.sections.flatMap((s) => s.fields.map((f) => f.id)).join(',')

  useEffect(() => {
    if (!open) return
    let live = true
    api<Loaded>(`${url}/worksheet-setup`)
      .then((res) => {
        if (!live) return
        setData(res)
        setFields(res.setup.fields)
        setDirty(false)
        setDrafted([])
      })
      .catch((err) => live && setMessage({ kind: 'error', text: errorMessage(err) }))
    return () => {
      live = false
    }
    // The questions changed (the worksheet was written again): load again.
  }, [open, url, ids])

  const edit = (fieldId: string, patch: Partial<FieldSetup>) => {
    setFields((list) => list.map((f) => (f.fieldId === fieldId ? { ...f, ...patch } : f)))
    setDirty(true)
    setMessage(null)
  }

  const save = async () => {
    setBusy('save')
    setMessage(null)
    try {
      const res = await api<{ setup: Setup }>(`${url}/worksheet-setup`, {
        method: 'PUT',
        body: {
          fields: fields.map((f) => ({
            fieldId: f.fieldId,
            min: f.min,
            what: f.what,
            why: f.why,
            how: f.how,
            example: f.example,
            auto: f.auto,
            sources: f.sources.map((k) => k.key),
            columns: f.columns.map((c) => ({ index: c.index, sources: c.sources.map((k) => k.key) })),
          })),
        },
      })
      setFields(res.setup.fields)
      setData((d) => (d ? { ...d, setup: res.setup } : d))
      setDirty(false)
      setDrafted([])
      setMessage({ kind: 'info', text: 'נשמר. הלקוחות רואים את זה מעכשיו במסך העבודה.' })
    } catch (err) {
      setMessage({ kind: 'error', text: errorMessage(err) })
    } finally {
      setBusy(null)
    }
  }

  const draft = async () => {
    setBusy('draft')
    setMessage(null)
    try {
      const res = await api<{ drafts: Record<string, { what: string; why: string; how: string; example: string }> }>(`${url}/worksheet-setup/draft`, { body: {} })
      const added: string[] = []
      // Only empty parts are filled: what you wrote stays as it is.
      const next = fields.map((f) => {
        const d = res.drafts[f.fieldId]
        if (!d) return f
        const out = { ...f }
        for (const p of PARTS) {
          if (!f[p.key].trim() && d[p.key].trim()) {
            out[p.key] = d[p.key]
            added.push(`${f.fieldId}.${p.key}`)
          }
        }
        return out
      })
      setFields(next)
      setDrafted((list) => [...list, ...added])
      if (added.length) setDirty(true)
      setMessage({
        kind: 'info',
        text: added.length
          ? `הבוט הציע ${added.length} חלקים, רק מתוך חומר השיעור. הם מסומנים "טיוטה": קראו, תקנו ושמרו. שום דבר לא מוצג ללקוחות לפני השמירה.`
          : 'הבוט לא מצא בחומר השיעור הסבר לשאלות הריקות. אפשר לכתוב ביד.',
      })
    } catch (err) {
      setMessage({ kind: 'error', text: errorMessage(err) })
    } finally {
      setBusy(null)
    }
  }

  const count = fields.filter(hasGuide).length

  return (
    <details className="adm-lesson wss" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>
        <Icon name="bulb" size={15} /> הסבר, מינימום ותשובות קודמות לכל שאלה במסך העבודה
      </summary>
      {!data ? (
        message ? null : (
          <span className="spinner" />
        )
      ) : (
        <div className="adm-lesson__body">
          <p className="adm-muted">
            ליד כל שאלה הלקוח יכול לפתוח "הסבר מהשיעור". חלק שתשאירו ריק לא יוצג. מתחת לשאלה מופיעות התשובות שהלקוח כבר כתב בשיעורים קודמים, ובלחיצה הן נכנסות לתשובה.
            {count > 0 && ` יש הסבר ל-${count} מתוך ${fields.length} שאלות.`}
          </p>

          {worksheet.sections.map((section) => (
            <div key={section.id} className="wss__section">
              <h5>{section.title}</h5>
              {section.fields.map((field) => {
                const f = fields.find((x) => x.fieldId === field.id)
                if (!f) return null
                const rows = field.type === 'list' || field.type === 'table'
                const picks = field.type === 'short' || field.type === 'long' || rows
                const chosen = f.sources.length + f.columns.reduce((n, c) => n + c.sources.length, 0)
                const automatic = f.automatic.sources.length + f.automatic.columns.reduce((n, c) => n + c.sources.length, 0)
                return (
                  <details key={field.id} className="wss__field">
                    <summary>
                      <span className="wss__label">{field.label}</span>
                      <span className="wss__chips">
                        {hasGuide(f) && (
                          <span className="chip chip--success">
                            <Icon name="check" size={12} /> הסבר
                          </span>
                        )}
                        {rows && <span className="chip">מינימום {f.min ?? f.defaultMin}</span>}
                        {picks && f.auto && (chosen > 0 || automatic > 0) && <span className="chip chip--brand">{chosen > 0 ? `${chosen} מקורות` : 'מקורות אוטומטיים'}</span>}
                      </span>
                    </summary>
                    <div className="wss__body">
                      <div className="wss__guide">
                        {PARTS.map((p) => (
                          <label key={p.key} className="field">
                            <span className="field__label">
                              {p.title}
                              {drafted.includes(`${f.fieldId}.${p.key}`) && <span className="chip chip--warn wss__draft">טיוטה של הבוט</span>}
                            </span>
                            <AutoTextarea
                              className="textarea"
                              rows={2}
                              maxLength={1500}
                              value={f[p.key]}
                              placeholder={p.hint}
                              onChange={(e) => {
                                edit(f.fieldId, { [p.key]: e.target.value })
                                setDrafted((list) => list.filter((x) => x !== `${f.fieldId}.${p.key}`))
                              }}
                            />
                          </label>
                        ))}
                      </div>

                      {rows && (
                        <label className="wss__min">
                          <span>כמה שורות המשימה מבקשת לפחות</span>
                          <input
                            className="input"
                            type="number"
                            min={0}
                            max={40}
                            value={f.min ?? ''}
                            placeholder={String(f.defaultMin)}
                            onChange={(e) => edit(f.fieldId, { min: e.target.value === '' ? null : Math.max(0, Math.min(40, Math.round(Number(e.target.value)) || 0)) })}
                          />
                          <small>ריק = לפי מסך העבודה ({f.defaultMin}). 0 = בלי מינימום, ואז מד ההתקדמות לא מוצג. הלקוח מתחיל משורה אחת ומוסיף בפלוס.</small>
                        </label>
                      )}

                      {picks && data && (
                        <div className="wss__sources">
                          <label className="wss__auto">
                            <input type="checkbox" checked={f.auto} onChange={(e) => edit(f.fieldId, { auto: e.target.checked })} />
                            <span>להציג מתחת לשאלה תשובות שהלקוח כבר כתב</span>
                          </label>
                          {f.auto && field.type !== 'table' && (
                            <SourcePicker
                              title="מאיפה התשובות"
                              chosen={f.sources}
                              automatic={f.automatic.sources}
                              catalog={data.catalog}
                              onChange={(sources) => edit(f.fieldId, { sources })}
                            />
                          )}
                          {f.auto &&
                            field.type === 'table' &&
                            field.columns.map((col, index) => (
                              <SourcePicker
                                key={index}
                                title={`לעמודה „${col}”`}
                                chosen={f.columns.find((c) => c.index === index)?.sources ?? []}
                                automatic={f.automatic.columns.find((c) => c.index === index)?.sources ?? []}
                                catalog={data.catalog}
                                onChange={(sources) => edit(f.fieldId, { columns: [...f.columns.filter((c) => c.index !== index), { index, sources }].sort((a, b) => a.index - b.index) })}
                              />
                            ))}
                        </div>
                      )}
                    </div>
                  </details>
                )
              })}
            </div>
          ))}

          <div className="adm-content__actions wss__actions">
            <button type="button" className="btn btn--sm btn--primary" disabled={busy !== null || !dirty} onClick={() => void save()}>
              {busy === 'save' && <span className="spinner" />} שמירה
            </button>
            {data.ai && data.material && (
              <button type="button" className="btn btn--sm btn--ghost" disabled={busy !== null} onClick={() => void draft()} title="הבוט ממלא רק חלקים ריקים, ורק מתוך חומר השיעור. אתם קוראים ומאשרים בשמירה.">
                {busy === 'draft' ? <span className="spinner" /> : <Icon name="sparkles" size={15} />}
                {busy === 'draft' ? 'הבוט קורא את השיעור… (עד שתי דקות)' : 'טיוטת הסברים מחומר השיעור'}
              </button>
            )}
            {dirty && <span className="wss__dirty">יש שינויים שלא נשמרו</span>}
            {data.setup.updatedBy && !dirty && <span className="adm-muted">עודכן על ידי {data.setup.updatedBy}</span>}
          </div>
          {!data.material && <p className="adm-muted">כדי שהבוט יציע טיוטת הסברים צריך קודם את "מה השיעור מלמד" (למטה). אפשר תמיד לכתוב ביד.</p>}
        </div>
      )}
      {message && <p className={`alert ${message.kind === 'error' ? 'alert--error' : 'alert--info'}`}>{message.text}</p>}
    </details>
  )
}

/** The sources of one question (or of one column): the chosen ones, or the automatic ones when none is chosen. */
function SourcePicker({ title, chosen, automatic, catalog, onChange }: { title: string; chosen: Key[]; automatic: Key[]; catalog: Catalog; onChange: (keys: Key[]) => void }) {
  const [from, setFrom] = useState('')
  const options: Key[] = (() => {
    if (from.startsWith('g')) return catalog.groups[Number(from.slice(1))]?.keys ?? []
    const lesson = catalog.lessons.find((l) => l.taskId === from)
    if (!lesson) return []
    return lesson.fields.flatMap((f) =>
      f.columns.length
        ? f.columns.map((col, c) => ({ key: `field:${lesson.taskId}.${f.id}.${c}`, label: `${short(f.label, 40)} › ${col}` }))
        : [{ key: `field:${lesson.taskId}.${f.id}`, label: short(f.label, 70) }],
    )
  })()
  const lessonTitle = catalog.lessons.find((l) => l.taskId === from)?.title ?? ''
  const add = (key: string) => {
    const option = options.find((o) => o.key === key)
    if (!option || chosen.some((k) => k.key === key)) return
    const label = from.startsWith('g') ? `${catalog.groups[Number(from.slice(1))]!.label.split(' (')[0]} · ${option.label}` : `${short(lessonTitle, 28)} · ${option.label}`
    onChange([...chosen, { key, label }])
  }
  return (
    <div className="wss__picker">
      <span className="wss__picker-title">{title}</span>
      <div className="wss__keys">
        {chosen.map((k) => (
          <span key={k.key} className="chip chip--brand">
            {k.label}
            <button type="button" onClick={() => onChange(chosen.filter((x) => x.key !== k.key))} aria-label={`הסרה: ${k.label}`}>
              <Icon name="x" size={12} />
            </button>
          </span>
        ))}
        {chosen.length === 0 &&
          (automatic.length > 0 ? (
            <>
              <span className="adm-muted">אוטומטי:</span>
              {automatic.map((k) => (
                <span key={k.key} className="chip">
                  {k.label}
                </span>
              ))}
            </>
          ) : (
            <span className="adm-muted">לא נבחר מקור, ולכן לא מוצג כאן כלום ללקוח.</span>
          ))}
      </div>
      <div className="wss__add">
        <select className="select" value={from} onChange={(e) => setFrom(e.target.value)} aria-label="מאיפה">
          <option value="">הוספת מקור…</option>
          {catalog.groups.map((g, i) =>
            g.keys.length ? (
              <option key={g.label} value={`g${i}`}>
                {g.label}
              </option>
            ) : null,
          )}
          <optgroup label="שאלה מסוימת משיעור אחר">
            {catalog.lessons.map((l) => (
              <option key={l.taskId} value={l.taskId}>
                {short(l.title, 60)}
              </option>
            ))}
          </optgroup>
        </select>
        {from && (
          <select
            className="select"
            value=""
            onChange={(e) => add(e.target.value)}
            aria-label="איזה מקור"
          >
            <option value="">בחרו…</option>
            {options.map((o) => (
              <option key={o.key} value={o.key} disabled={chosen.some((k) => k.key === o.key)}>
                {o.label}
              </option>
            ))}
          </select>
        )}
      </div>
    </div>
  )
}
