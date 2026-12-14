import { NavLink } from 'react-router'
import { Icon, type IconName } from '../../../components/Icon'
import './business.css'

const TABS: { to: string; label: string; short: string; icon: IconName; end?: boolean }[] = [
  { to: '/business', label: 'מדד העסק', short: 'המדד', icon: 'chart', end: true },
  { to: '/business/crm', label: 'CRM ומכירות', short: 'מכירות', icon: 'users' },
  // Yarin, 10 Dec (items 3 and 4): the avatar with its research and sales calls, in one place.
  { to: '/business/research', label: 'אווטאר ומחקר', short: 'אווטאר', icon: 'mic' },
  { to: '/business/money', label: 'כספים', short: 'כספים', icon: 'wallet' },
  { to: '/business/content', label: 'ניהול תוכן', short: 'תוכן', icon: 'calendar' },
  // Yarin, 7 Dec: the boost analysis, in place of the Google Sheet.
  { to: '/business/boosts', label: 'בוסטים', short: 'בוסטים', icon: 'megaphone' },
  // The same page as /learning/docs (PDF task 13), so it is also in the "העסק שלי" tools.
  { to: '/business/docs', label: 'מסמכי העסק', short: 'מסמכים', icon: 'file' },
]

/** The screens of the business: the metric, then the tools in the order of the plan's "העסק שלי" hub. */
export function BusinessTabs() {
  return (
    <nav className="biz-tabs" aria-label="העסק">
      {TABS.map((tab) => (
        <NavLink key={tab.to} to={tab.to} end={tab.end} className={({ isActive }) => `biz-tabs__tab${isActive ? ' is-active' : ''}`}>
          <Icon name={tab.icon} size={17} />
          <span className="biz-tabs__long">{tab.label}</span>
          <span className="biz-tabs__short">{tab.short}</span>
        </NavLink>
      ))}
    </nav>
  )
}
