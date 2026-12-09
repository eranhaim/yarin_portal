import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router'
import { Avatar } from '../../components/Avatar'
import { Icon } from '../../components/Icon'
import { Modal } from '../../components/Modal'
import { api, errorMessage } from '../../lib/api'
import { formatShortDateTime } from '../../lib/format'
import type { AdminLeague, AdminLeagueReport, AdminLeagueRow, PlanListItem } from '../../lib/types'
import { monthName, PILLARS, PillarsBar, points, TIER_LABEL, TierEmblem, tierStyle } from '../customer/league/parts'
import '../customer/league/league.css'
import './league-admin.css'

// "ליגה" for the team (PDF tasks 23 and 25): the same board the customers see, with the full names,
// who left the league, who was hidden by the team, the reports on profiles, and the switch of the league per plan.

const PLAN_KEY = 'yp:admin-league-plan'

export function LeagueAdminPage({ onChange }: { onChange?: () => void }) {
  const [plans, setPlans] = useState<PlanListItem[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [planId, setPlanId] = useState<string | null>(() => localStorage.getItem(PLAN_KEY))

  useEffect(() => {
    api<{ plans: PlanListItem[] }>('/admin/plans')
      .then((res) => {
        setPlans(res.plans)
        setPlanId((id) => (id && res.plans.some((p) => p.id === id) ? id : (res.plans[0]?.id ?? null)))
      })
      .catch((err) => setError(errorMessage(err)))
  }, [])

  useEffect(() => {
    if (planId) localStorage.setItem(PLAN_KEY, planId)
  }, [planId])

  const plan = plans?.find((p) => p.id === planId) ?? null

  return (
    <div className="adm-page lga">
      <header className="adm-page__head">
        <div>
          <h1>ליגה</h1>
          <p>התחרות בין המשתתפים של כל תוכנית. הנקודות באות רק מהתנהגות: למידה, עבודות, התמדה וקהילה. לא מכסף ולא ממכירות.</p>
        </div>
        {plans && plans.length > 1 && (
          <label className="lga__plan">
            <span className="field__label">תוכנית</span>
            <select className="input" value={planId ?? ''} onChange={(e) => setPlanId(e.target.value)}>
              {plans.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title}
                </option>
              ))}
            </select>
          </label>
        )}
      </header>

      {error && (
        <div className="alert alert--error" role="alert">
          <Icon name="alert" size={18} /> {error}
        </div>
      )}

      {plans === null && !error ? (
        <div className="page-loader">
          <span className="spinner" />
        </div>
      ) : plans && plans.length === 0 ? (
        <div className="adm-empty">
          <span className="adm-empty__icon">
            <Icon name="medal" size={30} />
          </span>
          <h2>עדיין אין תוכניות</h2>
          <p>לכל תוכנית יש ליגה משלה. צרו תוכנית ושייכו אליה לקוחות.</p>
        </div>
      ) : (
        plan && <PlanLeague key={plan.id} planId={plan.id} onChange={onChange} />
      )}
    </div>
  )
}

type Tab = 'board' | 'reports'
type Hiding = { id: string; name: string; on: boolean; clear: boolean }

