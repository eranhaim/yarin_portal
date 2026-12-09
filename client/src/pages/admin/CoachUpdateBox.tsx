import { useCallback, useEffect, useState } from 'react'
import { AutoTextarea } from '../../components/AutoTextarea'
import { Icon } from '../../components/Icon'
import { LongText } from '../../components/LongText'
import { api, errorMessage } from '../../lib/api'
import type { AdiLevel } from '../../lib/types'
import { LEVEL, TICKET_KIND, WITH } from './adiParts'
import { VoiceNote } from './VoiceNote'

// The quick update from the mentor (Yarin, 2026-12-07: "עדכון מהיר מהמלווה"). After a call or a WhatsApp talk,
// Yarin or Oran write or say what happened. The AI prepares one draft: the customer's state, what they did outside
// the portal, the tasks and dates, the focus, what needs the team, the guideline for Adi, the status and a WhatsApp
// summary. The mentor checks it and approves once; the server updates Adi, the tasks, the alerts and the card.
// Nothing goes to the customer unless the mentor ticks "send".

type Owner = 'yarin' | 'oren' | 'both'
type Draft = {
  headline: string
  snapshot: string
  outside: string[]
  planDone: string[]
  planStarted: string[]
  followDone: string[]
  tasks: { text: string; due: string }[]
  focus: string
  needsUs: { text: string; owner: Owner; due?: string }[]
  adiGuidance: string
  status: AdiLevel | ''
  statusReason: string
  closeTickets: string[]
  closeBlocks: string[]
  whatsapp: string
  check: string[]
}
type Update = {
  id: string
  by: string
  source: 'text' | 'voice'
  input: string
  status: 'writing' | 'ready' | 'approved' | 'failed' | 'discarded'
  error: string
  draft: Draft | null
  approvedBy: string
  sent: boolean
  done: string[]
}
type Options = {
  plan: { id: string; title: string; chapter: string; started: boolean }[]
  follow: { id: string; title: string; dueAt: string | null }[]
  tickets: { id: string; kind: keyof typeof TICKET_KIND; text: string; at: string }[]
  blocks: { id: string; task: string; detail: string }[]
}
type Info = { ai: boolean; whatsapp: boolean; pending: Update | null; options: Options }

type PlanMark = '' | 'done' | 'started'
type Form = Omit<Draft, 'outside' | 'planDone' | 'planStarted' | 'needsUs' | 'check'> & {
  outside: string
  plan: Record<string, PlanMark>
  needsUs: { text: string; owner: Owner; due: string }[]
}

const toForm = (d: Draft): Form => ({
  ...d,
  outside: d.outside.join('\n'),
  plan: Object.fromEntries([...d.planStarted.map((id) => [id, 'started' as const]), ...d.planDone.map((id) => [id, 'done' as const])]),
  needsUs: d.needsUs.map((n) => ({ text: n.text, owner: n.owner, due: n.due ?? '' })),
})

const toggle = (list: string[], id: string, on: boolean) => (on ? [...new Set([...list, id])] : list.filter((x) => x !== id))

type Props = {
  customerId: string
  name: string
  gender: 'male' | 'female' | null
  onClose: () => void
  /** After the approval: the card, the tasks and Adi load again. */
  onApproved: () => void
}

