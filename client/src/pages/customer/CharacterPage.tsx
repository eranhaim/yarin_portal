import { useRef, useState, type FormEvent } from 'react'
import { Link } from 'react-router'
import { Avatar } from '../../components/Avatar'
import { Icon } from '../../components/Icon'
import { LookEditor } from '../../components/mascot/LookEditor'
import { Mascot } from '../../components/mascot/Mascot'
import { api, errorMessage } from '../../lib/api'
import { DEFAULT_LOOK } from '../../lib/game'
import { squareImage } from '../../lib/media'
import type { CustomerSelf, Look } from '../../lib/types'
import { useCustomer } from './customerContext'

// The character creator: every customer picks a realistic person who looks like them and dresses them,
// by hand or from their profile photo (Claude reads the photo and picks the closest person and the features).

export function CharacterPage() {
  const { me, plan, look: saved, setLook, setMe } = useCustomer()
  const [look, setDraft] = useState<Look>(saved ?? DEFAULT_LOOK)
  const [busy, setBusy] = useState<'save' | 'photo' | 'detect' | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [hop, setHop] = useState(0)
  const fileInput = useRef<HTMLInputElement>(null)
  const dirty = JSON.stringify(look) !== JSON.stringify(saved)

  const set = (patch: Partial<Look>) => {
    setDraft((l) => ({ ...l, ...patch }))
    setHop((n) => n + 1)
  }

  const save = async () => {
    setBusy('save')
    setError(null)
    try {
      const res = await api<{ look: Look }>('/me/look', { method: 'PUT', body: { look } })
      setLook(res.look)
      setMessage('הדמות נשמרה! היא כבר מסתובבת בעיר.')
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(null)
    }
  }

  const detect = async () => {
    setBusy('detect')
    setError(null)
    setMessage(null)
    try {
      const res = await api<{ look: Look }>('/me/look/detect', { method: 'POST' })
      setDraft(res.look)
      setHop((n) => n + 1)
      setMessage('הבוט יצר דמות לפי התמונה. אהבתם? לחצו על שמירה.')
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(null)
    }
  }

  const uploadPhoto = async (file: File | undefined) => {
    if (!file) return
    setBusy('photo')
    setError(null)
    try {
      const blob = await squareImage(file)
      const res = await api<{ customer: CustomerSelf }>('/me/photo', { method: 'PUT', raw: blob })
      setMe(res.customer)
      setBusy(null)
      await detect()
    } catch (err) {
      setError(errorMessage(err))
      setBusy(null)
    }
  }

  return (
    <div className="character-page">
      <header className="page-head">
        <span className="gta-eyebrow">הדמות שלכם בעיר</span>
        <h1 className="gta-title">עיצוב הדמות</h1>
        <p>בחרו את הדמות שהכי דומה לכם והלבישו אותה, או העלו תמונה והבוט יבחר בשבילכם.</p>
        {plan && plan.league !== false && (
          <Link to="/league/profile" className="btn btn--sm">
            <Icon name="medal" size={15} /> הכרטיס שלי בליגה: שם, תחום ומה אחרים רואים
          </Link>
        )}
      </header>

      <div className="character-studio">
        <div className="character-studio__stage">
          <Mascot className="character-studio__mascot" look={look} pose="idle" hopKey={hop} />
          <div className="character-studio__photo">
            <Avatar name={me.name} url={me.avatarUrl} size={72} />
            <div>
              <strong>תמונת פרופיל</strong>
              <div className="character-studio__photo-actions">
                <button type="button" className="btn btn--sm" onClick={() => fileInput.current?.click()} disabled={busy !== null}>
                  {busy === 'photo' ? <span className="spinner" /> : <Icon name="upload" size={15} />}
                  {me.avatarUrl ? 'החלפת תמונה' : 'העלאת תמונה'}
                </button>
                {me.avatarUrl && (
                  <button type="button" className="btn btn--sm btn--game" onClick={() => void detect()} disabled={busy !== null}>
                    {busy === 'detect' ? <span className="spinner" /> : <Icon name="sparkles" size={15} />}
                    {busy === 'detect' ? 'הבוט מעצב…' : 'דמות מהתמונה'}
                  </button>
                )}
              </div>
            </div>
            <input
              ref={fileInput}
              type="file"
              accept="image/jpeg,image/png,image/webp,image/*"
              hidden
              onChange={(e) => {
                void uploadPhoto(e.target.files?.[0])
                e.target.value = ''
              }}
            />
          </div>
          <ContactCard me={me} onSaved={setMe} />
        </div>

        <div className="character-studio__controls panel">
          <LookEditor look={look} onChange={set} />

          {message && <div className="alert alert--info">{message}</div>}
          {error && (
            <div className="alert alert--error" role="alert">
              <Icon name="alert" size={18} /> {error}
            </div>
          )}

          <button type="button" className="btn btn--game btn--lg btn--block" onClick={() => void save()} disabled={busy !== null || !dirty}>
            {busy === 'save' ? <span className="spinner" /> : <Icon name="check" size={20} />}
            {dirty ? 'שמירת הדמות' : 'הדמות שמורה'}
          </button>
        </div>
      </div>
    </div>
  )
}

/** The customer's mobile number and whether they get WhatsApp messages (reminders, Yarin and Oren's answers). */
function ContactCard({ me, onSaved }: { me: CustomerSelf; onSaved: (me: CustomerSelf) => void }) {
  const [phone, setPhone] = useState(me.phone)
  const [whatsapp, setWhatsapp] = useState(me.whatsapp)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null)
  const dirty = phone.trim() !== me.phone || whatsapp !== me.whatsapp

  const save = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setNote(null)
    try {
      const res = await api<{ customer: CustomerSelf }>('/me/contact', { method: 'PUT', body: { phone: phone.trim(), whatsapp } })
      onSaved(res.customer)
      setNote({ ok: true, text: whatsapp && phone.trim() ? 'נשמר. נעדכן אתכם בוואטסאפ.' : 'נשמר.' })
    } catch (err) {
      setNote({ ok: false, text: errorMessage(err) })
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="character-studio__contact" onSubmit={(e) => void save(e)}>
      <strong>
        <Icon name="phone" size={16} /> וואטסאפ
      </strong>
      <p>תזכורות קצרות, והתשובות של ירין ואורן על העבודות שלכם. בלי הודעות בלילה ובשבת.</p>
      <div className="character-studio__contact-row">
        <input className="input ltr" type="tel" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="050-1234567" aria-label="מספר נייד" />
        <button type="submit" className="btn btn--sm" disabled={busy || !dirty}>
          {busy ? <span className="spinner" /> : <Icon name="check" size={15} />} שמירה
        </button>
      </div>
      <label className="toggle">
        <input type="checkbox" checked={whatsapp} onChange={(e) => setWhatsapp(e.target.checked)} />
        לקבל הודעות בוואטסאפ
      </label>
      {note && <small className={note.ok ? 'character-studio__ok' : 'character-studio__err'}>{note.text}</small>}
    </form>
  )
}
