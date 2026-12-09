import { useState } from 'react'
import { Link } from 'react-router'
import { AutoTextarea } from '../../components/AutoTextarea'
import { Icon } from '../../components/Icon'
import { api, errorMessage } from '../../lib/api'
import { formatDateTime } from '../../lib/format'
import { AUDIENCE, AUDIENCES, CATEGORIES, CATEGORY } from '../../lib/knowledge'
import type { AdiKnowledgeStatus, BrainItem, FeedbackRuleDraft, KnowledgeAudience, KnowledgeCategory } from '../../lib/types'

// The parts of approved knowledge (PDF tasks 56–59) that the brain page and Adi's test chat share.

export function CategoryPicker({ value, onChange, disabled }: { value: KnowledgeCategory; onChange: (value: KnowledgeCategory) => void; disabled?: boolean }) {
  return (
    <div className="adm-content__audience">
      <span>סוג</span>
      {CATEGORIES.map((c) => (
        <button key={c} type="button" aria-pressed={value === c} disabled={disabled} title={CATEGORY[c].hint} onClick={() => onChange(c)}>
          {CATEGORY[c].label}
        </button>
      ))}
      <small>{CATEGORY[value].hint}</small>
    </div>
  )
}

export function AudiencePicker({ value, onChange, disabled }: { value: KnowledgeAudience; onChange: (value: KnowledgeAudience) => void; disabled?: boolean }) {
  return (
    <div className="adm-content__audience">
      <span>בשביל מי?</span>
      {AUDIENCES.map((a) => (
        <button key={a} type="button" aria-pressed={value === a} disabled={disabled} onClick={() => onChange(a)}>
          {AUDIENCE[a]}
        </button>
      ))}
    </div>
  )
}

/** When the new knowledge reaches customers, in the words of the team. */
export function GateNote({ audience }: { audience: KnowledgeAudience }) {
  return (
    <small className="adm-brain__note">
      {audience === 'coaches'
        ? 'המאמנים עוברים בדיקה עם הידע החדש לפני שהלקוחות פוגשים אותו.'
        : audience === 'adi'
          ? 'עדי משתמשת בזה מול הלקוחות רק אחרי שמנסים בשיחת הניסיון ומפרסמים בדף המוח.'
          : 'עדי: אחרי ניסיון ופרסום בדף המוח. המאמנים: אחרי שהם עוברים את הבדיקה.'}
    </small>
  )
}

/**
 * A correction becomes approved knowledge: what happened, what the AI answered and what is right. The AI proposes a
 * general wording (without the customer's details), or the team writes it; nothing is saved before they approve it.
 */
