import { Link } from 'react-router'
import { Icon } from '../../components/Icon'
import { formatDateTime, formatShortDateTime } from '../../lib/format'
import { minutesText } from '../../lib/tasks'
import { useToday } from './useToday'

// The critical zone on the home screen, over the 3D world: the next meeting with Yarin and Oren and the plan of the
// day (Yarin, 15 Dec): at most three main tasks for today, by importance, each one a link to the exact place where
// it is done. It reads the same plan as the work mode and as "המשימות שלי", so the three always agree.
// The card stays small, so the street stays in view: a phone shows the count, the next open task and one link to
// the full plan of the day; a wide screen shows the three tasks in one line each.

export function FollowCard({ onWorkMode }: { onWorkMode: () => void }) {
  const { data } = useToday()
  // The card is extra: without it the home screen still works.
  if (!data || (data.picks.length === 0 && !data.nextMeeting)) return null
  const { picks, nextMeeting: meeting } = data
  // The open tasks first, so a phone (one row) shows what is next and not what is done.
  const rows = [...picks.filter((p) => !p.done), ...picks.filter((p) => p.done)]
  const allDone = picks.length > 0 && data.done === picks.length

  return (
    <section className="follow-card" aria-label="תוכנית היום שלכם">
      <p className="follow-card__eyebrow">
        <Icon name="flag" size={15} />
        <span className="follow-card__label-wide">{picks.length === 0 ? 'היום שלכם' : picks.length === 1 ? 'המשימה שלכם להיום' : `${picks.length} המשימות שלכם להיום`}</span>
        <span className="follow-card__label-narrow">היום</span>
        {picks.length > 0 && (
          <span className={`follow-card__count${allDone ? ' is-done' : ''}`} title={`הושלמו ${data.done} מתוך ${picks.length}`}>
            {data.done}/{picks.length}
          </span>
        )}
        <button type="button" className="follow-card__all follow-card__plan" onClick={onWorkMode}>
          תוכנית היום
          <Icon name="arrowLeft" size={14} />
        </button>
      </p>
      {meeting && (
        <Link to="/coaching" className="follow-card__meeting">
          <Icon name="clock" size={15} />
          <span>
            <small>הפגישה הבאה עם {meeting.with}</small>
            <b className="follow-card__meeting-wide">{formatDateTime(meeting.at)}</b>
            <b className="follow-card__meeting-narrow">פגישה: {formatShortDateTime(meeting.at)}</b>
          </span>
        </Link>
      )}
      {meeting?.url && new Date(meeting.at).getTime() - Date.now() < 86_400_000 && (
        <a className="btn btn--sm btn--primary follow-card__join" href={meeting.url} target="_blank" rel="noreferrer">
          <Icon name="external" size={14} /> הצטרפות לפגישה ב-Google Meet
        </a>
      )}
      {rows.length > 0 && (
        <ol className="follow-card__list">
          {rows.map((p) => (
            <li key={p.key}>
              <Link to={p.where.path} className={`follow-card__item${p.done ? ' is-done' : ''}`} title={p.why || p.output}>
                <span className="follow-card__title">{p.title}</span>
                <Icon name={p.done ? 'check' : 'chevronLeft'} size={16} />
                <small className={`follow-card__due follow-card__meta${p.stuck ? ' is-warn' : ''}`}>
                  P{p.level} · {p.done ? p.stateLabel : p.stuck ? `מחכה ${p.carried} ימים` : minutesText(p.minutes)}
                </small>
              </Link>
            </li>
          ))}
        </ol>
      )}
      {data.later > 0 && (
        <Link to="/tasks" className="follow-card__all follow-card__all--week">
          עוד {data.later} בהמשך השבוע
        </Link>
      )}
    </section>
  )
}
