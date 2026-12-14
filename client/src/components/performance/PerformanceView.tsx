import { useState, type ReactNode } from 'react'
import { Icon } from '../Icon'
import { formatDate } from '../../lib/format'
import { DIMENSION_LABEL, METRIC_LABEL, METRIC_UNIT, metricValue, PERF_METRICS, STRENGTH_LABEL, videosText, type PerfDimension, type PerfFinding, type PerfInsight, type PerfMetric, type PerfSummary } from '../../lib/performance'
import './performance.css'

// "What works for me": the counted comparison of one customer's published posts, as the customer and the team see
// it. Everything here was counted by the server from that customer's own posts; this file only shows it.
// The bars use one color for the group and gray for "the rest", and every bar has its number beside it.

type Props = {
  insight: PerfInsight
  /** The team's screens are light; the customer's are dark. */
  light?: boolean
  /** Who reads: the customer ("שלך") or the team ("של הלקוח"). */
  team?: boolean
  /** Opens the first post without numbers (the customer's screen only). */
  onAddNumbers?: () => void
  /** The AI summary block, between the findings and the groups. */
  children?: ReactNode
}

export function PerformanceView({ insight, light = false, team = false, onAddNumbers, children }: Props) {
  const { measured, published, rules } = insight
  const compared = insight.findings.length + insight.weaker.length > 0
  return (
    <div className={`pw${light ? ' pw--light' : ''}`}>
      <p className="pw__basis">
        <Icon name="chart" size={15} />
        <span>
          {published === 0 ? (
            'עוד אין סרטונים שפורסמו.'
          ) : (
            <>
              ההשוואה נספרת מ־<b>{videosText(measured)}</b> עם מספרים, מתוך {published.toLocaleString('he-IL')} שפורסמו{team ? ' אצל הלקוח' : ''}.
              {insight.totals.auto === 1 ? ' מספר אחד נמשך אוטומטית, והשאר הוקלדו.' : insight.totals.auto > 1 ? ` ${insight.totals.auto.toLocaleString('he-IL')} מהמספרים נמשכו אוטומטית, והשאר הוקלדו.` : measured > 0 ? ' כל המספרים הוקלדו ידנית.' : ''}
            </>
          )}
        </span>
      </p>

      {!insight.enough ? (
        <div className="pw-wait">
          <b className="pw-wait__title">עוד אין מספיק נתונים</b>
          <p>
            כדי להשוות ביושר צריך מספרים של לפחות {rules.minMeasured} סרטונים. יש {measured.toLocaleString('he-IL')}, {insight.need === 1 ? 'חסר עוד אחד' : `חסרים עוד ${insight.need}`}. עד אז לא נסיק מסקנות
            ממעט מדי סרטונים.
          </p>
          <div className="pw-wait__meter" role="img" aria-label={`${measured} מתוך ${rules.minMeasured} סרטונים עם מספרים`}>
            {Array.from({ length: rules.minMeasured }, (_, i) => (
              <span key={i} className={i < measured ? 'is-on' : ''} />
            ))}
          </div>
          {onAddNumbers && insight.missing > 0 && (
            <button type="button" className="btn btn--sm btn--primary pw-wait__btn" onClick={onAddNumbers}>
              <Icon name="plus" size={15} />
              רישום מספרים לסרטון שפורסם
            </button>
          )}
        </div>
      ) : !compared ? (
        <div className="pw-wait">
          <b className="pw-wait__title">עדיין אין הבדל ברור</b>
          <p>
            {insight.untagged > 0
              ? `ב־${videosText(insight.untagged)} עם מספרים לא נבחרו סוג סרטון, תבנית כתיבה, הוק מהמחסן או קונספט ויזואלי, ולכן אין לפי מה להשוות. בחירה בכרטיס הסרטון (גם אחרי הפרסום) מוסיפה אותו להשוואה.`
              : `אף קבוצה של לפחות ${rules.minGroup} סרטונים לא שונה מספיק מהשאר. זו גם תשובה: כדאי לחזור על אותו סוג כמה פעמים, ולבדוק שוב.`}
          </p>
        </div>
      ) : (
        <>
          {insight.findings.length > 0 && (
            <section aria-label="מה עובד טוב יותר">
              <h4 className="pw__title">
                <Icon name="trendUp" size={16} />
                מה עובד טוב יותר
              </h4>
              <ul className="pw-finds">
                {insight.findings.map((f) => (
                  <Finding key={f.id} finding={f} />
                ))}
              </ul>
            </section>
          )}
          {insight.weaker.length > 0 && (
            <section aria-label="מה עובד פחות">
              <h4 className="pw__title pw__title--quiet">
                <Icon name="arrowDown" size={16} />
                מה עובד פחות
              </h4>
              <ul className="pw-finds pw-finds--weak">
                {insight.weaker.map((f) => (
                  <Finding key={f.id} finding={f} />
                ))}
              </ul>
            </section>
          )}
          {insight.untagged > 0 && (
            <p className="pw__hint">
              <Icon name="alert" size={14} />
              <span>ב־{videosText(insight.untagged)} עם מספרים לא נבחרו סוג סרטון, תבנית, הוק מהמחסן או קונספט ויזואלי. הם נספרים רק כ״שאר הסרטונים״.</span>
            </p>
          )}
        </>
      )}

      {children}

      {/* The groups show only when there is enough to compare: a bar invites a conclusion. */}
      {insight.enough && <Groups insight={insight} />}

      <details className="pw-how">
        <summary>איך זה מחושב</summary>
        <ul>
          <li>רק מהסרטונים {team ? 'של הלקוח הזה' : 'שלך'}, ורק ממספרים שנרשמו. מספר שלא נרשם נחשב לא ידוע, לא אפס.</li>
          <li>
            משווים קבוצה (למשל סוג סרטון) רק כשיש בה לפחות {rules.minGroup} סרטונים עם המספר, וגם בשאר. עם פחות מ־{rules.solid} בכל צד זה ״כיוון ראשוני״, ונדרש הבדל גדול יותר.
          </li>
          <li>צפיות, שמירות, שיתופים, תגובות, לייקים ועוקבים נמדדים בחציון, כדי שסרטון ויראלי אחד לא יכריע. שמירות ודומיהן נספרות לכל 1,000 צפיות.</li>
          <li>פניות ועסקאות נספרות בממוצע לסרטון. עסקאות נספרות רק מלידים שקושרו לסרטון ב־CRM.</li>
        </ul>
      </details>
    </div>
  )
}

