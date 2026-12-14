import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router'
import { Icon } from '../../../../components/Icon'
import { api, errorMessage } from '../../../../lib/api'
import { GOAL_LABEL } from '../../../../lib/studio'
import type { ContentGoal, ContentItem } from '../../../../lib/types'
import './starterBank.css'

// The first idea bank (Yarin's 12/10 list, item 9). When the avatar is approved, the system builds 30-40 ideas from
// the customer's own material and puts them in the idea bank. This panel says where the bank stands, shows each idea
// with its source, main message, video type and goal, and sends an idea straight to script writing.
// "רענון רעיונות" only adds ideas; it never changes or removes one.

type Lesson = { taskId: string; chapterId: string; title: string }
type StarterView = {
  state: 'waiting' | 'offer' | 'working' | 'ready' | 'failed'
  doing: 'build' | 'refresh'
  avatar: { approved: boolean; filled: number; lesson: Lesson | null }
  ai: boolean
  builtAt: string | null
  way: 'ai' | 'rules' | ''
  added: number
  refreshedAt: string | null
  refreshAdded: number
  error: string
  seen: boolean
  videoTypes: Record<string, string>
  target: { min: number; max: number }
}

const POLL = 3000
const CLOSED_KEY = 'cnt-starter-closed'
/** How many ideas show before "show all" (one or two rows on a computer; a short list on a phone). */
const SHOWN = { wide: 6, phone: 4 }

/** "אווטאר · כאבים: the customer's words" -> the label and the words. */
function sourceOf(label: string): { tag: string; quote: string } {
  const i = label.indexOf(': ')
  return i > 0 ? { tag: label.slice(0, i), quote: label.slice(i + 2) } : { tag: label, quote: '' }
}

const countText = (n: number) => (n === 1 ? 'רעיון אחד' : `${n} רעיונות`)

