import type { HumanComment } from '../../../lib/types'

// The comments of Yarin and Oren's check, like comments in a shared document: what is missing, why it matters to
// the business, how to fix it, and what the answer must contain to be approved. What blocks approval comes first.

export function HumanComments({ comments, labels = true }: { comments: HumanComment[]; labels?: boolean }) {
  if (comments.length === 0) return null
  const sorted = [...comments].sort((a, b) => Number(b.level === 'must') - Number(a.level === 'must'))
  return (
    <ul className="hc-list">
      {sorted.map((c, i) => (
        <li key={i} className={`hc is-${c.level}`}>
          <p className="hc__head">
            <b className="hc__tag">{c.level === 'must' ? 'חובה לתקן' : 'המלצה'}</b>
            {labels && <span className="hc__label">{c.label || 'כל העבודה'}</span>}
          </p>
          {c.quote && <blockquote className="hc__quote">„{c.quote}”</blockquote>}
          {c.problem && <p>{c.problem}</p>}
          {c.why && (
            <p>
              <b>למה זה חשוב: </b>
              {c.why}
            </p>
          )}
          {c.fix && (
            <p>
              <b>איך לתקן: </b>
              {c.fix}
            </p>
          )}
          {c.output && (
            <p className="hc__output">
              <b>כדי שיאושר: </b>
              {c.output}
            </p>
          )}
        </li>
      ))}
    </ul>
  )
}
