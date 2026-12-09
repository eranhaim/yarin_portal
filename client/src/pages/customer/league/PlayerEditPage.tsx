import { useEffect, useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router'
import { Avatar } from '../../../components/Avatar'
import { Icon } from '../../../components/Icon'
import { personThumb } from '../../../components/person/people'
import { api, errorMessage } from '../../../lib/api'
import type { BusinessField, OwnPlayerProfile, ProfileShow } from '../../../lib/types'
import { useCustomer } from '../customerContext'
import './league.css'

// The customer decides what the others see in the league (PDF task 25: nothing private without consent).
// The phone, the e-mail, money and sales calls are never shown, so there is no switch for them.

type Loaded = { profile: OwnPlayerProfile; fields: BusinessField[] }

const SHOW: { key: keyof ProfileShow; label: string; hint: string }[] = [
  { key: 'skills', label: 'המיומנויות', hint: 'הרמה בכל מיומנות' },
  { key: 'journey', label: 'המסע בתוכנית', hint: 'כמה שלבים עברתם ואיפה אתם במפה' },
  { key: 'badges', label: 'התגים והגביעים', hint: 'התגים שהרווחתם ותוצאות של עונות קודמות' },
  { key: 'wins', label: 'סיפורי ההצלחה', hint: 'ההצלחות ששיתפתם בקהילה' },
]

export function PlayerEditPage() {
  const navigate = useNavigate()
  const { me, look } = useCustomer()
  const [data, setData] = useState<Loaded | null>(null)
  const [form, setForm] = useState<OwnPlayerProfile | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState(false)

  useEffect(() => {
    api<Loaded>('/me/player-profile')
      .then((res) => {
        setData(res)
        setForm(res.profile)
      })
      .catch((err) => setError(errorMessage(err)))
  }, [])

  if (!data || !form) {
    return error ? (
      <div className="cx-empty">
        <Icon name="alert" size={36} />
        <h2>הפרופיל לא נטען</h2>
        <p>{error}</p>
      </div>
    ) : (
      <div className="page-loader">
        <span className="spinner" />
      </div>
    )
  }

  const set = <K extends keyof OwnPlayerProfile>(key: K, value: OwnPlayerProfile[K]) => {
    setForm({ ...form, [key]: value })
    setSaved(false)
  }

  const save = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const res = await api<{ profile: OwnPlayerProfile }>('/me/player-profile', {
        method: 'PUT',
        body: {
          nickname: form.nickname,
          field: form.field,
          fieldText: form.fieldText,
          bio: form.bio,
          canHelp: form.canHelp,
          lookingFor: form.lookingFor,
          picture: form.picture,
          show: form.show,
          hidden: form.hidden,
        },
      })
      setForm(res.profile)
      setSaved(true)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  const unblock = async (id: string) => {
    try {
      const res = await api<{ profile: OwnPlayerProfile }>(`/me/players/${id}/block`, { method: 'POST', body: { on: false } })
      setForm({ ...form, blocked: res.profile.blocked })
    } catch (err) {
      setError(errorMessage(err))
    }
  }

  const shownName = form.nickname.trim() || form.defaultName

  return (
    <form className="pe-page" onSubmit={save}>
      <div className="pl-nav">
        <Link to="/league" className="pl-back">
          <Icon name="chevronRight" size={18} /> לליגה
        </Link>
        <Link to={`/players/${me.id}?view=public`} className="btn btn--sm">
          <Icon name="eye" size={15} /> איך אחרים רואים אותי
        </Link>
      </div>

      <header className="page-head">
        <span className="gta-eyebrow">הפרופיל בליגה</span>
        <h1 className="gta-title">מי אני בליגה</h1>
        <p>המשתתפים בתוכנית רואים רק את מה שתבחרו כאן.</p>
      </header>

      <div className="pe-privacy" role="note">
        <Icon name="lock" size={20} />
        <div>
          <b>אף פעם לא מוצג לאחרים:</b> טלפון, אימייל, שם מלא (רק אם תכתבו אותו), הכנסות, מכירות, שיחות מכירה, נתוני הכספים וה-CRM.
        </div>
      </div>

      {form.teamHidden && (
        <p className="pl-notice is-warn">
          <Icon name="eyeOff" size={16} /> הצוות הסתיר את הפרופיל שלכם מהליגה. לשאלות כתבו לצוות.
        </p>
      )}

      <section className="panel pe-section">
        <h2 className="panel__title">
          <Icon name="users" size={19} /> שם ותמונה
        </h2>
        <label className="field">
          <span className="field__label">השם בליגה</span>
          <input className="input" value={form.nickname} maxLength={30} placeholder={form.defaultName} onChange={(e) => set('nickname', e.target.value)} />
          <span className="field__hint">ריק: {form.defaultName} (שם פרטי ואות ראשונה של שם המשפחה).</span>
        </label>

        <fieldset className="pe-pics">
          <legend className="field__label">התמונה בליגה</legend>
          <label className={`pe-pic${form.picture === 'photo' ? ' is-on' : ''}`}>
            <input type="radio" name="picture" checked={form.picture === 'photo'} onChange={() => set('picture', 'photo')} />
            <Avatar name={shownName} url={form.hasPhoto ? me.avatarUrl : null} size={64} />
            <span>{form.hasPhoto ? 'התמונה שלי' : 'ראשי תיבות (אין תמונה)'}</span>
          </label>
          <label className={`pe-pic${form.picture === 'character' ? ' is-on' : ''}`}>
            <input type="radio" name="picture" checked={form.picture === 'character'} onChange={() => set('picture', 'character')} />
            {look?.person ? <img src={personThumb(look.person)} alt="" className="avatar lg-pic" style={{ width: 64, height: 64 }} /> : <Avatar name={shownName} url={null} size={64} />}
            <span>{look?.person ? 'הדמות שלי מהמשחק' : 'הדמות שלי (עוד לא עוצבה)'}</span>
          </label>
        </fieldset>
        <Link to="/character" className="pe-link">
          <Icon name="sparkles" size={15} /> לעצב את הדמות
        </Link>
      </section>

      <section className="panel pe-section">
        <h2 className="panel__title">
          <Icon name="briefcase" size={19} /> התחום שלי
        </h2>
        <div className="lg-chips" role="radiogroup" aria-label="תחום">
          {data.fields.map((f) => (
            <button key={f.key} type="button" role="radio" aria-checked={form.field === f.key} className={`lg-chip${form.field === f.key ? ' is-on' : ''}`} onClick={() => set('field', form.field === f.key ? null : f.key)}>
              {f.label}
            </button>
          ))}
        </div>
        <label className="field">
          <span className="field__label">במילים שלי</span>
          <input className="input" value={form.fieldText} maxLength={60} placeholder="למשל: קוסמטיקאית טבעית בחיפה" onChange={(e) => set('fieldText', e.target.value)} />
        </label>
      </section>

      <section className="panel pe-section">
        <h2 className="panel__title">
          <Icon name="chat" size={19} /> קצת עליי
        </h2>
        <label className="field">
          <span className="field__label">משפט או שניים</span>
          <textarea className="textarea" rows={3} maxLength={220} value={form.bio} placeholder="מה אתם עושים ומה המטרה שלכם בתוכנית" onChange={(e) => set('bio', e.target.value)} />
          <span className="field__hint">{form.bio.length}/220</span>
        </label>
        <label className="field">
          <span className="field__label">אני יכול/ה לעזור ב...</span>
          <input className="input" value={form.canHelp} maxLength={100} placeholder="למשל: צילום בטלפון, כתיבה לאינסטגרם" onChange={(e) => set('canHelp', e.target.value)} />
        </label>
        <label className="field">
          <span className="field__label">אני מחפש/ת...</span>
          <input className="input" value={form.lookingFor} maxLength={100} placeholder="למשל: שותפה לאתגר היומי" onChange={(e) => set('lookingFor', e.target.value)} />
          <span className="field__hint">בלי טלפון ובלי אימייל. מי שרוצה ליצור קשר כותב לכם בקהילה.</span>
        </label>
      </section>

      <section className="panel pe-section">
        <h2 className="panel__title">
          <Icon name="eye" size={19} /> מה אחרים רואים
        </h2>
        <p className="pe-lead">השם, התמונה, התחום, הדרגה, הרמה והניקוד מופיעים תמיד בטבלה. את השאר אתם בוחרים:</p>
        <ul className="pe-toggles">
          {SHOW.map((s) => (
            <li key={s.key}>
              <span>
                <b>{s.label}</b>
                <small>{s.hint}</small>
              </span>
              <label className="toggle">
                <input type="checkbox" checked={form.show[s.key]} onChange={(e) => set('show', { ...form.show, [s.key]: e.target.checked })} aria-label={s.label} />
              </label>
            </li>
          ))}
          <li className="pe-toggles__out">
            <span>
              <b>לצאת מהליגה</b>
              <small>אחרים לא יראו אתכם בכלל. אתם תמשיכו לראות את הטבלה ואת המקום שלכם, אבל בלי מקום רשמי.</small>
            </span>
            <label className="toggle">
              <input type="checkbox" checked={form.hidden} onChange={(e) => set('hidden', e.target.checked)} aria-label="לצאת מהליגה" />
            </label>
          </li>
        </ul>
      </section>

      {form.blocked.length > 0 && (
        <section className="panel pe-section">
          <h2 className="panel__title">
            <Icon name="eyeOff" size={19} /> משתתפים שחסמתם
          </h2>
          <ul className="pe-blocked">
            {form.blocked.map((b) => (
              <li key={b.id}>
                <span>{b.name}</span>
                <button type="button" className="btn btn--sm btn--ghost" onClick={() => void unblock(b.id)}>
                  ביטול חסימה
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="pe-save">
        {error && <p className="alert alert--error">{error}</p>}
        {saved && (
          <p className="pe-saved" role="status">
            <Icon name="check" size={16} /> נשמר
          </p>
        )}
        <button type="button" className="btn" onClick={() => navigate('/league')}>
          חזרה
        </button>
        <button type="submit" className="btn btn--game" disabled={busy}>
          {busy ? 'שומר...' : 'שמירה'}
        </button>
      </div>
    </form>
  )
}
