import { useCallback, useEffect, useMemo, useState, type CSSProperties } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { Avatar } from '../../components/Avatar'
import { BusinessDocs } from '../../components/docs/BusinessDocs'
import { adminDocLink } from '../../components/docs/links'
import { Notebook } from '../../components/notebook/Notebook'
import { adminNotebookLink } from '../../components/notebook/links'
import { FileBadge } from '../../components/FileList'
import { groupColor } from '../../lib/groups'
import { Icon } from '../../components/Icon'
import { TaskStatusControl } from '../../components/TaskStatusControl'
import { api, errorMessage } from '../../lib/api'
import { dueInfo, formatBytes, formatDate, formatDateTime } from '../../lib/format'
import {
  taskStatus,
  type AdminCustomer,
  type PlanListItem,
  type PlanProgress,
  type Submission,
  type TaskStatus,
} from '../../lib/types'
import { CustomerFormModal } from './CustomerFormModal'
import { CoachPicker } from './CoachPicker'
import { AdiCustomerPanel } from './AdiCustomerPanel'
import { BlockersPanel } from './BlockersPanel'
import { BusinessToolsPanel } from './BusinessToolsPanel'
import { CustomerGamePanel } from './CustomerGamePanel'
import { CustomerStatusPanel } from './CustomerStatusPanel'
import { FollowTasksPanel } from './FollowTasks'
import { HistoryPanel } from './HistoryPanel'
import { TeamTasksPanel } from './TeamTasksPanel'
import { WorkPlanPanel } from './WorkPlanPanel'
import { useInbox } from './inbox'
import { LevelBadge } from './LevelBadge'

// The page in tabs (8 Dec): what holds the customer stays on top, and the rest is one tab at a time.
type TabKey = 'overview' | 'plan' | 'follow' | 'docs' | 'adi' | 'tools'

const TABS: { key: TabKey; label: string }[] = [
  { key: 'overview', label: 'תמונת מצב' },
  { key: 'plan', label: 'תוכנית ומשימות' },
  { key: 'follow', label: 'משימות המשך' },
  { key: 'docs', label: 'מסמכים ומחברת' },
  { key: 'adi', label: 'עדי והיסטוריה' },
  { key: 'tools', label: 'כלים ומשחק' },
]

/** The tab of each section that a link can point at ("#follow", "#adi", ...). */
const TAB_OF: Record<string, TabKey> = {
  overview: 'overview',
  team: 'overview',
  plan: 'plan',
  tasks: 'plan',
  follow: 'follow',
  'work-plan': 'follow',
  docs: 'docs',
  notebook: 'docs',
  adi: 'adi',
  history: 'adi',
  tools: 'tools',
  game: 'tools',
}

/** Scrolls to a section when it is drawn (a tab loads its data first). */
function scrollToSection(id: string) {
  let tries = 0
  const tick = () => {
    const el = document.getElementById(id)
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' })
    else if (tries++ < 25) setTimeout(tick, 120)
  }
  requestAnimationFrame(tick)
}

export function CustomerDetailPage() {
  const { id } = useParams()
  return <CustomerDetail key={id} id={id!} />
}

