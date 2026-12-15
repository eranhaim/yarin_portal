import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from 'react'
import { Link } from 'react-router'
import { Icon, type IconName } from '../../../components/Icon'
import { api, errorMessage } from '../../../lib/api'
import { dayLabel, daysBetween } from '../../../lib/business'
import {
  addDays,
  CONTENT_FORMAT_LABEL,
  CONTENT_FORMATS,
  CONTENT_OPEN,
  CONTENT_STAGE_LABEL,
  isLate,
  leadsText,
  matchesContent,
  nearDay,
  shortCount,
} from '../../../lib/content'
import { monthLabel } from '../../../lib/game'
import { useRoutine } from '../../../lib/routine'
import { addedText, type BulkResult } from '../../../lib/studio'
import { suggestionFields, usedSuggestion, type Suggestion } from '../../../lib/suggestions'
import type { ContentFormat, ContentHook, ContentItem, ContentStage, HookMeta } from '../../../lib/types'
import { BusinessTabs } from './BusinessTabs'
import { ContentBoard } from './ContentBoard'
import { ContentCalendar } from './ContentCalendar'
import { ContentDialog, type ContentFields, type DialogFocus } from './ContentDialog'
import { ContentHooks } from './ContentHooks'
import { ContentResults } from './ContentResults'
import { invalidatePerformance } from '../../../lib/performance'
import { RoutineStrip } from './RoutineStrip'
import { IdeaStudio } from './studio/IdeaStudio'
import { StarterBank } from './studio/StarterBank'
import { ReadyStrip } from './studio/Suggestions'
import './crm.css'
import './content.css'

// Content management (PDF task 15): the idea bank, the hook bank, scripts, shoot and publish days, and the numbers of
// every post. The page first says what to do now (late posts, today's post, a shoot, numbers to write), then the work.

type View = 'board' | 'calendar' | 'hooks' | 'results'
type Toast = { text: string; action?: { label: string; run: () => void } }
type DialogState = { id: string | null; preset?: Partial<ContentFields>; focus?: DialogFocus; from?: Suggestion }
type ItemResponse = { item: ContentItem; existed?: boolean }
type Quick = Partial<Pick<ContentFields, 'stage' | 'publishOn' | 'shootOn'>> & { toTop?: boolean }
type Todo = { key: string; tone: 'late' | 'today' | 'soon' | 'numbers' | 'plan'; icon: IconName; tag: string; title: string; text: string; item?: ContentItem; action: TodoAction }
/** What the button of a to-do does; it runs on the click (the list itself is only data). */
type TodoAction = { label: string } & ({ kind: 'move'; stage: ContentStage } | { kind: 'open'; focus?: DialogFocus } | { kind: 'calendar' } | { kind: 'add' })

const VIEW_KEY = 'content-view'
const VIEWS: { id: View; label: string; icon: IconName }[] = [
  { id: 'board', label: 'לוח', icon: 'layers' },
  { id: 'calendar', label: 'יומן', icon: 'calendar' },
  { id: 'hooks', label: 'הוקים', icon: 'sparkles' },
  { id: 'results', label: 'ביצועים', icon: 'chart' },
]
const TODO_SHOWN = 4
/** Numbers are asked for from 2 days after a post went out, for a month. */
const NUMBERS_FROM = 2
const NUMBERS_UNTIL = 30

const readView = (): View => {
  const v = localStorage.getItem(VIEW_KEY)
  return v === 'calendar' || v === 'hooks' || v === 'results' ? v : 'board'
}

const phoneQuery = typeof window !== 'undefined' ? window.matchMedia('(max-width: 760px)') : null
const subscribePhone = (cb: () => void) => {
  phoneQuery?.addEventListener('change', cb)
  return () => phoneQuery?.removeEventListener('change', cb)
}
const usePhone = () => useSyncExternalStore(subscribePhone, () => phoneQuery?.matches ?? false)

const quote = (title: string) => `״${title}״`

