import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router'
import { AutoTextarea } from '../../../components/AutoTextarea'
import { Icon } from '../../../components/Icon'
import { api, errorMessage } from '../../../lib/api'
import { CONTENT_STAGE_LABEL } from '../../../lib/content'
import { loadStudio } from '../../../lib/studio'
import type { ContentHook, ContentItem, ContentStage, HookMeta, MethodItem } from '../../../lib/types'
import { BusinessTabs } from './BusinessTabs'
import { HookWarehouse } from './studio/HookWarehouse'
import { textParts, type HookContext } from './studio/warehouse'
import './crm.css'
import './hookPractice.css'

// The hook-warehouse practice of lesson 12 (Yarin's 12/10 list, item 14). The ten scripts of lesson 10 and the hooks
// of lesson 11 are already here, with the idea, the audience, the message and the hook of now: nothing to copy. For
// each script the customer picks three templates from the full warehouse, writes three openings and picks the final
// hook. The script in content management changes only when the customer presses the button, after they saw the hook
// it has now beside the new one.

type Option = { templateId: string | null; family: string; template: string; text: string; expect: string }
type Script = {
  key: string
  n: number
  title: string
  audience: string
  message: string
  currentHook: string
  script: string
  cta: string
  from: 'lesson' | 'content'
  itemId: string | null
  itemStage: ContentStage | null
  itemHook: string | null
  options: Option[]
  chosen: number | null
  why: string
  applied: { at: string; hook: string } | null
}
type Lesson = { taskId: string; chapterId: string; title: string }
type View = {
  scripts: Script[]
  lessons: { scripts: Lesson | null; hooks: Lesson | null; practice: Lesson | null }
  sheet: { linked: boolean; own: string[]; closed: boolean }
  target: { scripts: number; options: number }
}
type Draft = Pick<Script, 'options' | 'chosen' | 'why'>
type Saving = 'saving' | 'saved' | 'error'

const SAVE_AFTER = 700
const MAX_TEXT = 300
const MAX_WHY = 400
const ORDINAL = ['ראשונה', 'שנייה', 'שלישית']

const lessonPath = (l: Lesson | null) => (l?.chapterId ? `/level/${l.chapterId}/task/${l.taskId}` : null)
const draftOf = (s: Script): Draft => ({ options: s.options.map((o) => ({ ...o })), chosen: s.chosen, why: s.why })
const written = (d: Draft) => d.options.filter((o) => o.text.trim()).length
/** The hook the script has now: the content card's, else the one from the lessons. */
const hookNow = (s: Script) => (s.itemHook ?? '').trim() || s.currentHook.trim()

function statusOf(s: Script, d: Draft): { tone: 'new' | 'work' | 'chosen' | 'done'; text: string } {
  const pick = d.chosen != null ? d.options[d.chosen]?.text.trim() : ''
  if (pick && s.applied && s.applied.hook === pick) return { tone: 'done', text: 'עודכן בתסריט' }
  if (pick) return { tone: 'chosen', text: 'נבחר הוק סופי' }
  const n = written(d)
  if (n > 0) return { tone: 'work', text: `${n} מתוך ${d.options.length} פתיחות` }
  return { tone: 'new', text: 'עוד לא התחלתם' }
}

function Template({ text }: { text: string }) {
  return (
    <>
      {textParts(text).map((p, i) =>
        p.blank ? (
          <mark key={i} className="hkp-blank">
            {p.text}
          </mark>
        ) : (
          <span key={i}>{p.text}</span>
        ),
      )}
    </>
  )
}

