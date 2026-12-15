import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { Link, useParams, useSearchParams } from 'react-router'
import { Icon } from '../../../components/Icon'
import { api, errorMessage } from '../../../lib/api'
import { formatShortDateTime } from '../../../lib/format'
import type { LessonNote } from '../../../lib/types'
import { BarEditor } from './BarEditor'
import { CardCheck, CardEditor } from './CardPanel'
import { KnowledgePanel } from './KnowledgePanel'
import { ReviewRulesPanel } from './ReviewRulesPanel'
import { GAP_LABEL, MATERIAL_KEYS, MATERIALS, sameCard, STATE_ICON, STATE_LABEL, type CardContent, type CardReply, type CompareView, type GapKind, type GapView, type LessonAudit, type MaterialKey } from './types'
import './lessons.css'

// One lesson in "חומרי השיעורים": each material with what to do when it is missing, and the comparison of the
// lesson's Google Docs document with what the portal holds.

type Loaded = { lesson: LessonAudit | null; compare: CompareView | null; ai: boolean }
type Tab = 'materials' | 'knowledge' | 'card' | 'bar' | 'test' | 'review'
const TABS: { key: Tab; label: string }[] = [
  { key: 'materials', label: 'חומרים' },
  { key: 'knowledge', label: 'ידע מקצועי' },
  { key: 'card', label: 'כרטיס ידע' },
  { key: 'bar', label: 'רף ודוגמאות' },
  { key: 'test', label: 'בדיקה ופרסום' },
  // How Yarin and Oran check the work of this lesson (15 Dec): every lesson, with or without a card.
  { key: 'review', label: 'הוראות בדיקה' },
]

