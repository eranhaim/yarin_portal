import { useEffect, useState, type FormEvent } from 'react'
import { Avatar } from '../../components/Avatar'
import { Icon } from '../../components/Icon'
import { Modal } from '../../components/Modal'
import { api, ApiError, errorMessage } from '../../lib/api'
import { formatDate, formatDateTime } from '../../lib/format'
import { squareImage } from '../../lib/media'
import type { AdminAccount, AdminIdentity } from '../../lib/types'

/** Admin accounts: add, change password, remove. Every admin sees the same panel and inbox. */
export function AdminsPage({ me }: { me: AdminIdentity }) {
  const [admins, setAdmins] = useState<AdminAccount[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [editing, setEditing] = useState<AdminAccount | 'new' | null>(null)

  useEffect(() => {
    api<{ admins: AdminAccount[] }>('/admin/admins')
      .then((res) => setAdmins(res.admins))
      .catch((err) => setError(errorMessage(err)))
  }, [])

  // The team member's photo: customers see it next to the team's notes (Yarin, 16 Dec).
  const [uploading, setUploading] = useState<string | null>(null)
  const uploadPhoto = async (admin: AdminAccount, file: File | undefined) => {
    if (!file) return
    setUploading(admin.id)
    setError(null)
    try {
      const res = await api<{ admin: AdminAccount }>(`/admin/admins/${admin.id}/photo`, { method: 'PUT', raw: await squareImage(file) })
      setAdmins((list) => (list ?? []).map((a) => (a.id === admin.id ? res.admin : a)))
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setUploading(null)
    }
  }

  const remove = async (admin: AdminAccount) => {
    if (!window.confirm(`למחוק את המנהל ${admin.name}? הוא לא יוכל להיכנס יותר לפאנל הניהול.`)) return
    try {
      await api(`/admin/admins/${admin.id}`, { method: 'DELETE' })
      setAdmins((list) => (list ?? []).filter((a) => a.id !== admin.id))
    } catch (err) {
      setError(errorMessage(err))
    }
  }

  return (
    <div className="adm-page">
      <header className="adm-page__head">
        <div>
          <h1>מנהלים</h1>
          <p>מי יכול להיכנס לפאנל הניהול. כל מנהל נכנס עם האימייל והסיסמה שלו, ורואה את כל הלקוחות, התוכניות וההגשות.</p>
        </div>
        <button type="button" className="btn btn--primary" onClick={() => setEditing('new')}>
          <Icon name="plus" size={18} /> מנהל חדש
        </button>
      </header>

      {error && (
        <div className="alert alert--error" role="alert">
          <Icon name="alert" size={18} /> {error}
        </div>
      )}

      <TeamAlertsSwitch />

      {admins === null && !error ? (
        <div className="page-loader">
          <span className="spinner" />
        </div>
      ) : (
        <ul className="adm-admins">
          {me.owner && (
            <li className="adm-admin adm-stagger">
              <span className="adm-admin__crown" aria-hidden="true">
                <Icon name="star" size={22} />
              </span>
              <div className="adm-admin__who">
                <strong>הסיסמה הראשית</strong>
                <small>כניסה בלי אימייל, עם הסיסמה מקובץ ההגדרות של השרת. אתם מחוברים איתה עכשיו.</small>
              </div>
            </li>
          )}
          {admins?.map((admin, i) => (
            <li key={admin.id} className="adm-admin adm-stagger" style={{ animationDelay: `${(i + 1) * 50}ms` }}>
              <label className="adm-admin__photo" title="תמונה שהלקוחות רואים ליד ההערות של הצוות">
                {uploading === admin.id ? <span className="spinner" /> : <Avatar name={admin.name} url={admin.avatarUrl} size={48} />}
                <span className="adm-admin__photo-edit" aria-hidden="true">
                  <Icon name="image" size={13} />
                </span>
                <input type="file" accept="image/jpeg,image/png,image/webp" hidden aria-label={`החלפת התמונה של ${admin.name}`} onChange={(e) => void uploadPhoto(admin, e.target.files?.[0])} />
              </label>
              <div className="adm-admin__who">
                <strong>
                  {admin.name} {admin.id === me.id && <span className="chip chip--brand">את/ה</span>}
                </strong>
                <small className="ltr">{admin.email}</small>
                {(admin.team || admin.phone) && (
                  <small>
                    {admin.team && <span className="chip">{TEAM[admin.team]}</span>} {admin.phone ? 'מקבל/ת התראות צוות בוואטסאפ' : 'אין מספר להתראות צוות'}
                  </small>
                )}
                <small>
                  נוסף ב-{formatDate(admin.createdAt)} · {admin.lastLoginAt ? `כניסה אחרונה ${formatDateTime(admin.lastLoginAt)}` : 'עדיין לא נכנס/ה'}
                </small>
              </div>
              <div className="adm-admin__actions">
                <button type="button" className="btn btn--sm" onClick={() => setEditing(admin)}>
                  <Icon name="edit" size={15} /> עריכה
                </button>
                {admin.id !== me.id && (
                  <button type="button" className="icon-btn icon-btn--danger" onClick={() => void remove(admin)} aria-label={`מחיקת ${admin.name}`} title="מחיקה">
                    <Icon name="trash" size={17} />
                  </button>
                )}
              </div>
            </li>
          ))}
          {admins?.length === 0 && <li className="empty-note">עדיין אין חשבונות מנהל. הוסיפו את הראשון.</li>}
        </ul>
      )}

      {editing && (
        <AdminFormModal
          admin={editing === 'new' ? undefined : editing}
          onClose={() => setEditing(null)}
          onSaved={(saved) => {
            setAdmins((list) => {
              const current = list ?? []
              return current.some((a) => a.id === saved.id)
                ? current.map((a) => (a.id === saved.id ? saved : a))
                : [...current, saved]
            })
            setEditing(null)
          }}
        />
      )}
    </div>
  )
}

const TEAM = { yarin: 'ירין', oren: 'אורן' } as const

/**
 * Team alerts (the control center's "העברה לאורן"): new automatic messages, so they start in rehearsal and are only
 * written to the automation log until an admin turns them live.
 */
function TeamAlertsSwitch() {
  const [mode, setMode] = useState<'rehearsal' | 'live' | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    api<{ mode: 'rehearsal' | 'live' }>('/admin/control/team-alerts')
      .then((res) => setMode(res.mode))
      .catch(() => undefined)
  }, [])

  const change = async (next: 'rehearsal' | 'live') => {
    if (next === 'live' && !window.confirm('להפעיל שליחה אמיתית? מעכשיו, העברת התראה לאורן (או לירין) תשלח לו הודעת וואטסאפ.')) return
    setBusy(true)
    setError(null)
    try {
      const res = await api<{ mode: 'rehearsal' | 'live' }>('/admin/control/team-alerts', { method: 'PUT', body: { mode: next } })
      setMode(res.mode)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  if (!mode) return null
  return (
    <section className={`adm-card adm-team-alerts${mode === 'live' ? ' is-live' : ''}`}>
      <div>
        <h2>
          <Icon name="bell" size={18} /> התראות צוות בוואטסאפ
        </h2>
        <p>
          כשמעבירים התראה במרכז השליטה לאורן או לירין, החשבון שלו מקבל הודעה (רק אם יש בו מספר).{' '}
          {mode === 'live' ? 'השליחה פעילה.' : 'עכשיו במצב חזרה: ההודעה נרשמת ביומן הפעולות ולא נשלחת.'}
        </p>
        {error && <small className="field__error">{error}</small>}
      </div>
      <div className="adm-filter" role="radiogroup" aria-label="מצב התראות הצוות">
        {(['rehearsal', 'live'] as const).map((m) => (
          <button key={m} type="button" role="radio" aria-checked={mode === m} disabled={busy} onClick={() => mode !== m && void change(m)}>
            {m === 'rehearsal' ? 'חזרה (רק ביומן)' : 'שליחה אמיתית'}
          </button>
        ))}
      </div>
    </section>
  )
}

type FormProps = { admin?: AdminAccount; onClose: () => void; onSaved: (admin: AdminAccount) => void }

/** Mount only while open, so each opening starts with a fresh form. */
function AdminFormModal({ admin, onClose, onSaved }: FormProps) {
  const isEdit = Boolean(admin)
  const [name, setName] = useState(admin?.name ?? '')
  const [email, setEmail] = useState(admin?.email ?? '')
  const [password, setPassword] = useState('')
  const [team, setTeam] = useState<AdminAccount['team']>(admin?.team ?? '')
  const [phone, setPhone] = useState(admin?.phone ?? '')
  const [show, setShow] = useState(false)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setErrors({})
    setFormError(null)
    try {
      const body: Record<string, string> = { name, email, team, phone: phone.trim() }
      if (password) body.password = password
      const res = isEdit
        ? await api<{ admin: AdminAccount }>(`/admin/admins/${admin!.id}`, { method: 'PATCH', body })
        : await api<{ admin: AdminAccount }>('/admin/admins', { body })
      onSaved(res.admin)
    } catch (err) {
      if (err instanceof ApiError) setErrors(err.fields)
      setFormError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={isEdit ? `עריכת ${admin!.name}` : 'מנהל חדש'}
      footer={
        <>
          <button type="button" className="btn btn--ghost" onClick={onClose} disabled={busy}>
            ביטול
          </button>
          <button type="submit" form="admin-form" className="btn btn--primary" disabled={busy}>
            {busy && <span className="spinner" />}
            {isEdit ? 'שמירה' : 'הוספת מנהל'}
          </button>
        </>
      }
    >
      <form id="admin-form" className="adm-form" onSubmit={submit} noValidate>
        {formError && (
          <div className="alert alert--error" role="alert">
            <Icon name="alert" size={18} /> {formError}
          </div>
        )}
        <label className="field">
          <span className="field__label">שם *</span>
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} aria-invalid={Boolean(errors.name)} autoFocus required />
          {errors.name && <span className="field__error">{errors.name}</span>}
        </label>
        <label className="field">
          <span className="field__label">אימייל *</span>
          <input
            className="input"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            aria-invalid={Boolean(errors.email)}
            autoComplete="off"
            required
          />
          {errors.email && <span className="field__error">{errors.email}</span>}
        </label>
        <label className="field">
          <span className="field__label">
            {isEdit ? 'סיסמה חדשה' : 'סיסמה *'} {isEdit && <small>(השאירו ריק כדי לא לשנות)</small>}
          </span>
          <span className="input-group">
            <input
              className="input"
              type={show ? 'text' : 'password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              aria-invalid={Boolean(errors.password)}
              autoComplete="new-password"
              placeholder="לפחות 6 תווים"
              required={!isEdit}
            />
            <button type="button" className="icon-btn input-group__addon" onClick={() => setShow((v) => !v)} aria-label={show ? 'הסתרת הסיסמה' : 'הצגת הסיסמה'}>
              <Icon name={show ? 'eyeOff' : 'eye'} size={18} />
            </button>
          </span>
          {errors.password && <span className="field__error">{errors.password}</span>}
          {isEdit && <span className="field__hint">סיסמה חדשה מנתקת את המנהל מכל המכשירים שבהם הוא מחובר.</span>}
        </label>
        <label className="field">
          <span className="field__label">מי זה בצוות</span>
          <select className="input" value={team} onChange={(e) => setTeam(e.target.value as AdminAccount['team'])}>
            <option value="">אחר</option>
            <option value="yarin">ירין</option>
            <option value="oren">אורן</option>
          </select>
          <span className="field__hint">„העברה לאורן” במרכז השליטה מגיעה לחשבון שמסומן „אורן”.</span>
        </label>
        <label className="field">
          <span className="field__label">וואטסאפ להתראות צוות</span>
          <input
            className="input ltr"
            type="tel"
            inputMode="tel"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            aria-invalid={Boolean(errors.phone)}
            autoComplete="off"
            placeholder="050-0000000"
          />
          {errors.phone && <span className="field__error">{errors.phone}</span>}
          <span className="field__hint">לא חובה. בלי מספר, ההתראות מחכות במרכז השליטה ובפעמון.</span>
        </label>
      </form>
    </Modal>
  )
}
