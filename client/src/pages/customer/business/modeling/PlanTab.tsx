import { useCallback, useEffect, useRef, useState } from 'react'
import { AutoTextarea } from '../../../../components/AutoTextarea'
import { Icon } from '../../../../components/Icon'
import { Modal } from '../../../../components/Modal'
import { api, errorMessage } from '../../../../lib/api'
import type { ModelingPlan, PlanRow } from '../../../../lib/modeling'
import { EMPTY_PLAN, PLAN_COLUMNS, PLAN_LISTS, planText } from './labels'
import { AI_OFF_HINT, CopyButton, type TabProps } from './shared'
import type { SaveState, ScriptEdit } from './useScriptEdit'

// The shooting plan: one row for each part of the customer's script (what is said, how to film it, the text on the
// screen and the note for the editor), and the lists around it. Every cell is the customer's to edit and saves by
// itself. The AI can write a new plan for the script as it is now, but it replaces the plan only after the customer
// approves. The plan can be copied as text, saved as a text file, or printed.

const MAX_ROWS = 14
const MAX_LIST = 8
const SAVE_WORDS: Record<SaveState, string> = { idle: '', dirty: 'יש שינויים שעוד לא נשמרו…', saving: 'שומרים…', saved: 'נשמר', error: 'השמירה לא הצליחה. ננסה שוב בשינוי הבא.' }
const toLines = (text: string) =>
  text
    .split('\n')
    .map((line) => line.replace(/^\s*[-•]\s*/, '').trim())
    .filter(Boolean)
    .slice(0, MAX_LIST)
    .map((line) => line.slice(0, 240))

type Props = TabProps & { script: ScriptEdit }