export function LessonPage() {
  const { planId = '', taskId = '' } = useParams()
  const [params, setParams] = useSearchParams()
  const [data, setData] = useState<Loaded | null>(null)
  const [error, setError] = useState('')
  // The knowledge card: what the server holds, and the team's edits that are not saved yet.
  const [card, setCard] = useState<CardReply | null>(null)
  const [edit, setEdit] = useState<CardContent | null>(null)
  const [cardError, setCardError] = useState('')
  const [saving, setSaving] = useState(false)
  const [notice, setNotice] = useState('')
  const base = `/admin/lesson-center/plans/${planId}/tasks/${taskId}`
  const asked = params.get('tab')
  const lesson = data?.lesson
  const hasCard = lesson ? lesson.items.card.state !== 'na' : true
  const tab: Tab = asked === 'knowledge' || asked === 'review' ? asked : hasCard && (asked === 'card' || asked === 'bar' || asked === 'test') ? asked : 'materials'
  // A lesson without a knowledge card (a diagnosis lesson) has the materials and the knowledge only.
  const tabs = TABS.filter((t) => hasCard || t.key === 'materials' || t.key === 'knowledge' || t.key === 'review')
  const dirty = !!card && !!edit && !sameCard(edit, card.card.draft)

  const load = useCallback(() => {
    setError('')
    api<Loaded>(base)
      .then(setData)
      .catch((err) => setError(errorMessage(err)))
  }, [base])

  useEffect(() => {
    load()
  }, [load])

  const update = (patch: Partial<Loaded>) => setData((d) => (d ? { ...d, ...patch } : d))

  /** A new card from the server. The edits stay when they are not saved yet, unless `replace`. */
  const onReply = useCallback((r: CardReply, replace = true) => {
    setCard(r)
    if (replace) setEdit(r.card.draft)
    setData((d) => (d ? { ...d, lesson: r.lesson } : d))
  }, [])

  useEffect(() => {
    if (tab === 'materials' || tab === 'review' || card) return
    api<CardReply>(`${base}/card`)
      .then((r) => onReply(r))
      .catch((err) => setCardError(errorMessage(err)))
  }, [tab, card, base, onReply])

  // Unsaved edits of the card: ask before the page is closed.
  useEffect(() => {
    if (!dirty) return
    const onLeave = (e: BeforeUnloadEvent) => e.preventDefault()
    window.addEventListener('beforeunload', onLeave)
    return () => window.removeEventListener('beforeunload', onLeave)
  }, [dirty])

  useEffect(() => {
    if (!notice) return
    const t = window.setTimeout(() => setNotice(''), 2500)
    return () => window.clearTimeout(t)
  }, [notice])

  const saveCard = async (): Promise<boolean> => {
    if (!edit) return true
    const sent = edit
    setSaving(true)
    setCardError('')
    try {
      const r = await api<CardReply>(`${base}/card`, { method: 'PUT', body: { content: sent } })
      setCard(r)
      // Keep what was typed while saving.
      setEdit((cur) => (cur === sent ? r.card.draft : cur))
      setData((d) => (d ? { ...d, lesson: r.lesson } : d))
      setNotice('הטיוטה נשמרה. ה-AI יקרא אותה אחרי בדיקה ופרסום.')
      return true
    } catch (err) {
      setCardError(errorMessage(err))
      return false
    } finally {
      setSaving(false)
    }
  }

  const goTab = (t: Tab) => {
    setCardError('')
    setParams(t === 'materials' ? {} : { tab: t })
    window.scrollTo({ top: 0 })
  }
  const editor = `/admin/plans/${planId}?task=${taskId}`

  return (
    <div className="adm-page lc lc-one">
      <Link to={`/admin/lessons?plan=${planId}`} className="adm-back">
        <Icon name="chevronRight" size={15} /> כל השיעורים
      </Link>
      {error && <div className="alert alert--error">{error}</div>}
      {!data && !error && (
        <div className="page-loader">
          <span className="spinner" />
        </div>
      )}
      {data && !lesson && <p className="empty-note">השיעור לא נמצא.</p>}
      {lesson && (
        <>
          <header className="adm-page__head">
            <div>
              <small className="lc-one__eyebrow">
                שלב {lesson.level} · {lesson.chapter} · שיעור {lesson.index}
              </small>
              <h1>{lesson.title}</h1>
              <p>
                {lesson.done === lesson.total ? 'לשיעור יש את כל החומרים.' : `${lesson.done} מתוך ${lesson.total} חומרים במקום.`} {lesson.practice === 'diagnosis' && 'שיעור אבחון: אין לו מסמך ומסך עבודה משלו.'}
              </p>
            </div>
            <div className="adm-page__actions">
              <Link to={editor} className="btn btn--ghost btn--sm">
                <Icon name="layers" size={15} /> בעורך התוכנית
              </Link>
            </div>
          </header>

          {tabs.length > 1 && (
            <div className="adm-tabs lc-tabs" role="tablist" aria-label="אזורים בשיעור">
              {tabs.map((t) => {
                const state = t.key === 'card' || t.key === 'bar' ? lesson.items[t.key].state : null
                return (
                  <button key={t.key} type="button" role="tab" aria-selected={tab === t.key} className="adm-tab" onClick={() => goTab(t.key)}>
                    {t.label}
                    {t.key === 'materials' && (
                      <small className="lc-tabs__n">
                        {lesson.done}/{lesson.total}
                      </small>
                    )}
                    {state && state !== 'ok' && <i className={`lc-tabs__dot lc-tabs__dot--${state}`} aria-label={t.key === 'bar' || t.key === 'card' ? lesson.items[t.key].note : ''} />}
                    {t.key === 'test' && dirty && <i className="lc-tabs__dot lc-tabs__dot--unchecked" aria-label="יש שינויים שלא נשמרו" />}
                  </button>
                )
              })}
            </div>
          )}

          {tab === 'knowledge' && <KnowledgePanel planId={planId} taskId={taskId} base={base} title={lesson.title} hasCard={hasCard} card={card} edit={edit} onEdit={setEdit} goTab={goTab} onLessonChanged={load} />}

          {tab === 'materials' && (
            <>
              <section className="adm-card lc-mats" aria-label="החומרים של השיעור">
                <h2>מה יש ומה חסר</h2>
                <ul>
                  {MATERIAL_KEYS.map((k) => (
                    <MaterialRow key={k} k={k} lesson={lesson} editor={editor} base={base} planId={planId} taskId={taskId} onLesson={(l) => update({ lesson: l })} onCard={() => goTab(k === 'bar' ? 'bar' : 'card')} />
                  ))}
                </ul>
              </section>

              {lesson.practice !== 'diagnosis' && (
                <SourcePanel
                  lesson={lesson}
                  compare={data.compare}
                  ai={data.ai}
                  base={base}
                  cardDirty={dirty}
                  onChange={update}
                  onCardChanged={() => {
                    setCard(null)
                    setEdit(null)
                  }}
                />
              )}
            </>
          )}

          {tab !== 'materials' && tab !== 'review' && cardError && <div className="alert alert--error">{cardError}</div>}
          {tab !== 'materials' && tab !== 'review' && !card && !cardError && (
            <div className="page-loader">
              <span className="spinner" />
            </div>
          )}
          {tab === 'card' && card && edit && <CardEditor reply={card} edit={edit} onEdit={setEdit} base={base} dirty={dirty} onSave={saveCard} onReply={(r) => onReply(r)} goTab={goTab} />}
          {tab === 'bar' && card && (
            <section className="adm-card lb-one" aria-label="רף הבדיקה של המשימה">
              <header>
                <h2>רף הבדיקה ותשובות לדוגמה</h2>
                <p className="adm-muted">מה הבוחן חייב לבדוק במשימה הזו, ותשובות בשלוש רמות עם הסבר ומשוב. רק רף מאושר מגיע לבוחן, לטיוטת הבדיקה של הצוות ולמאמנים.</p>
              </header>
              <BarEditor
                base={base}
                item={card.bar}
                ai={card.ai}
                onItem={(bar) => {
                  setCard((c) => (c ? { ...c, bar } : c))
                  setData((d) => (d?.lesson ? { ...d, lesson: { ...d.lesson, items: { ...d.lesson.items, bar: bar.state } } } : d))
                }}
              />
            </section>
          )}
          {tab === 'review' && <ReviewRulesPanel taskId={taskId} />}
          {tab === 'test' && card && <CardCheck reply={card} base={base} dirty={dirty} saving={saving} onSave={saveCard} onReply={(r) => onReply(r, !dirty)} goTab={goTab} />}

          {(tab === 'card' || tab === 'knowledge') && (dirty || notice) && (
            <div className={`adm-savebar lc-savebar${dirty ? '' : ' is-saved'}`} role="status">
              <span>{dirty ? 'יש בכרטיס שינויים שלא נשמרו' : notice}</span>
              {dirty && (
                <>
                  <button type="button" className="btn btn--primary btn--sm" onClick={() => void saveCard()} disabled={saving}>
                    {saving ? <span className="spinner" /> : <Icon name="check" size={14} />} שמירת הטיוטה
                  </button>
                  <button
                    type="button"
                    className="btn btn--ghost btn--sm lc-savebar__undo"
                    disabled={saving}
                    onClick={() => {
                      if (card && window.confirm('לבטל את השינויים שלא נשמרו?')) setEdit(card.card.draft)
                    }}
                  >
                    ביטול
                  </button>
                </>
              )}
            </div>
          )}
        </>
      )}
    </div>
  )
}

