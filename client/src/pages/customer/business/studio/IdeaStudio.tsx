import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Link } from 'react-router'
import { Icon, type IconName } from '../../../../components/Icon'
import { LongText } from '../../../../components/LongText'
import { Modal } from '../../../../components/Modal'
import { api, errorMessage } from '../../../../lib/api'
import { addedText, FIT_QUESTIONS, ideaKey, loadStudio, ofKind, reloadStudio, SOURCE_LABEL, type BulkResult } from '../../../../lib/studio'
import type { FitKey, IdeaSource, MethodItem, StudioData } from '../../../../lib/types'
import { suggestionFields, usedSuggestion, type Suggestion } from '../../../../lib/suggestions'
import { categoryLabel } from './card'
import { ReadyList } from './Suggestions'

// "אין לי רעיון לתוכן" (Yarin, item 7): the five idea methods of lesson 08, each with its explanation, its exercise,
// the team's guidance and a small tool; the AI suggests ideas from the customer's own avatar and "who am I" material
// and says where each idea came from. Every idea passes the three relevance questions, and the bank takes no
// duplicates (the server checks again). The ideas that the customer wrote in the lessons join the same bank.

type Fit = Record<FitKey, boolean | null>
type Candidate = {
  id: number
  title: string
  source: { kind: Exclude<IdeaSource, ''>; label: string }
  from: string
  why: string
  fit: Fit
  fitWhy: Partial<Record<FitKey, string>>
  on: boolean
  /** The ready idea that this one came from (it leaves the ready list when it goes into the bank). */
  ready?: Suggestion
}
type NewCandidate = Pick<Candidate, 'title' | 'source'> & Partial<Pick<Candidate, 'from' | 'why' | 'fit' | 'fitWhy' | 'ready'>>
type AiIdea = { title: string; why: string; fit: Record<FitKey, string>; source: { kind: 'avatar' | 'me' | 'method'; label: string; text: string } }

type Props = {
  /** The titles that are in the bank now (for the "כבר בבנק" mark). */
  taken: string[]
  onClose: () => void
  /** Ideas went into the bank; `close` when nothing is left to do here. */
  onAdded: (result: BulkResult, close: boolean) => void
}

/** The most ideas that go into the bank at one time (as the server allows). */
const MAX_BATCH = 30
const NO_FIT: Fit = { trust: null, connect: null, share: null }
const METHOD_ICON: Record<string, IconName> = { 'avatar-brainstorm': 'users', 'ten-in-ten': 'clock', 'weekly-journal': 'calendar', 'daily-capture': 'pin', modeling: 'layers' }
const JOURNAL_KEY = 'idea-journal'

let nextId = 1

/** A ready idea as a candidate: its source, the customer's words it came from, and the AI's answers. */
const fromReady = (idea: Suggestion): NewCandidate => ({
  title: idea.title,
  source: suggestionFields(idea).source,
  from: idea.source.text,
  why: idea.why,
  fit: suggestionFields(idea).fit,
  fitWhy: idea.fit,
  ready: idea,
})

