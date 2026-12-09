import { useEffect, useRef, useState, type ClipboardEvent, type KeyboardEvent } from 'react'
import { Link } from 'react-router'
import { Icon, type IconName } from '../../../components/Icon'
import { api, errorMessage } from '../../../lib/api'
import { formatShortDateTime } from '../../../lib/format'
import { partFilled, type CardContent, type CardExample, type CardExampleKey, type CardListKey, type CardPartKey, type CardReply, type CardTestView, type CardTextKey } from './types'

// The knowledge card of a lesson (Yarin, Dec 2026, item 18): the editor ("כרטיס ידע") and the check before the AI
// reads it ("בדיקה ופרסום"). The page (LessonPage) holds the card and the unsaved edits, so moving between the tabs
// loses nothing.

type Reader = 'coach' | 'examiner' | 'adi'
const READERS: Record<Reader, { label: string; icon: IconName }> = {
  coach: { label: 'המאמנים', icon: 'users' },
  examiner: { label: 'הבוחן', icon: 'shield' },
  adi: { label: 'עדי', icon: 'sparkles' },
}

type PartMeta = { label: string; hint: string; readers: Reader[]; placeholder: string; max?: number; rows?: number; ordered?: boolean }

/** Every part of the card: what it is for, and which AI part reads it (server: knowledge/cardText.ts). */
const PARTS: Record<CardPartKey, PartMeta> = {
  goal: { label: 'מטרת השיעור', hint: 'משפט או שניים: מה השיעור צריך לתת לעסק.', readers: ['coach', 'examiner'], placeholder: 'בסוף השיעור יש ללקוח...', max: 1500, rows: 2 },
  principles: { label: 'עקרונות', hint: 'הרעיונות שמאחורי השיעור. שורה לכל עיקרון.', readers: ['coach', 'examiner'], placeholder: 'עיקרון אחד, במילים של השיעור' },
  methods: { label: 'שיטה ושלבים', hint: 'הצעדים, לפי הסדר.', readers: ['coach', 'examiner'], placeholder: 'שלב אחד', ordered: true },
  templates: { label: 'תבניות ונוסחאות', hint: 'משפטים להשלמה ומבנים, כמו שהם כתובים בחומר.', readers: ['coach', 'examiner'], placeholder: 'אני עוזר/ת ל... להשיג... בלי...' },
  goodExamples: { label: 'תשובות טובות', hint: 'תשובה שעוברת את הרף, לעסק מומצא. בלי שמות ובלי פרטים של לקוחות אמיתיים.', readers: ['coach', 'examiner'], placeholder: 'התשובה, כמו שלקוח היה ממלא אותה' },
  badExamples: { label: 'תשובות חלשות', hint: 'תשובה עם הטעות הנפוצה. איתה בודקים שהבוחן לא מאשר עבודה חלשה.', readers: ['coach', 'examiner'], placeholder: 'התשובה, כמו שלקוח היה ממלא אותה' },
  mistakes: { label: 'טעויות נפוצות', hint: 'הטעות, ואיך מכוונים ממנה. שורה לכל טעות.', readers: ['coach', 'examiner'], placeholder: 'הטעות ← איך מכוונים' },
  questions: { label: 'שאלות מנחות', hint: 'מה המאמן שואל כדי להביא את הלקוח לתשובה טובה.', readers: ['coach', 'examiner'], placeholder: 'שאלה אחת' },
  applyTasks: { label: 'משימות יישום', hint: 'מה הלקוח עושה עם השיעור בעסק שלו.', readers: ['coach', 'examiner'], placeholder: 'משימה אחת' },
  approval: { label: 'קריטריונים לאישור', hint: 'דברים שאפשר לבדוק בעבודה שמאשרים. הרף, לא האידיאל.', readers: ['examiner'], placeholder: 'יש בעבודה...' },
  needs: { label: 'מה מביאים משיעורים קודמים', hint: 'למשל האווטאר או ההצעה. רק מה שהשיעור באמת נשען עליו.', readers: ['coach', 'examiner'], placeholder: 'האווטאר מהשיעור...' },
  forTeacher: { label: 'הנחיות למאמנים', hint: 'איך ללמד את השיעור, על מה להתעקש, ומה לא לעשות עדיין.', readers: ['coach'], placeholder: 'כשהלקוח...', max: 3000, rows: 4 },
  forExaminer: { label: 'הנחיות לבוחן', hint: 'על מה להסתכל קודם, ומה קו אדום.', readers: ['examiner'], placeholder: 'קודם בודקים ש...', max: 3000, rows: 4 },
  forAdi: { label: 'מילה לעדי', hint: 'עד שלושה משפטים קצרים: על מה השיעור, ומה לומר ללקוח שנתקע. עדי קוראת את זה בכל הודעה.', readers: ['adi'], placeholder: 'השיעור הזה...', rows: 3 },
}

