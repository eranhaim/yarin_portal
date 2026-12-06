import { NavLink } from 'react-router'
import { Icon, type IconName } from '../../../components/Icon'
import './business.css'

const TABS: { to: string; label: string; short: string; icon: IconName; end?: boolean }[] = [
  { to: '/business', label: 'מדד העסק', short: 'המדד', icon: 'chart', end: true },
  { to: '/business/money', label: 'טבלת הכספים', short: 'כספים', icon: 'wallet' },
  // The CRM tab ({ to: '/business/crm', label: 'לקוחות ופניות', short: 'לקוחות', icon: 'users' }) comes back with the CRM page.
]

/** The screens of the business: the metric and the finance table (the CRM comes next). */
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
