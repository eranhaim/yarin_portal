import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type ReactNode } from 'react'
import { Link } from 'react-router'
import { Icon, type IconName } from '../../../components/Icon'
import { api, errorMessage } from '../../../lib/api'
import { parseCaptions, toSrt, type CaptionLine } from '../../../lib/captions'
import { formatDuration, formatShortDateTime } from '../../../lib/format'
import { KIND_LABEL } from '../../../lib/studio'
import { ListEditor } from './CardPanel'
import { BAR_LEVELS, BAR_STATUS, type CardContent, type CardListKey, type CardReply, type CardTextKey } from './types'
import './knowledge.css'

// "ידע מקצועי" (Yarin, 12/10, item 20): everything the program knows about one lesson on one screen. The transcript,
// the explanations, the templates, the examples, the methods, the checking criteria, and the word to each AI part
// (the coaches, the examiner, Adi), with the exact text that each of them reads now. The screen edits the same
// fields that the AI parts read, so there is one knowledge base: the lesson note is live when it is saved, and the
// parts of the knowledge card go through "בדיקה ופרסום" as before. The page (LessonPage) holds the card and its
// unsaved edits, so this tab and "כרטיס ידע" show the same thing.

type Note = { summary: string; keyPoints: string[]; method: string; review: string; reviewByHand: boolean; slides: string; stale: boolean; reviewStale: boolean; updatedAt: string | null }
type KnowledgeReply = {
  note: Note
  transcript: { lines: CaptionLine[]; words: number; seconds: number; before: { lines: number; at: string | null; by: string } | null }
  reads: {
    coaches: string[]
    teacher: { text: string; otherCopy: boolean }
    examiner: { method: string; standard: string; rules: boolean }
    adi: { text: string; release: number | null; waiting: string }
  }
  customerData: { key: string; on: boolean }[]
  library: { id: string; kind: string; title: string; published: boolean }[]
  limits: { method: number; review: number; slides: number; summary: number; lines: number; line: number }
  ai: boolean
}

type Tone = 'ok' | 'warn' | 'missing'
type Live = 'live' | 'changed' | 'draft' | 'empty'
const LIVE: Record<Live, { label: string; chip: string; tone: Tone }> = {
  live: { label: 'ה-AI קורא', chip: 'chip--success', tone: 'ok' },
  changed: { label: 'יש שינוי שה-AI עוד לא קורא', chip: 'chip--warn', tone: 'warn' },
  draft: { label: 'טיוטה: ה-AI עוד לא קורא', chip: 'chip--warn', tone: 'warn' },
  empty: { label: 'ריק', chip: '', tone: 'missing' },
}

const clean = (list: string[]) => list.map((x) => x.trim()).filter(Boolean)

function liveList(now: string[], published: string[] | undefined): Live {
  const cur = clean(now)
  if (!published) return cur.length ? 'draft' : 'empty'
  if (cur.length === published.length && cur.every((x, i) => x === published[i])) return cur.length ? 'live' : 'empty'
  return published.length ? 'changed' : 'draft'
}

function liveText(now: string, published: string | undefined): Live {
  const cur = now.trim()
  if (published === undefined) return cur ? 'draft' : 'empty'
  if (cur === published) return cur ? 'live' : 'empty'
  return published ? 'changed' : 'draft'
}

/** The state of a block from its parts: something waits = warn, something is live = ok, else missing. */
const toneOf = (...tones: Tone[]): Tone => (tones.includes('warn') ? 'warn' : tones.includes('ok') ? 'ok' : 'missing')
const has = (text: string | string[]): Tone => (text.length ? 'ok' : 'missing')
const wordsIn = (text: string) => text.split(/\s+/).filter(Boolean).length

const DATA_LABEL: Record<string, string> = {
  works: 'העבודות וטפסי העבודה',
  finance: 'טבלת הכספים',
  crm: 'הלידים ב-CRM (מספרים בלבד)',
  history: 'ההיסטוריה שיובאה',
  coachMemory: 'הזיכרון של מאמני ה-AI',
  teamNotes: 'ההערות הפנימיות של הצוות',
}

type TabKey = 'materials' | 'knowledge' | 'card' | 'bar' | 'test'
type Props = {
  planId: string
  taskId: string
  base: string
  title: string
  /** The lesson has a knowledge card (a diagnosis lesson has none). */
  hasCard: boolean
  card: CardReply | null
  edit: CardContent | null
  onEdit: (c: CardContent) => void
  goTab: (t: TabKey) => void
  /** The lesson's materials changed: the page reads its state again. */
  onLessonChanged: () => void
}

