import { useState } from 'react'
import { Icon } from '../../../../components/Icon'
import { LongText } from '../../../../components/LongText'
import { Modal } from '../../../../components/Modal'
import { api, errorMessage } from '../../../../lib/api'
import { ALTERNATIVE_KINDS, type AlternativeItem, type AlternativeKind, type Modeling } from '../../../../lib/modeling'
import { Diff } from '../studio/ScriptDiff'
import { CardFill } from './CardFill'
import { ALTERNATIVE_LABELS } from './labels'
import { AI_OFF_HINT, CopyButton, type TabProps } from './shared'
import type { SaveState, ScriptEdit, ScriptFields } from './useScriptEdit'

// The two scripts next to each other: the reference's own script in Hebrew, and the customer's personal script.
// A wide screen shows two columns; a phone shows one at a time, with a switch that stays at the top of the screen.
// Under them: the thirteen alternatives. An alternative never replaces the customer's text by itself: the customer
// sees before and after, and approves.

const SAVE_WORDS: Record<SaveState, string> = { idle: '', dirty: 'יש שינויים שעוד לא נשמרו…', saving: 'שומרים…', saved: 'נשמר', error: 'השמירה לא הצליחה. ננסה שוב בשינוי הבא.' }

type Props = TabProps & { script: ScriptEdit; setM: (next: Modeling) => void }

export function ScriptsTab({ m, ai, script, setM }: Props) {
  const [side, setSide] = useState<'source' | 'mine'>('mine')
  const { edit, change } = script
  const src = m.sourceScript
  const sourceText = () => (src ? [src.hook, src.body, src.cta].filter(Boolean).join('\n\n') : m.transcript)
  const mineText = () => (edit.mode === 'points' ? edit.points : edit.body)
  const questions = m.script?.questions ?? []
  return (
    <div className="mdr-stack">
      <div className="mdr-switch" role="tablist" aria-label="איזה תסריט להציג">
        <button type="button" role="tab" aria-selected={side === 'source'} className={side === 'source' ? 'is-on' : ''} onClick={() => setSide('source')}>
          המקורי המתורגם
        </button>
        <button type="button" role="tab" aria-selected={side === 'mine'} className={side === 'mine' ? 'is-on' : ''} onClick={() => setSide('mine')}>
          האישי שלי
        </button>
      </div>

      <div className="mdr-pair">
        <section className={`panel mdr-pair__col${side === 'source' ? ' is-shown' : ''}`} aria-labelledby="mdr-source-title">
          <div className="mdr-head">
            <h2 id="mdr-source-title">התסריט המקורי המתורגם</h2>
            <CopyButton text={sourceText} label="העתקה" />
          </div>
          {src ? (
            <div className="mdr-read">
              {src.hook && (
                <div>
                  <span className="mdr-read__label">ההוק</span>
                  <p dir="auto">{src.hook}</p>
                </div>
              )}
              <div>
                <span className="mdr-read__label">התסריט</span>
                <p dir="auto" className="mdr-read__body">
                  {src.body}
                </p>
              </div>
              {src.cta && (
                <div>
                  <span className="mdr-read__label">קריאה לפעולה</span>
                  <p dir="auto">{src.cta}</p>
                </div>
              )}
            </div>
          ) : (
            <div className="mdr-read">
              <p className="mdr-hint">לדוגמנות הזו אין תרגום מסודר של המקור. זה מה שנאמר בסרטון:</p>
              <p dir="auto" className="mdr-read__body">
                {m.transcript || 'אין דיבור בסרטון הזה.'}
              </p>
            </div>
          )}
        </section>

        <section className={`panel mdr-pair__col mdr-pair__col--mine${side === 'mine' ? ' is-shown' : ''}`} aria-labelledby="mdr-mine-title">
          <div className="mdr-head">
            <h2 id="mdr-mine-title">התסריט האישי שלי</h2>
            <span className={`mdr-save${script.state === 'error' ? ' mdr-save--error' : ''}`} role="status">
              {SAVE_WORDS[script.state]}
            </span>
          </div>
          <p className="field__hint">מה שבסוגריים מרובעים [כך] הוא פרט שחסר לנו, כי אנחנו לא ממציאים עובדות על העסק שלכם. החליפו אותו בפרט האמיתי לפני הצילום.</p>
          {questions.length > 0 && (
            <div className="alert alert--info mdr-questions">
              <strong>כדי להשלים את התסריט:</strong>
              <ul>
                {questions.map((q, i) => (
                  <li key={i}>{q}</li>
                ))}
              </ul>
            </div>
          )}
          <label className="field">
            <span className="field__label">כותרת (הרעיון בשורה אחת)</span>
            <input className="input" value={edit.title} maxLength={120} onChange={(e) => change('title', e.target.value)} />
          </label>
          <label className="field">
            <span className="field__label">ההוק (המשפט הראשון)</span>
            <input className="input" value={edit.hook} maxLength={300} onChange={(e) => change('hook', e.target.value)} />
          </label>
          <div className="mdr-mode" role="radiogroup" aria-label="איך אתם רוצים להחזיק את הטקסט?">
            <button type="button" role="radio" aria-checked={edit.mode === 'verbatim'} className={edit.mode === 'verbatim' ? 'is-on' : ''} onClick={() => change('mode', 'verbatim')}>
              תסריט מילה במילה
            </button>
            <button type="button" role="radio" aria-checked={edit.mode === 'points'} className={edit.mode === 'points' ? 'is-on' : ''} onClick={() => change('mode', 'points')}>
              נקודות כלליות
            </button>
          </div>
          {edit.mode === 'verbatim' ? (
            <div className="field">
              <LongText label="התסריט" value={edit.body} onChange={(value) => change('body', value)} rows={12} maxLength={6000} className="mdl-body" />
            </div>
          ) : (
            <div className="field">
              <LongText label="נקודות כלליות" value={edit.points} onChange={(value) => change('points', value)} rows={8} maxLength={2000} placeholder="כתבו כאן את הנקודות של הסרטון, שורה לכל נקודה." />
              <span className="field__hint">התסריט המלא נשמר, ואפשר לחזור אליו בכל רגע.</span>
            </div>
          )}
          <label className="field">
            <span className="field__label">קריאה לפעולה</span>
            <input className="input" value={edit.cta} maxLength={300} onChange={(e) => change('cta', e.target.value)} />
          </label>
          <div className="mdr-actions">
            <CardFill m={m} script={script} onFilled={setM} />
            <CopyButton text={mineText} label={edit.mode === 'points' ? 'העתקת הנקודות' : 'העתקת התסריט'} className="btn btn--outline" />
          </div>
        </section>
      </div>

      <Alternatives m={m} ai={ai} script={script} setM={setM} />
    </div>
  )
}

