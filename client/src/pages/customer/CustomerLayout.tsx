import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router'
import { Avatar } from '../../components/Avatar'
import { BrandMark } from '../../components/BrandMark'
import { Icon, type IconName } from '../../components/Icon'
import { carUrl, SKY_URL, streetPeople, warmStreet } from '../../components/city/assets'
import { api, ApiError, errorMessage, setViewOnly, writesSeen } from '../../lib/api'
import { setTeamMode } from '../../lib/teamEdits'
import { DEFAULT_LOOK, minutesLabel, missionLabel } from '../../lib/game'
import { clearSaved, readSaved, writeSaved } from '../../lib/saved'
import type { CustomerSelf, GameSummary, Host, Look, MyPlan, TaskStatus, ViewAs, XpItem } from '../../lib/types'
import { focusPath, type CustomerContext } from './customerContext'
import { GameFeed, type Celebration } from './GameFeed'
import { HelpFab } from '../../components/help/HelpFab'
import { PortalTour } from '../../components/guide/PortalTour'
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

/** The big files of the 3D street that this browser already has (see the effect that loads them ahead). */
const STREET_FILES_KEY = 'yp:street-files'

type Start = { me: CustomerSelf; plan: MyPlan | null; look: Look; hosts: Host[]; game: GameSummary | null }

/** What the last visit of this sign-in saved (lib/saved.ts): the screen starts from it at once, and the fresh data
 * replaces it. Null on a first visit, in an admin's view as the customer, and after a change of build. */
function savedStart(): Start | null {
  const me = readSaved<{ customer: CustomerSelf }>('/auth/me')?.customer
  const plan = readSaved<{ plan: MyPlan | null }>('/me/plan')
  const look = readSaved<{ look: Look }>('/me/profile')?.look
  if (!me || me.mustChangePassword || !plan || !look) return null
  return { me, plan: plan.plan, look, hosts: readSaved<{ hosts: Host[] }>('/public/hosts')?.hosts ?? [], game: readSaved<{ game: GameSummary }>('/me/game')?.game ?? null }
}

/** The data that is already on the screen stays (the same object) when a new read brings the same data, so nothing
 * is drawn again (the 3D street would build the whole city again for a plan that did not change). */
function keep<T>(shown: T, fresh: T): T {
  if (shown === fresh) return shown
  try {
    return JSON.stringify(shown) === JSON.stringify(fresh) ? shown : fresh
  } catch {
    return fresh
  }
}

