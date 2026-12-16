import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { api, errorMessage } from '../../lib/api'
import { sendOnEnter } from '../../lib/fields'
import { AutoTextarea } from '../AutoTextarea'
import { Icon } from '../Icon'
import { HelpGaps } from './HelpGaps'
import { HelpMarkdown, type HelpSide } from './HelpMarkdown'
import './help.css'

// The help assistant: a tab on the side of every screen ("עזרה"), for customers and for the team.
// It answers "how do I…" questions step by step from the portal manual (server/manual/manual.md), names the
// screens and buttons, and opens the right screen. The manual itself is one tab away, with its own search.
// For the team there is a third tab: questions the manual did not answer, so the manual grows from real questions.

type Source = { id: string; title: string; route: string | null }
type Turn =
  | { role: 'user'; text: string }
  | { role: 'assistant'; text: string; id?: string; sources: Source[]; found: boolean; ai: boolean; helpful?: boolean | null; error?: boolean }
type Section = { id: string; part: HelpSide; title: string; route: string | null; body: string; fromTeam: boolean }
type Tab = 'ask' | 'manual' | 'gaps'

const base = (side: HelpSide) => (side === 'admin' ? '/admin/help' : '/me/help')
const STORE = (side: HelpSide) => `yp:help:${side}`

// Example questions by screen: the first match by path prefix wins.
const EXAMPLES: Record<HelpSide, [string, string[]][]> = {
  customer: [
    ['/business/crm', ['איך מוסיפים ליד חדש?', 'איך מחשבים יעד מכירות שבועי?', 'איך רושמים תשלום על עסקה?']],
    ['/business/money', ['איך ממלאים את טבלת הכספים?', 'אפשר להדביק טבלה מגוגל שיטס?', 'איך משווים בין שני חודשים?']],
    ['/business/content', ['איך מוסיפים רעיון לתוכן?', 'איפה בנק ההוקים?', 'איך רושמים תוצאות של פוסט?']],
    ['/business/boosts', ['איך רושמים בוסט?', 'מה זה עלות לעוקב?']],
    ['/business', ['איך מעדכנים את המספרים של החודש?', 'מה זה המשפך?']],
    ['/coach', ['איך מתרגלים שיחת מכירה?', 'איך מנתחים DM אמיתי?', 'מה עושים כשמגיעים למכסה?']],
    ['/learning', ['איך מגישים דף עבודה?', 'למה השלב הבא נעול?', 'מה עושים עם הערה "חובה לתקן"?']],
    ['/level', ['איך מגישים דף עבודה?', 'מה עושים כשהבוחן מבקש תיקון?', 'איך מבקשים שירין יסתכל?']],
    ['/focus', ['איך מגישים משימת המשך?', 'מה זה משימת חובה?']],
    ['/coaching', ['איך מוסיפים את הפגישה ליומן?', 'איפה סיכום הפגישה האחרונה?']],
    ['/community', ['איך כותבים בקהילה?', 'איך מצטרפים לאתגר?']],
    ['/rewards', ['איך מזמינים חבר?', 'איך פותחים פרס?']],
    ['/character', ['איך מחליפים תמונה?', 'איך מכבים הודעות בוואטסאפ?']],
    ['', ['מה עושים קודם בפורטל?', 'איך מגישים עבודה?', 'שכחתי את הסיסמה, מה עושים?']],
  ],
  admin: [
    ['/admin/customers/', ['איך כותבים סיכום פגישה עם AI?', 'איך פותחים ללקוח את השלב הבא?', 'איך שולחים ללקוח סיסמה חדשה?']],
    ['/admin/customers', ['איך יוצרים לקוח חדש?', 'איך שולחים ללקוח סיסמה זמנית חדשה?', 'איך צופים בפורטל כמו הלקוח?']],
    ['/admin/works', ['איך בודקים עבודה ומחזירים לתיקון?', 'מה זה טיוטה בסגנון ירין?']],
    ['/admin/calendar', ['איך קובעים פגישה?', 'איך מחברים את היומן לגוגל?', 'איך מזיזים פגישה?']],
    ['/admin/adi', ['איך בודקים מה עדי תענה?', 'איך מלמדים את עדי כלל חדש?', 'איך משהים את עדי ללקוח אחד?']],
    ['/admin/plans', ['איך מעלים סרטון למשימה?', 'איך יוצרים חידון עם AI?', 'איך מחברים מסמך גוגל דוקס למשימה?']],
    ['/admin/brain', ['איך מוסיפים ידע למאמנים?', 'למה הלקוחות עוד לא רואים את הידע החדש?']],
    ['/admin/whatsapp', ['איך שולחים הודעת בדיקה?', 'מתי עדי לא שולחת הודעות?']],
    ['/admin/privacy', ['מה ההבדל בין ניסיון לאישור אנושי?', 'איך עוצרים סוג הודעה?']],
    ['', ['מה דורש אותי היום?', 'איך שולחים הודעה לכל המשתתפים?', 'איך יוצרים לקוח חדש?']],
  ],
}

