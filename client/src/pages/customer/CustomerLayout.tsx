import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router'
import { Avatar } from '../../components/Avatar'
import { BrandMark } from '../../components/BrandMark'
import { Icon, type IconName } from '../../components/Icon'
import { api, ApiError, errorMessage, setViewOnly } from '../../lib/api'
import { minutesLabel, missionLabel } from '../../lib/game'
import type { CustomerSelf, GameSummary, Host, Look, MyPlan, TaskStatus, ViewAs, XpItem } from '../../lib/types'
import { focusPath, type CustomerContext } from './customerContext'
import { GameFeed, type Celebration } from './GameFeed'
import { HelpFab } from '../../components/help/HelpFab'
import { ComplaintFab } from '../../components/complaints/ComplaintFab'
import './customer.css'

const NAV: { to: string; label: string; icon: IconName }[] = [
  { to: '/map', label: 'עכשיו', icon: 'map' },
  { to: '/learning', label: 'הלמידה', icon: 'star' },
  { to: '/business', label: 'העסק', icon: 'chart' },
  { to: '/coach', label: 'מאמנים', icon: 'users' },
  { to: '/community', label: 'קהילה', icon: 'chat' },
  { to: '/league', label: 'ליגה', icon: 'medal' },
  { to: '/rewards', label: 'פרסים', icon: 'trophy' },
  { to: '/library', label: 'ספרייה', icon: 'video' },
]

