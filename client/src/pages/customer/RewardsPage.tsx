import { useEffect, useState, type CSSProperties } from 'react'
import { Icon } from '../../components/Icon'
import { api } from '../../lib/api'
import { formatShekels, LEAD_STATUS_LABEL, PRIZE_CATEGORY_LABEL } from '../../lib/game'
import type { MyLead, RewardState } from '../../lib/types'
import { useCustomer } from './customerContext'
import './rewards.css'

// Prizes: "bring a friend" (a personal link and the friends' status) and the prize pyramid.
// A prize opens from checked facts: friends that joined and paid, and revenue that the team verified (PDF task 65).
// The team approves a prize before it is given; the customer sees each decision here.

export function RewardsPage() {
  const { game, refreshGame } = useCustomer()
  const [leads, setLeads] = useState<MyLead[] | null>(null)
  const [code, setCode] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    api<{ code: string; leads: MyLead[] }>('/me/referrals')
      .then((res) => {
        setCode(res.code)
        setLeads(res.leads)
      })
      .catch(() => setLeads([]))
  }, [])

  // The customer opened the page: the team's new decisions are seen now, and the badge in the menu goes away.
  const news = game?.prizeNews ?? 0
  useEffect(() => {
    if (news === 0) return
    api('/me/rewards/seen', { method: 'POST' })
      .then(() => refreshGame())
      .catch(() => undefined)
  }, [news, refreshGame])

  if (!game) {
    return (
      <div className="page-loader">
        <span className="spinner" />
      </div>
    )
  }

  const link = code ? `${window.location.origin}/join/${code}` : ''
  const share = `היי! אני בתוכנית הליווי העסקי של ירין ואורן („סקיל אורגני”) וזה ממש עוזר לי. שווה לבדוק: ${link}`

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2000)
    } catch {
      // Clipboard access can be blocked; the link is visible to copy by hand.
    }
  }

  return (
    <div className="rewards-page">
      <header className="page-head">
        <span className="gta-eyebrow">חבר מביא חבר</span>
        <h1 className="gta-title">פרסים</h1>
        <p>מביאים חברים, מסיימים שלבים או מגיעים ליעד הכנסה, ופותחים פרסים אמיתיים.</p>
      </header>

      <section className="panel invite">
        <div className="invite__text">
          <h2 className="panel__title">
            <Icon name="users" size={20} /> הקישור האישי שלכם
          </h2>
          <p>כל חבר שמצטרף לליווי ומשלם דרך הקישור מקדם אתכם בפירמידת הפרסים.</p>
          <div className="invite__link">
            <code className="ltr">{link || '…'}</code>
            <button type="button" className="btn btn--sm" onClick={() => void copy()} disabled={!link}>
              <Icon name={copied ? 'check' : 'file'} size={15} /> {copied ? 'הועתק' : 'העתקה'}
            </button>
            <a className="btn btn--sm btn--whatsapp" href={`https://wa.me/?text=${encodeURIComponent(share)}`} target="_blank" rel="noreferrer">
              שליחה בוואטסאפ
            </a>
          </div>
        </div>
        <div className="invite__stats">
          <span>
            <b>{game.referrals.joined}</b> הצטרפו
          </span>
          <span>
            <b>{game.referrals.total}</b> נרשמו
          </span>
        </div>
        {leads && leads.length > 0 && (
          <ul className="invite__leads">
            {leads.map((lead) => (
              <li key={lead.id} className={`invite__lead invite__lead--${lead.status}`}>
                <span>{lead.name}</span>
                <b>{LEAD_STATUS_LABEL[lead.status]}</b>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section>
        <h2 className="section-title">פירמידת הפרסים</h2>
        {game.prizeRevenue.reported > game.prizeRevenue.verified && game.rewards.some((r) => r.usesRevenue && r.state === 'locked') && (
          <p className="rewards-note" role="note">
            <Icon name="clock" size={16} /> דיווחתם על חודש של {formatShekels(game.prizeRevenue.reported)}. פרסי הכנסה נפתחים אחרי שהצוות מאמת את הדוח
            {game.prizeRevenue.verified > 0 ? ` (מאומת עד עכשיו: ${formatShekels(game.prizeRevenue.verified)})` : ''}.
          </p>
        )}
        <Pyramid rewards={game.rewards} />
      </section>
    </div>
  )
}

function Pyramid({ rewards }: { rewards: RewardState[] }) {
  const tiers = [4, 3, 2, 1] as const
  return (
    <div className="pyramid">
      {tiers.map((tier) => (
        <div key={tier} className="pyramid__tier">
          {rewards
            .filter((r) => r.tier === tier)
            .map((r, i) => (
              <article
                key={r.key}
                className={`prize is-${r.state}${r.state === 'locked' || r.state === 'rejected' ? '' : ' is-unlocked'}`}
                style={{ '--p': `${Math.round(r.progress * 100)}%`, animationDelay: `${(4 - tier) * 90 + i * 60}ms` } as CSSProperties}
              >
                <span className="prize__icon">
                  <Icon name={r.state === 'locked' ? 'lock' : r.state === 'pending' ? 'clock' : r.state === 'rejected' ? 'x' : 'trophy'} size={21} />
                </span>
                <span className="prize__cat">{PRIZE_CATEGORY_LABEL[r.category]}</span>
                <h3>{r.title}</h3>
                {r.description && <p className="prize__desc">{r.description}</p>}
                <p>{r.conditions.join(r.match === 'all' ? ' וגם ' : ' או ')}</p>
                <span className="prize__bar">
                  <i />
                </span>
                <PrizeState prize={r} />
              </article>
            ))}
        </div>
      ))}
    </div>
  )
}

/** Where the prize is, in the customer's words. A rejected prize shows the team's reason. */
function PrizeState({ prize }: { prize: RewardState }) {
  switch (prize.state) {
    case 'locked':
      return <small>{Math.round(prize.progress * 100)}%</small>
    case 'pending':
      return <small className="prize__state prize__state--wait">הגעתם! ממתין לאישור הצוות</small>
    case 'approved':
      return prize.link ? (
        <a className="btn btn--sm prize__link" href={prize.link} target="_blank" rel="noreferrer">
          <Icon name="external" size={15} /> לפרס שלכם
        </a>
      ) : (
        <small className="prize__state prize__state--ok">אושר! נתאם איתכם את המסירה</small>
      )
    case 'delivered':
      return (
        <>
          <small className="prize__state prize__state--ok">נמסר לכם</small>
          {prize.link && (
            <a className="prize__again" href={prize.link} target="_blank" rel="noreferrer">
              לפתוח שוב
            </a>
          )}
        </>
      )
    case 'rejected':
      return <small className="prize__state prize__state--no">לא אושר{prize.reason ? `: ${prize.reason}` : ''}</small>
  }
}
