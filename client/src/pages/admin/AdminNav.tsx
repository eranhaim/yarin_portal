import { useEffect, useRef } from 'react'
import { Link, useLocation } from 'react-router'
import { Icon, type IconName } from '../../components/Icon'
import { Logo } from '../../components/Logo'

// The admin menu: a side bar on a computer (wide or folded to icons) and a drawer on a phone or a tablet.
// It replaced the row of tabs in the top bar: seventeen pages did not fit one line, and the last ones hid behind
// scroll arrows. The pages are in groups by the job, and every count that waits for the team shows on its row.

export type NavItem = {
  /** Where the row goes. */
  to: string
  label: string
  icon: IconName
  /** Pages that light this row (the first one is the row's own page). */
  paths: string[]
  badge?: number
  /** The full name for screen readers when there is a count. */
  badgeLabel?: string
}

export type NavGroup = { title: string; items: NavItem[] }

/** The width where the side bar becomes a drawer. Keep it the same as the CSS in admin.css. */
export const DRAWER_QUERY = '(max-width: 1023px)'

const isOn = (pathname: string, paths: string[]) => paths.some((p) => pathname === p || pathname.startsWith(`${p}/`))

export function AdminNav({ groups, rail, open, onClose }: { groups: NavGroup[]; rail: boolean; open: boolean; onClose: () => void }) {
  const { pathname } = useLocation()
  const panel = useRef<HTMLElement>(null)

  // A drawer that opens takes the keyboard focus, so Tab moves through the menu and Escape closes it.
  useEffect(() => {
    if (!open) return
    const nav = panel.current
    ;(nav?.querySelector<HTMLElement>('[aria-current="page"]') ?? nav?.querySelector<HTMLElement>('a'))?.focus()
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    document.addEventListener('keydown', onKey)
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.removeEventListener('keydown', onKey)
      document.body.style.overflow = overflow
    }
  }, [open, onClose])

  return (
    <>
      <nav ref={panel} id="adm-nav" className={`adm-nav${rail ? ' is-rail' : ''}${open ? ' is-open' : ''}`} aria-label="ניווט ניהול">
        <div className="adm-nav__head">
          <Logo subtitle="ניהול" />
          <button type="button" className="adm-bell__btn" onClick={onClose} aria-label="סגירת התפריט">
            <Icon name="x" size={18} />
          </button>
        </div>
        {groups.map((group) => (
          <div key={group.title} className="adm-nav__group" role="group" aria-label={group.title}>
            <span className="adm-nav__title">{group.title}</span>
            {group.items.map((item) => {
              const count = item.badge ?? 0
              return (
                <Link
                  key={item.paths[0]}
                  to={item.to}
                  className="adm-nav__link"
                  aria-current={isOn(pathname, item.paths) ? 'page' : undefined}
                  aria-label={count > 0 ? item.badgeLabel : undefined}
                  title={rail && !open ? (count > 0 ? item.badgeLabel : item.label) : undefined}
                  onClick={onClose}
                >
                  <Icon name={item.icon} size={19} />
                  <span className="adm-nav__label">{item.label}</span>
                  {count > 0 && (
                    <span key={count} className="adm-top__badge adm-nav__badge">
                      {count > 99 ? '99+' : count}
                    </span>
                  )}
                </Link>
              )
            })}
          </div>
        ))}
      </nav>
      {open && <div className="adm-scrim" onClick={onClose} aria-hidden="true" />}
    </>
  )
}
