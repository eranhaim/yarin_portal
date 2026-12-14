import { Icon } from '../../../../components/Icon'
import type { ResearchUsage } from '../../../../lib/research'

const dayMonth = new Intl.DateTimeFormat('he-IL', { day: 'numeric', month: 'long' })

/** The first day of next month ("YYYY-MM-DD") as "1 בינואר". */
function resetDay(day: string): string {
  const [y, m, d] = day.split('-').map(Number)
  return y && m && d ? dayMonth.format(new Date(y, m - 1, d)) : ''
}

/** How many AI readings of calls are left this month. Without the AI, calls are still kept and findings added by hand. */
export function ReadingQuota({ usage, ai }: { usage: ResearchUsage; ai: boolean }) {
  if (!ai) {
    return <p className="alert alert--info">הבינה המלאכותית לא זמינה כרגע. אפשר לתעד שיחות ולהוסיף ממצאים ידנית, ולנתח את השיחות מאוחר יותר.</p>
  }
  const out = usage.left <= 0
  return (
    <p className={`rs-quota${out ? ' is-out' : ''}`} role="status">
      <Icon name={out ? 'alert' : 'sparkles'} size={15} />
      {usage.limit === 0
        ? 'ניתוח השיחות ב-AI סגור כרגע. אפשר לתעד שיחות ולהוסיף ממצאים ידנית.'
        : out
          ? `ניצלתם את ${usage.limit} ניתוחי ה-AI של החודש. המכסה מתחדשת ב־${resetDay(usage.resetsOn)}. אפשר להמשיך לתעד שיחות ולהוסיף ממצאים ידנית.`
          : `נשארו ${usage.left} ניתוחי AI של שיחות החודש (מתוך ${usage.limit}).`}
    </p>
  )
}