type RowProps = { k: MaterialKey; lesson: LessonAudit; editor: string; base: string; planId: string; taskId: string; onLesson: (l: LessonAudit) => void; onCard: () => void }

function MaterialRow({ k, lesson, editor, base, planId, taskId, onLesson, onCard }: RowProps) {
  const item = lesson.items[k]
  const [open, setOpen] = useState(false)
  const m = MATERIALS[k]
  const fixHere = k === 'doc' || k === 'summary'
  const toEditor: Partial<Record<MaterialKey, string>> = {
    video: 'העלאת סרטון',
    slides: 'העלאת מצגת',
    worksheet: 'בניית מסך העבודה',
    transcript: 'העלאת כתוביות',
    method: 'כתיבה בעורך',
    standard: 'כתיבה בעורך',
  }
  return (
    <li className={`lc-mat lc-mat--${item.state}`}>
      <div className="lc-mat__row">
        <span className={`lc-cell lc-cell--${item.state}`}>
          <Icon name={STATE_ICON[item.state]} size={14} />
        </span>
        <div className="lc-mat__text">
          <b>
            <Icon name={m.icon} size={15} /> {m.label}
          </b>
          <small>{item.note || m.hint}</small>
        </div>
        <span className={`chip lc-chip--${item.state}`}>{STATE_LABEL[item.state]}</span>
        <div className="lc-mat__act">
          {fixHere && (
            <button type="button" className={`btn btn--sm ${item.state === 'ok' ? 'btn--ghost' : 'btn--primary'}`} onClick={() => setOpen((v) => !v)} aria-expanded={open}>
              <Icon name={open ? 'chevronUp' : 'edit'} size={14} /> {open ? 'סגירה' : item.state === 'ok' ? 'עריכה' : 'השלמה כאן'}
            </button>
          )}
          {!fixHere && toEditor[k] && item.state !== 'na' && (
            <Link to={editor} className={`btn btn--sm ${item.state === 'ok' ? 'btn--ghost' : 'btn--soft'}`}>
              <Icon name="external" size={14} /> {item.state === 'ok' ? 'בעורך' : toEditor[k]}
            </Link>
          )}
          {k === 'bar' && item.state !== 'na' && (
            <button type="button" className={`btn btn--sm ${item.state === 'ok' ? 'btn--ghost' : item.state === 'missing' ? 'btn--primary' : 'btn--soft'}`} onClick={onCard}>
              <Icon name="target" size={14} /> {item.state === 'missing' ? 'כתיבת הרף' : 'לרף'}
            </button>
          )}
          {k === 'card' && item.state !== 'na' && (
            <button type="button" className={`btn btn--sm ${item.state === 'ok' ? 'btn--ghost' : item.state === 'missing' ? 'btn--primary' : 'btn--soft'}`} onClick={onCard}>
              <Icon name="cards" size={14} /> {item.state === 'missing' ? 'כתיבת הכרטיס' : 'לכרטיס'}
            </button>
          )}
          {k === 'source' && item.state !== 'na' && (
            <a href="#lc-source" className="btn btn--sm btn--ghost">
              <Icon name="arrowDown" size={14} /> להשוואה
            </a>
          )}
        </div>
      </div>
      {open && k === 'doc' && <DocFix lesson={lesson} planId={planId} taskId={taskId} base={base} onLesson={onLesson} />}
      {open && k === 'summary' && <SummaryFix planId={planId} taskId={taskId} base={base} onLesson={onLesson} />}
    </li>
  )
}

