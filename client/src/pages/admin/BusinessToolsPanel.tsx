import { useEffect, useRef, useState } from 'react'
import { Icon } from '../../components/Icon'
import { api, errorMessage } from '../../lib/api'
import { BOOST_STATUS_LABEL, perFollower, TIER_LABEL, tierOf } from '../../lib/boosts'
import { CRM_LOST_REASON_LABEL, CRM_LOST_REASONS, CRM_STATUS_ICON, CRM_STATUS_LABEL, CRM_STATUSES, dayLabel, israelDay, totalsOf } from '../../lib/business'
import { CONTENT_FORMAT_LABEL, CONTENT_STAGE_ICON, CONTENT_STAGE_LABEL, CONTENT_STAGES, leadsText, shortCount } from '../../lib/content'
import { formatDate } from '../../lib/format'
import { formatShekels, monthLabel, monthShort, percent } from '../../lib/game'
import type { AdminBusinessTools, FinanceKind, FinanceLine } from '../../lib/types'
import { ContentPerformancePanel } from './ContentPerformancePanel'
import './businessTools.css'

// The customer's business tools, for Yarin and Oran, read-only: the finance table as the customer keeps it,
// a summary of the CRM, and a summary of the content work. Only counts and money: the names and phone numbers of
// the leads stay the customer's.

/** The months the table shows at first: the last half year. */
const SHOWN_MONTHS = 6

const money = (value: number | null | undefined) => (value == null ? '—' : formatShekels(value))

/** On a narrow screen the newest months are in view first (RTL: the end of the scroll is on the left). */
function useNewestInView(count: number) {
  const wrap = useRef<HTMLDivElement>(null)
  useEffect(() => {
    wrap.current?.scrollTo({ left: -wrap.current.scrollWidth })
  }, [count])
  return wrap
}

export function BusinessToolsPanel({ customerId }: { customerId: string }) {
  const [data, setData] = useState<AdminBusinessTools | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [allMonths, setAllMonths] = useState(false)

  useEffect(() => {
    let cancelled = false
    api<AdminBusinessTools>(`/admin/customers/${customerId}/business-tools`)
      .then((res) => !cancelled && setData(res))
      .catch((err) => !cancelled && setError(errorMessage(err)))
    return () => {
      cancelled = true
    }
  }, [customerId])

  return (
    <section className="adm-card biz-tools">
      <div className="adm-card__head">
        <div>
          <h2>כלי העסק</h2>
          <p className="biz-tools__sub">ה־CRM, טבלת הכספים, ניהול התוכן והבוסטים, כמו שהלקוח מנהל אותם. לקריאה בלבד.</p>
        </div>
      </div>

      {error && (
        <div className="alert alert--error" role="alert">
          <Icon name="alert" size={18} /> {error}
        </div>
      )}
      {!data && !error && (
        <div className="page-loader">
          <span className="spinner" />
        </div>
      )}

      {data && (
        <>
          <h3 className="biz-tools__title">
            <Icon name="users" size={17} /> CRM ומכירות
          </h3>
          {data.crm.total === 0 ? (
            <p className="empty-note">הלקוח עוד לא הוסיף פניות.</p>
          ) : (
            <>
              <div className="adm-stats">
                <div>
                  <span>פניות פתוחות</span>
                  <strong>{data.crm.openCount.toLocaleString('he-IL')}</strong>
                  <small>{data.crm.openValue > 0 ? `בשווי ${formatShekels(data.crm.openValue)}` : 'בלי סכומים'}</small>
                </div>
                <div>
                  <span>נסגרו ב{monthLabel(data.finance.current).split(' ')[0]}</span>
                  <strong>{data.crm.wonThisMonth.count.toLocaleString('he-IL')}</strong>
                  <small>{data.crm.wonThisMonth.value > 0 ? `בשווי ${formatShekels(data.crm.wonThisMonth.value)}` : ' '}</small>
                </div>
                <div>
                  <span>לחזור עד היום</span>
                  <strong>{data.crm.followUpsDue.toLocaleString('he-IL')}</strong>
                  <small>
                    {data.crm.followUpsDue > 0 ? (
                      <span className="biz-tools__due">
                        <Icon name="clock" size={13} /> מחכות לטיפול
                      </span>
                    ) : (
                      'אין פניות שמחכות'
                    )}
                  </small>
                </div>
                <div>
                  <span>בסך הכול</span>
                  <strong>{data.crm.total.toLocaleString('he-IL')}</strong>
                  <small>{data.crm.lastActivityAt ? `עדכון אחרון ${formatDate(data.crm.lastActivityAt)}` : ' '}</small>
                </div>
              </div>
              <ul className="biz-tools__stages" aria-label="פניות לפי שלב">
                {CRM_STATUSES.map((s) => (
                  <li key={s} className={`biz-tools__stage biz-tools__stage--${s}`}>
                    <Icon name={CRM_STATUS_ICON[s]} size={14} />
                    {CRM_STATUS_LABEL[s]}
                    <b>{data.crm.byStatus[s].toLocaleString('he-IL')}</b>
                  </li>
                ))}
              </ul>
              <CrmDetails crm={data.crm} />
            </>
          )}

          <h3 className="biz-tools__title">
            <Icon name="wallet" size={17} /> טבלת הכספים
          </h3>
          {!data.finance.saved ? (
            <p className="empty-note">הלקוח עוד לא פתח את טבלת הכספים.</p>
          ) : (
            <>
              <FinanceFacts finance={data.finance} />
              <FinanceTable lines={data.finance.lines} months={allMonths ? data.finance.months : data.finance.months.slice(-SHOWN_MONTHS)} />
            </>
          )}
          {data.finance.saved && data.finance.months.length > SHOWN_MONTHS && (
            <button type="button" className="btn btn--sm btn--outline biz-tools__more" onClick={() => setAllMonths((v) => !v)}>
              {allMonths ? `רק ${SHOWN_MONTHS} החודשים האחרונים` : `כל החודשים (${data.finance.months.length})`}
            </button>
          )}

          <h3 className="biz-tools__title">
            <Icon name="calendar" size={17} /> ניהול תוכן
          </h3>
          {data.content.total === 0 && data.content.hooks === 0 ? <p className="empty-note">הלקוח עוד לא הוסיף רעיונות לתוכן.</p> : <ContentDetails content={data.content} />}
          <ContentPerformancePanel customerId={customerId} />

          <h3 className="biz-tools__title">
            <Icon name="megaphone" size={17} /> בוסטים
          </h3>
          {data.boosts.count === 0 ? <p className="empty-note">הלקוח עוד לא רשם בוסטים.</p> : <BoostsDetails boosts={data.boosts} />}
        </>
      )}
    </section>
  )
}

