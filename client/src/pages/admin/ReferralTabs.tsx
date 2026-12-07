import { NavLink } from 'react-router'

/** The two pages of "bring a friend": the friends and the funnel, and the prizes that the team approves. */
export function ReferralTabs({ prizes }: { prizes: number }) {
  return (
    <nav className="adm-tabs" aria-label="חבר מביא חבר">
      <NavLink to="/admin/leads" className="adm-tab">
        חברים ומשפך
      </NavLink>
      <NavLink to="/admin/rewards" className="adm-tab">
        פרסים {prizes > 0 && <span className="adm-tab__count">{prizes}</span>}
      </NavLink>
    </nav>
  )
}
