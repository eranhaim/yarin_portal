import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { Link } from 'react-router'
import { Icon } from '../../components/Icon'
import { api, errorMessage } from '../../lib/api'
import { formatDate } from '../../lib/format'
import { FOLLOW_CHANGED, LEVELS, LEVELS_CHANGED, minutesText, type CheckKey, type CheckValue, type DayPick, type GoalKey, type GoalMode, type MyTaskItem, type Readiness, type TaskLevel, type WeeklyGoal } from '../../lib/tasks'
import { AdminLevel } from './FollowTasks'
import './workPlan.css'

// The work plan of one customer, the team's side (Yarin, 15 Dec): the weekly business goal that Yarin and Oran set,
// the plan of the day as the customer sees it, the record of the last days, and the customer's one list of tasks with
// the level of importance of each task (P1–P4), which the team can change by hand.

type Setting = { readiness: 'auto' | Readiness; headline: string; targets: Record<GoalKey, number | null>; goalMode: GoalMode; locked: Record<GoalKey, number | null> | null }
type WorkPlanData = {
  goal: WeeklyGoal
  setting: Setting
  today: { day: string; picks: DayPick[]; done: number; total: number; minutes: number; budget: number | null; later: number }
  days: { day: string; planned: number; done: number; stuck: { title: string; days: number }[] }[]
  tasks: MyTaskItem[]
  counts: { open: number; late: number; waiting: number; waitingOnTeam: number }
}

const READINESS: { value: Setting['readiness']; label: string }[] = [
  { value: 'auto', label: 'אוטומטי לפי הנתונים של הלקוח' },
  { value: 'research', label: 'בודק את הכיוון: מחקר ושיחות עם הקהל' },
  { value: 'outreach', label: 'מתחיל לפנות: פניות ושיחות ראשונות' },
  { value: 'selling', label: 'מוכן למכור: פניות, שיחות וסגירות' },
]

const GOAL_FIELDS: { key: GoalKey; label: string }[] = [
  { key: 'income', label: 'הכנסה השבוע (₪)' },
  { key: 'leads', label: 'פניות חדשות' },
  { key: 'followUps', label: 'פולואפים' },
  { key: 'calls', label: 'שיחות מכירה' },
  { key: 'deals', label: 'עסקאות' },
]

/** The list shows a few tasks first (the most important ones), and the rest on a click. */
const SHOWN = 5

const TARGET_FROM = { team: 'קבעתם', auto: 'הצעת המערכת', locked: 'נעול' } as const
const READY_SHORT: Record<Readiness, string> = { research: 'עוד לא מוכנים למכור: מחקר וכיוון', outreach: 'מתחילים לפנות', selling: 'מוכנים למכור' }
const CHECK_TEXT: Record<CheckValue, string> = { yes: 'כן', no: 'לא', unknown: 'לא ידוע' }
const MODES: { value: GoalMode; label: string; hint: string }[] = [
  { value: 'auto', label: 'אוטומטי', hint: 'המערכת מציעה את היעדים כל שבוע מהנתונים של הלקוח.' },
  { value: 'manual', label: 'שינוי ידני', hint: 'היעדים שתכתבו קובעים. שדה ריק: הצעת המערכת.' },
  { value: 'locked', label: 'נעול', hint: 'היעדים נשמרים כמו שהם עכשיו ולא משתנים עד שתפתחו אותם.' },
]
const num = (n: number, key: GoalKey) => (key === 'income' ? `${n.toLocaleString('he-IL')} ₪` : n.toLocaleString('he-IL'))