const SECTIONS: { id: string; title: string; hint: string; parts: CardPartKey[] }[] = [
  { id: 'knowledge', title: 'המטרה והידע', hint: 'מה השיעור מלמד, ואיך עושים את זה.', parts: ['goal', 'principles', 'methods', 'templates'] },
  { id: 'examples', title: 'דוגמאות לתשובה', hint: 'הבוחן לומד מהן איפה הרף, ואיתן בודקים אותו לפני פרסום.', parts: ['goodExamples', 'badExamples'] },
  { id: 'guide', title: 'טעויות, שאלות ויישום', hint: 'מה שהמאמן צריך כדי להוביל את הלקוח בשיעור.', parts: ['mistakes', 'questions', 'applyTasks'] },
  { id: 'check', title: 'אישור העבודה', hint: 'מתי עבודה של השיעור עוברת, ועל מה היא נשענת.', parts: ['approval', 'needs'] },
  { id: 'ai', title: 'הנחיות לכל חלק של ה-AI', hint: 'מילה אישית מכם לכל אחד מהם, רק לשיעור הזה.', parts: ['forTeacher', 'forExaminer', 'forAdi'] },
]

const LIST_MAX = 20
const EXAMPLE_MAX = 6

function Readers({ readers }: { readers: Reader[] }) {
  return (
    <span className="lc-readers" aria-label={`קוראים את זה: ${readers.map((r) => READERS[r].label).join(', ')}`}>
      {readers.map((r) => (
        <span key={r} className={`lc-reader lc-reader--${r}`}>
          <Icon name={READERS[r].icon} size={12} /> {READERS[r].label}
        </span>
      ))}
    </span>
  )
}

// ---------- The editor ----------

type EditorProps = {
  reply: CardReply
  edit: CardContent
  onEdit: (c: CardContent) => void
  base: string
  dirty: boolean
  onSave: () => Promise<boolean>
  onReply: (r: CardReply) => void
  goTab: (t: 'materials' | 'test') => void
}

