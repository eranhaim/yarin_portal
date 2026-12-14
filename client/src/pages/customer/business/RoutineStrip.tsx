import { useEffect, useRef } from 'react'
import { Link } from 'react-router'
import { Icon } from '../../../components/Icon'
import { dayLabel } from '../../../lib/business'
import { nearDay, weekDay } from '../../../lib/content'
import { clock, DAY_NAMES, GOAL_KEYS, GOAL_SHORT, hasGoal, loadRoutine, useRoutine, WINDOW_LABEL } from '../../../lib/routine'
import './contentRoutine.css'

// The strip on the content page: where the week stands against the weekly goal (lesson 07), the next work window,
// and the way into the hook practice of lesson 12. Both tools are their own pages.

export function RoutineStrip({ stamp }: { stamp: string }) {
  const routine = useRoutine()
  // The numbers of the week come from the cards: when a card moves, read them again (a moment later).
  const first = useRef(true)
  useEffect(() => {
    if (first.current) {
      first.current = false
      return
    }
    const t = window.setTimeout(() => void loadRoutine(), 1500)
    return () => window.clearTimeout(t)
  }, [stamp])

  const week = routine?.weeks[0]
  const planned = week?.planned && hasGoal(week.planned) ? week.planned : null
  const next = routine?.next
  const nextText = next
    ? next.now
      ? `החלון שלכם פתוח עכשיו: ${WINDOW_LABEL[next.kind]}`
      : `החלון הבא: ${nearDay(next.day, routine.today) === dayLabel(next.day) ? `יום ${DAY_NAMES[weekDay(next.day)]}` : nearDay(next.day, routine.today)} ב־${clock(next.start)} · ${WINDOW_LABEL[next.kind]}`
    : ''

  return (
    <nav className="rtn-strip" aria-label="כלי התוכן">
      {routine && (
        <Link className="rtn-strip__main" to="/business/content/routine">
          <span className="rtn-strip__icon" aria-hidden>
            <Icon name="clock" size={19} />
          </span>
          <span className="rtn-strip__text">
            <b>{routine.set ? nextText || 'שגרת התוכן השבועית שלכם' : 'קבעו יעד תוכן שבועי וחלונות עבודה קבועים'}</b>
            <small>{routine.set ? (planned ? 'השבוע, מול היעד שקבעתם:' : 'עוד לא קבעתם יעד שבועי') : 'החלונות נכנסים ליומן, ובסוף השבוע רואים תכנון מול ביצוע'}</small>
          </span>
          {routine.set && planned && week && (
            <ul className="rtn-strip__nums">
              {GOAL_KEYS.filter((k) => planned[k] > 0).map((k) => (
                <li key={k} className={week.done[k] >= planned[k] ? 'is-met' : ''}>
                  {GOAL_SHORT[k]}
                  <b>
                    {week.done[k]}/{planned[k]}
                  </b>
                </li>
              ))}
            </ul>
          )}
          <span className="rtn-strip__go" aria-hidden>
            <Icon name="chevronRight" size={18} />
          </span>
        </Link>
      )}
      <Link className="rtn-strip__side" to="/business/content/hook-practice">
        <span className="rtn-strip__icon" aria-hidden>
          <Icon name="sparkles" size={19} />
        </span>
        <span className="rtn-strip__text">
          <b>תרגול מחסן ההוקים</b>
          <small>שלוש פתיחות לכל תסריט</small>
        </span>
        <span className="rtn-strip__go" aria-hidden>
          <Icon name="chevronRight" size={18} />
        </span>
      </Link>
    </nav>
  )
}