export function CustomerLayout() {
  const navigate = useNavigate()
  const location = useLocation()
  const [me, setMe] = useState<CustomerSelf | null>(null)
  const [view, setView] = useState<ViewAs | null>(null)
  const [plan, setPlan] = useState<MyPlan | null>(null)
  const [game, setGame] = useState<GameSummary | null>(null)
  const [look, setLook] = useState<Look | null>(null)
  const [hosts, setHosts] = useState<Host[]>([])
  const [error, setError] = useState<string | null>(null)
  const [toasts, setToasts] = useState<XpItem[]>([])
  const [celebration, setCelebration] = useState<Celebration | null>(null)
  // Points the player has already seen (by item id) and the last known level and rank.
  // A better result on a retry updates the same item, so a toast shows only the added points.
  const seen = useRef<{ points: Map<string, number>; level: number; rank: number } | null>(null)

  const applyGame = useCallback((next: GameSummary) => {
    const known = seen.current
    if (known) {
      const fresh = next.recent
        // Toast ids must be unique even when the same item improves twice in a row.
        .map((e) => ({ ...e, id: `${e.id}:${e.points}`, points: e.points - (known.points.get(e.id) ?? 0) }))
        .filter((e) => e.points > 0)
      if (fresh.length) setToasts((list) => [...list, ...fresh.slice(0, 3).reverse()])
      // Learning and business are celebrated apart. A finished mission has its own screen.
      const event: Celebration | null =
        next.level > known.level ? { kind: 'level', level: next.level } : next.business.rank.index > known.rank ? { kind: 'rank', label: next.business.rank.label } : null
      if (event) setCelebration((current) => current ?? event)
    }
    const points = new Map(known?.points)
    for (const e of next.recent) points.set(e.id, e.points)
    seen.current = { points, level: next.level, rank: next.business.rank.index }
    setGame(next)
  }, [])

  const refreshGame = useCallback(async () => {
    try {
      const res = await api<{ game: GameSummary }>('/me/game')
      applyGame(res.game)
    } catch {
      // The game summary is extra; the page works without it.
    }
  }, [applyGame])

  useEffect(() => {
    let cancelled = false
    Promise.all([
      api<{ customer: CustomerSelf; view?: ViewAs }>('/auth/me'),
      api<{ plan: MyPlan | null }>('/me/plan'),
      api<{ look: Look }>('/me/profile'),
      api<{ hosts: Host[] }>('/public/hosts').catch(() => ({ hosts: [] })),
    ])
      .then(([meRes, planRes, profile, hostRes]) => {
        if (cancelled) return
        setViewOnly(Boolean(meRes.view))
        setView(meRes.view ?? null)
        setMe(meRes.customer)
        setPlan(planRes.plan)
        setLook(profile.look)
        setHosts(hostRes.hosts)
        void refreshGame()
      })
      .catch((err) => {
        if (cancelled) return
        if (err instanceof ApiError && err.status === 401) navigate('/', { replace: true })
        // A temporary password: first the customer chooses their own.
        else if (err instanceof ApiError && err.status === 403) navigate('/password', { replace: true })
        else setError(errorMessage(err))
      })
    return () => {
      cancelled = true
    }
  }, [navigate, refreshGame])

  const updateTask = useCallback(
    async (taskId: string, status: Exclude<TaskStatus, 'not_started'>) => {
      const res = await api<{ plan: MyPlan }>(`/me/tasks/${taskId}`, { method: 'PATCH', body: { status } })
      setPlan(res.plan)
      void refreshGame()
    },
    [refreshGame],
  )

  // A customer with several plans switches here. Every page loads again, on the map of the new plan.
  const [switching, setSwitching] = useState(false)
  const switchPlan = async (planId: string) => {
    if (!plan || planId === plan.id) return
    setSwitching(true)
    try {
      await api(`/me/plan/active`, { method: 'PUT', body: { planId } })
      window.location.assign('/map')
    } catch (err) {
      setSwitching(false)
      setError(errorMessage(err))
    }
  }

  const applyPlan = useCallback(
    (next: MyPlan | null) => {
      setPlan(next)
      void refreshGame()
    },
    [refreshGame],
  )

  // The community badge: messages of others in the plan's rooms that the customer did not see yet.
  const [chatUnread, setChatUnread] = useState(0)
  const hasPlan = Boolean(plan)
  const inCommunity = location.pathname === '/community'
  // In the community everything gets read, so the count from before must not come back on the way out.
  const [wasInCommunity, setWasInCommunity] = useState(inCommunity)
  if (wasInCommunity !== inCommunity) {
    setWasInCommunity(inCommunity)
    if (inCommunity) setChatUnread(0)
  }
  const communityBadge = hasPlan && !inCommunity ? chatUnread : 0
  useEffect(() => {
    if (!hasPlan || inCommunity) return
    const load = () => {
      if (document.visibilityState !== 'visible') return
      api<{ unread: number }>('/me/chat/unread')
        .then((res) => setChatUnread(res.unread))
        .catch(() => undefined)
    }
    load()
    const timer = setInterval(load, 90_000)
    document.addEventListener('visibilitychange', load)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', load)
    }
  }, [hasPlan, inCommunity, location.pathname])

  const celebrateTask = useCallback((taskId: string) => setCelebration({ kind: 'task', taskId }), [])
  const dropToast = useCallback((id: string) => setToasts((list) => list.filter((t) => t.id !== id)), [])

  const logout = async () => {
    await api('/auth/logout', { method: 'POST' }).catch(() => undefined)
    navigate('/', { replace: true })
  }

  const fullBleed = location.pathname === '/map'
  const focus = plan?.focus
  // The bar points to the one thing to do now; on the mission itself (and in the diagnosis) it would be noise.
  // In the community the conversation needs the whole height.
  const showFocus = Boolean(plan && focus && focus.kind !== 'finished' && !fullBleed && !inCommunity && location.pathname !== focusPath(plan))

  return (
    <div className={`cx${fullBleed ? ' cx--full' : ''}${inCommunity ? ' cx--chat' : ''}${view ? ' cx--view' : ''}`}>
      <header className="cx-top">
        <div className="cx-top__inner">
          <NavLink to="/map" className="cx-top__logo" aria-label="לעמוד הבית">
            <BrandMark className="cx-top__mark" />
            <span className="cx-top__brand">
              סקיל אורגני
              <small>פלטפורמה לליווי עסקי</small>
            </span>
          </NavLink>
          <nav className="cx-top__nav" aria-label="ניווט ראשי">
            {NAV.filter((item) => item.to !== '/league' || (plan && plan.league === true)).map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                // A player's card belongs to the league.
                className={({ isActive }) => `cx-top__link${isActive || (item.to === '/league' && location.pathname.startsWith('/players/')) ? ' active' : ''}`}
              >
                <Icon name={item.icon} size={18} />
                <span>{item.label}</span>
                {item.to === '/community' && communityBadge > 0 && (
                  <b className="cx-top__badge" aria-label={`${communityBadge} הודעות חדשות`}>
                    {communityBadge > 99 ? '99+' : communityBadge}
                  </b>
                )}
                {item.to === '/rewards' && (game?.prizeNews ?? 0) > 0 && (
                  <b className="cx-top__badge" aria-label="עדכון חדש על הפרסים">
                    {game!.prizeNews}
                  </b>
                )}
              </NavLink>
            ))}
          </nav>
          {me && (
            <div className="cx-top__user">
              {plan && plan.plans.length > 1 && (
                <select
                  className="cx-plan-switch"
                  value={plan.id}
                  onChange={(e) => void switchPlan(e.target.value)}
                  disabled={Boolean(view) || switching}
                  aria-label="התוכנית שאני עובד עליה"
                  title={view ? 'במצב צפייה אי אפשר להחליף תוכנית' : 'מעבר בין התוכניות שלי'}
                >
                  {plan.plans.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.title}
                    </option>
                  ))}
                </select>
              )}
              {game && plan && (
                <>
                  <NavLink to="/learning" className="cx-meter cx-meter--learn" title="התקדמות בלמידה">
                    <Icon name="star" size={16} />
                    <span className="cx-meter__text">
                      <small>למידה</small>
                      <b>
                        {plan.summary.completed}/{plan.summary.total}
                      </b>
                    </span>
                  </NavLink>
                  <NavLink to="/business" className="cx-meter cx-meter--biz" title="תוצאות העסק">
                    <Icon name="chart" size={16} />
                    <span className="cx-meter__text">
                      <small>עסק</small>
                      <b>{game.business.latest ? game.business.rank.label : '—'}</b>
                    </span>
                  </NavLink>
                </>
              )}
              <NavLink to="/character" aria-label="הדמות שלי" title="הדמות שלי">
                <Avatar name={me.name} url={me.avatarUrl} size={34} />
              </NavLink>
              {view ? (
                <ViewAsBadge view={view} customerId={me.id} />
              ) : (
                <button type="button" className="icon-btn" onClick={logout} aria-label="התנתקות" title="התנתקות">
                  <Icon name="logout" size={18} />
                </button>
              )}
            </div>
          )}
        </div>
      </header>

      {showFocus && plan && focus && (
        <div className="focus-bar">
          <div className="focus-bar__inner">
            <span className="focus-bar__dot" aria-hidden="true" />
            <span className="focus-bar__text">
              עכשיו: <b>{missionLabel(focus.title, 1).label}</b> · {focus.cta} ({minutesLabel(focus.minutes)})
            </span>
            <Link to={focusPath(plan)} className="btn btn--game btn--sm">
              ממשיכים
            </Link>
          </div>
        </div>
      )}

      <main className="cx-main">
        {error ? (
          <div className="cx-empty">
            <Icon name="alert" size={36} />
            <h2>משהו השתבש</h2>
            <p>{error}</p>
            <button type="button" className="btn btn--game" onClick={() => window.location.reload()}>
              נסו שוב
            </button>
          </div>
        ) : !me ? (
          <div className="page-loader">
            <span className="spinner" />
          </div>
        ) : (
          // A new key per page replays the page entrance animation.
          <div key={location.pathname} className="cx-page">
            <Outlet
              context={
                { me, plan, updateTask, applyPlan, game, applyGame, refreshGame, celebrateTask, look, setLook, setMe, hosts } satisfies CustomerContext
              }
            />
          </div>
        )}
      </main>

      {!view && <HelpFab side="customer" />}
      {!view && <ComplaintFab side="customer" />}
      <GameFeed toasts={toasts} onToastDone={dropToast} celebration={celebration} onCelebrationDone={() => setCelebration(null)} look={look} plan={plan} />
    </div>
  )
}