export function CardEditor({ reply, edit, onEdit, base, dirty, onSave, onReply, goTab }: EditorProps) {
  const [writing, setWriting] = useState<'empty' | 'all' | null>(null)
  const [error, setError] = useState('')
  const { card, sources, coaches, ai } = reply
  const set = <K extends CardPartKey>(k: K, v: CardContent[K]) => onEdit({ ...edit, [k]: v })
  const empty = SECTIONS.every((s) => s.parts.every((p) => !partFilled(edit, p)))

  const write = async (mode: 'empty' | 'all') => {
    if (mode === 'all' && !window.confirm('לכתוב את כל הכרטיס מחדש מהחומר של השיעור? הטקסט שכתבתם יוחלף. אפשר לחזור לגרסה שפורסמה בלשונית "בדיקה ופרסום".')) return
    if (dirty && !(await onSave())) return
    setWriting(mode)
    setError('')
    try {
      onReply(await api<CardReply>(`${base}/card/write`, { body: { mode } }))
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setWriting(null)
    }
  }

  const go = (id: string) => document.getElementById(`card-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  const src = sources.source
  const material: { label: string; value: string; ok: boolean }[] = [
    { label: 'תמלול', value: sources.transcriptLines ? `${sources.transcriptLines.toLocaleString('he-IL')} שורות` : 'אין', ok: sources.transcriptLines > 0 },
    { label: 'מצגת', value: sources.slidesWords ? `${sources.slidesWords.toLocaleString('he-IL')} מילים` : 'אין', ok: sources.slidesWords > 0 },
    { label: 'המסמך המקורי', value: src?.state === 'ok' ? `${src.words.toLocaleString('he-IL')} מילים` : src ? 'לא נקרא' : 'לא נבדק', ok: src?.state === 'ok' },
    { label: 'מה השיעור מלמד', value: sources.methodWords ? `${sources.methodWords.toLocaleString('he-IL')} מילים` : 'אין', ok: sources.methodWords > 0 },
    { label: 'תקן בדיקה', value: sources.reviewWords ? `${sources.reviewWords.toLocaleString('he-IL')} מילים` : 'אין', ok: sources.reviewWords > 0 },
  ]

  return (
    <div className="lc-card">
      <section className="adm-card lc-card__top" aria-label="הכרטיס והחומר שלו">
        <div className="lc-card__head">
          <div>
            <h2>כרטיס הידע של השיעור</h2>
            <p className="adm-muted">
              מקום אחד שאומר מה השיעור מלמד. אתם עורכים טיוטה; ה-AI קורא רק כרטיס שנבדק ופורסם.
              {card.published ? ` עכשיו הוא קורא את גרסה ${card.published.version}.` : ' עוד לא פורסם כרטיס, אז ה-AI קורא רק את "מה השיעור מלמד" ואת תקן הבדיקה.'}
            </p>
          </div>
          <div className="lc-card__state">
            {card.published ? <span className="chip chip--success">גרסה {card.published.version} פעילה</span> : <span className="chip chip--warn">לא פורסם</span>}
            {card.changed && <span className="chip chip--brand">יש טיוטה חדשה</span>}
            {card.draftAt && (
              <small className="adm-muted">
                נשמר {formatShortDateTime(card.draftAt)}
                {card.draftBy && `, ${card.draftBy}`}
              </small>
            )}
          </div>
        </div>

        <div className="lc-who">
          <b>מי קורא מה</b>
          <span>
            <span className="lc-reader lc-reader--coach">
              <Icon name="users" size={12} /> המאמנים
            </span>{' '}
            {coaches.map((c) => c.title).join(', ')}: מלמדים מהכרטיס.
          </span>
          <span>
            <span className="lc-reader lc-reader--examiner">
              <Icon name="shield" size={12} /> הבוחן
            </span>{' '}
            בודק את העבודות לפי הכרטיס.
          </span>
          <span>
            <span className="lc-reader lc-reader--adi">
              <Icon name="sparkles" size={12} /> עדי
            </span>{' '}
            קוראת רק את "מילה לעדי".
          </span>
        </div>

        <div className="lc-material">
          <div className="lc-material__list" aria-label="החומר של השיעור">
            {material.map((m) => (
              <span key={m.label} className={`lc-material__item${m.ok ? ' is-ok' : ''}`}>
                <Icon name={m.ok ? 'check' : 'x'} size={12} /> {m.label}: <b>{m.value}</b>
              </span>
            ))}
            <button type="button" className="lc-linkbtn" onClick={() => goTab('materials')}>
              השלמת חומרים
            </button>
          </div>
          <div className="lc-material__act">
            <button type="button" className={`btn btn--sm ${empty ? 'btn--primary' : 'btn--soft'}`} disabled={!ai || writing !== null} onClick={() => void write('empty')}>
              {writing === 'empty' ? <span className="spinner" /> : <Icon name="sparkles" size={14} />} {empty ? 'כתיבת טיוטה עם AI' : 'מילוי החלקים הריקים עם AI'}
            </button>
            {!empty && (
              <button type="button" className="btn btn--ghost btn--sm" disabled={!ai || writing !== null} onClick={() => void write('all')}>
                {writing === 'all' ? <span className="spinner" /> : <Icon name="refresh" size={14} />} כתיבה מחדש
              </button>
            )}
          </div>
        </div>
        {writing && <p className="alert alert--info">ה-AI קורא את התמלול, המצגת והמסמך המקורי, וכותב. זה לוקח עד שתי דקות.</p>}
        {!ai && <p className="adm-muted">ה-AI לא זמין עכשיו. אפשר לכתוב ולשמור את הכרטיס ידנית.</p>}
        {card.aiAt && !writing && <p className="lc-card__ai">ה-AI כתב חלק מהכרטיס ({formatShortDateTime(card.aiAt)}). קראו, תקנו במילים שלכם, ורק אז בדקו ופרסמו.</p>}
        {error && <div className="alert alert--error">{error}</div>}
      </section>

      <div className="lc-card__body">
        <nav className="lc-card__nav" aria-label="חלקי הכרטיס">
          {SECTIONS.map((s) => {
            const filled = s.parts.filter((p) => partFilled(edit, p)).length
            return (
              <button key={s.id} type="button" onClick={() => go(s.id)}>
                <span>{s.title}</span>
                <small className={filled === s.parts.length ? 'is-full' : filled ? '' : 'is-empty'}>
                  {filled}/{s.parts.length}
                </small>
              </button>
            )
          })}
        </nav>

        <div className="lc-card__sections">
          {SECTIONS.map((s) => (
            <section key={s.id} id={`card-${s.id}`} className="adm-card lc-cs">
              <header>
                <h3>{s.title}</h3>
                <p className="adm-muted">{s.hint}</p>
              </header>
              <div className={s.id === 'examples' ? 'lc-cs__pair' : 'lc-cs__parts'}>
                {s.parts.map((p) => (
                  <Part key={p} k={p} edit={edit} set={set} maxForAdi={reply.maxForAdi} />
                ))}
              </div>
            </section>
          ))}

          <section className="adm-card lc-next">
            <div>
              <b>הכרטיס מוכן?</b>
              <p className="adm-muted">בדקו אותו כמו לקוח לדוגמה: הבוחן האמיתי בודק את הדוגמאות שכתבתם, ומאמן עונה לשאלה. אחרי בדיקה אחת אפשר לפרסם.</p>
            </div>
            <button type="button" className="btn btn--primary" onClick={() => goTab('test')}>
              <Icon name="play" size={15} /> לבדיקה ופרסום
            </button>
          </section>
        </div>
      </div>
    </div>
  )
}

type SetPart = <K extends CardPartKey>(k: K, v: CardContent[K]) => void

function Part({ k, edit, set, maxForAdi }: { k: CardPartKey; edit: CardContent; set: SetPart; maxForAdi: number }) {
  const m = PARTS[k]
  const id = `card-part-${k}`
  const value = edit[k]
  return (
    <div className={`lc-part lc-part--${k}`}>
      <div className="lc-part__head">
        <label htmlFor={id}>{m.label}</label>
        <Readers readers={m.readers} />
      </div>
      <small className="lc-part__hint">{m.hint}</small>
      {typeof value === 'string' ? (
        <TextPart id={id} k={k as CardTextKey} value={value} meta={m} max={k === 'forAdi' ? maxForAdi : (m.max ?? 1500)} onChange={(v) => set(k as CardTextKey, v)} />
      ) : k === 'goodExamples' || k === 'badExamples' ? (
        <ExamplesEditor id={id} kind={k} items={edit[k]} placeholder={m.placeholder} onChange={(v) => set(k, v)} />
      ) : (
        <ListEditor id={id} items={edit[k as CardListKey]} placeholder={m.placeholder} ordered={m.ordered} onChange={(v) => set(k as CardListKey, v)} />
      )}
    </div>
  )
}

function TextPart({ id, k, value, meta, max, onChange }: { id: string; k: CardTextKey; value: string; meta: PartMeta; max: number; onChange: (v: string) => void }) {
  const long = k === 'forAdi' && value.length > 500
  return (
    <>
      <textarea id={id} className="textarea lc-grow" rows={meta.rows ?? 3} maxLength={max} value={value} placeholder={meta.placeholder} onChange={(e) => onChange(e.target.value)} />
      {k === 'forAdi' && (
        <small className={`lc-count${long ? ' is-long' : ''}`}>
          {value.length}/{max} תווים{long ? '. עדי קוראת את זה בכל הודעה: עדיף מתחת ל-500.' : ''}
        </small>
      )}
    </>
  )
}

/** Strips a list mark that came with pasted text ("- ", "• ", "1. "). */
const unmark = (line: string) => line.replace(/^\s*(?:[-•*·–]|\d+[.)])\s*/, '').trim()

/**
 * A list of short lines. Enter opens the next line, Backspace on an empty line removes it, and pasting several lines
 * makes one item of each (a list copied from the Google Docs document).
 */
function ListEditor({ id, items, placeholder, ordered, onChange }: { id: string; items: string[]; placeholder: string; ordered?: boolean; onChange: (v: string[]) => void }) {
  const refs = useRef<(HTMLTextAreaElement | null)[]>([])
  const focusNext = useRef<number | null>(null)

  useEffect(() => {
    if (focusNext.current === null) return
    const el = refs.current[focusNext.current]
    focusNext.current = null
    if (el) {
      el.focus()
      el.setSelectionRange(el.value.length, el.value.length)
    }
  }, [items])

  const insert = (at: number, lines: string[], replace = false) => {
    const next = [...items]
    next.splice(at, replace ? 1 : 0, ...lines)
    focusNext.current = Math.min(at + lines.length - 1, LIST_MAX - 1)
    onChange(next.slice(0, LIST_MAX))
  }
  const remove = (i: number) => {
    focusNext.current = i > 0 ? i - 1 : items.length > 1 ? 0 : null
    onChange(items.filter((_, j) => j !== i))
  }
  const up = (i: number) => {
    const next = [...items]
    ;[next[i - 1], next[i]] = [next[i], next[i - 1]]
    focusNext.current = i - 1
    onChange(next)
  }

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>, i: number) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault()
      if (items[i].trim() && items.length < LIST_MAX) insert(i + 1, [''])
    } else if (e.key === 'Backspace' && !items[i] && items.length > 0) {
      e.preventDefault()
      remove(i)
    }
  }
  const onPaste = (e: ClipboardEvent<HTMLTextAreaElement>, i: number) => {
    const text = e.clipboardData.getData('text')
    if (!text.includes('\n')) return
    const lines = text.split(/\r?\n/).map(unmark).filter(Boolean)
    if (lines.length < 2) return
    e.preventDefault()
    if (items[i].trim()) insert(i + 1, lines)
    else insert(i, lines, true)
  }

  return (
    <div className="lc-list">
      {items.length > 0 && (
        <ol className={`lc-list__items${ordered ? ' is-ordered' : ''}`}>
          {items.map((item, i) => (
            <li key={i}>
              <span className="lc-list__mark" aria-hidden>
                {ordered ? i + 1 : '•'}
              </span>
              <textarea
                ref={(el) => {
                  refs.current[i] = el
                }}
                id={i === 0 ? id : undefined}
                className="textarea lc-grow lc-list__line"
                rows={1}
                maxLength={1200}
                value={item}
                placeholder={placeholder}
                aria-label={`שורה ${i + 1}`}
                onChange={(e) => onChange(items.map((x, j) => (j === i ? e.target.value.replace(/\n/g, ' ') : x)))}
                onKeyDown={(e) => onKey(e, i)}
                onPaste={(e) => onPaste(e, i)}
              />
              <span className="lc-list__tools">
                {i > 0 ? (
                  <button type="button" className="lc-icon" onClick={() => up(i)} aria-label={`העברת שורה ${i + 1} למעלה`} title="למעלה">
                    <Icon name="chevronUp" size={14} />
                  </button>
                ) : (
                  <span className="lc-icon" aria-hidden />
                )}
                <button type="button" className="lc-icon" onClick={() => remove(i)} aria-label={`מחיקת שורה ${i + 1}`} title="מחיקה">
                  <Icon name="x" size={14} />
                </button>
              </span>
            </li>
          ))}
        </ol>
      )}
      {items.length < LIST_MAX ? (
        <button type="button" id={items.length === 0 ? id : undefined} className="lc-add" onClick={() => insert(items.length, [''])}>
          <Icon name="plus" size={14} /> {items.length ? 'שורה נוספת' : 'הוספה'}
        </button>
      ) : (
        <small className="adm-muted">הגעתם ל-{LIST_MAX} שורות.</small>
      )}
    </div>
  )
}

function ExamplesEditor({ id, kind, items, placeholder, onChange }: { id: string; kind: CardExampleKey; items: CardExample[]; placeholder: string; onChange: (v: CardExample[]) => void }) {
  const good = kind === 'goodExamples'
  const edit = (i: number, patch: Partial<CardExample>) => onChange(items.map((x, j) => (j === i ? { ...x, ...patch } : x)))
  return (
    <div className={`lc-exs lc-exs--${good ? 'good' : 'bad'}`}>
      {items.map((x, i) => (
        <div key={i} className="lc-ex">
          <div className="lc-ex__head">
            <b>
              <Icon name={good ? 'check' : 'alert'} size={14} /> {good ? 'טובה' : 'חלשה'} {i + 1}
            </b>
            <button type="button" className="lc-icon" onClick={() => onChange(items.filter((_, j) => j !== i))} aria-label={`מחיקת דוגמה ${i + 1}`} title="מחיקה">
              <Icon name="trash" size={14} />
            </button>
          </div>
          <textarea id={i === 0 ? id : undefined} className="textarea lc-grow" rows={4} maxLength={3000} value={x.text} placeholder={placeholder} aria-label={`הדוגמה ${i + 1}`} onChange={(e) => edit(i, { text: e.target.value })} />
          <input className="input" maxLength={600} value={x.why} placeholder={good ? 'למה היא עוברת, בשורה אחת' : 'מה חסר בה, בשורה אחת'} aria-label={`למה, דוגמה ${i + 1}`} onChange={(e) => edit(i, { why: e.target.value })} />
        </div>
      ))}
      {items.length < EXAMPLE_MAX && (
        <button type="button" id={items.length === 0 ? id : undefined} className="lc-add" onClick={() => onChange([...items, { text: '', why: '' }])}>
          <Icon name="plus" size={14} /> {good ? 'הוספת תשובה טובה' : 'הוספת תשובה חלשה'}
        </button>
      )}
    </div>
  )
}

// ---------- The check and the publish ----------

type CheckProps = {
  reply: CardReply
  base: string
  dirty: boolean
  saving: boolean
  onSave: () => Promise<boolean>
  onReply: (r: CardReply) => void
  goTab: (t: 'card') => void
}

const SAMPLE_LABEL: Record<string, string> = { good: 'תשובה טובה', bad: 'תשובה חלשה', own: 'תשובה של הצוות' }

export function CardCheck({ reply, base, dirty, saving, onSave, onReply, goTab }: CheckProps) {
  const { card, coaches, ai } = reply
  const draft = card.draft
  const hasDraft = card.hash !== ''
  const reviewsNow = card.tests.filter((t) => t.kind === 'review' && t.hash === card.hash)
  const next = Math.max(card.published?.version ?? 0, ...card.versions.map((v) => v.version)) + 1
  const coachName = (key: string) => coaches.find((c) => c.key === key)?.title ?? 'מאמן'

  const steps: { title: string; text: string; done: boolean }[] = [
    { title: 'טיוטה', done: hasDraft, text: hasDraft ? (card.draftAt ? `נשמרה ${formatShortDateTime(card.draftAt)}` : 'יש טיוטה') : 'עוד אין כרטיס' },
    {
      title: 'בדיקה כמו לקוח',
      done: card.tested || (!card.changed && !!card.published),
      text: card.tested ? `${reviewsNow.length} בדיקות על הטיוטה הזו` : !card.changed && card.published ? 'הגרסה הפעילה נבדקה' : 'עוד לא נבדקה',
    },
    {
      title: 'פרסום ל-AI',
      done: !!card.published && !card.changed,
      text: card.published ? (card.changed ? `גרסה ${card.published.version} פעילה, והטיוטה מחכה` : `גרסה ${card.published.version}, ${formatShortDateTime(card.published.at)}`) : 'עוד לא פורסם',
    },
  ]

  return (
    <div className="lc-check">
      <ol className="lc-flow" aria-label="הדרך של הכרטיס ל-AI">
        {steps.map((s, i) => (
          <li key={s.title} className={s.done ? 'is-done' : ''}>
            <span className="lc-flow__n">{s.done ? <Icon name="check" size={14} /> : i + 1}</span>
            <span>
              <b>{s.title}</b>
              <small>{s.text}</small>
            </span>
          </li>
        ))}
      </ol>

      {dirty && (
        <div className="alert alert--info lc-check__dirty">
          <span>יש בכרטיס שינויים שלא נשמרו. הבדיקה רצה על הטיוטה השמורה.</span>
          <button type="button" className="btn btn--primary btn--sm" onClick={() => void onSave()} disabled={saving}>
            {saving ? <span className="spinner" /> : <Icon name="check" size={14} />} שמירה
          </button>
        </div>
      )}
      {!hasDraft && (
        <p className="alert alert--info">
          עוד אין כרטיס לבדוק.{' '}
          <button type="button" className="lc-linkbtn" onClick={() => goTab('card')}>
            לכתיבת הכרטיס
          </button>
        </p>
      )}
      {!ai && <p className="alert alert--info">ה-AI לא זמין עכשיו, אז אי אפשר להריץ בדיקה. אפשר לפרסם, והגרסה תסומן "לא נבדקה".</p>}

      {hasDraft && (
        <div className="lc-check__grid">
          <ExaminerTest reply={reply} base={base} onReply={onReply} />
          <CoachTest reply={reply} base={base} onReply={onReply} />
        </div>
      )}

      <section className="adm-card lc-pub">
        <header>
          <h3>
            <Icon name="send" size={17} /> פרסום ל-AI
          </h3>
          <p className="adm-muted">אחרי הפרסום כל חלק של ה-AI מקבל את הכרטיס בדרך שלו:</p>
        </header>
        <ul className="lc-pub__who">
          <li>
            <span className="lc-reader lc-reader--examiner">
              <Icon name="shield" size={12} /> הבוחן
            </span>
            <span>בודק לפי הכרטיס מהעבודה הבאה.</span>
          </li>
          <li>
            <span className="lc-reader lc-reader--coach">
              <Icon name="users" size={12} /> המאמנים
            </span>
            <span>
              הגרסה שלהם משתנה, והלקוחות מקבלים אותה אחרי בדיקות המעבדה. <Link to="/admin/lab">לדף המאמנים</Link>
            </span>
          </li>
          <li>
            <span className="lc-reader lc-reader--adi">
              <Icon name="sparkles" size={12} /> עדי
            </span>
            <span>
              {draft.forAdi.trim() ? (
                <>
                  "מילה לעדי" נכנסת לטיוטת הידע שלה. היא מגיעה ללקוחות רק אחרי שיחת ניסיון ושחרור בדף המוח. <Link to="/admin/adi?tab=test&knowledge=draft">שיחת ניסיון</Link> · <Link to="/admin/brain">דף המוח</Link>
                </>
              ) : (
                'אין בכרטיס "מילה לעדי", אז עדי לא תשמע ממנו על השיעור.'
              )}
            </span>
          </li>
        </ul>
        <Publish reply={reply} base={base} dirty={dirty} next={next} onReply={onReply} />
      </section>

      <Versions reply={reply} base={base} onReply={onReply} />
      <History tests={card.tests} hash={card.hash} coachName={coachName} />
    </div>
  )
}

function ExaminerTest({ reply, base, onReply }: { reply: CardReply; base: string; onReply: (r: CardReply) => void }) {
  const { card, ai } = reply
  const { goodExamples: good, badExamples: bad } = card.draft
  const [pick, setPick] = useState<string>(good.length ? 'good:0' : bad.length ? 'bad:0' : 'own')
  const [own, setOwn] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [sample, index] = pick.split(':') as ['good' | 'bad' | 'own', string | undefined]
  const last = card.tests.find((t) => t.kind === 'review' && t.hash === card.hash)

  const run = async () => {
    setBusy(true)
    setError('')
    try {
      onReply(await api<CardReply>(`${base}/card/test`, { body: { kind: 'review', sample, index: Number(index ?? 0), text: sample === 'own' ? own : '' } }))
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  const option = (value: string, label: string, text: string, expect: string, tone: 'good' | 'bad' | 'own') => (
    <label key={value} className={`lc-pick lc-pick--${tone}${pick === value ? ' is-on' : ''}`}>
      <input type="radio" name="card-sample" value={value} checked={pick === value} onChange={() => setPick(value)} />
      <span>
        <b>{label}</b>
        {text && <small>{text.length > 110 ? `${text.slice(0, 110)}…` : text}</small>}
      </span>
      {expect && <em>{expect}</em>}
    </label>
  )

  return (
    <section className="adm-card lc-test">
      <header>
        <h3>
          <Icon name="shield" size={17} /> הבוחן בודק תשובה לדוגמה
        </h3>
        <p className="adm-muted">הבוחן האמיתי, עם הטיוטה, בודק תשובה כאילו לקוח הגיש אותה. תשובה טובה צריכה לעבור, וחלשה צריכה לחזור לתיקון.</p>
      </header>
      <div className="lc-picks" role="radiogroup" aria-label="מה הבוחן בודק">
        {good.map((x, i) => option(`good:${i}`, `תשובה טובה ${i + 1}`, x.text, 'צריכה לעבור', 'good'))}
        {bad.map((x, i) => option(`bad:${i}`, `תשובה חלשה ${i + 1}`, x.text, 'צריכה לחזור', 'bad'))}
        {option('own', 'תשובה משלכם', '', '', 'own')}
      </div>
      {!good.length && !bad.length && <small className="adm-muted">אין עדיין דוגמאות בכרטיס. כתבו תשובה משלכם, או הוסיפו דוגמאות בלשונית "כרטיס ידע".</small>}
      {sample === 'own' && <textarea className="textarea" rows={5} maxLength={6000} value={own} onChange={(e) => setOwn(e.target.value)} placeholder="התשובה כמו שלקוח היה ממלא אותה במסך העבודה" aria-label="התשובה לבדיקה" />}
      <div className="lc-test__run">
        <button type="button" className="btn btn--primary btn--sm" disabled={!ai || busy || (sample === 'own' && own.trim().length < 10)} onClick={() => void run()}>
          {busy ? <span className="spinner" /> : <Icon name="play" size={14} />} הרצת הבוחן
        </button>
        {busy && <small className="adm-muted">הבוחן קורא את התשובה. זה לוקח בערך חצי דקה.</small>}
      </div>
      {error && <div className="alert alert--error">{error}</div>}
      {last && <TestResult t={last} />}
    </section>
  )
}

function CoachTest({ reply, base, onReply }: { reply: CardReply; base: string; onReply: (r: CardReply) => void }) {
  const { card, coaches, ai } = reply
  const [persona, setPersona] = useState(coaches[0]?.key ?? 'scripts')
  const [question, setQuestion] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const last = card.tests.find((t) => t.kind === 'coach' && t.hash === card.hash)
  const ideas = ['לא הבנתי מה בדיוק צריך לעשות בשיעור הזה. אפשר דוגמה?', 'מה הטעות הכי נפוצה פה, ואיך אני נמנע/ת ממנה?']

  const run = async () => {
    setBusy(true)
    setError('')
    try {
      onReply(await api<CardReply>(`${base}/card/test`, { body: { kind: 'coach', persona, question } }))
      setQuestion('')
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="adm-card lc-test">
      <header>
        <h3>
          <Icon name="chat" size={17} /> שאלה למאמן
        </h3>
        <p className="adm-muted">מאמן אמיתי עונה עם הטיוטה. בדקו שהוא מלמד את השיטה של השיעור, במילים שלכם.</p>
      </header>
      {coaches.length > 1 && (
        <label className="field">
          <span className="field__label">איזה מאמן</span>
          <select className="select" value={persona} onChange={(e) => setPersona(e.target.value)}>
            {coaches.map((c) => (
              <option key={c.key} value={c.key}>
                {c.title}
              </option>
            ))}
          </select>
        </label>
      )}
      <textarea className="textarea" rows={3} maxLength={1200} value={question} onChange={(e) => setQuestion(e.target.value)} placeholder="שאלה כמו של לקוח שנתקע בשיעור" aria-label="השאלה למאמן" />
      <div className="lc-ideas">
        {ideas.map((q) => (
          <button key={q} type="button" className="lc-idea" onClick={() => setQuestion(q)}>
            {q}
          </button>
        ))}
      </div>
      <div className="lc-test__run">
        <button type="button" className="btn btn--soft btn--sm" disabled={!ai || busy || question.trim().length < 2} onClick={() => void run()}>
          {busy ? <span className="spinner" /> : <Icon name="send" size={14} />} שליחה ל{coaches.find((c) => c.key === persona)?.title ?? 'מאמן'}
        </button>
        {busy && <small className="adm-muted">המאמן כותב תשובה.</small>}
      </div>
      {error && <div className="alert alert--error">{error}</div>}
      {last && (
        <div className="lc-reply">
          <small className="adm-muted">„{last.input}”</small>
          <p>{last.reply}</p>
        </div>
      )}
    </section>
  )
}

/** What the examiner said about one sample, and whether that is what the team expected. */
function TestResult({ t }: { t: CardTestView }) {
  const passed = t.score !== null && t.passScore !== null && t.score >= t.passScore
  return (
    <div className={`lc-result lc-result--${passed ? 'pass' : 'fail'}`}>
      <div className="lc-result__top">
        <span className="lc-result__score">
          <strong>{t.score ?? '–'}</strong>
          <small>עובר מ-{t.passScore ?? '–'}</small>
        </span>
        <span className={`chip ${passed ? 'chip--success' : 'chip--warn'}`}>{t.verdict}</span>
        {t.asExpected !== null && <span className={`chip ${t.asExpected ? 'chip--success' : 'chip--danger'}`}>{t.asExpected ? 'יצא כמו שציפינו' : 'לא כמו שציפינו'}</span>}
        <small className="adm-muted">{SAMPLE_LABEL[t.sample] ?? ''}</small>
      </div>
      {t.asExpected === false && (
        <p className="lc-result__why">
          {t.expectPass
            ? 'התשובה הטובה לא עברה. בדקו שהקריטריונים לאישור לא מחמירים מדי, או שהתשובה באמת עומדת ברף.'
            : 'התשובה החלשה עברה. הוסיפו לקריטריונים או להנחיות לבוחן את מה שחסר בה.'}
        </p>
      )}
      {t.summary && <p>{t.summary}</p>}
      {t.improvements.length > 0 && (
        <ul>
          {t.improvements.map((x) => (
            <li key={x}>{x}</li>
          ))}
        </ul>
      )}
    </div>
  )
}

function Publish({ reply, base, dirty, next, onReply }: { reply: CardReply; base: string; dirty: boolean; next: number; onReply: (r: CardReply) => void }) {
  const { card, ai } = reply
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState('')
  const blocked = !card.changed ? 'אין שינוי לפרסם: ה-AI כבר קורא את הכרטיס הזה.' : dirty ? 'שמרו קודם את השינויים בכרטיס.' : !card.tested && ai ? 'הריצו קודם בדיקה אחת של הבוחן על הטיוטה הזו.' : ''

  const publish = async () => {
    setBusy(true)
    setError('')
    setDone('')
    try {
      const r = await api<CardReply>(`${base}/card/publish`, { body: { note } })
      onReply(r)
      setNote('')
      setDone(`גרסה ${r.card.published?.version ?? next} פורסמה.`)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="lc-pub__go">
      <label className="field">
        <span className="field__label">מה השתנה (לא חובה)</span>
        <input className="input" maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} placeholder="למשל: נוספו תשובות לדוגמה" disabled={!!blocked} />
      </label>
      <button type="button" className="btn btn--primary" disabled={busy || !!blocked} onClick={() => void publish()}>
        {busy ? <span className="spinner" /> : <Icon name="send" size={15} />} פרסום גרסה {next}
      </button>
      {blocked && <small className="adm-muted lc-pub__why">{blocked}</small>}
      {!ai && card.changed && !blocked && <small className="lc-pub__why">ה-AI לא זמין, אז הגרסה תסומן "לא נבדקה".</small>}
      {done && <small className="lc-pub__done">{done}</small>}
      {error && <div className="alert alert--error">{error}</div>}
    </div>
  )
}

function Versions({ reply, base, onReply }: { reply: CardReply; base: string; onReply: (r: CardReply) => void }) {
  const { card } = reply
  const [busy, setBusy] = useState<number | null>(null)
  const [error, setError] = useState('')
  if (!card.published) return null
  const all = [{ ...card.published, live: true }, ...card.versions.map((v) => ({ ...v, live: false }))]

  const restore = async (version: number, live: boolean) => {
    const ask = live ? `לבטל את השינויים בטיוטה ולחזור לגרסה ${version}, הגרסה הפעילה?` : `להחזיר את גרסה ${version} לטיוטה? הטיוטה הנוכחית תוחלף. ה-AI יקרא אותה רק אחרי בדיקה ופרסום.`
    if (!window.confirm(ask)) return
    setBusy(version)
    setError('')
    try {
      onReply(await api<CardReply>(`${base}/card/restore`, { body: { version } }))
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(null)
    }
  }

  return (
    <section className="adm-card lc-vers">
      <h3>גרסאות</h3>
      <ol>
        {all.map((v) => (
          <li key={v.version} className={v.live ? 'is-live' : ''}>
            <span className="lc-vers__n">{v.version}</span>
            <span className="lc-vers__text">
              <b>
                {formatShortDateTime(v.at)}
                {v.by && `, ${v.by}`}
              </b>
              {v.note && <small>{v.note}</small>}
            </span>
            {v.live && <span className="chip chip--success">פעילה</span>}
            {v.untested && <span className="chip chip--warn">לא נבדקה</span>}
            {(!v.live || card.changed) && (
              <button type="button" className="btn btn--ghost btn--sm" disabled={busy !== null} onClick={() => void restore(v.version, v.live)}>
                {busy === v.version ? <span className="spinner" /> : <Icon name="refresh" size={14} />} {v.live ? 'ביטול השינויים בטיוטה' : 'החזרה לטיוטה'}
              </button>
            )}
          </li>
        ))}
      </ol>
      {error && <div className="alert alert--error">{error}</div>}
    </section>
  )
}

function History({ tests, hash, coachName }: { tests: CardTestView[]; hash: string; coachName: (k: string) => string }) {
  const [open, setOpen] = useState<string | null>(null)
  if (!tests.length) return null
  return (
    <section className="adm-card lc-hist">
      <h3>בדיקות אחרונות</h3>
      <ol>
        {tests.map((t) => {
          const review = t.kind === 'review'
          const isOpen = open === t.id
          return (
            <li key={t.id} className={t.hash === hash ? '' : 'is-old'}>
              <button type="button" className="lc-hist__row" onClick={() => setOpen(isOpen ? null : t.id)} aria-expanded={isOpen}>
                <Icon name={review ? 'shield' : 'chat'} size={15} />
                <span className="lc-hist__what">
                  <b>{review ? `הבוחן: ${SAMPLE_LABEL[t.sample] ?? ''}` : `שאלה ל${coachName(t.sample)}`}</b>
                  <small>
                    {formatShortDateTime(t.at)}
                    {t.by && `, ${t.by}`}
                    {t.hash !== hash && ' · על טיוטה קודמת'}
                  </small>
                </span>
                {review && t.score !== null && <span className={`chip ${t.verdict === 'עובר' ? 'chip--success' : 'chip--warn'}`}>{t.score}</span>}
                {review && t.asExpected === false && <span className="chip chip--danger">לא כצפוי</span>}
                <Icon name={isOpen ? 'chevronUp' : 'chevronDown'} size={14} />
              </button>
              {isOpen && (
                <div className="lc-hist__body">
                  <blockquote>{t.input}</blockquote>
                  {review ? <TestResult t={t} /> : <p className="lc-reply__text">{t.reply}</p>}
                </div>
              )}
            </li>
          )
        })}
      </ol>
    </section>
  )
}