export function KnowledgePanel({ planId, taskId, base, title, hasCard, card, edit, onEdit, goTab, onLessonChanged }: Props) {
  const [data, setData] = useState<KnowledgeReply | null>(null)
  const [error, setError] = useState('')

  const load = useCallback(() => {
    setError('')
    api<KnowledgeReply>(`${base}/knowledge`)
      .then(setData)
      .catch((err) => setError(errorMessage(err)))
  }, [base])

  useEffect(() => {
    load()
  }, [load])

  // What the AI reads changes when the card is published or the bar is approved in another tab.
  const publishedHash = card?.card.published?.hash ?? ''
  const barHash = card?.bar.approved?.hash ?? ''
  const first = useRef(true)
  useEffect(() => {
    if (first.current) {
      first.current = false
      return
    }
    load()
  }, [publishedHash, barHash, load])

  /** Saves fields of the lesson note. They are live at once (as in the plan editor). */
  const saveNote = async (patch: Partial<Pick<Note, 'summary' | 'keyPoints' | 'method' | 'review' | 'slides'>>) => {
    await api(`/admin/plans/${planId}/tasks/${taskId}/lesson`, { method: 'PATCH', body: patch })
    setData(await api<KnowledgeReply>(`${base}/knowledge`))
    onLessonChanged()
  }

  if (error && !data) return <div className="alert alert--error">{error}</div>
  // The page shows the loader while the card loads.
  if (!card || (hasCard && !edit)) return null
  if (!data) {
    return (
      <div className="page-loader">
        <span className="spinner" />
      </div>
    )
  }

  const c = hasCard && card && edit ? { reply: card, edit, published: card.card.published?.content } : null
  const set = <K extends CardListKey | CardTextKey>(k: K, v: CardContent[K]) => c && onEdit({ ...c.edit, [k]: v })
  const bar = card?.bar ?? null
  const note = data.note
  const list = (k: CardListKey): Live => (c ? liveList(c.edit[k], c.published?.[k]) : 'empty')
  const text = (k: CardTextKey): Live => (c ? liveText(c.edit[k], c.published?.[k]) : 'empty')
  const barTone: Tone = !bar || bar.status === 'none' ? 'missing' : bar.status === 'approved' ? 'ok' : 'warn'
  const adiLive: Live = text('forAdi')
  // Adi reads her word from a release of her knowledge: published in the card is not yet with the customers.
  const adiTone: Tone = adiLive === 'live' ? (data.reads.adi.text && !data.reads.adi.waiting ? 'ok' : 'warn') : LIVE[adiLive].tone

  const map: { id: string; label: string; icon: IconName; tone: Tone }[] = [
    { id: 'transcript', label: 'תמלול', icon: 'captions', tone: data.transcript.lines.length ? 'ok' : 'missing' },
    { id: 'explain', label: 'הסברים', icon: 'bulb', tone: toneOf(has(note.summary), LIVE[text('goal')].tone, LIVE[list('principles')].tone, LIVE[list('mistakes')].tone) },
    { id: 'templates', label: 'תבניות', icon: 'copy', tone: LIVE[list('templates')].tone },
    { id: 'examples', label: 'דוגמאות', icon: 'star', tone: bar && bar.draft.sets.length ? barTone : 'missing' },
    { id: 'methods', label: 'שיטות', icon: 'route', tone: toneOf(has(note.method), LIVE[list('methods')].tone, LIVE[list('questions')].tone, LIVE[list('applyTasks')].tone) },
    { id: 'criteria', label: 'קריטריוני בדיקה', icon: 'target', tone: toneOf(has(note.review), bar && bar.draft.criteria.length ? barTone : 'missing') },
    { id: 'teacher', label: 'איך המורה מלמד', icon: 'users', tone: LIVE[text('forTeacher')].tone },
    { id: 'examiner', label: 'איך הבוחן בודק', icon: 'shield', tone: LIVE[text('forExaminer')].tone },
    { id: 'adi', label: 'איך עדי עוזרת', icon: 'sparkles', tone: adiTone },
  ]
  const jump = (id: string) => document.getElementById(`lk-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })

  const cardList = (k: CardListKey, label: string, hint: string, placeholder: string, ordered = false) =>
    c && (
      <div className="lk-part">
        <PartHead label={label} from="כרטיס הידע" live={list(k)} htmlFor={`lk-${k}`} />
        <small className="lk-part__hint">{hint}</small>
        <ListEditor id={`lk-${k}`} items={c.edit[k]} placeholder={placeholder} ordered={ordered} onChange={(v) => set(k, v)} />
      </div>
    )
  const cardText = (k: CardTextKey, label: string, hint: string, placeholder: string, max: number, rows: number) =>
    c && (
      <div className="lk-part">
        <PartHead label={label} from="כרטיס הידע" live={text(k)} htmlFor={`lk-${k}`} />
        <small className="lk-part__hint">{hint}</small>
        <textarea id={`lk-${k}`} className="textarea lc-grow" rows={rows} maxLength={max} value={c.edit[k]} placeholder={placeholder} onChange={(e) => set(k, e.target.value)} />
        {k === 'forAdi' && (
          <small className={`lc-count${c.edit[k].length > 500 ? ' is-long' : ''}`}>
            {c.edit[k].length}/{max} תווים{c.edit[k].length > 500 ? '. עדי קוראת את זה בכל הודעה: עדיף מתחת ל-500.' : ''}
          </small>
        )}
      </div>
    )
  const noCard = !hasCard && <p className="lk-note">לשיעור הזה אין כרטיס ידע (שיעור אבחון), ולכן אין כאן חלקים של הכרטיס.</p>
  const waiting = c && c.reply.card.changed

  return (
    <div className="lk">
      {error && <div className="alert alert--error">{error}</div>}

      <section className="adm-card lk-top" aria-label="הידע המקצועי של השיעור">
        <div>
          <h2>הידע המקצועי של השיעור</h2>
          <p className="adm-muted">כל מה שהתוכנית יודעת על השיעור, במקום אחד. המאמנים, הבוחן ועדי קוראים מכאן, כך שעדכון אחד מגיע לכולם. הטקסטים נשמרים במערכת בלבד.</p>
        </div>
        <nav className="lk-map" aria-label="חלקי הידע">
          {map.map((m) => (
            <button key={m.id} type="button" className={`lk-map__item lk-map__item--${m.tone}`} onClick={() => jump(m.id)}>
              <Icon name={m.icon} size={15} />
              {m.label}
              <i aria-label={m.tone === 'ok' ? 'יש' : m.tone === 'warn' ? 'מחכה לפרסום או לאישור' : 'חסר'} />
            </button>
          ))}
        </nav>
        {waiting && (
          <div className="lk-wait" role="status">
            <Icon name="alert" size={16} />
            <span>בכרטיס הידע יש שינויים שמורים שה-AI עוד לא קורא. הם נכנסים אחרי בדיקה ופרסום.</span>
            <button type="button" className="btn btn--ghost btn--sm" onClick={() => goTab('test')}>
              לבדיקה ופרסום
            </button>
          </div>
        )}
      </section>

      <Reads data={data} card={c?.reply ?? null} draft={c?.edit ?? null} />

      <Block id="transcript" icon="captions" title="תמלול וחומרי המקור" hint="מה שנאמר בשיעור, מילה במילה, וטקסט המצגת. מהם נכתב סיכום השיעור.">
        <Transcript data={data} base={base} title={title} onData={setData} onLessonChanged={onLessonChanged} />
        <NoteText
          label="טקסט המצגת ומסמך העבודה"
          hint="חומר מקור לכתיבת הסיכום והתקן. הלקוחות לא רואים אותו."
          value={note.slides}
          max={data.limits.slides}
          rows={6}
          empty="אין טקסט של מצגת לשיעור הזה."
          effect="שינוי כאן מסמן את תקן הבדיקה לכתיבה מחדש על ידי הבוט, אלא אם כתבתם אותו בעצמכם."
          onSave={(v) => saveNote({ slides: v })}
        />
      </Block>

      <Block id="explain" icon="bulb" title="הסברים" hint="מה השיעור צריך לתת לעסק, הרעיונות שמאחוריו, ומה הלקוח רואה בקצרה.">
        {cardText('goal', 'מטרת השיעור', 'משפט או שניים: מה השיעור צריך לתת לעסק.', 'בסוף השיעור יש ללקוח...', 1500, 2)}
        <NoteText
          label="השיעור בקצרה"
          hint="הסיכום שהלקוחות רואים ליד הסרטון."
          value={note.summary}
          max={data.limits.summary}
          rows={4}
          empty="אין סיכום לשיעור הזה."
          effect="הלקוחות רואים את הסיכום מיד אחרי השמירה."
          onSave={(v) => saveNote({ summary: v })}
        />
        <KeyPoints points={note.keyPoints} onSave={(v) => saveNote({ keyPoints: v })} />
        {cardList('principles', 'עקרונות', 'הרעיונות שמאחורי השיעור. שורה לכל עיקרון.', 'עיקרון אחד, במילים של השיעור')}
        {cardList('mistakes', 'טעויות נפוצות', 'הטעות, ואיך מכוונים ממנה. שורה לכל טעות.', 'הטעות ← איך מכוונים')}
        {noCard}
      </Block>

      <Block id="templates" icon="copy" title="תבניות" hint="משפטים להשלמה, מבנים ונוסחאות, כמו שהם כתובים בחומר של השיעור.">
        {cardList('templates', 'תבניות ונוסחאות', 'שורה לכל תבנית.', 'אני עוזר/ת ל... להשיג... בלי...')}
        {noCard}
      </Block>

      <Block id="examples" icon="star" title="דוגמאות" hint="תשובות לדוגמה בשלוש רמות, עם הסבר ומשוב. הבוחן והמאמנים לומדים מהן מה נחשב עבודה טובה.">
        {bar && bar.draft.sets.length > 0 ? (
          <div className="lk-part">
            <PartHead label={`${bar.draft.sets.length} ${bar.draft.sets.length === 1 ? 'סדרת דוגמאות' : 'סדרות של דוגמאות'}`} from="רף ודוגמאות" chip={BAR_STATUS[bar.status]} />
            <ul className="lk-sets">
              {bar.draft.sets.map((s) => (
                <li key={s.id}>
                  <strong dir="auto">{s.question || 'שאלה בלי כותרת'}</strong>
                  {s.business && <small>העסק בדוגמה: {s.business}</small>}
                  {s.excellent.text && (
                    <p dir="auto">
                      <b>{BAR_LEVELS.excellent.short}:</b> {s.excellent.text}
                    </p>
                  )}
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <p className="lk-note">אין עדיין תשובות לדוגמה לשיעור הזה.</p>
        )}
        {hasCard && (
          <button type="button" className="btn btn--ghost btn--sm lk-go" onClick={() => goTab('bar')}>
            <Icon name="edit" size={14} /> עריכה ואישור ב"רף ודוגמאות"
          </button>
        )}
      </Block>

      <Block id="methods" icon="route" title="שיטות" hint="איך עושים את זה: השיטה של ירין ואורן כמו שהם מלמדים אותה, והצעדים לפי הסדר.">
        <NoteText
          label="מה השיעור מלמד"
          hint="סיכום השיטה, מתוך ההקלטה והמצגת. המאמנים והבוחן לומדים ממנו."
          value={note.method}
          max={data.limits.method}
          rows={10}
          empty="אין סיכום שיטה לשיעור הזה."
          effect="נכנס לתוקף מיד: המאמנים והבוחן קוראים את הטקסט אחרי השמירה. המאמנים יעברו שוב את הבדיקות שלהם."
          tag={note.stale ? 'הבוט יכתוב אותו מחדש בקרוב' : ''}
          onSave={(v) => saveNote({ method: v })}
        />
        {cardList('methods', 'שיטה ושלבים', 'הצעדים, לפי הסדר.', 'שלב אחד', true)}
        {cardList('questions', 'שאלות מנחות', 'מה המאמן שואל כדי להביא את הלקוח לתשובה טובה.', 'שאלה אחת')}
        {cardList('applyTasks', 'משימות יישום', 'מה הלקוח עושה עם השיעור בעסק שלו.', 'משימה אחת')}
        {cardList('needs', 'מה מביאים משיעורים קודמים', 'למשל האווטאר או ההצעה. רק מה שהשיעור באמת נשען עליו.', 'האווטאר מהשיעור...')}
        {data.library.length > 0 && (
          <div className="lk-part">
            <PartHead label={`${data.library.length} פריטים בספריית השיטות מהשיעור הזה`} from="ספריית השיטות" />
            <small className="lk-part__hint">כלי התוכן של הלקוחות קוראים את הפריטים שפורסמו.</small>
            <ul className="lk-lib">
              {data.library.map((i) => (
                <li key={i.id}>
                  <span className="chip">{(KIND_LABEL as Record<string, { one: string }>)[i.kind]?.one ?? i.kind}</span>
                  <span dir="auto">{i.title}</span>
                  {!i.published && <small>לא פורסם</small>}
                </li>
              ))}
            </ul>
            <Link to="/admin/methods" className="btn btn--ghost btn--sm lk-go">
              <Icon name="cards" size={14} /> עריכה בספריית השיטות
            </Link>
          </div>
        )}
      </Block>

      <Block id="criteria" icon="target" title="קריטריוני בדיקה" hint="לפי מה בודקים את העבודה של השיעור.">
        <NoteText
          label="תקן הבדיקה של השיעור"
          hint="איך ירין בודק את העבודה של השיעור הזה. הבוחן וטיוטת הבדיקה האישית קוראים אותו."
          value={note.review}
          max={data.limits.review}
          rows={8}
          empty="אין תקן בדיקה לשיעור הזה."
          effect="נכנס לתוקף מיד. טקסט שתשמרו כאן נשאר שלכם: הבוט לא יכתוב אותו מחדש."
          tag={note.review ? (note.reviewByHand ? 'כתבתם בעצמכם' : note.reviewStale ? 'הבוט יכתוב אותו מחדש בקרוב' : 'נכתב על ידי הבוט') : ''}
          onSave={(v) => saveNote({ review: v })}
        />
        {bar && bar.draft.criteria.length > 0 ? (
          <div className="lk-part">
            <PartHead label="מה הבוחן חייב לבדוק בכל עבודה" from="רף ודוגמאות" chip={BAR_STATUS[bar.status]} />
            <ol className="lk-crit">
              {bar.draft.criteria.map((x, i) => (
                <li key={i} dir="auto">
                  {x}
                </li>
              ))}
            </ol>
          </div>
        ) : (
          hasCard && <p className="lk-note">אין עדיין קריטריונים ברף הבדיקה של המשימה.</p>
        )}
        <div className="lk-row">
          {hasCard && (
            <button type="button" className="btn btn--ghost btn--sm" onClick={() => goTab('bar')}>
              <Icon name="edit" size={14} /> עריכה ואישור ב"רף ודוגמאות"
            </button>
          )}
          <span className={`lk-flag${data.reads.examiner.rules ? ' is-on' : ''}`}>
            <Icon name={data.reads.examiner.rules ? 'check' : 'x'} size={13} /> כללי הבדיקה של כל התוכנית {data.reads.examiner.rules ? 'מאושרים, והבוחן קורא אותם' : 'עוד לא אושרו'}
          </span>
        </div>
      </Block>

      <Block id="teacher" icon="users" title="איך המורה מלמד" hint={`מילה מכם למאמני ה-AI, רק לשיעור הזה. קוראים אותה: ${data.reads.coaches.join(', ') || 'המאמנים'}.`}>
        {cardText('forTeacher', 'הנחיות למאמנים', 'איך ללמד את השיעור, על מה להתעקש, ומה לא לעשות עדיין.', 'כשהלקוח...', 3000, 4)}
        {noCard}
      </Block>

      <Block id="examiner" icon="shield" title="איך הבוחן בודק" hint="מילה מכם לבוחן, רק לשיעור הזה. היא מצטרפת לתקן, לרף ולכללי הבדיקה.">
        {cardText('forExaminer', 'הנחיות לבוחן', 'על מה להסתכל קודם, ומה קו אדום.', 'קודם בודקים ש...', 3000, 4)}
        {noCard}
      </Block>

      <Block id="adi" icon="sparkles" title="איך עדי עוזרת" hint="עד שלושה משפטים: על מה השיעור, ומה לומר ללקוח שנתקע בו.">
        {cardText('forAdi', 'מילה לעדי', 'עדי קוראת את זה בכל הודעה, אז קצר.', 'השיעור הזה...', c?.reply.maxForAdi ?? 800, 3)}
        {c && (
          <p className="lk-note">
            {data.reads.adi.text && !data.reads.adi.waiting && adiLive === 'live' && `עדי קוראת את המילה הזו עם הלקוחות (גרסה ${data.reads.adi.release} של הידע שלה).`}
            {data.reads.adi.waiting && (
              <>
                המילה פורסמה בכרטיס, ועדי עוד לא קוראת אותה עם הלקוחות. היא נכנסת כשמפרסמים גרסה של הידע של עדי, ב<Link to="/admin/brain">מסך המוח</Link>.
              </>
            )}
            {!data.reads.adi.text && !data.reads.adi.waiting && 'עדי עוד לא קוראת מילה על השיעור הזה. אחרי פרסום הכרטיס מפרסמים גרסה של הידע של עדי במסך המוח.'}
          </p>
        )}
        {noCard}
      </Block>
    </div>
  )
}

// ---------- The parts of the screen ----------

function Block({ id, icon, title, hint, children }: { id: string; icon: IconName; title: string; hint: string; children: ReactNode }) {
  return (
    <section className="adm-card lk-block" id={`lk-${id}`} aria-labelledby={`lk-${id}-title`}>
      <header className="lk-block__head">
        <span className="lk-block__icon" aria-hidden="true">
          <Icon name={icon} size={18} />
        </span>
        <div>
          <h2 id={`lk-${id}-title`}>{title}</h2>
          <p className="adm-muted">{hint}</p>
        </div>
      </header>
      {children}
    </section>
  )
}

function PartHead({ label, from, live, chip, htmlFor, tag }: { label: string; from?: string; live?: Live; chip?: { label: string; chip: string }; htmlFor?: string; tag?: string }) {
  const state = chip ?? (live ? LIVE[live] : null)
  return (
    <div className="lk-part__head">
      {htmlFor ? <label htmlFor={htmlFor}>{label}</label> : <strong>{label}</strong>}
      <span className="lk-part__meta">
        {tag && <span className="chip">{tag}</span>}
        {from && <small>{from}</small>}
        {state && <span className={`chip ${state.chip}`}>{state.label}</span>}
      </span>
    </div>
  )
}

/** A text of the lesson note: shown folded, edited in place. It is live when saved. */
function NoteText({ label, hint, value, max, rows, empty, effect, tag, onSave }: { label: string; hint: string; value: string; max: number; rows: number; empty: string; effect: string; tag?: string; onSave: (v: string) => Promise<void> }) {
  const [draft, setDraft] = useState<string | null>(null)
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const long = value.length > 700 || value.split('\n').length > 9

  const save = async () => {
    if (draft === null) return
    setBusy(true)
    setError('')
    try {
      await onSave(draft.trim())
      setDraft(null)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="lk-part">
      <PartHead label={label} from="נכנס לתוקף בשמירה" tag={tag} />
      <small className="lk-part__hint">{hint}</small>
      {draft === null ? (
        <>
          {value ? (
            <div className={`lk-text${long && !open ? ' is-folded' : ''}`} dir="auto">
              {value}
            </div>
          ) : (
            <p className="lk-note">{empty}</p>
          )}
          <div className="lk-row">
            {long && (
              <button type="button" className="lc-linkbtn" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
                {open ? 'להציג פחות' : `להציג הכול (${wordsIn(value).toLocaleString('he-IL')} מילים)`}
              </button>
            )}
            <button type="button" className="btn btn--ghost btn--sm" onClick={() => setDraft(value)}>
              <Icon name="edit" size={14} /> {value ? 'עריכה' : 'כתיבה'}
            </button>
          </div>
        </>
      ) : (
        <>
          <textarea className="textarea lk-edit" rows={rows} maxLength={max} value={draft} aria-label={label} onChange={(e) => setDraft(e.target.value)} autoFocus />
          <small className="lk-effect">
            <Icon name="alert" size={13} /> {effect}
          </small>
          {error && <div className="alert alert--error">{error}</div>}
          <div className="lk-row">
            <button type="button" className="btn btn--primary btn--sm" onClick={() => void save()} disabled={busy || draft.trim() === value}>
              {busy ? <span className="spinner" /> : <Icon name="check" size={14} />} שמירה
            </button>
            <button type="button" className="btn btn--ghost btn--sm" onClick={() => setDraft(null)} disabled={busy}>
              ביטול
            </button>
            <small className="lc-count">
              {draft.length.toLocaleString('he-IL')}/{max.toLocaleString('he-IL')}
            </small>
          </div>
        </>
      )}
    </div>
  )
}

function KeyPoints({ points, onSave }: { points: string[]; onSave: (v: string[]) => Promise<void> }) {
  const [draft, setDraft] = useState<string[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const save = async () => {
    if (!draft) return
    setBusy(true)
    setError('')
    try {
      await onSave(clean(draft))
      setDraft(null)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="lk-part">
      <PartHead label="הנקודות העיקריות" from="נכנס לתוקף בשמירה" />
      <small className="lk-part__hint">הלקוחות רואים אותן ליד הסרטון.</small>
      {draft === null ? (
        <>
          {points.length ? (
            <ul className="lk-points">
              {points.map((p, i) => (
                <li key={i} dir="auto">
                  {p}
                </li>
              ))}
            </ul>
          ) : (
            <p className="lk-note">אין נקודות עיקריות לשיעור הזה.</p>
          )}
          <div className="lk-row">
            <button type="button" className="btn btn--ghost btn--sm" onClick={() => setDraft(points.length ? points : [''])}>
              <Icon name="edit" size={14} /> {points.length ? 'עריכה' : 'כתיבה'}
            </button>
          </div>
        </>
      ) : (
        <>
          <ListEditor id="lk-keypoints" items={draft} placeholder="נקודה אחת" max={12} lineMax={400} onChange={setDraft} />
          {error && <div className="alert alert--error">{error}</div>}
          <div className="lk-row">
            <button type="button" className="btn btn--primary btn--sm" onClick={() => void save()} disabled={busy}>
              {busy ? <span className="spinner" /> : <Icon name="check" size={14} />} שמירה
            </button>
            <button type="button" className="btn btn--ghost btn--sm" onClick={() => setDraft(null)} disabled={busy}>
              ביטול
            </button>
          </div>
        </>
      )}
    </div>
  )
}

// ---------- What each AI part reads now ----------

type ReadRow = { label: string; state: 'on' | 'wait' | 'off'; note: string }

function Reads({ data, card, draft }: { data: KnowledgeReply; card: CardReply | null; draft: CardContent | null }) {
  const published = card?.card.published ?? null
  const bar = card?.bar ?? null
  const note = data.note
  const cardRow: ReadRow = published
    ? { label: 'כרטיס הידע', state: 'on', note: `גרסה ${published.version}${card?.card.changed ? ', ויש שינויים שלא פורסמו' : ''}` }
    : { label: 'כרטיס הידע', state: card?.card.draftAt ? 'wait' : 'off', note: card?.card.draftAt ? 'טיוטה, עוד לא פורסם' : 'אין' }
  const barRow: ReadRow = bar?.approved
    ? { label: 'רף ותשובות לדוגמה', state: 'on', note: `גרסה ${bar.approved.version}${bar.status === 'changed' ? ', ויש שינויים שלא אושרו' : ''}` }
    : { label: 'רף ותשובות לדוגמה', state: bar && bar.status !== 'none' ? 'wait' : 'off', note: bar && bar.status !== 'none' ? 'מחכה לאישור' : 'אין' }
  const word = (k: 'forTeacher' | 'forExaminer', label: string): ReadRow =>
    published?.content[k] ? { label, state: 'on', note: draft && draft[k].trim() !== published.content[k] ? 'יש שינוי שלא פורסם' : 'פורסם' } : { label, state: draft?.[k].trim() ? 'wait' : 'off', note: draft?.[k].trim() ? 'טיוטה, עוד לא פורסם' : 'אין' }
  const methodRow: ReadRow = { label: 'סיכום השיטה (מה השיעור מלמד)', state: note.method ? 'on' : 'off', note: note.method ? `${wordsIn(note.method).toLocaleString('he-IL')} מילים` : 'אין' }
  const adi = data.reads.adi
  const adiRow: ReadRow = adi.text
    ? { label: 'מילה לעדי', state: 'on', note: `בגרסה ${adi.release} של הידע של עדי${adi.waiting ? ', ויש נוסח חדש שמחכה לגרסה הבאה' : ''}` }
    : adi.waiting
      ? { label: 'מילה לעדי', state: 'wait', note: 'פורסמה בכרטיס, מחכה לגרסה של הידע של עדי' }
      : { label: 'מילה לעדי', state: draft?.forAdi.trim() ? 'wait' : 'off', note: draft?.forAdi.trim() ? 'טיוטה, עוד לא פורסמה' : 'אין' }
  const examinerText = [data.reads.examiner.method, data.reads.examiner.standard].filter(Boolean).join('\n\n')

  return (
    <section className="lk-reads" aria-labelledby="lk-reads-title">
      <header>
        <h2 id="lk-reads-title">מה כל כלי AI קורא עכשיו על השיעור</h2>
        <p className="adm-muted">רק מה שפרסמתם או אישרתם. כאן רואים את הטקסט המדויק שכל כלי מקבל.</p>
      </header>
      <div className="lk-reads__grid">
        <ReadCard
          who="coach"
          icon="users"
          title="המאמנים"
          sub={data.reads.coaches.join(', ')}
          rows={[methodRow, cardRow, word('forTeacher', 'ההנחיות שלכם למאמנים'), barRow]}
          text={data.reads.teacher.text}
          empty="המאמנים עוד לא קוראים דבר על השיעור הזה."
          extra={data.reads.teacher.otherCopy ? 'לשיעור בשם הזה יש עותק בתוכנית אחרת, והמאמנים קוראים את העותק ההוא.' : ''}
        />
        <ReadCard
          who="examiner"
          icon="shield"
          title="הבוחן"
          sub="בודק את העבודה שהלקוח מגיש"
          rows={[
            methodRow,
            cardRow,
            { label: 'תקן הבדיקה של השיעור', state: note.review ? 'on' : 'off', note: note.review ? (note.reviewByHand ? 'כתבתם בעצמכם' : 'נכתב על ידי הבוט') : 'אין' },
            barRow,
            word('forExaminer', 'ההנחיות שלכם לבוחן'),
            { label: 'כללי הבדיקה של כל התוכנית', state: data.reads.examiner.rules ? 'on' : 'off', note: data.reads.examiner.rules ? 'מאושרים' : 'עוד לא אושרו' },
          ]}
          text={examinerText}
          empty="הבוחן עוד לא קורא דבר על השיעור הזה."
        />
        <ReadCard who="adi" icon="sparkles" title="עדי" sub="עונה ללקוחות בוואטסאפ" rows={[adiRow]} text={adi.text} empty="עדי עוד לא קוראת מילה על השיעור הזה." />
      </div>
      <div className="lk-data">
        <div>
          <strong>
            <Icon name="lock" size={15} /> המידע האישי של הלקוח
          </strong>
          <p className="adm-muted">כל כלי מקבל, יחד עם הידע של השיעור, רק את תיק העסק של הלקוח שמולו. מה נכנס לתיק קובעים בהרשאות.</p>
        </div>
        <ul>
          <li className="is-on">
            <Icon name="check" size={13} /> האבחון והמספרים החודשיים
          </li>
          {data.customerData.map((s) => (
            <li key={s.key} className={s.on ? 'is-on' : ''}>
              <Icon name={s.on ? 'check' : 'x'} size={13} /> {DATA_LABEL[s.key] ?? s.key}
            </li>
          ))}
        </ul>
        <Link to="/admin/privacy" className="btn btn--ghost btn--sm">
          <Icon name="lock" size={14} /> הרשאות ופרטיות
        </Link>
      </div>
    </section>
  )
}

function ReadCard({ who, icon, title, sub, rows, text, empty, extra }: { who: 'coach' | 'examiner' | 'adi'; icon: IconName; title: string; sub: string; rows: ReadRow[]; text: string; empty: string; extra?: string }) {
  const [open, setOpen] = useState(false)
  return (
    <article className={`adm-card lk-read lk-read--${who}`}>
      <header>
        <span className="lk-read__icon" aria-hidden="true">
          <Icon name={icon} size={18} />
        </span>
        <div>
          <h3>{title}</h3>
          <small>{sub}</small>
        </div>
      </header>
      <ul className="lk-read__rows">
        {rows.map((r) => (
          <li key={r.label} className={`is-${r.state}`}>
            <i aria-hidden="true">
              <Icon name={r.state === 'on' ? 'check' : r.state === 'wait' ? 'clock' : 'x'} size={12} />
            </i>
            <span>{r.label}</span>
            <small>{r.note}</small>
          </li>
        ))}
      </ul>
      {extra && <p className="lk-note">{extra}</p>}
      {text ? (
        <>
          <button type="button" className="lc-linkbtn lk-read__more" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
            {open ? 'להסתיר את הטקסט' : `הטקסט המלא שהכלי מקבל (${wordsIn(text).toLocaleString('he-IL')} מילים)`}
          </button>
          {open && (
            <pre className="lk-raw" dir="auto" tabIndex={0}>
              {text}
            </pre>
          )}
        </>
      ) : (
        <p className="lk-note">{empty}</p>
      )}
    </article>
  )
}

// ---------- The transcript ----------

const PAGE = 120
const MAX_FILE = 3 * 1024 * 1024

function Transcript({ data, base, title, onData, onLessonChanged }: { data: KnowledgeReply; base: string; title: string; onData: (d: KnowledgeReply) => void; onLessonChanged: () => void }) {
  const t = data.transcript
  const [query, setQuery] = useState('')
  const [limit, setLimit] = useState(PAGE)
  const [editing, setEditing] = useState<{ index: number; start: number; text: string } | null>(null)
  const [picked, setPicked] = useState<{ name: string; lines: CaptionLine[] } | null>(null)
  const [back, setBack] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const file = useRef<HTMLInputElement>(null)

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase()
    const all = t.lines.map((l, index) => ({ ...l, index }))
    return q ? all.filter((l) => l.text.toLowerCase().includes(q)) : all
  }, [t.lines, query])

  const run = async (work: () => Promise<KnowledgeReply>, after?: () => void) => {
    setBusy(true)
    setError('')
    try {
      onData(await work())
      after?.()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  const pick = async (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0]
    e.target.value = ''
    if (!f) return
    setError('')
    setPicked(null)
    if (f.size > MAX_FILE) {
      setError('הקובץ גדול מדי. קובץ כתוביות הוא עד 3 מ"ב.')
      return
    }
    const lines = parseCaptions(await f.text())
    if (lines.length === 0) {
      setError('לא מצאנו בקובץ שורות עם זמנים. צריך קובץ כתוביות מסוג SRT או VTT.')
      return
    }
    if (lines.length > data.limits.lines) {
      setError(`בקובץ ${lines.length.toLocaleString('he-IL')} שורות. אפשר עד ${data.limits.lines.toLocaleString('he-IL')}.`)
      return
    }
    setPicked({ name: f.name, lines })
  }

  const download = () => {
    const url = URL.createObjectURL(new Blob([toSrt(t.lines)], { type: 'application/x-subrip;charset=utf-8' }))
    const a = document.createElement('a')
    a.href = url
    a.download = `${title.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'lesson'}.srt`
    a.click()
    URL.revokeObjectURL(url)
  }

  return (
    <div className="lk-part lk-tr">
      <PartHead label="תמלול השיעור" chip={t.lines.length ? { label: 'יש', chip: 'chip--success' } : { label: 'חסר', chip: 'chip--danger' }} />
      <small className="lk-part__hint">
        {t.lines.length
          ? `${t.lines.length.toLocaleString('he-IL')} שורות · ${formatDuration(t.seconds)} · ${t.words.toLocaleString('he-IL')} מילים. הלקוחות רואים אותו ככתוביות בסרטון השיעור.`
          : 'אין תמלול לשיעור הזה. העלו קובץ כתוביות (SRT או VTT), והוא יוצג ללקוחות ככתוביות בסרטון.'}
      </small>

      <div className="lk-row">
        <input ref={file} type="file" accept=".srt,.vtt,text/vtt,application/x-subrip" hidden onChange={(e) => void pick(e)} />
        <button type="button" className="btn btn--ghost btn--sm" onClick={() => file.current?.click()} disabled={busy}>
          <Icon name="upload" size={14} /> {t.lines.length ? 'החלפה בקובץ כתוביות' : 'העלאת קובץ כתוביות'}
        </button>
        {t.lines.length > 0 && (
          <button type="button" className="btn btn--ghost btn--sm" onClick={download}>
            <Icon name="download" size={14} /> הורדה
          </button>
        )}
        {t.before && !back && (
          <button type="button" className="btn btn--ghost btn--sm" onClick={() => setBack(true)} disabled={busy}>
            <Icon name="refresh" size={14} /> חזרה לתמלול הקודם
          </button>
        )}
      </div>

      {picked && (
        <div className="lk-confirm" role="group" aria-label="החלפת התמלול">
          <p>
            בקובץ <bdi>{picked.name}</bdi>: {picked.lines.length.toLocaleString('he-IL')} שורות, {formatDuration(picked.lines.at(-1)?.end ?? 0)}. {t.lines.length > 0 && 'התמלול של עכשיו נשמר, ואפשר לחזור אליו. '}
            הלקוחות יראו את הכתוביות החדשות מיד. סיכום השיעור והשיטה לא משתנים.
          </p>
          <div className="lk-row">
            <button
              type="button"
              className="btn btn--primary btn--sm"
              disabled={busy}
              onClick={() =>
                void run(
                  () => api<KnowledgeReply>(`${base}/knowledge/transcript`, { method: 'PUT', body: { lines: picked.lines } }),
                  () => {
                    setPicked(null)
                    setEditing(null)
                    onLessonChanged()
                  },
                )
              }
            >
              {busy ? <span className="spinner" /> : <Icon name="check" size={14} />} {t.lines.length ? 'החלפת התמלול' : 'שמירת התמלול'}
            </button>
            <button type="button" className="btn btn--ghost btn--sm" onClick={() => setPicked(null)} disabled={busy}>
              ביטול
            </button>
          </div>
        </div>
      )}

      {back && t.before && (
        <div className="lk-confirm" role="group" aria-label="חזרה לתמלול הקודם">
          <p>
            לחזור לתמלול הקודם ({t.before.lines.toLocaleString('he-IL')} שורות{t.before.at ? `, הוחלף ב-${formatShortDateTime(t.before.at)}` : ''}
            {t.before.by ? ` על ידי ${t.before.by}` : ''})? התמלול של עכשיו נשמר במקומו.
          </p>
          <div className="lk-row">
            <button
              type="button"
              className="btn btn--primary btn--sm"
              disabled={busy}
              onClick={() =>
                void run(
                  () => api<KnowledgeReply>(`${base}/knowledge/transcript/restore`, { method: 'POST' }),
                  () => {
                    setBack(false)
                    setEditing(null)
                  },
                )
              }
            >
              {busy ? <span className="spinner" /> : <Icon name="refresh" size={14} />} כן, לחזור
            </button>
            <button type="button" className="btn btn--ghost btn--sm" onClick={() => setBack(false)} disabled={busy}>
              ביטול
            </button>
          </div>
        </div>
      )}

      {error && <div className="alert alert--error">{error}</div>}

      {t.lines.length > 0 && (
        <>
          <label className="lk-search">
            <Icon name="search" size={15} />
            <input
              className="input"
              type="search"
              value={query}
              placeholder="חיפוש בתמלול"
              aria-label="חיפוש בתמלול"
              onChange={(e) => {
                setQuery(e.target.value)
                setLimit(PAGE)
              }}
            />
            {query.trim() && <small>{rows.length.toLocaleString('he-IL')} שורות</small>}
          </label>
          <ol className="lk-lines" aria-label="שורות התמלול">
            {rows.slice(0, limit).map((l) => (
              <li key={`${l.index}-${l.start}`}>
                <time dir="ltr">{formatDuration(l.start)}</time>
                {editing?.index === l.index ? (
                  <div className="lk-lines__edit">
                    <textarea className="textarea" rows={2} maxLength={data.limits.line} value={editing.text} aria-label="תיקון השורה" onChange={(e) => setEditing({ ...editing, text: e.target.value })} onFocus={(e) => e.target.setSelectionRange(e.target.value.length, e.target.value.length)} autoFocus />
                    <div className="lk-row">
                      <button
                        type="button"
                        className="btn btn--primary btn--sm"
                        disabled={busy || editing.text.trim() === l.text}
                        onClick={() => void run(() => api<KnowledgeReply>(`${base}/knowledge/transcript`, { method: 'PATCH', body: { edits: [{ index: editing.index, start: editing.start, text: editing.text.trim() }] } }), () => setEditing(null))}
                      >
                        {busy ? <span className="spinner" /> : <Icon name="check" size={14} />} {editing.text.trim() ? 'שמירה' : 'מחיקת השורה'}
                      </button>
                      <button type="button" className="btn btn--ghost btn--sm" onClick={() => setEditing(null)} disabled={busy}>
                        ביטול
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    <span dir="auto">{l.text}</span>
                    <button type="button" className="lc-icon" aria-label={`תיקון השורה בדקה ${formatDuration(l.start)}`} title="תיקון השורה" onClick={() => setEditing({ index: l.index, start: l.start, text: l.text })}>
                      <Icon name="edit" size={14} />
                    </button>
                  </>
                )}
              </li>
            ))}
            {rows.length === 0 && <li className="lk-lines__none">אין שורות עם המילים האלה.</li>}
          </ol>
          {rows.length > limit && (
            <button type="button" className="btn btn--ghost btn--sm lk-go" onClick={() => setLimit((n) => n + PAGE * 3)}>
              להציג עוד ({(rows.length - limit).toLocaleString('he-IL')} שורות)
            </button>
          )}
        </>
      )}
    </div>
  )
}
