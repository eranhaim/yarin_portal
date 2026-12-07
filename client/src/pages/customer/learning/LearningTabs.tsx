import { NavLink } from 'react-router'
import { Icon, type IconName } from '../../../components/Icon'
import './learning.css'

// The learning area has three screens: the progress (PDF task 10), the personal notebook (task 14) and the documents
// of the business (task 13). They are tabs here, so the bottom navigation keeps its seven items.
const TABS: { to: string; label: string; short: string; icon: IconName; end?: boolean }[] = [
  { to: '/learning', label: 'ההתקדמות שלי', short: 'התקדמות', icon: 'trendUp', end: true },
  { to: '/learning/notebook', label: 'המחברת שלי', short: 'מחברת', icon: 'edit' },
  { to: '/learning/docs', label: 'מסמכי העסק', short: 'מסמכים', icon: 'file' },
]

export function LearningTabs() {
  return (
    <nav className="learn-tabs" aria-label="הלמידה">
      {TABS.map((tab) => (
        <NavLink key={tab.to} to={tab.to} end={tab.end} className={({ isActive }) => `learn-tabs__tab${isActive ? ' is-active' : ''}`}>
          <Icon name={tab.icon} size={17} />
          <span className="learn-tabs__long">{tab.label}</span>
          <span className="learn-tabs__short">{tab.short}</span>
        </NavLink>
      ))}
    </nav>
  )
}
