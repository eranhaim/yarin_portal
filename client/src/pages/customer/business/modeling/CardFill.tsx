import { useState } from 'react'
import { Link } from 'react-router'
import { Icon } from '../../../../components/Icon'
import { Modal } from '../../../../components/Modal'
import { api, errorMessage } from '../../../../lib/api'
import type { Modeling } from '../../../../lib/modeling'
import { Diff } from '../studio/ScriptDiff'
import type { ScriptEdit } from './useScriptEdit'

// "מלאו את הכרטיס": the modeling fills its content card. Nothing is written before the customer sees, field by
// field, what is on the card now and what would go in, and approves it. A field that is not ticked stays as it is.

type CardField = 'title' | 'hook' | 'script' | 'cta' | 'notes' | 'editNotes' | 'scriptMode'
type Preview = { linked: boolean; cardTitle: string; rows: { field: CardField; before: string; after: string }[] }

const FIELD_LABELS: Record<CardField, string> = {
  title: 'כותרת (הרעיון)',
  hook: 'הוק',
  script: 'תסריט',
  cta: 'קריאה לפעולה',
  notes: 'הנחיות צילום (הערות)',
  editNotes: 'הנחיות לעורך',
  scriptMode: 'איך מחזיקים את הטקסט',
}
const MODE_WORDS: Record<string, string> = { verbatim: 'מילה במילה', points: 'נקודות כלליות', '': '' }
const shown = (field: CardField, value: string) => (field === 'scriptMode' ? (MODE_WORDS[value] ?? value) : value)

export function CardFill({ m, script, onFilled }: { m: Modeling; script: ScriptEdit; onFilled: (next: Modeling) => void }) {
  const [preview, setPreview] = useState<Preview | null>(null)
  const [picked, setPicked] = useState<Set<CardField>>(new Set())
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState(false)

  const open = async () => {
    setError('')
    setDone(false)
    setBusy(true)
    try {
      // The card gets the script as it is on the screen now.
      if (!(await script.flush())) throw new Error('השמירה של התסריט לא הצליחה. נסו שוב.')
      const res = await api<Preview>(`/me/modeling/${m.id}/card`)
      setPreview(res)
      // Everything that would change is ticked; the customer unticks what should stay.
      setPicked(new Set(res.rows.filter((row) => row.after !== row.before && row.after).map((row) => row.field)))
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  const approve = async () => {
    if (!preview) return
    setError('')
    setBusy(true)
    try {
      const fields = preview.rows.map((row) => row.field).filter((field) => picked.has(field) || (!preview.linked && field === 'title'))
      const res = await api<{ modeling: Modeling }>(`/me/modeling/${m.id}/content`, { body: { fields } })
      onFilled(res.modeling)
      setPreview(null)
      setDone(true)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  const toggle = (field: CardField) =>
    setPicked((old) => {
      const next = new Set(old)
      if (next.has(field)) next.delete(field)
      else next.add(field)
      return next
    })

  const changed = preview ? preview.rows.filter((row) => row.after !== row.before) : []
  const same = preview ? preview.rows.filter((row) => row.after === row.before) : []
  return (
    <>
      <button type="button" className="btn btn--game" onClick={() => void open()} disabled={busy || !script.edit.title.trim()}>
        {busy && !preview ? <span className="spinner" /> : <Icon name="cards" size={16} />} מלאו את הכרטיס
      </button>
      {!script.edit.title.trim() && <small className="mdr-off">כדי למלא כרטיס תוכן צריך כותרת לסרטון.</small>}
      {error && !preview && (
        <p className="alert alert--error" role="alert">
          {error}
        </p>
      )}
      {done && (
        <p className="alert alert--success" role="status">
          כרטיס התוכן מולא. הוא מחכה בעמודת „תסריט” בלוח התוכן. <Link to="/business/content">לניהול התוכן</Link>
        </p>
      )}
      <Modal
        open={Boolean(preview)}
        onClose={() => setPreview(null)}
        title={preview?.linked ? 'מה ישתנה בכרטיס התוכן' : 'מה ייכנס לכרטיס תוכן חדש'}
        size="lg"
        footer={
          <>
            <button type="button" className="btn btn--ghost" onClick={() => setPreview(null)} disabled={busy}>
              ביטול
            </button>
            <button type="button" className="btn btn--game" onClick={() => void approve()} disabled={busy || (Boolean(preview?.linked) && picked.size === 0)}>
              {busy ? <span className="spinner" /> : <Icon name="check" size={16} />} {preview?.linked ? `אשרו ועדכנו (${picked.size})` : 'אשרו וצרו כרטיס'}
            </button>
          </>
        }
      >
        {preview && (
          <div className="mdr-fill">
            <p className="mdr-hint">
              {preview.linked
                ? `לדוגמנות הזו כבר יש כרטיס תוכן („${preview.cardTitle}”). רק מה שתסמנו יוחלף. לפני החלפת התסריט או ההוק נשמרת גרסה של מה שהיה, ואפשר לשחזר אותה מהכרטיס.`
                : 'ייפתח כרטיס חדש בעמודת „תסריט” בלוח התוכן. בטלו את הסימון ליד מה שאתם לא רוצים להכניס.'}
            </p>
            {changed.length === 0 && <p className="alert alert--info">הכרטיס כבר מעודכן: אין מה לשנות.</p>}
            {changed.map((row) => {
              const locked = !preview.linked && row.field === 'title'
              return (
                <div key={row.field} className={`mdr-fill__row${picked.has(row.field) || locked ? ' is-on' : ''}`}>
                  <label className="mdr-fill__pick">
                    <input type="checkbox" checked={picked.has(row.field) || locked} disabled={locked || busy || !row.after} onChange={() => toggle(row.field)} />
                    <strong>{FIELD_LABELS[row.field]}</strong>
                    {locked && <small>חובה בכרטיס חדש</small>}
                    {!row.after && <small>אין מה להכניס</small>}
                  </label>
                  <Diff change={{ index: 0, title: FIELD_LABELS[row.field], before: shown(row.field, row.before), after: shown(row.field, row.after), why: '', status: 'complete', question: '' }} now={shown(row.field, row.before)} />
                </div>
              )
            })}
            {same.length > 0 && changed.length > 0 && <p className="mdr-hint">בלי שינוי: {same.map((row) => FIELD_LABELS[row.field]).join(', ')}.</p>}
            {error && (
              <p className="alert alert--error" role="alert">
                {error}
              </p>
            )}
          </div>
        )}
      </Modal>
    </>
  )
}
