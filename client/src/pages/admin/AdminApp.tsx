import { useCallback, useEffect, useState, useSyncExternalStore, type FormEvent } from 'react'
import { Navigate, NavLink, Route, Routes } from 'react-router'
import { Icon } from '../../components/Icon'
import { Logo } from '../../components/Logo'
import { ADMIN_UNAUTHORIZED, api, errorMessage } from '../../lib/api'
import type { AdminIdentity, AdminStatus } from '../../lib/types'
import { ActionLogPage } from './ActionLogPage'
import { AdiPage } from './AdiPage'
import { AdminCommunityPage } from './AdminCommunityPage'
import { AdminNav, DRAWER_QUERY, type NavGroup } from './AdminNav'
import { AdminsPage } from './AdminsPage'
import { WhatsAppPage } from './WhatsAppPage'
import { BrainPage } from './BrainPage'
import { LessonPage } from './lessons/LessonPage'
import { LessonsCenterPage } from './lessons/LessonsCenterPage'
import { AlertsBell } from './AlertsBell'
import { BroadcastFab } from './BroadcastFab'
import { HelpFab } from '../../components/help/HelpFab'
import { CalendarPage } from './CalendarPage'
import { ComplaintsPage } from './ComplaintsPage'
import { ComplaintFab } from '../../components/complaints/ComplaintFab'
import { ControlPage } from './ControlPage'
import { ServicePage } from './ServicePage'
import { CustomerDetailPage } from './CustomerDetailPage'
import { CustomersPage } from './CustomersPage'
import { FollowPage } from './FollowPage'
import { HostsPage } from './HostsPage'
import { InboxContext, useInboxPolling } from './inbox'
import { InboxPage } from './InboxPage'
import { LabPage } from './LabPage'
import { MethodsPage } from './MethodsPage'
import { LeadsPage } from './LeadsPage'
import { LeagueAdminPage } from './LeagueAdminPage'
import { MeetingPrepPage } from './MeetingPrepPage'
import { PlanEditorPage } from './PlanEditorPage'
import { PlansPage } from './PlansPage'
import { PrivacyPage } from './PrivacyPage'
import { ModelingUsagePage } from './ModelingUsagePage'
import { ResearchGuidePage } from './ResearchGuidePage'
import { QualityPage } from './QualityPage'
import { RewardsAdminPage } from './RewardsAdminPage'
import { ReviewStylePage } from './ReviewStylePage'
import { TaskTemplatesPage } from './TaskTemplatesPage'
import { WorksPage } from './WorksPage'
import { ReviewCenterPage } from './review/ReviewCenterPage'
import { CarsPage } from './cars/CarsPage'
import './admin.css'

/** undefined = still checking; null = signed out. */
type Session = AdminIdentity | null | undefined

/** The admin's choice for the side menu on this device: '1' = folded to icons. */
const RAIL_KEY = 'adm-nav-rail'

const watchDrawerQuery = (onChange: () => void) => {
  const query = window.matchMedia(DRAWER_QUERY)
  query.addEventListener('change', onChange)
  return () => query.removeEventListener('change', onChange)
}

export function AdminApp() {
  const [me, setMe] = useState<Session>(undefined)

  const loadMe = () =>
    api<{ admin: AdminIdentity }>('/admin/me')
      .then((res) => setMe(res.admin))
      .catch(() => setMe(null))

  useEffect(() => {
    void loadMe()
    const onUnauthorized = () => setMe(null)
    window.addEventListener(ADMIN_UNAUTHORIZED, onUnauthorized)
    return () => window.removeEventListener(ADMIN_UNAUTHORIZED, onUnauthorized)
  }, [])

  if (me === undefined) {
    return (
      <div className="adm page-loader">
        <span className="spinner" />
      </div>
    )
  }
  if (me === null) return <AdminLogin onLogin={() => void loadMe()} />
  return <AdminShell me={me} onLogout={() => setMe(null)} />
}

function AdminLogin({ onLogin }: { onLogin: () => void }) {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [show, setShow] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await api('/admin/login', { body: { email, password } })
      onLogin()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="adm-login">
      <form className="adm-login__card" onSubmit={submit}>
        <span className="adm-login__lock">
          <Icon name="lock" size={26} />
        </span>
        <Logo subtitle="ניהול" />
        <p className="adm-login__sub">היכנסו עם האימייל והסיסמה של חשבון המנהל שלכם.</p>
        {error && (
          <div className="alert alert--error" role="alert">
            <Icon name="alert" size={18} /> {error}
          </div>
        )}
        <label className="field">
          <span className="field__label">אימייל</span>
          <input
            className="input"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            autoComplete="username"
            placeholder="you@business.com"
            autoFocus
          />
          <span className="field__hint">כניסה עם הסיסמה הראשית של השרת? השאירו את האימייל ריק.</span>
        </label>
        <label className="field">
          <span className="field__label">סיסמה</span>
          <span className="input-group">
            <input
              className="input"
              type={show ? 'text' : 'password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="current-password"
              required
            />
            <button
              type="button"
              className="icon-btn input-group__addon"
              onClick={() => setShow((v) => !v)}
              aria-label={show ? 'הסתרת הסיסמה' : 'הצגת הסיסמה'}
            >
              <Icon name={show ? 'eyeOff' : 'eye'} size={18} />
            </button>
          </span>
        </label>
        <button type="submit" className="btn btn--primary btn--lg btn--block" disabled={busy || !password}>
          {busy && <span className="spinner" />} כניסה לניהול
        </button>
      </form>
    </div>
  )
}

