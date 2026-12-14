import { useEffect, useState } from 'react'
import { Icon } from '../../../components/Icon'
import { dayLabel, downloadCsv, monthBefore } from '../../../lib/business'
import { CONTENT_FORMAT_LABEL, CONTENT_PLATFORM_LABEL, CONTENT_STAT_LABEL, CONTENT_STATS, leadsText, shortCount } from '../../../lib/content'
import { errorMessage } from '../../../lib/api'
import { monthShort } from '../../../lib/game'
import { reloadPerformance, type PerformanceData } from '../../../lib/performance'
import type { ContentFormat, ContentItem } from '../../../lib/types'
import type { DialogFocus } from './ContentDialog'
import { WhatWorks } from './performance/WhatWorks'

// The results: what works for this customer (the counted comparison of their own posts), posts and views of the last
// 6 months, what worked best, and every post that went out with its numbers (the customer copies them from the app;
// a number that a connection brings later is marked as automatic).

type Props = {
  items: ContentItem[]
  today: string
  phone: boolean
  onOpen: (item: ContentItem, focus?: DialogFocus) => void
}

const PAGE = 50
const MONTHS = 6

const num = (value: number | null) => (value === null ? <span className="crm-none">—</span> : value.toLocaleString('he-IL'))

export function ContentResults({ items, today, phone, onOpen }: Props) {
  const [limit, setLimit] = useState(PAGE)
  // The comparison is counted by the server; it is read again when a post changes (new numbers, a new choice).
  const [perf, setPerf] = useState<PerformanceData | null>(null)
  const [perfError, setPerfError] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    reloadPerformance()
      .then((data) => {
        if (!live) return
        setPerf(data)
        setPerfError(null)
      })
      .catch((err) => live && setPerfError(errorMessage(err)))
    return () => {
      live = false
    }
  }, [items])
  const out = items.filter((i) => i.stage === 'published' && i.publishOn).sort((a, b) => b.publishOn!.localeCompare(a.publishOn!))

  if (out.length === 0) {
    return (
      <div className="crm-empty">
        <Icon name="chart" size={28} />
        <b>עוד אין פוסטים שפורסמו</b>
        <p>כשפוסט יוצא, סמנו אותו ״פורסם״ ורשמו כמה צפיות ופניות הוא הביא. כאן תראו מה עובד, ותדעו מה לעשות עוד.</p>
      </div>
    )
  }

  // ---------- The last 6 months ----------
  const months: string[] = []
  for (let m = today.slice(0, 7); months.length < MONTHS; m = monthBefore(m)) months.unshift(m)
  const perMonth = months.map((month) => {
    const posts = out.filter((i) => i.publishOn!.startsWith(month))
    const counted = posts.filter((i) => i.stats.views !== null)
    return {
      month,
      posts: posts.length,
      views: counted.length ? counted.reduce((sum, i) => sum + i.stats.views!, 0) : null,
      leads: posts.reduce((sum, i) => sum + (i.stats.leads ?? 0), 0),
    }
  })
  const maxViews = Math.max(1, ...perMonth.map((m) => m.views ?? 0))

  // ---------- What worked ----------
  const withViews = out.filter((i) => i.stats.views !== null)
  const best = [...withViews].sort((a, b) => b.stats.views! - a.stats.views!).slice(0, 3)
  const bestLeads = out.filter((i) => (i.stats.leads ?? 0) > 0).sort((a, b) => b.stats.leads! - a.stats.leads!)[0]
  const formats = new Map<ContentFormat, { posts: number; views: number }>()
  for (const i of withViews) {
    const f = formats.get(i.format) ?? { posts: 0, views: 0 }
    formats.set(i.format, { posts: f.posts + 1, views: f.views + i.stats.views! })
  }
  const byFormat = [...formats.entries()].map(([format, f]) => ({ format, posts: f.posts, average: Math.round(f.views / f.posts) })).sort((a, b) => b.average - a.average)
  const missing = out.filter((i) => i.stats.views === null).length
  const firstMissing = out.find((i) => i.stats.views === null)
  const crm = new Map((perf?.posts ?? []).filter((p) => p.crm.leads > 0).map((p) => [p.id, p.crm]))
  const crmText = (id: string) => {
    const c = crm.get(id)
    return c ? `ב־CRM: ${c.leads === 1 ? 'ליד אחד' : `${c.leads} לידים`}${c.won > 0 ? ` · ${c.won === 1 ? 'עסקה אחת' : `${c.won} עסקאות`}` : ''}` : ''
  }
  const anyAuto = out.some((i) => CONTENT_STATS.some((k) => i.statsFrom?.[k] === 'auto'))
  const stat = (i: ContentItem, k: (typeof CONTENT_STATS)[number]) =>
    i.statsFrom?.[k] === 'auto' && i.stats[k] !== null ? (
      <span className="cnt-auto" title="נמשך אוטומטית">
        {num(i.stats[k])}
        <Icon name="refresh" size={11} />
        <span className="visually-hidden">(אוטומטי)</span>
      </span>
    ) : (
      num(i.stats[k])
    )

  function exportCsv() {
    downloadCsv(`content-${today}.csv`, [
      ['פוסט', 'פורסם', 'סוג', 'פלטפורמה', ...CONTENT_STATS.map((k) => CONTENT_STAT_LABEL[k]), 'קישור', 'הוק'],
      ...out.map((i) => [i.title, i.publishOn, CONTENT_FORMAT_LABEL[i.format], CONTENT_PLATFORM_LABEL[i.platform], ...CONTENT_STATS.map((k) => i.stats[k]), i.link, i.hook]),
    ])
  }

  return (
    <div className="cnt-results">
      <WhatWorks
        data={perf}
        error={perfError}
        onSummary={(summary) => setPerf((p) => (p ? { ...p, summary } : p))}
        onAddNumbers={firstMissing ? () => onOpen(firstMissing, 'stats') : undefined}
      />
      <div className="cnt-results__grid">
        <section className="cnt-block" aria-labelledby="cnt-months-title">
          <h3 id="cnt-months-title" className="cnt-block__title">
            <Icon name="chart" size={16} />
            צפיות בחודש
          </h3>
          <ul className="cnt-months">
            {perMonth.map((m) => (
              <li key={m.month}>
                <span className="cnt-months__name">{monthShort(m.month)}</span>
                <span className="cnt-months__track" aria-hidden="true">
                  <span className="cnt-months__bar" style={{ inlineSize: `${((m.views ?? 0) / maxViews) * 100}%` }} />
                </span>
                <span className="cnt-months__value">
                  <b>{m.views === null ? '—' : shortCount(m.views)}</b>
                  <small>
                    {m.posts === 0 ? 'בלי פוסטים' : m.posts === 1 ? 'פוסט אחד' : `${m.posts} פוסטים`}
                    {m.leads > 0 && ` · ${leadsText(m.leads)}`}
                  </small>
                </span>
              </li>
            ))}
          </ul>
          <p className="cnt-block__note">צפיות של פוסטים שיצאו באותו חודש, לפי המספרים שרשמתם.</p>
        </section>

        <section className="cnt-block" aria-labelledby="cnt-best-title">
          <h3 id="cnt-best-title" className="cnt-block__title">
            <Icon name="trophy" size={16} />
            מה עבד הכי טוב
          </h3>
          {best.length === 0 ? (
            <p className="cnt-block__note">רשמו צפיות לפוסטים שפורסמו, ונראה לכם כאן מה עבד הכי טוב.</p>
          ) : (
            <>
              <ol className="cnt-best">
                {best.map((i, n) => (
                  <li key={i.id}>
                    <span className="cnt-best__rank">{n + 1}</span>
                    <button type="button" className="cnt-best__open" onClick={() => onOpen(i)}>
                      <b>{i.title}</b>
                      <small>
                        {CONTENT_FORMAT_LABEL[i.format]} · {dayLabel(i.publishOn!)}
                      </small>
                    </button>
                    <span className="cnt-best__value">{shortCount(i.stats.views!)} צפיות</span>
                  </li>
                ))}
              </ol>
              {bestLeads && (
                <p className="cnt-block__line">
                  <Icon name="users" size={15} />
                  <span>
                    הכי הרבה פניות: <b>״{bestLeads.title}״</b> ({leadsText(bestLeads.stats.leads!)})
                  </span>
                </p>
              )}
              {byFormat.length > 1 && (
                <ul className="cnt-formats" aria-label="ממוצע צפיות לפי סוג">
                  {byFormat.map((f) => (
                    <li key={f.format}>
                      <span>{CONTENT_FORMAT_LABEL[f.format]}</span>
                      <b>{shortCount(f.average)}</b>
                      <small>ממוצע ל־{f.posts === 1 ? 'פוסט אחד' : `${f.posts} פוסטים`}</small>
                    </li>
                  ))}
                </ul>
              )}
              <p className="cnt-block__note">מה משותף לפוסטים החזקים? ההוק, הנושא או הסוג. תעשו עוד מזה.</p>
            </>
          )}
        </section>
      </div>

      <div className="cnt-results__head">
        <h3 className="cnt-block__title">
          <Icon name="list" size={16} />
          כל מה שפורסם <span className="cnt-results__count">{out.length}</span>
        </h3>
        {missing > 0 && (
          <span className="cnt-results__missing">
            <Icon name="alert" size={14} />
            {missing === 1 ? 'לפוסט אחד חסרים מספרים' : `ל־${missing} פוסטים חסרים מספרים`}
          </span>
        )}
        {anyAuto && (
          <span className="cnt-results__auto">
            <Icon name="refresh" size={12} />
            מספר שנמשך אוטומטית
          </span>
        )}
        <button type="button" className="btn btn--sm btn--ghost-light cnt-results__csv" onClick={exportCsv}>
          <Icon name="download" size={15} />
          CSV
        </button>
      </div>

      {phone ? (
        <ul className="crm-cards">
          {out.slice(0, limit).map((i) => (
            <li key={i.id} className="crm-card">
              <button type="button" className="crm-card__open" onClick={() => onOpen(i, 'stats')}>
                <span className="crm-card__top">
                  <b className="crm-card__name">{i.title}</b>
                  <span className="crm-card__value">{dayLabel(i.publishOn!)}</span>
                </span>
                <span className="crm-card__meta">
                  {CONTENT_FORMAT_LABEL[i.format]} · {CONTENT_PLATFORM_LABEL[i.platform]}
                  {crm.has(i.id) && ` · ${crmText(i.id)}`}
                </span>
                {i.stats.views === null && i.stats.leads === null ? (
                  <span className="cnt-results__none">
                    <Icon name="plus" size={14} />
                    רישום מספרים
                  </span>
                ) : (
                  <span className="cnt-card-stats">
                    {CONTENT_STATS.map((k) => {
                      const value = i.stats[k]
                      return (
                        <span key={k}>
                          <small>{CONTENT_STAT_LABEL[k]}</small>
                          <b>{value === null ? '—' : shortCount(value)}</b>
                        </span>
                      )
                    })}
                  </span>
                )}
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <div className="crm-table-wrap">
          <table className="crm-table cnt-table">
            <thead>
              <tr>
                <th scope="col">פוסט</th>
                <th scope="col">פורסם</th>
                {CONTENT_STATS.map((k) => (
                  <th key={k} scope="col" className="crm-table__num">
                    {CONTENT_STAT_LABEL[k]}
                  </th>
                ))}
                <th scope="col">
                  <span className="visually-hidden">פעולות</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {out.slice(0, limit).map((i) => (
                <tr key={i.id}>
                  <td className="crm-table__who">
                    <button type="button" className="crm-table__name" onClick={() => onOpen(i)}>
                      {i.title}
                    </button>
                    <span className="crm-table__want">
                      {CONTENT_FORMAT_LABEL[i.format]} · {CONTENT_PLATFORM_LABEL[i.platform]}
                      {crm.has(i.id) && ` · ${crmText(i.id)}`}
                    </span>
                  </td>
                  <td className="crm-table__muted">{dayLabel(i.publishOn!)}</td>
                  {CONTENT_STATS.map((k) => (
                    <td key={k} className="crm-table__num">
                      {stat(i, k)}
                    </td>
                  ))}
                  <td className="crm-table__end cnt-table__end">
                    {i.link && (
                      <a className="icon-btn" href={i.link} target="_blank" rel="noreferrer noopener" aria-label={`הפוסט ״${i.title}״`} title="לפוסט">
                        <Icon name="external" size={16} />
                      </a>
                    )}
                    <button type="button" className="icon-btn" onClick={() => onOpen(i, 'stats')} aria-label={`המספרים של ״${i.title}״`} title="עדכון מספרים">
                      <Icon name="edit" size={16} />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {out.length > limit && (
        <button type="button" className="crm-more" onClick={() => setLimit((n) => n + PAGE)}>
          הצגת עוד {Math.min(PAGE, out.length - limit)} (מתוך {out.length})
        </button>
      )}
    </div>
  )
}
