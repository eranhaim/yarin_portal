import { useEffect, useState, type CSSProperties } from 'react'
import { Link } from 'react-router'
import { Icon } from '../../components/Icon'
import { api, errorMessage } from '../../lib/api'
import { formatDateTime } from '../../lib/format'
import type { AdiLevel } from '../../lib/types'
import { ago, StatusChip } from './adiParts'
import { CoachUpdateBox } from './CoachUpdateBox'

// The top of the admin customer page (Yarin, 2026-12-07, in place of the board): at one look, where the customer
// is in the program, whether they are at risk of dropping out and why, what they must work on now, and what waits
// for Yarin and Oren. The server computes it from simple rules on real data (routes/admin/customerStatus.ts).
// Yarin, 2026-12-07 (mockup 17:14): understand the card in 10 seconds. The latest update from the mentor comes first
// (a call or a WhatsApp talk is newer than what the portal shows), then the counts, the top 3 for the customer and for
// the team, the service history and the guideline Adi follows. The full route and all the signals fold below.

type Tone = 'ok' | 'info' | 'warn' | 'danger'
type Item = { kind: string; title: string; detail: string; tone: Tone; link: string | null }
type ChapterState = 'completed' | 'current' | 'locked'
export type CustomerStatus = {
  level: 'ok' | 'watch' | 'high'
  reasons: { tone: Tone; text: string }[]
  where: {
    planTitle: string
    level: { index: number; total: number; title: string | null; finished: boolean }
    done: number
    total: number
    started: number
    chapters: { id: string; title: string; state: ChapterState; done: number; total: number }[]
    focus: { kind: 'diagnosis' | 'task' | 'finished'; title: string; cta: string; why: string; done: number; total: number; chapterId: string | null } | null
    route: { diagnosed: boolean; track: string | null; stage: string | null; bottleneck: string | null }
  } | null
  activity: { lastActivityAt: string; lastProgressAt: string | null; lastLoginAt: string | null; lastHeardAt: string | null }
  adi: { status: AdiLevel; reason: string; at: string | null } | null
  coach: { at: string; by: string; headline: string; snapshot: string; outside: string[]; focus: string; guidance: string } | null
  openTasks: number
  customerTodo: Item[]
  teamTodo: Item[]
  history: { at: string; done: boolean; text: string; by: string }[]
}

const LEVEL = {
  ok: { label: 'במסלול', icon: 'check', hint: 'אין סימני סיכון. ממשיכים ללוות כרגיל.' },
  watch: { label: 'צריך תשומת לב', icon: 'alert', hint: 'יש סימנים שכדאי לטפל בהם השבוע.' },
  high: { label: 'בסיכון נשירה', icon: 'alert', hint: 'כדאי ליצור קשר אישי עוד היום.' },
} as const

const TONE_ICON = { ok: 'check', info: 'clock', warn: 'alert', danger: 'alert' } as const
const KIND_ICON: Record<string, Parameters<typeof Icon>[0]['name']> = {
  returned: 'edit',
  follow: 'flag',
  mission: 'route',
  meeting: 'users',
  block: 'lock',
  commitment: 'target',
  check: 'eye',
  handin: 'inbox',
  ticket: 'chat',
  files: 'clip',
  call: 'phone',
  paused: 'pause',
  team: 'briefcase',
}

type Props = {
  customerId: string
  name: string
  gender: 'male' | 'female' | null
  /** Changes when the progress changes on the page, so the status loads again. */
  version: unknown
  onOpenChapter: (chapterId: string) => void
  /** After a quick update from the mentor is approved: the tasks and Adi on the page load again. */
  onSynced?: () => void
}

const TOP = 3

