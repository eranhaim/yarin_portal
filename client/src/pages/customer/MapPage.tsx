import { useState, type CSSProperties } from 'react'
import { Link, useNavigate } from 'react-router'
import { CityMap } from '../../components/city/CityMap'
import { Icon, type IconName } from '../../components/Icon'
import { DISTRICT_COLORS, formatShekels, minutesLabel, missionLabel, monthLabel, STEP_ICON } from '../../lib/game'
import type { GameSummary, MyPlan } from '../../lib/types'
import { focusPath, useCustomer } from './customerContext'
import { FollowCard } from './FollowCard'
import './map.css'
import { NoPlan } from './NoPlan'
import { TodayCard } from './TodayCard'
import { useToday } from './useToday'

// The home screen. The city is the background; the one thing to do now is in front, and the two metrics
// (learning and business) sit side by side, apart.
//
// Yarin, 15 Dec: the 3D world stays (it is what sets the portal apart), and beside it there is a direct work mode:
// the plan of the day on a plain page, without the world. The customer switches between the two with one button,
// and the portal remembers the choice on this device. Both show the same three tasks of today.
//
// The first view of the home screen is the greeting, the goal of the week and the tasks of today (the owner's rule:
// less at one time), so a customer who did not choose yet starts in the work mode. The world is one tap away.

type HomeMode = 'world' | 'work'
const DEFAULT_MODE: HomeMode = 'work'

function useHomeMode(customerId: string): [HomeMode, (mode: HomeMode) => void] {
  const key = `yp:home-mode:${customerId}`
  const [mode, setMode] = useState<HomeMode>(() => {
    try {
      return localStorage.getItem(key) === 'world' ? 'world' : DEFAULT_MODE
    } catch {
      return DEFAULT_MODE
    }
  })
  const change = (next: HomeMode) => {
    setMode(next)
    try {
      localStorage.setItem(key, next)
    } catch {
      // Storage can be blocked (private mode): the choice holds until the page is closed.
    }
  }
  return [mode, change]
}

function ModeSwitch({ mode, onChange, city = false }: { mode: HomeMode; onChange: (mode: HomeMode) => void; city?: boolean }) {
  return (
    <div className={`home-mode${city ? ' home-mode--city' : ''}`} role="group" aria-label="תצוגת מסך הבית">
      <button type="button" className={mode === 'world' ? 'is-on' : ''} aria-pressed={mode === 'world'} onClick={() => onChange('world')}>
        <Icon name="map" size={15} /> העולם
      </button>
      <button type="button" className={mode === 'work' ? 'is-on' : ''} aria-pressed={mode === 'work'} onClick={() => onChange('work')}>
        <Icon name="list" size={15} /> מצב עבודה
      </button>
    </div>
  )
}

const TOOLS: { to: string; label: string; icon: IconName }[] = [
  { to: '/business/crm', label: 'CRM ופניות', icon: 'users' },
  { to: '/business/money', label: 'כספים', icon: 'wallet' },
  { to: '/business/content', label: 'ניהול תוכן', icon: 'video' },
  { to: '/business/research', label: 'אווטאר ומחקר', icon: 'search' },
  { to: '/coach', label: 'המאמנים', icon: 'brain' },
  { to: '/coaching', label: 'הליווי האישי', icon: 'chat' },
  { to: '/my-calendar', label: 'היומן שלי', icon: 'calendar' },
  { to: '/learning', label: 'השיעורים', icon: 'star' },
]

/** The direct work mode: the plan of the day and the way to every tool, on a plain page. */
function WorkHome({ name, onMode }: { name: string; onMode: (mode: HomeMode) => void }) {
  const { data, error, more } = useToday()
  const [allTools, setAllTools] = useState(false)
  return (
    <div className="work-home">
      <div className="work-home__bar">
        <ModeSwitch mode="work" onChange={onMode} />
      </div>
      {data ? (
        <TodayCard data={data} name={name} onMore={() => void more()} />
      ) : error ? (
        <div className="alert alert--error" role="alert">
          <Icon name="alert" size={18} /> {error}
        </div>
      ) : (
        <div className="page-loader">
          <span className="spinner" />
        </div>
      )}
      <h2>כלי העבודה</h2>
      <ul className="work-home__tools">
        {(allTools ? TOOLS : TOOLS.slice(0, 4)).map((t) => (
          <li key={t.to}>
            <Link to={t.to}>
              <Icon name={t.icon} size={18} /> {t.label}
            </Link>
          </li>
        ))}
      </ul>
      {!allTools && (
        <button type="button" className="work-home__more" onClick={() => setAllTools(true)}>
          הצג עוד <Icon name="chevronDown" size={15} />
        </button>
      )}
    </div>
  )
}

/** Remembers the last mission the customer saw, so the car drives from there to a new one. */
function useLastSeenPosition(key: string, current: number) {
  const read = () => {
    try {
      const value = localStorage.getItem(key)
      return value === null ? current : Number(value)
    } catch {
      return current
    }
  }
  const [lastSeen] = useState(read)
  const save = () => {
    try {
      localStorage.setItem(key, String(current))
    } catch {
      // Storage can be blocked (private mode). The map still works without it.
    }
  }
  return { lastSeen, save }
}

