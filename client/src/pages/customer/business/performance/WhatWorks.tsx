import { useState } from 'react'
import { Icon } from '../../../../components/Icon'
import { PerformanceView, SummaryText } from '../../../../components/performance/PerformanceView'
import { api, errorMessage } from '../../../../lib/api'
import type { PerformanceData, PerfSummary } from '../../../../lib/performance'

// "What works for me" on the customer's results screen: the counted comparison of their own posts, and the optional
// AI summary of it. The summary is written only when the customer asks, and nothing here needs the AI to work.

type Props = {
  data: PerformanceData | null
  error: string | null
  /** A new summary was written. */
  onSummary: (summary: PerfSummary) => void
  /** Opens the first published post without numbers; absent when every post has numbers. */
  onAddNumbers?: () => void
}

export function WhatWorks({ data, error, onSummary, onAddNumbers }: Props) {
  const [busy, setBusy] = useState(false)
  const [aiError, setAiError] = useState('')

  async function write() {
    setBusy(true)
    setAiError('')
    try {
      const res = await api<{ summary: PerfSummary }>('/me/content/performance/summary', { method: 'POST' })
      onSummary(res.summary)
    } catch (err) {
      setAiError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  const summary = data?.summary ?? null
  const canWrite = Boolean(data?.ai.works && data.insight.enough)
  return (
    <section className="cnt-block cnt-works" aria-labelledby="cnt-works-title">
      <h3 id="cnt-works-title" className="cnt-block__title">
        <Icon name="trendUp" size={16} />
        מה עובד אצלי
      </h3>
      {error ? (
        <p className="cnt-block__note" role="alert">
          לא הצלחנו לטעון את ההשוואה: {error}
        </p>
      ) : !data ? (
        <p className="cnt-block__note" aria-live="polite">
          טוען את ההשוואה…
        </p>
      ) : (
        <PerformanceView insight={data.insight} onAddNumbers={onAddNumbers}>
          {(summary || canWrite) && (
            <section className="pw-ai" aria-label="סיכום AI">
              <h4 className="pw__title">
                <Icon name="sparkles" size={16} />
                סיכום וצעדים להמשך
              </h4>
              {summary ? <SummaryText summary={summary} /> : <p>ה־AI מנסח במילים פשוטות את ההשוואה שכאן, ומציע 2-3 צעדים לשבועיים הקרובים. הוא רואה רק את המספרים שלך, ולא מוסיף מספרים או הבטחות משלו.</p>}
              {canWrite && (!summary || !summary.fresh) && (
                <button type="button" className="btn btn--sm btn--primary" onClick={write} disabled={busy}>
                  <Icon name={summary ? 'refresh' : 'sparkles'} size={15} />
                  {busy ? 'כותב…' : summary ? 'עדכון הסיכום לפי המספרים החדשים' : 'כתיבת סיכום'}
                </button>
              )}
              {aiError && (
                <p className="pw-ai__error" role="alert">
                  {aiError}
                </p>
              )}
            </section>
          )}
        </PerformanceView>
      )}
    </section>
  )
}