function PlanLeague({ planId, onChange }: { planId: string; onChange?: () => void }) {
  const [data, setData] = useState<AdminLeague | null>(null)
  const [reports, setReports] = useState<AdminLeagueReport[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [tab, setTab] = useState<Tab>('board')
  const [query, setQuery] = useState('')
  const [hiding, setHiding] = useState<Hiding | null>(null)
  const [busy, setBusy] = useState<string | null>(null)

  const load = useCallback(() => {
    Promise.all([api<AdminLeague>(`/admin/league/plans/${planId}`), api<{ reports: AdminLeagueReport[] }>(`/admin/league/plans/${planId}/reports`)])
      .then(([board, open]) => {
        setData(board)
        setReports(open.reports)
        setError(null)
      })
      .catch((err) => setError(errorMessage(err)))
  }, [planId])

  useEffect(() => {
    load()
  }, [load])

  const run = async (key: string, work: () => Promise<unknown>) => {
    setBusy(key)
    setError(null)
    try {
      await work()
      load()
      onChange?.()
      return true
    } catch (err) {
      setError(errorMessage(err))
      return false
    } finally {
      setBusy(null)
    }
  }

  const switchLeague = (on: boolean) =>
    run('switch', async () => {
      const res = await api<{ on: boolean }>(`/admin/league/plans/${planId}`, { method: 'PATCH', body: { on } })
      setData((d) => (d ? { ...d, on: res.on } : d))
    })

  const clear = (id: string) => run(`clear:${id}`, () => api(`/admin/league/players/${id}/reports/clear`, { method: 'POST' }))

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!data) return []
    if (!q) return data.rows
    return data.rows.filter((r) => [r.name, r.leagueName, r.field?.label ?? '', r.field?.text ?? ''].some((s) => s.toLowerCase().includes(q)))
  }, [data, query])

  if (!data || !reports) {
    return error ? (
      <div className="alert alert--error" role="alert">
        <Icon name="alert" size={18} /> {error}
      </div>
    ) : (
      <div className="page-loader">
        <span className="spinner" />
      </div>
    )
  }

  const left = data.rows.filter((r) => r.hidden && !r.teamHidden).length
  const teamHidden = data.rows.filter((r) => r.teamHidden).length
  const open = reports.reduce((sum, r) => sum + r.reports.length, 0)

  return (
    <>
      <section className="adm-card lga-switch">
        <div className="lga-switch__text">
          <h2>
            <Icon name="medal" size={20} /> {data.plan.title}
          </h2>
          <p>
            {data.on
              ? `עונת ${monthName(data.season.month)}: יום ${data.season.day} מתוך ${data.season.days}, נשארו ${data.season.daysLeft} ימים. בתחילת כל חודש הניקוד של העונה מתחיל מאפס; הניקוד של כל הזמנים נשאר.`
              : 'הליגה כבויה: הלקוחות של התוכנית לא רואים את הליגה, את הטבלה ואת הפרופילים. הנקודות ממשיכות להיספר, כך שאפשר להפעיל אותה בכל רגע.'}
          </p>
        </div>
        <label className="toggle">
          <input type="checkbox" checked={data.on} onChange={(e) => void switchLeague(e.target.checked)} disabled={busy === 'switch'} />
          {data.on ? 'הליגה פעילה' : 'הליגה כבויה'}
        </label>
      </section>

      <dl className="lga-stats">
        <div>
          <dt>בטבלה</dt>
          <dd>{data.players}</dd>
        </div>
        <div>
          <dt>יצאו מהליגה בעצמם</dt>
          <dd>{left}</dd>
        </div>
        <div>
          <dt>הוסתרו על ידי הצוות</dt>
          <dd>{teamHidden}</dd>
        </div>
        <div className={open > 0 ? 'is-alert' : ''}>
          <dt>דיווחים פתוחים</dt>
          <dd>{open}</dd>
        </div>
      </dl>

      {error && (
        <div className="alert alert--error" role="alert">
          <Icon name="alert" size={18} /> {error}
        </div>
      )}

      <div className="lga-bar">
        <div className="adm-tabs" role="tablist" aria-label="תצוגה">
          <button type="button" role="tab" className="adm-tab" aria-selected={tab === 'board'} onClick={() => setTab('board')}>
            <Icon name="list" size={16} /> הטבלה
          </button>
          <button type="button" role="tab" className="adm-tab" aria-selected={tab === 'reports'} onClick={() => setTab('reports')}>
            <Icon name="flag" size={16} /> דיווחים
            {reports.length > 0 && <span className="adm-tab__count">{reports.length}</span>}
          </button>
        </div>
        {tab === 'board' && (
          <label className="adm-search">
            <Icon name="search" size={16} />
            <input className="input" type="search" placeholder="חיפוש לפי שם או תחום" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="חיפוש" />
          </label>
        )}
      </div>

      {tab === 'board' ? (
        <section className="adm-card lga-board">
          {rows.length === 0 ? (
            <p className="lga-muted">{data.rows.length === 0 ? 'אין עדיין לקוחות בתוכנית הזאת.' : 'אף משתתף לא מתאים לחיפוש.'}</p>
          ) : (
            <ol className="lga-rows">
              {rows.map((r) => (
                <BoardRow key={r.id} row={r} busy={busy === `hide:${r.id}`} onHide={() => setHiding({ id: r.id, name: r.name, on: !r.teamHidden, clear: false })} />
              ))}
            </ol>
          )}
          <PointsTable league={data} />
        </section>
      ) : (
        <section className="lga-reports">
          {reports.length === 0 ? (
            <div className="adm-empty">
              <span className="adm-empty__icon">
                <Icon name="check" size={30} />
              </span>
              <h2>אין דיווחים פתוחים</h2>
              <p>כשמשתתף מדווח על פרופיל של משתתף אחר, הדיווח מגיע לכאן. המדווח לא רואה מי דיווח.</p>
            </div>
          ) : (
            reports.map((r) => (
              <ReportCard
                key={r.id}
                report={r}
                busy={busy === `clear:${r.id}` || busy === `hide:${r.id}`}
                onClear={() => void clear(r.id)}
                onHide={() => setHiding({ id: r.id, name: r.name, on: true, clear: true })}
              />
            ))
          )}
        </section>
      )}

      {hiding && (
        <HideModal
          hiding={hiding}
          busy={busy === `hide:${hiding.id}`}
          onClose={() => setHiding(null)}
          onSave={async (note) => {
            const ok = await run(`hide:${hiding.id}`, async () => {
              await api(`/admin/league/players/${hiding.id}/hide`, { method: 'POST', body: { on: hiding.on, note } })
              if (hiding.clear) await api(`/admin/league/players/${hiding.id}/reports/clear`, { method: 'POST' })
            })
            if (ok) setHiding(null)
          }}
        />
      )}
    </>
  )
}