/** The customer's paid boosts in short: the money, the followers, the cost of a follower against the team's limits,
 *  and the check every two weeks. Only the numbers: the team changes no budget from here. */
function BoostsDetails({ boosts }: { boosts: AdminBusinessTools['boosts'] }) {
  const tier = tierOf(boosts.average, boosts.limits)
  const due = boosts.nextReviewOn !== null && boosts.nextReviewOn <= israelDay()
  const statuses = (['active', 'test', 'check', 'stopped'] as const).filter((s) => boosts.byStatus[s] > 0)
  return (
    <div className="adm-stats">
      <div>
        <span>השקעה בבוסטים</span>
        <strong>{formatShekels(boosts.spend)}</strong>
        <small>{statuses.map((s) => `${boosts.byStatus[s]} ${BOOST_STATUS_LABEL[s]}`).join(' · ') || ' '}</small>
      </div>
      <div>
        <span>עוקבים מהבוסטים</span>
        <strong>{boosts.followers.toLocaleString('he-IL')}</strong>
        <small>{boosts.count === 1 ? 'מבוסט אחד' : `מ־${boosts.count} בוסטים`}</small>
      </div>
      <div>
        <span>עלות ממוצעת לעוקב</span>
        <strong>{boosts.average === null ? '—' : perFollower(boosts.average)}</strong>
        <small>
          {tier ? TIER_LABEL[tier] : 'אין עדיין בוסט עם סכום ועוקבים'}
          {boosts.missing > 0 ? ` · ${boosts.missing} בלי נתונים מלאים` : ''}
        </small>
      </div>
      <div>
        <span>בקרה דו־שבועית</span>
        <strong>{boosts.lastReviewOn ? dayLabel(boosts.lastReviewOn) : 'עוד לא'}</strong>
        <small>
          {boosts.nextReviewOn === null ? (
            'אין בוסט פעיל'
          ) : due ? (
            <span className="biz-tools__due">
              <Icon name="alert" size={13} /> הבקרה הבאה כבר הגיעה
            </span>
          ) : (
            `הבאה ב־${dayLabel(boosts.nextReviewOn)}`
          )}
        </small>
      </div>
    </div>
  )
}