export function RuleForm({
  situation: givenSituation = '',
  answer: givenAnswer = '',
  audience: givenAudience = 'adi',
  ai,
  onSaved,
  onCancel,
}: {
  situation?: string
  answer?: string
  audience?: KnowledgeAudience
  ai: boolean
  onSaved: (item: BrainItem) => void
  onCancel?: () => void
}) {
  const fromChat = Boolean(givenAnswer)
  const [step, setStep] = useState<'correct' | 'edit'>('correct')
  const [situation, setSituation] = useState(givenSituation)
  const [answer, setAnswer] = useState(givenAnswer)
  const [correction, setCorrection] = useState('')
  const [title, setTitle] = useState('')
  const [text, setText] = useState('')
  const [category, setCategory] = useState<KnowledgeCategory>('procedure')
  const [audience, setAudience] = useState<KnowledgeAudience>(givenAudience)
  const [personal, setPersonal] = useState<string[]>([])
  const [busy, setBusy] = useState<'draft' | 'save' | null>(null)
  const [error, setError] = useState<string | null>(null)

  const propose = async () => {
    setBusy('draft')
    setError(null)
    try {
      const res = await api<{ rule: FeedbackRuleDraft }>('/admin/brain/feedback', { body: { situation, answer, correction, audience } })
      setTitle(res.rule.title)
      setText(res.rule.text)
      setCategory(res.rule.category)
      setPersonal(res.rule.personal)
      setStep('edit')
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(null)
    }
  }

  const write = () => {
    setText(text || correction)
    setPersonal([])
    setError(null)
    setStep('edit')
  }

  const save = async () => {
    setBusy('save')
    setError(null)
    try {
      const res = await api<{ item: BrainItem }>('/admin/brain/rules', { body: { title, text, category, audience } })
      onSaved(res.item)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="adm-rule">
      {step === 'correct' ? (
        <>
          {fromChat ? (
            <blockquote className="adm-rule__quote">
              <small>עדי ענתה:</small>
              {answer}
            </blockquote>
          ) : (
            <>
              <label className="field">
                <span className="field__label">מה קרה (מה המשתתף כתב או שאל)</span>
                <AutoTextarea className="textarea" rows={2} value={situation} maxLength={4000} onChange={(e) => setSituation(e.target.value)} />
              </label>
              <label className="field">
                <span className="field__label">מה ה-AI ענה (לא חובה)</span>
                <AutoTextarea className="textarea" rows={2} value={answer} maxLength={4000} onChange={(e) => setAnswer(e.target.value)} />
              </label>
            </>
          )}
          <label className="field">
            <span className="field__label">מה הנכון? (התיקון או המשוב שלכם)</span>
            <AutoTextarea
              className="textarea"
              rows={3}
              value={correction}
              maxLength={4000}
              onChange={(e) => setCorrection(e.target.value)}
              placeholder="למשל: על מחיר לא עונים בוואטסאפ. אומרים שאורן יחזור אליו היום עם כל הפרטים, ומעבירים לאורן."
            />
          </label>
          <div className="adm-brain__actions">
            {ai && (
              <button type="button" className="btn btn--sm btn--primary" disabled={busy !== null || correction.trim().length < 5} onClick={() => void propose()}>
                {busy === 'draft' ? <span className="spinner" /> : <Icon name="sparkles" size={15} />} הצעה לכלל כללי
              </button>
            )}
            <button type="button" className={`btn btn--sm ${ai ? 'btn--ghost' : 'btn--primary'}`} disabled={busy !== null || correction.trim().length < 5} onClick={write}>
              <Icon name="edit" size={15} /> לכתוב את הכלל בעצמי
            </button>
            {onCancel && (
              <button type="button" className="btn btn--sm btn--ghost" onClick={onCancel}>
                ביטול
              </button>
            )}
          </div>
        </>
      ) : (
        <>
          {personal.length > 0 && (
            <div className="alert alert--info">
              <Icon name="shield" size={16} /> הכלל כללי. פרטים של הלקוח נשארו בחוץ: {personal.join(', ')}.
            </div>
          )}
          <label className="field">
            <span className="field__label">כותרת: מתי זה נכון</span>
            <input className="input" value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} placeholder="למשל: משתתף שואל על מחיר של שירות נוסף" />
          </label>
          <label className="field">
            <span className="field__label">הכלל</span>
            <AutoTextarea className="textarea" rows={6} value={text} maxLength={6000} onChange={(e) => setText(e.target.value)} />
          </label>
          <CategoryPicker value={category} onChange={setCategory} disabled={busy !== null} />
          <AudiencePicker value={audience} onChange={setAudience} disabled={busy !== null} />
          <GateNote audience={audience} />
          <div className="adm-brain__actions">
            <button type="button" className="btn btn--sm btn--primary" disabled={busy !== null || title.trim().length < 2 || text.trim().length < 10} onClick={() => void save()}>
              {busy === 'save' ? <span className="spinner" /> : <Icon name="check" size={15} />} שמירה כידע מאושר
            </button>
            <button type="button" className="btn btn--sm btn--ghost" disabled={busy !== null} onClick={() => setStep('correct')}>
              חזרה לתיקון
            </button>
            {onCancel && (
              <button type="button" className="btn btn--sm btn--ghost" onClick={onCancel}>
                ביטול
              </button>
            )}
          </div>
        </>
      )}
      {error && <div className="alert alert--error">{error}</div>}
    </div>
  )
}