function BoardRow({ row: r, busy, onHide }: { row: AdminLeagueRow; busy: boolean; onHide: () => void }) {
  const out = r.hidden || r.teamHidden
  return (
    <li className={`lga-row${out ? ' is-out' : ''}`} style={tierStyle(r.tier)}>
      <span className="lga-row__rank">{r.season.rank ?? '—'}</span>
      <Avatar name={r.name} url={r.avatarUrl} size={40} />
      <span className="lga-row__who">
        <Link to={`/admin/customers/${r.id}`} className="lga-row__name">
          {r.name}
        </Link>
        <small>
          {r.leagueName !== r.name && <>בליגה: {r.leagueName} · </>}
          {r.field ? (r.field.text ? `${r.field.label} · ${r.field.text}` : r.field.label) : 'בלי תחום'}
        </small>
      </span>
      <span className="lga-row__tier">
        <TierEmblem tier={r.tier} size={26} label={false} />
        {TIER_LABEL[r.tier]}
      </span>
      <span className="lga-row__score">
        <b>{points(r.season.score)}</b>
        <PillarsBar pillars={r.season.pillars} />
      </span>
      <span className="lga-row__facts">
        <span title="כל הזמנים">
          <Icon name="trophy" size={14} /> {points(r.all.score)}
          {r.all.rank ? ` (#${r.all.rank})` : ''}
        </span>
        <span title="השבוע">
          <Icon name="chart" size={14} /> {points(r.week)}
        </span>
        <span title="רמה">
          <Icon name="star" size={14} /> {r.level}
        </span>
        <span title="ימים ברצף">
          <Icon name="flame" size={14} /> {r.streak}
        </span>
      </span>
      <span className="lga-row__flags">
        {r.teamHidden && (
          <span className="lga-flag is-team" title={r.teamNote || undefined}>
            <Icon name="eyeOff" size={13} /> הוסתר/ה על ידי הצוות
          </span>
        )}
        {r.hidden && !r.teamHidden && (
          <span className="lga-flag">
            <Icon name="eyeOff" size={13} /> יצא/ה מהליגה
          </span>
        )}
        {r.reports > 0 && (
          <span className="lga-flag is-alert">
            <Icon name="flag" size={13} /> {r.reports} דיווחים
          </span>
        )}
        {r.blocks > 0 && (
          <span className="lga-flag" title="כמה משתתפים חסמו את הפרופיל">
            <Icon name="lock" size={13} /> חסמו: {r.blocks}
          </span>
        )}
      </span>
      <span className="lga-row__actions">
        <button type="button" className="btn btn--sm" onClick={onHide} disabled={busy}>
          <Icon name={r.teamHidden ? 'eye' : 'eyeOff'} size={14} /> {r.teamHidden ? 'להחזיר לליגה' : 'להסתיר'}
        </button>
      </span>
    </li>
  )
}