export function CustomerLayout() {
  const navigate = useNavigate()
  const location = useLocation()
  const [start] = useState(savedStart)
  const [me, setMe] = useState<CustomerSelf | null>(start?.me ?? null)
  const [view, setView] = useState<ViewAs | null>(null)
  const [plan, setPlan] = useState<MyPlan | null>(start?.plan ?? null)
  const [game, setGame] = useState<GameSummary | null>(start?.game ?? null)
  const [look, setLook] = useState<Look | null>(start?.look ?? null)
  const [hosts, setHosts] = useState<Host[]>(start?.hosts ?? [])
  // The server answered, and the data on the screen is this sign-in's own: from now on it is saved for the next visit.
  const [confirmed, setConfirmed] = useState(false)
  const saves = useRef(false)
  // The pages are built again when the data turns out to be another customer's (it never should).
  const [epoch, setEpoch] = useState(0)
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
    setGame((shown) => keep(shown, next))
  }, [])

  const refreshGame = useCallback(async () => {
    try {
      const sent = writesSeen()
      const res = await api<{ game: GameSummary }>('/me/game')
      applyGame(res.game)
      // Not when a change was sent meanwhile: this answer can be from before it.
      if (saves.current && writesSeen() === sent) writeSaved('/me/game', res)
    } catch {
      // The game summary is extra; the page works without it.
    }
  }, [applyGame])

  // `navigate` is a new function on every page (react-router without a data router): the effects below must not
  // run again because of it.
  const go = useRef(navigate)
  useEffect(() => {
    go.current = navigate
  })
  /** The session ended (401), or the customer must first choose a password (403). */
  const leave = useCallback((err: unknown): boolean => {
    if (!(err instanceof ApiError) || (err.status !== 401 && err.status !== 403)) return false
    clearSaved()
    go.current(err.status === 401 ? '/' : '/password', { replace: true })
    return true
  }, [])

  // The first load. With saved data from the last visit the screen is already up; this brings the fresh data.
  useEffect(() => {
    let cancelled = false
    const load = async (tries: number): Promise<void> => {
      const sent = writesSeen()
      try {
        const [meRes, planRes, profile, hostRes] = await Promise.all([
          api<{ customer: CustomerSelf; view?: ViewAs }>('/auth/me'),
          api<{ plan: MyPlan | null }>('/me/plan'),
          api<{ look: Look }>('/me/profile'),
          api<{ hosts: Host[] }>('/public/hosts').catch(() => null),
        ])
        if (cancelled) return
        // The customer changed something meanwhile (on a screen that started from saved data): read again.
        if (writesSeen() !== sent && tries < 2) return load(tries + 1)
        const viewing = Boolean(meRes.view)
        // Edit mode (a team member fills in for the customer): changes are allowed and marked by the server.
        setViewOnly(viewing && !meRes.view?.edit)
        setTeamMode(viewing)
        // Saved data of someone else on the screen (another customer, or under an admin's view): it goes, and the
        // pages start again from the data that came now. The labels of lib/saved.ts make this a thing that never
        // happens; this is the second lock.
        if (start && (viewing || start.me.id !== meRes.customer.id)) {
          if (!viewing) clearSaved()
          setGame(null)
          seen.current = null
          setEpoch((n) => n + 1)
        }
        setView(meRes.view ?? null)
        setMe((shown) => keep(shown, meRes.customer))
        setPlan((shown) => keep(shown, planRes.plan))
        setLook((shown) => keep(shown, profile.look))
        if (hostRes) setHosts((shown) => keep(shown, hostRes.hosts))
        if (!viewing) {
          saves.current = true
          setConfirmed(true)
          writeSaved('/auth/me', { customer: meRes.customer })
          writeSaved('/me/plan', { plan: planRes.plan })
          writeSaved('/me/profile', { look: profile.look })
          if (hostRes) writeSaved('/public/hosts', { hosts: hostRes.hosts })
        }
        void refreshGame()
      } catch (err) {
        if (cancelled || leave(err)) return
        setError(errorMessage(err))
      }
    }
    void load(0)
    return () => {
      cancelled = true
    }
  }, [start, refreshGame, leave])

  // On every change of page: is the session still this customer's, and did the plan move (a coach's answer, a task
  // that a page finished)? The character and the hosts do not change by themselves, so they are not read again.
  const shownPath = useRef(location.pathname)
  const meId = me?.id
  const viewing = Boolean(view)
  useEffect(() => {
    if (shownPath.current === location.pathname) return
    shownPath.current = location.pathname
    if (!meId) return
    let cancelled = false
    const sent = writesSeen()
    Promise.all([api<{ customer: CustomerSelf; view?: ViewAs }>('/auth/me'), api<{ plan: MyPlan | null }>('/me/plan')])
      .then(([meRes, planRes]) => {
        if (cancelled) return
        // Another customer, or an admin's view that started or ended: everything starts again.
        if (meRes.customer.id !== meId || Boolean(meRes.view) !== viewing) {
          clearSaved()
          window.location.reload()
          return
        }
        // A change that was sent meanwhile brings its own data; this answer can be from before it.
        if (writesSeen() !== sent) return
        setPlan((shown) => keep(shown, planRes.plan))
        if (saves.current) writeSaved('/me/plan', planRes)
      })
      .catch((err) => {
        if (!cancelled) leave(err)
      })
    void refreshGame()
    return () => {
      cancelled = true
    }
  }, [location.pathname, meId, viewing, refreshGame, leave])

  // What the pages change on the screen (a finished task, a new character, a new picture) is saved at once, so a
  // reload starts from it and not from the data before the change.
  useEffect(() => {
    if (confirmed && me) writeSaved('/auth/me', { customer: me })
  }, [confirmed, me])
  useEffect(() => {
    if (confirmed) writeSaved('/me/plan', { plan })
  }, [confirmed, plan])
  useEffect(() => {
    if (confirmed && look) writeSaved('/me/profile', { look })
  }, [confirmed, look])
  useEffect(() => {
    if (confirmed && game) writeSaved('/me/game', { game })
  }, [confirmed, game])

  // The 3D street is the home screen: its code and its big files start to load at once (at low priority), side by
  // side with the data. On another page they load a moment later, when the page has nothing else to do, so the
  // street is ready when the customer goes there: the code on every visit (it comes from the browser's cache), the
  // big files once per browser (they stay in its cache for a year).
  const streetPeopleKey = me && plan ? streetPeople(look ?? DEFAULT_LOOK, hosts, plan.level.position).join(' ') : ''
  const onMap = location.pathname === '/map'
  useEffect(() => {
    const people = streetPeopleKey ? streetPeopleKey.split(' ') : []
    if (onMap) {
      warmStreet(people)
      return
    }
    const warm = () => {
      void import('../../components/city/CityScene').catch(() => undefined)
      // Not on a connection where the customer asked to save data.
      if (!people.length || (navigator as { connection?: { saveData?: boolean } }).connection?.saveData) return
      // The car the customer drove on the last visit to the street (the map saves its place in the line of cars).
      let tier = 0
      try {
        tier = Number(localStorage.getItem('yp:car-tier')) || 0
      } catch {
        // Storage can be blocked: the first car.
      }
      const car = carUrl(tier)
      const files = [SKY_URL, car, ...people].join(' ')
      try {
        if (localStorage.getItem(STREET_FILES_KEY) === files) return
        localStorage.setItem(STREET_FILES_KEY, files)
      } catch {
        // Storage can be blocked: the files load again (from the browser's cache when they are there).
      }
      warmStreet(people, car)
    }
    const timer = window.setTimeout(() => {
      if (typeof window.requestIdleCallback === 'function') window.requestIdleCallback(warm, { timeout: 4000 })
      else warm()
    }, 2500)
    return () => window.clearTimeout(timer)
  }, [onMap, streetPeopleKey])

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
    saves.current = false
    setConfirmed(false)
    await api('/auth/logout', { method: 'POST' }).catch(() => undefined)
    clearSaved()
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
          <div key={`${epoch}:${location.pathname}`} className="cx-page">
            <Outlet
              context={
                { me, plan, updateTask, applyPlan, game, applyGame, refreshGame, celebrateTask, look, setLook, setMe, hosts } satisfies CustomerContext
              }
            />
          </div>
        )}
      </main>

      {!view && <HelpFab side="customer" />}
      {!view && me && <PortalTour me={me} plan={plan} />}
      {!view && <ComplaintFab side="customer" />}
      <GameFeed toasts={toasts} onToastDone={dropToast} celebration={celebration} onCelebrationDone={() => setCelebration(null)} look={look} plan={plan} />
    </div>
  )
}

/**
 * "Enter as the customer" (PDF task 31): the admin sees these screens exactly as the customer does, and may edit them.
 * The badge says so all the time, shows the minutes only near the end, and leads back to the customer card.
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
        <b>כניסה כלקוח</b>
        <small>
          {over
            ? 'הזמן נגמר'
            : [view.edit ? 'כל שינוי נשמר ומסומן' : 'קריאה בלבד', view.admin, minutes <= 30 ? `עוד ${minutes} דק׳` : ''].filter(Boolean).join(' · ')}
        </small>
      </span>
      <button type="button" className="cx-viewas__exit" onClick={() => void exit()} disabled={leaving} aria-label="יציאה מהכניסה כלקוח" title="יציאה מהכניסה כלקוח">
        {leaving ? <span className="spinner" /> : <Icon name="x" size={15} />}
        <span className="cx-viewas__exit-label">יציאה</span>
      </button>
    </div>
  )
}
