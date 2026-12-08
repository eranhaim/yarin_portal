import { useEffect, useState, type FormEvent } from 'react'
import { api, ApiError, errorMessage } from '../../lib/api'
import type { BoostLimits } from '../../lib/types'

// The cost limits of the customers' boost analysis (Yarin, 7 Dec: "the cost limits are set from the admin, by our
// method"): up to "good" ₪ a follower is green, up to "fair" is gold, above it is red, "worth a check". For every
// customer at once.

export function BoostLimitsSetting() {
  const [saved, setSaved] = useState<BoostLimits | null>(null)
  const [good, setGood] = useState('')
  const [fair, setFair] = useState('')
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<{ text: string; error?: boolean } | null>(null)

  const show = (limits: BoostLimits) => {
    setSaved(limits)
    setGood(String(limits.good))
    setFair(String(limits.fair))
  }

  useEffect(() => {
    api<{ boostLimits: BoostLimits }>('/admin/settings')
      .then((res) => show(res.boostLimits))
      .catch((err) => setNote({ text: errorMessage(err), error: true }))
  }, [])

  const save = async (e: FormEvent) => {
    e.preventDefault()
    const g = Number(good.replace(',', '.'))
    const f = Number(fair.replace(',', '.'))
    if (!(g > 0) || !(f > 0)) return setNote({ text: 'כתבו שני סכומים בשקלים, יותר מאפס', error: true })
    if (f < g) return setNote({ text: 'הגבול של "סביר" לא יכול להיות נמוך מהגבול של "טוב"', error: true })
    setBusy(true)
    setNote(null)
    try {
      const res = await api<{ boostLimits: BoostLimits }>('/admin/settings/boost-limits', { method: 'PUT', body: { good: g, fair: f } })
      show(res.boostLimits)
      setNote({ text: 'נשמר. כל הלקוחות רואים את הטווחים החדשים.' })
    } catch (err) {
      setNote({ text: err instanceof ApiError && Object.values(err.fields)[0] ? Object.values(err.fields)[0]! : errorMessage(err), error: true })
    } finally {
      setBusy(false)
    }
  }

  const changed = saved !== null && (good !== String(saved.good) || fair !== String(saved.fair))

  return (
    <form className="field adm-way adm-boost-limits" onSubmit={(e) => void save(e)}>
      <span className="field__label">ניתוח בוסטים: טווחי מחיר לעוקב</span>
      <div className="adm-boost-limits__row">
        <label>
          <span>טוב עד (₪)</span>
          <input className="input" inputMode="decimal" value={good} onChange={(e) => setGood(e.target.value)} disabled={saved === null || busy} />
        </label>
        <label>
          <span>סביר עד (₪)</span>
          <input className="input" inputMode="decimal" value={fair} onChange={(e) => setFair(e.target.value)} disabled={saved === null || busy} />
        </label>
        <button type="submit" className="btn btn--sm btn--primary" disabled={!changed || busy}>
          {busy ? 'שומר…' : 'שמירה'}
        </button>
      </div>
      <small className="field__hint">מעל הגבול של "סביר" הלקוח רואה "יקר, כדאי לבדוק". המערכת לא עוצרת מודעות ולא משנה תקציב לבד.</small>
      {note && (
        <small className={`adm-way__note${note.error ? ' is-error' : ''}`} role="status">
          {note.text}
        </small>
      )}
    </form>
  )
}