export function IdeaStudio({ taken, onClose, onAdded }: Props) {
  const [studio, setStudio] = useState<StudioData | null>(null)
  const [loadError, setLoadError] = useState('')
  const [view, setView] = useState<string>('')
  const [list, setList] = useState<Candidate[]>([])
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  useEffect(() => {
    let live = true
    loadStudio()
      .then((s) => live && setStudio(s))
      .catch((err) => live && setLoadError(errorMessage(err)))
    return () => {
      live = false
    }
  }, [])

  const inBank = useMemo(() => new Set(taken.map(ideaKey)), [taken])
  const methods = studio ? ofKind(studio.library, 'ideaMethod') : []
  const method = methods.find((m) => m.id === view) ?? null
  const chosen = list.filter((c) => c.on && !inBank.has(ideaKey(c.title)) && c.title.trim())
  const listed = useMemo(() => new Set(list.flatMap((c) => [ideaKey(c.title), c.ready?.key ?? ''])), [list])

  // The list lives in a ref as well: the AI answers after a wait, and must add to the list as it is then.
  const listRef = useRef<Candidate[]>([])
  const put = (next: Candidate[]) => {
    listRef.current = next
    setList(next)
  }

  /** Adds ideas to the list (an idea that is already in the list is left out); returns how many were added. */
  function collect(ideas: NewCandidate[]): number {
    const old = listRef.current
    const keys = new Set(old.map((c) => ideaKey(c.title)))
    const fresh: Candidate[] = []
    for (const idea of ideas) {
      const key = ideaKey(idea.title)
      if (!key || keys.has(key) || old.length + fresh.length >= MAX_BATCH) continue
      keys.add(key)
      fresh.push({ id: nextId++, from: '', why: '', fit: NO_FIT, fitWhy: {}, ...idea, title: idea.title.trim().slice(0, 120), on: !inBank.has(key) })
    }
    put([...old, ...fresh])
    setNotice('')
    return fresh.length
  }

  const edit = (id: number, change: Partial<Candidate>) => put(listRef.current.map((c) => (c.id === id ? { ...c, ...change } : c)))

  async function save() {
    if (!chosen.length) return
    setSaving(true)
    setError('')
    try {
      const res = await api<BulkResult>('/me/content/ideas', {
        method: 'POST',
        body: { ideas: chosen.map((c) => ({ title: c.title.trim(), source: c.source, fit: c.fit })) },
      })
      for (const c of chosen) if (c.ready) usedSuggestion(c.ready, c.title)
      const saved = new Set(chosen.map((c) => c.id))
      const left = listRef.current.filter((c) => !saved.has(c.id))
      put(left)
      void reloadStudio().then(setStudio, () => {})
      onAdded(res, left.length === 0)
      if (left.length) setNotice(addedText(res))
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setSaving(false)
    }
  }

  const footer = (
    <>
      <button type="button" className="btn btn--ghost" onClick={onClose}>
        סגירה
      </button>
      <button type="button" className="btn btn--primary" onClick={() => void save()} disabled={saving || !chosen.length}>
        {saving ? <span className="spinner" aria-hidden /> : <Icon name="plus" size={16} />}
        {chosen.length ? `הוספת ${chosen.length} לבנק הרעיונות` : 'הוספה לבנק הרעיונות'}
      </button>
    </>
  )

  return (
    <Modal open onClose={onClose} title="אין לי רעיון לתוכן" size="xl" footer={footer}>
      {!studio ? (
        loadError ? (
          <p className="field__error">{loadError}</p>
        ) : (
          <p className="stu-muted">
            <span className="spinner" aria-hidden /> טוען את השיטות...
          </p>
        )
      ) : (
        <div className="stu-ideas">
          <div className="stu-ideas__main">
            {view === '' && (
              <div className="stu-stack">
                <ReadyList hidden={listed} onTake={(ideas) => collect(ideas.map(fromReady))} />
                <MethodMenu methods={methods} lessons={studio.lessonIdeas.length} onPick={setView} />
              </div>
            )}
            {view === 'lessons' && <LessonIdeas studio={studio} inBank={inBank} onBack={() => setView('')} onCollect={collect} />}
            {method && <MethodTool key={method.id} method={method} studio={studio} inBank={inBank} unsaved={chosen.length} onBack={() => setView('')} onCollect={collect} onSaved={(res) => onAdded(res, false)} />}
            {view !== '' && view !== 'lessons' && !method && (
              <p className="stu-muted">
                השיטה הזו כבר לא זמינה.{' '}
                <button type="button" className="stu-link" onClick={() => setView('')}>
                  לכל השיטות
                </button>
              </p>
            )}
          </div>

          <aside className="stu-ideas__side" aria-label="הרעיונות שנאספו">
            <div className="stu-ideas__head">
              <h3>הרעיונות שנאספו</h3>
              <span className="stu-src__count">{list.length}</span>
            </div>
            <details className="stu-ideas__qs">
              <summary>שלוש שאלות לכל רעיון</summary>
              <ol>
                {FIT_QUESTIONS.map((q) => (
                  <li key={q.key}>{q.label}</li>
                ))}
              </ol>
              <p>רעיון שמקבל שתי תשובות ״לא״ כדאי לחדד, או לוותר עליו.</p>
            </details>
            {list.length === 0 ? (
              <p className="stu-ideas__empty">בחרו שיטה, ותוך כמה דקות יהיו כאן רעיונות. מה שתסמנו ייכנס לבנק הרעיונות.</p>
            ) : (
              <ul className="stu-ideas__list">
                {list.map((c) => (
                  <CandidateRow key={c.id} idea={c} inBank={inBank.has(ideaKey(c.title))} onEdit={(change) => edit(c.id, change)} onRemove={() => put(listRef.current.filter((x) => x.id !== c.id))} />
                ))}
              </ul>
            )}
            {list.length >= MAX_BATCH && <p className="field__hint stu-warn">עד {MAX_BATCH} רעיונות בכל פעם. הוסיפו אותם לבנק, ואז אפשר להמשיך.</p>}
            {notice && (
              <p className="stu-ideas__ok" role="status">
                <Icon name="check" size={15} /> {notice}
              </p>
            )}
            {error && (
              <p className="field__error" role="alert">
                {error}
              </p>
            )}
          </aside>
        </div>
      )}
    </Modal>
  )
}