/** The lesson's Google Docs link: paste, save, and the document is opened at once to check it. */
function DocFix({ lesson, planId, taskId, base, onLesson }: { lesson: LessonAudit; planId: string; taskId: string; base: string; onLesson: (l: LessonAudit) => void }) {
  const [url, setUrl] = useState(lesson.docUrl)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const save = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      if (url.trim() !== lesson.docUrl) await api(`/admin/plans/${planId}/tasks/${taskId}/content`, { method: 'PATCH', body: { docUrl: url.trim() } })
      const res = await api<{ lesson: LessonAudit }>(`${base}/check-doc`, { body: {} })
      onLesson(res.lesson)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  const s = lesson.source
  return (
    <form className="lc-fix" onSubmit={(e) => void save(e)}>
      <label className="field">
        <span className="field__label">קישור למסמך בגוגל דוקס</span>
        <input className="input" dir="ltr" type="url" inputMode="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://docs.google.com/document/d/..." />
        <span className="field__hint">בגוגל דוקס: "שיתוף" ← "כל מי שיש לו את הקישור" ← "צופה". הלקוחות מקבלים עותק אישי, ולא נוגעים במקור.</span>
      </label>
      <div className="lc-fix__actions">
        <button type="submit" className="btn btn--primary btn--sm" disabled={busy}>
          {busy ? <span className="spinner" /> : <Icon name="check" size={14} />} {url.trim() === lesson.docUrl ? 'בדיקה עכשיו' : 'שמירה ובדיקה'}
        </button>
        {lesson.docUrl && (
          <a className="btn btn--ghost btn--sm" href={lesson.docUrl} target="_blank" rel="noreferrer">
            <Icon name="external" size={14} /> פתיחה
          </a>
        )}
      </div>
      {s && (
        <p className="lc-fix__found">
          {s.state === 'private'
            ? 'המסמך סגור לצפייה. פתחו אותו לצפייה לכל מי שיש לו את הקישור, ולחצו שוב על "בדיקה עכשיו".'
            : s.title
              ? `נמצא: „${s.title}”, ${s.words.toLocaleString('he-IL')} מילים. התאמה לשם השיעור: ${s.match}%.`
              : s.error}{' '}
          <small>נבדק {formatShortDateTime(s.checkedAt)}</small>
        </p>
      )}
      {error && <div className="alert alert--error">{error}</div>}
    </form>
  )
}

