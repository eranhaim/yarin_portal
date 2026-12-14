import { useEffect, useState } from 'react'
import { Icon } from '../../../components/Icon'
import { api } from '../../../lib/api'
import { resetLabel, usageLine, type ModelingUsage } from '../../../lib/modelingLibrary'
import './modelingLibrary.css'

// The monthly limit of the modeling (Stage 3), as the customer sees it: how many analyses are left this month,
// and a clear message when none are left. Without `usage` it reads the numbers itself; when they do not come,
// it shows nothing (the page works as before).

export function ModelingQuota({ usage: given }: { usage?: ModelingUsage }) {
  const [loaded, setLoaded] = useState<ModelingUsage | null>(null)

  useEffect(() => {
    if (given) return
    let alive = true
    api<{ usage: ModelingUsage }>('/me/modeling-usage')
      .then((res) => alive && setLoaded(res.usage))
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [given])

  const usage = given ?? loaded
  if (!usage) return null
  const out = usage.left <= 0
  const share = usage.limit > 0 ? Math.min(1, usage.used / usage.limit) : 1
  return (
    <section className={`mlib-quota${out ? ' is-out' : ''}`} aria-label="מכסת הניתוחים החודשית" role={out ? 'alert' : undefined}>
      <span className="mlib-quota__icon" aria-hidden="true">
        <Icon name={out ? 'lock' : 'sparkles'} size={18} />
      </span>
      <div className="mlib-quota__text">
        <b>{usageLine(usage)}</b>
        <small>
          {usage.limit <= 0
            ? 'פנו לצוות כדי לפתוח אותה.'
            : out
              ? `המכסה החודשית היא ${usage.limit === 1 ? 'ניתוח אחד' : `${usage.limit} ניתוחים`}, והיא מתחדשת ב־${resetLabel(usage)}. הניתוחים ששמרתם נשארים בספרייה.`
              : `השתמשתם ב־${usage.used} מתוך ${usage.limit}. המכסה מתחדשת ב־${resetLabel(usage)}.`}
        </small>
      </div>
      {usage.limit > 0 && (
        <span className="mlib-quota__bar" role="img" aria-label={`${usage.used} מתוך ${usage.limit} ניתוחים בשימוש`}>
          <i style={{ inlineSize: `${share * 100}%` }} />
        </span>
      )}
    </section>
  )
}