/** The income goal of this month, the debts, and the link to the customer's own sheet: one short line. */
function FinanceFacts({ finance }: { finance: AdminBusinessTools['finance'] }) {
  const open = finance.debts.filter((d) => d.left > 0)
  const left = open.reduce((sum, d) => sum + d.left, 0)
  const monthly = open.reduce((sum, d) => sum + (d.monthly ?? 0), 0)
  const income = finance.totals[finance.current]?.income ?? null
  const link = /^https?:\/\//i.test(finance.sheetUrl) ? finance.sheetUrl : ''
  if (!finance.goal && !open.length && !link) return null
  return (
    <ul className="biz-tools__facts">
      {finance.goal !== null && (
        <li>
          <Icon name="target" size={14} />
          יעד הכנסות חודשי: <b>{formatShekels(finance.goal)}</b>
          {income !== null && <span>({percent(income / finance.goal)} עד עכשיו החודש)</span>}
        </li>
      )}
      {open.length > 0 && (
        <li>
          <Icon name="briefcase" size={14} />
          חובות והלוואות: <b>{formatShekels(left)}</b> נשארו
          {monthly > 0 && <span>(החזרים של {formatShekels(monthly)} בחודש)</span>}
        </li>
      )}
      {link && (
        <li>
          <Icon name="external" size={14} />
          <a href={link} target="_blank" rel="noopener noreferrer">
            הטבלה של הלקוח
          </a>
        </li>
      )}
    </ul>
  )
}

const SECTIONS: { kind: FinanceKind; title: string; total: string }[] = [
  { kind: 'income', title: 'הכנסות', total: 'סך ההכנסות' },
  { kind: 'fixed', title: 'הוצאות קבועות', total: 'סך הקבועות' },
  { kind: 'expense', title: 'הוצאות משתנות', total: 'סך המשתנות' },
  { kind: 'debt', title: 'החזרי חובות', total: 'סך ההחזרים' },
]

const profitText = (p: number | null) => (p === null ? '—' : p < 0 ? `הפסד ${formatShekels(-p)}` : formatShekels(p))