function examplesFor(side: HelpSide, path: string): string[] {
  return EXAMPLES[side].find(([prefix]) => path.startsWith(prefix))?.[1] ?? []
}

// ---------- The button and the drawer ----------

export function HelpFab({ side }: { side: HelpSide }) {
  const [open, setOpen] = useState(false)
  const [tab, setTab] = useState<Tab>('ask')
  const [openSection, setOpenSection] = useState<string | null>(null)
  const location = useLocation()
  const panelRef = useRef<HTMLDivElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)

  // Other parts of the portal can open the help on a question: window.dispatchEvent(new CustomEvent('yp:help', { detail: 'שאלה' })).
  const [pending, setPending] = useState<string | null>(null)
  useEffect(() => {
    const onHelp = (e: Event) => {
      const detail = (e as CustomEvent<unknown>).detail
      setOpen(true)
      setTab('ask')
      if (typeof detail === 'string' && detail.trim()) setPending(detail)
    }
    window.addEventListener('yp:help', onHelp)
    return () => window.removeEventListener('yp:help', onHelp)
  }, [])

  useEffect(() => {
    if (!open) return
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false)
        buttonRef.current?.focus()
      }
    }
    window.addEventListener('keydown', onKey)
    panelRef.current?.focus()
    return () => window.removeEventListener('keydown', onKey)
  }, [open])

  const showSection = useCallback((id: string) => {
    setOpenSection(id)
    setTab('manual')
  }, [])

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        className={`help-tab${open ? ' is-open' : ''}`}
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-controls="help-panel"
        title="עזרה: שאלו איך עושים כל דבר בפורטל"
      >
        <span className="help-tab__q" aria-hidden="true">
          ?
        </span>
        <span className="help-tab__label">עזרה</span>
      </button>

      {open && <div className="help-scrim" onClick={() => setOpen(false)} aria-hidden="true" />}
      <div
        id="help-panel"
        ref={panelRef}
        className={`help-panel${open ? ' is-open' : ''}`}
        role="dialog"
        aria-modal="false"
        aria-label="עזרה"
        tabIndex={-1}
        hidden={!open}
      >
        <header className="help-panel__head">
          <div className="help-panel__title">
            <span className="help-panel__badge" aria-hidden="true">
              ?
            </span>
            <div>
              <strong>עזרה</strong>
              <span>{side === 'admin' ? 'איך עושים כל דבר בפאנל ובפורטל' : 'איך עושים כל דבר בפורטל'}</span>
            </div>
          </div>
          {side === 'customer' && (
            <button
              type="button"
              className="help-tour-btn"
              onClick={() => {
                setOpen(false)
                // The portal tour (components/guide/PortalTour.tsx) listens to this event.
                window.dispatchEvent(new CustomEvent('yp:tour'))
              }}
            >
              <Icon name="compass" size={15} /> סיור בפורטל
            </button>
          )}
          <button type="button" className="help-icon-btn" onClick={() => setOpen(false)} aria-label="סגירה">
            <Icon name="x" size={18} />
          </button>
        </header>
        <nav className="help-tabs" role="tablist">
          <button type="button" role="tab" aria-selected={tab === 'ask'} className={tab === 'ask' ? 'is-on' : ''} onClick={() => setTab('ask')}>
            <Icon name="chat" size={15} /> שאלה
          </button>
          <button type="button" role="tab" aria-selected={tab === 'manual'} className={tab === 'manual' ? 'is-on' : ''} onClick={() => setTab('manual')}>
            <Icon name="list" size={15} /> המדריך
          </button>
          {side === 'admin' && (
            <button type="button" role="tab" aria-selected={tab === 'gaps'} className={tab === 'gaps' ? 'is-on' : ''} onClick={() => setTab('gaps')}>
              <Icon name="bulb" size={15} /> שאלות בלי תשובה
            </button>
          )}
        </nav>
        <div className="help-panel__body">
          {open && tab === 'ask' && (
            <HelpChat side={side} path={location.pathname} onSection={showSection} onNavigate={() => setOpen(false)} pending={pending} onPendingDone={() => setPending(null)} />
          )}
          {open && tab === 'manual' && (
            <HelpManual side={side} openId={openSection} onOpen={setOpenSection} onNavigate={() => setOpen(false)} path={location.pathname} />
          )}
          {open && tab === 'gaps' && side === 'admin' && <HelpGaps />}
        </div>
      </div>
    </>
  )
}

