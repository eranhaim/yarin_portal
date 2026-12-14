import { useCallback, useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { Icon } from '../../../../components/Icon'
import { api, errorMessage } from '../../../../lib/api'
import { isBusy, type CallKind, type ResearchHome } from '../../../../lib/research'
import { BusinessTabs } from '../BusinessTabs'
import '../crm.css'
import { AvatarBoard } from './AvatarBoard'
import { CallList } from './CallList'
import { CallView } from './CallView'
import { NewCallDialog } from './NewCallDialog'
import { Outreach } from './Outreach'
import './research.css'

// "אווטאר ומחקר" (Yarin's list of 12/10, items 3 and 4): one place for what the customer knows about their audience.
// The avatar by category (what they wrote in the lesson, and what they added from calls), the questions to ask next
// to every category, the research and sales calls, and the help to get calls. The address keeps the open tab and
// call (?tab=calls, ?call=<id>), and "?new=sales&lead=<id>" opens the new-call window (the CRM links here).

type Tab = 'avatar' | 'calls' | 'outreach'
const TABS: { id: Tab; label: string; icon: 'users' | 'mic' | 'send' }[] = [
  { id: 'avatar', label: 'האווטאר', icon: 'users' },
  { id: 'calls', label: 'שיחות', icon: 'mic' },
  { id: 'outreach', label: 'איך משיגים שיחות', icon: 'send' },
]

export function ResearchPage() {
  const [params, setParams] = useSearchParams()
  const [home, setHome] = useState<ResearchHome | null>(null)
  const [error, setError] = useState('')
  const [tick, setTick] = useState(0)
  const callId = params.get('call')
  const tab: Tab = callId ? 'calls' : params.get('tab') === 'calls' ? 'calls' : params.get('tab') === 'outreach' ? 'outreach' : 'avatar'
  const fresh = params.get('new')
  const newKind: CallKind | null = fresh === 'sales' || fresh === 'research' ? fresh : null

  const reload = useCallback(() => setTick((n) => n + 1), [])

  useEffect(() => {
    let alive = true
    api<ResearchHome>('/me/research')
      .then((data) => {
        if (!alive) return
        setHome(data)
        setError('')
      })
      .catch((err: unknown) => alive && setError(errorMessage(err)))
    return () => {
      alive = false
    }
  }, [tick])

  // A call that is still written down or read: the list looks again until it is done.
  const busy = home?.calls.some(isBusy) ?? false
  useEffect(() => {
    if (!busy || callId) return
    const t = window.setInterval(reload, 6000)
    return () => window.clearInterval(t)
  }, [busy, callId, reload])

  const go = useCallback(
    (next: { tab?: Tab; call?: string | null; new?: CallKind | null; lead?: string | null }) => {
      setParams((prev) => {
        const out = new URLSearchParams(prev)
        if (next.tab !== undefined) {
          out.delete('call')
          if (next.tab === 'avatar') out.delete('tab')
          else out.set('tab', next.tab)
        }
        if (next.call !== undefined) {
          if (next.call) out.set('call', next.call)
          else out.delete('call')
          if (next.call === null) out.set('tab', 'calls')
        }
        if (next.new !== undefined) {
          if (next.new) out.set('new', next.new)
          else {
            out.delete('new')
            out.delete('lead')
          }
        }
        if (next.lead !== undefined && next.lead) out.set('lead', next.lead)
        return out
      })
    },
    [setParams],
  )

  const setHypothesis = async (on: boolean) => {
    try {
      await api('/me/research/hypothesis', { method: 'PUT', body: { on } })
      reload()
    } catch (err) {
      setError(errorMessage(err))
    }
  }

  const waiting = home?.calls.reduce((n, c) => n + c.proposed, 0) ?? 0

  return (
    <div className="metric metric--biz crm rs">
      <BusinessTabs />
      <header className="tool-head">
        <div className="tool-head__text">
          <span className="gta-eyebrow">הלקוח שלכם</span>
          <h1 className="gta-title">אווטאר ומחקר</h1>
          <p>כל מה שאתם יודעים על הלקוח שלכם במקום אחד: מה שכתבתם בשיעור, ומה שלמדתם משיחות אמיתיות. כל שיחה מעדכנת את האווטאר.</p>
        </div>
        <div className="tool-head__actions">
          <button type="button" className="btn btn--game" onClick={() => go({ new: 'research' })} disabled={!home}>
            <Icon name="plus" size={16} /> שיחה חדשה
          </button>
        </div>
      </header>

      {error && (
        <p className="alert alert--error" role="alert">
          {error}
        </p>
      )}

      {!home ? (
        !error && <span className="spinner" />
      ) : (
        <>
          {!callId && <StateCard home={home} onHypothesis={(on) => void setHypothesis(on)} onOutreach={() => go({ tab: 'outreach' })} onNew={() => go({ new: 'research' })} />}

          {!callId && (
            <nav className="rs-tabs" aria-label="אווטאר ומחקר">
              {TABS.map((t) => (
                <button key={t.id} type="button" className={`rs-tabs__tab${tab === t.id ? ' is-active' : ''}`} aria-current={tab === t.id ? 'page' : undefined} onClick={() => go({ tab: t.id })}>
                  <Icon name={t.icon} size={16} />
                  {t.label}
                  {t.id === 'calls' && home.calls.length > 0 && <span className="rs-tabs__count">{home.calls.length}</span>}
                  {t.id === 'calls' && waiting > 0 && <span className="rs-tabs__dot" title={`${waiting} ממצאים מחכים לאישור`} />}
                </button>
              ))}
            </nav>
          )}

          {callId ? (
            <CallView id={callId} home={home} onBack={() => go({ call: null })} onChanged={reload} />
          ) : tab === 'avatar' ? (
            <AvatarBoard home={home} onChanged={reload} onOpenCall={(id) => go({ call: id })} onError={setError} />
          ) : tab === 'calls' ? (
            <CallList home={home} onOpen={(id) => go({ call: id })} onNew={(kind) => go({ new: kind })} />
          ) : (
            <Outreach home={home} />
          )}
        </>
      )}

      {home && newKind && (
        <NewCallDialog
          home={home}
          kind={newKind}
          leadId={params.get('lead')}
          onClose={() => go({ new: null })}
          onCreated={(id) => {
            reload()
            setParams(new URLSearchParams({ call: id }))
          }}
        />
      )}
    </div>
  )
}

/** Where the avatar stands: not checked yet, a hypothesis with an open task, or based on enough calls. */
function StateCard({ home, onHypothesis, onOutreach, onNew }: { home: ResearchHome; onHypothesis: (on: boolean) => void; onOutreach: () => void; onNew: () => void }) {
  const { state } = home
  const share = Math.min(1, state.calls / Math.max(1, state.target))
  const lesson = home.lessons.find((l) => l.chapterId)
  const tone = state.validated ? 'ok' : state.hypothesis ? 'open' : 'none'
  return (
    <section className={`rs-state rs-state--${tone}`} aria-label="מצב האווטאר">
      <span className="rs-state__icon">
        <Icon name={state.validated ? 'check' : state.hypothesis ? 'flag' : 'target'} size={20} />
      </span>
      <div className="rs-state__text">
        {state.validated ? (
          <>
            <b>האווטאר מבוסס על שיחות אמיתיות</b>
            <small>תיעדתם {state.calls} שיחות מחקר. כל שיחה נוספת ממשיכה לחדד אותו.</small>
          </>
        ) : state.hypothesis ? (
          <>
            <b>
              האווטאר שלכם מסומן כ<span className="rs-badge">השערה</span>
            </b>
            <small>
              ממשיכים הלאה איתו, והאימות נשאר משימה פתוחה: לתעד {state.target} שיחות מחקר. עד עכשיו: {state.calls} מתוך {state.target}.
            </small>
          </>
        ) : (
          <>
            <b>האווטאר עוד לא נבדק בשיחות</b>
            <small>
              תעדו {state.target} שיחות מחקר כדי לבסס אותו. קשה להשיג שיחות עכשיו? אפשר להמשיך עם אווטאר ראשוני, ולאמת אותו בהמשך.
            </small>
          </>
        )}
      </div>
      <div className="rs-state__meter" role="img" aria-label={`${state.calls} מתוך ${state.target} שיחות מחקר`}>
        <span className="rs-state__bar">
          <i style={{ inlineSize: `${share * 100}%` }} />
        </span>
        <span className="rs-state__count">
          {Math.min(state.calls, state.target)}/{state.target}
        </span>
      </div>
      <div className="rs-state__actions">
        {!state.validated && (
          <button type="button" className="btn btn--sm btn--ghost-light" onClick={onNew}>
            <Icon name="mic" size={15} /> תיעוד שיחה
          </button>
        )}
        {!state.validated && (
          <button type="button" className="btn btn--sm btn--ghost" onClick={onOutreach}>
            איך משיגים שיחות?
          </button>
        )}
        {!state.validated && !state.hypothesis && (
          <button type="button" className="btn btn--sm btn--ghost" onClick={() => onHypothesis(true)}>
            ממשיכים עם אווטאר ראשוני
          </button>
        )}
        {!state.validated && state.hypothesis && (
          <button type="button" className="crm-link rs-state__undo" onClick={() => onHypothesis(false)}>
            ביטול הסימון
          </button>
        )}
        {lesson && (
          <Link className="btn btn--sm btn--ghost" to={`/level/${lesson.chapterId}/task/${lesson.taskId}`}>
            <Icon name="edit" size={15} /> לדף האווטאר בשיעור
          </Link>
        )}
      </div>
    </section>
  )
}
