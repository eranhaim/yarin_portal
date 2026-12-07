import { useEffect, useState } from 'react'
import { api, errorMessage } from '../../lib/api'

// How customers do a task that has both a Word file and an in-portal document, when they did not choose
// (PDF tasks 29 and 37). Saved at once, for every plan. A customer's own choice stays.

type Way = 'portal' | 'file'

const OPTIONS: { way: Way; label: string }[] = [
  { way: 'portal', label: 'ממלאים בפורטל (מומלץ)' },
  { way: 'file', label: 'מורידים את קובץ הוורד ומעלים אותו' },
]

export function WorkWaySetting() {
  const [way, setWay] = useState<Way | null>(null)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)

  useEffect(() => {
    api<{ workWay: Way }>('/admin/settings')
      .then((res) => setWay(res.workWay))
      .catch((err) => setNote(errorMessage(err)))
  }, [])

  const change = async (next: Way) => {
    setBusy(true)
    setNote(null)
    try {
      const res = await api<{ workWay: Way }>('/admin/settings/work-way', { method: 'PUT', body: { way: next } })
      setWay(res.workWay)
      setNote('נשמר. לקוחות שכבר בחרו דרך ממשיכים בה.')
    } catch (err) {
      setNote(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <fieldset className="field adm-way" disabled={busy || way === null}>
      <legend className="field__label">משימות עם קובץ וורד: איך ממלאים אותן?</legend>
      <div className="adm-way__options">
        {OPTIONS.map((o) => (
          <label key={o.way} className="toggle">
            <input type="radio" name="work-way" checked={way === o.way} onChange={() => void change(o.way)} />
            {o.label}
          </label>
        ))}
      </div>
      <small className="field__hint">כל לקוח יכול להחליף דרך בכל משימה. מה שכבר מילאו או העלו נשאר.</small>
      {note && (
        <small className="adm-way__note" role="status">
          {note}
        </small>
      )}
    </fieldset>
  )
}