export function CustomerStatusPanel({ customerId, name, gender, version, onOpenChapter, onSynced }: Props) {
  const [status, setStatus] = useState<CustomerStatus | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [updating, setUpdating] = useState(false)
  const [reload, setReload] = useState(0)

  useEffect(() => {
    let live = true
    api<{ status: CustomerStatus }>(`/admin/customers/${customerId}/status`)
      .then((res) => live && (setStatus(res.status), setError(null)))
      .catch((err) => live && setError(errorMessage(err)))
    return () => {
      live = false
    }
  }, [customerId, version, reload])

  if (error && !status) {
    return (
      <div className="alert alert--error" role="alert">
        <Icon name="alert" size={18} /> {error}
      </div>
    )
  }
  if (!status) {
    return (
      <section className="adm-card cst cst--loading" aria-busy="true">
        <span className="spinner" />
      </section>
    )
  }

  const first = name.trim().split(/\s+/)[0] ?? name
  const g = byGender(gender)
  const level = LEVEL[status.level]
  const signals = status.reasons.filter((r) => r.tone === 'danger' || r.tone === 'warn')
  const { where, activity, coach } = status
  const pct = where?.total ? Math.round((where.done / where.total) * 100) : 0

  return (
    <section className={`adm-card cst cst--${status.level}`} aria-label={`המצב של ${first}`}>
      <header className="cst__head">
        <div className="cst__verdict">
          <span className="cst__badge" aria-hidden="true">
            <Icon name={level.icon} size={22} />
          </span>
          <div>
            <small>המצב של {first}</small>
            <h2>{level.label}</h2>
          </div>
        </div>
        <p className="cst__summary">{signals.length ? signals.slice(0, 2).map((r) => r.text).join(' ') : level.hint}</p>
        <div className="cst__actions">
          <button type="button" className={`btn btn--sm ${updating ? 'btn--ghost' : 'btn--primary'}`} onClick={() => setUpdating((u) => !u)} aria-expanded={updating}>
            <Icon name="sparkles" size={15} /> עדכון מהיר מהמלווה
          </button>
          <Link to={`/admin/customers/${customerId}/prep`} className="btn btn--sm btn--ghost" title="מה סוכם בפגישה הקודמת, מה בוצע, המספרים של המחזור ומה להחליט">
            <Icon name="flag" size={15} /> הכנה לפגישת חתך
          </Link>
        </div>
      </header>

      {updating && (
        <CoachUpdateBox
          customerId={customerId}
          name={name}
          gender={gender}
          onClose={() => setUpdating(false)}
          onApproved={() => {
            setReload((n) => n + 1)
            onSynced?.()
          }}
        />
      )}

      <div className={`cst__latest${coach ? '' : ' is-empty'}`}>
        <small>
          <Icon name="chat" size={14} /> עדכון אחרון מהמלווה
          {coach && (
            <span title={formatDateTime(coach.at)}>
              {' '}
              · {coach.by || 'המלווה'} · {ago(coach.at)}
            </span>
          )}
        </small>
        {coach ? (
          <>
            {coach.headline && <b>{coach.headline}</b>}
            {coach.snapshot && <p>{coach.snapshot}</p>}
            {coach.focus && (
              <p className="cst__latest-focus">
                <Icon name="target" size={14} /> <b>המיקוד:</b> {coach.focus}
              </p>
            )}
          </>
        ) : (
          <p>
            אין עדכון מהשבועיים האחרונים. אחרי שיחה עם {first} לחצו „עדכון מהיר מהמלווה”, וכל המערכת (עדי, המשימות וההתראות) תתעדכן.
          </p>
        )}
      </div>

      <dl className="cst__tiles">
        <div>
          <dt>משימות פתוחות</dt>
          <dd>{status.openTasks}</dd>
        </div>
        {coach && (
          <div>
            <dt>פעולות שטח שדווחו</dt>
            <dd title={coach.outside.join('\n') || undefined}>{coach.outside.length}</dd>
          </div>
        )}
        <div>
          <dt>התקדמות במסלול</dt>
          <dd title={where ? `${where.done} מתוך ${where.total} משימות` : undefined}>
            {where ? `${pct}%` : '—'}
            {where && !where.level.finished && <small>שלב {where.level.index + 1}/{where.level.total}</small>}
          </dd>
        </div>
        <div>
          <dt>פעילות אחרונה</dt>
          <dd title={formatDateTime(activity.lastActivityAt)}>
            <span className="cst__tile-text">{activity.lastLoginAt ? ago(activity.lastActivityAt) : g('עוד לא נכנס', 'עוד לא נכנסה')}</span>
          </dd>
        </div>
        {status.adi && (
          <div>
            <dt>הסטטוס של עדי</dt>
            <dd title={status.adi.reason || undefined}>
              <StatusChip level={status.adi.status} small />
            </dd>
          </div>
        )}
      </dl>

      <div className="cst__todo">
        <div>
          <h3>
            <Icon name="target" size={17} /> מה {first} {g('צריך', 'צריכה')} לעשות עכשיו
          </h3>
          <Items items={status.customerTodo} numbered empty={`אין ל${first} משימות פתוחות.`} />
        </div>
        <div>
          <h3>
            <Icon name="bell" size={17} /> מה דורש טיפול מירין ואורן
          </h3>
          <Items items={status.teamTodo} empty="שום דבר לא מחכה לכם כרגע." />
        </div>
      </div>

      <div className="cst__bottom">
        <div>
          <h3>
            <Icon name="clock" size={17} /> היסטוריית שירות
          </h3>
          {status.history.length ? (
            <ul className="cst__history">
              {status.history.map((h, i) => (
                <li key={i} className={h.done ? 'is-done' : 'is-open'}>
                  <Icon name={h.done ? 'check' : 'alert'} size={14} />
                  <span>
                    {h.text}
                    <small title={formatDateTime(h.at)}>
                      {h.by ? `${h.by} · ` : ''}
                      {ago(h.at)}
                    </small>
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="cst__empty">אין עדיין עדכונים, פגישות או פניות מ-45 הימים האחרונים.</p>
          )}
        </div>
        <div className="cst__guide">
          <h3>
            <Icon name="brain" size={17} /> ההנחיה העדכנית לעדי
          </h3>
          {coach?.guidance ? (
            <p>{coach.guidance}</p>
          ) : (
            <p className="cst__guide-none">
              אין הנחיה מיוחדת. עדי עובדת לפי המסלול, המשימות הפתוחות וסיכומי הפגישות. עדכון מהיר מהמלווה מוסיף כאן הנחיה, ועדי פועלת לפיה.
            </p>
          )}
        </div>
      </div>

      <details className="cst__more">
        <summary>
          <Icon name="map" size={16} /> המסלול, כל הסימנים והפעילות
          {where && (
            <span>
              {' '}
              · {where.done} מתוך {where.total} משימות
            </span>
          )}
        </summary>
        <dl className="cst__meta">
          <div>
            <dt>פעילות אחרונה</dt>
            <dd title={formatDateTime(activity.lastActivityAt)}>{activity.lastLoginAt ? ago(activity.lastActivityAt) : g('עוד לא נכנס', 'עוד לא נכנסה')}</dd>
          </div>
          <div>
            <dt>התקדמות אחרונה</dt>
            <dd title={activity.lastProgressAt ? formatDateTime(activity.lastProgressAt) : undefined}>{activity.lastProgressAt ? ago(activity.lastProgressAt) : 'עדיין אין'}</dd>
          </div>
          <div>
            <dt>{g('כתב לעדי', 'כתבה לעדי', 'כתב/ה לעדי')}</dt>
            <dd title={activity.lastHeardAt ? formatDateTime(activity.lastHeardAt) : undefined}>{activity.lastHeardAt ? ago(activity.lastHeardAt) : 'עדיין לא'}</dd>
          </div>
        </dl>
        <div className="cst__body">
          <div className="cst__where">
            <h3>
              <Icon name="map" size={17} /> איפה {first} עכשיו
            </h3>
            {where ? <Where where={where} g={g} onOpenChapter={onOpenChapter} /> : <p className="empty-note">לא שויכה תוכנית. בחרו תוכנית בכרטיס „תוכנית”.</p>}
          </div>
          <div className="cst__why">
            <h3>
              <Icon name="gauge" size={17} /> הסימנים
            </h3>
            <ul className="cst__reasons">
              {status.reasons.map((r, i) => (
                <li key={i} className={`is-${r.tone}`}>
                  <Icon name={TONE_ICON[r.tone]} size={15} />
                  <span>{r.text}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </details>
    </section>
  )
}

function Where({ where, g, onOpenChapter }: { where: NonNullable<CustomerStatus['where']>; g: Gendered; onOpenChapter: (id: string) => void }) {
  const pct = where.total ? Math.round((where.done / where.total) * 100) : 0
  const inProgress = Math.max(0, where.started - where.done)
  const focus = where.focus
  const chapters = where.chapters.map((c, i) => ({ ...c, number: i + 1 })).filter((c) => c.total > 0)
  const route = [where.route.track, where.route.stage, where.route.bottleneck && `צוואר בקבוק: ${where.route.bottleneck}`].filter(Boolean)

  return (
    <>
      <p className="cst__level">
        {where.level.finished ? (
          <b>{g('סיים', 'סיימה')} את כל השלבים</b>
        ) : (
          <>
            שלב {where.level.index + 1} מתוך {where.level.total}
            {where.level.title && <b> · {where.level.title}</b>}
          </>
        )}
      </p>
      <div className="cst__bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label="המשימות שהושלמו">
        <i style={{ width: `${pct}%` }} />
      </div>
      <p className="cst__count">
        {where.done} מתוך {where.total} משימות ({pct}%){inProgress > 0 && ` · ${inProgress} בתהליך`}
      </p>

      <ol className="cst__steps" aria-label="השלבים">
        {chapters.map((c) => (
          <li key={c.id} className={`is-${c.state}`} style={{ '--fill': `${c.total ? Math.round((c.done / c.total) * 100) : 0}%` } as CSSProperties}>
            <button type="button" onClick={() => onOpenChapter(c.id)} title={`${c.title}: ${c.done}/${c.total}`} aria-current={c.state === 'current' ? 'step' : undefined}>
              <span className="cst__step-num">{c.state === 'completed' ? <Icon name="check" size={13} /> : c.number}</span>
              <span className="cst__step-bar" aria-hidden="true" />
              <span className="visually-hidden">
                {c.title}: {c.done} מתוך {c.total}
              </span>
            </button>
          </li>
        ))}
      </ol>

      {focus && focus.kind !== 'finished' && (
        <div className="cst__focus">
          <small>{focus.kind === 'diagnosis' ? 'הצעד הבא' : 'המשימה הפתוחה עכשיו'}</small>
          <b>{focus.title}</b>
          <span>
            {focus.kind === 'task' && focus.total > 0 && (
              <span className="cst__dots" aria-label={`${focus.done} מתוך ${focus.total} שלבים`}>
                {Array.from({ length: focus.total }, (_, i) => (
                  <i key={i} className={i < focus.done ? 'is-done' : i === focus.done ? 'is-now' : ''} />
                ))}
              </span>
            )}
            {focus.cta}
          </span>
          {focus.chapterId && (
            <button type="button" className="btn btn--sm btn--ghost" onClick={() => onOpenChapter(focus.chapterId!)}>
              <Icon name="list" size={14} /> לשלב ברשימה
            </button>
          )}
        </div>
      )}

      {route.length > 0 ? (
        <p className="cst__route">
          <Icon name="compass" size={14} /> {route.join(' · ')}
        </p>
      ) : (
        !where.route.diagnosed && (
          <p className="cst__route">
            <Icon name="compass" size={14} /> עוד לא {g('עשה', 'עשתה', 'עשה/תה')} את אבחון העסק.
          </p>
        )
      )}
    </>
  )
}

type Gendered = (male: string, female: string, either?: string) => string

/** The male or female form of a word; when the gender is not set, `either` (by default the male form + "/ה"). */
function byGender(gender: Props['gender']): Gendered {
  return (male, female, either) => (gender === 'female' ? female : gender === 'male' ? male : (either ?? `${male}/ה`))
}

function Items({ items, numbered, empty }: { items: Item[]; numbered?: boolean; empty: string }) {
  const [all, setAll] = useState(false)
  if (items.length === 0) return <p className="cst__empty">{empty}</p>
  const List = numbered ? 'ol' : 'ul'
  const shown = all ? items : items.slice(0, TOP)
  return (
    <>
      <List className="cst__items">
        {shown.map((item, i) => (
          <li key={i} className={`is-${item.tone}`}>
            <span className="cst__item-icon" aria-hidden="true">
              <Icon name={KIND_ICON[item.kind] ?? 'flag'} size={15} />
            </span>
            <span className="cst__item-text">
              <ItemTitle item={item} />
              {item.detail && <small>{item.detail}</small>}
            </span>
          </li>
        ))}
      </List>
      {items.length > TOP && (
        <button type="button" className="cst__toggle" onClick={() => setAll((a) => !a)} aria-expanded={all}>
          <Icon name={all ? 'chevronUp' : 'chevronDown'} size={14} /> {all ? 'הצגת פחות' : `הצגת עוד ${items.length - TOP}`}
        </button>
      )}
    </>
  )
}

/** The customer page shows its sections in tabs: a hash change opens the
 *  tab of the section and scrolls to it, also when the hash is the same. */
function openSection(id: string) {
  if (window.location.hash === `#${id}`) window.dispatchEvent(new HashChangeEvent('hashchange'))
  else window.location.hash = id
}

function ItemTitle({ item }: { item: Item }) {
  if (!item.link) return <b>{item.title}</b>
  if (item.link.startsWith('#')) {
    const id = item.link.slice(1)
    return (
      <button type="button" className="cst__link" onClick={() => openSection(id)}>
        {item.title}
      </button>
    )
  }
  return (
    <Link to={item.link} className="cst__link">
      {item.title}
    </Link>
  )
}