// ---------- Step 1: the methods ----------

function MethodMenu({ methods, lessons, onPick }: { methods: MethodItem[]; lessons: number; onPick: (id: string) => void }) {
  return (
    <div className="stu-stack">
      <p className="stu-lead">רעיון טוב לא מחכים לו, מוצאים אותו בשיטה. בחרו שיטה אחת: בכל שיטה יש הסבר קצר, תרגיל, והכוונה.</p>
      {methods.length === 0 && <p className="stu-muted">הצוות עוד לא פרסם שיטות. בינתיים כתבו רעיון אחד ב״רעיון חדש״.</p>}
      <div className="stu-mgrid">
        {methods.map((m) => (
          <button key={m.id} type="button" className="stu-mcard stu-mcard--btn" onClick={() => onPick(m.id)}>
            <span className="stu-mcard__icon">
              <Icon name={METHOD_ICON[m.key] ?? 'bulb'} size={20} />
            </span>
            <b>{m.title}</b>
            {m.summary && <span>{m.summary}</span>}
          </button>
        ))}
        {lessons > 0 && (
          <button type="button" className="stu-mcard stu-mcard--btn stu-mcard--lessons" onClick={() => onPick('lessons')}>
            <span className="stu-mcard__icon">
              <Icon name="file" size={20} />
            </span>
            <b>הרעיונות שכתבתם בשיעורים</b>
            <span>{lessons === 1 ? 'רעיון אחד' : `${lessons} רעיונות`} מדפי העבודה, שעוד לא בבנק. מכניסים אותם לאותו בנק.</span>
          </button>
        )}
      </div>
    </div>
  )
}

// ---------- Step 2: one method ----------

type ToolProps = {
  method: MethodItem
  studio: StudioData
  inBank: Set<string>
  /** How many chosen ideas in the list are not in the bank yet (they are lost when the customer leaves the page). */
  unsaved: number
  onBack: () => void
  onCollect: (ideas: NewCandidate[]) => number
  onSaved: (res: BulkResult) => void
}

function MethodTool({ method, studio, inBank, unsaved, onBack, onCollect, onSaved }: ToolProps) {
  // The journal asks its own questions (the steps), so its exercise is the tool itself.
  const exercise = method.key !== 'weekly-journal' && method.steps.length > 0
  const how = (exercise || method.body) && (
    <div className="stu-method__how">
      {exercise && (
        <section>
          <h4>התרגיל</h4>
          <ol>
            {method.steps.map((s, i) => (
              <li key={i}>
                <b>{s.title}</b>
                {s.text && <span> {s.text}</span>}
              </li>
            ))}
          </ol>
        </section>
      )}
      {method.body && (
        <section className="stu-method__tip">
          <h4>
            <Icon name="compass" size={15} /> הכוונה
          </h4>
          <p>{method.body}</p>
        </section>
      )}
    </div>
  )
  const tool = (() => {
    switch (method.key) {
      case 'avatar-brainstorm':
        return <AvatarTool method={method} studio={studio} onCollect={onCollect} />
      case 'ten-in-ten':
        return <TenTool method={method} onCollect={onCollect} />
      case 'weekly-journal':
        return <JournalTool method={method} studio={studio} onCollect={onCollect} />
      case 'daily-capture':
        return <CaptureTool inBank={inBank} onSaved={onSaved} />
      case 'modeling':
        // The AI modeling page is the main way; the manual exercise (and its explanation) waits in "מתקדם".
        return <ModelTool method={method} studio={studio} onCollect={onCollect} unsaved={unsaved} how={how} />
      default:
        return <NoteTool method={method} studio={studio} onCollect={onCollect} />
    }
  })()
  return (
    <div className="stu-stack">
      <button type="button" className="stu-link stu-back" onClick={onBack}>
        <Icon name="chevronRight" size={15} /> כל השיטות
      </button>
      <header className="stu-method">
        <span className="stu-mcard__icon">
          <Icon name={METHOD_ICON[method.key] ?? 'bulb'} size={20} />
        </span>
        <div>
          <h3>{method.title}</h3>
          {method.summary && <p>{method.summary}</p>}
        </div>
      </header>
      {method.key !== 'modeling' && how}
      {tool}
    </div>
  )
}

