import { useCallback, useEffect, useState } from 'react'
import { Link, useParams } from 'react-router'
import { Icon } from '../../components/Icon'
import { api, errorMessage } from '../../lib/api'
import { formatDate, formatDateTime } from '../../lib/format'
import { ago } from './adiParts'
import './meetingPrep.css'

// The report before a cut meeting ("הכנה לפגישת חתך", PDF tasks 32 and 60, the V30 picture). Yarin's meeting is
// 30-45 minutes and must move the business, so this page says first what was agreed and what came of it, the numbers
// of the cycle, what moved and what still blocks. The facts are counted by rules on the server
// (server/src/meetingPrep.ts); the AI only reads them and suggests the decisions, the agenda and the questions.

type Tone = 'ok' | 'info' | 'warn' | 'danger'
type Line = { tone: Tone; text: string }
type Item = { kind: string; title: string; detail: string; tone: Tone; link: string | null }
type TaskState = 'done' | 'waiting' | 'returned' | 'open' | 'late'

type Facts = {
  name: string
  period: { from: string; to: string; days: number; fromMeeting: boolean }
  nextMeeting: { at: string; with: string } | null
  lastMeeting: {
    id: string
    at: string
    with: string
    workedOn: string
    problem: string
    goal: string
    decisions: string
    due: string | null
    tasks: { text: string; state: TaskState; label: string }[]
  } | null
  tiles: { key: string; label: string; value: string; sub: string; tone: Tone }[]
  improved: Line[]
  blocking: Line[]
  risk: { level: 'ok' | 'watch' | 'high'; reasons: Line[] }
  where: {
    planTitle: string
    level: { index: number; total: number; title: string | null; finished: boolean }
    done: number
    total: number
    focus: { title: string; cta: string } | null
    track: string | null
    bottleneck: string | null
  } | null
  customerTodo: Item[]
  teamTodo: Item[]
  works: { id: string; title: string; at: string | null; score: number | null; human: string }[]
  practice: { persona: string; title: string; score: number | null; at: string }[]
}

type AiPrep = {
  id: string
  meetingAt: string | null
  from: string
  to: string
  headline: string
  decisions: string[]
  agenda: { minutes: number; topic: string }[]
  ask: string[]
  /** The main gaps in the business itself (Adi's brief before the meeting sends them too). */
  gaps?: string[]
  focus: string
  facts: string
  by: string
  createdAt: string
}

type Data = { facts: Facts; ai: AiPrep | null; aiEnabled: boolean }

const RISK = {
  ok: { label: 'במסלול', icon: 'check' },
  watch: { label: 'צריך תשומת לב', icon: 'alert' },
  high: { label: 'בסיכון נשירה', icon: 'alert' },
} as const

const STATE_ICON: Record<TaskState, Parameters<typeof Icon>[0]['name']> = { done: 'check', waiting: 'inbox', returned: 'edit', open: 'clock', late: 'alert' }
const TILE_ICON: Record<string, Parameters<typeof Icon>[0]['name']> = {
  meeting: 'flag',
  route: 'route',
  works: 'file',
  leads: 'users',
  money: 'wallet',
  practice: 'mic',
  adi: 'chat',
}

