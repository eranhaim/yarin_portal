import { useEffect, useId, useState, type FormEvent } from 'react'
import { Icon } from '../../components/Icon'
import { ApiError, api, errorMessage } from '../../lib/api'
import { guideVideo } from '../../lib/guideVideo'
import './CardGuideSetting.css'

// "סרטון הדרכה לכרטיס התוכן": one link (YouTube, Vimeo or a video file in our storage) that shows in the help panel of
// every customer's content card. Empty: the customers see no video at all.

const MAX = 500

export function CardGuideSetting() {
  const id = useId()
  const [saved, setSaved] = useState<string | null>(null)
  const [value, setValue] = useState('')
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<{ text: string; error?: boolean } | null>(null)

  useEffect(() => {
    // A late answer must not wipe what the admin already typed.
    let live = true
    api<{ video: string }>('/admin/methods/guide')
      .then((res) => {
        if (!live) return
        setSaved(res.video)
        setValue(res.video)
      })
      .catch((err) => live && setNote({ text: errorMessage(err), error: true }))
    return () => {
      live = false
    }
  }, [])

  const send = async (video: string) => {
    setBusy(true)
    setNote(null)
    try {
      const res = await api<{ video: string }>('/admin/methods/guide', {
        method: 'PUT',
        body: { video },
      })
      setSaved(res.video)
      setValue(res.video)
      setNote({
        text: res.video ? 'נשמר. הסרטון מופיע עכשיו בחלון העזרה של כרטיס התוכן.' : 'הסרטון הוסר. הלקוחות לא רואים סרטון בחלון העזרה.',
      })
    } catch (err) {
      const field = err instanceof ApiError ? Object.values(err.fields ?? {})[0] : undefined
      setNote({ text: field || errorMessage(err), error: true })
    } finally {
      setBusy(false)
    }
  }

  const save = (e: FormEvent) => {
    e.preventDefault()
    const video = value.trim()
    if (video && !guideVideo(video)) {
      setNote({
        text: 'הדביקו קישור https מיוטיוב, מווימאו, או קובץ וידאו מהאחסון שלנו',
        error: true,
      })
      return
    }
    void send(video)
  }

  const clip = guideVideo(value)
  const kind = clip ? (clip.kind === 'file' ? 'קובץ וידאו' : clip.src.includes('vimeo') ? 'וימאו' : 'יוטיוב') : null
  const changed = saved !== null && value.trim() !== saved

  return (
    <form className="cg-set" onSubmit={save} noValidate data-testid="card-guide-setting">
      <div className="field">
        <label className="field__label" htmlFor={id}>
          <Icon name="video" size={16} />
          סרטון הדרכה לכרטיס התוכן
        </label>
        <div className="cg-set__row">
          <input
            id={id}
            className="input"
            type="url"
            dir="ltr"
            inputMode="url"
            value={value}
            maxLength={MAX}
            placeholder="https://www.youtube.com/watch?v=…"
            onChange={(e) => setValue(e.target.value)}
            disabled={saved === null || busy}
          />
          <button type="submit" className="btn btn--sm btn--primary" disabled={!changed || busy}>
            {busy ? 'שומר…' : 'שמירה'}
          </button>
          {saved && (
            <button type="button" className="btn btn--sm btn--ghost" onClick={() => void send('')} disabled={busy}>
              הסרה
            </button>
          )}
        </div>
      </div>
      <small className="field__hint">
        {kind ? `${kind}: יופיע בחלון ״איך משתמשים בזה?״ של כל לקוח.` : 'קישור מיוטיוב, מווימאו, או קובץ mp4 מהאחסון שלנו. כשהשדה ריק, הלקוחות לא רואים סרטון.'}
      </small>
      {note && (
        <small className={`cg-set__note${note.error ? ' is-error' : ''}`} role="status">
          {note.text}
        </small>
      )}
    </form>
  )
}