export function HookPracticePage() {
  const [view, setView] = useState<View | null>(null)
  const [loadError, setLoadError] = useState('')
  const [drafts, setDrafts] = useState<Record<string, Draft>>({})
  const [saving, setSaving] = useState<Record<string, Saving>>({})
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [open, setOpen] = useState<string | null>(null)
  const [confirm, setConfirm] = useState<string | null>(null)
  const [applying, setApplying] = useState(false)
  const [pick, setPick] = useState<{ key: string; slot: number } | null>(null)
  const [bodyOpen, setBodyOpen] = useState<Record<string, boolean>>({})
  const [library, setLibrary] = useState<MethodItem[] | null>(null)
  const [libraryError, setLibraryError] = useState<string | null>(null)
  const [hooks, setHooks] = useState<ContentHook[]>([])

  // One save runs at a time for a script; the newest text waits for its turn.
  const timers = useRef(new Map<string, number>())
  const latest = useRef<Record<string, Draft>>({})
  const chains = useRef(new Map<string, Promise<unknown>>())

  useEffect(() => {
    api<View>('/me/content/hook-practice')
      .then((v) => {
        setView(v)
        const all = Object.fromEntries(v.scripts.map((s) => [s.key, draftOf(s)]))
        latest.current = all
        setDrafts(all)
        // The first script that still needs work opens.
        const next = v.scripts.find((s) => statusOf(s, draftOf(s)).tone !== 'done')
        setOpen(next?.key ?? null)
      })
      .catch((err) => setLoadError(errorMessage(err)))
    loadStudio()
      .then((s) => setLibrary(s.library))
      .catch((err) => setLibraryError(errorMessage(err)))
    api<{ hooks: ContentHook[] }>('/me/content')
      .then((res) => setHooks(res.hooks))
      .catch(() => undefined)
    const pending = timers.current
    return () => pending.forEach((t) => window.clearTimeout(t))
  }, [])

  /** Sends the newest text of one script. The answer brings the state of the lesson's tables and of the cards. */
  function push(key: string): Promise<unknown> {
    const run = async () => {
      const d = latest.current[key]
      if (!d) return
      setSaving((s) => ({ ...s, [key]: 'saving' }))
      try {
        const next = await api<View>(`/me/content/hook-practice/${encodeURIComponent(key)}`, {
          method: 'PUT',
          body: { options: d.options.map((o) => ({ templateId: o.templateId, text: o.text.trim(), expect: o.expect.trim() })), chosen: d.chosen, why: d.why.trim() },
        })
        setView(next)
        setSaving((s) => ({ ...s, [key]: 'saved' }))
        setErrors((e) => ({ ...e, [key]: '' }))
      } catch (err) {
        setSaving((s) => ({ ...s, [key]: 'error' }))
        setErrors((e) => ({ ...e, [key]: errorMessage(err) }))
        throw err
      }
    }
    const chain = (chains.current.get(key) ?? Promise.resolve()).catch(() => undefined).then(run)
    chains.current.set(key, chain)
    return chain
  }

  function change(key: string, fn: (d: Draft) => Draft) {
    const before = latest.current[key]
    if (!before) return
    const next = fn(before)
    latest.current = { ...latest.current, [key]: next }
    setDrafts(latest.current)
    setConfirm(null)
    window.clearTimeout(timers.current.get(key))
    timers.current.set(
      key,
      window.setTimeout(() => {
        timers.current.delete(key)
        void push(key).catch(() => undefined)
      }, SAVE_AFTER),
    )
  }

  /** Saves what waits, now (before the script is updated, and when a card closes). */
  async function flush(key: string) {
    if (timers.current.has(key)) {
      window.clearTimeout(timers.current.get(key))
      timers.current.delete(key)
      await push(key)
    } else {
      await chains.current.get(key)
    }
  }

  const setOption = (key: string, slot: number, patch: Partial<Option>) =>
    change(key, (d) => {
      const options = d.options.map((o, i) => (i === slot ? { ...o, ...patch } : o))
      // A final hook whose text was deleted is no longer chosen.
      const chosen = d.chosen != null && !options[d.chosen]?.text.trim() ? null : d.chosen
      return { ...d, options, chosen }
    })

  async function apply(script: Script) {
    setApplying(true)
    try {
      await flush(script.key)
      const res = await api<{ view: View; item: ContentItem; created: boolean }>(`/me/content/hook-practice/${encodeURIComponent(script.key)}/apply`, { method: 'POST' })
      setView(res.view)
      setConfirm(null)
      setErrors((e) => ({ ...e, [script.key]: '' }))
    } catch (err) {
      setErrors((e) => ({ ...e, [script.key]: errorMessage(err) }))
    } finally {
      setApplying(false)
    }
  }

  async function saveHook(text: string, meta: HookMeta) {
    const res = await api<{ hook: ContentHook }>('/me/content/hooks', { method: 'POST', body: { text, ...meta } })
    setHooks((hs) => [res.hook, ...hs.filter((h) => h.id !== res.hook.id)])
    return res.hook
  }

  const families = useMemo(() => new Map((library ?? []).filter((m) => m.kind === 'hookFamily').map((m) => [m.id, m.title])), [library])

  if (loadError) {
    return (
      <div className="metric metric--biz crm hkp">
        <BusinessTabs />
        <p className="alert alert--error" role="alert">
          {loadError}
        </p>
      </div>
    )
  }
  if (!view) {
    return (
      <div className="metric metric--biz crm hkp">
        <BusinessTabs />
        <p className="hkp-loading">
          <span className="spinner" aria-hidden /> טוענים את התסריטים שלכם...
        </p>
      </div>
    )
  }

  const scripts = view.scripts
  const dOf = (s: Script) => drafts[s.key] ?? draftOf(s)
  const total = scripts.length * view.target.options
  const openings = scripts.reduce((n, s) => n + written(dOf(s)), 0)
  const chosenN = scripts.filter((s) => ['chosen', 'done'].includes(statusOf(s, dOf(s)).tone)).length
  const doneN = scripts.filter((s) => statusOf(s, dOf(s)).tone === 'done').length
  const practicePath = lessonPath(view.lessons.practice)
  const scriptsPath = lessonPath(view.lessons.scripts)
  const picking = pick ? scripts.find((s) => s.key === pick.key) : null
  const pickContext: HookContext | null = picking ? { title: picking.title, concept: '', goal: '', videoType: null, template: null, extra: [picking.message, picking.audience].filter(Boolean), picks: [] } : null

  return (
    <div className="metric metric--biz crm hkp">
      <BusinessTabs />

      <header className="tool-head">
        <div className="tool-head__text">
          <span className="gta-eyebrow">תרגול מחסן ההוקים · שיעור 12</span>
          <h1 className="gta-title">שלוש פתיחות לכל תסריט, והוק סופי אחד</h1>
          <p>התסריטים משיעור 10 וההוקים משיעור 11 כבר כאן, אין מה להעתיק. לכל תסריט בוחרים שלוש תבניות מהמחסן, כותבים שלוש פתיחות, ובוחרים את ההוק הסופי.</p>
        </div>
        <div className="tool-head__actions">
          {practicePath && (
            <Link className="btn btn--ghost" to={practicePath}>
              <Icon name="arrowLeft" size={16} /> חזרה לשיעור 12
            </Link>
          )}
          <Link className="btn btn--ghost" to="/business/content">
            <Icon name="layers" size={16} /> ניהול תוכן
          </Link>
        </div>
      </header>

      {scripts.length === 0 ? (
        <section className="panel hkp-empty">
          <span className="hkp-empty__icon" aria-hidden>
            <Icon name="file" size={26} />
          </span>
          <h2>עוד אין כאן תסריטים</h2>
          <p>התרגול עובד על התסריטים שכתבתם: הטבלה של שיעור 10, או כרטיסים עם תסריט בניהול התוכן. ברגע שיש תסריט אחד, הוא יופיע כאן לבד עם הרעיון, המסר וההוק שלו.</p>
          <div className="hkp-empty__acts">
            {scriptsPath && (
              <Link className="btn btn--game" to={scriptsPath}>
                <Icon name="edit" size={16} /> לשיעור 10: כתיבת התסריטים
              </Link>
            )}
            <Link className="btn btn--ghost-light" to="/business/content">
              לניהול התוכן
            </Link>
          </div>
        </section>
      ) : (
        <>
          <ul className="stat-row tool-stats hkp-stats">
            <li>
              <small>פתיחות שכתבתם</small>
              <b>
                {openings}
                <i>/{total}</i>
              </b>
              <span className="hkp-bar" aria-hidden>
                <span style={{ inlineSize: `${total ? Math.round((openings / total) * 100) : 0}%` }} />
              </span>
            </li>
            <li>
              <small>תסריטים עם הוק סופי</small>
              <b>
                {chosenN}
                <i>/{scripts.length}</i>
              </b>
              <span className="hkp-bar" aria-hidden>
                <span style={{ inlineSize: `${Math.round((chosenN / scripts.length) * 100)}%` }} />
              </span>
            </li>
            <li>
              <small>עודכנו בניהול התוכן</small>
              <b>
                {doneN}
                <i>/{scripts.length}</i>
              </b>
              <span className="hkp-bar" aria-hidden>
                <span style={{ inlineSize: `${Math.round((doneN / scripts.length) * 100)}%` }} />
              </span>
            </li>
          </ul>

          {scripts.length < view.target.scripts && (
            <p className="tool-note tool-note--info">
              <Icon name="alert" size={18} />
              <span>
                מצאנו {scripts.length === 1 ? 'תסריט אחד' : `${scripts.length} תסריטים`} מתוך {view.target.scripts}. כשתוסיפו תסריטים
                {scriptsPath ? (
                  <>
                    {' '}
                    ב<Link to={scriptsPath}>טבלה של שיעור 10</Link>
                  </>
                ) : (
                  ' בשיעור 10'
                )}{' '}
                או בניהול התוכן, הם יופיעו כאן.
              </span>
            </p>
          )}

          <ol className="hkp-list">
            {scripts.map((s) => {
              const d = dOf(s)
              const st = statusOf(s, d)
              const isOpen = open === s.key
              const now = hookNow(s)
              const final = d.chosen != null ? (d.options[d.chosen]?.text.trim() ?? '') : ''
              const upToDate = Boolean(final && s.applied && s.applied.hook === final)
              const state = saving[s.key]
              return (
                <li key={s.key} className={`panel hkp-item hkp-item--${st.tone}${isOpen ? ' is-open' : ''}`}>
                  <button
                    type="button"
                    className="hkp-item__head"
                    aria-expanded={isOpen}
                    aria-controls={`hkp-${s.n}`}
                    onClick={() => {
                      if (open) void flush(open).catch(() => undefined)
                      setConfirm(null)
                      setOpen(isOpen ? null : s.key)
                    }}
                  >
                    <span className="hkp-item__n" aria-hidden>
                      {st.tone === 'done' ? <Icon name="check" size={16} /> : s.n}
                    </span>
                    <span className="hkp-item__title">
                      <b>{s.title}</b>
                      <small>{final ? `״${final}״` : now ? `ההוק עכשיו: ״${now}״` : 'עוד אין הוק לתסריט הזה'}</small>
                    </span>
                    <span className={`hkp-chip hkp-chip--${st.tone}`}>{st.text}</span>
                    <span className={`hkp-item__chev${isOpen ? ' is-open' : ''}`} aria-hidden>
                      ‹
                    </span>
                  </button>

                  {isOpen && (
                    <div className="hkp-item__body" id={`hkp-${s.n}`}>
                      {/* ---------- What the system already knows about the script ---------- */}
                      <dl className="hkp-facts">
                        <div>
                          <dt>הרעיון</dt>
                          <dd>{s.title}</dd>
                        </div>
                        <div>
                          <dt>קהל היעד</dt>
                          <dd className={s.audience ? '' : 'is-missing'}>{s.audience || 'עוד לא כתבתם למי הסרטון (שיעור 11 או דף האווטאר)'}</dd>
                        </div>
                        <div>
                          <dt>המסר</dt>
                          <dd className={s.message ? '' : 'is-missing'}>{s.message || 'עוד לא כתבתם מה הצופה ייקח מהסרטון'}</dd>
                        </div>
                        <div className="hkp-facts__hook">
                          <dt>ההוק הנוכחי</dt>
                          <dd className={now ? '' : 'is-missing'}>{now ? `״${now}״` : 'עוד אין הוק'}</dd>
                        </div>
                      </dl>
                      <p className="hkp-from">
                        <Icon name={s.from === 'lesson' ? 'file' : 'layers'} size={14} />
                        {s.from === 'lesson' ? 'מהטבלה של שיעור 10' : 'מניהול התוכן'}
                        {s.itemStage && ` · בניהול התוכן: ${CONTENT_STAGE_LABEL[s.itemStage]}`}
                        {s.script.trim() && (
                          <button type="button" className="crm-link" onClick={() => setBodyOpen((b) => ({ ...b, [s.key]: !b[s.key] }))} aria-expanded={Boolean(bodyOpen[s.key])}>
                            {bodyOpen[s.key] ? 'הסתרת התסריט' : 'הצגת התסריט'}
                          </button>
                        )}
                      </p>
                      {bodyOpen[s.key] && (
                        <p className="hkp-script" dir="auto">
                          {s.script}
                        </p>
                      )}

                      {/* ---------- Three templates, three openings ---------- */}
                      <h3 className="hkp-sub">שלוש תבניות מהמחסן, שלוש פתיחות</h3>
                      <ol className="hkp-options">
                        {d.options.map((o, i) => {
                          const isFinal = d.chosen === i
                          const canPick = Boolean(o.text.trim())
                          return (
                            <li key={i} className={`hkp-option${isFinal ? ' is-final' : ''}`}>
                              <div className="hkp-option__head">
                                <b>פתיחה {ORDINAL[i] ?? i + 1}</b>
                                <button type="button" className="btn btn--sm btn--ghost-light" onClick={() => setPick({ key: s.key, slot: i })}>
                                  <Icon name="layers" size={14} />
                                  {o.template ? 'החלפת תבנית' : 'בחירת תבנית מהמחסן'}
                                </button>
                              </div>
                              {o.template ? (
                                <div className="hkp-template">
                                  {o.family && <span className="hkp-template__family">{o.family}</span>}
                                  <p dir="auto">
                                    <Template text={o.template} />
                                  </p>
                                  {!o.text.trim() && (
                                    <button type="button" className="crm-link" onClick={() => setOption(s.key, i, { text: o.template.slice(0, MAX_TEXT) })}>
                                      להתחיל מהתבנית ולמלא את החסר
                                    </button>
                                  )}
                                </div>
                              ) : (
                                <p className="hkp-template hkp-template--none">עוד לא בחרתם תבנית לפתיחה הזאת.</p>
                              )}
                              <label className="field">
                                <span className="field__label">הפתיחה שלי</span>
                                <AutoTextarea
                                  className="textarea"
                                  rows={2}
                                  value={o.text}
                                  maxLength={MAX_TEXT}
                                  placeholder="המשפט הראשון של הסרטון, במילים שלכם"
                                  onChange={(e) => setOption(s.key, i, { text: e.target.value })}
                                />
                              </label>
                              <label className="field">
                                <span className="field__label">מה הצופה מצפה לקבל אחרי הפתיחה הזאת</span>
                                <input className="input" value={o.expect} maxLength={MAX_TEXT} placeholder="למשל: הסבר למה זה קורה, ושלב ראשון לפתרון" onChange={(e) => setOption(s.key, i, { expect: e.target.value })} />
                              </label>
                              <label className={`hkp-final${canPick ? '' : ' is-off'}`}>
                                <input type="radio" name={`hkp-final-${s.n}`} checked={isFinal} disabled={!canPick} onChange={() => change(s.key, (x) => ({ ...x, chosen: i }))} />
                                <span>{isFinal ? 'זה ההוק הסופי' : canPick ? 'לבחור כהוק הסופי' : 'כתבו פתיחה כדי לבחור בה'}</span>
                              </label>
                            </li>
                          )
                        })}
                      </ol>

                      {/* ---------- The final hook, and the update of the script ---------- */}
                      <section className={`hkp-finish${final ? ' is-ready' : ''}`} aria-label="ההוק הסופי">
                        <h3 className="hkp-sub">ההוק הסופי</h3>
                        {!final ? (
                          <p className="hkp-finish__wait">כתבו את הפתיחות וסמנו אחת מהן כהוק הסופי. רק אז נציע לעדכן את התסריט.</p>
                        ) : (
                          <>
                            <label className="field">
                              <span className="field__label">למה בחרתי דווקא בו</span>
                              <input className="input" value={d.why} maxLength={MAX_WHY} placeholder="למשל: הכי ברור, ומדבר בדיוק בשפה של הקהל" onChange={(e) => change(s.key, (x) => ({ ...x, why: e.target.value }))} />
                            </label>
                            <div className="hkp-compare">
                              <div>
                                <small>{s.itemId ? 'ההוק בתסריט עכשיו' : 'ההוק מהשיעורים'}</small>
                                <p dir="auto" className={now ? '' : 'is-missing'}>
                                  {now ? `״${now}״` : 'אין הוק'}
                                </p>
                              </div>
                              <span className="hkp-compare__arrow" aria-hidden>
                                <Icon name="chevronRight" size={20} />
                              </span>
                              <div className="is-new">
                                <small>ההוק הסופי שבחרתם</small>
                                <p dir="auto">״{final}״</p>
                              </div>
                            </div>

                            {upToDate ? (
                              <p className="hkp-applied" role="status">
                                <Icon name="check" size={17} />
                                <span>ההוק הזה כבר בתסריט שלכם בניהול התוכן.</span>
                                {s.itemId && (
                                  <Link className="btn btn--sm btn--ghost-light" to={`/business/content?card=${s.itemId}`}>
                                    פתיחת התסריט
                                  </Link>
                                )}
                              </p>
                            ) : confirm === s.key ? (
                              <div className="hkp-confirm" role="group" aria-label="אישור העדכון">
                                <p>
                                  {s.itemId
                                    ? now
                                      ? 'ההוק בתסריט שלכם בניהול התוכן יוחלף בהוק החדש. הגרסה הקודמת נשמרת בגרסאות של התסריט, ושאר התסריט לא משתנה.'
                                      : 'ההוק החדש ייכנס לתסריט שלכם בניהול התוכן. שאר התסריט לא משתנה.'
                                    : 'לתסריט הזה עוד אין כרטיס בניהול התוכן. ניצור כרטיס בשלב ״תסריט״ עם הרעיון, התסריט משיעור 10 וההוק החדש.'}
                                </p>
                                <div className="hkp-confirm__acts">
                                  <button type="button" className="btn btn--game" onClick={() => void apply(s)} disabled={applying}>
                                    {applying ? <span className="spinner" aria-hidden /> : <Icon name="check" size={16} />}
                                    {s.itemId ? 'כן, לעדכן את התסריט' : 'כן, ליצור את התסריט'}
                                  </button>
                                  <button type="button" className="btn btn--ghost-light" onClick={() => setConfirm(null)} disabled={applying}>
                                    ביטול
                                  </button>
                                </div>
                              </div>
                            ) : (
                              <button type="button" className="btn btn--game hkp-apply" onClick={() => setConfirm(s.key)}>
                                <Icon name="send" size={16} />
                                {s.itemId ? 'עדכון ההוק בתסריט שבניהול התוכן' : 'העברת התסריט לניהול התוכן עם ההוק הזה'}
                              </button>
                            )}
                          </>
                        )}
                        {errors[s.key] && (
                          <p className="field__error" role="alert">
                            {errors[s.key]}
                          </p>
                        )}
                        <p className="hkp-saved" aria-live="polite">
                          {state === 'saving' ? 'שומרים...' : state === 'saved' ? 'נשמר' : state === 'error' ? 'השמירה לא הצליחה. המשיכו לכתוב וננסה שוב.' : ''}
                        </p>
                      </section>
                    </div>
                  )}
                </li>
              )
            })}
          </ol>

          {view.sheet.linked && (
            <p className={`tool-note${view.sheet.own.length || view.sheet.closed ? ' tool-note--warn' : ''}`}>
              <Icon name="file" size={18} />
              <span>
                {view.sheet.closed
                  ? 'העבודה של שיעור 12 כבר אושרה, ולכן הטבלאות שלה נשארות כמו שהן. מה שתכתבו כאן נשמר כאן.'
                  : view.sheet.own.length
                    ? `שיניתם ביד את ${view.sheet.own.length === 1 ? 'הטבלה' : 'הטבלאות'} ${view.sheet.own.map((t) => `״${t}״`).join(', ')} בשיעור 12, ולכן לא נגענו ${view.sheet.own.length === 1 ? 'בה' : 'בהן'}. שאר הטבלאות מתמלאות מכאן.`
                    : 'מה שאתם כותבים כאן נכנס לבד לטבלאות של שיעור 12: התסריטים, 30 הפתיחות וההוקים שנבחרו. אין צורך להעתיק.'}{' '}
                {practicePath && <Link to={practicePath}>לשיעור 12</Link>}
              </span>
            </p>
          )}
        </>
      )}

      {pick && picking && (
        <HookWarehouse
          onClose={() => setPick(null)}
          library={library}
          libraryError={libraryError}
          hooks={hooks}
          context={pickContext}
          current={dOf(picking).options[pick.slot]?.text ?? ''}
          insertLabel="בחירה"
          onInsert={({ text, templateId }) => {
            const item = templateId ? (library ?? []).find((m) => m.id === templateId) : undefined
            const before = dOf(picking).options[pick.slot]
            setOption(pick.key, pick.slot, {
              templateId: item ? item.id : null,
              template: item ? item.title : '',
              family: item?.parentId ? (families.get(item.parentId) ?? '') : '',
              // A hook of the customer's own (not a library template) is the opening itself.
              ...(!item && !before?.text.trim() ? { text: text.slice(0, MAX_TEXT) } : {}),
            })
            setPick(null)
          }}
          onSave={saveHook}
        />
      )}
    </div>
  )
}