function CustomerDetail({ id }: { id: string }) {
  const navigate = useNavigate()
  const [customer, setCustomer] = useState<AdminCustomer | null>(null)
  const [progress, setProgress] = useState<PlanProgress | null>(null)
  /** Goes up when a quick update from the mentor is approved, so the tasks and Adi panels load again. */
  const [synced, setSynced] = useState(0)
  const [plans, setPlans] = useState<PlanListItem[]>([])
  const [error, setError] = useState<string | null>(null)
  const [busyTask, setBusyTask] = useState<string | null>(null)
  const [editOpen, setEditOpen] = useState(false)
  const [openChapter, setOpenChapter] = useState<string | null>(null)
  const [submissions, setSubmissions] = useState<Submission[]>([])
  /** Goes up when something is approved at the top, so the follow-up tasks load again. */
  const [followVersion, setFollowVersion] = useState(0)
  const [tab, setTab] = useState<TabKey>(() => TAB_OF[window.location.hash.slice(1)] ?? 'overview')
  /** The tabs that were opened: they stay drawn (hidden), so their data and open forms stay. */
  const [visited, setVisited] = useState<ReadonlySet<TabKey>>(() => new Set([TAB_OF[window.location.hash.slice(1)] ?? 'overview']))
  const inbox = useInbox()

  const showTab = useCallback((key: TabKey) => {
    setTab(key)
    setVisited((v) => (v.has(key) ? v : new Set([...v, key])))
  }, [])

  const submissionsByTask = useMemo(() => {
    const map = new Map<string, Submission[]>()
    for (const s of submissions) map.set(s.taskId, [...(map.get(s.taskId) ?? []), s])
    return map
  }, [submissions])
  const unseenIds = submissions.filter((s) => !s.seenAt).map((s) => s.id)
  const taskTitles = useMemo(
    () => new Map(progress?.chapters.flatMap((c) => c.tasks.map((t) => [t.id, t.title] as const)) ?? []),
    [progress],
  )

  const loadProgress = useCallback(async (planId?: string) => {
    const res = await api<{ plan: PlanProgress | null }>(`/admin/customers/${id}/plan${planId ? `?planId=${planId}` : ''}`)
    setProgress(res.plan)
    setOpenChapter((current) => (planId ? (res.plan?.chapters[res.plan.level.index]?.id ?? null) : (current ?? res.plan?.chapters[res.plan.level.index]?.id ?? null)))
  }, [id])

  useEffect(() => {
    Promise.all([
      api<{ customer: AdminCustomer }>(`/admin/customers/${id}`),
      api<{ plans: PlanListItem[] }>('/admin/plans'),
      api<{ submissions: Submission[] }>(`/admin/customers/${id}/submissions`),
      loadProgress(undefined),
    ])
      .then(([c, p, s]) => {
        setCustomer(c.customer)
        setPlans(p.plans)
        setSubmissions(s.submissions)
      })
      .catch((err) => setError(errorMessage(err)))
  }, [id, loadProgress])

  // A link with "#follow", "#tasks", "#adi" ... (from the control center, or inside the page) opens its tab and
  // scrolls to the card, once it is drawn.
  const loaded = Boolean(customer)
  useEffect(() => {
    if (!loaded) return
    const go = () => {
      const id = window.location.hash.slice(1)
      const key = TAB_OF[id]
      if (!key) return
      showTab(key)
      scrollToSection(id)
    }
    go()
    window.addEventListener('hashchange', go)
    return () => window.removeEventListener('hashchange', go)
  }, [loaded, showTab])

  // A customer can have several plans (2026-12-13). The page shows one of them; the active plan is what the
  // customer sees now. Progress is kept for every plan, so adding, switching and removing lose nothing.
  const showProgress = (plan: PlanProgress | null) => {
    setProgress(plan)
    setOpenChapter(plan?.chapters[plan.level.index]?.id ?? null)
  }

  const changePlans = async (path: string, method: 'POST' | 'PUT' | 'DELETE', body?: Record<string, unknown>) => {
    if (!customer) return
    try {
      const res = await api<{ customer: AdminCustomer; plan: PlanProgress | null }>(`/admin/customers/${customer.id}/${path}`, { method, body })
      setCustomer(res.customer)
      showProgress(res.plan)
    } catch (err) {
      setError(errorMessage(err))
    }
  }

  const addPlan = (planId: string) => planId && void changePlans('plans', 'POST', { planId })
  const makeActive = (planId: string) => void changePlans('plan', 'PUT', { planId })
  const removePlan = (plan: { id: string; title: string }) => {
    if (!window.confirm(`להסיר את „${plan.title}” מהלקוח? ההתקדמות בה נשמרת, ותחזור אם תשייכו אותה שוב.`)) return
    void changePlans(`plans/${plan.id}`, 'DELETE')
  }
  const viewPlan = (planId: string) => {
    if (planId === progress?.id) return
    loadProgress(planId).catch((err) => setError(errorMessage(err)))
  }

  /** Puts a new progress view of the shown plan on the page, and its numbers on the plan list. */
  const applyProgress = (plan: PlanProgress) => {
    setProgress(plan)
    setCustomer((c) =>
      c
        ? {
            ...c,
            plan: c.plan?.id === plan.id ? { ...c.plan, ...plan.summary, level: plan.level } : c.plan,
            plans: c.plans.map((p) => (p.id === plan.id ? { ...p, ...plan.summary } : p)),
          }
        : c,
    )
  }

  const setStatus = async (taskId: string, status: TaskStatus) => {
    if (!customer) return
    setBusyTask(taskId)
    try {
      const res = await api<{ plan: PlanProgress }>(`/admin/customers/${customer.id}/plan/tasks/${taskId}?planId=${progress?.id ?? ''}`, {
        method: 'PATCH',
        body: { status },
      })
      applyProgress(res.plan)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusyTask(null)
    }
  }

  // The progress lock (PDF tasks 09, 46): Yarin or Oran can open a level early, or mark a lesson as not needed.
  const updatePlan = async (path: string, body: Record<string, boolean>, busyId: string) => {
    if (!customer) return
    setBusyTask(busyId)
    try {
      const res = await api<{ plan: PlanProgress }>(`/admin/customers/${customer.id}/plan/${path}?planId=${progress?.id ?? ''}`, { method: 'PUT', body })
      applyProgress(res.plan)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusyTask(null)
    }
  }

  const setChapterOpen = (chapterId: string, open: boolean) => {
    if (open && !window.confirm('לפתוח את השלב ללקוח עכשיו, לפני שסיים את השלב שלפניו?')) return
    void updatePlan(`chapters/${chapterId}/open`, { open }, chapterId)
  }

  const setSkipped = (taskId: string, skip: boolean) => void updatePlan(`tasks/${taskId}/skip`, { skip }, taskId)

  const markSeen = async (ids: string[]) => {
    if (ids.length === 0) return
    try {
      await api('/admin/submissions/seen', { body: { ids } })
      const now = new Date().toISOString()
      setSubmissions((list) => list.map((s) => (ids.includes(s.id) ? { ...s, seenAt: s.seenAt ?? now } : s)))
      await inbox.refresh()
    } catch (err) {
      setError(errorMessage(err))
    }
  }

  // "View as the customer" (PDF task 31): the customer's own screens, read-only, in a new tab, for 30 minutes.
  // The tab opens on the click itself (so no popup blocker stops it) and gets its address when the server agrees.
  const [viewing, setViewing] = useState(false)
  // Edit mode (Yarin): the same screens, but the team can fill in answers and scripts for the customer, for 90
  // minutes. Every field changed so shows a "נערך ע״י …" badge to the customer.
  const viewAsCustomer = async (edit = false) => {
    if (!customer) return
    const tab = window.open('', '_blank')
    setViewing(true)
    try {
      await api(`/admin/customers/${customer.id}/view-as`, { method: 'POST', body: edit ? { edit: true } : {} })
      if (tab) tab.location.replace('/map')
      else window.location.assign('/map')
    } catch (err) {
      tab?.close()
      setError(errorMessage(err))
    } finally {
      setViewing(false)
    }
  }

  const remove = async () => {
    if (!customer) return
    if (!window.confirm(`למחוק את ${customer.name}? אי אפשר לבטל את הפעולה.`)) return
    try {
      await api(`/admin/customers/${customer.id}`, { method: 'DELETE' })
      navigate('/admin/customers', { replace: true })
    } catch (err) {
      setError(errorMessage(err))
    }
  }

  if (error && !customer) {
    return (
      <div className="adm-page">
        <Link to="/admin/customers" className="adm-back">
          <Icon name="arrowLeft" size={16} /> לקוחות
        </Link>
        <div className="alert alert--error" role="alert">
          <Icon name="alert" size={18} /> {error}
        </div>
      </div>
    )
  }

  if (!customer) {
    return (
      <div className="page-loader">
        <span className="spinner" />
      </div>
    )
  }

  return (
    <div className="adm-page">
      <Link to="/admin/customers" className="adm-back">
        <Icon name="arrowLeft" size={16} /> לקוחות
      </Link>

      {error && (
        <div className="alert alert--error" role="alert">
          <Icon name="alert" size={18} /> {error}
        </div>
      )}

      <div className="adm-detail">
        <aside className="adm-card adm-profile">
          <Avatar name={customer.name} url={customer.avatarUrl} size={112} />
          <h1>{customer.name}</h1>
          {customer.company && <p className="adm-profile__company">{customer.company}</p>}
          <span className={`chip ${customer.active ? 'chip--success' : 'chip--danger'}`}>
            {customer.active ? 'פעיל' : 'לא פעיל'}
          </span>
          <dl className="adm-profile__facts">
            <div>
              <dt>
                <Icon name="mail" size={15} /> אימייל
              </dt>
              <dd>
                <a href={`mailto:${customer.email}`} className="ltr">{customer.email}</a>
              </dd>
            </div>
            {customer.phone && (
              <div>
                <dt>
                  <Icon name="phone" size={15} /> טלפון
                </dt>
                <dd>
                  <a href={`tel:${customer.phone.replace(/[^\d+]/g, '')}`} className="ltr">{customer.phone}</a>
                </dd>
              </div>
            )}
            <div>
              <dt>
                <Icon name="clock" size={15} /> כניסה אחרונה
              </dt>
              <dd>{customer.lastLoginAt ? formatDateTime(customer.lastLoginAt) : 'עדיין לא נכנס/ה'}</dd>
            </div>
            <div>
              <dt>
                <Icon name="users" size={15} /> לקוח/ה מאז
              </dt>
              <dd>{formatDate(customer.createdAt)}</dd>
            </div>
            <div>
              <dt>
                <Icon name="shield" size={15} /> מלווה אחראי/ת
              </dt>
              <dd>
                <CoachPicker customer={customer} onSaved={setCustomer} />
              </dd>
            </div>
          </dl>
          {customer.notes && <p className="adm-profile__notes">{customer.notes}</p>}
          <div className="adm-profile__actions">
            <button
              type="button"
              className="btn btn--primary btn--block"
              onClick={() => void viewAsCustomer()}
              disabled={viewing}
              title="הפורטל של הלקוח בדיוק כמו שהוא רואה אותו, לקריאה בלבד, ל-30 דקות"
            >
              {viewing ? <span className="spinner" /> : <Icon name="eye" size={16} />} צפייה כלקוח
            </button>
            <button
              type="button"
              className="btn btn--outline btn--block"
              onClick={() => void viewAsCustomer(true)}
              disabled={viewing}
              title="הפורטל של הלקוח, עם אפשרות למלא ולשנות בשבילו. כל שינוי מסומן אצלו ב'נערך ע״י', ל-90 דקות"
            >
              <Icon name="edit" size={16} /> עריכה כלקוח
            </button>
            <button type="button" className="btn btn--outline btn--block" onClick={() => setEditOpen(true)}>
              <Icon name="edit" size={16} /> עריכת פרטים
            </button>
            <button type="button" className="btn btn--danger-soft btn--block" onClick={remove}>
              <Icon name="trash" size={16} /> מחיקת לקוח
            </button>
          </div>
        </aside>

        {progress && (
          <div className="adm-detail__blockers">
            <BlockersPanel
              customerId={customer.id}
              version={progress}
              filesOf={(taskId) => submissionsByTask.get(taskId) ?? []}
              onChanged={() => {
                setFollowVersion((n) => n + 1)
                void loadProgress()
              }}
            />
          </div>
        )}

        <div className="adm-detail__main">
          <div className="adm-tabs adm-detail__tabs" role="tablist" aria-label="אזורים בכרטיס הלקוח">
            {TABS.map((t) => (
              <button
                key={t.key}
                type="button"
                role="tab"
                id={`tab-${t.key}`}
                aria-selected={tab === t.key}
                aria-controls={`panel-${t.key}`}
                className="adm-tab"
                onClick={() => showTab(t.key)}
              >
                {t.label}
                {t.key === 'plan' && unseenIds.length > 0 && (
                  <span className="adm-tab__count" title="קבצים חדשים שעוד לא נפתחו">
                    {unseenIds.length}
                  </span>
                )}
              </button>
            ))}
          </div>

          {visited.has('overview') && (
            <div className="adm-detail__panel" role="tabpanel" id="panel-overview" aria-labelledby="tab-overview" hidden={tab !== 'overview'}>
              <CustomerStatusPanel
                customerId={customer.id}
                name={customer.name}
                gender={customer.gender}
                version={progress}
                onOpenChapter={(chapterId) => {
                  setOpenChapter(chapterId)
                  showTab('plan')
                  scrollToSection('tasks')
                }}
                onSynced={() => {
                  setSynced((n) => n + 1)
                  void loadProgress()
                }}
              />

              <TeamTasksPanel key={`team-${synced}`} customerId={customer.id} name={customer.name} />
            </div>
          )}
          {visited.has('plan') && (
            <div className="adm-detail__panel" role="tabpanel" id="panel-plan" aria-labelledby="tab-plan" hidden={tab !== 'plan'}>
              <section className="adm-card">
                <div className="adm-card__head">
                  <div>
                    <h2>תוכנית</h2>
                    <p>ללקוח יכולות להיות כמה תוכניות. הפעילה היא מה שהוא רואה עכשיו, והוא יכול לעבור ביניהן בעצמו.</p>
                  </div>
                  <select
                    className="select adm-plan-select"
                    value=""
                    onChange={(e) => addPlan(e.target.value)}
                    aria-label="הוספת תוכנית ללקוח"
                    disabled={plans.every((p) => customer.plans.some((own) => own.id === p.id))}
                  >
                    <option value="">+ הוספת תוכנית</option>
                    {plans
                      .filter((p) => !customer.plans.some((own) => own.id === p.id))
                      .map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.title}
                        </option>
                      ))}
                  </select>
                </div>

                {customer.plans.length > 0 && (
                  <ul className="adm-plan-list" aria-label="התוכניות של הלקוח">
                    {customer.plans.map((p) => (
                      <li key={p.id} className={`adm-plan-chip${progress?.id === p.id ? ' is-shown' : ''}`}>
                        <button type="button" className="adm-plan-chip__main" onClick={() => viewPlan(p.id)} aria-pressed={progress?.id === p.id} title="להציג את ההתקדמות בתוכנית הזאת">
                          <b>{p.title}</b>
                          <small>
                            {p.completed}/{p.total} משימות
                          </small>
                        </button>
                        {p.active ? (
                          <span className="adm-plan-chip__active">פעילה</span>
                        ) : (
                          <button type="button" className="btn btn--ghost btn--sm" onClick={() => makeActive(p.id)}>
                            להפוך לפעילה
                          </button>
                        )}
                        <button type="button" className="icon-btn" onClick={() => removePlan(p)} aria-label={`הסרת ${p.title}`} title="הסרה מהלקוח">
                          <Icon name="trash" size={16} />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}

                {customer.plan && progress ? (
                  <div className="adm-stats">
                    <div>
                      <span>מיקום</span>
                      <strong>
                        <LevelBadge level={progress.level} />
                      </strong>
                      {progress.level.title && !progress.level.finished && <small>{progress.level.title}</small>}
                    </div>
                    <div>
                      <span>בוצעו</span>
                      <strong>
                        {progress.summary.completed}/{progress.summary.total}
                      </strong>
                      <small>משימות</small>
                    </div>
                    <div>
                      <span>בתהליך</span>
                      <strong>{progress.summary.started}</strong>
                      <small>משימות</small>
                    </div>
                    <div>
                      <span>הגשות</span>
                      <strong>{submissions.length}</strong>
                      <small>{unseenIds.length > 0 ? `${unseenIds.length} חדשות` : 'קבצים'}</small>
                    </div>
                    <div>
                      <span>שויכה ב-</span>
                      <strong>{formatDate(progress.assignedAt)}</strong>
                    </div>
                  </div>
                ) : (
                  <p className="empty-note">לא שויכה תוכנית. בחרו תוכנית למעלה.</p>
                )}
              </section>

              {progress && (
                <section className="adm-card" id="tasks">
                  <div className="adm-card__head">
                    <div>
                      <h2>משימות והגשות</h2>
                      <p>אפשר לשנות את הסטטוס של כל משימה, ולהוריד את הקבצים שהלקוח הגיש.</p>
                    </div>
                    {unseenIds.length > 0 && (
                      <button type="button" className="btn btn--sm" onClick={() => void markSeen(unseenIds)}>
                        <Icon name="check" size={15} /> סימון ההגשות כנקראו
                      </button>
                    )}
                  </div>
                  <div className="adm-chapters">
                    {progress.chapters.map((chapter, i) => {
                      const open = openChapter === chapter.id
                      const chapterFiles = chapter.tasks.reduce((sum, t) => sum + (submissionsByTask.get(t.id)?.length ?? 0), 0)
                      return (
                        <div key={chapter.id} className={`adm-chapter adm-chapter--${chapter.state}`} style={{ '--group': groupColor(i) } as CSSProperties}>
                          <button
                            type="button"
                            className="adm-chapter__head"
                            onClick={() => setOpenChapter(open ? null : chapter.id)}
                            aria-expanded={open}
                          >
                            <span className="adm-chapter__num">{chapter.state === 'completed' ? <Icon name="check" size={14} /> : i + 1}</span>
                            <span className="adm-chapter__title">{chapter.title}</span>
                            {chapterFiles > 0 && (
                              <span className="adm-chapter__files" title="קבצים שהוגשו">
                                <Icon name="clip" size={14} /> {chapterFiles}
                              </span>
                            )}
                            {chapter.opened && chapter.state !== 'locked' && <span className="chip chip--brand">נפתח ידנית</span>}
                            {(chapter.held?.length ?? 0) > 0 && (
                              <span className="chip chip--warn" title={`ממתין למשימת חובה: ${chapter.held!.join(', ')}`}>
                                <Icon name="lock" size={12} /> ממתין למשימת חובה
                              </span>
                            )}
                            <span className="adm-chapter__count">
                              {chapter.completedCount}/{chapter.countedTotal ?? chapter.tasks.length}
                            </span>
                            <Icon name={open ? 'chevronUp' : 'chevronDown'} size={18} />
                          </button>
                          {open && (
                            <ul className="adm-chapter__tasks">
                              {(chapter.state === 'locked' || chapter.opened) && (
                                <li className="adm-chapter__lock">
                                  <Icon name="lock" size={15} />
                                  <span>
                                    {chapter.state === 'locked'
                                      ? 'השלב נעול ללקוח עד שיסיים את השלב שלפניו.'
                                      : 'פתחתם את השלב ידנית, לפני שהלקוח סיים את השלב שלפניו.'}
                                  </span>
                                  <button
                                    type="button"
                                    className="btn btn--sm btn--outline"
                                    disabled={busyTask === chapter.id}
                                    onClick={() => setChapterOpen(chapter.id, chapter.state === 'locked')}
                                  >
                                    {chapter.state === 'locked' ? 'פתיחה ידנית' : 'ביטול הפתיחה'}
                                  </button>
                                </li>
                              )}
                              {(chapter.held?.length ?? 0) > 0 && (
                                <li className="adm-chapter__lock">
                                  <Icon name="lock" size={15} />
                                  <span>
                                    השלב הבא נפתח רק אחרי שתאשרו: <b>{chapter.held!.join(', ')}</b>
                                  </span>
                                </li>
                              )}
                              {chapter.tasks.length === 0 && <li className="adm-muted">אין משימות בשלב הזה.</li>}
                              {chapter.tasks.map((task) => {
                                const due = dueInfo(task.dueAt, task.completed)
                                const files = submissionsByTask.get(task.id) ?? []
                                return (
                                  <li key={task.id}>
                                    <div className={`adm-task-row${task.skipped ? ' is-skipped' : ''}`}>
                                      <div>
                                        <span className="adm-task-row__title">{task.title}</span>
                                        {task.skipped ? (
                                          <span className="chip">לא נדרש ללקוח</span>
                                        ) : (
                                          due && <span className={`adm-due adm-due--${due.tone}`}>{due.label}</span>
                                        )}
                                      </div>
                                      <div className="adm-task-row__actions">
                                        {!task.skipped && (
                                          <TaskStatusControl
                                            size="sm"
                                            value={taskStatus(task)}
                                            disabled={busyTask === task.id}
                                            onChange={(s) => void setStatus(task.id, s)}
                                          />
                                        )}
                                        <button
                                          type="button"
                                          className="btn btn--sm btn--ghost"
                                          disabled={busyTask === task.id}
                                          onClick={() => setSkipped(task.id, !task.skipped)}
                                          title={task.skipped ? 'השיעור יחזור להיספר בהתקדמות' : 'השיעור לא ייספר בהתקדמות ולא יעכב את השלב הבא'}
                                        >
                                          {task.skipped ? 'להחזיר' : 'לא רלוונטי'}
                                        </button>
                                      </div>
                                    </div>
                                    {files.length > 0 && (
                                      <ul className="adm-subs">
                                        {files.map((s) => (
                                          <li key={s.id} className={`adm-subs__item${s.seenAt ? '' : ' is-new'}`}>
                                            <FileBadge fileName={s.fileName} />
                                            <span className="adm-subs__text">
                                              <bdi>{s.fileName}</bdi>
                                              <small>
                                                {formatDateTime(s.createdAt)} · <span className="ltr">{formatBytes(s.size)}</span>
                                                {!s.seenAt && <span className="chip chip--warn">חדש</span>}
                                              </small>
                                              {s.note && <span className="adm-subs__note">„{s.note}”</span>}
                                            </span>
                                            {s.downloadUrl && (
                                              <a
                                                className="btn btn--sm"
                                                href={s.downloadUrl}
                                                onClick={() => !s.seenAt && void markSeen([s.id])}
                                              >
                                                <Icon name="download" size={15} /> הורדה
                                              </a>
                                            )}
                                          </li>
                                        ))}
                                      </ul>
                                    )}
                                  </li>
                                )
                              })}
                            </ul>
                          )}
                        </div>
                      )
                    })}
                  </div>
                </section>
              )}
            </div>
          )}
          {visited.has('follow') && (
            <div className="adm-detail__panel" role="tabpanel" id="panel-follow" aria-labelledby="tab-follow" hidden={tab !== 'follow'}>
              <WorkPlanPanel key={`work-plan-${synced}-${followVersion}`} customerId={customer.id} />
              <section className="adm-card" id="follow">
                <h2>משימות המשך</h2>
                <FollowTasksPanel key={`follow-${synced}-${followVersion}`} customerId={customer.id} />
              </section>
            </div>
          )}
          {visited.has('docs') && (
            <div className="adm-detail__panel" role="tabpanel" id="panel-docs" aria-labelledby="tab-docs" hidden={tab !== 'docs'}>
              <section className="adm-card" id="docs">
                <h2>מסמכי העסק</h2>
                <BusinessDocs listPath={`/admin/customers/${customer.id}/business-docs`} docPath="/admin/business-docs" viewer="team" sourceLink={adminDocLink} />
              </section>

              <section className="adm-card" id="notebook">
                <h2>המחברת של הלקוח</h2>
                <Notebook path={`/admin/customers/${customer.id}/notebook`} viewer="team" sourceLink={adminNotebookLink} />
              </section>
            </div>
          )}
          {visited.has('adi') && (
            <div className="adm-detail__panel" role="tabpanel" id="panel-adi" aria-labelledby="tab-adi" hidden={tab !== 'adi'}>
              <HistoryPanel customerId={customer.id} name={customer.name} />

              <AdiCustomerPanel key={`adi-${synced}`} customerId={customer.id} name={customer.name} />
            </div>
          )}
          {visited.has('tools') && (
            <div className="adm-detail__panel" role="tabpanel" id="panel-tools" aria-labelledby="tab-tools" hidden={tab !== 'tools'}>
              <BusinessToolsPanel customerId={customer.id} />

              <CustomerGamePanel customerId={customer.id} taskTitles={taskTitles} onRouteChange={() => void loadProgress()} />
            </div>
          )}
        </div>
      </div>

      {editOpen && (
      <CustomerFormModal
        open
        onClose={() => setEditOpen(false)}
        customer={customer}
        plans={plans}
        onSaved={(saved) => {
          setCustomer(saved)
          setEditOpen(false)
          void loadProgress()
        }}
      />
      )}
    </div>
  )
}
