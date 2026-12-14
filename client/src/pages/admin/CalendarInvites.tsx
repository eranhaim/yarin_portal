import { useEffect, useState } from 'react'
import { Icon } from '../../components/Icon'
import { api, errorMessage } from '../../lib/api'
import { dateTime } from './calendarData'

// Calendar invitations to the customers (Yarin's 12/10 list, item 16). When they are on, the customer is a guest of
// each meeting in one admin's Google calendar, and Google emails them when the meeting is set, moved or cancelled.
// It is a new automatic message to customers, so it is off until an admin turns it on here. The box also shows how
// many customers linked their own Google calendar (numbers only).

type Invites = {
  available: boolean
  on: boolean
  sender: { name: string; email: string; mine: boolean } | null
  senderGone: boolean
  refused: boolean
  mine: { connected: boolean; email: string }
  upcoming: number
  changedBy: string
  changedAt: string | null
  customers: { available: boolean; linked: number; noAccess: number; waiting: number }
}

export function InvitesBox() {
  const [view, setView] = useState<Invites | null>(null)
  const [asking, setAsking] = useState<'on' | 'off' | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    api<Invites>('/admin/calendar/invites')
      .then((res) => alive && setView(res))
      .catch((err) => alive && setError(errorMessage(err)))
    return () => {
      alive = false
    }
  }, [])

  const save = async (on: boolean) => {
    setBusy(true)
    setError(null)
    try {
      setView(await api<Invites>('/admin/calendar/invites', { method: 'PUT', body: { on } }))
      setAsking(null)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  const meetings = (n: number) => (n === 1 ? 'פגישה אחת קבועה' : `${n} פגישות קבועות`)

  return (
    <section className="adm-card acal-google acal-invites" aria-busy={busy}>
      <div className="adm-card__head">
        <div>
          <h2>
            <Icon name="mail" size={18} /> הזמנות יומן ללקוחות
            {view?.available && <span className={`chip ${view.on ? 'chip--success' : ''}`}>{view.on ? 'פעיל' : 'כבוי'}</span>}
          </h2>
          <p>
            כשזה פעיל, גוגל שולחת ללקוח הזמנה במייל לכל פגישה שנקבעת בפורטל, ומעדכנת אותו כשהפגישה זזה או מתבטלת. ההזמנה נשלחת לכתובת המייל של הלקוח בפורטל, מהיומן של מי שהפעיל.
            זו הודעה אוטומטית חדשה ללקוחות, ולכן היא כבויה עד שתפעילו אותה.
          </p>
        </div>
      </div>

      {error && <div className="alert alert--error">{error}</div>}

      {!view ? (
        !error && <span className="spinner" />
      ) : !view.available ? (
        <p className="adm-muted">ההזמנות יהיו זמינות אחרי שהחיבור לגוגל יוגדר בשרת הזה.</p>
      ) : (
        <div className="acal-google__on">
          {view.on && view.senderGone && (
            <div className="alert alert--error">היומן ששלח את ההזמנות נותק, ולכן הזמנות לא יוצאות כרגע. חברו את יומן גוגל שלכם והפעילו את ההזמנות מחדש.</div>
          )}
          {view.on && view.refused && (
            <div className="alert alert--error">
              גוגל לא הסכימה להוסיף מוזמנים ליומן הזה, ולכן הפגישות נכנסות ליומן בלי הזמנה ללקוח. כדי לנסות שוב, כבו והפעילו את ההזמנות.
            </div>
          )}
          {view.on && view.sender && (
            <p>
              ההזמנות יוצאות מהיומן של <b>{view.sender.name || 'מנהל'}</b> <span className="ltr">({view.sender.email})</span>
              {view.sender.mine ? ', היומן שלכם.' : '.'}
            </p>
          )}
          {!view.on && !view.mine.connected && <p className="adm-muted">כדי להפעיל, חברו קודם את יומן גוגל שלכם (בתיבה שלמעלה). ההזמנות יוצאות מהיומן של מי שמפעיל אותן.</p>}

          {asking === 'on' && (
            <div className="acal-invites__ask" role="alertdialog" aria-labelledby="acal-invites-ask">
              <p id="acal-invites-ask">
                <b>להפעיל הזמנות ללקוחות?</b>{' '}
                {view.upcoming > 0
                  ? `יש עכשיו ${meetings(view.upcoming)}. תוך דקה גוגל תשלח לכל אחד מהלקוחות האלה הזמנה במייל, ומעכשיו גם לכל פגישה חדשה.`
                  : 'אין כרגע פגישות קבועות, ולכן שום מייל לא יישלח עכשיו. מעכשיו כל פגישה חדשה תשלח הזמנה ללקוח.'}{' '}
                ההזמנות ייצאו מהיומן שלכם (<span className="ltr">{view.mine.email}</span>). בהזמנה הלקוח רואה את שעת הפגישה, קישור ל-Google Meet וקישורים לפורטל, בלי ההכנה הפנימית שלכם.
              </p>
              <div className="acal-google__row">
                <button type="button" className="btn btn--primary btn--sm" onClick={() => void save(true)} disabled={busy}>
                  {busy ? 'מפעיל...' : 'כן, להפעיל'}
                </button>
                <button type="button" className="btn btn--ghost btn--sm" onClick={() => setAsking(null)} disabled={busy}>
                  ביטול
                </button>
              </div>
            </div>
          )}
          {asking === 'off' && (
            <div className="acal-invites__ask" role="alertdialog" aria-labelledby="acal-invites-ask">
              <p id="acal-invites-ask">
                <b>לכבות את ההזמנות?</b> הלקוחות יוסרו מהפגישות שכבר נקבעו, בלי מייל ביטול (הפגישות עצמן נשארות). אצל לקוח שיומן גוגל שלו קיבל את ההזמנה, הפגישה תרד מהיומן.
              </p>
              <div className="acal-google__row">
                <button type="button" className="btn btn--danger btn--sm" onClick={() => void save(false)} disabled={busy}>
                  {busy ? 'מכבה...' : 'כן, לכבות'}
                </button>
                <button type="button" className="btn btn--ghost btn--sm" onClick={() => setAsking(null)} disabled={busy}>
                  ביטול
                </button>
              </div>
            </div>
          )}

          {!asking && (
            <div className="acal-google__row">
              {!view.on && (
                <button type="button" className="btn btn--primary btn--sm" onClick={() => setAsking('on')} disabled={busy || !view.mine.connected}>
                  <Icon name="mail" size={14} /> הפעלת הזמנות ללקוחות
                </button>
              )}
              {view.on && (view.senderGone || (view.sender && !view.sender.mine)) && view.mine.connected && (
                <button type="button" className="btn btn--ghost btn--sm" onClick={() => setAsking('on')} disabled={busy}>
                  <Icon name="refresh" size={14} /> לשלוח מהיומן שלי
                </button>
              )}
              {view.on && (
                <button type="button" className="btn btn--ghost btn--sm" onClick={() => setAsking('off')} disabled={busy}>
                  <Icon name="x" size={14} /> כיבוי ההזמנות
                </button>
              )}
            </div>
          )}

          {view.changedAt && (
            <p className="adm-muted">
              {view.on ? 'הופעל' : 'כובה'} ב-{dateTime.format(new Date(view.changedAt))}
              {view.changedBy ? ` על ידי ${view.changedBy}` : ''}
            </p>
          )}
        </div>
      )}

      {view?.customers.available && (
        <div className="acal-invites__customers">
          <b>יומני גוגל של הלקוחות</b>
          <p className="adm-muted">
            כל לקוח יכול לחבר בעצמו את יומן גוגל שלו בעמוד "היומן שלי", ולבחור מה נכנס אליו: פגישות, משימות עם תאריך, ימי צילום ופרסום וחלונות תוכן. בלי חשבון גוגל, הקישור האישי ליומן ממשיך
            לעבוד כרגיל.
          </p>
          <ul>
            <li>
              <b>{view.customers.linked}</b> {view.customers.linked === 1 ? 'לקוח מחובר' : 'לקוחות מחוברים'}
            </li>
            {view.customers.noAccess > 0 && (
              <li className="is-warn">
                <b>{view.customers.noAccess}</b> {view.customers.noAccess === 1 ? 'צריך לחבר מחדש' : 'צריכים לחבר מחדש'} (ההרשאה בגוגל בוטלה)
              </li>
            )}
            {view.customers.waiting > 0 && (
              <li>
                <b>{view.customers.waiting}</b> {view.customers.waiting === 1 ? 'ממתין לניסיון חוזר' : 'ממתינים לניסיון חוזר'}
              </li>
            )}
          </ul>
        </div>
      )}
    </section>
  )
}