export function PlanTab({ m, ai, patch, script }: Props) {
  const [plan, setPlan] = useState<ModelingPlan | null>(m.plan)
  // The lists are edited as free text (a line for each item), and cut into items when they are saved.
  const [lists, setLists] = useState<Record<string, string>>(() => Object.fromEntries(PLAN_LISTS.map(({ key }) => [key, (m.plan?.[key] ?? []).join('\n')])))
  const [state, setState] = useState<SaveState>('idle')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [offer, setOffer] = useState<{ plan: ModelingPlan; points: string } | null>(null)
  const waiting = useRef<ModelingPlan | null>(null)
  const timer = useRef(0)
  const save = useRef(patch)
  useEffect(() => {
    save.current = patch
  }, [patch])

  const flush = useCallback(async () => {
    window.clearTimeout(timer.current)
    const body = waiting.current
    if (!body) return
    waiting.current = null
    setState('saving')
    try {
      await save.current({ plan: body })
      setState(waiting.current ? 'dirty' : 'saved')
    } catch {
      waiting.current ??= body
      setState('error')
    }
  }, [])
  useEffect(() => () => void flush(), [flush])

  const keep = (next: ModelingPlan) => {
    setPlan(next)
    waiting.current = next
    setState('dirty')
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => void flush(), 900)
  }
  const setRow = (i: number, field: keyof PlanRow, value: string) => plan && keep({ ...plan, rows: plan.rows.map((row, at) => (at === i ? { ...row, [field]: value } : row)) })
  const addRow = () => plan && plan.rows.length < MAX_ROWS && keep({ ...plan, rows: [...plan.rows, { time: '', say: '', shoot: '', screen: '', edit: '' }] })
  const removeRow = (i: number) => plan && keep({ ...plan, rows: plan.rows.filter((_, at) => at !== i) })
  const setList = (key: (typeof PLAN_LISTS)[number]['key'], text: string) => {
    setLists((old) => ({ ...old, [key]: text }))
    if (plan) keep({ ...plan, [key]: toLines(text) })
  }

  const ask = async () => {
    setError('')
    setBusy(true)
    try {
      if (!(await script.flush())) throw new Error('השמירה של התסריט לא הצליחה. נסו שוב.')
      await flush()
      setOffer(await api<{ plan: ModelingPlan; points: string }>(`/me/modeling/${m.id}/plan`, { body: {} }))
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }
  const take = () => {
    if (!offer) return
    setLists(Object.fromEntries(PLAN_LISTS.map(({ key }) => [key, offer.plan[key].join('\n')])))
    keep(offer.plan)
    void flush()
    // The general points come with the plan; they go in only where the customer has none of their own.
    if (!script.edit.points.trim() && offer.points) void script.apply({ points: offer.points })
    setOffer(null)
  }

  const title = script.edit.title || m.script?.title || ''
  const noScript = !script.edit.body.trim()
  const aiButton = (label: string, className: string) => (
    <button type="button" className={className} onClick={() => void ask()} disabled={busy || !ai || noScript}>
      {busy ? <span className="spinner" /> : <Icon name="sparkles" size={15} />} {busy ? 'בונים תוכנית… בערך חצי דקה' : label}
    </button>
  )
  const whyOff = !ai ? AI_OFF_HINT : noScript ? 'כדי לבנות תוכנית צילום צריך קודם תסריט.' : ''

  const dialog = (
    <Modal
      open={Boolean(offer)}
      onClose={() => setOffer(null)}
      title={plan && plan.rows.length > 0 ? 'להחליף את תוכנית הצילום?' : 'תוכנית הצילום שנבנתה'}
      size="lg"
      footer={
        <>
          <button type="button" className="btn btn--ghost" onClick={() => setOffer(null)}>
            {plan && plan.rows.length > 0 ? 'השאירו את שלי' : 'ביטול'}
          </button>
          <button type="button" className="btn btn--game" onClick={take}>
            <Icon name="check" size={16} /> {plan && plan.rows.length > 0 ? 'אשרו והחליפו' : 'אשרו ושמרו'}
          </button>
        </>
      }
    >
      {offer && (
        <div className="mdr-fill">
          <p className="mdr-hint">{plan && plan.rows.length > 0 ? 'זו התוכנית החדשה, לפי התסריט שלכם כמו שהוא עכשיו. התוכנית שכתבתם תוחלף רק אם תאשרו.' : 'זו התוכנית, לפי התסריט שלכם. אחרי האישור אפשר לערוך כל שורה.'}</p>
          <pre className="mdr-pre" dir="rtl">
            {planText(title, offer.plan)}
          </pre>
        </div>
      )}
    </Modal>
  )

  if (!plan)
    return (
      <section className="panel mdr-empty">
        <h2>תוכנית צילום</h2>
        <p className="mdr-hint">עוד אין תוכנית צילום לדוגמנות הזו. אפשר לבנות אותה מהתסריט שלכם, או לכתוב אותה בעצמכם.</p>
        <div className="mdr-actions">
          {aiButton('בנו לי תוכנית צילום מהתסריט', 'btn btn--game')}
          <button type="button" className="btn btn--outline" onClick={() => keep({ ...EMPTY_PLAN, rows: [{ time: '', say: '', shoot: '', screen: '', edit: '' }] })}>
            <Icon name="edit" size={15} /> אכתוב בעצמי
          </button>
        </div>
        {whyOff && <small className="mdr-off">{whyOff}</small>}
        {error && (
          <p className="alert alert--error" role="alert">
            {error}
          </p>
        )}
        {dialog}
      </section>
    )

  const download = () => {
    const url = URL.createObjectURL(new Blob([planText(title, plan)], { type: 'text/plain;charset=utf-8' }))
    const link = document.createElement('a')
    link.href = url
    link.download = 'תוכנית-צילום.txt'
    link.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  return (
    <div className="mdr-stack">
      <section className="panel" aria-labelledby="mdr-plan-title">
        <div className="mdr-head">
          <h2 id="mdr-plan-title">תוכנית צילום</h2>
          <span className={`mdr-save${state === 'error' ? ' mdr-save--error' : ''}`} role="status">
            {SAVE_WORDS[state]}
          </span>
        </div>
        <p className="mdr-hint">שורה לכל חלק בתסריט שלכם. אפשר לערוך כל תא, וזה נשמר לבד. את התוכנית אפשר להעתיק, להוריד כקובץ טקסט או להדפיס, ולשלוח לעורך.</p>
        <div className="mdr-actions mdr-actions--wrap">
          <CopyButton text={() => planText(title, plan)} label="העתקה כטקסט" />
          <button type="button" className="btn btn--outline btn--sm" onClick={download}>
            <Icon name="download" size={15} /> הורדה כקובץ טקסט
          </button>
          <button type="button" className="btn btn--outline btn--sm" onClick={() => window.print()}>
            <Icon name="file" size={15} /> הדפסה
          </button>
          {aiButton('עדכנו לפי התסריט שלי', 'btn btn--ghost btn--sm')}
        </div>
        {whyOff && <small className="mdr-off">{whyOff}</small>}
        {error && (
          <p className="alert alert--error" role="alert">
            {error}
          </p>
        )}

        <table className="mdr-table mdr-table--plan">
          <thead>
            <tr>
              {PLAN_COLUMNS.map((col) => (
                <th key={col.key} scope="col">
                  {col.label}
                </th>
              ))}
              <th scope="col">
                <span className="visually-hidden">מחיקה</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {plan.rows.map((row, i) => (
              <tr key={i}>
                {PLAN_COLUMNS.map((col) => (
                  <td key={col.key} data-label={col.label} className={col.key === 'time' ? 'mdr-table__time' : undefined}>
                    {col.key === 'time' ? (
                      <input className="input" value={row.time} maxLength={20} dir="ltr" aria-label={`${col.label}, שורה ${i + 1}`} placeholder="0:00-0:05" onChange={(e) => setRow(i, 'time', e.target.value)} />
                    ) : (
                      <AutoTextarea value={row[col.key]} maxLength={400} rows={2} aria-label={`${col.label}, שורה ${i + 1}`} onChange={(e) => setRow(i, col.key, e.target.value)} />
                    )}
                  </td>
                ))}
                <td className="mdr-table__del">
                  <button type="button" className="btn btn--ghost btn--sm" onClick={() => removeRow(i)} aria-label={`מחיקת שורה ${i + 1}`}>
                    <Icon name="trash" size={15} /> <span className="mdr-table__del-word">מחיקת השורה</span>
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {plan.rows.length < MAX_ROWS && (
          <button type="button" className="btn btn--outline btn--sm mdr-add" onClick={addRow}>
            <Icon name="plus" size={15} /> שורה חדשה
          </button>
        )}
      </section>

      <section className="panel" aria-labelledby="mdr-prep-title">
        <h2 id="mdr-prep-title">לפני הצילום, ולעורך</h2>
        <div className="mdr-plan-fields">
          <label className="field">
            <span className="field__label">איפה מצלמים</span>
            <AutoTextarea value={plan.where} maxLength={400} rows={2} onChange={(e) => keep({ ...plan, where: e.target.value })} />
          </label>
          <label className="field">
            <span className="field__label">איך פותחים ויזואלית (3 השניות הראשונות)</span>
            <AutoTextarea value={plan.opening} maxLength={400} rows={2} onChange={(e) => keep({ ...plan, opening: e.target.value })} />
          </label>
          {PLAN_LISTS.map(({ key, label }) => (
            <label key={key} className="field">
              <span className="field__label">{label}</span>
              <AutoTextarea value={lists[key] ?? ''} rows={3} placeholder="שורה לכל פריט" onChange={(e) => setList(key, e.target.value)} />
            </label>
          ))}
          <label className="field mdr-plan-fields__wide">
            <span className="field__label">הנחיות כלליות לעורך</span>
            <AutoTextarea value={plan.editor} maxLength={800} rows={3} onChange={(e) => keep({ ...plan, editor: e.target.value })} />
          </label>
        </div>
      </section>

      {/* What the printer gets: the plan alone, as plain text (see the print rules in modelingResult.css). */}
      <pre className="mdr-print" aria-hidden="true">
        {planText(title, plan)}
      </pre>
      {dialog}
    </div>
  )
}
