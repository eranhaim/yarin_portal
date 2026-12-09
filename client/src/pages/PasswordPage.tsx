import { useEffect, useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router'
import { Icon } from '../components/Icon'
import { Logo } from '../components/Logo'
import { api, ApiError, errorMessage } from '../lib/api'
import type { CustomerSelf } from '../lib/types'
import './LoginPage.css'

// After a temporary password (the first login): the customer chooses their own password before anything else.
export function PasswordPage() {
  const navigate = useNavigate()
  const [me, setMe] = useState<CustomerSelf | null>(null)
  const [password, setPassword] = useState('')
  const [again, setAgain] = useState('')
  const [show, setShow] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    api<{ customer: CustomerSelf }>('/auth/me')
      .then((res) => (res.customer.mustChangePassword ? setMe(res.customer) : navigate('/map', { replace: true })))
      .catch(() => navigate('/', { replace: true }))
  }, [navigate])

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setError(null)
    if (password.length < 8) return setError('הסיסמה צריכה לכלול לפחות 8 תווים')
    if (password !== again) return setError('שתי הסיסמאות לא זהות')
    setBusy(true)
    try {
      await api('/auth/password', { body: { password } })
      navigate('/map', { replace: true })
    } catch (err) {
      setError(err instanceof ApiError && err.fields.password ? err.fields.password : errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  if (!me) {
    return (
      <div className="page-loader">
        <span className="spinner" />
      </div>
    )
  }

  return (
    <div className="login login--single">
      <main className="login__main">
        <form className="login__card" onSubmit={submit} noValidate>
          <div className="login__card-body">
            <div className="login__mobile-logo login__mobile-logo--always">
              <Logo light />
            </div>
            <h2>בוחרים סיסמה</h2>
            <p className="login__sub">היי {me.name.split(' ')[0]}, נכנסת עם סיסמה זמנית. בחר/י עכשיו סיסמה משלך, ואז ממשיכים.</p>

            {error && (
              <div className="alert alert--error" role="alert">
                <Icon name="alert" size={18} />
                <span>{error}</span>
              </div>
            )}

            <label className="field">
              <span className="field__label">סיסמה חדשה</span>
              <span className="login__input">
                <Icon name="lock" size={18} />
                <input className="input" type={show ? 'text' : 'password'} autoComplete="new-password" enterKeyHint="next" placeholder="לפחות 8 תווים" value={password} onChange={(e) => setPassword(e.target.value)} autoFocus />
                <button type="button" className="icon-btn login__peek" onClick={() => setShow((v) => !v)} aria-label={show ? 'הסתרת הסיסמה' : 'הצגת הסיסמה'}>
                  <Icon name={show ? 'eyeOff' : 'eye'} size={18} />
                </button>
              </span>
            </label>
            <label className="field">
              <span className="field__label">שוב, לאימות</span>
              <span className="login__input">
                <Icon name="lock" size={18} />
                <input className="input" type={show ? 'text' : 'password'} autoComplete="new-password" enterKeyHint="done" value={again} onChange={(e) => setAgain(e.target.value)} />
              </span>
            </label>

            <button type="submit" className="btn btn--game btn--lg btn--block login__submit" disabled={busy}>
              {busy && <span className="spinner" />}
              {busy ? 'שומרים…' : 'שמירה והמשך'}
            </button>
          </div>
        </form>
      </main>
    </div>
  )
}