function ReportCard({ report: r, busy, onClear, onHide }: { report: AdminLeagueReport; busy: boolean; onClear: () => void; onHide: () => void }) {
  const texts = [
    ['תחום', r.fieldText],
    ['קצת עליי', r.bio],
    ['יכול/ה לעזור ב', r.canHelp],
    ['מחפש/ת', r.lookingFor],
  ].filter(([, text]) => text)
  return (
    <article className="adm-card lga-report">
      <header className="lga-report__head">
        <div>
          <h2>
            <Link to={`/admin/customers/${r.id}`}>{r.name}</Link>
          </h2>
          <p>
            בליגה: {r.leagueName}
            {r.teamHidden && ' · כבר מוסתר/ת'}
          </p>
        </div>
        <div className="lga-report__actions">
          <button type="button" className="btn btn--sm" onClick={onClear} disabled={busy}>
            <Icon name="check" size={14} /> הכול בסדר, לסגור
          </button>
          {!r.teamHidden && (
            <button type="button" className="btn btn--sm btn--primary" onClick={onHide} disabled={busy}>
              <Icon name="eyeOff" size={14} /> להסתיר ולסגור
            </button>
          )}
        </div>
      </header>

      {texts.length > 0 ? (
        <dl className="lga-report__texts">
          {texts.map(([label, text]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd dir="auto">{text}</dd>
            </div>
          ))}
        </dl>
      ) : (
        <p className="lga-muted">בפרופיל אין טקסט חופשי. אולי התמונה או השם.</p>
      )}

      <ul className="lga-report__list">
        {r.reports.map((x, i) => (
          <li key={i}>
            <b>{x.name}</b>
            <span dir="auto">{x.reason}</span>
            <time dateTime={x.at}>{formatShortDateTime(x.at)}</time>
          </li>
        ))}
      </ul>
    </article>
  )
}

function HideModal({ hiding, busy, onClose, onSave }: { hiding: Hiding; busy: boolean; onClose: () => void; onSave: (note: string) => Promise<void> }) {
  const [note, setNote] = useState('')
  return (
    <Modal
      open
      onClose={onClose}
      title={hiding.on ? `להסתיר את ${hiding.name} מהליגה?` : `להחזיר את ${hiding.name} לליגה?`}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            ביטול
          </button>
          <button type="button" className="btn btn--primary" onClick={() => void onSave(note.trim())} disabled={busy}>
            {busy ? <span className="spinner" /> : <Icon name={hiding.on ? 'eyeOff' : 'eye'} size={16} />}
            {hiding.on ? 'להסתיר' : 'להחזיר'}
          </button>
        </>
      }
    >
      {hiding.on ? (
        <>
          <p className="lga-muted">
            הפרופיל יוצא מהטבלאות ואף משתתף לא יכול לפתוח אותו. הלקוח רואה בפרופיל שלו שהצוות הסתיר אותו. הלמידה, הנקודות והפרסים שלו לא משתנים.
          </p>
          <label className="field">
            <span className="field__label">הערה לצוות (לא נשלחת ללקוח)</span>
            <textarea className="textarea" rows={3} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} placeholder="למשל: תמונה לא מתאימה, דיברנו איתו בטלפון" />
          </label>
        </>
      ) : (
        <p className="lga-muted">הפרופיל יחזור לטבלאות במקום שלו לפי הנקודות. אם הלקוח עצמו בחר לצאת מהליגה, הוא יישאר מוסתר עד שיחזיר את עצמו.</p>
      )}
    </Modal>
  )
}

function PointsTable({ league }: { league: AdminLeague }) {
  const p = league.points
  return (
    <details className="lga-points">
      <summary>
        <Icon name="bulb" size={16} /> איך מחושבים הניקוד והדרגות
      </summary>
      <div className="lga-points__body">
        <ul>
          <li>
            <i style={{ background: PILLARS[0]!.color }} /> <b>למידה</b> נקודה על כל נקודת למידה במשחק.
          </li>
          <li>
            <i style={{ background: PILLARS[1]!.color }} /> <b>עבודות</b> {p.approvedWork} על עבודה מאושרת, {p.followDone} על משימת המשך, {p.practiceDone} על תרגול עם מאמן.
          </li>
          <li>
            <i style={{ background: PILLARS[2]!.color }} /> <b>התמדה</b> {p.activeDay} על כל יום פעילות.
          </li>
          <li>
            <i style={{ background: PILLARS[3]!.color }} /> <b>קהילה</b> הודעה {p.message} (עד {p.messageCap} בחודש), הצלחה {p.success} (עד {p.successCap}), אתגר {p.challenge} (עד {p.challengeCap}), פרגון שהתקבל {p.cheer} (עד {p.cheerCap}).
          </li>
        </ul>
        <ol className="lga-points__tiers">
          {league.tiers.map((t) => (
            <li key={t.key} style={tierStyle(t.key)}>
              <TierEmblem tier={t.key} size={22} label={false} /> {t.label} <small>מ-{points(t.min)}</small>
            </li>
          ))}
        </ol>
      </div>
    </details>
  )
}
