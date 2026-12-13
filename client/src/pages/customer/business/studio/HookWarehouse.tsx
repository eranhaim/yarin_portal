import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { Icon } from '../../../../components/Icon'
import { errorMessage } from '../../../../lib/api'
import { HOOK_STYLE_LABEL, HOOK_STYLES } from '../../../../lib/studio'
import type { ContentHook, HookMeta, HookStyle, MethodItem, StudioData } from '../../../../lib/types'
import { HookAi, type HookAiCard } from './HookAi'
import {
  byFamily,
  hasSignals,
  libraryHooks,
  matches,
  norm,
  ownHooks,
  recommend,
  savedHooks,
  textParts,
  type HookContext,
  type WarehouseHook,
  type WarehouseTab,
} from './warehouse'
import './hookWarehouse.css'

// The hook warehouse ("מחסן ההוקים", Yarin's item 4): a side drawer (a full sheet on a phone) with the hooks that fit
// this video, the whole library by family, the saved hooks and the customer's own. Search and Yarin's ten styles filter
// every tab. "הכנסה" puts a hook in the field (the [blanks] to fill stay marked); the star keeps it in the hook bank.
// Inside a content card the AI writes a version of a template for this video, and 5 variations of any hook (HookAi).

type Props = {
  onClose: () => void
  /** The published method library; null while it loads. */
  library: MethodItem[] | null
  libraryError?: string | null
  hooks: ContentHook[]
  /** Hooks that the customer wrote on their cards (for "שכתבתי בעצמי"). */
  written?: string[]
  /** What the card knows about the video; without it there is no "recommended" tab (the hook bank page). */
  context?: HookContext | null
  /** The text in the field now (its card is marked). */
  current?: string
  /** The words of the main button of a card. */
  insertLabel?: string
  onInsert: (hook: { text: string; templateId: string | null }) => void
  onSave: (text: string, meta: HookMeta) => Promise<unknown>
  /** The AI of the studio; with `card`, each hook gets "התאמה לסרטון שלי" and "5 וריאציות". */
  ai?: StudioData['ai'] | null
  /** What the card sends to the AI (its idea, script, video type and picked sources). */
  card?: HookAiCard | null
}

const TAB_LABEL: Record<WarehouseTab, string> = {
  recommended: 'מומלצים לסרטון הזה',
  all: 'כל המחסן',
  saved: 'השמורים שלי',
  own: 'שכתבתי בעצמי',
}
const TAB_ICON = { recommended: 'target', all: 'layers', saved: 'star', own: 'edit' } as const

const MAX_BANK_TEXT = 200
const PHONE = '(max-width: 760px)'

