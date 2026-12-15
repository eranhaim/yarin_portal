import { Link } from 'react-router'
import { Icon } from '../../components/Icon'
import type { CoachReviewPage } from '../../lib/coachReview'
import { formatDate, formatDateTime } from '../../lib/format'
import './coachReview.css'

// The coach's review as the customer reads it (Dor's document, part 4): what we worked on, what we decided, the
// tasks, and the goal. The coach's preview shows the same card before the publish.

const TONE = { approve: 'success', return: 'warn', section: 'warn' } as const
const FROM = { coach: '', examiner: 'מהבדיקה האוטומטית, באישור המלווה', answer: 'ניסוח מוצע של המלווה' } as const

export function CoachReviewCard({ review, preview = false }: { review: CoachReviewPage; preview?: boolean }) {
  const must = review.feedback.filter((f) => f.level === 'must')
  const nice = review.feedback.filter((f) => f.level !== 'must')
  return (
    <article className="crv" aria-label="הבדיקה של המלווה">
      <header className="crv__head">
        <p className="crv__kicker">
          {review.by ? `${review.by} בדק/ה` : 'בדיקה אישית'} · גרסה {review.version}
          {review.at && ` · ${formatDateTime(review.at)}`}
        </p>
        <h1>{review.title}</h1>
        {review.decisionLine && (
          <p className={`chip chip--${review.decision ? TONE[review.decision] : 'brand'}`}>
            {review.decisionLine}
            {review.decision === 'section' && review.section && `: ${review.section}`}
          </p>
        )}
      </header>

      {review.worked && (
        <section className="crv__area">
          <h2>על מה עבדנו</h2>
          <p className="crv__text">{review.worked}</p>
        </section>
      )}

      {review.decided && (
        <section className="crv__area">
          <h2>מה החלטנו</h2>
          <p className="crv__text">{review.decided}</p>
        </section>
      )}

      {review.tasks.length > 0 && (
        <section className="crv__area">
          <h2>המשימות</h2>
          <ul className="crv__tasks">
            {review.tasks.map((t, i) => (
              <li key={i}>
                <Icon name="check" size={16} />
                <span>
                  <strong>{t.title}</strong>
                  {t.description && <small>{t.description}</small>}
                  {t.dueAt && <small className="crv__due">עד {formatDate(t.dueAt)}</small>}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {review.goal && (
        <section className="crv__area">
          <h2>המטרה</h2>
          <p className="crv__text">{review.goal}</p>
        </section>
      )}

      {review.feedback.length > 0 && (
        <section className="crv__area">
          <h2>הערות על התשובות</h2>
          {[...must, ...nice].map((f, i) => (
            <div key={i} className={`crv__note crv__note--${f.level}`}>
              <p className="crv__note-head">
                <b className={`chip chip--${f.level === 'must' ? 'warn' : 'brand'}`}>{f.level === 'must' ? 'חובה לתקן' : 'המלצה'}</b>
                {f.label && <span>{f.label}</span>}
              </p>
              <p className="crv__text">{f.text}</p>
              <p className="crv__note-foot">
                {FROM[f.from] && <small>{FROM[f.from]}</small>}
                {f.fieldId && !preview && (
                  <Link to={`${review.taskLink}#field-${f.fieldId}`} className="crv__go">
                    לשדה <Icon name="chevronLeft" size={14} />
                  </Link>
                )}
              </p>
            </div>
          ))}
        </section>
      )}

      {!preview && (
        <Link to={review.taskLink} className="btn btn--primary btn--block">
          לעבודה במשימה
        </Link>
      )}
    </article>
  )
}