type Offer = { kind: AlternativeKind; item: AlternativeItem }

function Alternatives({ m, ai, script, setM }: { m: Modeling; ai: boolean; script: ScriptEdit; setM: (next: Modeling) => void }) {
  const [busy, setBusy] = useState<AlternativeKind | null>(null)
  const [open, setOpen] = useState<AlternativeKind | null>(null)
  const [error, setError] = useState('')
  const [offer, setOffer] = useState<Offer | null>(null)
  const [applying, setApplying] = useState(false)
  const has = (kind: AlternativeKind) => m.alternatives.find((alt) => alt.kind === kind)
  const noScript = !script.edit.body.trim()

  const make = async (kind: AlternativeKind) => {
    setError('')
    setBusy(kind)
    setOpen(kind)
    try {
      // The AI reads the script as it is on the screen now.
      if (!(await script.flush())) throw new Error('השמירה של התסריט לא הצליחה. נסו שוב.')
      const res = await api<{ modeling: Modeling }>(`/me/modeling/${m.id}/alternatives`, { body: { kind } })
      setM(res.modeling)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(null)
    }
  }

  /** What the customer's script would become if they take this alternative. */
  const after = (o: Offer): Partial<ScriptFields> => (o.kind === 'hooks' ? { hook: o.item.hook } : { hook: o.item.hook || script.edit.hook, body: o.item.text, cta: o.item.cta || script.edit.cta })
  const use = async () => {
    if (!offer) return
    setApplying(true)
    const ok = await script.apply({ ...after(offer), ...(offer.kind === 'hooks' ? {} : { mode: 'verbatim' as const }) })
    setApplying(false)
    if (ok) setOffer(null)
    else setError('השמירה לא הצליחה. נסו שוב.')
  }

  const shown = open ? has(open) : undefined
  const next = offer ? after(offer) : {}
  const rows = (['hook', 'body', 'cta'] as const).filter((field) => next[field] !== undefined && next[field] !== script.edit[field])
  const FIELD_WORDS = { hook: 'ההוק', body: 'התסריט', cta: 'קריאה לפעולה' }
  return (
    <section className="panel" aria-labelledby="mdr-alts-title">
      <h2 id="mdr-alts-title">חלופות לתסריט</h2>
      <p className="mdr-hint">בחרו חלופה, ונכתוב אותה לפי התסריט שלכם כמו שהוא עכשיו. התסריט שלכם לא משתנה עד שתאשרו.</p>
      {!ai && <p className="alert alert--info">{AI_OFF_HINT}</p>}
      {ai && noScript && <p className="alert alert--info">כדי לקבל חלופות צריך קודם תסריט. כתבו אותו למעלה.</p>}
      <div className="mdr-alts">
        {ALTERNATIVE_KINDS.map((kind) => {
          const ready = has(kind)
          return (
            <button
              key={kind}
              type="button"
              className={`mdr-alts__btn${open === kind ? ' is-on' : ''}${ready ? ' is-ready' : ''}`}
              disabled={busy !== null || (!ready && (!ai || noScript))}
              onClick={() => (ready ? setOpen(open === kind ? null : kind) : void make(kind))}
              aria-expanded={ready ? open === kind : undefined}
            >
              {busy === kind ? <span className="spinner" /> : <Icon name={ready ? 'check' : 'sparkles'} size={15} />}
              <span>{ALTERNATIVE_LABELS[kind]}</span>
            </button>
          )
        })}
      </div>
      {busy && (
        <p className="mdr-hint" role="status">
          כותבים את „{ALTERNATIVE_LABELS[busy]}”… זה לוקח בערך חצי דקה.
        </p>
      )}
      {error && (
        <p className="alert alert--error" role="alert">
          {error}
        </p>
      )}
      {open && shown && busy !== open && (
        <div className="mdr-alt">
          <div className="mdr-head">
            <h3>{ALTERNATIVE_LABELS[open]}</h3>
            <button type="button" className="btn btn--ghost btn--sm" onClick={() => void make(open)} disabled={busy !== null || !ai || noScript} title={!ai ? AI_OFF_HINT : undefined}>
              <Icon name="refresh" size={14} /> כתבו מחדש
            </button>
          </div>
          <ul className="mdr-alt__items">
            {shown.items.map((item, i) => (
              <li key={i}>
                {item.label && <span className="chip">{item.label}</span>}
                {item.hook && (
                  <p dir="auto">
                    <b>הוק:</b> {item.hook}
                  </p>
                )}
                {item.text && (
                  <p dir="auto" className="mdr-read__body">
                    {item.text}
                  </p>
                )}
                {item.cta && (
                  <p dir="auto">
                    <b>קריאה לפעולה:</b> {item.cta}
                  </p>
                )}
                <div className="mdr-actions">
                  <button type="button" className="btn btn--outline btn--sm" onClick={() => setOffer({ kind: open, item })}>
                    <Icon name="check" size={14} /> {open === 'hooks' ? 'השתמשו בהוק הזה' : 'השתמשו בגרסה הזו'}
                  </button>
                  <CopyButton text={() => [item.hook, item.text, item.cta].filter(Boolean).join('\n\n')} label="העתקה" className="btn btn--ghost btn--sm" />
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}
      <Modal
        open={Boolean(offer)}
        onClose={() => setOffer(null)}
        title="להחליף את התסריט שלכם?"
        size="lg"
        footer={
          <>
            <button type="button" className="btn btn--ghost" onClick={() => setOffer(null)} disabled={applying}>
              השאירו את שלי
            </button>
            <button type="button" className="btn btn--game" onClick={() => void use()} disabled={applying || rows.length === 0}>
              {applying ? <span className="spinner" /> : <Icon name="check" size={16} />} אשרו והחליפו
            </button>
          </>
        }
      >
        {offer && (
          <div className="mdr-fill">
            <p className="mdr-hint">זה מה שישתנה בתסריט האישי שלכם. שום דבר לא מוחלף לפני שתאשרו.</p>
            {rows.length === 0 && <p className="alert alert--info">החלופה זהה למה שכבר כתוב אצלכם.</p>}
            {rows.map((field) => (
              <div key={field} className="mdr-fill__row is-on">
                <strong>{FIELD_WORDS[field]}</strong>
                <Diff change={{ index: 0, title: FIELD_WORDS[field], before: script.edit[field], after: next[field] ?? '', why: '', status: 'complete', question: '' }} now={script.edit[field]} />
              </div>
            ))}
          </div>
        )}
      </Modal>
    </section>
  )
}
