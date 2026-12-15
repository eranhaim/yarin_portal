import { useEffect, useState, type CSSProperties } from 'react'
import { Link } from 'react-router'
import { Icon } from '../../components/Icon'
import { api } from '../../lib/api'
import { formatDateTime } from '../../lib/format'
import { DISTRICT_COLORS, missionLabel, RESULT_LABEL, SKILL_META } from '../../lib/game'
import type { GameSummary, ProgressExtras } from '../../lib/types'
import { useCustomer } from './customerContext'
import { LearningTabs } from './learning/LearningTabs'
import { ProgressPanel } from './learning/ProgressPanel'
import './learning/progress.css'
import './metrics.css'
import { NoPlan } from './NoPlan'

// "ההתקדמות שלי" (PDF task 10): learning, doing and business results, each with what it means and the next step.
// Then the route. XP, the level and the skills stay, smaller, at the end.

export function LearningPage() {
  const { me, plan, game } = useCustomer()
  const [extras, setExtras] = useState<ProgressExtras | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let live = true
    api<ProgressExtras>('/me/progress')
      .then((res) => live && setExtras(res))
      .catch(() => live && setFailed(true))
    return () => {
      live = false
    }
  }, [])
  if (!plan) return <NoPlan name={me.name} />
  if (!game) {
    return (
      <div className="page-loader">
        <span className="spinner" />
      </div>
    )
  }
  return (
    <div className="metric metric--learn">
      <LearningTabs />
      <header className="learn-head">
        <span className="gta-eyebrow">ההתקדמות שלי</span>
        <h1 className="gta-title">איפה אתם עומדים, ומה הצעד הבא</h1>
        <p>שלושה דברים נמדדים כאן, כל אחד בנפרד: מה למדתם, מה עשיתם עם זה בעסק, ומה השתנה בתוצאות מאז שהתחלתם.</p>
      </header>

      <ProgressPanel plan={plan} game={game} extras={extras} failed={failed} />

      <section className="panel">
        <div className="panel__head">
          <div>
            <h2>המסלול שלי</h2>
            <p>
              {plan.route.track ? (
                <>
                  {plan.route.track.label} · {plan.route.track.focus}
                </>
              ) : (
                'אחרי האבחון תקבלו מסלול שמתאים לסוג העסק שלכם.'
              )}
            </p>
          </div>
          <Link to="/diagnosis" className="btn btn--sm btn--ghost-light">
            {plan.route.diagnosed ? 'האבחון שלי' : 'לאבחון'}
          </Link>
        </div>
        <ol className="road">
          {plan.chapters.map((chapter, i) => (
            <li key={chapter.id} className={`road__level road__level--${chapter.state}`} style={{ '--c': DISTRICT_COLORS[i % DISTRICT_COLORS.length] } as CSSProperties}>
              <div className="road__head">
                <span className="road__num">{chapter.state === 'completed' ? <Icon name="check" size={15} /> : chapter.state === 'locked' ? <Icon name="lock" size={14} /> : i + 1}</span>
                <b>{chapter.title}</b>
                <small>
                  {chapter.completedCount}/{chapter.tasks.length}
                </small>
              </div>
              <ul>
                {chapter.tasks.map((task, k) => {
                  const label = missionLabel(task.title, k + 1)
                  const special = (task.tracks?.length ?? 0) > 0
                  const inner = (
                    <>
                      <span className={`road__dot${task.completed ? ' is-done' : ''}${plan.focus.taskId === task.id ? ' is-now' : ''}`} />
                      <span className="road__title">
                        {label.label}
                        {special && <em>במסלול שלכם</em>}
                      </span>
                      {task.worksheetState?.result && <small>{RESULT_LABEL[task.worksheetState.result]}</small>}
                    </>
                  )
                  return (
                    <li key={task.id}>{chapter.state === 'locked' ? <span className="road__task">{inner}</span> : <Link className="road__task" to={`/level/${chapter.id}/task/${task.id}`}>{inner}</Link>}</li>
                  )
                })}
              </ul>
            </li>
          ))}
        </ol>
      </section>

      <XpStrip game={game} />
    </div>
  )
}

/** XP, the level and the streak in one line. The skills and the recent points open on a tap. */
function XpStrip({ game }: { game: GameSummary }) {
  const levelPercent = Math.round(((game.xp - game.floor) / Math.max(1, game.nextAt - game.floor)) * 100)
  return (
    <section className="xp-strip" aria-label="נקודות ורמה">
      <div className="xp-strip__level">
        <span>
          רמה <b>{game.level}</b>
        </span>
        <i style={{ '--p': `${levelPercent}%` } as CSSProperties} />
        <span>
          <b className="ltr">{game.xp}</b> XP · עוד {game.nextAt - game.xp} לרמה הבאה
        </span>
      </div>
      <span>
        <Icon name="flag" size={14} /> רצף: <b>{game.streak}</b> {game.streak === 1 ? 'יום' : 'ימים'}
      </span>
      <details>
        <summary>הסקילים והנקודות האחרונות</summary>
        <ul className="skills-grid">
          {game.skills.map((skill) => {
            const meta = SKILL_META[skill.key]
            const span = skill.nextAt === null ? 1 : Math.max(1, skill.nextAt - skill.floor)
            const pct = skill.nextAt === null ? 100 : Math.round(((skill.points - skill.floor) / span) * 100)
            return (
              <li key={skill.key} className="skill-card" style={{ '--c': meta.color } as CSSProperties}>
                <span className="skill-card__icon">
                  <Icon name={meta.icon} size={19} />
                </span>
                <div>
                  <strong>{skill.label}</strong>
                  <i className="skill-card__bar" style={{ '--p': `${pct}%` } as CSSProperties} />
                  <small>
                    {skill.points} נק׳{skill.nextAt !== null ? ` · עוד ${skill.nextAt - skill.points}` : ''}
                  </small>
                </div>
                <b>{skill.level}</b>
              </li>
            )
          })}
        </ul>
        {game.recent.length > 0 && (
          <ul className="xp-feed">
            {game.recent.slice(0, 8).map((e) => (
              <li key={e.id} style={{ '--c': SKILL_META[e.skill]?.color } as CSSProperties}>
                <b>+{e.points}</b>
                <span>{e.label}</span>
                <small>{formatDateTime(e.at)}</small>
              </li>
            ))}
          </ul>
        )}
      </details>
    </section>
  )
}