/**
 * "View as the customer" (PDF task 31): the admin sees these screens exactly as the customer does, read-only.
 * The badge says so all the time, counts down the 30 minutes, and leads back to the customer card.
 */
function ViewAsBadge({ view, customerId }: { view: ViewAs; customerId: string }) {
  const [now, setNow] = useState(() => Date.now())
  const [leaving, setLeaving] = useState(false)
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 20_000)
    return () => clearInterval(timer)
  }, [])
  const minutes = Math.ceil((new Date(view.until).getTime() - now) / 60_000)
  const over = minutes <= 0

  const exit = async () => {
    setLeaving(true)
    await api('/auth/view/exit', { method: 'POST' }).catch(() => undefined)
    setViewOnly(false)
    // A tab that the customer card opened closes; otherwise this tab goes back to the card.
    window.close()
    window.location.assign(`/admin/customers/${customerId}`)
  }

  return (
    <div className={`cx-viewas${over ? ' is-over' : ''}`} role="status">
      <Icon name="eye" size={17} />
      <span className="cx-viewas__text">
        <b>צפייה כלקוח</b>
        <small>{over ? 'זמן הצפייה נגמר' : `קריאה בלבד · ${view.admin ? `${view.admin} · ` : ''}עוד ${minutes} דק׳`}</small>
      </span>
      <button type="button" className="cx-viewas__exit" onClick={() => void exit()} disabled={leaving} aria-label="יציאה מהצפייה כלקוח" title="יציאה מהצפייה כלקוח">
        {leaving ? <span className="spinner" /> : <Icon name="x" size={15} />}
        <span className="cx-viewas__exit-label">יציאה</span>
      </button>
    </div>
  )
}
