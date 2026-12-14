import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { AutoTextarea } from '../../../../components/AutoTextarea'
import { Icon } from '../../../../components/Icon'
import { api, errorMessage } from '../../../../lib/api'
import { formatDay, formatLength, isBusy, KIND_LABELS, SOURCE_LABELS, WHO_LABELS, type Call, type CallKind, type CallWho, type Finding, type ResearchCategory, type ResearchHome } from '../../../../lib/research'
import { CallChips } from './CallList'

// One call: its details, the recording, the transcript, and what was learned from it. The AI proposes findings;
// each one waits for the customer, who can fix its wording, move it to another category, send it into the avatar or
// say it is not relevant. Findings can also be written by hand, with or without the AI.

type Props = { id: string; home: ResearchHome; onBack: () => void; onChanged: () => void }

export function CallView({ id, home, onBack, onChanged }: Props) {
  const [call, setCall] = useState<Call | null>(null)
  const [error, setError] = useState('')
  const [gone, setGone] = useState(false)
  const [asking, setAsking] = useState<'call' | 'recording' | null>(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(
    () =>
      api<{ call: Call }>(`/me/research/calls/${id}`)
        .then((res) => {
          setCall(res.call)
          setError('')
        })
        .catch((err: unknown) => {
          setError(errorMessage(err))
          setGone(true)
        }),
    [id],
  )

  useEffect(() => {
    void load()
  }, [load])

  // While the recording is written down, or the AI reads the call: look again.
  const working = call ? isBusy(call) : false
  useEffect(() => {
    if (!working) return
    const t = window.setInterval(() => void load(), 4000)
    return () => window.clearInterval(t)
  }, [working, load])

  /** Runs a change that answers with the call, and shows what it says. */
  const act = async (work: () => Promise<{ call?: Call; deleted?: boolean } | unknown>, after?: () => void) => {
    setBusy(true)
    setError('')
    try {
      const res = (await work()) as { call?: Call; deleted?: boolean }
      if (res?.call) setCall(res.call)
      onChanged()
      after?.()
      if (res?.deleted) onBack()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
      setAsking(null)
    }
  }

  if (!call) {
    return (
      <section className="panel rs-callview">
        <button type="button" className="crm-link rs-back" onClick={onBack}>
          <Icon name="chevronRight" size={15} /> לכל השיחות
        </button>
        {error ? (
          <p className="alert alert--error" role="alert">
            {gone ? 'השיחה לא נמצאה. אולי היא נמחקה.' : error}
          </p>
        ) : (
          <span className="spinner" />
        )}
      </section>
    )
  }

  const proposed = call.findings.filter((f) => f.state === 'proposed')
  const added = call.findings.filter((f) => f.state === 'added')
  const dismissed = call.findings.filter((f) => f.state === 'dismissed')
  const canRead = home.ai && call.status === 'ready' && call.hasTranscript && call.analysis !== 'running'

  return (
    <div className="rs-callview">
      <button type="button" className="crm-link rs-back" onClick={onBack}>
        <Icon name="chevronRight" size={15} /> לכל השיחות
      </button>

      {error && (
        <p className="alert alert--error" role="alert">
          {error}
        </p>
      )}

      <CallDetails key={call.title} call={call} home={home} busy={busy} onSave={(patch) => void act(() => api(`/me/research/calls/${call.id}`, { method: 'PATCH', body: patch }))} />

      {/* ---------- The recording ---------- */}
      {call.source !== 'text' && (
        <section className="panel rs-part" aria-label="ההקלטה">
          <header className="rs-part__head">
            <h2>
              <Icon name="mic" size={18} /> ההקלטה
            </h2>
            {call.hasRecording && call.status !== 'listening' && asking !== 'recording' && (
              <button type="button" className="btn btn--sm btn--ghost" onClick={() => setAsking('recording')}>
                <Icon name="trash" size={15} /> מחיקת ההקלטה
              </button>
            )}
          </header>
          {asking === 'recording' && (
            <p className="rs-confirm" role="alertdialog">
              <span>למחוק את קובץ ההקלטה? {call.hasTranscript ? 'התמלול והממצאים יישארו.' : 'אין תמלול, ולכן השיחה כולה תימחק.'}</span>
              <button type="button" className="btn btn--sm btn--ghost rs-danger" disabled={busy} onClick={() => void act(() => api(`/me/research/calls/${call.id}/recording`, { method: 'DELETE' }))}>
                כן, למחוק
              </button>
              <button type="button" className="btn btn--sm btn--ghost" onClick={() => setAsking(null)}>
                ביטול
              </button>
            </p>
          )}
          {call.hasRecording && call.audioUrl ? (
            <audio className="rs-audio" controls preload="none" src={call.audioUrl} />
          ) : (
            <p className="rs-muted">קובץ ההקלטה נמחק. התמלול נשאר.</p>
          )}
          <small className="rs-muted">
            {SOURCE_LABELS[call.source]}
            {call.seconds > 0 && ` · ${formatLength(call.seconds)}`}
            {call.hasRecording && ' · פרטי: רק אתם והצוות המלווה יכולים לפתוח אותה.'}
          </small>
          {call.status === 'listening' && (
            <div className="rs-working" role="status">
              <span className="spinner" />
              <div>
                <b>כותבים את מה שנאמר{call.progress > 0 && call.progress < 1 ? ` · ${Math.round(call.progress * 100)}%` : '…'}</b>
                <small>{call.eta > 90 ? `זה לוקח בערך ${Math.ceil(call.eta / 60)} דקות. אפשר לסגור את העמוד ולחזור.` : 'עוד רגע. אפשר לסגור את העמוד ולחזור.'}</small>
                <span className="rs-working__bar">
                  <i style={{ inlineSize: `${Math.max(4, call.progress * 100)}%` }} />
                </span>
              </div>
            </div>
          )}
          {call.status === 'failed' && (
            <div className="alert alert--error rs-failed" role="alert">
              <span>{call.error || 'התמלול נכשל.'}</span>
              {call.canRetry && (
                <button type="button" className="btn btn--sm btn--ghost-light" disabled={busy} onClick={() => void act(() => api(`/me/research/calls/${call.id}/start`, { body: { analyze: home.ai } }))}>
                  <Icon name="refresh" size={15} /> לנסות שוב
                </button>
              )}
            </div>
          )}
          {call.status === 'failed' && <PasteTranscript limit={home.limits.transcript} busy={busy} onSave={(transcript) => void act(() => api(`/me/research/calls/${call.id}`, { method: 'PATCH', body: { transcript } }))} />}
        </section>
      )}

      {/* ---------- What was learned ---------- */}
      {call.status === 'ready' && (
        <section className="panel rs-part" aria-label="מה למדנו מהשיחה">
          <header className="rs-part__head">
            <h2>
              <Icon name="bulb" size={18} /> מה למדנו מהשיחה
            </h2>
            {canRead && (
              <button
                type="button"
                className={`btn btn--sm ${call.analysis === 'none' ? 'btn--game' : 'btn--ghost'}`}
                disabled={busy || home.usage.left <= 0}
                title={home.usage.left <= 0 ? 'ניצלתם את ניתוחי ה-AI של החודש' : undefined}
                onClick={() => void act(() => api(`/me/research/calls/${call.id}/analyze`, { body: {} }))}
              >
                <Icon name="sparkles" size={15} /> {call.analysis === 'none' ? 'ניתוח השיחה ב-AI' : 'ניתוח מחדש'}
              </button>
            )}
          </header>

          {call.analysis === 'running' && (
            <div className="rs-working" role="status">
              <span className="spinner" />
              <div>
                <b>קוראים את השיחה…</b>
                <small>מחפשים כאבים, אמונות, התנגדויות, רצונות, ניסיונות וציטוטים. בדרך כלל פחות מדקה.</small>
              </div>
            </div>
          )}
          {call.analysis === 'failed' && <p className="alert alert--error">{call.analysisError || 'הניתוח נכשל. נסו שוב.'}</p>}
          {!home.ai && <p className="alert alert--info">הבינה המלאכותית לא זמינה כרגע. אפשר להוסיף ממצאים ידנית, ולנתח את השיחה מאוחר יותר.</p>}
          {home.ai && home.usage.left <= 0 && call.analysis === 'none' && <p className="alert alert--info">ניצלתם את ניתוחי ה-AI של החודש. אפשר להוסיף ממצאים ידנית.</p>}

          {call.summary && <p className="rs-summary">{call.summary}</p>}

          {proposed.length > 0 && (
            <>
              <h3 className="rs-sub">
                הצעות שמחכות לכם <span>{proposed.length}</span>
              </h3>
              <p className="rs-muted">כל הצעה נכנסת לאווטאר רק אחרי שאישרתם אותה. אפשר לתקן את הניסוח או לשנות קטגוריה לפני האישור.</p>
              <ul className="rs-findings">
                {proposed.map((f) => (
                  <ProposedFinding key={f.id} finding={f} home={home} busy={busy} onDecide={(body) => void act(() => api(`/me/research/calls/${call.id}/findings/${f.id}`, { body }))} />
                ))}
              </ul>
            </>
          )}

          {added.length > 0 && (
            <>
              <h3 className="rs-sub">
                כבר באווטאר <span>{added.length}</span>
              </h3>
              <ul className="rs-findings rs-findings--added">
                {added.map((f) => (
                  <li key={f.id} className="rs-finding is-added">
                    <span className="rs-finding__cat">{labelOf(home, f.category)}</span>
                    <p className="rs-finding__text">{f.text}</p>
                    {f.quote && <q className="rs-item__quote">{f.quote}</q>}
                    <button type="button" className="crm-link rs-finding__undo" disabled={busy} onClick={() => void act(() => api(`/me/research/calls/${call.id}/findings/${f.id}`, { body: { action: 'reopen' } }))}>
                      הוצאה מהאווטאר
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}

          {call.analysis === 'ready' && call.findings.length === 0 && <p className="rs-muted">ה-AI לא מצא בשיחה ממצאים חדשים. אפשר להוסיף ידנית מה שחשוב לכם.</p>}

          <ManualFinding home={home} callId={call.id} onAdded={() => void act(() => api(`/me/research/calls/${call.id}`))} onError={setError} />

          {dismissed.length > 0 && (
            <details className="rs-dismissed">
              <summary>לא רלוונטי ({dismissed.length})</summary>
              <ul>
                {dismissed.map((f) => (
                  <li key={f.id}>
                    <span>
                      <b>{labelOf(home, f.category)}:</b> {f.text}
                    </span>
                    <button type="button" className="crm-link" disabled={busy} onClick={() => void act(() => api(`/me/research/calls/${call.id}/findings/${f.id}`, { body: { action: 'reopen' } }))}>
                      החזרה
                    </button>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </section>
      )}

      {/* ---------- The transcript ---------- */}
      {call.status === 'ready' && <Transcript key={call.transcript.length} call={call} limit={home.limits.transcript} busy={busy} onSave={(transcript) => void act(() => api(`/me/research/calls/${call.id}`, { method: 'PATCH', body: { transcript } }))} />}

      {/* ---------- Deleting the call ---------- */}
      <section className="rs-delete">
        {asking === 'call' ? (
          <p className="rs-confirm" role="alertdialog">
            <span>למחוק את השיחה, ההקלטה והתמלול? {added.length > 0 ? 'מה שכבר נכנס לאווטאר יישאר שם.' : ''}</span>
            <button type="button" className="btn btn--sm btn--ghost rs-danger" disabled={busy} onClick={() => void act(() => api(`/me/research/calls/${call.id}`, { method: 'DELETE' }), onBack)}>
              כן, למחוק
            </button>
            <button type="button" className="btn btn--sm btn--ghost" onClick={() => setAsking(null)}>
              ביטול
            </button>
          </p>
        ) : (
          call.status !== 'listening' && (
            <button type="button" className="crm-link rs-delete__link" onClick={() => setAsking('call')}>
              <Icon name="trash" size={14} /> מחיקת השיחה
            </button>
          )
        )}
      </section>
    </div>
  )
}

const labelOf = (home: ResearchHome, key: ResearchCategory) => home.categories.find((c) => c.key === key)?.label ?? key

/** The name, the day, the kind and who it was with. Saved when a field loses focus or changes. */
function CallDetails({ call, home, busy, onSave }: { call: Call; home: ResearchHome; busy: boolean; onSave: (patch: Partial<{ title: string; on: string; who: CallWho; kind: CallKind; leadId: string | null }>) => void }) {
  const [title, setTitle] = useState(call.title)
  return (
    <section className="panel rs-details">
      <div className="rs-details__top">
        <span className={`rs-call__kind rs-call__kind--${call.kind}`}>
          <Icon name={call.kind === 'sales' ? 'briefcase' : 'search'} size={18} />
        </span>
        <input
          className="input rs-details__title"
          value={title}
          maxLength={home.limits.title}
          aria-label="שם השיחה"
          onChange={(e) => setTitle(e.target.value)}
          onBlur={() => {
            const next = title.trim()
            if (next && next !== call.title) onSave({ title: next })
            else setTitle(call.title)
          }}
        />
        <CallChips call={call} />
      </div>
      <div className="rs-details__grid">
        <label className="field">
          <span className="field__label">סוג</span>
          <select className="input" value={call.kind} disabled={busy} onChange={(e) => onSave({ kind: e.target.value as CallKind })}>
            <option value="research">{KIND_LABELS.research}</option>
            <option value="sales">{KIND_LABELS.sales}</option>
          </select>
        </label>
        <label className="field">
          <span className="field__label">מתי</span>
          <input className="input" type="date" value={call.on} disabled={busy} onChange={(e) => e.target.value && onSave({ on: e.target.value })} title={formatDay(call.on)} />
        </label>
        {call.kind === 'research' ? (
          <label className="field">
            <span className="field__label">עם מי</span>
            <select className="input" value={call.who} disabled={busy} onChange={(e) => onSave({ who: e.target.value as CallWho })}>
              {(['', 'current', 'past', 'potential'] as const).map((w) => (
                <option key={w} value={w}>
                  {WHO_LABELS[w]}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <label className="field">
            <span className="field__label">ליד ב-CRM</span>
            <select className="input" value={call.leadId ?? ''} disabled={busy} onChange={(e) => onSave({ leadId: e.target.value || null })}>
              <option value="">בלי שיוך לליד</option>
              {home.leads.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
    </section>
  )
}

/** One proposal of the AI: the customer may fix it before it enters the avatar. */
function ProposedFinding({ finding: f, home, busy, onDecide }: { finding: Finding; home: ResearchHome; busy: boolean; onDecide: (body: { action: 'add' | 'dismiss'; text?: string; category?: ResearchCategory }) => void }) {
  const [text, setText] = useState(f.text)
  const [category, setCategory] = useState<ResearchCategory>(f.category)
  return (
    <li className="rs-finding">
      <select className="input rs-finding__select" value={category} onChange={(e) => setCategory(e.target.value as ResearchCategory)} aria-label="קטגוריה">
        {home.categories.map((c) => (
          <option key={c.key} value={c.key}>
            {c.label}
          </option>
        ))}
      </select>
      <AutoTextarea className="input rs-finding__edit" rows={1} value={text} maxLength={home.limits.item} onChange={(e) => setText(e.target.value)} aria-label="הממצא" />
      {f.quote ? (
        <q className="rs-item__quote">{f.quote}</q>
      ) : (
        <small className="rs-finding__noquote">
          <Icon name="alert" size={12} /> לא נמצא ציטוט מדויק בתמלול. בדקו שזה באמת נאמר.
        </small>
      )}
      <div className="rs-finding__actions">
        <button type="button" className="btn btn--sm btn--game" disabled={busy || !text.trim()} onClick={() => onDecide({ action: 'add', text: text.trim(), category })}>
          <Icon name="check" size={15} /> לאווטאר
        </button>
        <button type="button" className="btn btn--sm btn--ghost" disabled={busy} onClick={() => onDecide({ action: 'dismiss' })}>
          לא רלוונטי
        </button>
      </div>
    </li>
  )
}

/** A finding that the customer writes while they read the call. It enters the avatar at once, tied to this call. */
function ManualFinding({ home, callId, onAdded, onError }: { home: ResearchHome; callId: string; onAdded: () => void; onError: (message: string) => void }) {
  const [open, setOpen] = useState(false)
  const [category, setCategory] = useState<ResearchCategory>('pains')
  const [text, setText] = useState('')
  const [quote, setQuote] = useState('')
  const [busy, setBusy] = useState(false)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!text.trim()) return
    setBusy(true)
    try {
      await api('/me/research/items', { body: { category, text: text.trim(), quote: quote.trim(), callId } })
      setText('')
      setQuote('')
      setOpen(false)
      onAdded()
    } catch (err) {
      onError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  if (!open) {
    return (
      <button type="button" className="rs-cat__add rs-manual__open" onClick={() => setOpen(true)}>
        <Icon name="plus" size={15} /> הוספת ממצא ידנית
      </button>
    )
  }
  return (
    <form className="rs-manual" onSubmit={(e) => void submit(e)}>
      <label className="field">
        <span className="field__label">קטגוריה</span>
        <select className="input" value={category} onChange={(e) => setCategory(e.target.value as ResearchCategory)}>
          {home.categories.map((c) => (
            <option key={c.key} value={c.key}>
              {c.label}
            </option>
          ))}
        </select>
      </label>
      <label className="field rs-manual__wide">
        <span className="field__label">מה למדתם</span>
        <AutoTextarea className="input" rows={2} value={text} maxLength={home.limits.item} onChange={(e) => setText(e.target.value)} autoFocus />
      </label>
      <label className="field rs-manual__wide">
        <span className="field__label">
          ציטוט מהשיחה <small>(לא חובה)</small>
        </span>
        <AutoTextarea className="input" rows={1} value={quote} maxLength={400} placeholder="המילים המדויקות שנאמרו" onChange={(e) => setQuote(e.target.value)} />
      </label>
      <div className="rs-add__actions rs-manual__wide">
        <button type="submit" className="btn btn--sm btn--game" disabled={busy || !text.trim()}>
          {busy ? <span className="spinner" /> : <Icon name="check" size={15} />} הוספה לאווטאר
        </button>
        <button type="button" className="btn btn--sm btn--ghost" onClick={() => setOpen(false)}>
          ביטול
        </button>
      </div>
    </form>
  )
}

/** The transcript: read it, or fix what the speech recognition heard. */
/** A recording that could not be written down: the customer pastes the transcript, and the call goes on from there. */
function PasteTranscript({ limit, busy, onSave }: { limit: number; busy: boolean; onSave: (transcript: string) => void }) {
  const [text, setText] = useState<string | null>(null)
  if (text === null) {
    return (
      <button type="button" className="rs-cat__add rs-paste__open" onClick={() => setText('')}>
        <Icon name="file" size={15} /> להדביק את התמלול במקום
      </button>
    )
  }
  const ready = text.trim().length >= 40
  return (
    <div className="rs-paste">
      <textarea className="input rs-transcript__edit" rows={8} value={text} maxLength={limit} onChange={(e) => setText(e.target.value)} aria-label="התמלול של השיחה" placeholder="הדביקו כאן את התמלול, או סיכום מפורט של מה שנאמר." autoFocus />
      <div className="rs-add__actions">
        <button type="button" className="btn btn--sm btn--game" disabled={busy || !ready} onClick={() => onSave(text.trim())}>
          שמירת התמלול
        </button>
        <button type="button" className="btn btn--sm btn--ghost" onClick={() => setText(null)}>
          ביטול
        </button>
      </div>
    </div>
  )
}

function Transcript({ call, limit, busy, onSave }: { call: Call; limit: number; busy: boolean; onSave: (transcript: string) => void }) {
  const [edit, setEdit] = useState<string | null>(null)
  const [open, setOpen] = useState(call.findings.length === 0)
  return (
    <section className="panel rs-part" aria-label="התמלול">
      <header className="rs-part__head">
        <h2>
          <Icon name="file" size={18} /> התמלול
        </h2>
        <div className="rs-part__tools">
          {edit === null && open && (
            <button type="button" className="btn btn--sm btn--ghost" onClick={() => setEdit(call.transcript)}>
              <Icon name="edit" size={15} /> תיקון
            </button>
          )}
          {edit === null && (
            <button type="button" className="btn btn--sm btn--ghost" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
              <Icon name={open ? 'chevronUp' : 'chevronDown'} size={15} /> {open ? 'הסתרה' : 'הצגה'}
            </button>
          )}
        </div>
      </header>
      {call.cut && <p className="alert alert--info">ההקלטה ארוכה משעתיים. תומללו השעתיים הראשונות.</p>}
      {edit !== null ? (
        <>
          <textarea className="input rs-transcript__edit" rows={14} value={edit} maxLength={limit} onChange={(e) => setEdit(e.target.value)} aria-label="התמלול" />
          <div className="rs-add__actions">
            <button type="button" className="btn btn--sm btn--game" disabled={busy || !edit.trim()} onClick={() => onSave(edit)}>
              שמירה
            </button>
            <button type="button" className="btn btn--sm btn--ghost" onClick={() => setEdit(null)}>
              ביטול
            </button>
          </div>
        </>
      ) : open ? (
        <div className="rs-transcript" dir="auto">
          {call.transcript}
        </div>
      ) : (
        <p className="rs-muted">{call.transcript.length.toLocaleString('he-IL')} תווים. לחצו על "הצגה" כדי לקרוא.</p>
      )}
    </section>
  )
}
