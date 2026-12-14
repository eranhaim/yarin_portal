import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router'
import { AutoTextarea } from '../../../components/AutoTextarea'
import { Icon } from '../../../components/Icon'
import { api, errorMessage } from '../../../lib/api'
import { dayLabel } from '../../../lib/business'
import { googleSubscribeLink, webcalOf } from '../../../lib/calendar'
import { nearDay, weekDay } from '../../../lib/content'
import {
  clock,
  DAY_NAMES,
  DURATIONS,
  durationText,
  GOAL_FROM,
  GOAL_ICON,
  GOAL_KEYS,
  GOAL_LABEL,
  GOAL_MAX,
  GOAL_SHORT,
  hasGoal,
  loadRoutine,
  MAX_WINDOWS,
  minutesOf,
  putRoutine,
  WINDOW_ICON,
  WINDOW_KINDS,
  WINDOW_LABEL,
  WINDOW_SHORT,
  type Goal,
  type GoalKey,
  type RoutineView,
  type RoutineWeek,
  type WindowKind,
} from '../../../lib/routine'
import { BusinessTabs } from './BusinessTabs'
import './crm.css'
import './contentRoutine.css'

// The weekly content routine of lesson 07 (Yarin's 12/10 list, item 7): a working tool, not a form. The customer sets
// a weekly goal and fixed work windows; the windows go into their calendar; and the week shows what was planned
// against what was done, counted from content management. Nothing is reported by hand.

type Win = { key: string; kind: WindowKind; weekday: number; start: number; minutes: number }
type Saving = '' | 'saving' | 'saved' | 'error'

const SAVE_AFTER = 700
const NOTE_MAX = 1000
/** Where a new window starts, by its kind (the customer changes it at once). */
const FIRST: Record<WindowKind, { weekday: number; start: number; minutes: number }> = {
  ideas: { weekday: 0, start: 9 * 60, minutes: 30 },
  scripts: { weekday: 1, start: 9 * 60, minutes: 60 },
  shoot: { weekday: 3, start: 10 * 60, minutes: 120 },
  edit: { weekday: 4, start: 9 * 60, minutes: 60 },
}

let seq = 0
const newKey = () => `w${++seq}`
const range = (w: RoutineWeek) => `${dayLabel(w.start)}–${dayLabel(w.end)}`
const sortWins = (list: Win[]) => [...list].sort((a, b) => a.weekday - b.weekday || a.start - b.start)

function Meter({ k, done, planned }: { k: GoalKey; done: number; planned: number | null }) {
  const goal = planned ?? 0
  const met = goal > 0 && done >= goal
  const share = goal > 0 ? Math.min(100, Math.round((done / goal) * 100)) : done > 0 ? 100 : 0
  return (
    <li className={`rtn-meter${met ? ' is-met' : ''}${goal === 0 ? ' is-free' : ''}`}>
      <span className="rtn-meter__icon" aria-hidden>
        <Icon name={GOAL_ICON[k]} size={18} />
      </span>
      <span className="rtn-meter__text">
        <b>{GOAL_LABEL[k]}</b>
        <small>{GOAL_FROM[k]}</small>
      </span>
      <span className="rtn-meter__num">
        <b>{done}</b>
        {goal > 0 && <i> מתוך {goal}</i>}
      </span>
      <span className="rtn-meter__bar" aria-hidden>
        <span style={{ inlineSize: `${share}%` }} />
      </span>
      <span className="rtn-meter__state">
        {goal === 0 ? (
          'לא קבעתם יעד'
        ) : met ? (
          <>
            <Icon name="check" size={14} /> עמדתם ביעד
          </>
        ) : (
          `${goal - done === 1 ? 'חסר אחד' : `חסרים ${goal - done}`}`
        )}
      </span>
    </li>
  )
}