/** "השיעור בקצרה": what customers see above the lesson's files. */
function SummaryFix({ planId, taskId, base, onLesson }: { planId: string; taskId: string; base: string; onLesson: (l: LessonAudit) => void }) {
  const [note, setNote] = useState<LessonNote | null>(null)
  const [points, setPoints] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const url = `/admin/plans/${planId}/tasks/${taskId}/lesson`

  useEffect(() => {
    api<{ lesson: LessonNote }>(url)
      .then((res) => {
        setNote(res.lesson)
        setPoints(res.lesson.keyPoints.join('\n'))
      })
      .catch((err) => setError(errorMessage(err)))
  }, [url])

  const save = async (e: FormEvent) => {
    e.preventDefault()
    if (!note) return
    setBusy(true)
    setError('')
    try {
      const keyPoints = points
        .split('\n')
        .map((p) => p.trim())
        .filter(Boolean)
        .slice(0, 12)
      await api(url, { method: 'PATCH', body: { summary: note.summary.trim(), keyPoints } })
      const res = await api<{ lesson: LessonAudit }>(base)
      onLesson(res.lesson)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  if (!note) return <div className="lc-fix">{error ? <div className="alert alert--error">{error}</div> : <span className="spinner" />}</div>
  return (
    <form className="lc-fix" onSubmit={(e) => void save(e)}>
      <label className="field">
        <span className="field__label">השיעור בקצרה (שניים-שלושה משפטים)</span>
        <textarea className="textarea" rows={3} maxLength={4000} value={note.summary} onChange={(e) => setNote({ ...note, summary: e.target.value })} />
      </label>
      <label className="field">
        <span className="field__label">נקודות עיקריות (שורה לכל נקודה, עד 12)</span>
        <textarea className="textarea" rows={5} value={points} onChange={(e) => setPoints(e.target.value)} />
      </label>
      <div className="lc-fix__actions">
        <button type="submit" className="btn btn--primary btn--sm" disabled={busy}>
          {busy ? <span className="spinner" /> : <Icon name="check" size={14} />} שמירה
        </button>
        <small className="adm-muted">הלקוחות רואים את זה מיד, גם כשאין עדיין סרטון.</small>
      </div>
      {error && <div className="alert alert--error">{error}</div>}
    </form>
  )
}

/** The source document against the portal: what is in the document and missing here, and a fast way to add it. */
type SourceProps = { lesson: LessonAudit; compare: CompareView | null; ai: boolean; base: string; cardDirty: boolean; onChange: (p: Partial<Loaded>) => void; onCardChanged: () => void }

function SourcePanel({ lesson, compare, ai, base, cardDirty, onChange, onCardChanged }: SourceProps) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [showDone, setShowDone] = useState(false)

  const run = async () => {
    if (compare && !window.confirm('להשוות שוב? הרשימה הנוכחית תוחלף ברשימה חדשה.')) return
    setBusy(true)
    setError('')
    try {
      const res = await api<{ lesson: LessonAudit; compare: CompareView }>(`${base}/compare`, { body: {} })
      onChange(res)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  const open = compare?.gaps.filter((g) => g.status === 'open') ?? []
  const done = compare?.gaps.filter((g) => g.status !== 'open') ?? []
  const s = lesson.source
  return (
    <section className="adm-card lc-src" id="lc-source">
      <div className="lc-src__head">
        <div>
          <h2>המסמך המקורי מול הפורטל</h2>
          <p className="adm-muted">
            הבוט קורא את המסמך של השיעור בגוגל דוקס ובודק שכל שאלה, תבנית, דוגמה, הסבר, שיטה, משימת יישום וטעות נפוצה נמצאים גם בפורטל. שאלות ותבניות נכנסות למסך העבודה בלחיצה, וכל פריט נכנס לכרטיס הידע בלחיצה.
          </p>
        </div>
        <button type="button" className="btn btn--primary btn--sm" onClick={() => void run()} disabled={busy || !ai || !lesson.docUrl}>
          {busy ? <span className="spinner" /> : <Icon name="sparkles" size={15} />} {compare ? 'השוואה מחדש' : 'השוואה למסמך'}
        </button>
      </div>
      {!lesson.docUrl && <p className="empty-note">קודם צריך קישור למסמך בגוגל דוקס (למעלה, "מסמך בגוגל דוקס").</p>}
      {lesson.docUrl && !ai && <p className="alert alert--info">הבוט לא זמין כרגע, אז אי אפשר להשוות.</p>}
      {busy && <p className="adm-muted">קורא את המסמך ומשווה. זה לוקח בערך דקה.</p>}
      {error && <div className="alert alert--error">{error}</div>}
      {s && s.state !== 'ok' && (
        <p className="alert alert--info">{s.state === 'private' ? 'המסמך סגור לצפייה, ולכן אי אפשר לקרוא אותו.' : s.state === 'mismatch' ? `שם המסמך („${s.title}”) לא דומה לשם השיעור. בדקו שזה המסמך הנכון לפני ההשוואה.` : s.error}</p>
      )}

      {compare && (
        <>
          <div className="lc-cover">
            <div className="lc-cover__num">
              <strong>{compare.coverage}%</strong>
              <span>מהחומר במסמך נמצא בפורטל</span>
            </div>
            <div className="lc-meter lc-meter--big" aria-hidden>
              <i style={{ width: `${compare.coverage}%` }} />
            </div>
            <p>{compare.summary}</p>
            <small className="adm-muted">
              הושווה {formatShortDateTime(compare.at)}
              {compare.by && `, ${compare.by}`}
            </small>
          </div>
          {open.length === 0 ? (
            <p className="lc-empty lc-empty--inline">
              <Icon name="check" size={18} /> אין פריטים פתוחים. כל מה שחסר טופל.
            </p>
          ) : (
            <ol className="lc-gaps">
              {open.map((g) => (
                <GapCard key={g.id} gap={g} base={base} cardDirty={cardDirty} onChange={onChange} onCardChanged={onCardChanged} />
              ))}
            </ol>
          )}
          {done.length > 0 && (
            <div className="lc-gaps__done">
              <button type="button" className="btn btn--ghost btn--sm" onClick={() => setShowDone((v) => !v)} aria-expanded={showDone}>
                <Icon name={showDone ? 'chevronUp' : 'chevronDown'} size={14} /> {done.length} פריטים שטופלו
              </button>
              {showDone && (
                <ol className="lc-gaps">
                  {done.map((g) => (
                    <GapCard key={g.id} gap={g} base={base} cardDirty={cardDirty} onChange={onChange} onCardChanged={onCardChanged} />
                  ))}
                </ol>
              )}
            </div>
          )}
        </>
      )}
    </section>
  )
}

/** Where a gap goes in the knowledge card (server: GAP_TO_CARD in routes/admin/lessonCenter.ts). */
const GAP_TO_CARD: Record<GapKind, string> = {
  question: 'שאלות מנחות',
  template: 'תבניות ונוסחאות',
  example: 'רף הבדיקה: תשובה מצוינת',
  explanation: 'עקרונות',
  method: 'שיטה ושלבים',
  mistake: 'טעויות נפוצות',
  task: 'משימות יישום',
  criterion: 'רף הבדיקה: קריטריונים',
}

type GapProps = { gap: GapView; base: string; cardDirty: boolean; onChange: (p: Partial<Loaded>) => void; onCardChanged: () => void }

function GapCard({ gap: g, base, cardDirty, onChange, onCardChanged }: GapProps) {
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState('')
  const act = async (action: 'worksheet' | 'card' | 'ignore' | 'done' | 'open') => {
    setBusy(action)
    setError('')
    try {
      onChange(await api<{ lesson: LessonAudit; compare: CompareView }>(`${base}/gaps/${g.id}`, { body: { action } }))
      if (action === 'card') onCardChanged()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(null)
    }
  }
  return (
    <li className={`lc-gap lc-gap--${g.status}`}>
      <div className="lc-gap__top">
        <span className="chip chip--brand">{GAP_LABEL[g.kind]}</span>
        <b>{g.title}</b>
        {g.status !== 'open' && <span className="chip chip--success">{g.status === 'added' ? 'טופל' : 'לא רלוונטי'}</span>}
      </div>
      {g.quote && <blockquote>{g.quote}</blockquote>}
      {g.suggestion && <p className="lc-gap__tip">{g.suggestion}</p>}
      {g.field && g.status === 'open' && (
        <div className="lc-gap__field">
          <small>שדה מוכן למסך העבודה</small>
          <b>{g.field.label}</b>
          {g.field.help && <span>{g.field.help}</span>}
        </div>
      )}
      <div className="lc-gap__actions">
        {g.status === 'open' ? (
          <>
            {g.field && (
              <button type="button" className="btn btn--primary btn--sm" disabled={busy !== null} onClick={() => void act('worksheet')}>
                {busy === 'worksheet' ? <span className="spinner" /> : <Icon name="plus" size={14} />} הוספה למסך העבודה
              </button>
            )}
            <button
              type="button"
              className={`btn btn--sm ${g.field ? 'btn--soft' : 'btn--primary'}`}
              disabled={busy !== null || cardDirty}
              title={cardDirty ? 'שמרו קודם את השינויים בכרטיס הידע' : `ייכנס ל"${GAP_TO_CARD[g.kind]}" בטיוטה`}
              onClick={() => void act('card')}
            >
              {busy === 'card' ? <span className="spinner" /> : <Icon name="cards" size={14} />} לכרטיס הידע
            </button>
            <button type="button" className="btn btn--soft btn--sm" disabled={busy !== null} onClick={() => void act('done')}>
              {busy === 'done' ? <span className="spinner" /> : <Icon name="check" size={14} />} טיפלתי בזה
            </button>
            <button type="button" className="btn btn--ghost btn--sm" disabled={busy !== null} onClick={() => void act('ignore')}>
              {busy === 'ignore' && <span className="spinner" />} לא רלוונטי
            </button>
          </>
        ) : (
          <button type="button" className="btn btn--ghost btn--sm" disabled={busy !== null} onClick={() => void act('open')}>
            {busy === 'open' && <span className="spinner" />} פתיחה מחדש
          </button>
        )}
      </div>
      {error && <div className="alert alert--error">{error}</div>}
    </li>
  )
}
