import { useId, useState } from 'react'
import { Icon } from '../../../../components/Icon'
import type { ScriptFlow, ScriptVersion } from './scriptFlow'
import './scriptFlow.css'

// "גרסאות": the versions of the script that the card keeps (the last 20): before each approval of the assistant, before
// a restore, and on "שמירת גרסה". Each one can be previewed and brought back; a restore keeps the current state first.

const when = (iso: string) => {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('he-IL', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' })
}

function Preview({ v }: { v: ScriptVersion }) {
  const parts = v.parts.filter((p) => p.text.trim())
  return (
    <div className="sf-ver__preview">
      {v.hook && (
        <p>
          <strong>הוק: </strong>
          <span dir="auto">{v.hook}</span>
        </p>
      )}
      {parts.length > 0 && (
        <ol className="sf-ver__parts">
          {parts.map((p, i) => (
            <li key={i}>
              <strong>{p.title}: </strong>
              <span dir="auto">{p.text}</span>
            </li>
          ))}
        </ol>
      )}
      {v.script && (
        <div>
          <strong>תסריט:</strong>
          <p className="sf-ver__script" dir="auto">
            {v.script}
          </p>
        </div>
      )}
    </div>
  )
}

export function ScriptVersions({ flow }: { flow: ScriptFlow }) {
  const id = useId()
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [shown, setShown] = useState<string | null>(null)
  const [confirm, setConfirm] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
  const list = flow.versions ?? []

  async function toggle() {
    const next = !open
    setOpen(next)
    if (next && flow.versions === null && flow.itemId) {
      setLoading(true)
      await flow.loadVersions()
      setLoading(false)
    }
  }

  async function save() {
    setBusy(true)
    const kept = await flow.keep('שמירה ידנית')
    setBusy(false)
    setStatus(kept ? 'הגרסה נשמרה.' : kept === null ? '' : 'אין מה לשמור: זה כמו הגרסה האחרונה, או שהתסריט ריק.')
    if (kept) setOpen(true)
  }

  async function restore(v: ScriptVersion) {
    setBusy(true)
    await flow.restore(v)
    setBusy(false)
    setConfirm(null)
    setShown(null)
    setStatus(`הגרסה „${v.label || 'ללא שם'}” חזרה (המצב הקודם נשמר כגרסה). כדי לשמור בכרטיס, לחצו ״שמירה״.`)
  }

  if (!flow.itemId) {
    return (
      <p className="field__hint sf-ver__new">
        <Icon name="clock" size={13} /> אחרי השמירה הראשונה של הכרטיס, נשמרות כאן גרסאות של התסריט.
      </p>
    )
  }

  return (
    <div className="sf-ver">
      <div className="sf-ver__bar">
        <button type="button" className="sf-ver__toggle" aria-expanded={open} aria-controls={`${id}-list`} onClick={toggle}>
          <Icon name="clock" size={14} />
          גרסאות{flow.versions !== null ? ` (${list.length})` : ''}
          <Icon name={open ? 'chevronUp' : 'chevronDown'} size={14} />
        </button>
        <button type="button" className="btn btn--sm btn--ghost" disabled={busy} onClick={save}>
          {busy ? <span className="spinner" aria-hidden /> : <Icon name="layers" size={14} />}
          שמירת גרסה
        </button>
      </div>
      <p className="field__hint" role="status" aria-live="polite">
        {status}
      </p>
      {flow.versionsError && (
        <p className="field__error" role="alert">
          {flow.versionsError}
        </p>
      )}
      {open && (
        <div id={`${id}-list`} className="sf-ver__body">
          {loading ? (
            <p className="field__hint">
              <span className="spinner" aria-hidden /> טוענים…
            </p>
          ) : !list.length ? (
            <p className="field__hint">עוד אין גרסאות. גרסה נשמרת לפני כל אישור של העוזר, או כשלוחצים ״שמירת גרסה״.</p>
          ) : (
            <ul className="sf-ver__list">
              {list.map((v) => (
                <li key={v.id} className="sf-ver__item">
                  <div className="sf-ver__row">
                    <span className="sf-ver__label">{v.label || 'גרסה'}</span>
                    <time className="sf-ver__time" dateTime={v.createdAt}>
                      {when(v.createdAt)}
                    </time>
                    <span className="sf-ver__btns">
                      <button type="button" className="crm-quick-days__btn" aria-expanded={shown === v.id} onClick={() => setShown(shown === v.id ? null : v.id)}>
                        <Icon name="eye" size={13} />
                        {shown === v.id ? 'סגירה' : 'תצוגה'}
                      </button>
                      <button type="button" className="crm-quick-days__btn" disabled={busy} onClick={() => setConfirm(v.id)}>
                        <Icon name="refresh" size={13} />
                        שחזור
                      </button>
                    </span>
                  </div>
                  {confirm === v.id && (
                    <div className="stu-confirm" role="group" aria-label="אישור שחזור">
                      <span>לשחזר את הגרסה הזאת? מה שיש עכשיו יישמר קודם כגרסה.</span>
                      <span className="stu-confirm__btns">
                        <button type="button" className="btn btn--sm btn--primary" disabled={busy} autoFocus onClick={() => restore(v)}>
                          לשחזר
                        </button>
                        <button type="button" className="btn btn--sm btn--ghost" disabled={busy} onClick={() => setConfirm(null)}>
                          ביטול
                        </button>
                      </span>
                    </div>
                  )}
                  {shown === v.id && <Preview v={v} />}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  )
}