export function MeetingPrepPage() {
  const { id = '' } = useParams()
  const [data, setData] = useState<Data | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [writing, setWriting] = useState(false)
  const [aiError, setAiError] = useState<string | null>(null)
  const [checked, setChecked] = useState<Set<number>>(new Set())

  const load = useCallback(() => {
    api<Data>(`/admin/customers/${id}/prep`)
      .then((res) => (setData(res), setError(null)))
      .catch((err) => setError(errorMessage(err)))
  }, [id])

  useEffect(load, [load])

  async function write() {
    setWriting(true)
    setAiError(null)
    try {
      setData(await api<Data>(`/admin/customers/${id}/prep`, { method: 'POST' }))
      setChecked(new Set())
    } catch (err) {
      setAiError(errorMessage(err))
    } finally {
      setWriting(false)
    }
  }

  const back = (
    <Link to={`/admin/customers/${id}`} className="adm-back mpr-noprint">
      <Icon name="arrowLeft" size={16} /> לכרטיס הלקוח
    </Link>
  )

  if (error && !data) {
    return (
      <div className="adm-page">
        {back}
        <div className="alert alert--error" role="alert">
          <Icon name="alert" size={18} /> {error}
        </div>
      </div>
    )
  }
  if (!data) {
    return (
      <div className="page-loader">
        <span className="spinner" />
      </div>
    )
  }

  const { facts: f, ai } = data
  const first = f.name.trim().split(/\s+/)[0] ?? f.name
  const risk = RISK[f.risk.level]
  const m = f.lastMeeting

  return (
    <div className="adm-page mpr">
      {back}

      <header className={`adm-card mpr__head mpr__head--${f.risk.level}`}>
        <div className="mpr__title">
          <small>הכנה לפגישת חתך</small>
          <h1>
            {f.name} <span>| סיכום מחזור עבודה של {f.period.days} ימים</span>
          </h1>
          <p>
            {formatDate(f.period.from)} – {formatDate(f.period.to)}
            {f.period.fromMeeting ? ' · מאז הפגישה הקודמת' : ' · אין פגישה מסוכמת ב-60 הימים האחרונים'}
            {f.nextMeeting && (
              <>
                {' '}
                · <b>הפגישה הבאה: {formatDateTime(f.nextMeeting.at)} עם {f.nextMeeting.with}</b>
              </>
            )}
          </p>
        </div>
        <div className="mpr__risk">
          <Icon name={risk.icon} size={18} /> {risk.label}
        </div>
        <div className="mpr__actions mpr-noprint">
          <button type="button" className="btn btn--outline btn--sm" onClick={() => window.print()}>
            <Icon name="file" size={15} /> הדפסה
          </button>
          <Link to={`/admin/customers/${id}#adi`} className="btn btn--primary btn--sm">
            <Icon name="edit" size={15} /> לכתוב את סיכום הפגישה
          </Link>
        </div>
      </header>

      {ai?.headline && <p className="mpr__headline">{ai.headline}</p>}

      <section className="mpr__tiles" aria-label="המספרים של המחזור">
        {f.tiles.map((t) => (
          <div key={t.key} className={`mpr__tile is-${t.tone}`}>
            <span className="mpr__tile-icon" aria-hidden="true">
              <Icon name={TILE_ICON[t.key] ?? 'chart'} size={18} />
            </span>
            <b>{t.value}</b>
            <span className="mpr__tile-label">{t.label}</span>
            <small>{t.sub}</small>
          </div>
        ))}
      </section>

      <div className="mpr__cols">
        <section className="adm-card mpr__col mpr__col--up">
          <h2>
            <Icon name="chart" size={18} /> מה התקדם מאז הפגישה הקודמת
          </h2>
          <Lines lines={f.improved} empty={`לא נרשמה התקדמות במחזור הזה. כדאי לשאול את ${first} מה קרה.`} />
        </section>
        <section className="adm-card mpr__col mpr__col--block">
          <h2>
            <Icon name="lock" size={18} /> מה עדיין מעכב
          </h2>
          <Lines lines={f.blocking} empty="אין סימני עיכוב בנתונים." />
        </section>
      </div>

      <section className="adm-card mpr__meeting">
        <h2>
          <Icon name="users" size={18} /> מה סוכם בפגישה הקודמת
          {m && (
            <small>
              {formatDate(m.at)} · עם {m.with}
            </small>
          )}
        </h2>
        {m ? (
          <>
            <dl className="mpr__agreed">
              {m.workedOn && (
                <div>
                  <dt>על מה עבדנו</dt>
                  <dd>{m.workedOn}</dd>
                </div>
              )}
              {m.decisions && (
                <div>
                  <dt>החלטות</dt>
                  <dd>{m.decisions}</dd>
                </div>
              )}
              {m.goal && (
                <div>
                  <dt>היעד עד הפגישה הזו</dt>
                  <dd>{m.goal}</dd>
                </div>
              )}
            </dl>
            {m.tasks.length > 0 ? (
              <ul className="mpr__tasks">
                {m.tasks.map((t, i) => (
                  <li key={i} className={`is-${t.state}`}>
                    <Icon name={STATE_ICON[t.state]} size={15} />
                    <span>{t.text}</span>
                    <em>{t.label}</em>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mpr__empty">לא נרשמו משימות בפגישה הקודמת.</p>
            )}
            {m.due && <p className="mpr__due">תאריך היעד למשימות: {formatDate(m.due)}</p>}
          </>
        ) : (
          <p className="mpr__empty">
            עוד אין סיכום פגישה. אחרי הפגישה כתבו סיכום בכרטיס הלקוח: ההכנה הבאה תתחיל ממנו.
          </p>
        )}
      </section>

      <section className="adm-card mpr__ai">
        <div className="mpr__ai-head">
          <h2>
            <Icon name="sparkles" size={18} /> המלצות לפגישה
          </h2>
          {ai && (
            <small title={formatDateTime(ai.createdAt)}>
              נכתב {ago(ai.createdAt)}
              {ai.by ? ` · לבקשת ${ai.by}` : ' · לבד, לפני הפגישה'}
            </small>
          )}
          {data.aiEnabled && (
            <button type="button" className="btn btn--outline btn--sm mpr-noprint" onClick={write} disabled={writing}>
              {writing ? <span className="spinner" /> : <Icon name="refresh" size={15} />} {ai ? 'לכתוב מחדש' : 'להכין עכשיו'}
            </button>
          )}
        </div>
        {aiError && (
          <div className="alert alert--error" role="alert">
            <Icon name="alert" size={16} /> {aiError}
          </div>
        )}
        {writing && !ai && <p className="mpr__empty">קוראים את הנתונים ואת תיק העסק… זה לוקח כחצי דקה.</p>}
        {!ai && !writing && (
          <p className="mpr__empty">
            {data.aiEnabled
              ? 'ה-AI קורא את המספרים של המחזור ואת תיק העסק, ומציע החלטות, סדר יום ושאלות. ההכנה נכתבת לבד יום וחצי לפני פגישה שנקבעה.'
              : 'ה-AI לא מחובר בשרת הזה. הנתונים למעלה מלאים ומספיקים להכנה.'}
          </p>
        )}
        {ai && (
          <div className="mpr__ai-body">
            {ai.focus && (
              <div className="mpr__focus">
                <small>המיקוד המומלץ לשבועיים הבאים</small>
                <b>{ai.focus}</b>
              </div>
            )}
            {(ai.gaps?.length ?? 0) > 0 && (
              <div className="mpr__gaps">
                <h3>פערים בעסק</h3>
                <ul>
                  {ai.gaps?.map((g, i) => (
                    <li key={i}>{g}</li>
                  ))}
                </ul>
              </div>
            )}
            <div className="mpr__ai-grid">
              <div>
                <h3>החלטות לקבל</h3>
                <ul className="mpr__decisions">
                  {ai.decisions.map((d, i) => (
                    <li key={i}>
                      <label>
                        <input
                          type="checkbox"
                          checked={checked.has(i)}
                          onChange={() =>
                            setChecked((s) => {
                              const next = new Set(s)
                              if (next.has(i)) next.delete(i)
                              else next.add(i)
                              return next
                            })
                          }
                        />
                        <span>{d}</span>
                      </label>
                    </li>
                  ))}
                </ul>
                {ai.ask.length > 0 && (
                  <>
                    <h3>לשאול את {first}</h3>
                    <ul className="mpr__ask">
                      {ai.ask.map((q, i) => (
                        <li key={i}>{q}</li>
                      ))}
                    </ul>
                  </>
                )}
              </div>
              <Agenda agenda={ai.agenda} />
            </div>
            <details className="mpr__facts mpr-noprint">
              <summary>על מה זה מבוסס</summary>
              <pre>{ai.facts}</pre>
            </details>
          </div>
        )}
      </section>

      <div className="mpr__cols">
        <section className="adm-card mpr__col">
          <h2>
            <Icon name="target" size={18} /> פתוח אצל {first}
          </h2>
          <ItemList items={f.customerTodo} empty={`אין ל${first} משימות פתוחות.`} />
        </section>
        <section className="adm-card mpr__col">
          <h2>
            <Icon name="bell" size={18} /> מה מחכה לכם
          </h2>
          <ItemList items={f.teamTodo} empty="שום דבר לא מחכה לכם." />
        </section>
      </div>

      {(f.works.length > 0 || f.practice.length > 0) && (
        <section className="adm-card mpr__done">
          <h2>
            <Icon name="list" size={18} /> העבודות והתרגולים של {first} במחזור
          </h2>
          <ul>
            {f.works.map((w) => (
              <li key={w.id}>
                <Icon name="file" size={14} />
                <span>{w.title}</span>
                {w.score !== null && <b className={w.score >= 75 ? 'is-ok' : w.score >= 55 ? 'is-warn' : 'is-danger'}>{w.score}</b>}
                {w.at && <small>{formatDate(w.at)}</small>}
              </li>
            ))}
            {f.practice.map((p, i) => (
              <li key={`p${i}`}>
                <Icon name="mic" size={14} />
                <span>
                  {p.persona}
                  {p.title ? `: ${p.title}` : ''}
                </span>
                {p.score !== null && <b className={p.score >= 75 ? 'is-ok' : p.score >= 55 ? 'is-warn' : 'is-danger'}>{p.score}</b>}
                <small>{formatDate(p.at)}</small>
              </li>
            ))}
          </ul>
        </section>
      )}

      {f.where && (
        <p className="mpr__where">
          <Icon name="map" size={15} /> {f.where.planTitle} · שלב {f.where.level.index + 1} מתוך {f.where.level.total}
          {f.where.level.title ? ` (${f.where.level.title})` : ''} · {f.where.done} מתוך {f.where.total} שיעורים
          {f.where.bottleneck ? ` · צוואר בקבוק: ${f.where.bottleneck}` : ''}
          {f.where.focus ? ` · עכשיו: ${f.where.focus.title}` : ''}
        </p>
      )}
    </div>
  )
}

function Lines({ lines, empty }: { lines: Line[]; empty: string }) {
  if (!lines.length) return <p className="mpr__empty">{empty}</p>
  return (
    <ul className="mpr__lines">
      {lines.map((l, i) => (
        <li key={i} className={`is-${l.tone}`}>
          {l.text}
        </li>
      ))}
    </ul>
  )
}

function ItemList({ items, empty }: { items: Item[]; empty: string }) {
  if (!items.length) return <p className="mpr__empty">{empty}</p>
  return (
    <ul className="mpr__lines">
      {items.map((item, i) => (
        <li key={i} className={`is-${item.tone}`}>
          {item.link && !item.link.startsWith('#') ? <Link to={item.link}>{item.title}</Link> : <b>{item.title}</b>}
          {item.detail && <small>{item.detail}</small>}
        </li>
      ))}
    </ul>
  )
}

/** The agenda as a time line: each part's width follows its minutes. */
function Agenda({ agenda }: { agenda: AiPrep['agenda'] }) {
  const total = agenda.reduce((sum, a) => sum + a.minutes, 0)
  if (!agenda.length) return null
  const starts = agenda.map((_, i) => agenda.slice(0, i).reduce((sum, a) => sum + a.minutes, 0))
  return (
    <div className="mpr__agenda">
      <h3>
        סדר יום <small>{total} דקות</small>
      </h3>
      <div className="mpr__agenda-bar" aria-hidden="true">
        {agenda.map((a, i) => (
          <i key={i} style={{ flexGrow: a.minutes }} />
        ))}
      </div>
      <ol>
        {agenda.map((a, i) => (
          <li key={i}>
            <span className="mpr__agenda-time">
              {starts[i]}–{starts[i] + a.minutes}′
            </span>
            <span>{a.topic}</span>
          </li>
        ))}
      </ol>
    </div>
  )
}