export function MapPage() {
  const { me, plan } = useCustomer()
  const [mode, setMode] = useHomeMode(me.id)
  if (!plan) return <NoPlan name={me.name} />
  if (mode === 'work') return <WorkHome name={me.name} onMode={setMode} />
  return <PlanCity key={plan.id} plan={plan} onMode={setMode} />
}

function PlanCity({ plan, onMode }: { plan: MyPlan; onMode: (mode: HomeMode) => void }) {
  const { me, game, look, hosts } = useCustomer()
  const navigate = useNavigate()
  const { position } = plan.level
  const { lastSeen, save } = useLastSeenPosition(`yp:city:${me.id}:${plan.id}`, position)
  const [leaving, setLeaving] = useState(false)

  /** The car drives up to the mission, and the page opens when it arrives. */
  const go = () => {
    if (plan.focus.kind === 'task') setLeaving(true)
    else navigate(focusPath(plan))
  }

  return (
    <div className="city-page">
      <CityMap
        plan={plan}
        look={look}
        hosts={hosts}
        walkFrom={lastSeen}
        leaving={leaving}
        onGo={go}
        onLeft={() => navigate(focusPath(plan))}
        onArrive={save}
        onSelectMission={(chapterId, taskId) => navigate(`/level/${chapterId}/task/${taskId}`)}
      />
      <FocusCard plan={plan} onGo={go} leaving={leaving} />
      {game && <Meters plan={plan} game={game} />}
      <FollowCard onWorkMode={() => onMode('work')} />
      <ModeSwitch mode="world" onChange={onMode} city />
    </div>
  )
}

function FocusCard({ plan, onGo, leaving }: { plan: MyPlan; onGo: () => void; leaving: boolean }) {
  const { focus } = plan
  const chapterIndex = plan.chapters.findIndex((c) => c.id === focus.chapterId)
  const chapter = plan.chapters[chapterIndex]
  const task = chapter?.tasks.find((t) => t.id === focus.taskId)
  const color = chapterIndex >= 0 ? DISTRICT_COLORS[chapterIndex % DISTRICT_COLORS.length] : undefined
  return (
    <section className="focus-card" style={{ '--c': color } as CSSProperties} aria-label="המשימה שלכם עכשיו">
      <p className="focus-card__eyebrow">
        <span className="focus-bar__dot" aria-hidden="true" />
        {focus.kind === 'finished' ? 'סוף המסלול' : focus.kind === 'diagnosis' ? 'מתחילים כאן' : `המשימה שלכם עכשיו · שלב ${chapterIndex + 1}`}
      </p>
      <h1>{missionLabel(focus.title, 1).label}</h1>
      <p className="focus-card__why">{focus.why}</p>
      {task && task.flow.steps.length > 0 && (
        <ol className="focus-card__steps" aria-label={`${focus.done} מתוך ${focus.total} צעדים`}>
          {task.flow.steps.map((s) => (
            <li key={s.key} className={`is-${s.state}`} title={s.label}>
              <Icon name={s.state === 'done' ? 'check' : STEP_ICON[s.key]} size={15} />
              {s.state === 'current' && <span>{s.label}</span>}
            </li>
          ))}
        </ol>
      )}
      <div className="focus-card__actions">
        <button type="button" className="btn btn--game btn--lg" onClick={onGo} disabled={leaving}>
          {focus.cta}
          {focus.minutes > 0 && <small>{minutesLabel(focus.minutes)}</small>}
        </button>
        {chapter && (
          <Link to={`/level/${chapter.id}`} className="focus-card__more">
            כל השלב
          </Link>
        )}
        {/* Yarin, 10 Dec, item 17: the lessons, the personal tasks and the business work in one list. */}
        <Link to="/tasks" className="focus-card__more">
          כל המשימות שלי
        </Link>
      </div>
    </section>
  )
}

function Meters({ plan, game }: { plan: MyPlan; game: GameSummary }) {
  const { business } = game
  const percent = plan.summary.total ? Math.round((plan.summary.completed / plan.summary.total) * 100) : 0
  return (
    <div className="meters">
      <Link to="/learning" className="meters__item meters__item--learn">
        <small>
          <Icon name="star" size={14} /> למידה
        </small>
        <b>{percent}%</b>
        <span className="meters__bar">
          <i style={{ width: `${percent}%` }} />
        </span>
        <span>
          {plan.summary.completed}/{plan.summary.total} משימות · רמה {game.level}
        </span>
      </Link>
      <Link to="/business" className="meters__item meters__item--biz">
        <small>
          <Icon name="chart" size={14} /> העסק
        </small>
        <b>{business.latest ? formatShekels(business.latest.revenue) : '—'}</b>
        <span className="meters__bar">
          <i style={{ width: `${Math.min(100, ((business.latest?.revenue ?? 0) / 100_000) * 100)}%` }} />
        </span>
        <span>{business.due ? `${monthLabel(business.due)} מחכה לעדכון` : business.latest ? business.rank.label : 'מתחילים באבחון'}</span>
      </Link>
    </div>
  )
}