/** Adi's knowledge: what customers meet now, what changed, the test, the publish and the way back (PDF task 59). */
export function AdiKnowledgeCard({ adi, onChanged }: { adi: AdiKnowledgeStatus; onChanged: () => Promise<void> }) {
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const { draft, live } = adi

  const act = async (key: string, path: string, body: object) => {
    setBusy(key)
    setError(null)
    try {
      await api(path, { body })
      setNote('')
      await onChanged()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(null)
    }
  }

  const changes = [
    ...draft.added.map((t) => ({ sign: '+', label: 'חדש', title: t })),
    ...draft.changed.map((t) => ({ sign: '~', label: 'שונה', title: t })),
    ...draft.removed.map((t) => ({ sign: '−', label: 'יוצא', title: t })),
  ]
  const share = Math.min(1, draft.size / adi.max)

  return (
    <section className="adm-card adm-adik">
      <div className="adm-card__head">
        <div>
          <h2>
            <Icon name="chat" size={18} /> הידע של עדי
          </h2>
          <p>עדי עונה ללקוחות רק עם ידע שפורסם. כלל חדש או תיקון לעדי נכנס לטיוטה: נסו אותו בשיחת הניסיון, ואז פרסמו.</p>
        </div>
        <span className={`chip chip--${live ? 'success' : 'brand'}`}>{live ? `גרסה ${live.number} באוויר` : 'עוד לא פורסם ידע'}</span>
      </div>

      {live && (
        <p className="adm-adik__live">
          באוויר מ-{formatDateTime(live.at)} ({live.by || 'הצוות'}): {live.count} פריטים{live.note ? ` · ${live.note}` : ''}
        </p>
      )}

      {draft.published ? (
        <p className="adm-adik__ok">
          <Icon name="check" size={16} /> {draft.count ? `אין שינוי שמחכה. עדי עובדת עם כל ${draft.count} הפריטים שלה.` : 'אין עדיין ידע לעדי. הוסיפו כלל מתיקון או פריט „בשביל עדי”.'}
        </p>
      ) : (
        <>
          <ul className="adm-adik__changes">
            {changes.map((c, i) => (
              <li key={i} className={`is-${c.sign === '+' ? 'add' : c.sign === '~' ? 'change' : 'remove'}`}>
                <b aria-hidden="true">{c.sign}</b> <span className="visually-hidden">{c.label}:</span> {c.title}
              </li>
            ))}
          </ul>
          <div className="adm-adik__size" title={`${draft.size.toLocaleString('he-IL')} מתוך ${adi.max.toLocaleString('he-IL')} תווים`}>
            <span className="adm-adik__track">
              <i style={{ inlineSize: `${Math.max(1, Math.min(100, share * 100))}%` }} className={share > 0.9 ? 'is-full' : ''} />
            </span>
            <small>
              {draft.count} פריטים · {Math.round(share * 100)}% מהמקום בהודעה של עדי
            </small>
          </div>
          <div className="adm-adik__gate">
            {draft.tested ? (
              <span className="adm-adik__ok">
                <Icon name="check" size={16} /> נוסה בשיחת הניסיון{draft.testedAt ? ` ב-${formatDateTime(draft.testedAt)}` : ''}
              </span>
            ) : (
              <span>
                <Icon name="clock" size={16} /> עוד לא נוסה. <Link to="/admin/adi?tab=test&knowledge=draft">לשיחת ניסיון עם הידע החדש</Link>
              </span>
            )}
            <input className="input" value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} placeholder="מה השתנה? (לא חובה)" aria-label="הערה לגרסה" />
            <button type="button" className="btn btn--primary btn--sm" disabled={!draft.tested || busy !== null} onClick={() => void act('publish', '/admin/brain/adi/publish', { note })}>
              {busy === 'publish' ? <span className="spinner" /> : <Icon name="send" size={15} />} פרסום לעדי
            </button>
          </div>
        </>
      )}

      {adi.history.length > 0 && (
        <details className="adm-brain__notes">
          <summary>הגרסאות של עדי ({adi.history.length})</summary>
          <ul className="adm-versions">
            {adi.history.map((r) => (
              <li key={r.number}>
                <span>
                  <b>גרסה {r.number}</b> · {formatDateTime(r.at)} · {r.by || 'הצוות'} · {r.count} פריטים{r.note ? ` · ${r.note}` : ''}
                </span>
                {live?.number === r.number ? (
                  <span className="chip chip--success">באוויר</span>
                ) : (
                  <button
                    type="button"
                    className="btn btn--sm btn--ghost"
                    disabled={busy !== null}
                    onClick={() => window.confirm(`להחזיר את עדי לגרסה ${r.number}? הלקוחות יפגשו אותה מיד.`) && void act(`restore${r.number}`, '/admin/brain/adi/restore', { number: r.number })}
                  >
                    {busy === `restore${r.number}` ? <span className="spinner" /> : <Icon name="refresh" size={14} />} חזרה לגרסה הזו
                  </button>
                )}
              </li>
            ))}
          </ul>
        </details>
      )}
      {error && <div className="alert alert--error">{error}</div>}
    </section>
  )
}