export function ContentRoutinePage() {
  const [view, setView] = useState<RoutineView | null>(null)
  const [loadError, setLoadError] = useState('')
  const [goal, setGoal] = useState<Goal>({ ideas: 0, scripts: 0, shoots: 0, published: 0 })
  const [wins, setWins] = useState<Win[]>([])
  const [saving, setSaving] = useState<Saving>('')
  const [error, setError] = useState('')
  const [notes, setNotes] = useState<Record<string, string>>({})
  const [noteState, setNoteState] = useState<Record<string, Saving>>({})
  const [feedUrl, setFeedUrl] = useState<string | null>(null)
  const [feedBusy, setFeedBusy] = useState(false)
  const [feedError, setFeedError] = useState('')
  const [copied, setCopied] = useState(false)

  const latest = useRef<{ goal: Goal; wins: Win[] }>({ goal, wins })
  const timer = useRef(0)
  const chain = useRef<Promise<unknown>>(Promise.resolve())
  const noteTimers = useRef(new Map<string, number>())

  useEffect(() => {
    api<RoutineView>('/me/content/routine')
      .then((v) => {
        putRoutine(v)
        setView(v)
        const list = v.windows.map((w) => ({ key: newKey(), kind: w.kind, weekday: w.weekday, start: w.start, minutes: w.minutes }))
        latest.current = { goal: v.goal, wins: list }
        setGoal(v.goal)
        setWins(list)
        setNotes(Object.fromEntries(v.weeks.map((w) => [w.start, w.note])))
      })
      .catch((err) => setLoadError(errorMessage(err)))
    const pending = noteTimers.current
    return () => {
      window.clearTimeout(timer.current)
      pending.forEach((t) => window.clearTimeout(t))
    }
  }, [])

  /** The goal and the windows are saved a moment after the last change, one save at a time. */
  function change(next: { goal?: Goal; wins?: Win[] }) {
    latest.current = { goal: next.goal ?? latest.current.goal, wins: next.wins ?? latest.current.wins }
    setGoal(latest.current.goal)
    setWins(latest.current.wins)
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => {
      chain.current = chain.current
        .catch(() => undefined)
        .then(async () => {
          const now = latest.current
          setSaving('saving')
          try {
            const res = await api<RoutineView>('/me/content/routine', {
              method: 'PUT',
              body: { goal: now.goal, windows: now.wins.map((w) => ({ kind: w.kind, weekday: w.weekday, start: w.start, minutes: w.minutes })) },
            })
            putRoutine(res)
            setView(res)
            setSaving('saved')
            setError('')
          } catch (err) {
            setSaving('error')
            setError(errorMessage(err))
          }
        })
    }, SAVE_AFTER)
  }

  const setCount = (k: GoalKey, n: number) => change({ goal: { ...latest.current.goal, [k]: Math.max(0, Math.min(GOAL_MAX, Math.round(n) || 0)) } })
  const setWin = (key: string, patch: Partial<Win>) => change({ wins: latest.current.wins.map((w) => (w.key === key ? { ...w, ...patch } : w)) })
  const addWin = (kind: WindowKind) => change({ wins: [...latest.current.wins, { key: newKey(), kind, ...FIRST[kind] }] })
  const removeWin = (key: string) => change({ wins: latest.current.wins.filter((w) => w.key !== key) })

  function setNote(week: string, note: string) {
    setNotes((n) => ({ ...n, [week]: note }))
    window.clearTimeout(noteTimers.current.get(week))
    noteTimers.current.set(
      week,
      window.setTimeout(async () => {
        noteTimers.current.delete(week)
        setNoteState((s) => ({ ...s, [week]: 'saving' }))
        try {
          await api<RoutineView>('/me/content/routine/note', { method: 'PUT', body: { week, note: note.trim() } })
          setNoteState((s) => ({ ...s, [week]: 'saved' }))
        } catch {
          setNoteState((s) => ({ ...s, [week]: 'error' }))
        }
      }, SAVE_AFTER),
    )
  }

  async function connect() {
    setFeedBusy(true)
    setFeedError('')
    try {
      const res = await api<{ url: string }>('/me/calendar/feed', { body: {} })
      setFeedUrl(res.url)
      void loadRoutine().then((v) => v && setView(v))
    } catch (err) {
      setFeedError(errorMessage(err))
    } finally {
      setFeedBusy(false)
    }
  }

  async function copy() {
    if (!feedUrl) return
    try {
      await navigator.clipboard.writeText(feedUrl)
      setCopied(true)
    } catch {
      setFeedError('ההעתקה לא הצליחה. סמנו את הקישור והעתיקו אותו.')
    }
  }

  if (loadError || !view) {
    return (
      <div className="metric metric--biz crm rtn">
        <BusinessTabs />
        {loadError ? (
          <p className="alert alert--error" role="alert">
            {loadError}
          </p>
        ) : (
          <p className="rtn-loading">
            <span className="spinner" aria-hidden /> טוענים את שגרת התוכן שלכם...
          </p>
        )}
      </div>
    )
  }

  const todayWd = weekDay(view.today)
  const week = view.weeks[0]
  const earlier = view.weeks.slice(1)
  const lessonPath = view.lesson?.chapterId ? `/level/${view.lesson.chapterId}/task/${view.lesson.taskId}` : null
  const sorted = sortWins(wins)
  const planned = hasGoal(goal) ? goal : null
  const endOfWeek = todayWd >= 4
  const metAll = planned !== null && week !== undefined && GOAL_KEYS.every((k) => planned[k] === 0 || week.done[k] >= planned[k])
  const anyEarlier = earlier.some((w) => w.planned || GOAL_KEYS.some((k) => w.done[k] > 0) || w.note)
  const next = view.next

  return (
    <div className="metric metric--biz crm rtn">
      <BusinessTabs />

      <header className="tool-head">
        <div className="tool-head__text">
          <span className="gta-eyebrow">שגרת התוכן · שיעור 07</span>
          <h1 className="gta-title">תוכן כחלק קבוע מהשבוע שלכם</h1>
          <p>קובעים יעד שבועי וחלונות עבודה קבועים. החלונות נכנסים ליומן, ובסוף השבוע רואים מה תכננתם מול מה שבאמת קרה, לפי ניהול התוכן. אין מה לדווח שוב.</p>
        </div>
        <div className="tool-head__actions">
          {lessonPath && (
            <Link className="btn btn--ghost" to={lessonPath}>
              <Icon name="arrowLeft" size={16} /> חזרה לשיעור 07
            </Link>
          )}
          <Link className="btn btn--ghost" to="/business/content">
            <Icon name="layers" size={16} /> ניהול תוכן
          </Link>
        </div>
      </header>

      {next && (
        <p className={`rtn-next${next.now ? ' is-now' : ''}`}>
          <span className="rtn-next__icon" aria-hidden>
            <Icon name={WINDOW_ICON[next.kind]} size={20} />
          </span>
          <span>
            <small>{next.now ? 'החלון שלכם פתוח עכשיו' : 'החלון הבא שלכם'}</small>
            <b>
              {next.now ? `${WINDOW_LABEL[next.kind]}, עד ${clock(next.start + next.minutes)}` : `${nearDay(next.day, view.today) === dayLabel(next.day) ? `יום ${DAY_NAMES[weekDay(next.day)]}` : nearDay(next.day, view.today)} ב־${clock(next.start)} · ${WINDOW_LABEL[next.kind]} (${durationText(next.minutes)})`}
            </b>
          </span>
          <Link className="btn btn--sm btn--game" to="/business/content">
            לעבודה
          </Link>
        </p>
      )}

      <div className="rtn-grid">
        {/* ---------- The weekly goal ---------- */}
        <section className="panel rtn-goal" aria-labelledby="rtn-goal-title">
          <header className="panel__head">
            <div>
              <h2 id="rtn-goal-title">
                <Icon name="target" size={20} /> היעד השבועי שלי
              </h2>
              <p>כמה אתם רוצים להספיק בשבוע רגיל. עדיף יעד קטן שעומדים בו.</p>
            </div>
          </header>
          <ul className="rtn-counts">
            {GOAL_KEYS.map((k) => (
              <li key={k}>
                <span className="rtn-counts__label">
                  <Icon name={GOAL_ICON[k]} size={16} />
                  {GOAL_LABEL[k]}
                </span>
                <span className="rtn-step">
                  <button type="button" className="icon-btn" onClick={() => setCount(k, goal[k] - 1)} disabled={goal[k] <= 0} aria-label={`פחות ${GOAL_LABEL[k]}`}>
                    −
                  </button>
                  <input
                    className="input"
                    inputMode="numeric"
                    value={goal[k]}
                    aria-label={`${GOAL_LABEL[k]} בשבוע`}
                    onFocus={(e) => e.currentTarget.select()}
                    onChange={(e) => setCount(k, Number(e.target.value.replace(/\D/g, '')))}
                  />
                  <button type="button" className="icon-btn" onClick={() => setCount(k, goal[k] + 1)} disabled={goal[k] >= GOAL_MAX} aria-label={`יותר ${GOAL_LABEL[k]}`}>
                    +
                  </button>
                </span>
              </li>
            ))}
          </ul>
        </section>

        {/* ---------- Planned against done ---------- */}
        {week && (
          <section className="panel rtn-week" aria-labelledby="rtn-week-title">
            <header className="panel__head">
              <div>
                <h2 id="rtn-week-title">
                  <Icon name="chart" size={20} /> {endOfWeek ? 'סיכום השבוע: תכנון מול ביצוע' : 'השבוע עד עכשיו: תכנון מול ביצוע'}
                </h2>
                <p>
                  {range(week)} · המספרים נספרים לבד מניהול התוכן.
                  {metAll && ' עמדתם בכל היעדים של השבוע.'}
                </p>
              </div>
            </header>
            <ul className="rtn-meters">
              {GOAL_KEYS.map((k) => (
                <Meter key={k} k={k} done={week.done[k]} planned={planned ? planned[k] : null} />
              ))}
            </ul>
            <label className="field rtn-note">
              <span className="field__label">מה הפריע או מה עזר השבוע? (לא חובה)</span>
              <AutoTextarea className="textarea" rows={2} maxLength={NOTE_MAX} value={notes[week.start] ?? ''} placeholder="למשל: הצילום נדחה בגלל לקוח, ובשבוע הבא אני מצלם בבוקר" onChange={(e) => setNote(week.start, e.target.value)} />
              <span className="rtn-saved" aria-live="polite">
                {noteState[week.start] === 'saving' ? 'שומרים...' : noteState[week.start] === 'saved' ? 'נשמר' : noteState[week.start] === 'error' ? 'השמירה לא הצליחה' : ''}
              </span>
            </label>
          </section>
        )}
      </div>

      {/* ---------- The work windows ---------- */}
      <section className="panel rtn-wins" aria-labelledby="rtn-wins-title">
        <header className="panel__head">
          <div>
            <h2 id="rtn-wins-title">
              <Icon name="clock" size={20} /> חלונות העבודה הקבועים
            </h2>
            <p>מתי בשבוע אתם מוצאים רעיונות, כותבים, מצלמים ועורכים. כל חלון חוזר כל שבוע ונכנס ליומן.</p>
          </div>
          <span className="rtn-saved" aria-live="polite">
            {saving === 'saving' ? 'שומרים...' : saving === 'saved' ? 'נשמר' : ''}
          </span>
        </header>
        {error && (
          <p className="field__error" role="alert">
            {error}
          </p>
        )}

        {wins.length === 0 ? (
          <p className="rtn-wins__none">עוד לא קבעתם חלונות. התחילו מחלון אחד לכל שלב, ושנו את היום והשעה כך שיתאימו לשבוע שלכם.</p>
        ) : (
          <ul className="rtn-rows">
            {wins.map((w) => (
              <li key={w.key} className={`rtn-row rtn-row--${w.kind}`}>
                <span className="rtn-row__icon" aria-hidden>
                  <Icon name={WINDOW_ICON[w.kind]} size={17} />
                </span>
                <label className="rtn-row__f rtn-row__kind">
                  <span>מה עושים</span>
                  <select className="select" value={w.kind} onChange={(e) => setWin(w.key, { kind: e.target.value as WindowKind })}>
                    {WINDOW_KINDS.map((k) => (
                      <option key={k} value={k}>
                        {WINDOW_LABEL[k]}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="rtn-row__f">
                  <span>יום</span>
                  <select className="select" value={w.weekday} onChange={(e) => setWin(w.key, { weekday: Number(e.target.value) })}>
                    {DAY_NAMES.map((name, i) => (
                      <option key={name} value={i}>
                        יום {name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="rtn-row__f">
                  <span>שעה</span>
                  <input
                    className="input"
                    type="time"
                    value={clock(w.start)}
                    onChange={(e) => {
                      const start = minutesOf(e.target.value)
                      if (start !== null) setWin(w.key, { start })
                    }}
                  />
                </label>
                <label className="rtn-row__f">
                  <span>משך</span>
                  <select className="select" value={w.minutes} onChange={(e) => setWin(w.key, { minutes: Number(e.target.value) })}>
                    {[...new Set([...DURATIONS, w.minutes])]
                      .sort((a, b) => a - b)
                      .map((m) => (
                        <option key={m} value={m}>
                          {durationText(m)}
                        </option>
                      ))}
                  </select>
                </label>
                <button type="button" className="icon-btn rtn-row__del" onClick={() => removeWin(w.key)} aria-label={`מחיקת החלון: ${WINDOW_LABEL[w.kind]}, יום ${DAY_NAMES[w.weekday]}`}>
                  <Icon name="trash" size={17} />
                </button>
              </li>
            ))}
          </ul>
        )}

        <div className="rtn-add" role="group" aria-label="הוספת חלון">
          <span>הוספת חלון:</span>
          {WINDOW_KINDS.map((k) => (
            <button key={k} type="button" className={`rtn-add__btn rtn-kind--${k}`} onClick={() => addWin(k)} disabled={wins.length >= MAX_WINDOWS}>
              <Icon name="plus" size={14} />
              {WINDOW_LABEL[k]}
            </button>
          ))}
          {wins.length >= MAX_WINDOWS && <small>עד {MAX_WINDOWS} חלונות בשבוע</small>}
        </div>

        {/* The week at a glance. */}
        {sorted.length > 0 && (
          <div className="rtn-table" aria-label="השבוע שלכם במבט אחד">
            {DAY_NAMES.map((name, i) => {
              const list = sorted.filter((w) => w.weekday === i)
              return (
                <div key={name} className={`rtn-day${i === todayWd ? ' is-today' : ''}${list.length ? '' : ' is-empty'}`}>
                  <b>
                    {name}
                    {i === todayWd && <i>היום</i>}
                  </b>
                  {list.map((w) => (
                    <span key={w.key} className={`rtn-slot rtn-kind--${w.kind}`}>
                      <Icon name={WINDOW_ICON[w.kind]} size={13} />
                      <span>
                        {clock(w.start)}–{clock((w.start + w.minutes) % 1440)}
                        <small>{WINDOW_SHORT[w.kind]}</small>
                      </span>
                    </span>
                  ))}
                </div>
              )
            })}
          </div>
        )}
      </section>

      {/* ---------- The calendar ---------- */}
      <section className="panel rtn-cal" aria-labelledby="rtn-cal-title">
        <header className="panel__head">
          <div>
            <h2 id="rtn-cal-title">
              <Icon name="calendar" size={20} /> החלונות ביומן שלכם
            </h2>
            <p>חלון שלא ביומן נדחק הצידה. ככה הם נכנסים אליו:</p>
          </div>
        </header>
        <ul className="rtn-cal__list">
          <li className="is-on">
            <Icon name="check" size={16} />
            <span>
              <b>ביומן של ניהול התוכן</b>
              החלונות מסומנים בכל יום שלהם, ליד ימי הצילום והפרסום. <Link to="/business/content">ליומן התוכן</Link>
            </span>
          </li>
          <li className={view.feed ? 'is-on' : ''}>
            <Icon name={view.feed ? 'check' : 'calendar'} size={16} />
            <span>
              <b>ביומן האישי (Google, אייפון או אאוטלוק)</b>
              {view.feed
                ? 'היומן שלכם מחובר בקישור האישי, והחלונות נכנסים אליו לבד ומתעדכנים כשאתם משנים אותם כאן.'
                : 'חברו פעם אחת את היומן שלכם בקישור אישי. החלונות, הפגישות ומשימות ההמשך ייכנסו אליו ויתעדכנו לבד.'}
              {view.feed && !feedUrl && (
                <>
                  {' '}
                  <Link to="/my-calendar">ניהול החיבור</Link>
                </>
              )}
            </span>
          </li>
        </ul>
        {feedUrl && (
          <div className="rtn-cal__made" role="status">
            <b>הקישור מוכן. הוא מוצג רק עכשיו, ואל תשתפו אותו.</b>
            <div className="rtn-cal__url">
              <input className="input" readOnly value={feedUrl} dir="ltr" onFocus={(e) => e.currentTarget.select()} aria-label="הקישור ליומן" />
              <button type="button" className="btn btn--sm btn--ghost-light" onClick={() => void copy()}>
                <Icon name={copied ? 'check' : 'copy'} size={14} /> {copied ? 'הועתק' : 'העתקה'}
              </button>
            </div>
            <div className="rtn-cal__acts">
              <a className="btn btn--sm btn--ghost-light" href={googleSubscribeLink(feedUrl)} target="_blank" rel="noreferrer">
                <Icon name="external" size={14} /> הוספה ל-Google Calendar
              </a>
              <a className="btn btn--sm btn--ghost-light" href={webcalOf(feedUrl)}>
                <Icon name="calendar" size={14} /> פתיחה באייפון או באאוטלוק
              </a>
            </div>
          </div>
        )}
        {feedError && (
          <p className="field__error" role="alert">
            {feedError}
          </p>
        )}
        <div className="rtn-cal__acts">
          {!view.feed && !feedUrl && (
            <button type="button" className="btn btn--game" onClick={() => void connect()} disabled={feedBusy}>
              {feedBusy ? <span className="spinner" aria-hidden /> : <Icon name="plus" size={16} />}
              חיבור היומן שלי
            </button>
          )}
          {view.windows.length > 0 && (
            <a className="btn btn--ghost-light" href="/api/me/content/routine/windows.ics" download="skillogani-content-windows.ics">
              <Icon name="download" size={16} /> הורדת החלונות כקובץ יומן
            </a>
          )}
        </div>
        {view.windows.length > 0 && !view.feed && <p className="rtn-cal__hint">הקובץ מוסיף ליומן את החלונות של 12 השבועות הקרובים. הוא לא מתעדכן לבד: אחרי שינוי בחלונות, הורידו אותו שוב או חברו את היומן.</p>}
      </section>

      {/* ---------- Earlier weeks ---------- */}
      <section className="panel rtn-past" aria-labelledby="rtn-past-title">
        <header className="panel__head">
          <div>
            <h2 id="rtn-past-title">
              <Icon name="list" size={20} /> השבועות הקודמים
            </h2>
            <p>מה תכננתם ומה קרה בפועל, שבוע אחרי שבוע.</p>
          </div>
        </header>
        {!anyEarlier ? (
          <p className="rtn-wins__none">כאן יופיע כל שבוע שעבר, עם היעד שלו ועם מה שבאמת נעשה בניהול התוכן.</p>
        ) : (
          <ul className="rtn-weeks">
            {earlier.map((w, i) => (
              <li key={w.start} className="rtn-pw">
                <div className="rtn-pw__head">
                  <b>{i === 0 ? 'השבוע שעבר' : range(w)}</b>
                  {i === 0 && <small>{range(w)}</small>}
                  {!w.planned && <small>עוד לא היה יעד</small>}
                </div>
                <ul className="rtn-pw__cells">
                  {GOAL_KEYS.map((k) => {
                    const goalN = w.planned?.[k] ?? 0
                    return (
                      <li key={k} className={goalN > 0 ? (w.done[k] >= goalN ? 'is-met' : 'is-short') : ''}>
                        <small>{GOAL_SHORT[k]}</small>
                        <b>
                          {w.done[k]}
                          {goalN > 0 && <i>/{goalN}</i>}
                        </b>
                      </li>
                    )
                  })}
                </ul>
                {i === 0 ? (
                  <label className="field rtn-note">
                    <span className="field__label">מה הפריע או מה עזר?</span>
                    <AutoTextarea className="textarea" rows={1} maxLength={NOTE_MAX} value={notes[w.start] ?? ''} onChange={(e) => setNote(w.start, e.target.value)} />
                    <span className="rtn-saved" aria-live="polite">
                      {noteState[w.start] === 'saving' ? 'שומרים...' : noteState[w.start] === 'saved' ? 'נשמר' : noteState[w.start] === 'error' ? 'השמירה לא הצליחה' : ''}
                    </span>
                  </label>
                ) : (
                  w.note && (
                    <p className="rtn-pw__note" dir="auto">
                      {w.note}
                    </p>
                  )
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      {view.sheet.linked && (
        <p className={`tool-note${view.sheet.own.length || view.sheet.closed ? ' tool-note--warn' : ''}`}>
          <Icon name="file" size={18} />
          <span>
            {view.sheet.closed
              ? 'העבודה של שיעור 07 כבר אושרה, ולכן הטבלאות שלה נשארות כמו שהן. השגרה נשמרת כאן.'
              : view.sheet.own.length
                ? `שיניתם ביד את ${view.sheet.own.length === 1 ? 'הטבלה' : 'הטבלאות'} ${view.sheet.own.map((t) => `״${t}״`).join(', ')} בשיעור 07, ולכן לא נגענו ${view.sheet.own.length === 1 ? 'בה' : 'בהן'}.`
                : 'החלונות ו״תכננתי מול ביצעתי״ של השבוע נכנסים לבד לטבלאות של שיעור 07. אין צורך למלא אותן ביד.'}{' '}
            {lessonPath && <Link to={lessonPath}>לשיעור 07</Link>}
          </span>
        </p>
      )}
    </div>
  )
}