function Finding({ finding: f }: { finding: PerfFinding }) {
  const max = Math.max(f.value, f.rest, 0.0001)
  const rows = [
    { name: `״${f.title}״`, value: f.value, n: f.posts, rest: false },
    { name: 'שאר הסרטונים', value: f.rest, n: f.others, rest: true },
  ]
  return (
    <li className="pw-find">
      <p className="pw-find__text">{f.text}</p>
      <div className="pw-find__bars">
        {rows.map((r) => (
          <div key={r.name} className="pw-bar" title={`${r.name}: ${metricValue(f.metric, r.value)} ${METRIC_UNIT[f.metric]}, לפי ${videosText(r.n)}`}>
            <span className="pw-bar__name">{r.name}</span>
            <span className="pw-bar__track" aria-hidden="true">
              <span className={`pw-bar__fill${r.rest ? ' pw-bar__fill--rest' : ''}`} style={{ inlineSize: `${Math.max((r.value / max) * 100, r.value > 0 ? 2 : 0)}%` }} />
            </span>
            <b className="pw-bar__value">{metricValue(f.metric, r.value)}</b>
          </div>
        ))}
      </div>
      {f.same.length > 0 && (
        <p className="pw-find__same">
          אלה בדיוק אותם סרטונים של {f.same.map((s) => `${DIMENSION_LABEL[s.dimension]} ״${s.title}״`).join(', ')}. מהמספרים אי אפשר לדעת מה מהם עושה את ההבדל.
        </p>
      )}
      <p className="pw-find__foot">
        <span className={`pw-badge pw-badge--${f.strength}`}>
          <Icon name={f.strength === 'solid' ? 'check' : 'clock'} size={12} />
          {STRENGTH_LABEL[f.strength]}
        </span>
        <span>
          {METRIC_UNIT[f.metric]} · {videosText(f.posts)} מול {f.others.toLocaleString('he-IL')}
        </span>
      </p>
    </li>
  )
}