function FinanceTable({ lines, months }: { lines: FinanceLine[]; months: string[] }) {
  const totals = totalsOf(lines, months)
  const profit = (month: string) => {
    const t = totals[month]
    return t && t.income !== null && t.expenses !== null ? t.income - t.expenses : null
  }
  const hasDebt = lines.some((l) => l.kind === 'debt')
  const wrap = useNewestInView(months.length)

  return (
    <div className="biz-tools__wrap" ref={wrap}>
      <table className="biz-tools__table">
        <thead>
          <tr>
            <th scope="col">שורה</th>
            {months.map((m) => (
              <th key={m} scope="col">
                {monthShort(m)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {SECTIONS.filter((s) => s.kind !== 'debt' || hasDebt).map((section) => (
            <SectionRows key={section.kind} section={section} lines={lines.filter((l) => l.kind === section.kind)} months={months} totals={totals} />
          ))}
          <tr className="biz-tools__profit">
            <th scope="row">רווח</th>
            {months.map((m) => {
              const p = profit(m)
              return (
                <td key={m} className={p !== null && p < 0 ? 'is-negative' : undefined}>
                  {profitText(p)}
                </td>
              )
            })}
          </tr>
          {hasDebt && (
            <tr className="biz-tools__profit">
              <th scope="row">תזרים (אחרי החזרים)</th>
              {months.map((m) => {
                const p = profit(m)
                const flow = p === null ? null : p - (totals[m]?.debt ?? 0)
                return (
                  <td key={m} className={flow !== null && flow < 0 ? 'is-negative' : undefined}>
                    {profitText(flow)}
                  </td>
                )
              })}
            </tr>
          )}
        </tbody>
      </table>
    </div>
  )
}

function SectionRows({
  section,
  lines,
  months,
  totals,
}: {
  section: (typeof SECTIONS)[number]
  lines: FinanceLine[]
  months: string[]
  totals: ReturnType<typeof totalsOf>
}) {
  return (
    <>
      {/* The title sits in the sticky first cell, so it stays in view when the months scroll. */}
      <tr className="biz-tools__group">
        <th scope="rowgroup">{section.title}</th>
        <td colSpan={months.length} />
      </tr>
      {lines.map((line) => (
        <tr key={line.id}>
          <th scope="row">{line.name || 'בלי שם'}</th>
          {months.map((m) => (
            <td key={m}>{money(line.values[m])}</td>
          ))}
        </tr>
      ))}
      <tr className="biz-tools__total">
        <th scope="row">{section.total}</th>
        {months.map((m) => (
          <td key={m}>{money(totals[m]?.[section.kind])}</td>
        ))}
      </tr>
    </>
  )
}

/** The CRM's funnel (all the time), the reasons for no close, and the numbers of the last months. */
function CrmDetails({ crm }: { crm: AdminBusinessTools['crm'] }) {
  const wrap = useNewestInView(crm.months.length)
  const f = crm.funnel
  const steps = [
    { label: 'פניות', n: f.leads, of: null },
    { label: 'דיברו איתם', n: f.talked, of: f.leads },
    { label: 'פגישה / הצעה', n: f.meeting, of: f.talked },
    { label: 'נסגרו', n: f.won, of: f.meeting },
  ]
  const reasons = CRM_LOST_REASONS.filter((r) => crm.lostReasons[r]).sort((a, b) => crm.lostReasons[b]! - crm.lostReasons[a]!)
  const unknown = crm.byStatus.lost - reasons.reduce((sum, r) => sum + crm.lostReasons[r]!, 0)
  const rows: { label: string; value: (m: AdminBusinessTools['crm']['months'][number]) => string }[] = [
    { label: 'פניות', value: (m) => m.leads.toLocaleString('he-IL') },
    { label: 'פגישות והצעות', value: (m) => m.calls.toLocaleString('he-IL') },
    { label: 'עסקאות', value: (m) => m.deals.toLocaleString('he-IL') },
    { label: 'מחזור', value: (m) => (m.value ? formatShekels(m.value) : '—') },
    { label: 'נגבה', value: (m) => (m.collected ? formatShekels(m.collected) : '—') },
  ]

  return (
    <>
      <div className="biz-tools__crm-grid">
        <div className="biz-tools__box">
          <h4 className="biz-tools__mini">מפנייה לעסקה, מאז ההתחלה</h4>
          <ol className="biz-tools__funnel">
            {steps.map((s) => (
              <li key={s.label}>
                <span>{s.label}</span>
                <b>{s.n.toLocaleString('he-IL')}</b>
                <small>{s.of === null ? ' ' : `${percent(s.of > 0 ? s.n / s.of : null)} מהשלב הקודם`}</small>
              </li>
            ))}
          </ol>
          <p className="biz-tools__line">
            נסגרו {percent(f.leads > 0 ? f.won / f.leads : null)} מכל הפניות · נגבו בסך הכול {formatShekels(crm.collected)}
          </p>
        </div>
        <div className="biz-tools__box">
          <h4 className="biz-tools__mini">למה לא נסגר</h4>
          {crm.byStatus.lost === 0 ? (
            <p className="empty-note">אין פניות שלא נסגרו.</p>
          ) : (
            <ul className="biz-tools__reasons">
              {reasons.map((r) => (
                <li key={r}>
                  <span>{CRM_LOST_REASON_LABEL[r]}</span>
                  <b>{crm.lostReasons[r]!.toLocaleString('he-IL')}</b>
                </li>
              ))}
              {unknown > 0 && (
                <li>
                  <span>לא ידוע</span>
                  <b>{unknown.toLocaleString('he-IL')}</b>
                </li>
              )}
            </ul>
          )}
        </div>
      </div>

      <div className="biz-tools__wrap biz-tools__wrap--crm" ref={wrap}>
        <table className="biz-tools__table">
          <thead>
            <tr>
              <th scope="col">לפי חודש</th>
              {crm.months.map((m) => (
                <th key={m.month} scope="col">
                  {monthShort(m.month)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.label}>
                <th scope="row">{r.label}</th>
                {crm.months.map((m) => (
                  <td key={m.month}>{r.value(m)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  )
}

/** The content work in short: where the posts are, what is late and next, the last 6 months, and the last posts out. */
function ContentDetails({ content }: { content: AdminBusinessTools['content'] }) {
  const wrap = useNewestInView(content.months.length)
  const now = content.months[content.months.length - 1]
  const inWork = content.byStage.script + content.byStage.shoot + content.byStage.edit
  const rows: { label: string; value: (m: AdminBusinessTools['content']['months'][number]) => string }[] = [
    { label: 'פורסמו', value: (m) => m.published.toLocaleString('he-IL') },
    { label: 'צפיות', value: (m) => (m.views ? m.views.toLocaleString('he-IL') : '—') },
    { label: 'פניות מהתוכן', value: (m) => (m.leads ? m.leads.toLocaleString('he-IL') : '—') },
  ]

  return (
    <>
      <div className="adm-stats">
        <div>
          <span>בבנק הרעיונות</span>
          <strong>{content.byStage.idea.toLocaleString('he-IL')}</strong>
          <small>{content.hooks ? `ועוד ${content.hooks.toLocaleString('he-IL')} הוקים` : 'בלי הוקים שמורים'}</small>
        </div>
        <div>
          <span>בעבודה</span>
          <strong>{inWork.toLocaleString('he-IL')}</strong>
          <small>{content.next ? `הבא ב־${dayLabel(content.next.on)}` : 'אין פוסט מתוכנן'}</small>
        </div>
        <div>
          <span>פורסמו ב{now ? monthLabel(now.month).split(' ')[0] : 'חודש הזה'}</span>
          <strong>{(now?.published ?? 0).toLocaleString('he-IL')}</strong>
          <small>
            {content.late > 0 ? (
              <span className="biz-tools__due">
                <Icon name="alert" size={13} /> {content.late === 1 ? 'פוסט אחד באיחור' : `${content.late} פוסטים באיחור`}
              </span>
            ) : (
              'אף פוסט לא באיחור'
            )}
          </small>
        </div>
        <div>
          <span>צפיות החודש</span>
          <strong>{now?.views ? shortCount(now.views) : '—'}</strong>
          <small>{now?.leads ? `ו־${leadsText(now.leads)} מהתוכן` : content.lastActivityAt ? `עדכון אחרון ${formatDate(content.lastActivityAt)}` : ' '}</small>
        </div>
      </div>
      <ul className="biz-tools__stages" aria-label="תוכן לפי שלב">
        {CONTENT_STAGES.map((s) => (
          <li key={s} className={`biz-tools__stage biz-tools__stage--content-${s}`}>
            <Icon name={CONTENT_STAGE_ICON[s]} size={14} />
            {CONTENT_STAGE_LABEL[s]}
            <b>{content.byStage[s].toLocaleString('he-IL')}</b>
          </li>
        ))}
      </ul>
      {content.next && (
        <p className="biz-tools__line biz-tools__line--plain">
          הפוסט הבא: <b>״{content.next.title}״</b>, ב־{dayLabel(content.next.on)}
        </p>
      )}

      <div className="biz-tools__crm-grid biz-tools__content-grid">
        <div className="biz-tools__wrap biz-tools__wrap--content" ref={wrap}>
          <table className="biz-tools__table">
            <thead>
              <tr>
                <th scope="col">לפי חודש</th>
                {content.months.map((m) => (
                  <th key={m.month} scope="col">
                    {monthShort(m.month)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.label}>
                  <th scope="row">{r.label}</th>
                  {content.months.map((m) => (
                    <td key={m.month}>{r.value(m)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="biz-tools__box">
          <h4 className="biz-tools__mini">פורסמו לאחרונה</h4>
          {content.recent.length === 0 ? (
            <p className="empty-note">עוד לא פורסם פוסט.</p>
          ) : (
            <ul className="biz-tools__reasons biz-tools__posts">
              {content.recent.map((p) => (
                <li key={p.id}>
                  <span>
                    {/^https?:\/\//i.test(p.link) ? (
                      <a href={p.link} target="_blank" rel="noreferrer noopener">
                        {p.title}
                      </a>
                    ) : (
                      p.title
                    )}
                    <small>
                      {CONTENT_FORMAT_LABEL[p.format]} · {dayLabel(p.on)}
                    </small>
                  </span>
                  <b>{p.views === null ? 'בלי מספרים' : `${shortCount(p.views)} צפיות${p.leads ? ` · ${leadsText(p.leads)}` : ''}`}</b>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </>
  )
}
