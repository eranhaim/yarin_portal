import { useMemo, useState } from 'react'
import { Link } from 'react-router'
import { Icon } from '../../../components/Icon'
import {
  contentIdOf,
  CRM_LOST_REASON_LABEL,
  CRM_LOST_REASONS,
  CRM_OPEN,
  CRM_SOURCE_LABEL,
  CRM_SOURCES,
  type CrmContentChoice,
  dayLabel,
  daysBetween,
  monthBefore,
} from '../../../lib/business'
import { formatShekels, monthLabel, percent } from '../../../lib/game'
import type { CrmLead, CrmLostReason, CrmSource } from '../../../lib/types'

// What the CRM teaches: how many leads become deals, which source and which post brings the deals, why deals do not
// close, and the numbers of each month (the same numbers that go to the business metric).

type Period = 'month' | 'quarter' | 'year' | 'all'

const PERIODS: { key: Period; label: string }[] = [
  { key: 'month', label: 'החודש' },
  { key: 'quarter', label: '3 חודשים' },
  { key: 'year', label: 'השנה' },
  { key: 'all', label: 'הכול' },
]

const MONTHS_SHOWN = 6
/** The posts shown in "by content", the ones with the most leads first. */
const CONTENT_SHOWN = 8

/**
 * A lead counts as "talked" when it moved past "new" (and did not close as lost without any contact), reached a
 * meeting or an offer, or has a call or a meeting in its log. The admin summary on the server uses the same rule.
 */
const talkedTo = (l: CrmLead) =>
  ['talking', 'fit', 'meeting', 'followup', 'won'].includes(l.status) || l.meetingOn !== null || l.log.some((e) => e.kind === 'call' || e.kind === 'meeting')

const rate = (part: number, of: number) => (of > 0 ? part / of : null)

function firstMonth(period: Period, month: string): string {
  switch (period) {
    case 'month':
      return month
    case 'quarter':
      return monthBefore(monthBefore(month))
    case 'year':
      return `${month.slice(0, 4)}-01`
    case 'all':
      return ''
  }
}