export function ContentPage() {
  const phone = usePhone()
  const [items, setItems] = useState<ContentItem[] | null>(null)
  const [hooks, setHooks] = useState<ContentHook[]>([])
  const [today, setToday] = useState('')
  const [max, setMax] = useState({ items: 2000, hooks: 500 })
  const [loadError, setLoadError] = useState<string | null>(null)

  const [view, setView] = useState<View>(readView)
  const [query, setQuery] = useState('')
  const [allTodo, setAllTodo] = useState(false)
  const [dialog, setDialog] = useState<DialogState | null>(null)
  const [toast, setToast] = useState<Toast | null>(null)
  const [ideaStudio, setIdeaStudio] = useState(false)

  const [add, setAdd] = useState({ title: '', format: 'reel' as ContentFormat })
  const [addError, setAddError] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const addTitle = useRef<HTMLInputElement>(null)
  const work = useRef<HTMLElement>(null)
  const routine = useRoutine()

  // The notes on a card read the counted comparison: a changed post means it is counted again.
  useEffect(() => invalidatePerformance(), [items])

  useEffect(() => {
    api<{ items: ContentItem[]; hooks: ContentHook[]; today: string; max: { items: number; hooks: number } }>('/me/content')
      .then((res) => {
        setItems(res.items)
        setHooks(res.hooks)
        setToday(res.today)
        setMax(res.max)
        // A link from the modeling library (?card=<id>) opens that card, once: the mark leaves the address.
        const card = new URLSearchParams(window.location.search).get('card')
        if (card) window.history.replaceState(window.history.state, '', window.location.pathname)
        if (card && res.items.some((item) => item.id === card)) setDialog({ id: card })
      })
      .catch((err) => setLoadError(errorMessage(err)))
  }, [])

  useEffect(() => {
    if (!toast) return
    const t = window.setTimeout(() => setToast(null), 7000)
    return () => window.clearTimeout(t)
  }, [toast])

  useEffect(() => localStorage.setItem(VIEW_KEY, view), [view])

  // ---------- Changes ----------

  // The changes of one item go to the server one after another, so an undo never overtakes the change it undoes.
  // Only the answer to the last change of an item is put on the screen.
  const queue = useRef(new Map<string, { chain: Promise<unknown>; last: number }>())
  function send(id: string, body?: Record<string, unknown>) {
    const entry = queue.current.get(id) ?? { chain: Promise.resolve(), last: 0 }
    const n = entry.last + 1
    const request = entry.chain.catch(() => undefined).then(() => api<ItemResponse>(`/me/content/${id}`, { method: 'PATCH', body }))
    queue.current.set(id, { chain: request, last: n })
    return { request, isLast: () => queue.current.get(id)?.last === n }
  }

  const replace = (item: ContentItem) => setItems((list) => list?.map((i) => (i.id === item.id ? item : i)) ?? list)

  /** A post that goes out gets its day: today, unless it was planned for a day that already passed. */
  const outDay = (item: ContentItem) => (item.publishOn && item.publishOn <= today ? item.publishOn : today)

  /** A quick change (a stage, a day). The screen and the toast change at once; an error puts the item back. */
  async function quick(item: ContentItem, changes: Quick, note?: Toast) {
    const { toTop, ...fields } = changes
    setItems((list) => {
      if (!list) return list
      const stage = fields.stage ?? item.stage
      const rank = toTop ? Math.min(0, ...list.filter((i) => i.stage === stage).map((i) => i.rank)) - 1 : item.rank
      const publishOn = stage === 'published' && item.stage !== 'published' ? outDay(item) : fields.publishOn !== undefined ? fields.publishOn : item.publishOn
      return list.map((i) => (i.id === item.id ? { ...i, ...fields, stage, publishOn, rank } : i))
    })
    if (note) setToast(note)
    const { request, isLast } = send(item.id, changes)
    try {
      const res = await request
      if (isLast()) replace(res.item)
    } catch (err) {
      if (isLast()) {
        replace(item)
        setToast({ text: errorMessage(err) })
      }
    }
  }

  function move(item: ContentItem, stage: ContentStage, toTop = false) {
    if (stage === item.stage) return
    const moved: ContentItem = { ...item, stage, publishOn: stage === 'published' ? outDay(item) : item.publishOn }
    const undo = { label: 'ביטול', run: () => void quick(moved, { stage: item.stage, publishOn: item.publishOn }) }
    const t = quote(item.title)
    const note: Toast =
      stage === 'script' && !item.script
        ? { text: `${t} עבר לתסריטים`, action: { label: 'כתיבת התסריט', run: () => setDialog({ id: item.id, focus: 'script' }) } }
        : stage === 'shoot' && !item.shootOn
          ? { text: `${t} מוכן לצילום. מתי מצלמים?`, action: { label: 'הכנה לצילום', run: () => setDialog({ id: item.id, focus: 'shoot' }) } }
          : stage === 'published'
            ? { text: `${t} פורסם. בעוד יומיים רשמו כמה צפיות ופניות הוא הביא.`, action: undo }
            : { text: `${t}: ${CONTENT_STAGE_LABEL[stage]}`, action: undo }
    void quick(item, { stage, ...(toTop ? { toTop } : {}) }, note)
  }

  function plan(item: ContentItem, day: string) {
    const moved = { ...item, publishOn: day }
    void quick(item, { publishOn: day }, {
      text: `${quote(item.title)} ייצא ${nearDay(day, today) === dayLabel(day) ? `ב־${dayLabel(day)}` : nearDay(day, today)}`,
      action: { label: 'ביטול', run: () => void quick(moved, { publishOn: item.publishOn }) },
    })
  }

  async function saveDialog(item: ContentItem | null, fields: Partial<ContentFields>, options: { stay?: boolean } = {}) {
    // "מעבר לשלב הצילום" saves the card and leaves it open, on the shoot prep.
    const toShoot = options.stay && fields.stage === 'shoot'
    if (item) {
      const { request, isLast } = send(item.id, fields)
      const res = await request
      if (isLast()) replace(res.item)
      setToast({ text: toShoot ? `${quote(res.item.title)} עבר לשלב הצילום` : `${quote(res.item.title)} נשמר` })
    } else {
      const res = await api<ItemResponse>('/me/content', { method: 'POST', body: fields })
      // The idea bank has no duplicates: the same idea again points to the one that exists.
      if (res.existed) {
        setDialog({ id: res.item.id })
        setToast({ text: `${quote(res.item.title)} כבר בבנק. פתחנו אותו.` })
        return
      }
      setItems((list) => [res.item, ...(list ?? [])])
      setToast({ text: toShoot ? `${quote(res.item.title)} נשמר, בשלב הצילום` : `נוסף: ${quote(res.item.title)}` })
      // A new card that stays open continues as the saved card.
      if (options.stay) {
        setDialog({ id: res.item.id, focus: 'shoot' })
        return
      }
    }
    if (!options.stay) setDialog(null)
  }

  /** A ready idea goes into the bank as it is. */
  async function addSuggestion(idea: Suggestion) {
    try {
      const res = await api<ItemResponse>('/me/content', { method: 'POST', body: { ...suggestionFields(idea), format: 'reel' } })
      usedSuggestion(idea, res.item.title)
      if (!res.existed) setItems((list) => [res.item, ...(list ?? [])])
      setToast({
        text: res.existed ? `${quote(res.item.title)} כבר בבנק` : `נוסף לבנק: ${quote(res.item.title)}`,
        action: { label: 'פתיחה', run: () => setDialog({ id: res.item.id }) },
      })
    } catch (err) {
      setToast({ text: errorMessage(err) })
    }
  }

  async function removeItem(item: ContentItem) {
    await api<{ ok: boolean }>(`/me/content/${item.id}`, { method: 'DELETE' })
    queue.current.delete(item.id)
    setItems((list) => list?.filter((i) => i.id !== item.id) ?? list)
    setDialog(null)
    setToast({ text: `${quote(item.title)} נמחק` })
  }

  async function addHook(text: string, meta: HookMeta = {}) {
    const res = await api<{ hook: ContentHook }>('/me/content/hooks', { method: 'POST', body: { text, ...meta } })
    setHooks((hs) => [res.hook, ...hs.filter((h) => h.id !== res.hook.id)])
    return res.hook
  }

  async function editHook(hook: ContentHook, text: string) {
    const res = await api<{ hook: ContentHook }>(`/me/content/hooks/${hook.id}`, { method: 'PATCH', body: { text } })
    setHooks((hs) => hs.map((h) => (h.id === hook.id ? res.hook : h)))
  }

  async function deleteHook(hook: ContentHook) {
    await api<{ ok: boolean }>(`/me/content/hooks/${hook.id}`, { method: 'DELETE' })
    setHooks((hs) => hs.filter((h) => h.id !== hook.id))
    setToast({ text: 'ההוק נמחק', action: { label: 'ביטול', run: () => void addHook(hook.text, { origin: hook.origin, templateId: hook.templateId }).catch((err) => setToast({ text: errorMessage(err) })) } })
  }

  async function quickAdd(e: FormEvent) {
    e.preventDefault()
    const title = add.title.trim()
    if (!title) {
      setAddError('כתבו את הרעיון, גם במשפט אחד')
      addTitle.current?.focus()
      return
    }
    setAdding(true)
    setAddError(null)
    try {
      const res = await api<ItemResponse>('/me/content', { method: 'POST', body: { title, format: add.format, source: { kind: 'own', label: '' } } })
      if (!res.existed) setItems((list) => [res.item, ...(list ?? [])])
      // The kind stays: a few ideas in a row are often of the same kind.
      setAdd((a) => ({ ...a, title: '' }))
      setToast({
        text: res.existed ? `${quote(res.item.title)} כבר בבנק` : `נוסף לבנק: ${quote(res.item.title)}`,
        action: { label: res.existed ? 'פתיחה' : 'עוד פרטים', run: () => setDialog({ id: res.item.id }) },
      })
      addTitle.current?.focus()
    } catch (err) {
      setAddError(errorMessage(err))
    } finally {
      setAdding(false)
    }
  }

  const openItem = (item: ContentItem, focus?: DialogFocus) => setDialog({ id: item.id, focus })

  function runTodo({ action, item }: Todo) {
    if (action.kind === 'move' && item) move(item, action.stage)
    else if (action.kind === 'open' && item) openItem(item, action.focus)
    else if (action.kind === 'calendar') {
      setView('calendar')
      work.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    } else if (action.kind === 'add') addTitle.current?.focus()
  }

  // ---------- Loading ----------

  if (loadError) {
    return (
      <div className="metric metric--biz crm cnt">
        <BusinessTabs />
        <div className="alert alert--error">
          <Icon name="alert" size={18} /> {loadError}
        </div>
      </div>
    )
  }
  if (!items) {
    return (
      <div className="metric metric--biz crm cnt">
        <BusinessTabs />
        <div className="page-loader">
          <span className="spinner" />
        </div>
      </div>
    )
  }

  // ---------- Numbers on top ----------

  const month = today.slice(0, 7)
  const monthName = monthLabel(month).split(' ')[0]
  const ideas = items.filter((i) => i.stage === 'idea').length
  const inWork = items.filter((i) => CONTENT_OPEN.includes(i.stage))
  const outNow = items.filter((i) => i.stage === 'published' && i.publishOn?.startsWith(month))
  const outBefore = items.filter((i) => i.stage === 'published' && i.publishOn?.startsWith(addDays(`${month}-01`, -1).slice(0, 7))).length
  const counted = outNow.filter((i) => i.stats.views !== null)
  const viewsNow = counted.reduce((sum, i) => sum + i.stats.views!, 0)
  const leadsNow = outNow.reduce((sum, i) => sum + (i.stats.leads ?? 0), 0)
  const late = items.filter((i) => isLate(i, today))
  const shootN = inWork.filter((i) => i.stage === 'shoot').length
  const editN = inWork.filter((i) => i.stage === 'edit').length
  const scriptN = inWork.length - shootN - editN

  // ---------- What to do now ----------

  const tomorrow = addDays(today, 1)
  const todo: Todo[] = []
  for (const item of [...late].sort((a, b) => a.publishOn!.localeCompare(b.publishOn!))) {
    todo.push({
      key: `late-${item.id}`,
      tone: 'late',
      icon: 'alert',
      tag: 'באיחור',
      title: item.title,
      text: `היה אמור לצאת ב־${dayLabel(item.publishOn!)}, ועדיין בשלב ${CONTENT_STAGE_LABEL[item.stage]}`,
      item,
      action: item.stage === 'edit' ? { label: 'פורסם', kind: 'move', stage: 'published' } : { label: 'יום חדש', kind: 'open', focus: 'publish' },
    })
  }
  for (const item of items.filter((i) => i.stage !== 'published' && i.publishOn === today)) {
    todo.push({
      key: `today-${item.id}`,
      tone: 'today',
      icon: 'megaphone',
      tag: 'לפרסם היום',
      title: item.title,
      text: item.stage === 'edit' ? 'מוכן? פרסמו וסמנו כאן' : `מתוכנן להיום, ועדיין בשלב ${CONTENT_STAGE_LABEL[item.stage]}`,
      item,
      action: { label: 'פורסם', kind: 'move', stage: 'published' },
    })
  }
  const shoots = items.filter((i) => (i.stage === 'idea' || i.stage === 'script' || i.stage === 'shoot') && i.shootOn && i.shootOn <= tomorrow)
  for (const item of shoots.sort((a, b) => a.shootOn!.localeCompare(b.shootOn!))) {
    const day = item.shootOn!
    todo.push({
      key: `shoot-${item.id}`,
      tone: 'soon',
      icon: 'video',
      tag: day === today ? 'צילום היום' : day === tomorrow ? 'צילום מחר' : 'צילמתם?',
      title: item.title,
      text: day < today ? `יום הצילום היה ב־${dayLabel(day)}` : item.script ? 'התסריט מוכן' : 'עוד אין תסריט. כתבו אותו לפני הצילום',
      item,
      action: day <= today && item.script ? { label: 'צולם', kind: 'move', stage: 'edit' } : { label: item.script ? 'לתסריט' : 'כתיבת התסריט', kind: 'open', focus: 'script' },
    })
  }
  for (const item of items.filter((i) => {
    if (i.stage !== 'published' || !i.publishOn || i.stats.views !== null) return false
    const age = daysBetween(i.publishOn, today)
    return age >= NUMBERS_FROM && age <= NUMBERS_UNTIL
  })) {
    todo.push({
      key: `numbers-${item.id}`,
      tone: 'numbers',
      icon: 'chart',
      tag: 'מספרים',
      title: item.title,
      text: `פורסם ב־${dayLabel(item.publishOn!)}. כמה צפיות ופניות הוא הביא?`,
      item,
      action: { label: 'רישום מספרים', kind: 'open', focus: 'stats' },
    })
  }
  const week = addDays(today, 7)
  const plannedSoon = items.some((i) => i.stage !== 'published' && i.publishOn && i.publishOn >= today && i.publishOn <= week)
  if (!plannedSoon && items.length > 0) {
    todo.push({
      key: 'plan',
      tone: 'plan',
      icon: 'calendar',
      tag: 'השבוע',
      title: 'אין פוסט מתוכנן לשבוע הקרוב',
      text: ideas + inWork.length > 0 ? 'בחרו רעיון מהבנק וקבעו לו יום פרסום' : 'הוסיפו רעיון וקבעו לו יום',
      action: { label: 'לתכנון ביומן', kind: 'calendar' },
    })
  }
  if (ideas === 0 && items.length > 0) {
    todo.push({
      key: 'ideas',
      tone: 'plan',
      icon: 'bulb',
      tag: 'רעיונות',
      title: 'בנק הרעיונות ריק',
      text: 'רשמו 3 רעיונות חדשים, גם במשפט אחד. שאלות של לקוחות הן מקור מצוין.',
      action: { label: 'רעיון חדש', kind: 'add' },
    })
  }
  const shownTodo = allTodo ? todo : todo.slice(0, TODO_SHOWN)
  const next = items.filter((i) => i.stage !== 'published' && i.publishOn && i.publishOn >= today).sort((a, b) => a.publishOn!.localeCompare(b.publishOn!))[0]

  const searched = view === 'board' ? items.filter((i) => matchesContent(i, query)) : items
  // The hooks that the customer wrote on their cards: the hook warehouse shows them under "שכתבתי בעצמי".
  const pastHooks = [...new Set(items.map((i) => i.hook.trim()).filter(Boolean))]
  const dialogItem = dialog?.id ? (items.find((i) => i.id === dialog.id) ?? null) : null

  return (
    <div className="metric metric--biz crm cnt">
      <BusinessTabs />

      <header className="tool-head">
        <div className="tool-head__text">
          <span className="gta-eyebrow">ניהול תוכן</span>
          <h1 className="gta-title">מרעיון ועד פוסט שמביא פניות</h1>
          <p>שמרו כל רעיון והוק, כתבו תסריט, קבעו יום צילום ויום פרסום, ורשמו מה כל פוסט הביא. ככה תדעו מה לצלם עכשיו ומה עובד.</p>
        </div>
        <div className="tool-head__actions">
          <Link className="btn btn--outline" to="/business/content/modeling">
            <Icon name="video" size={17} />
            מידול תוכן
          </Link>
          <button type="button" className="btn btn--game" onClick={() => setDialog({ id: null })} disabled={items.length >= max.items}>
            <Icon name="plus" size={17} />
            רעיון חדש
          </button>
          <button type="button" className="btn btn--ghost-light" onClick={() => setIdeaStudio(true)} disabled={items.length >= max.items}>
            <Icon name="bulb" size={17} />
            אין לי רעיון לתוכן
          </button>
        </div>
      </header>

      <ul className="stat-row tool-stats">
        <li>
          <small>בבנק הרעיונות</small>
          <b>{ideas}</b>
          <span>{hooks.length ? `ועוד ${hooks.length} הוקים שמורים` : 'כל רעיון שעולה, ישר לכאן'}</span>
        </li>
        <li>
          <small>בעבודה</small>
          <b>{inWork.length}</b>
          <span>{inWork.length ? [scriptN && `${scriptN} בתסריט`, shootN && `${shootN} לצילום`, editN && `${editN} בעריכה`].filter(Boolean).join(' · ') : 'העבירו רעיון לתסריט'}</span>
        </li>
        <li>
          <small>פורסמו ב{monthName}</small>
          <b>{outNow.length}</b>
          {late.length > 0 ? (
            <span className="crm-stat-late">
              <Icon name="alert" size={14} />
              {late.length === 1 ? 'אחד באיחור' : `${late.length} באיחור`}
            </span>
          ) : (
            <span>{outBefore ? `בחודש שעבר: ${outBefore}` : 'אף פוסט לא באיחור'}</span>
          )}
        </li>
        <li>
          <small>צפיות ב{monthName}</small>
          <b>{counted.length ? shortCount(viewsNow) : '—'}</b>
          <span>
            {leadsNow > 0
              ? `ו־${leadsText(leadsNow)} מהתוכן`
              : outNow.length > counted.length
                ? outNow.length - counted.length === 1
                  ? 'חסרים מספרים לפוסט אחד'
                  : `חסרים מספרים ל־${outNow.length - counted.length} פוסטים`
                : 'רשמו מספרים אחרי כל פרסום'}
          </span>
        </li>
      </ul>

      {/* ---------- What to do now ---------- */}
      {todo.length > 0 ? (
        <section className="panel crm-today cnt-now" aria-labelledby="cnt-now-title">
          <header className="panel__head">
            <div>
              <h2 id="cnt-now-title">
                <Icon name="target" size={20} />
                מה עושים עכשיו
              </h2>
              <p>{todo.length === 1 ? 'דבר אחד מחכה לכם.' : `${todo.length} דברים מחכים לכם. מתחילים מהראשון.`}</p>
            </div>
          </header>
          <ul className="cnt-now__list">
            {shownTodo.map((t) => (
              <li key={t.key} className={`cnt-now__item cnt-now__item--${t.tone}`}>
                <span className="cnt-now__tag">
                  <Icon name={t.icon} size={14} />
                  {t.tag}
                </span>
                {t.item ? (
                  <button type="button" className="cnt-now__what" onClick={() => openItem(t.item!)}>
                    <b>{t.title}</b>
                    <span>{t.text}</span>
                  </button>
                ) : (
                  <span className="cnt-now__what">
                    <b>{t.title}</b>
                    <span>{t.text}</span>
                  </span>
                )}
                <button type="button" className="btn btn--sm btn--primary cnt-now__go" onClick={() => runTodo(t)}>
                  {t.action.label}
                </button>
              </li>
            ))}
          </ul>
          {todo.length > TODO_SHOWN && (
            <button type="button" className="crm-more" onClick={() => setAllTodo((a) => !a)}>
              {allTodo ? 'פחות' : `הצגת כל ${todo.length}`}
            </button>
          )}
        </section>
      ) : (
        items.length > 0 && (
          <p className="tool-note">
            <Icon name="check" size={18} />
            <span>
              הכול בזמן.{' '}
              {next ? `הבא בתור: ${quote(next.title)}, ${nearDay(next.publishOn!, today) === dayLabel(next.publishOn!) ? `ב־${dayLabel(next.publishOn!)}` : nearDay(next.publishOn!, today)}.` : ''}
            </span>
          </p>
        )
      )}

      {/* ---------- The weekly routine (lesson 07) and the hook practice (lesson 12) ---------- */}
      <RoutineStrip stamp={`${items.length}:${inWork.length}:${scriptN}:${editN}:${outNow.length}`} />

      {/* ---------- The first idea bank, built when the avatar is approved ---------- */}
      <StarterBank
        items={items}
        phone={phone}
        full={items.length >= max.items}
        onReload={() => api<{ items: ContentItem[] }>('/me/content').then((res) => setItems(res.items))}
        onOpen={openItem}
        onWrite={(item) => {
          move(item, 'script', true)
          setDialog({ id: item.id, focus: 'script' })
        }}
      />

      {/* ---------- Ideas that the system made from the customer's own material ---------- */}
      <ReadyStrip
        phone={phone}
        disabled={items.length >= max.items}
        onAdd={addSuggestion}
        onOpen={(idea) => setDialog({ id: null, preset: { ...suggestionFields(idea), format: 'reel' }, from: idea })}
      />

      {/* ---------- The work: quick add, then the board, the calendar, the hooks or the results ---------- */}
      <section ref={work} className="panel crm-list cnt-work" aria-label="התוכן">
        <form className="cnt-add" onSubmit={quickAdd} noValidate>
          <span className="crm-add__title">
            <Icon name="bulb" size={16} />
            רעיון מהיר
          </span>
          <input
            ref={addTitle}
            className="input cnt-add__title"
            placeholder="רעיון לפוסט, במשפט אחד"
            aria-label="רעיון לפוסט"
            maxLength={120}
            value={add.title}
            onChange={(e) => {
              setAdd((a) => ({ ...a, title: e.target.value }))
              setAddError(null)
            }}
          />
          <select className="select cnt-add__format" aria-label="סוג" value={add.format} onChange={(e) => setAdd((a) => ({ ...a, format: e.target.value as ContentFormat }))}>
            {CONTENT_FORMATS.map((f) => (
              <option key={f} value={f}>
                {CONTENT_FORMAT_LABEL[f]}
              </option>
            ))}
          </select>
          <button type="submit" className="btn btn--primary cnt-add__go" disabled={adding || items.length >= max.items}>
            לבנק
          </button>
          {addError && (
            <p className="field__error crm-add__error" role="alert">
              {addError}
            </p>
          )}
        </form>

        <div className="crm-bar cnt-bar">
          <div className="crm-view cnt-views" role="group" aria-label="תצוגה">
            {VIEWS.map((v) => (
              <button key={v.id} type="button" className={view === v.id ? 'is-on' : ''} aria-pressed={view === v.id} onClick={() => setView(v.id)}>
                <Icon name={v.icon} size={16} />
                {v.label}
              </button>
            ))}
          </div>
          {view === 'board' && items.length > 0 && (
            <label className="crm-search">
              <Icon name="search" size={17} />
              <input type="search" className="input" placeholder="חיפוש ברעיונות ובתסריטים" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="חיפוש בתוכן" />
            </label>
          )}
        </div>

        {view === 'board' &&
          (items.length === 0 ? (
            <div className="crm-empty">
              <Icon name="bulb" size={28} />
              <b>עוד אין רעיונות</b>
              <p>התחילו מרעיון אחד: שאלה שלקוחות שואלים שוב ושוב, טעות שאתם רואים אצלם, או סיפור מהעבודה של השבוע. משפט אחד מספיק.</p>
              <button type="button" className="btn btn--sm btn--ghost-light" onClick={() => setIdeaStudio(true)}>
                <Icon name="bulb" size={15} />
                אין לי רעיון? חמש שיטות למצוא
              </button>
            </div>
          ) : (
            <>
              {query.trim() && searched.length === 0 && (
                <p className="crm-nothing">
                  אין רעיונות שמתאימים לחיפוש.{' '}
                  <button type="button" className="crm-link" onClick={() => setQuery('')}>
                    ניקוי החיפוש
                  </button>
                </p>
              )}
              <ContentBoard items={searched} today={today} phone={phone} onOpen={openItem} onMove={move} />
            </>
          ))}
        {view === 'calendar' && (
          <ContentCalendar
            items={items}
            today={today}
            windows={routine?.windows}
            onOpen={openItem}
            onNew={(day) => setDialog({ id: null, preset: day < today ? { stage: 'published', publishOn: day } : { publishOn: day } })}
            onPlan={plan}
          />
        )}
        {view === 'hooks' && (
          <ContentHooks
            hooks={hooks}
            pastHooks={pastHooks}
            items={items}
            max={max.hooks}
            onAdd={addHook}
            onEdit={editHook}
            onDelete={deleteHook}
            onUse={(text, templateId = null) => setDialog({ id: null, preset: { hook: text, hookTemplateId: templateId } })}
            onToast={(text) => setToast({ text })}
          />
        )}
        {view === 'results' && <ContentResults items={items} today={today} phone={phone} onOpen={openItem} />}
      </section>

      <p className="tool-note">
        <Icon name="file" size={18} />
        <span>
          המסמכים מהשיעורים (מחברת התסריטים, בנק הרעיונות ובנק ההוקים) שמורים ב<Link to="/business/docs">מסמכי העסק</Link>. כאן מנהלים את העבודה עצמה: מה מצלמים, מתי מפרסמים ומה
          עבד.
        </span>
      </p>

      {dialog && (dialog.id === null || dialogItem) && (
        <ContentDialog
          key={dialog.id ?? 'new'}
          item={dialogItem}
          preset={dialog.preset}
          from={dialog.from}
          focus={dialog.focus}
          today={today}
          hooks={hooks}
          pastHooks={pastHooks}
          phone={phone}
          onClose={() => setDialog(null)}
          onSave={(fields, options) => saveDialog(dialogItem, fields, options)}
          onDelete={() => removeItem(dialogItem!)}
          onSaveHook={addHook}
        />
      )}

      {ideaStudio && (
        <IdeaStudio
          taken={items.map((i) => i.title)}
          onClose={() => setIdeaStudio(false)}
          onAdded={(res: BulkResult, close) => {
            setItems((old) => (old ? [...res.items, ...old] : old))
            if (close) {
              setIdeaStudio(false)
              setToast({ text: addedText(res) })
            }
          }}
        />
      )}

      {toast && (
        <div className="tool-toast" role="status">
          <span>{toast.text}</span>
          {toast.action && (
            <button
              type="button"
              className="btn btn--sm btn--ghost-light"
              onClick={() => {
                toast.action!.run()
                setToast(null)
              }}
            >
              {toast.action.label}
            </button>
          )}
        </div>
      )}
    </div>
  )
}