export function HookWarehouse({ onClose, library, libraryError, hooks, written = [], context = null, current = '', insertLabel = 'הכנסה', onInsert, onSave, ai = null, card = null }: Props) {
  const ref = useRef<HTMLDialogElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const tabsRef = useRef<HTMLDivElement>(null)
  const id = useId()
  const [query, setQuery] = useState('')
  const [style, setStyle] = useState<HookStyle>('')
  const [busy, setBusy] = useState<string | null>(null)
  const [note, setNote] = useState('')

  const lib = useMemo(() => library ?? [], [library])
  const all = useMemo(() => libraryHooks(lib, hooks), [lib, hooks])
  const signals = context ? hasSignals(context) : false
  const lists: Record<WarehouseTab, WarehouseHook[]> = useMemo(
    () => ({
      recommended: context && signals ? recommend(all, context) : [],
      all,
      saved: savedHooks(lib, hooks),
      own: ownHooks(lib, hooks, written),
    }),
    [all, lib, hooks, written, context, signals],
  )
  const tabs: WarehouseTab[] = context ? ['recommended', 'all', 'saved', 'own'] : ['all', 'saved', 'own']
  const [tab, setTab] = useState<WarehouseTab>(() => (context ? 'recommended' : 'all'))

  // Opens as a modal dialog: the page behind is inert (the focus stays inside) and Esc closes it.
  useEffect(() => {
    const dialog = ref.current
    const opener = document.activeElement as HTMLElement | null
    if (dialog && !dialog.open) dialog.showModal()
    // On a phone the keyboard would cover the sheet: the focus goes to the tabs, on a computer to the search.
    if (window.matchMedia(PHONE).matches) tabsRef.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.focus()
    else searchRef.current?.focus()
    return () => {
      if (dialog?.open) dialog.close()
      opener?.focus?.()
    }
  }, [])

  const filter = (list: WarehouseHook[]) => list.filter((h) => (!style || h.style === style) && matches(h, query))
  const shown = filter(lists[tab])
  const counts = Object.fromEntries(tabs.map((t) => [t, filter(lists[t]).length])) as Record<WarehouseTab, number>
  const styleCount = (s: HookStyle) => lists[tab].filter((h) => h.style === s && matches(h, query)).length
  const filtered = Boolean(style || norm(query))
  const elsewhere = filtered && shown.length === 0 ? tabs.filter((t) => t !== tab && counts[t] > 0) : []

  function onTabKey(e: KeyboardEvent<HTMLButtonElement>) {
    const i = tabs.indexOf(tab)
    // RTL: the right arrow goes back, the left arrow goes forward.
    const next = e.key === 'ArrowLeft' ? i + 1 : e.key === 'ArrowRight' ? i - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1 : null
    if (next === null) return
    e.preventDefault()
    const t = tabs[(next + tabs.length) % tabs.length]
    setTab(t)
    tabsRef.current?.querySelector<HTMLElement>(`[data-tab="${t}"]`)?.focus()
  }

  async function save(h: WarehouseHook) {
    setBusy(h.key)
    setNote('')
    try {
      const asIs = h.template !== null && norm(h.text) === norm(h.template.title)
      await onSave(norm(h.text), { origin: asIs ? 'library' : 'own', templateId: h.template?.id ?? null })
      setNote('נשמר בהוקים השמורים')
    } catch (err) {
      setNote(errorMessage(err))
    } finally {
      setBusy(null)
    }
  }

  const bank = useMemo(() => new Set(hooks.map((h) => norm(h.text))), [hooks])
  const withAi = Boolean(ai?.works && card)
  const adaptBlocked = card && !norm(card.title) && !norm(card.script) && !card.picks.length ? 'כתבו קודם את הרעיון בכרטיס, כדי שההוק יתאים לו' : ''

  /** Saves a hook that the AI wrote from the warehouse: it is the library's, with the template it came from. */
  async function saveAi(text: string, templateId: string | null) {
    setNote('')
    try {
      await onSave(norm(text), { origin: 'library', templateId })
      setNote('נשמר בהוקים השמורים')
    } catch (err) {
      setNote(errorMessage(err))
    }
  }

  function hookCard(h: WarehouseHook, showFamily: boolean) {
    const text = norm(h.text)
    const inUse = norm(current) !== '' && norm(current) === text
    const tooLong = text.length > MAX_BANK_TEXT
    const example = h.template?.examples.find(Boolean)
    return (
      <li key={h.key} className={`hw-card${inUse ? ' is-current' : ''}`}>
        <p className="hw-card__text" dir="auto">
          {textParts(text).map((p, i) =>
            p.blank ? (
              <mark key={i} className="hw-blank">
                {p.text}
              </mark>
            ) : (
              <span key={i}>{p.text}</span>
            ),
          )}
        </p>
        {h.template?.summary && <p className="hw-card__why">{h.template.summary}</p>}
        {example && <p className="hw-card__example">למשל: ״{example}״</p>}
        {(h.reasons.length > 0 || h.style || (showFamily && h.family) || inUse || h.saved?.origin === 'library') && (
          <div className="hw-card__meta">
            {inUse && <span className="hw-tag hw-tag--on">בשימוש בכרטיס</span>}
            {h.reasons.map((r) => (
              <span key={r} className="hw-tag hw-tag--why">
                <Icon name="check" size={12} />
                {r}
              </span>
            ))}
            {showFamily && h.family && <span className="hw-tag">{h.family.title}</span>}
            {h.style && <span className="hw-tag hw-tag--style">{HOOK_STYLE_LABEL[h.style]}</span>}
            {h.saved?.origin === 'library' && !h.template && <span className="hw-tag">מהמחסן</span>}
          </div>
        )}
        <div className="hw-card__actions">
          <button type="button" className="btn btn--sm btn--primary" onClick={() => onInsert({ text, templateId: h.template?.id ?? null })}>
            <Icon name="plus" size={15} />
            {insertLabel}
          </button>
          <button
            type="button"
            className={`icon-btn hw-star${h.saved ? ' is-on' : ''}`}
            onClick={() => void save(h)}
            disabled={Boolean(h.saved) || tooLong || busy === h.key}
            aria-pressed={Boolean(h.saved)}
            aria-label={h.saved ? 'שמור בהוקים השמורים' : tooLong ? 'ארוך מדי לשמירה (עד 200 תווים)' : 'שמירה בהוקים השמורים'}
            title={h.saved ? 'שמור אצלכם' : tooLong ? 'ארוך מדי לשמירה (עד 200 תווים)' : 'לשמורים שלי'}
          >
            <Icon name="star" size={18} />
          </button>
        </div>
        {withAi && card && (
          <HookAi
            hook={h}
            card={card}
            adaptBlocked={adaptBlocked}
            insertLabel={insertLabel}
            onInsert={onInsert}
            onSave={saveAi}
            isSaved={(t) => bank.has(norm(t))}
          />
        )}
      </li>
    )
  }

  function empty(): ReactNode {
    if (filtered)
      return (
        <div className="hw-empty">
          <Icon name="search" size={26} />
          <b>אין כאן הוקים שמתאימים לסינון</b>
          {elsewhere.length > 0 && (
            <p className="hw-empty__jump">
              יש תוצאות ב:
              {elsewhere.map((t) => (
                <button key={t} type="button" className="crm-quick-days__btn" onClick={() => setTab(t)}>
                  {TAB_LABEL[t]} ({counts[t]})
                </button>
              ))}
            </p>
          )}
          <button
            type="button"
            className="btn btn--sm btn--ghost-light"
            onClick={() => {
              setQuery('')
              setStyle('')
            }}
          >
            ניקוי הסינון
          </button>
        </div>
      )
    const text: Record<WarehouseTab, [string, string]> = {
      recommended: signals
        ? ['עוד אין המלצה לסרטון הזה', 'הצוות עוד לא קישר הוקים לסוג הסרטון ולתבנית שבחרתם. ב"כל המחסן" מחכות כל התבניות.']
        : ['בחרו סוג סרטון ותבנית כתיבה', 'ככה נדע מה מתאים. גם שם לרעיון ומקורות שבחרתם עוזרים להמליץ.'],
      all: ['המחסן עוד ריק', 'הצוות מוסיף תבניות הוקים בקרוב.'],
      saved: ['עוד לא שמרתם הוקים', 'לחצו על הכוכב ליד הוק שאהבתם, והוא יחכה לכם כאן.'],
      own: ['עוד לא כתבתם הוקים משלכם', 'הוק שתכתבו בכרטיס או תשמרו בבנק ההוקים יופיע כאן.'],
    }
    return (
      <div className="hw-empty">
        <Icon name={TAB_ICON[tab]} size={26} />
        <b>{text[tab][0]}</b>
        <p>{text[tab][1]}</p>
        {tab === 'recommended' && (
          <button type="button" className="btn btn--sm btn--ghost-light" onClick={() => setTab('all')}>
            לכל המחסן
          </button>
        )}
      </div>
    )
  }

  const needsLibrary = tab === 'recommended' || tab === 'all'

  return (
    <dialog
      ref={ref}
      className="hw"
      aria-labelledby={`${id}-title`}
      onCancel={(e) => {
        e.preventDefault()
        e.stopPropagation()
        onClose()
      }}
      onClose={(e) => e.stopPropagation()}
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className="hw__panel">
        <header className="hw__head">
          <span className="hw__badge" aria-hidden="true">
            <Icon name="sparkles" size={18} />
          </span>
          <div className="hw__titles">
            <h2 id={`${id}-title`}>מחסן ההוקים</h2>
            <p>בחרו פתיחה, הכניסו אותה לכרטיס, והשלימו את מה שב<mark className="hw-blank">[סוגריים]</mark>.</p>
          </div>
          <button type="button" className="icon-btn hw__close" onClick={onClose} aria-label="סגירת מחסן ההוקים">
            <Icon name="x" />
          </button>
        </header>

        <div className="hw__tools">
          <label className="crm-search hw__search">
            <Icon name="search" size={17} />
            <input
              ref={searchRef}
              type="search"
              className="input"
              placeholder="חיפוש הוק, נושא או משפחה"
              value={query}
              aria-label="חיפוש במחסן ההוקים"
              onChange={(e) => setQuery(e.target.value)}
              // The drawer can sit inside the card's form: Enter must not send it.
              onKeyDown={(e) => e.key === 'Enter' && e.preventDefault()}
            />
          </label>
          <div className="hw__styles" role="group" aria-label="סינון לפי סגנון">
            <button type="button" className={`hw-chip${style === '' ? ' is-on' : ''}`} aria-pressed={style === ''} onClick={() => setStyle('')}>
              כל הסגנונות
              <small>{lists[tab].filter((h) => matches(h, query)).length}</small>
            </button>
            {HOOK_STYLES.map((s) => {
              const n = styleCount(s)
              return (
                <button
                  key={s}
                  type="button"
                  className={`hw-chip${style === s ? ' is-on' : ''}${n === 0 ? ' is-empty' : ''}`}
                  aria-pressed={style === s}
                  aria-label={`${HOOK_STYLE_LABEL[s]}: ${n ? `${n} הוקים` : 'אין הוקים בסגנון הזה כאן'}`}
                  title={n ? undefined : 'אין הוקים בסגנון הזה בחלק הזה של המחסן'}
                  onClick={() => setStyle((v) => (v === s ? '' : s))}
                >
                  {HOOK_STYLE_LABEL[s]}
                  <small aria-hidden="true">{n}</small>
                </button>
              )
            })}
          </div>
          <div className="hw__tabs" role="tablist" aria-label="חלקי המחסן" ref={tabsRef}>
            {tabs.map((t) => (
              <button
                key={t}
                type="button"
                role="tab"
                data-tab={t}
                id={`${id}-tab-${t}`}
                aria-selected={tab === t}
                aria-controls={`${id}-panel`}
                tabIndex={tab === t ? 0 : -1}
                className={`hw-tab${tab === t ? ' is-on' : ''}`}
                onClick={() => setTab(t)}
                onKeyDown={onTabKey}
              >
                <Icon name={TAB_ICON[t]} size={15} />
                <span>{TAB_LABEL[t]}</span>
                <small>{counts[t]}</small>
              </button>
            ))}
          </div>
        </div>

        <div className="hw__body" role="tabpanel" id={`${id}-panel`} aria-labelledby={`${id}-tab-${tab}`} tabIndex={0}>
          {card && ai && !ai.works && (
            <p className="hw__lead hw__lead--off">
              <Icon name="sparkles" size={13} /> ההתאמה והווריאציות עם AI לא זמינות כרגע. אפשר לבחור הוק ולהשלים את ה[סוגריים] לבד.
            </p>
          )}
          {needsLibrary && libraryError ? (
            <p className="field__error" role="alert">
              {libraryError}
            </p>
          ) : needsLibrary && library === null ? (
            <ul className="hw-list" aria-busy="true" aria-label="טוען את המחסן">
              {[0, 1, 2].map((i) => (
                <li key={i} className="hw-card hw-card--ghost" />
              ))}
            </ul>
          ) : shown.length === 0 ? (
            empty()
          ) : tab === 'all' ? (
            byFamily(shown, lib).map((g) => (
              <section key={g.family?.id ?? 'none'} className="hw-family">
                <header className="hw-family__head">
                  <h3>{g.family?.title ?? 'בלי משפחה'}</h3>
                  {g.family?.summary && <p>{g.family.summary}</p>}
                </header>
                <ul className="hw-list">{g.hooks.map((h) => hookCard(h, false))}</ul>
              </section>
            ))
          ) : (
            <>
              {tab === 'recommended' && withAi && <p className="hw__lead hw__lead--ai">ליד כל הוק: ״התאמה לסרטון שלי״ כותב אותו לפי הרעיון והמקורות שבחרתם, ו״5 וריאציות״ נותן ניסוחים נוספים.</p>}
              {tab === 'recommended' && <p className="hw__lead">לפי סוג הסרטון, התבנית, המטרה והמילים של הרעיון והמקורות שבחרתם.</p>}
              <ul className="hw-list">{shown.map((h) => hookCard(h, true))}</ul>
            </>
          )}
        </div>

        <p className="hw__note" role="status">
          {note}
        </p>
      </div>
    </dialog>
  )
}