export function WorkPlanPanel({ customerId }: { customerId: string }) {
  const base = `/admin/customers/${customerId}`
  const [data, setData] = useState<WorkPlanData | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  // The form of the weekly goal: text fields, so an empty field means "no target from us".
  const [readiness, setReadiness] = useState<Setting['readiness']>('auto')
  const [mode, setMode] = useState<GoalMode>('auto')
  const [headline, setHeadline] = useState('')
  const [targets, setTargets] = useState<Record<GoalKey, string>>({ income: '', leads: '', followUps: '', calls: '', deals: '' })
  const [showAll, setShowAll] = useState(false)
  const [goalOpen, setGoalOpen] = useState(false)

  const fill = useCallback((res: WorkPlanData) => {
    setData(res)
    setReadiness(res.setting.readiness)
    setMode(res.setting.goalMode)
    setHeadline(res.setting.headline)
    setTargets({
      income: res.setting.targets.income?.toString() ?? '',
      leads: res.setting.targets.leads?.toString() ?? '',
      followUps: res.setting.targets.followUps?.toString() ?? '',
      calls: res.setting.targets.calls?.toString() ?? '',
      deals: res.setting.targets.deals?.toString() ?? '',
    })
  }, [])

  useEffect(() => {
    api<WorkPlanData>(`${base}/work-plan`)
      .then(fill)
      .catch((err) => setError(errorMessage(err)))
    // A personal task that was given, changed or checked in the panel below: the list and the day read again.
    // The goal form keeps what was typed in it.
    const again = () =>
      void api<WorkPlanData>(`${base}/work-plan`)
        .then(setData)
        .catch(() => undefined)
    window.addEventListener(FOLLOW_CHANGED, again)
    return () => window.removeEventListener(FOLLOW_CHANGED, again)
  }, [base, fill])

  const saveGoal = async (e: FormEvent) => {
    e.preventDefault()
    setBusy('goal')
    setError(null)
    setSaved(false)
    const target = (v: string) => (v.trim() === '' || !Number.isFinite(Number(v)) ? null : Math.max(0, Math.round(Number(v))))
    try {
      const body = { readiness, headline, mode, targets: { income: target(targets.income), leads: target(targets.leads), followUps: target(targets.followUps), calls: target(targets.calls), deals: target(targets.deals) } }
      fill(await api<WorkPlanData>(`${base}/weekly-goal`, { method: 'PUT', body }))
      setSaved(true)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(null)
    }
  }

  const setCheck = async (key: CheckKey, value: 'yes' | 'no' | null) => {
    setBusy(`check:${key}`)
    setError(null)
    try {
      setData(await api<WorkPlanData>(`${base}/readiness-check`, { method: 'PUT', body: { key, value } }))
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(null)
    }
  }

  const setLevel = async (key: string, level: TaskLevel | null) => {
    setBusy(key)
    setError(null)
    try {
      setData(await api<WorkPlanData>(`${base}/task-level`, { method: 'PUT', body: { key, level } }))
      window.dispatchEvent(new Event(LEVELS_CHANGED))
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(null)
    }
  }

  if (!data) {
    return (
      <section className="adm-card wplan" id="work-plan">
        <h2>תוכנית העבודה</h2>
        {error ? <div className="alert alert--error">{error}</div> : <span className="spinner" />}
      </section>
    )
  }

  const { goal, today, days, tasks } = data
  const shown = showAll ? tasks : tasks.slice(0, SHOWN)
  const sales = goal.sales
  const yes = sales.checks.filter((c) => c.value === 'yes').length

  return (
    <section className="adm-card wplan" id="work-plan">
      <h2>תוכנית העבודה</h2>
      <p className="wplan__lead">
        המטרה השבועית, שלוש המשימות של היום וכל המשימות של הלקוח ברשימה אחת לפי חשיבות. מה שתקבעו כאן הוא מה שהלקוח רואה במסך הבית.
      </p>
      {error && <div className="alert alert--error">{error}</div>}

      <div className="wplan__ready">
        <small>מוכנות למכירה · {sales.by === 'team' ? 'קבעתם' : 'הצעת המערכת'}</small>
        <b>
          {READY_SHORT[sales.readiness]} · {yes} מתוך 5 בדיקות עברו
        </b>
        <span className="wplan__hint">{sales.why}</span>
        <details className="wplan__fold">
          <summary>
            <Icon name="check" size={15} /> חמש הבדיקות
          </summary>
          <ul className="wplan__checks">
            {sales.checks.map((c) => (
              <li key={c.key}>
                <span className={`wplan__check-value is-${c.value}`}>{CHECK_TEXT[c.value]}</span>
                <span className="wplan__title">
                  {c.label}
                  <small>
                    {c.by === 'team' ? `קבעתם · המערכת ראתה: ${CHECK_TEXT[c.auto]}. ` : ''}
                    {c.evidence}
                  </small>
                </span>
                <select
                  className="select"
                  value={c.by === 'team' ? c.value : ''}
                  disabled={busy !== null}
                  aria-label={`הבדיקה „${c.label}”`}
                  onChange={(e) => void setCheck(c.key, e.target.value === '' ? null : (e.target.value as 'yes' | 'no'))}
                >
                  <option value="">אוטו׳ ({CHECK_TEXT[c.auto]})</option>
                  <option value="yes">כן</option>
                  <option value="no">לא</option>
                </select>
              </li>
            ))}
          </ul>
          <p className="wplan__note">
            {sales.proposed !== sales.readiness ? `המערכת מציעה: ${READY_SHORT[sales.proposed]}. ` : ''}את המוכנות עצמה קובעים בטופס של המטרה. <Link to="/admin/task-templates">תבניות משימות P1</Link>
          </p>
        </details>
      </div>

      <h3 className="wplan__sub">
        <Icon name="flag" size={16} /> המטרה של השבוע <small>({formatDate(goal.week.from)} עד {formatDate(goal.week.to)})</small>
      </h3>
      <ul className="wplan__metrics">
        {goal.metrics.map((m) => (
          <li key={m.key}>
            <small>{m.label}</small>
            <b>{m.value === null ? 'אין נתון' : num(m.value, m.key)}</b>
            <span>{m.target === null ? 'בלי יעד' : `יעד ${num(m.target, m.key)} · ${m.targetFrom ? TARGET_FROM[m.targetFrom] : ''}`}</span>
            {m.how && <span className="wplan__how">{m.how}</span>}
          </li>
        ))}
      </ul>
      <p className="wplan__note">
        הלקוח רואה: „{goal.headline}” · {MODES.find((x) => x.value === goal.mode)?.label}. המספרים מגיעים מה־CRM ומהכספים של הלקוח. כשאין נתון, כתוב „אין נתון” ולא מספר.
        {goal.note ? ` ${goal.note}` : ''}
      </p>

      <details className="wplan__fold" open={goalOpen} onToggle={(e) => setGoalOpen(e.currentTarget.open)}>
        <summary>
          <Icon name="edit" size={15} /> קביעת המטרה והיעדים של השבוע
        </summary>
      <form className="wplan__form" onSubmit={(e) => void saveGoal(e)}>
        <fieldset className="wplan__modes">
          <legend className="field__label">מי קובע את היעדים</legend>
          {MODES.map((m) => (
            <label key={m.value}>
              <input type="radio" name="goal-mode" value={m.value} checked={mode === m.value} onChange={() => setMode(m.value)} /> {m.label}
            </label>
          ))}
        </fieldset>
        <small className="wplan__hint">{MODES.find((m) => m.value === mode)?.hint}</small>
        <div className="wplan__row">
          <label className="field wplan__wide">
            <span className="field__label">המוכנות של הלקוח</span>
            <select className="select" value={readiness} onChange={(e) => setReadiness(e.target.value as Setting['readiness'])}>
              {READINESS.map((r) => (
                <option key={r.value} value={r.value}>
                  {r.label}
                </option>
              ))}
            </select>
          </label>
          <label className="field wplan__wide">
            <span className="field__label">
              המטרה במשפט אחד <small>(ריק = ניסוח אוטומטי לפי המוכנות)</small>
            </span>
            <input className="input" value={headline} maxLength={200} onChange={(e) => setHeadline(e.target.value)} placeholder={goal.headlineBy === 'auto' ? goal.headline : 'למשל: לסגור לקוח ראשון'} />
          </label>
        </div>
        <div className="wplan__row">
          {GOAL_FIELDS.map((f) => {
            const proposed = goal.proposal[f.key]
            return (
              <label key={f.key} className="field wplan__target">
                <span className="field__label">{f.label}</span>
                <input
                  className="input"
                  type="number"
                  inputMode="numeric"
                  min={0}
                  value={mode === 'auto' ? '' : targets[f.key]}
                  disabled={mode === 'auto'}
                  onChange={(e) => setTargets({ ...targets, [f.key]: e.target.value })}
                  placeholder={proposed !== null ? `${proposed} (הצעה)` : 'בלי יעד'}
                />
              </label>
            )
          })}
        </div>
        <div className="wplan__actions">
          <button type="submit" className="btn btn--primary btn--sm" disabled={busy !== null}>
            {busy === 'goal' ? <span className="spinner" /> : <Icon name="check" size={15} />} שמירת המטרה השבועית
          </button>
          {saved && (
            <small className="wplan__saved" role="status">
              נשמר{goal.setBy ? ` · ${goal.setBy}` : ''}
            </small>
          )}
          <small className="wplan__hint">ההצעה מחושבת מהמחיר, מיעד ההכנסה ומיחסי ההמרה של הלקוח. כשאין נתון, נכתב שזו נקודת התחלה.</small>
        </div>
      </form>
      </details>

      <h3 className="wplan__sub">
        <Icon name="list" size={16} /> המשימות של היום אצל הלקוח
        <small>
          {today.total > 0 ? `הושלמו ${today.done} מתוך ${today.total}` : 'אין משימות פתוחות'}
          {today.budget ? ` · זמן ליום: ${minutesText(today.budget)}` : ''}
        </small>
      </h3>
      {today.picks.length === 0 ? (
        <p className="empty-note">אין ללקוח משימה פתוחה להיום.</p>
      ) : (
        <ol className="wplan__today">
          {today.picks.map((p) => (
            <li key={p.key} className={p.done ? 'is-done' : ''}>
              <AdminLevel level={p.level} manual />
              <span className="wplan__title">{p.title}</span>
              <small>
                {minutesText(p.minutes)} · {p.trackLabel}
                {p.done ? ' · בוצע' : p.stuck ? ` · תקועה ${p.carried} ימים` : p.carried > 0 ? ` · עברה מ־${p.carried === 1 ? 'אתמול' : `${p.carried} ימים`}` : ''}
              </small>
            </li>
          ))}
        </ol>
      )}
      {today.later > 0 && <p className="wplan__note">עוד {today.later} משימות פתוחות מחכות בהמשך השבוע. הלקוח לא רואה אותן כעומס מיידי.</p>}

      {days.length > 0 && (
        <details className="wplan__fold">
          <summary>
            <Icon name="clock" size={15} /> הימים האחרונים: כמה תוכנן, כמה בוצע ומה תקוע
          </summary>
          <ul className="wplan__days">
            {days.map((d) => (
              <li key={d.day}>
                <b>{formatDate(d.day)}</b>
                <span>
                  {d.done} מתוך {d.planned}
                </span>
                {d.stuck.length > 0 && <small className="wplan__stuck">תקוע: {d.stuck.map((s) => `„${s.title}” (${s.days} ימים)`).join(' · ')}</small>}
              </li>
            ))}
          </ul>
        </details>
      )}

      <h3 className="wplan__sub">
        <Icon name="star" size={16} /> כל המשימות, לפי חשיבות <small>({tasks.length} פתוחות)</small>
      </h3>
      {tasks.length === 0 ? (
        <p className="empty-note">אין ללקוח משימות פתוחות.</p>
      ) : (
        <ul className="wplan__tasks">
          {shown.map((t) => (
            <li key={t.id}>
              <select
                className={`select wplan__level adm-level--${t.level}`}
                value={t.levelManual ? t.level : ''}
                disabled={busy !== null}
                aria-label={`רמת החשיבות של „${t.title}”`}
                onChange={(e) => void setLevel(t.id, e.target.value === '' ? null : (Number(e.target.value) as TaskLevel))}
              >
                <option value="">P{t.levelAuto} · אוטו׳</option>
                {LEVELS.map((l) => (
                  <option key={l.level} value={l.level} title={l.what}>
                    P{l.level} · {l.name}
                  </option>
                ))}
              </select>
              <span className="wplan__title">
                {t.title}
                <small>
                  {t.from} · {t.trackLabel} · {t.stateLabel}
                  {t.due ? ` · עד ${formatDate(t.due)}` : ''}
                  {t.merged > 1 ? ` · ${t.merged} משימות דומות אוחדו לאחת` : ''}
                </small>
              </span>
            </li>
          ))}
        </ul>
      )}
      {tasks.length > SHOWN && (
        <button type="button" className="adm-link-btn" onClick={() => setShowAll(!showAll)}>
          <Icon name={showAll ? 'chevronUp' : 'chevronDown'} size={14} /> {showAll ? 'פחות' : `הצג עוד ${tasks.length - SHOWN}`}
        </button>
      )}
      <p className="wplan__note">P1 יצירת הכנסות · P2 חסם עסקי קריטי · P3 צמיחה ובניית העסק · P4 שיפורים שאינם דחופים. הרמה נקבעת אוטומטית לפי כלל, ואתם יכולים לשנות אותה בכל משימה.</p>
    </section>
  )
}