/** The AI part of a tool: one button, the ideas go to the list, and its questions help to find more. */
function AiIdeas({ studio, method, label, ready, why, request, onCollect }: { studio: StudioData; method: MethodItem; label: string; ready: boolean; why: string; request: () => { note: string; sourceIds: string[] }; onCollect: ToolProps['onCollect'] }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [questions, setQuestions] = useState<string[]>([])
  const [got, setGot] = useState<number | null>(null)

  if (!studio.ai.works) {
    return (
      <p className="stu-ai__off">
        <Icon name="sparkles" size={15} /> הצעות ה-AI לא זמינות כרגע. כתבו את הרעיונות שלכם למטה.
      </p>
    )
  }

  async function ask() {
    setBusy(true)
    setError('')
    try {
      const out = await api<{ ideas: AiIdea[]; questions: string[] }>('/me/content/ai/ideas', { method: 'POST', body: { methodId: method.id, ...request() } })
      const added = onCollect(
        out.ideas.map((idea) => ({
          title: idea.title,
          why: idea.why,
          from: idea.source.text,
          source: { kind: 'ai', label: `${idea.source.label}${idea.source.text ? `: ${idea.source.text}` : ''}`.slice(0, 200) },
          fit: { trust: Boolean(idea.fit.trust), connect: Boolean(idea.fit.connect), share: Boolean(idea.fit.share) },
          fitWhy: { trust: idea.fit.trust, connect: idea.fit.connect, share: idea.fit.share },
        })),
      )
      setGot(added)
      setQuestions(out.questions)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="stu-ai">
      <div className="stu-ai__head">
        <button type="button" className="btn btn--sm btn--primary" onClick={() => void ask()} disabled={busy || !ready}>
          {busy ? <span className="spinner" aria-hidden /> : <Icon name="sparkles" size={15} />}
          {label}
        </button>
        {!ready && why && <span className="field__hint">{why}</span>}
      </div>
      <p className="field__hint">ה-AI עובד רק עם מה שכתבתם. ליד כל רעיון כתוב מאיפה הוא בא, וכל רעיון נכנס לרשימה רק אם תסמנו אותו.</p>
      {got !== null && <p className="stu-ideas__ok">{got ? `${got} רעיונות חדשים ברשימה.` : 'לא נמצאו רעיונות חדשים: אולי הם כבר בבנק. נסו מקור אחר.'}</p>}
      {questions.length > 0 && (
        <div className="stu-ai__ask">
          <h5>שאלות שיעזרו לכם למצוא עוד</h5>
          <ul>
            {questions.map((q, i) => (
              <li key={i}>{q}</li>
            ))}
          </ul>
        </div>
      )}
      {error && (
        <p className="field__error" role="alert">
          {error}
        </p>
      )}
    </div>
  )
}

/** One idea of the customer's own, into the list. */
function OwnIdea({ label = 'רעיון משלי', onAdd }: { label?: string; onAdd: (title: string) => void }) {
  const [text, setText] = useState('')
  function submit(e: FormEvent) {
    e.preventDefault()
    if (!text.trim()) return
    onAdd(text)
    setText('')
  }
  return (
    <form className="stu-own" onSubmit={submit}>
      <input className="input" value={text} maxLength={120} placeholder="משפט אחד: על מה הסרטון?" aria-label={label} onChange={(e) => setText(e.target.value)} />
      <button type="submit" className="btn btn--sm btn--ghost-light" disabled={!text.trim()}>
        <Icon name="plus" size={15} /> לרשימה
      </button>
    </form>
  )
}

function Block({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="stu-box">
      <h4 className="stu-box__title">{title}</h4>
      {children}
    </section>
  )
}

function AvatarTool({ method, studio, onCollect }: Pick<ToolProps, 'method' | 'studio' | 'onCollect'>) {
  const entries = studio.sources.entries.filter((e) => e.group === 'avatar')
  const [picked, setPicked] = useState<string | null>(null)
  const entry = entries.find((e) => e.id === picked) ?? null
  const cats = studio.sources.categories.avatar.filter((c) => entries.some((e) => e.category === c.key))
  const lesson = studio.sources.lessons.find((l) => l.group === 'avatar')
  const sourceLabel = entry ? `אווטאר · ${categoryLabel(studio, 'avatar', entry.category)}: ${entry.text}`.slice(0, 200) : 'אווטאר'

  return (
    <>
      <Block title="1. בוחרים פריט אחד מהאווטאר">
        {!studio.ai.readsWorks ? (
          <p className="stu-muted">כרגע הכלי לא קורא את דפי העבודה. פתחו את מסמך האווטאר, בחרו פריט אחד, וכתבו ממנו רעיונות למטה.</p>
        ) : entries.length === 0 ? (
          <p className="stu-muted">
            עוד אין לנו חומר מהאווטאר.{' '}
            {lesson?.chapterId ? <Link to={`/level/${lesson.chapterId}/task/${lesson.taskId}`}>מלאו את דף האווטאר</Link> : 'מלאו את דף האווטאר בשיעור'}, או כתבו רעיונות משלכם למטה.
          </p>
        ) : (
          <div className="stu-src__list stu-ideas__pick">
            {cats.map((c) => (
              <div key={c.key} className="stu-src__cat">
                <h5>{c.label}</h5>
                {entries
                  .filter((e) => e.category === c.key)
                  .map((e) => (
                    <button key={e.id} type="button" className={`stu-src__item${picked === e.id ? ' is-on' : ''}`} aria-pressed={picked === e.id} onClick={() => setPicked(picked === e.id ? null : e.id)}>
                      {e.text}
                    </button>
                  ))}
              </div>
            ))}
          </div>
        )}
      </Block>
      <Block title="2. שואלים עליו שאלות, וכל תשובה היא רעיון">
        {entry && (
          <p className="stu-ideas__quote">
            <Icon name="users" size={14} /> {entry.text}
          </p>
        )}
        <AiIdeas
          studio={studio}
          method={method}
          label="AI: רעיונות מהפריט הזה"
          ready={Boolean(entry)}
          why="בחרו קודם פריט אחד"
          request={() => ({ note: '', sourceIds: entry ? [entry.id] : [] })}
          onCollect={onCollect}
        />
        <OwnIdea onAdd={(title) => onCollect([{ title, source: { kind: 'avatar', label: sourceLabel }, from: entry?.text ?? '' }])} />
      </Block>
    </>
  )
}

function TenTool({ method, onCollect }: Pick<ToolProps, 'method' | 'onCollect'>) {
  const [rows, setRows] = useState<string[]>(() => Array(10).fill(''))
  const filled = rows.filter((r) => r.trim()).length
  function move() {
    onCollect(rows.filter((r) => r.trim()).map((title) => ({ title, source: { kind: 'method', label: method.title } })))
    setRows(Array(10).fill(''))
  }
  return (
    <Block title="10 דקות, 10 רעיונות, בלי לשפוט">
      <Timer minutes={10} />
      <ol className="stu-ten">
        {rows.map((r, i) => (
          <li key={i}>
            <input className="input" value={r} maxLength={120} aria-label={`רעיון ${i + 1}`} onChange={(e) => setRows((old) => old.map((x, j) => (j === i ? e.target.value : x)))} />
          </li>
        ))}
      </ol>
      <div className="stu-ai__btns">
        <button type="button" className="btn btn--sm btn--primary" onClick={move} disabled={!filled}>
          <Icon name="arrowLeft" size={15} /> {filled ? `העברת ${filled} לרשימה` : 'העברה לרשימה'}
        </button>
        <span className="field__hint">ברשימה בודקים כל רעיון בשלוש השאלות, ומשאירים את הטובים.</span>
      </div>
    </Block>
  )
}

/** A timer for the exercise: start, pause, start again. */
function Timer({ minutes }: { minutes: number }) {
  const [left, setLeft] = useState(minutes * 60)
  const [running, setRunning] = useState(false)
  const done = left === 0
  const ticking = running && !done
  useEffect(() => {
    if (!ticking) return
    const t = window.setInterval(() => setLeft((s) => Math.max(0, s - 1)), 1000)
    return () => window.clearInterval(t)
  }, [ticking])
  const time = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`
  return (
    <div className={`stu-timer${done ? ' is-done' : ticking ? ' is-on' : ''}`}>
      <span className="stu-timer__time" role="timer" aria-live={done ? 'polite' : 'off'}>
        {done ? 'הזמן נגמר' : time}
      </span>
      {!done && (
        <button type="button" className="btn btn--sm btn--ghost-light" onClick={() => setRunning(!running)}>
          <Icon name={running ? 'pause' : 'play'} size={15} /> {running ? 'עצירה' : left < minutes * 60 ? 'המשך' : 'התחלה'}
        </button>
      )}
      {left < minutes * 60 && (
        <button
          type="button"
          className="btn btn--sm btn--ghost"
          onClick={() => {
            setRunning(false)
            setLeft(minutes * 60)
          }}
        >
          <Icon name="refresh" size={15} /> מההתחלה
        </button>
      )}
    </div>
  )
}

const readJournal = (): Record<string, string> => {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(JOURNAL_KEY) ?? '{}')
    return value && typeof value === 'object' ? (value as Record<string, string>) : {}
  } catch {
    return {}
  }
}

function JournalTool({ method, studio, onCollect }: Pick<ToolProps, 'method' | 'studio' | 'onCollect'>) {
  // The answers stay on this device until the customer clears them: the journal is written over a week.
  const [answers, setAnswers] = useState<Record<string, string>>(readJournal)
  const questions = method.steps.length ? method.steps : [{ title: 'מה קרה השבוע בעסק?', text: '' }]
  useEffect(() => {
    localStorage.setItem(JOURNAL_KEY, JSON.stringify(answers))
  }, [answers])
  const note = questions
    .filter((q) => answers[q.title]?.trim())
    .map((q) => `${q.title}\n${answers[q.title].trim()}`)
    .join('\n\n')
  return (
    <>
      <Block title="השבוע שלי">
        {questions.map((q) => (
          <div key={q.title} className="field">
            <span className="field__label">{q.title}</span>
            {q.text && <span className="field__hint">{q.text}</span>}
            <LongText label={q.title} rows={2} maxLength={700} value={answers[q.title] ?? ''} onChange={(text) => setAnswers((old) => ({ ...old, [q.title]: text }))} />
          </div>
        ))}
        {note && (
          <button type="button" className="stu-link stu-ideas__clear" onClick={() => setAnswers({})}>
            ניקוי היומן לשבוע הבא
          </button>
        )}
      </Block>
      <Block title="מהיומן לרעיונות">
        <AiIdeas studio={studio} method={method} label="AI: רעיונות ממה שכתבתי" ready={Boolean(note)} why="כתבו קודם תשובה אחת לפחות" request={() => ({ note, sourceIds: [] })} onCollect={onCollect} />
        <OwnIdea onAdd={(title) => onCollect([{ title, source: { kind: 'method', label: method.title } }])} />
      </Block>
    </>
  )
}

function CaptureTool({ inBank, onSaved }: Pick<ToolProps, 'inBank' | 'onSaved'>) {
  // A passing idea goes straight into the bank: here speed matters more than checking.
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState<string[]>([])
  const [error, setError] = useState('')
  async function submit(e: FormEvent) {
    e.preventDefault()
    const title = text.trim()
    if (!title) return
    if (inBank.has(ideaKey(title))) {
      setError('הרעיון הזה כבר בבנק.')
      return
    }
    setBusy(true)
    setError('')
    try {
      const res = await api<BulkResult>('/me/content/ideas', { method: 'POST', body: { ideas: [{ title, source: { kind: 'own', label: 'נרשם במהלך היום' } }] } })
      if (res.items.length) {
        setSaved((old) => [title, ...old])
        setText('')
        onSaved(res)
      } else setError(res.full ? 'הבנק מלא: מחקו רעיונות ישנים כדי להוסיף.' : 'הרעיון הזה כבר בבנק.')
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Block title="רושמים עכשיו, מפתחים אחר כך">
      <form className="stu-own" onSubmit={(e) => void submit(e)}>
        <input className="input" value={text} maxLength={120} placeholder="מה עלה לכם עכשיו?" aria-label="רעיון שעלה עכשיו" onChange={(e) => setText(e.target.value)} />
        <button type="submit" className="btn btn--sm btn--primary" disabled={busy || !text.trim()}>
          {busy ? <span className="spinner" aria-hidden /> : <Icon name="check" size={15} />} שמירה בבנק
        </button>
      </form>
      <p className="field__hint">הרעיון נשמר מיד בבנק, בשלב ״רעיון״. את שלוש השאלות עונים כשפותחים אותו.</p>
      {error && <p className="field__error">{error}</p>}
      {saved.length > 0 && (
        <ul className="stu-ideas__saved">
          {saved.map((s, i) => (
            <li key={i}>
              <Icon name="check" size={14} /> {s}
            </li>
          ))}
        </ul>
      )}
    </Block>
  )
}

/** "מידול תוכן": the main way is the AI modeling page (a video file or its text); breaking a video down by hand is in "מתקדם". */
function ModelTool({ method, studio, onCollect, unsaved, how }: Pick<ToolProps, 'method' | 'studio' | 'onCollect' | 'unsaved'> & { how: ReactNode }) {
  const [video, setVideo] = useState({ what: '', hook: '', shape: '', why: '' })
  const set = (key: keyof typeof video) => (text: string) => setVideo((v) => ({ ...v, [key]: text }))
  const note = [
    video.what && `The video that worked: ${video.what}`,
    video.hook && `Its hook: ${video.hook}`,
    video.shape && `Its structure: ${video.shape}`,
    video.why && `Why it worked (the participant's view): ${video.why}`,
  ]
    .filter(Boolean)
    .join('\n')
  const label = `מידול: ${video.what.trim() || 'סרטון שעבד'}`.slice(0, 200)
  return (
    <>
      <section className="stu-model" aria-labelledby="stu-model-title">
        <span className="stu-model__icon" aria-hidden>
          <Icon name="video" size={24} />
        </span>
        <h4 id="stu-model-title">מצאתם סרטון שאתם רוצים למדל?</h4>
        <p>העלו את הסרטון, או הדביקו את מה שנאמר בו. אנחנו ננתח את התסריט, ההוק, המבנה, הצילום והעריכה, ונבנה לכם גרסה אישית שמתאימה לעסק ולקהל היעד שלכם.</p>
        <ul className="stu-model__ways" aria-label="מה אפשר להביא">
          <li>
            <Icon name="upload" size={15} /> קובץ וידאו (עד 3 דקות)
          </li>
          <li>
            <Icon name="file" size={15} /> או התמלול של הסרטון
          </li>
        </ul>
        <Link className="btn btn--game btn--lg stu-model__go" to="/business/content/modeling">
          <Icon name="sparkles" size={18} /> מתחילים מידול עם AI
        </Link>
        <Link className="stu-link stu-model__alt" to="/business/content/modeling?mode=text">
          יש לי רק את הטקסט של הסרטון
        </Link>
        <p className="stu-model__note">
          <Icon name="alert" size={14} /> קישור מאינסטגרם או מטיקטוק עוד לא נקרא ישירות. שמרו את הסרטון לטלפון והעלו אותו, או הדביקו את הטקסט שלו.
        </p>
        {unsaved > 0 && (
          <p className="field__hint stu-warn" role="status">
            {unsaved === 1 ? 'רעיון אחד שסימנתם עוד לא בבנק' : `${unsaved} רעיונות שסימנתם עוד לא בבנק`}. הוסיפו אותם לבנק לפני שעוברים לעמוד המידול.
          </p>
        )}
      </section>

      <details className="stu-adv">
        <summary>
          <Icon name="chevronDown" size={16} /> מתקדם: לפרק בעצמי
        </summary>
        <div className="stu-adv__body">
          <p className="stu-muted">בלי לנתח את הסרטון עם AI: כותבים מה ראיתם בו, ומקבלים רעיונות על אותו עיקרון.</p>
          {how}
          <Block title="מפרקים את הסרטון">
            <label className="field">
              <span className="field__label">איזה סרטון?</span>
              <input className="input" value={video.what} maxLength={200} placeholder="קישור, או תיאור קצר: מי, על מה" onChange={(e) => set('what')(e.target.value)} />
            </label>
            <label className="field">
              <span className="field__label">מה ההוק? (המשפט או התמונה של השנייה הראשונה)</span>
              <input className="input" value={video.hook} maxLength={300} onChange={(e) => set('hook')(e.target.value)} />
            </label>
            <div className="field">
              <span className="field__label">מה המבנה?</span>
              <LongText label="מה המבנה?" rows={2} maxLength={800} value={video.shape} placeholder="למשל: בעיה, טעות נפוצה, 3 טיפים, הזמנה לתגובה" onChange={set('shape')} />
            </div>
            <div className="field">
              <span className="field__label">למה זה עבד? למה אנשים שמרו או שיתפו?</span>
              <LongText label="למה זה עבד?" rows={2} maxLength={800} value={video.why} onChange={set('why')} />
            </div>
          </Block>
          <Block title="אותו עיקרון, הסיפור שלכם">
            <AiIdeas
              studio={studio}
              method={method}
              label="AI: רעיונות שלי על אותו עיקרון"
              ready={Boolean(video.why.trim() || video.shape.trim())}
              why="כתבו קודם את המבנה, או למה זה עבד"
              request={() => ({ note, sourceIds: [] })}
              onCollect={onCollect}
            />
            <OwnIdea onAdd={(title) => onCollect([{ title, source: { kind: 'model', label } }])} />
          </Block>
        </div>
      </details>
    </>
  )
}

/** A method that the team added: its texts, a note, and the AI. */
function NoteTool({ method, studio, onCollect }: Pick<ToolProps, 'method' | 'studio' | 'onCollect'>) {
  const [note, setNote] = useState('')
  return (
    <Block title="התרגיל שלי">
      <LongText label="מה כתבתי בתרגיל" rows={3} maxLength={3000} value={note} onChange={setNote} placeholder="כתבו כאן את התשובות לתרגיל" />
      <AiIdeas studio={studio} method={method} label="AI: רעיונות ממה שכתבתי" ready={Boolean(note.trim())} why="כתבו קודם כמה מילים" request={() => ({ note, sourceIds: [] })} onCollect={onCollect} />
      <OwnIdea onAdd={(title) => onCollect([{ title, source: { kind: 'method', label: method.title } }])} />
    </Block>
  )
}

function LessonIdeas({ studio, inBank, onBack, onCollect }: { studio: StudioData; inBank: Set<string>; onBack: () => void; onCollect: ToolProps['onCollect'] }) {
  const ideas = studio.lessonIdeas.filter((i) => !inBank.has(ideaKey(i.text)))
  const [off, setOff] = useState<Set<number>>(new Set())
  const chosen = ideas.filter((_, i) => !off.has(i))
  return (
    <div className="stu-stack">
      <button type="button" className="stu-link stu-back" onClick={onBack}>
        <Icon name="chevronRight" size={15} /> כל השיטות
      </button>
      <header className="stu-method">
        <span className="stu-mcard__icon">
          <Icon name="file" size={20} />
        </span>
        <div>
          <h3>הרעיונות שכתבתם בשיעורים</h3>
          <p>רעיונות מדפי העבודה שעוד לא בבנק. סמנו מה להעביר, ובדקו כל רעיון בשלוש השאלות.</p>
        </div>
      </header>
      {ideas.length === 0 ? (
        <p className="stu-muted">כל הרעיונות מהשיעורים כבר בבנק.</p>
      ) : (
        <>
          <ul className="stu-ideas__lessons">
            {ideas.map((idea, i) => (
              <li key={i}>
                <label>
                  <input type="checkbox" checked={!off.has(i)} onChange={() => setOff((old) => (old.has(i) ? new Set([...old].filter((x) => x !== i)) : new Set([...old, i])))} />
                  <span>
                    {idea.text}
                    <small>{idea.from}</small>
                  </span>
                </label>
              </li>
            ))}
          </ul>
          <div className="stu-ai__btns">
            <button type="button" className="btn btn--sm btn--primary" disabled={!chosen.length} onClick={() => onCollect(chosen.slice(0, MAX_BATCH).map((idea) => ({ title: idea.text, source: { kind: 'lesson', label: idea.from.slice(0, 200) } })))}>
              <Icon name="arrowLeft" size={15} /> העברת {chosen.length > MAX_BATCH ? MAX_BATCH : chosen.length} לרשימה
            </button>
            {chosen.length > MAX_BATCH && <span className="field__hint">עד {MAX_BATCH} בכל פעם.</span>}
          </div>
        </>
      )}
    </div>
  )
}

// ---------- The list ----------

const FIT_NEXT = (v: boolean | null): boolean | null => (v === null ? true : v ? false : null)

function CandidateRow({ idea, inBank, onEdit, onRemove }: { idea: Candidate; inBank: boolean; onEdit: (change: Partial<Candidate>) => void; onRemove: () => void }) {
  const noes = Object.values(idea.fit).filter((v) => v === false).length
  return (
    <li className={`stu-cand${idea.on && !inBank ? ' is-on' : ''}`}>
      <div className="stu-cand__top">
        <input type="checkbox" checked={idea.on && !inBank} disabled={inBank} aria-label="להוסיף לבנק" onChange={(e) => onEdit({ on: e.target.checked })} />
        <textarea className="input stu-cand__title" rows={2} value={idea.title} maxLength={120} aria-label="הרעיון" onChange={(e) => onEdit({ title: e.target.value.replace(/\s*\n\s*/g, ' ') })} />
        <button type="button" className="icon-btn" aria-label="הסרה מהרשימה" onClick={onRemove}>
          <Icon name="x" size={16} />
        </button>
      </div>
      <p className="stu-cand__src">
        <span className="stu-src__tag">{SOURCE_LABEL[idea.source.kind]}</span> {idea.source.kind === 'ai' ? idea.source.label : idea.source.label !== SOURCE_LABEL[idea.source.kind] && idea.source.label}
      </p>
      {idea.why && <p className="stu-cand__why">{idea.why}</p>}
      {inBank ? (
        <p className="stu-cand__dup">
          <Icon name="check" size={14} /> כבר בבנק
        </p>
      ) : (
        <div className="stu-cand__fit" role="group" aria-label="שלוש השאלות">
          {FIT_QUESTIONS.map((q) => {
            const v = idea.fit[q.key]
            return (
              <button
                key={q.key}
                type="button"
                className={`stu-chip${v === true ? ' is-yes' : v === false ? ' is-no' : ''}`}
                title={idea.fitWhy[q.key] || q.label}
                aria-label={`${q.label} ${v === true ? 'כן' : v === false ? 'לא' : 'לא עניתי'}`}
                onClick={() => onEdit({ fit: { ...idea.fit, [q.key]: FIT_NEXT(v) } })}
              >
                {v === true ? <Icon name="check" size={13} /> : v === false ? <Icon name="x" size={13} /> : null}
                {q.short}
              </button>
            )
          })}
          {noes >= 2 && <span className="stu-warn">כדאי לחדד</span>}
        </div>
      )}
    </li>
  )
}