export function StarterBank({
  items,
  phone,
  full,
  onReload,
  onOpen,
  onWrite,
}: {
  items: ContentItem[]
  phone: boolean
  /** The idea bank is full: nothing can be added. */
  full: boolean
  /** The bank changed on the server (a build or a refresh ended): read the content again. */
  onReload: () => Promise<unknown>
  onOpen: (item: ContentItem) => void
  /** The idea moves to the scripts and opens on the script. */
  onWrite: (item: ContentItem) => void
}) {
  const [view, setView] = useState<StarterView | null>(null)
  const [error, setError] = useState('')
  const [asking, setAsking] = useState(false)
  const [closed, setClosed] = useState(() => localStorage.getItem(CLOSED_KEY) === '1')
  const [all, setAll] = useState(false)
  const [goal, setGoal] = useState<ContentGoal>('')
  /** What the last run of this visit did, to say it once it ends. */
  const [ended, setEnded] = useState<'build' | 'refresh' | null>(null)
  const reload = useRef(onReload)
  useEffect(() => {
    reload.current = onReload
  })

  useEffect(() => {
    let off = false
    api<StarterView>('/me/content/starter?auto=1')
      .then((v) => !off && setView(v))
      .catch(() => undefined)
    return () => {
      off = true
    }
  }, [])

  // While a run is on, ask again every few seconds; when it ends, read the bank again.
  const working = view?.state === 'working'
  const doing = view?.doing
  useEffect(() => {
    if (!working) return
    let off = false
    let timer = 0
    const ask = () => {
      timer = window.setTimeout(async () => {
        try {
          const next = await api<StarterView>('/me/content/starter')
          if (off) return
          if (next.state !== 'working') {
            await reload.current().catch(() => undefined)
            if (off) return
            setEnded(doing ?? 'build')
            setView(next)
            return
          }
        } catch {
          // The next try comes by itself.
        }
        if (!off) ask()
      }, POLL)
    }
    ask()
    return () => {
      off = true
      window.clearTimeout(timer)
    }
  }, [working, doing])

  const starter = items.filter((i) => i.batch === 'starter')
  const waiting = starter.filter((i) => i.stage === 'idea')
  const open = view?.state === 'ready' && !closed

  // The "new" mark goes away once the customer saw the open list.
  const unseen = view?.state === 'ready' && !view.seen
  useEffect(() => {
    if (!open || !unseen) return
    void api('/me/content/starter/seen', { method: 'POST' }).catch(() => undefined)
  }, [open, unseen])

  if (!view) return null
  // Nothing to say yet: the avatar is empty (the strip of ready ideas below already asks for it).
  if (view.state === 'waiting' && view.avatar.filled === 0) return null

  async function ask(path: 'build' | 'refresh') {
    setAsking(true)
    setError('')
    setEnded(null)
    try {
      setView(await api<StarterView>(`/me/content/starter/${path}`, { method: 'POST' }))
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setAsking(false)
    }
  }
  const fold = () => {
    localStorage.setItem(CLOSED_KEY, closed ? '0' : '1')
    setClosed(!closed)
  }

  const lesson = view.avatar.lesson
  const lessonLink = lesson?.chapterId ? `/level/${lesson.chapterId}/task/${lesson.taskId}` : null

  if (view.state !== 'ready') {
    const refresh = view.state === 'working' && view.doing === 'refresh'
    return (
      <section className={`panel stb stb--${view.state}`} aria-labelledby="stb-title">
        <span className="stb__icon" aria-hidden>
          {view.state === 'working' ? <span className="spinner" /> : <Icon name={view.state === 'failed' ? 'alert' : 'bulb'} size={22} />}
        </span>
        <div className="stb__text">
          <b id="stb-title">
            {view.state === 'working'
              ? refresh
                ? 'מוסיפים רעיונות חדשים לבנק שלכם'
                : 'בונים לכם את בנק הרעיונות הראשוני'
              : view.state === 'offer'
                ? `האווטאר שלכם מאושר. רוצים בנק ראשוני של ${view.target.min}–${view.target.max} רעיונות?`
                : view.state === 'failed'
                  ? 'בנק הרעיונות הראשוני עוד לא נבנה'
                  : 'בנק הרעיונות הראשוני שלכם בדרך'}
          </b>
          <p>
            {view.state === 'working'
              ? 'זה לוקח עד דקה. אפשר להמשיך לעבוד בינתיים, והרעיונות יופיעו כאן לבד.'
              : view.state === 'offer'
                ? 'נבנה אותם מהאווטאר, מ״מי אני״ ומההצעה שלכם, ונוסיף אותם לרעיונות שכבר יש לכם. לא נשנה ולא נמחק שום דבר.'
                : view.state === 'failed'
                  ? view.error || 'לא הצלחנו לבנות את הבנק כרגע.'
                  : `כשהאווטאר שלכם יאושר, נבנה לכם כאן ${view.target.min}–${view.target.max} רעיונות לתוכן מהחומר שכתבתם. לכל רעיון יהיו מקור, מסר מרכזי, סוג סרטון ומטרה.`}
          </p>
          {error && <p className="field__error">{error}</p>}
        </div>
        {(view.state === 'offer' || view.state === 'failed') && (
          <button type="button" className="btn btn--game stb__go" onClick={() => void ask('build')} disabled={asking || full}>
            <Icon name="sparkles" size={16} />
            {view.state === 'failed' ? 'ניסיון נוסף' : 'בניית הבנק'}
          </button>
        )}
        {view.state === 'waiting' && lessonLink && (
          <Link className="btn btn--sm btn--ghost-light stb__go" to={lessonLink}>
            <Icon name="file" size={14} />
            לדף האווטאר
          </Link>
        )}
      </section>
    )
  }

  // ---------- The bank is ready ----------
  const goals = (Object.keys(GOAL_LABEL) as Exclude<ContentGoal, ''>[]).filter((g) => waiting.some((i) => i.goal === g))
  const list = goal ? waiting.filter((i) => i.goal === goal) : waiting
  const max = phone ? SHOWN.phone : SHOWN.wide
  const shown = all ? list : list.slice(0, max)
  const moved = starter.length - waiting.length
  const note =
    ended === 'refresh'
      ? view.error || (view.refreshAdded > 0 ? `נוספו ${countText(view.refreshAdded)} לראש הבנק.` : 'לא מצאנו רעיונות חדשים בחומר שלכם כרגע.')
      : ended === 'build'
        ? `הבנק מוכן: ${countText(view.added)} מהחומר שלכם.`
        : ''

  return (
    <section className="panel stb stb--ready" aria-labelledby="stb-title">
      <header className="stb__head">
        <button type="button" className="stb__fold" onClick={fold} aria-expanded={!closed}>
          <Icon name="bulb" size={20} />
          <span>
            <b id="stb-title">
              הבנק הראשוני שלכם
              {unseen && <span className="stb__new">חדש</span>}
            </b>
            <small>
              {waiting.length ? `${countText(waiting.length)} ${waiting.length === 1 ? 'מחכה' : 'מחכים'} לתסריט` : 'כל הרעיונות כבר בעבודה'}
              {moved > 0 && waiting.length > 0 ? ` · ${moved} כבר בעבודה` : ''}
            </small>
          </span>
          <span className={`stb__chev${closed ? '' : ' is-open'}`} aria-hidden>
            ‹
          </span>
        </button>
        {!closed && (
          <button type="button" className="btn btn--sm btn--ghost-light" onClick={() => void ask('refresh')} disabled={asking || full} title="מוסיף רעיונות חדשים בלבד. הרעיונות שלכם נשארים כמו שהם.">
            <Icon name="refresh" size={14} />
            רענון רעיונות
          </button>
        )}
      </header>

      {!closed && (
        <>
          <p className="stb__lead">
            בנינו את הרעיונות מהאווטאר, מ״מי אני״ ומההצעה שלכם. לכל רעיון יש מקור, מסר מרכזי{view.way === 'ai' ? ', סוג סרטון' : ''} ומטרה. בחרו רעיון ועברו ישר לכתיבת התסריט.
          </p>
          {view.way === 'rules' && (
            <p className="stb__note">
              <Icon name="alert" size={15} />
              <span>הרעיונות האלה נבנו מתבניות קבועות סביב המילים שכתבתם באווטאר. ערכו את הכותרת כך שתישמע כמוכם.</span>
            </p>
          )}
          {(note || error) && (
            <p className={error || (ended === 'refresh' && view.error) ? 'field__error' : 'stb__done'} role="status">
              {error || note}
            </p>
          )}

          {goals.length > 1 && (
            <div className="stb__filters" role="group" aria-label="סינון לפי מטרה">
              <button type="button" className={`stb__chip${goal === '' ? ' is-on' : ''}`} aria-pressed={goal === ''} onClick={() => setGoal('')}>
                הכול <i>{waiting.length}</i>
              </button>
              {goals.map((g) => (
                <button key={g} type="button" className={`stb__chip${goal === g ? ' is-on' : ''}`} aria-pressed={goal === g} onClick={() => setGoal(g)}>
                  {GOAL_LABEL[g]} <i>{waiting.filter((i) => i.goal === g).length}</i>
                </button>
              ))}
            </div>
          )}

          {waiting.length === 0 ? (
            <p className="stb__empty">העברתם את כל רעיונות הבנק הראשוני לעבודה. ״רענון רעיונות״ מוסיף רעיונות חדשים מהחומר שלכם.</p>
          ) : (
            <ul className="stb__list">
              {shown.map((item) => {
                const src = sourceOf(item.source.label)
                const type = item.videoTypeId ? view.videoTypes[item.videoTypeId] : ''
                return (
                  <li key={item.id} className="stb__card">
                    <span className="stb__src">
                      <span className="stb__tag">
                        <Icon name={item.source.kind === 'me' ? 'heart' : item.source.kind === 'avatar' ? 'users' : 'briefcase'} size={13} />
                        {src.tag}
                      </span>
                      {src.quote && <q className="stb__quote">{src.quote}</q>}
                    </span>
                    <b className="stb__title">{item.title}</b>
                    {item.message && (
                      <p className="stb__msg">
                        <span>המסר</span>
                        {item.message}
                      </p>
                    )}
                    <span className="stb__marks">
                      {type && (
                        <span className="stb__mark stb__mark--type">
                          <Icon name="video" size={12} />
                          {type}
                        </span>
                      )}
                      {item.goal && (
                        <span className="stb__mark">
                          <Icon name="target" size={12} />
                          {GOAL_LABEL[item.goal]}
                        </span>
                      )}
                    </span>
                    <div className="stb__acts">
                      <button type="button" className="btn btn--sm btn--game" onClick={() => onWrite(item)}>
                        <Icon name="edit" size={14} />
                        לכתיבת תסריט
                      </button>
                      <button type="button" className="btn btn--sm btn--ghost-light" onClick={() => onOpen(item)}>
                        פתיחת הרעיון
                      </button>
                    </div>
                  </li>
                )
              })}
            </ul>
          )}
          {list.length > max && (
            <button type="button" className="stb__all" onClick={() => setAll(!all)}>
              {all ? 'הצגת פחות רעיונות' : `הצגת כל ${list.length} הרעיונות`}
            </button>
          )}
        </>
      )}
    </section>
  )
}