// ---------- The chat ----------

function loadTurns(side: HelpSide): Turn[] {
  try {
    const raw = sessionStorage.getItem(STORE(side))
    const turns = raw ? (JSON.parse(raw) as Turn[]) : []
    return Array.isArray(turns) ? turns.slice(-20) : []
  } catch {
    return []
  }
}

function HelpChat(props: { side: HelpSide; path: string; onSection: (id: string) => void; onNavigate: () => void; pending: string | null; onPendingDone: () => void }) {
  const { side, path, onSection, onNavigate, pending, onPendingDone } = props
  const [turns, setTurns] = useState<Turn[]>(() => loadTurns(side))
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const listRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const navigate = useNavigate()

  useEffect(() => {
    try {
      sessionStorage.setItem(STORE(side), JSON.stringify(turns.slice(-20)))
    } catch {
      // Storage full or blocked: the chat still works in this page.
    }
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: 'smooth' })
  }, [turns, side])

  useEffect(() => {
    inputRef.current?.focus()
  }, [])

  const ask = useCallback(
    async (question: string) => {
      const q = question.trim()
      if (q.length < 2 || busy) return
      const history = turns.filter((t) => !('error' in t && t.error)).map((t) => ({ role: t.role, text: t.text }))
      setTurns((list) => [...list, { role: 'user', text: q }])
      setDraft('')
      setBusy(true)
      try {
        const res = await api<{ id: string; answer: string; sources: Source[]; found: boolean; ai: boolean }>(`${base(side)}/ask`, {
          body: { question: q, history: history.slice(-6), path },
        })
        setTurns((list) => [...list, { role: 'assistant', text: res.answer, id: res.id, sources: res.sources, found: res.found, ai: res.ai, helpful: null }])
      } catch (err) {
        setTurns((list) => [...list, { role: 'assistant', text: errorMessage(err), sources: [], found: false, ai: false, error: true }])
      } finally {
        setBusy(false)
      }
    },
    [busy, turns, side, path],
  )

  useEffect(() => {
    if (pending) {
      onPendingDone()
      void ask(pending)
    }
  }, [pending, ask, onPendingDone])

  const rate = async (index: number, helpful: boolean) => {
    const turn = turns[index]
    if (!turn || turn.role !== 'assistant' || !turn.id) return
    setTurns((list) => list.map((t, i) => (i === index && t.role === 'assistant' ? { ...t, helpful } : t)))
    try {
      await api(`${base(side)}/${turn.id}/feedback`, { body: { helpful } })
    } catch {
      // The thanks stays: feedback is not worth an error message.
    }
  }

  const submit = (e: FormEvent) => {
    e.preventDefault()
    void ask(draft)
  }

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => sendOnEnter(e, () => !busy && draft.trim().length >= 2 && void ask(draft))

  const go = (route: string) => {
    onNavigate()
    navigate(route)
  }

  const examples = examplesFor(side, path)

  return (
    <div className="help-chat">
      <div className="help-chat__list" ref={listRef} aria-live="polite">
        {turns.length === 0 && (
          <div className="help-welcome">
            <p>
              <strong>שלום! כאן עונים על כל שאלה על השימוש בפורטל.</strong>
            </p>
            <p>כתבו מה אתם רוצים לעשות, ותקבלו את הצעדים אחד אחד, עם הכפתורים בדיוק כמו במסך.</p>
            {examples.length > 0 && (
              <div className="help-examples">
                <span>למשל:</span>
                {examples.map((q) => (
                  <button key={q} type="button" onClick={() => void ask(q)}>
                    {q}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
        {turns.map((turn, i) =>
          turn.role === 'user' ? (
            <div key={i} className="help-msg help-msg--user">
              {turn.text}
            </div>
          ) : (
            <div key={i} className={`help-msg help-msg--bot${turn.error ? ' is-error' : ''}`}>
              {turn.error ? <p>{turn.text}</p> : <HelpMarkdown text={turn.text} />}
              {turn.sources.length > 0 && (
                <div className="help-sources">
                  {turn.sources.map((s) => (
                    <div key={s.id} className="help-source">
                      <button type="button" className="help-source__read" onClick={() => onSection(s.id)} title="לקריאת הנושא המלא במדריך">
                        <Icon name="list" size={13} /> {s.title}
                      </button>
                      {s.route && s.route !== '/' && s.route !== path && (
                        <button type="button" className="help-source__go" onClick={() => go(s.route!)}>
                          פתיחת המסך <Icon name="arrowLeft" size={13} />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
              {turn.id && (
                <div className="help-rate">
                  {turn.helpful == null ? (
                    <>
                      <span>עזר לכם?</span>
                      <button type="button" onClick={() => void rate(i, true)} aria-label="כן, עזר">
                        👍
                      </button>
                      <button type="button" onClick={() => void rate(i, false)} aria-label="לא עזר">
                        👎
                      </button>
                    </>
                  ) : (
                    <span>{turn.helpful ? 'תודה!' : side === 'admin' ? 'תודה. השאלה תופיע ב"שאלות בלי תשובה".' : 'תודה. נשפר את התשובה הזו.'}</span>
                  )}
                </div>
              )}
            </div>
          ),
        )}
        {busy && (
          <div className="help-msg help-msg--bot help-msg--busy" aria-label="מחפש תשובה">
            <span />
            <span />
            <span />
            <em>מחפש במדריך…</em>
          </div>
        )}
      </div>
      <form className="help-chat__form" onSubmit={submit}>
        <AutoTextarea
          ref={inputRef}
          className=""
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={onKey}
          placeholder="איך עושים…?"
          rows={2}
          maxLength={1000}
          aria-label="השאלה שלכם"
        />
        <button type="submit" className="help-send" disabled={busy || draft.trim().length < 2} aria-label="שליחה">
          <Icon name="send" size={18} />
        </button>
      </form>
      {turns.length > 0 && (
        <button type="button" className="help-clear" onClick={() => setTurns([])} disabled={busy}>
          שיחה חדשה
        </button>
      )}
    </div>
  )
}

// ---------- The manual ----------

function HelpManual(props: { side: HelpSide; openId: string | null; onOpen: (id: string | null) => void; onNavigate: () => void; path: string }) {
  const { side, openId, onOpen, onNavigate, path } = props
  const [sections, setSections] = useState<Section[] | null>(null)
  const [error, setError] = useState('')
  const [query, setQuery] = useState('')
  const [ranked, setRanked] = useState<string[] | null>(null)
  const navigate = useNavigate()
  const openRef = useRef<HTMLElement>(null)

  useEffect(() => {
    const controller = new AbortController()
    api<{ sections: Section[] }>(`${base(side)}/manual`, { signal: controller.signal })
      .then((res) => setSections(res.sections))
      .catch((err) => {
        if (!controller.signal.aborted) setError(errorMessage(err))
      })
    return () => controller.abort()
  }, [side])

  useEffect(() => {
    const q = query.trim()
    if (q.length < 2) return
    const controller = new AbortController()
    const timer = window.setTimeout(() => {
      api<{ ids: string[] }>(`${base(side)}/search?q=${encodeURIComponent(q)}`, { signal: controller.signal })
        .then((res) => setRanked(res.ids))
        .catch(() => undefined)
    }, 250)
    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [query, side])

  useEffect(() => {
    openRef.current?.scrollIntoView({ block: 'start', behavior: 'smooth' })
  }, [openId, sections])

  const byId = useMemo(() => new Map((sections ?? []).map((s) => [s.id, s])), [sections])

  if (error) return <p className="help-empty">{error}</p>
  if (!sections) return <p className="help-empty">טוען את המדריך…</p>

  const hits = query.trim().length >= 2 ? ranked : null
  const groups: { label: string; list: Section[] }[] = hits
    ? [{ label: hits.length ? 'תוצאות החיפוש' : 'לא נמצא נושא. נסו מילה אחרת, או שאלו בלשונית "שאלה".', list: hits.flatMap((id) => byId.get(id) ?? []) }]
    : side === 'admin'
      ? [
          { label: 'מדריך לצוות', list: sections.filter((s) => s.part === 'admin') },
          { label: 'מה הלקוחות רואים', list: sections.filter((s) => s.part === 'customer') },
        ]
      : [{ label: 'כל הנושאים', list: sections }]

  return (
    <div className="help-manual">
      <label className="help-search">
        <Icon name="search" size={16} />
        <input type="search" enterKeyHint="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="למשל: איך מגישים עבודה" aria-label="חיפוש במדריך" />
        {query && (
          <button type="button" className="help-icon-btn" onClick={() => setQuery('')} aria-label="ניקוי החיפוש">
            <Icon name="x" size={14} />
          </button>
        )}
      </label>
      {groups.map((group) => (
        <section key={group.label} className="help-group">
          <h3>{group.label}</h3>
          {group.list.map((s) => {
            const isOpen = s.id === openId
            return (
              <article key={s.id} className={`help-topic${isOpen ? ' is-open' : ''}`} ref={isOpen ? openRef : undefined}>
                <button type="button" className="help-topic__head" onClick={() => onOpen(isOpen ? null : s.id)} aria-expanded={isOpen}>
                  <span>{s.title}</span>
                  {s.fromTeam && <em className="help-topic__team">מהצוות</em>}
                  <Icon name={isOpen ? 'chevronUp' : 'chevronDown'} size={16} />
                </button>
                {isOpen && (
                  <div className="help-topic__body">
                    <HelpMarkdown text={s.body} />
                    {s.route && s.route !== '/' && s.route !== path && (
                      <button
                        type="button"
                        className="help-source__go"
                        onClick={() => {
                          onNavigate()
                          navigate(s.route!)
                        }}
                      >
                        פתיחת המסך <Icon name="arrowLeft" size={13} />
                      </button>
                    )}
                  </div>
                )}
              </article>
            )
          })}
        </section>
      ))}
    </div>
  )
}