export function CrmNumbers({ leads, today, content = [] }: { leads: CrmLead[]; today: string; content?: CrmContentChoice[] }) {
  const [period, setPeriod] = useState<Period>('quarter')
  const month = today.slice(0, 7)

  const numbers = useMemo(() => {
    const from = firstMonth(period, month)
    const cohort = leads.filter((l) => l.receivedOn.slice(0, 7) >= from)
    const won = cohort.filter((l) => l.status === 'won')
    const steps = [
      { key: 'leads', label: 'פניות', value: cohort.length },
      { key: 'talked', label: 'דיברנו', value: cohort.filter(talkedTo).length },
      { key: 'meeting', label: 'פגישה / הצעה', value: cohort.filter((l) => l.meetingOn !== null).length },
      { key: 'won', label: 'נסגרו', value: won.length },
    ]

    const bySource = new Map<CrmSource, { leads: number; won: number; value: number; collected: number }>()
    for (const l of cohort) {
      const row = bySource.get(l.source) ?? { leads: 0, won: 0, value: 0, collected: 0 }
      row.leads++
      if (l.status === 'won') {
        row.won++
        row.value += l.value ?? 0
      }
      row.collected += l.collected
      bySource.set(l.source, row)
    }
    const sources = CRM_SOURCES.flatMap((s) => {
      const row = bySource.get(s)
      return row ? [{ source: s, ...row }] : []
    }).sort((a, b) => b.leads - a.leads || b.won - a.won)

    // The posts that brought leads (the lead card says which one).
    const byContent = new Map<string, { leads: number; won: number; value: number; collected: number }>()
    for (const l of cohort) {
      const id = contentIdOf(l)
      if (!id) continue
      const row = byContent.get(id) ?? { leads: 0, won: 0, value: 0, collected: 0 }
      row.leads++
      if (l.status === 'won') {
        row.won++
        row.value += l.value ?? 0
      }
      row.collected += l.collected
      byContent.set(id, row)
    }
    const posts = [...byContent.entries()].map(([id, row]) => ({ id, ...row })).sort((a, b) => b.won - a.won || b.leads - a.leads || b.collected - a.collected)
    const linked = posts.reduce((sum, p) => sum + p.leads, 0)

    const lost = cohort.filter((l) => l.status === 'lost')
    const reasons = [...CRM_LOST_REASONS, null]
      .map((r: CrmLostReason | null) => ({ reason: r, n: lost.filter((l) => l.lostReason === r).length }))
      .filter((r) => r.n > 0)
      .sort((a, b) => b.n - a.n)

    const closeDays = won.filter((l) => l.wonOn).map((l) => Math.max(0, daysBetween(l.receivedOn, l.wonOn!)))
    const priced = won.filter((l) => l.value !== null)
    return {
      cohort: cohort.length,
      open: cohort.filter((l) => CRM_OPEN.includes(l.status)).length,
      steps,
      sources,
      posts,
      linked,
      lost: lost.length,
      reasons,
      averageDays: closeDays.length ? Math.round(closeDays.reduce((a, b) => a + b, 0) / closeDays.length) : null,
      averageDeal: priced.length ? priced.reduce((a, l) => a + l.value!, 0) / priced.length : null,
    }
  }, [leads, period, month])

  // The months, with the rules of the business metric: a lead by the day it came in, a meeting or an offer by the
  // day it got there, a deal and its value by the day it closed, and money by the day it came in.
  const months = useMemo(() => {
    const keys: string[] = []
    for (let m = month; keys.length < MONTHS_SHOWN; m = monthBefore(m)) keys.push(m)
    const rows = new Map(keys.map((k) => [k, { leads: 0, meetings: 0, deals: 0, value: 0, collected: 0 }]))
    const at = (day: string | null) => (day ? rows.get(day.slice(0, 7)) : undefined)
    for (const l of leads) {
      const r = at(l.receivedOn)
      if (r) r.leads++
      const m = at(l.meetingOn)
      if (m) m.meetings++
      if (l.status === 'won') {
        const w = at(l.wonOn)
        if (w) {
          w.deals++
          w.value += l.value ?? 0
        }
      }
      for (const p of l.payments) {
        const c = at(p.on)
        if (c) c.collected += p.amount
      }
    }
    return keys.map((k) => ({ month: k, ...rows.get(k)! }))
  }, [leads, month])

  const titles = useMemo(() => new Map(content.map((c) => [c.id, c])), [content])
  const top = Math.max(1, numbers.steps[0]!.value)
  const topReason = Math.max(1, ...numbers.reasons.map((r) => r.n))
  const overall = rate(numbers.steps[3]!.value, numbers.steps[0]!.value)

  return (
    <>
      <section className="panel crm-numbers" aria-labelledby="crm-numbers-title">
        <header className="crm-numbers__head">
          <div>
            <h2 id="crm-numbers-title" className="panel__title">
              <Icon name="chart" size={20} />
              מה עובד
            </h2>
            <p>לפי הפניות שהגיעו בתקופה. פניות שעוד פתוחות יכולות עוד להיסגר.</p>
          </div>
          <div className="crm-view crm-numbers__period" role="group" aria-label="תקופה">
            {PERIODS.map((p) => (
              <button key={p.key} type="button" className={period === p.key ? 'is-on' : ''} aria-pressed={period === p.key} onClick={() => setPeriod(p.key)}>
                {p.label}
              </button>
            ))}
          </div>
        </header>

        {numbers.cohort === 0 ? (
          <p className="crm-nothing">אין פניות שהגיעו בתקופה הזו.</p>
        ) : (
          <div className="crm-numbers__grid">
            <div className="crm-numbers__block">
              <h3 className="crm-numbers__sub">מפנייה לעסקה</h3>
              <ol className="crm-funnel">
                {numbers.steps.map((s, i) => {
                  const r = i === 0 ? null : rate(s.value, numbers.steps[i - 1]!.value)
                  return (
                    <li key={s.key}>
                      <span className="crm-funnel__label">{s.label}</span>
                      <span className="crm-funnel__bar" aria-hidden="true">
                        <i style={{ width: `${Math.max(3, (s.value / top) * 100)}%` }} />
                      </span>
                      <b>{s.value}</b>
                      <small>{r === null ? ' ' : `${percent(r)} מהשלב הקודם`}</small>
                    </li>
                  )
                })}
              </ol>
              <ul className="crm-numbers__facts">
                <li>
                  <small>נסגרו מכל הפניות</small>
                  <b>{percent(overall)}</b>
                </li>
                <li>
                  <small>ימים מפנייה לסגירה</small>
                  <b>{numbers.averageDays === null ? '—' : numbers.averageDays}</b>
                  <span>בממוצע</span>
                </li>
                <li>
                  <small>עסקה ממוצעת</small>
                  <b>{numbers.averageDeal === null ? '—' : formatShekels(numbers.averageDeal)}</b>
                </li>
              </ul>
              {numbers.open > 0 && <p className="crm-numbers__note">{numbers.open === 1 ? 'פנייה אחת עוד פתוחה.' : `${numbers.open} פניות עוד פתוחות.`}</p>}
            </div>

            <div className="crm-numbers__block">
              <h3 className="crm-numbers__sub">למה לא נסגר</h3>
              {numbers.lost === 0 ? (
                <p className="crm-numbers__note">אין פניות שלא נסגרו בתקופה הזו.</p>
              ) : (
                <ul className="crm-reasons">
                  {numbers.reasons.map((r) => (
                    <li key={r.reason ?? 'none'}>
                      <span className="crm-reasons__label">{r.reason ? CRM_LOST_REASON_LABEL[r.reason] : 'לא ידוע'}</span>
                      <span className="crm-funnel__bar" aria-hidden="true">
                        <i style={{ width: `${Math.max(3, (r.n / topReason) * 100)}%` }} />
                      </span>
                      <b>{r.n}</b>
                    </li>
                  ))}
                </ul>
              )}
              {numbers.reasons.some((r) => r.reason === null) && <p className="crm-numbers__note">בכרטיס של פנייה שלא נסגרה אפשר לבחור את הסיבה.</p>}
            </div>

            <div className="crm-numbers__block crm-numbers__wide">
              <h3 className="crm-numbers__sub">לפי מקור</h3>
              <div className="crm-numbers__wrap">
                <table className="crm-mini">
                  <thead>
                    <tr>
                      <th scope="col">מקור</th>
                      <th scope="col">פניות</th>
                      <th scope="col">נסגרו</th>
                      <th scope="col">אחוז סגירה</th>
                      <th scope="col">מחזור</th>
                      <th scope="col">נגבה</th>
                    </tr>
                  </thead>
                  <tbody>
                    {numbers.sources.map((s) => (
                      <tr key={s.source}>
                        <th scope="row">{CRM_SOURCE_LABEL[s.source]}</th>
                        <td data-label="פניות">{s.leads}</td>
                        <td data-label="נסגרו">{s.won}</td>
                        <td data-label="אחוז סגירה">{percent(rate(s.won, s.leads))}</td>
                        <td data-label="מחזור">{s.value ? formatShekels(s.value) : '—'}</td>
                        <td data-label="נגבה">{s.collected ? formatShekels(s.collected) : '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="crm-numbers__block crm-numbers__wide">
              <h3 className="crm-numbers__sub">לפי תוכן</h3>
              {numbers.posts.length === 0 ? (
                <p className="crm-numbers__note">
                  {content.length === 0 ? (
                    <>
                      כשיהיו פוסטים ב<Link to="/business/content">לוח התוכן</Link>, תוכלו לבחור בכרטיס של פנייה מאיזה פוסט היא הגיעה, ולראות כאן איזה תוכן מביא עסקאות.
                    </>
                  ) : (
                    'בכרטיס של פנייה בחרו "מאיזה תוכן הגיעו?", ותראו כאן איזה פוסט מביא פניות ועסקאות.'
                  )}
                </p>
              ) : (
                <>
                  <div className="crm-numbers__wrap">
                    <table className="crm-mini crm-mini--posts">
                      <thead>
                        <tr>
                          <th scope="col">תוכן</th>
                          <th scope="col">פניות</th>
                          <th scope="col">נסגרו</th>
                          <th scope="col">מחזור</th>
                          <th scope="col">נגבה</th>
                        </tr>
                      </thead>
                      <tbody>
                        {numbers.posts.slice(0, CONTENT_SHOWN).map((p) => {
                          const post = titles.get(p.id)
                          return (
                            <tr key={p.id}>
                              <th scope="row" title={post?.title}>
                                {post ? post.title : 'תוכן ישן או שנמחק'}
                                {post?.publishOn && <small className="crm-mini__day">{dayLabel(post.publishOn)}</small>}
                              </th>
                              <td data-label="פניות">{p.leads}</td>
                              <td data-label="נסגרו">{p.won}</td>
                              <td data-label="מחזור">{p.value ? formatShekels(p.value) : '—'}</td>
                              <td data-label="נגבה">{p.collected ? formatShekels(p.collected) : '—'}</td>
                            </tr>
                          )
                        })}
                      </tbody>
                    </table>
                  </div>
                  <p className="crm-numbers__note">
                    {numbers.linked === numbers.cohort
                      ? 'לכל הפניות בתקופה יש תוכן.'
                      : `${numbers.linked} מתוך ${numbers.cohort} פניות בתקופה מסומנות עם התוכן שהביא אותן.`}
                    {numbers.posts.length > CONTENT_SHOWN && ` מוצגים ${CONTENT_SHOWN} הפוסטים המובילים.`}
                  </p>
                </>
              )}
            </div>
          </div>
        )}
      </section>

      <section className="panel crm-numbers" aria-labelledby="crm-months-title">
        <h2 id="crm-months-title" className="panel__title">
          <Icon name="clock" size={20} />
          חודש אחרי חודש
        </h2>
        <div className="crm-numbers__wrap">
          <table className="crm-mini">
            <thead>
              <tr>
                <th scope="col">חודש</th>
                <th scope="col">פניות</th>
                <th scope="col">פגישות והצעות</th>
                <th scope="col">עסקאות</th>
                <th scope="col">מחזור</th>
                <th scope="col">נגבה</th>
              </tr>
            </thead>
            <tbody>
              {months.map((m) => (
                <tr key={m.month}>
                  <th scope="row">{monthLabel(m.month)}</th>
                  <td data-label="פניות">{m.leads}</td>
                  <td data-label="פגישות והצעות">{m.meetings}</td>
                  <td data-label="עסקאות">{m.deals}</td>
                  <td data-label="מחזור">{m.value ? formatShekels(m.value) : '—'}</td>
                  <td data-label="נגבה">{m.collected ? formatShekels(m.collected) : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="crm-numbers__note">
          המחזור הוא השווי של העסקאות שנסגרו בחודש. "נגבה" הוא הכסף שנכנס בחודש, גם על עסקאות מחודשים קודמים. הפניות, הפגישות והעסקאות נכנסות לבד ל
          <Link to="/business">מדד העסק</Link>, ומספר שכתבתם בעצמכם בעדכון החודשי נשאר שלכם.
        </p>
      </section>
    </>
  )
}
