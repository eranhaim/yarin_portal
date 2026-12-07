import { useCallback, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router'
import { Icon } from '../../components/Icon'
import { api } from '../../lib/api'
import { ALERTS_CHANGED, alertLink, markAlertsRead, tagTone } from './alerts'

// The alerts center (PDF task 61): one bell in the admin header, in place of notes in many places. It lists the
// live alerts of the control center (drop-out risk, works and hand-ins that wait, Adi tickets, the team's own tasks,
// meetings, late tasks), each read or unread for this admin, and below them the other news (community messages, new friends).
// An account that is marked as Yarin or Oran sees its own alerts and the shared ones.

type Tone = 'ok' | 'info' | 'warn' | 'danger'
type BellItem = { key: string; section: string; kind: string; customer: { id: string; name: string }; title: string; tag: string; tone: Tone; owner: string; at: string | null; seen: boolean }
type Bell = { unread: number; total: number; items: BellItem[] }

const POLL_MS = 120_000
const OWNER_HE: Record<string, string> = { yarin: 'ירין', oren: 'אורן', adi: 'עדי' }

export function AlertsBell({ chat, leads, prizes }: { chat: number; leads: number; prizes: number }) {
  const [bell, setBell] = useState<Bell | null>(null)
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const box = useRef<HTMLDivElement>(null)

  const load = useCallback(() => {
    if (document.visibilityState !== 'visible') return
    api<Bell>('/admin/alerts')
      .then(setBell)
      .catch(() => undefined)
  }, [])

  useEffect(() => {
    load()
    const timer = setInterval(load, POLL_MS)
    document.addEventListener('visibilitychange', load)
    window.addEventListener(ALERTS_CHANGED, load)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', load)
      window.removeEventListener(ALERTS_CHANGED, load)
    }
  }, [load])

  // Close on a click outside the panel or on Escape.
  useEffect(() => {
    if (!open) return
    const onClick = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    document.addEventListener('mousedown', onClick)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onClick)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  const toggle = () => {
    if (!open) load()
    setOpen((v) => !v)
  }

  const readAll = async () => {
    setBusy(true)
    await markAlertsRead()
    setBusy(false)
  }

  const unread = bell?.unread ?? 0
  const items = bell?.items ?? []
  const more = (bell?.total ?? 0) - items.length

  return (
    <div className="adm-bell" ref={box}>
      <button type="button" className={`adm-bell__btn${unread > 0 ? ' has-unread' : ''}`} onClick={toggle} aria-expanded={open} aria-label={unread > 0 ? `התראות, ${unread} חדשות` : 'התראות'} title="התראות">
        <Icon name="bell" size={20} />
        {unread > 0 && (
          <span key={unread} className="adm-top__badge adm-bell__badge">
            {unread > 99 ? '99+' : unread}
          </span>
        )}
      </button>

      {open && (
        <div className="adm-bell__panel" role="dialog" aria-label="התראות">
          <div className="adm-bell__head">
            <div>
              <b>התראות</b>
              <small>{unread ? (unread === 1 ? 'התראה חדשה אחת' : `${unread} חדשות`) : bell?.total ? 'קראת הכול' : 'אין התראות פתוחות'}</small>
            </div>
            {unread > 0 && (
              <button type="button" className="btn btn--ghost btn--sm" onClick={() => void readAll()} disabled={busy}>
                {busy ? <span className="spinner" /> : <Icon name="check" size={15} />} סימון הכול כנקרא
              </button>
            )}
          </div>

          {!bell ? (
            <div className="adm-bell__empty">
              <span className="spinner" />
            </div>
          ) : items.length === 0 ? (
            <div className="adm-bell__empty">
              <Icon name="check" size={20} />
              <span>שום דבר לא מחכה לך. עדי ממשיכה לעקוב אחרי הלקוחות.</span>
            </div>
          ) : (
            <ul className="adm-bell__list">
              {items.map((it) => (
                <li key={it.key} className={it.seen ? undefined : 'is-unread'}>
                  <Link
                    to={alertLink(it.key)}
                    onClick={() => {
                      setOpen(false)
                      if (!it.seen) void markAlertsRead([it.key])
                    }}
                  >
                    <span className={`adm-bell__dot is-${it.tone}`} aria-hidden="true" />
                    <span className="adm-bell__text">
                      <b>{it.customer.name}</b>
                      <small>{it.title}</small>
                    </span>
                    <span className="adm-bell__side">
                      <span className={`ctl__tag is-${tagTone(it)}`}>{it.tag}</span>
                      {OWNER_HE[it.owner] && <small>אצל {OWNER_HE[it.owner]}</small>}
                    </span>
                    {!it.seen && <span className="visually-hidden">חדש</span>}
                  </Link>
                </li>
              ))}
            </ul>
          )}

          {(chat > 0 || leads > 0 || prizes > 0) && (
            <div className="adm-bell__news">
              <small>עוד חדש</small>
              {chat > 0 && (
                <Link to="/admin/community" onClick={() => setOpen(false)}>
                  <Icon name="chat" size={16} /> {chat === 1 ? 'הודעה חדשה אחת בקהילה' : `${chat} הודעות חדשות בקהילה`}
                </Link>
              )}
              {leads > 0 && (
                <Link to="/admin/leads" onClick={() => setOpen(false)}>
                  <Icon name="star" size={16} /> {leads === 1 ? 'חבר חדש מחכה לשיחה' : `${leads} חברים חדשים מחכים לשיחה`}
                </Link>
              )}
              {prizes > 0 && (
                <Link to="/admin/rewards" onClick={() => setOpen(false)}>
                  <Icon name="trophy" size={16} /> {prizes === 1 ? 'פרס אחד מחכה לאישור' : `${prizes} פרסים מחכים לאישור`}
                </Link>
              )}
            </div>
          )}

          <Link to="/admin/control" className="adm-bell__all" onClick={() => setOpen(false)}>
            {more > 0 ? `עוד ${more} במרכז השליטה` : 'למרכז השליטה'} <Icon name="chevronLeft" size={15} />
          </Link>
        </div>
      )}
    </div>
  )
}