function AdminShell({ me, onLogout }: { me: AdminIdentity; onLogout: () => void }) {
  const [status, setStatus] = useState<AdminStatus | null>(null)
  const inbox = useInboxPolling()
  const unread = inbox.summary.unread + inbox.works.open + inbox.works.follow
  const [refs, setRefs] = useState({ leads: 0, prizes: 0 })
  const refTotal = refs.leads + refs.prizes
  const [chatUnread, setChatUnread] = useState<Record<string, number>>({})
  const chatTotal = Object.values(chatUnread).reduce((sum, n) => sum + n, 0)
  const [drafts, setDrafts] = useState(0)
  const [complaints, setComplaints] = useState(0)
  const [leagueReports, setLeagueReports] = useState(0)

  // Automatic messages that wait for Yarin or Oran (PDF task 67): the badge on "הרשאות".
  const loadDrafts = useCallback(() => {
    if (document.visibilityState !== 'visible') return
    api<{ pending: number }>('/admin/privacy/pending')
      .then((res) => setDrafts(res.pending))
      .catch(() => undefined)
    // Problem reports from the "תקלה" tab that nobody closed yet: the badge on "תקלות".
    api<{ waiting: number }>('/admin/complaints/count')
      .then((res) => setComplaints(res.waiting))
      .catch(() => undefined)
    // Reports on league profiles that the team did not handle yet: the badge on "ליגה".
    api<{ waiting: number }>('/admin/league/reports/count')
      .then((res) => setLeagueReports(res.waiting))
      .catch(() => undefined)
  }, [])

  useEffect(() => {
    loadDrafts()
    const timer = setInterval(loadDrafts, 60_000)
    document.addEventListener('visibilitychange', loadDrafts)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', loadDrafts)
    }
  }, [loadDrafts])

  const loadChat = useCallback(() => {
    if (document.visibilityState !== 'visible') return
    api<{ plans: Record<string, number> }>('/admin/chat/unread')
      .then((res) => setChatUnread(res.plans))
      .catch(() => undefined)
  }, [])

  useEffect(() => {
    loadChat()
    // Customers write in the communities all day; a look every minute is enough for the badge.
    const timer = setInterval(loadChat, 60_000)
    document.addEventListener('visibilitychange', loadChat)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', loadChat)
    }
  }, [loadChat])

  const loadLeads = useCallback(() => {
    api<{ new: number; prizes: number }>('/admin/leads/summary')
      .then((res) => setRefs({ leads: res.new, prizes: res.prizes }))
      .catch(() => undefined)
  }, [])

  useEffect(() => {
    api<AdminStatus>('/admin/status')
      .then(setStatus)
      .catch(() => undefined)
    loadLeads()
    // New friends arrive from the public invite page; check now and then.
    const timer = setInterval(loadLeads, 120_000)
    return () => clearInterval(timer)
  }, [loadLeads])

  const logout = async () => {
    await api('/admin/logout', { method: 'POST' }).catch(() => undefined)
    onLogout()
  }

  // The menu: a side bar on a computer (the admin can fold it to icons; the choice stays on this device),
  // and a drawer on a phone or a tablet that closes after a page is picked.
  const narrow = useSyncExternalStore(watchDrawerQuery, () => window.matchMedia(DRAWER_QUERY).matches)
  const [drawer, setDrawer] = useState(false)
  const [rail, setRail] = useState(() => {
    const saved = localStorage.getItem(RAIL_KEY)
    return saved === null ? window.innerWidth < 1360 : saved === '1'
  })
  const closeDrawer = useCallback(() => setDrawer(false), [])
  const toggleMenu = () => {
    if (narrow) return setDrawer(!drawer)
    setRail((v) => {
      localStorage.setItem(RAIL_KEY, v ? '0' : '1')
      return !v
    })
  }

  const worksTo = inbox.works.open > 0 ? '/admin/works' : inbox.works.follow > 0 ? '/admin/follow' : inbox.summary.unread > 0 ? '/admin/inbox' : '/admin/works'
  const groups: NavGroup[] = [
    {
      title: 'יום העבודה',
      items: [
        { to: '/admin/control', paths: ['/admin/control'], label: 'מרכז שליטה', icon: 'gauge' },
        { to: '/admin/service', paths: ['/admin/service'], label: 'שירות וביצועים', icon: 'heart' },
        { to: '/admin/customers', paths: ['/admin/customers'], label: 'לקוחות', icon: 'users' },
        { to: worksTo, paths: ['/admin/works', '/admin/follow', '/admin/inbox', '/admin/review-style'], label: 'עבודות', icon: 'inbox', badge: unread, badgeLabel: `עבודות, ${unread} חדשות` },
        { to: '/admin/calendar', paths: ['/admin/calendar'], label: 'יומן', icon: 'calendar' },
        { to: '/admin/community', paths: ['/admin/community'], label: 'קהילה', icon: 'chat', badge: chatTotal, badgeLabel: `קהילה, ${chatTotal} הודעות חדשות` },
        { to: '/admin/league', paths: ['/admin/league'], label: 'ליגה', icon: 'medal', badge: leagueReports, badgeLabel: `ליגה, ${leagueReports} פרופילים עם דיווח` },
      ],
    },
    {
      title: 'עדי והודעות',
      items: [
        { to: '/admin/adi', paths: ['/admin/adi'], label: 'עדי', icon: 'sparkles' },
        { to: '/admin/whatsapp', paths: ['/admin/whatsapp'], label: 'וואטסאפ', icon: 'phone' },
        {
          to: refs.leads === 0 && refs.prizes > 0 ? '/admin/rewards' : '/admin/leads',
          paths: ['/admin/leads', '/admin/rewards'],
          label: 'חבר מביא חבר',
          icon: 'star',
          badge: refTotal,
          badgeLabel: `חבר מביא חבר ופרסים, ${refTotal} מחכים`,
        },
      ],
    },
    {
      title: 'תוכן ולמידה',
      items: [
        { to: '/admin/plans', paths: ['/admin/plans'], label: 'תוכניות', icon: 'layers' },
        { to: '/admin/lessons', paths: ['/admin/lessons'], label: 'חומרי השיעורים', icon: 'list' },
        { to: '/admin/task-templates', paths: ['/admin/task-templates'], label: 'תבניות משימות P1', icon: 'check' },
        { to: '/admin/brain', paths: ['/admin/brain'], label: 'המוח', icon: 'brain' },
        { to: '/admin/lab', paths: ['/admin/lab'], label: 'מאמנים', icon: 'shield' },
        { to: '/admin/methods', paths: ['/admin/methods'], label: 'ספריית השיטות', icon: 'cards' },
        { to: '/admin/hosts', paths: ['/admin/hosts'], label: 'דמויות', icon: 'sparkles' },
        { to: '/admin/research', paths: ['/admin/research'], label: 'אווטאר ומחקר', icon: 'mic' },
      ],
    },
    {
      title: 'מערכת',
      items: [
        { to: '/admin/quality', paths: ['/admin/quality'], label: 'מדדים', icon: 'chart' },
        { to: '/admin/modeling-usage', paths: ['/admin/modeling-usage'], label: 'עלויות מידול תוכן', icon: 'wallet' },
        { to: '/admin/log', paths: ['/admin/log'], label: 'יומן פעולות', icon: 'list' },
        { to: '/admin/complaints', paths: ['/admin/complaints'], label: 'משוב ותקלות', icon: 'flag', badge: complaints, badgeLabel: `משוב ותקלות, ${complaints} ממתינים לכם` },
        { to: '/admin/privacy', paths: ['/admin/privacy'], label: 'הרשאות ופרטיות', icon: 'lock', badge: drafts, badgeLabel: `הרשאות ופרטיות, ${drafts} הודעות מחכות לאישור` },
        { to: '/admin/cars', paths: ['/admin/cars'], label: 'מכוניות', icon: 'car' },
        { to: '/admin/admins', paths: ['/admin/admins'], label: 'מנהלים', icon: 'briefcase' },
      ],
    },
  ]
  const waiting = unread + chatTotal + refTotal + drafts + complaints + leagueReports

  return (
    <div className="adm">
      <header className="adm-top">
        <div className="adm-top__inner">
          <button
            type="button"
            className="adm-bell__btn adm-top__menu"
            onClick={toggleMenu}
            aria-controls="adm-nav"
            aria-expanded={narrow ? drawer : !rail}
            aria-label={narrow ? (drawer ? 'סגירת התפריט' : 'פתיחת התפריט') : rail ? 'הרחבת התפריט' : 'כיווץ התפריט'}
            title={narrow ? 'תפריט' : rail ? 'הרחבת התפריט' : 'כיווץ התפריט'}
          >
            <Icon name="menu" size={20} />
            {narrow && !drawer && waiting > 0 && <span className="adm-top__menu-dot" aria-hidden="true" />}
          </button>
          <NavLink to="/admin/control" className="adm-top__logo">
            <Logo subtitle="ניהול" />
          </NavLink>
          <span className="adm-top__spacer" />
          <AlertsBell chat={chatTotal} leads={refs.leads} prizes={refs.prizes} />
          <span className="adm-top__me" title={me.email ?? undefined}>
            {me.name}
          </span>
          <button type="button" className="btn btn--ghost btn--sm" onClick={logout}>
            <Icon name="logout" size={16} /> התנתקות
          </button>
        </div>
        <div className="adm-stripes" aria-hidden="true">
          {Array.from({ length: 8 }, (_, i) => (
            <i key={i} style={{ background: `var(--g${i + 1})` }} />
          ))}
        </div>
      </header>
      {status && !status.ai.ok && (
        <div className="adm-alert" role="alert">
          <Icon name="alert" size={18} />
          <span>
            <strong>{status.ai.reason === 'credit' ? 'נגמר הקרדיט ב-Anthropic.' : status.ai.reason === 'key' ? 'המפתח של Anthropic לא עובד.' : 'הבינה המלאכותית לא מחוברת.'}</strong> המאמנים והבוחן מושהים, ועבודות של
            לקוחות מגיעות אליכם לבדיקה.{' '}
            {status.ai.reason === 'credit' && (
              <>
                אחרי טעינה ב-
                <a href="https://console.anthropic.com/settings/billing" target="_blank" rel="noreferrer">
                  console.anthropic.com
                </a>{' '}
                הכול חוזר לבד תוך כמה דקות.
              </>
            )}
          </span>
        </div>
      )}
      <div className="adm-body">
      <AdminNav groups={groups} rail={rail && !narrow} open={narrow && drawer} onClose={closeDrawer} />
      <main className="adm-main">
        <InboxContext.Provider value={inbox}>
          <Routes>
            <Route index element={<Navigate to="control" replace />} />
            <Route path="control" element={<ControlPage me={me} />} />
            <Route path="service" element={<ServicePage />} />
            <Route path="customers" element={<CustomersPage />} />
            <Route path="customers/:id" element={<CustomerDetailPage />} />
            <Route path="customers/:id/prep" element={<MeetingPrepPage />} />
            <Route path="calendar" element={<CalendarPage />} />
            <Route path="plans" element={<PlansPage />} />
            <Route path="plans/:id" element={<PlanEditorPage />} />
            <Route path="works" element={<WorksPage />} />
            <Route path="works/:id/review" element={<ReviewCenterPage />} />
            <Route path="follow" element={<FollowPage />} />
            <Route path="review-style" element={<ReviewStylePage />} />
            <Route path="task-templates" element={<TaskTemplatesPage />} />
            <Route path="inbox" element={<InboxPage />} />
            <Route path="lessons" element={<LessonsCenterPage />} />
            <Route path="lessons/:planId/:taskId" element={<LessonPage />} />
            <Route path="brain" element={<BrainPage />} />
            <Route path="lab" element={<LabPage />} />
            <Route path="methods" element={<MethodsPage />} />
            <Route path="leads" element={<LeadsPage onChange={loadLeads} prizes={refs.prizes} />} />
            <Route path="rewards" element={<RewardsAdminPage onChange={loadLeads} prizes={refs.prizes} />} />
            <Route path="community" element={<AdminCommunityPage me={me} unreadByPlan={chatUnread} onRead={loadChat} />} />
            <Route path="league" element={<LeagueAdminPage onChange={loadDrafts} />} />
            <Route path="hosts" element={<HostsPage />} />
            <Route path="admins" element={<AdminsPage me={me} />} />
            <Route path="whatsapp" element={<WhatsAppPage />} />
            <Route path="quality" element={<QualityPage />} />
            <Route path="modeling-usage" element={<ModelingUsagePage />} />
            <Route path="research" element={<ResearchGuidePage />} />
            <Route path="log" element={<ActionLogPage />} />
            <Route path="complaints" element={<ComplaintsPage onChange={loadDrafts} />} />
            <Route path="privacy" element={<PrivacyPage onChange={loadDrafts} />} />
            <Route path="adi" element={<AdiPage />} />
            <Route path="cars" element={<CarsPage />} />
            <Route path="*" element={<Navigate to="customers" replace />} />
          </Routes>
        </InboxContext.Provider>
      </main>
      </div>
      <BroadcastFab />
      <HelpFab side="admin" />
      <ComplaintFab side="admin" />
    </div>
  )
}