export function CoachUpdateBox({ customerId, name, gender, onClose, onApproved }: Props) {
  const first = name.trim().split(/\s+/)[0] ?? name
  const g = (male: string, female: string) => (gender === 'female' ? female : male)
  const [info, setInfo] = useState<Info | null>(null)
  const [update, setUpdate] = useState<Update | null>(null)
  const [text, setText] = useState('')
  const [voice, setVoice] = useState(false)
  const [form, setForm] = useState<Form | null>(null)
  const [send, setSend] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<Update | null>(null)
  const [copied, setCopied] = useState(false)

  const show = useCallback((u: Update | null) => {
    setUpdate(u)
    if (u?.status === 'ready' && u.draft) setForm(toForm(u.draft))
    if (u?.status === 'failed') setText((t) => t || u.input)
  }, [])

  useEffect(() => {
    let live = true
    api<Info>(`/admin/customers/${customerId}/coach-updates`)
      .then((r) => {
        if (!live) return
        setInfo(r)
        show(r.pending)
      })
      .catch((err) => live && setError(errorMessage(err)))
    return () => {
      live = false
    }
  }, [customerId, show])

  // While the AI writes, ask every few seconds.
  useEffect(() => {
    if (update?.status !== 'writing') return
    const timer = window.setTimeout(() => {
      api<{ update: Update }>(`/admin/coach-updates/${update.id}`)
        .then((r) => show(r.update))
        .catch((err) => setError(errorMessage(err)))
    }, 2500)
    return () => window.clearTimeout(timer)
  }, [update, show])

  async function prepare() {
    setBusy(true)
    setError(null)
    try {
      const r = await api<{ update: Update }>(`/admin/customers/${customerId}/coach-updates`, { body: { text, source: voice ? 'voice' : 'text' } })
      setForm(null)
      show(r.update)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  async function discard(again: boolean) {
    if (!update) return
    setBusy(true)
    try {
      await api(`/admin/coach-updates/${update.id}/discard`, { method: 'POST' })
      if (again) setText(update.input)
      setUpdate(null)
      setForm(null)
      if (!again) onClose()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  async function approve() {
    if (!update || !form) return
    setBusy(true)
    setError(null)
    const planDone = Object.entries(form.plan).filter(([, v]) => v === 'done').map(([id]) => id)
    const planStarted = Object.entries(form.plan).filter(([, v]) => v === 'started').map(([id]) => id)
    try {
      const r = await api<{ update: Update }>(`/admin/coach-updates/${update.id}/approve`, {
        body: {
          headline: form.headline,
          snapshot: form.snapshot,
          outside: form.outside.split('\n').map((l) => l.trim()).filter(Boolean),
          planDone,
          planStarted,
          followDone: form.followDone,
          tasks: form.tasks.filter((t) => t.text.trim()),
          focus: form.focus,
          needsUs: form.needsUs.filter((n) => n.text.trim()),
          adiGuidance: form.adiGuidance,
          status: form.status,
          statusReason: form.statusReason,
          closeTickets: form.closeTickets,
          closeBlocks: form.closeBlocks,
          whatsapp: form.whatsapp,
          send: send && Boolean(info?.whatsapp),
        },
      })
      setResult(r.update)
      onApproved()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  const set = <K extends keyof Form>(key: K, value: Form[K]) => setForm((f) => (f ? { ...f, [key]: value } : f))

  const head = (
    <header className="cup__head">
      <h3>
        <Icon name="sparkles" size={18} /> עדכון מהיר מהמלווה
      </h3>
      <button type="button" className="icon-btn" onClick={onClose} aria-label="סגירה">
        <Icon name="x" size={18} />
      </button>
    </header>
  )

  if (result) {
    return (
      <section className="cup" aria-label="עדכון מהיר מהמלווה">
        {head}
        <div className="cup__done">
          <p>
            <Icon name="check" size={18} /> העדכון אושר וסונכרן.
          </p>
          <ul>
            {(result.done.length ? result.done : ['כרטיס הלקוח עודכן']).map((line) => (
              <li key={line}>
                <Icon name="check" size={14} /> {line}
              </li>
            ))}
          </ul>
          <button type="button" className="btn btn--primary btn--sm" onClick={onClose}>
            סגירה
          </button>
        </div>
      </section>
    )
  }

  if (!info) {
    return (
      <section className="cup cup--loading" aria-busy="true">
        {error ? <p className="alert alert--error">{error}</p> : <span className="spinner" />}
      </section>
    )
  }

  // ---------- Write or say what happened ----------
  if (!update || update.status === 'failed' || update.status === 'discarded') {
    return (
      <section className="cup" aria-label="עדכון מהיר מהמלווה">
        {head}
        <p className="cup__hint">
          אחרי שיחה עם {first}: כתבו או הקליטו בחופשיות מה היה. ה-AI יכין תמונת מצב, משימות ותאריכים, הנחיה לעדי, סטטוס וטיוטת הודעה. שום דבר לא נשמר ולא נשלח לפני
          שתאשרו.
        </p>
        {update?.status === 'failed' && <p className="alert alert--error">{update.error || 'לא הצלחנו להכין את העדכון. נסו שוב.'}</p>}
        {!info.ai && <p className="alert alert--error">ה-AI לא מחובר בשרת הזה, ולכן אי אפשר להכין עדכון.</p>}
        <LongText
          label={`מה היה בשיחה עם ${first}`}
          rows={6}
          maxLength={8000}
          value={text}
          onChange={setText}
          placeholder={`למשל: דיברתי עם ${first} בטלפון. ${g('הוא', 'היא')} שלח בקבוצה את טבלת הפיננסים ואת המשימות. סיכמנו שעד יום ראשון ${g('ישלים', 'תשלים')} את מחקר האווטאר. צריך לבדוק את מה ${g('ששלח', 'ששלחה')}. לא להעמיס ${g('עליו', 'עליה')} משימות חדשות.`}
        />
        <div className="cup__row">
          <VoiceNote
            value={text}
            max={8000}
            label="להקליט את העדכון"
            onText={(t) => {
              setText(t)
              setVoice(true)
            }}
          />
          <span className="cup__grow" />
          <button type="button" className="btn btn--primary" disabled={busy || !info.ai || text.trim().length < 15} onClick={() => void prepare()}>
            <Icon name="sparkles" size={16} /> {busy ? 'שולח…' : 'הכנת העדכון'}
          </button>
        </div>
        {error && <p className="alert alert--error">{error}</p>}
      </section>
    )
  }

  if (update.status === 'writing' || !form) {
    return (
      <section className="cup cup--loading" aria-busy="true" aria-label="עדכון מהיר מהמלווה">
        {head}
        <p className="cup__wait">
          <span className="spinner" /> ה-AI קורא את העדכון ומכין טיוטה (בערך חצי דקה)…
        </p>
      </section>
    )
  }

  // ---------- Check the draft and approve ----------
  const { options } = info
  const check = update.draft?.check ?? []
  const suggested = options.plan.filter((t) => form.plan[t.id])
  const others = options.plan.filter((t) => !form.plan[t.id])

  return (
    <section className="cup" aria-label="עדכון מהיר מהמלווה">
      {head}
      <div className="cup__hint">
        <p>זו טיוטה. תקנו מה שצריך ואשרו פעם אחת: הכרטיס, עדי, המשימות וההתראות יתעדכנו יחד.</p>
        {update.input && (
          <details className="cup__said">
            <summary>מה כתבתם</summary>
            <p>{update.input}</p>
          </details>
        )}
      </div>

      {check.length > 0 && (
        <ul className="cup__check">
          {check.map((c) => (
            <li key={c}>
              <Icon name="alert" size={14} /> {c}
            </li>
          ))}
        </ul>
      )}

      <div className="cup__grid">
        <fieldset className="cup__box cup__box--wide">
          <legend>תמונת מצב</legend>
          <label className="cup__field">
            <span>שורת הכותרת בכרטיס</span>
            <input className="input" value={form.headline} maxLength={200} onChange={(e) => set('headline', e.target.value)} />
          </label>
          <label className="cup__field">
            <span>איפה {first} עומד{gender === 'female' ? 'ת' : ''} עכשיו</span>
            <AutoTextarea rows={2} value={form.snapshot} maxLength={1500} onChange={(e) => set('snapshot', e.target.value)} />
          </label>
          <label className="cup__field">
            <span>פעולות שבוצעו מחוץ לפורטל (שורה לכל פעולה)</span>
            <AutoTextarea rows={2} value={form.outside} onChange={(e) => set('outside', e.target.value)} />
          </label>
          <label className="cup__field">
            <span>המיקוד המרכזי עד הפגישה הבאה</span>
            <AutoTextarea rows={1} value={form.focus} maxLength={600} onChange={(e) => set('focus', e.target.value)} />
          </label>
        </fieldset>

        <fieldset className="cup__box">
          <legend>
            משימות של {first} ({form.tasks.length})
          </legend>
          {form.tasks.map((t, i) => (
            <div key={i} className="cup__line">
              <input className="input" value={t.text} maxLength={200} aria-label="המשימה" onChange={(e) => set('tasks', form.tasks.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)))} />
              <input className="input" type="date" value={t.due} aria-label="תאריך יעד" onChange={(e) => set('tasks', form.tasks.map((x, j) => (j === i ? { ...x, due: e.target.value } : x)))} />
              <button type="button" className="icon-btn" aria-label="הסרה" onClick={() => set('tasks', form.tasks.filter((_, j) => j !== i))}>
                <Icon name="trash" size={15} />
              </button>
            </div>
          ))}
          <button type="button" className="btn btn--ghost btn--sm" onClick={() => set('tasks', [...form.tasks, { text: '', due: '' }])} disabled={form.tasks.length >= 10}>
            <Icon name="plus" size={14} /> משימה
          </button>
          <small className="cup__note">משימות חדשות נכנסות למשימות ההמשך של {first}, ועדי עוקבת אחריהן.</small>

          {options.follow.length > 0 && (
            <div className="cup__ticks">
              <b>משימות המשך שכבר בוצעו</b>
              {options.follow.map((t) => (
                <label key={t.id}>
                  <input type="checkbox" checked={form.followDone.includes(t.id)} onChange={(e) => set('followDone', toggle(form.followDone, t.id, e.target.checked))} />
                  <span>{t.title}</span>
                </label>
              ))}
            </div>
          )}
        </fieldset>

        <fieldset className="cup__box">
          <legend>מה דורש טיפול מירין ואורן ({form.needsUs.length})</legend>
          {form.needsUs.map((n, i) => (
            <div key={i} className="cup__line">
              <input className="input" value={n.text} maxLength={200} aria-label="מה לעשות" onChange={(e) => set('needsUs', form.needsUs.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)))} />
              <select className="select" value={n.owner} aria-label="אצל מי" onChange={(e) => set('needsUs', form.needsUs.map((x, j) => (j === i ? { ...x, owner: e.target.value as Owner } : x)))}>
                <option value="yarin">{WITH.yarin}</option>
                <option value="oren">{WITH.oren}</option>
                <option value="both">{WITH.both}</option>
              </select>
              <button type="button" className="icon-btn" aria-label="הסרה" onClick={() => set('needsUs', form.needsUs.filter((_, j) => j !== i))}>
                <Icon name="trash" size={15} />
              </button>
            </div>
          ))}
          <button type="button" className="btn btn--ghost btn--sm" onClick={() => set('needsUs', [...form.needsUs, { text: '', owner: 'both', due: '' }])} disabled={form.needsUs.length >= 8}>
            <Icon name="plus" size={14} /> משימת צוות
          </button>
          <small className="cup__note">נכנס למשימות הצוות של הלקוח ולמרכז הבקרה. {first} לא רואה אותן.</small>
        </fieldset>

        <fieldset className="cup__box">
          <legend>עדי</legend>
          <label className="cup__field">
            <span>ההנחיה העדכנית לעדי</span>
            <AutoTextarea rows={3} value={form.adiGuidance} maxLength={1000} onChange={(e) => set('adiGuidance', e.target.value)} />
          </label>
          <div className="cup__field">
            <span>הסטטוס (ננעל ל-10 ימים)</span>
            <div className="cup__levels" role="radiogroup" aria-label="הסטטוס">
              {(Object.keys(LEVEL) as AdiLevel[]).map((level) => (
                <button key={level} type="button" role="radio" aria-checked={form.status === level} className={`cup__level is-${level}${form.status === level ? ' is-on' : ''}`} onClick={() => set('status', level)}>
                  {LEVEL[level].label}
                </button>
              ))}
            </div>
            <input className="input" value={form.statusReason} maxLength={400} aria-label="למה הסטטוס הזה" placeholder="למשל: לא הגיש עבודה כבר שבועיים" onChange={(e) => set('statusReason', e.target.value)} />
          </div>
        </fieldset>

        {(options.tickets.length > 0 || options.blocks.length > 0) && (
          <fieldset className="cup__box">
            <legend>התראות שהשיחה סגרה</legend>
            <div className="cup__ticks">
              {options.tickets.map((t) => (
                <label key={t.id}>
                  <input type="checkbox" checked={form.closeTickets.includes(t.id)} onChange={(e) => set('closeTickets', toggle(form.closeTickets, t.id, e.target.checked))} />
                  <span>
                    <b>{TICKET_KIND[t.kind] ?? 'פנייה'}:</b> {t.text.length > 140 ? `${t.text.slice(0, 140)}…` : t.text}
                  </span>
                </label>
              ))}
              {options.blocks.map((b) => (
                <label key={b.id}>
                  <input type="checkbox" checked={form.closeBlocks.includes(b.id)} onChange={(e) => set('closeBlocks', toggle(form.closeBlocks, b.id, e.target.checked))} />
                  <span>
                    <b>תקוע:</b> {b.task}
                  </span>
                </label>
              ))}
            </div>
            <small className="cup__note">התראה מסומנת נסגרת ונשמרת בהיסטוריה. היא לא תוצג שוב.</small>
          </fieldset>
        )}

        {options.plan.length > 0 && (
          <fieldset className="cup__box">
            <legend>משימות במסלול</legend>
            {suggested.map((t) => (
              <PlanRow key={t.id} task={t} mark={form.plan[t.id] ?? ''} onMark={(m) => set('plan', { ...form.plan, [t.id]: m })} />
            ))}
            {suggested.length === 0 && <small className="cup__note">ה-AI לא מצא משימה במסלול שבוצעה. אפשר לסמן ידנית:</small>}
            {others.length > 0 && (
              <details className="cup__more">
                <summary>עוד משימות פתוחות במסלול ({others.length})</summary>
                {others.map((t) => (
                  <PlanRow key={t.id} task={t} mark="" onMark={(m) => set('plan', { ...form.plan, [t.id]: m })} />
                ))}
              </details>
            )}
          </fieldset>
        )}

        <fieldset className="cup__box cup__box--wide">
          <legend>טיוטת סיכום לוואטסאפ</legend>
          <AutoTextarea rows={5} value={form.whatsapp} maxLength={2000} onChange={(e) => set('whatsapp', e.target.value)} aria-label="טיוטת ההודעה" />
          <div className="cup__row">
            <button
              type="button"
              className="btn btn--ghost btn--sm"
              onClick={() => {
                void navigator.clipboard?.writeText(form.whatsapp).then(() => {
                  setCopied(true)
                  window.setTimeout(() => setCopied(false), 1800)
                })
              }}
            >
              <Icon name={copied ? 'check' : 'copy'} size={14} /> {copied ? 'הועתק' : 'העתקה'}
            </button>
            <label className="cup__send">
              <input type="checkbox" checked={send} disabled={!info.whatsapp || !form.whatsapp.trim()} onChange={(e) => setSend(e.target.checked)} />
              <span>{info.whatsapp ? `לשלוח ל${first} בוואטסאפ עכשיו (בחתימה שלכם)` : `וואטסאפ לא מחובר ל${first}: אפשר להעתיק ולשלוח ידנית`}</span>
            </label>
          </div>
        </fieldset>
      </div>

      {error && <p className="alert alert--error">{error}</p>}
      <div className="cup__actions">
        <button type="button" className="btn btn--primary" disabled={busy} onClick={() => void approve()}>
          <Icon name="check" size={16} /> {busy ? 'מסנכרן…' : send ? 'אישור, סנכרון ושליחה' : 'אישור וסנכרון'}
        </button>
        <button type="button" className="btn btn--ghost" disabled={busy} onClick={() => void discard(true)}>
          <Icon name="edit" size={15} /> לכתוב מחדש
        </button>
        <button type="button" className="btn btn--ghost" disabled={busy} onClick={() => void discard(false)}>
          ביטול
        </button>
      </div>
    </section>
  )
}

function PlanRow({ task, mark, onMark }: { task: Options['plan'][number]; mark: PlanMark; onMark: (m: PlanMark) => void }) {
  return (
    <div className="cup__plan">
      <span>
        <b>{task.title}</b>
        <small>{task.chapter}</small>
      </span>
      <select className="select" value={mark} aria-label={`הסטטוס של ${task.title}`} onChange={(e) => onMark(e.target.value as PlanMark)}>
        <option value="">ללא שינוי</option>
        <option value="started">בתהליך</option>
        <option value="done">בוצעה</option>
      </select>
    </div>
  )
}
