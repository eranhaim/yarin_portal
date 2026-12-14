import { useEffect, useState } from 'react'
import { Icon } from '../../components/Icon'
import { PerformanceView, SummaryText } from '../../components/performance/PerformanceView'
import { api, errorMessage } from '../../lib/api'
import { dayLabel } from '../../lib/business'
import { CONTENT_STAT_LABEL, CONTENT_STATS } from '../../lib/content'
import { formatDate } from '../../lib/format'
import { videosText, type AdminPerformanceData } from '../../lib/performance'

// One customer's content performance, for Yarin and Oran, read-only: the same counted comparison that the customer
// sees ("מה עובד אצלי"), the numbers of every published post with their origin, the AI summary that the customer
// asked for, and what the summaries cost. From the CRM only counts: the customer's leads stay theirs.

const PAGE = 15

export function ContentPerformancePanel({ customerId }: { customerId: string }) {
  const [data, setData] = useState<AdminPerformanceData | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [all, setAll] = useState(false)

  useEffect(() => {
    let cancelled = false
    api<AdminPerformanceData>(`/admin/customers/${customerId}/content-performance`)
      .then((res) => !cancelled && setData(res))
      .catch((err) => !cancelled && setError(errorMessage(err)))
    return () => {
      cancelled = true
    }
  }, [customerId])

  if (error) return <p className="empty-note">לא הצלחנו לטעון את ביצועי התוכן: {error}</p>
  if (!data) return null
  const { insight, posts, summary, ai } = data
  if (insight.published === 0) return null
  const shown = all ? posts : posts.slice(0, PAGE)
  const number = (value: number | null) => (value === null ? '—' : value.toLocaleString('he-IL'))

  return (
    <div className="perf-admin">
      <h4 className="perf-admin__title">
        <Icon name="trendUp" size={16} /> מה עובד אצל הלקוח
      </h4>
      <PerformanceView insight={insight} light team>
        {summary && (
          <section className="pw-ai" aria-label="סיכום AI">
            <h4 className="pw__title">
              <Icon name="sparkles" size={16} />
              סיכום ה־AI שהלקוח קיבל
            </h4>
            <SummaryText summary={summary} />
          </section>
        )}
      </PerformanceView>
      {ai.runs > 0 && (
        <p className="perf-admin__cost">
          סיכומי AI: {ai.runs.toLocaleString('he-IL')}, בעלות מוערכת של ${ai.costUsd.toFixed(3)}
          {ai.lastAt ? `. האחרון ב־${formatDate(ai.lastAt)}` : ''}.
        </p>
      )}

      <h4 className="perf-admin__title">
        <Icon name="list" size={16} /> המספרים של כל סרטון <small>({videosText(posts.length)})</small>
      </h4>
      <div className="biz-tools__wrap">
        <table className="biz-tools__table perf-admin__table">
          <thead>
            <tr>
              <th scope="col">סרטון</th>
              <th scope="col">פורסם</th>
              {CONTENT_STATS.map((k) => (
                <th key={k} scope="col">
                  {CONTENT_STAT_LABEL[k]}
                </th>
              ))}
              <th scope="col">לידים ב־CRM</th>
              <th scope="col">עסקאות</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((p) => (
              <tr key={p.id}>
                <th scope="row" title={p.title}>
                  {p.title}
                  <small>{[p.groups.videoType?.title, p.groups.template?.title, p.groups.hookFamily?.title, p.groups.visual?.title].filter(Boolean).join(' · ') || 'בלי בחירות בכרטיס'}</small>
                </th>
                <td>{dayLabel(p.publishOn)}</td>
                {CONTENT_STATS.map((k) => (
                  <td key={k}>
                    {number(p.stats[k])}
                    {p.from[k] === 'auto' && (
                      <span className="perf-admin__auto" title="נמשך אוטומטית">
                        אוטו׳
                      </span>
                    )}
                  </td>
                ))}
                <td>{p.crm.leads ? p.crm.leads.toLocaleString('he-IL') : '—'}</td>
                <td>{p.crm.leads ? p.crm.won.toLocaleString('he-IL') : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="perf-admin__cost">
        {insight.totals.auto === 1 ? 'מספר אחד נמשך אוטומטית (מסומן), והשאר הוקלדו בידי הלקוח.' : insight.totals.auto > 1 ? `${insight.totals.auto.toLocaleString('he-IL')} מספרים נמשכו אוטומטית (מסומנים), והשאר הוקלדו בידי הלקוח.` : 'כל המספרים הוקלדו בידי הלקוח.'} מקף = לא נרשם.
      </p>
      {posts.length > PAGE && (
        <button type="button" className="btn btn--sm btn--ghost" onClick={() => setAll((v) => !v)}>
          {all ? 'הצגת פחות' : `הצגת כל ${posts.length} הסרטונים`}
        </button>
      )}
    </div>
  )
}
