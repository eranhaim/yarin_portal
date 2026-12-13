import { useCallback, useEffect, useState } from 'react'
import { Icon } from '../../../../components/Icon'
import { api, errorMessage } from '../../../../lib/api'
import { isRunning, type Modeling } from '../../../../lib/modeling'
import { AnalysisTab } from './AnalysisTab'
import { CraftTab } from './CraftTab'
import { PlanTab } from './PlanTab'
import { ScriptsTab } from './ScriptsTab'
import { AI_OFF_HINT } from './shared'
import { TranscriptTab } from './TranscriptTab'
import { useScriptEdit } from './useScriptEdit'
import { Working } from './Working'
import './modelingResult.css'

// One modeling: the progress while the server works, and then the result in five tabs (the two scripts, the
// breakdown, filming and editing, the transcript, and the shooting plan). The work runs on the server; this page
// asks for it every few seconds until it ends.

const TABS = [
  { id: 'scripts', label: 'התסריטים' },
  { id: 'analysis', label: 'הניתוח' },
  { id: 'craft', label: 'צילום ועריכה' },
  { id: 'transcript', label: 'תמלול' },
  { id: 'plan', label: 'תוכנית צילום' },
] as const
type TabId = (typeof TABS)[number]['id']

export function ModelingResult({ id, ai, onBack }: { id: string; ai: boolean; onBack: () => void }) {
  const [m, setM] = useState<Modeling | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    api<{ modeling: Modeling }>(`/me/modeling/${id}`)
      .then((res) => setM(res.modeling))
      .catch((err: unknown) => setError(errorMessage(err)))
  }, [id])

  // The work runs on the server: ask every 4 seconds until it ends (also after leaving and coming back).
  const running = m ? isRunning(m.status) : false
  useEffect(() => {
    if (!running) return
    let stopped = false
    const timer = window.setInterval(() => {
      api<{ modeling: Modeling }>(`/me/modeling/${id}`)
        .then((res) => !stopped && setM(res.modeling))
        .catch(() => undefined)
    }, 4000)
    return () => {
      stopped = true
      window.clearInterval(timer)
    }
  }, [running, id])

  const start = async (path: 'retry' | 'upgrade') => {
    setError('')
    setBusy(true)
    try {
      const res = await api<{ modeling: Modeling }>(`/me/modeling/${id}/${path}`, { body: {} })
      setM(res.modeling)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  const back = (
    <button type="button" className="btn btn--ghost btn--sm mdl-back" onClick={onBack}>
      <Icon name="chevronRight" size={16} /> לכל הדוגמנויות
    </button>
  )
  if (!m)
    return error ? (
      <>
        {back}
        <p className="alert alert--error">{error}</p>
      </>
    ) : (
      <span className="spinner" />
    )

  if (isRunning(m.status) || m.status === 'uploading')
    return (
      <>
        {back}
        <Working m={m} />
      </>
    )

  if (m.status === 'failed' || !m.script)
    return (
      <section className="panel mdl-failed">
        {back}
        <p className="alert alert--error" role="alert">
          {m.error || 'משהו השתבש בדרך. נסו שוב.'}
        </p>
        {error && <p className="alert alert--error">{error}</p>}
        {m.canRetry && (
          <>
            <button type="button" className="btn btn--game" onClick={() => void start('retry')} disabled={busy || !ai}>
              {busy ? <span className="spinner" /> : <Icon name="refresh" size={16} />} לנסות שוב
            </button>
            {!ai && <small className="mdr-off">{AI_OFF_HINT}</small>}
          </>
        )}
      </section>
    )

  return (
    <>
      {back}
      {error && (
        <p className="alert alert--error" role="alert">
          {error}
        </p>
      )}
      <Ready key={m.id} m={m} ai={ai} setM={setM} busy={busy} onUpgrade={() => void start('upgrade')} />
    </>
  )
}

/** The result of a modeling that is ready. All the tabs stay mounted, so what the customer typed in one is kept while they read another. */
function Ready({ m, ai, setM, busy, onUpgrade }: { m: Modeling; ai: boolean; setM: (next: Modeling) => void; busy: boolean; onUpgrade: () => void }) {
  const [tab, setTab] = useState<TabId>('scripts')
  const patch = useCallback(
    async (body: Record<string, unknown>) => {
      const res = await api<{ modeling: Modeling }>(`/me/modeling/${m.id}`, { method: 'PATCH', body })
      setM(res.modeling)
      return res.modeling
    },
    [m.id, setM],
  )
  const script = useScriptEdit(m, patch)
  const props = { m, ai, patch }
  const old = (m.analysis?.version ?? 1) < 2
  return (
    <div className="mdr">
      {m.error && (
        <p className="alert alert--error" role="alert">
          {m.error}
        </p>
      )}
      {old && (
        <div className="alert alert--info mdr-upgrade">
          <div>
            <strong>הדוגמנות הזו נוצרה לפני השדרוג.</strong>
            <span>
              {m.canUpgrade
                ? ' אפשר להוסיף לה את הניתוח המלא (תרגום, שלושה הוקים, טבלת זמנים, צילום ועריכה) ותוכנית צילום. התסריט שכתבתם נשאר בדיוק כמו שהוא.'
                : ' מוצג כאן מה שנשמר בה. לניתוח המלא, התחילו דוגמנות חדשה.'}
            </span>
          </div>
          {m.canUpgrade && (
            <button type="button" className="btn btn--outline btn--sm" onClick={onUpgrade} disabled={busy || !ai} title={!ai ? AI_OFF_HINT : undefined}>
              {busy ? <span className="spinner" /> : <Icon name="sparkles" size={15} />} הוסיפו את הניתוח המלא
            </button>
          )}
          {m.canUpgrade && !ai && <small className="mdr-off">{AI_OFF_HINT}</small>}
        </div>
      )}
      <div className="mdr-tabs" role="tablist" aria-label="חלקי הדוגמנות">
        {TABS.map((t) => (
          <button key={t.id} type="button" role="tab" id={`mdr-tab-${t.id}`} aria-selected={tab === t.id} aria-controls={`mdr-panel-${t.id}`} className={tab === t.id ? 'is-on' : ''} onClick={() => setTab(t.id)}>
            {t.label}
          </button>
        ))}
      </div>
      <div role="tabpanel" id="mdr-panel-scripts" aria-labelledby="mdr-tab-scripts" hidden={tab !== 'scripts'}>
        <ScriptsTab {...props} script={script} setM={setM} />
      </div>
      <div role="tabpanel" id="mdr-panel-analysis" aria-labelledby="mdr-tab-analysis" hidden={tab !== 'analysis'}>
        <AnalysisTab {...props} />
      </div>
      <div role="tabpanel" id="mdr-panel-craft" aria-labelledby="mdr-tab-craft" hidden={tab !== 'craft'}>
        <CraftTab {...props} />
      </div>
      <div role="tabpanel" id="mdr-panel-transcript" aria-labelledby="mdr-tab-transcript" hidden={tab !== 'transcript'}>
        <TranscriptTab {...props} />
      </div>
      <div role="tabpanel" id="mdr-panel-plan" aria-labelledby="mdr-tab-plan" hidden={tab !== 'plan'}>
        <PlanTab {...props} script={script} />
      </div>
    </div>
  )
}