/** Every group of one dimension by one number: a plain list of bars, also for groups that are too small to compare. */
function Groups({ insight }: { insight: PerfInsight }) {
  const dims = insight.dimensions.filter((d) => d.groups.some((g) => g.measured > 0))
  const first = insight.findings[0]?.dimension ?? dims.find((d) => d.groups.length > 1)?.key ?? dims[0]?.key
  const [dimKey, setDimKey] = useState<PerfDimension | undefined>(first)
  const [metric, setMetric] = useState<PerfMetric>(insight.findings.find((f) => f.dimension === first)?.metric ?? 'views')
  const dim = dims.find((d) => d.key === dimKey) ?? dims[0]
  if (!dim) return null
  const metrics = PERF_METRICS.filter((m) => dims.some((d) => d.groups.some((g) => g.values[m])))
  const shown = metrics.includes(metric) ? metric : 'views'
  const groups = dim.groups.filter((g) => g.measured > 0)
  const max = Math.max(0.0001, ...groups.map((g) => g.values[shown]?.value ?? 0))

  return (
    <section className="pw-groups" aria-label="כל הקבוצות">
      <div className="pw-groups__head">
        <h4 className="pw__title">
          <Icon name="layers" size={16} />
          כל הקבוצות
        </h4>
        <label className="pw-groups__metric">
          <span>מה למדוד</span>
          <select className="select" value={shown} onChange={(e) => setMetric(e.target.value as PerfMetric)}>
            {metrics.map((m) => (
              <option key={m} value={m}>
                {METRIC_LABEL[m]}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="pw-tabs" role="group" aria-label="לפי מה להשוות">
        {dims.map((d) => (
          <button key={d.key} type="button" className={`pw-tab${d.key === dim.key ? ' is-on' : ''}`} aria-pressed={d.key === dim.key} onClick={() => setDimKey(d.key)}>
            {d.label}
          </button>
        ))}
      </div>
      <ul className="pw-rows">
        {groups.map((g) => {
          const v = g.values[shown]
          const small = !v || v.n < insight.rules.minGroup
          return (
            <li key={g.id} className={`pw-bar pw-bar--row${small ? ' is-small' : ''}`} title={v ? `״${g.title}״: ${metricValue(shown, v.value)} ${METRIC_UNIT[shown]}, לפי ${videosText(v.n)}` : undefined}>
              <span className="pw-bar__name">
                {g.title}
                <small>{v ? `${videosText(v.n)}${small ? ' · מעט מדי להשוואה' : ''}` : 'אין מספר כזה'}</small>
              </span>
              <span className="pw-bar__track" aria-hidden="true">
                {v && <span className="pw-bar__fill" style={{ inlineSize: `${Math.max((v.value / max) * 100, v.value > 0 ? 2 : 0)}%` }} />}
              </span>
              <b className="pw-bar__value">{v ? metricValue(shown, v.value) : '—'}</b>
            </li>
          )
        })}
      </ul>
      <p className="pw__note">
        {METRIC_UNIT[shown]}. {dim.tagged < insight.measured ? `${dim.label} נבחר ב־${dim.tagged.toLocaleString('he-IL')} מתוך ${videosText(insight.measured)} עם מספרים.` : ''}
      </p>
    </section>
  )
}

/** The saved AI summary. It was written only from the counted comparison, and says when the numbers changed since. */
export function SummaryText({ summary }: { summary: PerfSummary }) {
  return (
    <div className="pw-sum">
      {summary.headline && <p className="pw-sum__head">{summary.headline}</p>}
      {summary.working.length > 0 && (
        <ul className="pw-sum__list">
          {summary.working.map((w) => (
            <li key={w}>{w}</li>
          ))}
        </ul>
      )}
      {summary.next.length > 0 && (
        <>
          <b className="pw-sum__label">צעדים לשבועיים הקרובים</b>
          <ol className="pw-sum__steps">
            {summary.next.map((s) => (
              <li key={s.title}>
                <b>{s.title}</b>
                {s.why && <span>{s.why}</span>}
              </li>
            ))}
          </ol>
        </>
      )}
      {summary.watch && (
        <p className="pw__hint">
          <Icon name="alert" size={14} />
          <span>{summary.watch}</span>
        </p>
      )}
      <p className="pw__note">
        נכתב ב־{formatDate(summary.at)} לפי {videosText(summary.measured)} עם מספרים.{!summary.fresh && ' המספרים השתנו מאז.'}
      </p>
    </div>
  )
}
