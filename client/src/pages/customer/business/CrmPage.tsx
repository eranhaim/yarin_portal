import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type FormEvent } from 'react'
import { Link } from 'react-router'
import { Icon } from '../../../components/Icon'
import { api, errorMessage } from '../../../lib/api'
import {
  CRM_LOST_REASON_LABEL,
  CRM_OPEN,
  CRM_SOURCE_LABEL,
  CRM_SOURCES,
  CRM_STATUS_LABEL,
  CRM_STATUSES,
  dayLabel,
  daysBetween,
  downloadCsv,
  isDue,
  israelDay,
  matchesSearch,
  parseAmount,
} from '../../../lib/business'
import { formatShekels, monthLabel } from '../../../lib/game'
import type { CrmLead, CrmSource, CrmStatus } from '../../../lib/types'
import { useCustomer } from '../customerContext'
import { BusinessTabs } from './BusinessTabs'
import type { SendActivity } from './CrmActivity'
import { CrmBoard } from './CrmBoard'
import { CrmDialog, type LeadFields } from './CrmDialog'
import { CrmNumbers } from './CrmNumbers'
import { FollowUp, PhoneActions, PhoneText, StageSelect, StatusTag } from './CrmParts'
import './crm.css'

// The CRM: everyone who asked about the business, from the first message to a closed deal.
// The numbers of each month (new leads, meetings and offers, closed deals and their value) go to the business
// metric by themselves; a number that the customer typed in the monthly update stays theirs, so nothing counts twice.

type View = 'table' | 'board'
type StatusFilter = 'open' | 'all' | CrmStatus
type SortKey = 'received' | 'name' | 'value' | 'follow' | 'contact'
type Toast = { text: string; action?: { label: string; run: () => void } }
/** `funnel` says that the numbers of the business metric changed. */
type LeadResponse = { lead: CrmLead; funnel: boolean }

const PAGE = 100
const TODAY_SHOWN = 6
const VIEW_KEY = 'crm-view'
/** How long the page waits after the last change before it asks for the new game summary. */
const GAME_DELAY = 1500

const phoneQuery = typeof window !== 'undefined' ? window.matchMedia('(max-width: 760px)') : null
const subscribePhone = (cb: () => void) => {
  phoneQuery?.addEventListener('change', cb)
  return () => phoneQuery?.removeEventListener('change', cb)
}
const usePhone = () => useSyncExternalStore(subscribePhone, () => phoneQuery?.matches ?? false)

const NEXT_DAYS: { label: string; days: number }[] = [
  { label: 'מחר', days: 1 },
  { label: '3 ימים', days: 3 },
  { label: 'שבוע', days: 7 },
]

type Sort = { key: SortKey; dir: 1 | -1 }

/** A column head that sorts the table; a second click turns the order around. */
function SortHead({ k, sort, onSort, children, className }: { k: SortKey; sort: Sort; onSort: (key: SortKey) => void; children: string; className?: string }) {
  const on = sort.key === k
  return (
    <th scope="col" aria-sort={on ? (sort.dir === 1 ? 'ascending' : 'descending') : undefined} className={className}>
      <button type="button" className="crm-sort" onClick={() => onSort(k)}>
        {children}
        {on && <Icon name={sort.dir === 1 ? 'arrowUp' : 'arrowDown'} size={13} />}
      </button>
    </th>
  )
}

export function CrmPage() {
  const { refreshGame } = useCustomer()
  const phone = usePhone()
  const [leads, setLeads] = useState<CrmLead[] | null>(null)
  const [today, setToday] = useState(() => israelDay())
  const [max, setMax] = useState(3000)
  const [loadError, setLoadError] = useState<string | null>(null)

  const [query, setQuery] = useState('')
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('open')
  const [source, setSource] = useState<'all' | CrmSource>('all')
  const [view, setView] = useState<View>(() => (localStorage.getItem(VIEW_KEY) === 'board' ? 'board' : 'table'))
  const [sort, setSort] = useState<Sort>({ key: 'received', dir: -1 })
  const [limit, setLimit] = useState(PAGE)
  const [allToday, setAllToday] = useState(false)

  /** The open card: the id of a lead, or null for a new lead. */
  const [dialog, setDialog] = useState<{ id: string | null } | null>(null)
  const [toast, setToast] = useState<Toast | null>(null)

  const [add, setAdd] = useState({ name: '', phone: '', source: 'other' as CrmSource, want: '', value: '' })
  const [addError, setAddError] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const addName = useRef<HTMLInputElement>(null)

  useEffect(() => {
    api<{ leads: CrmLead[]; today: string; max: number }>('/me/crm')
      .then((res) => {
        setLeads(res.leads)
        setToday(res.today)
        setMax(res.max)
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

  // The game summary is slow to build: after a few quick changes, the page asks for it once.
  const pending = useRef({ timer: 0 })
  const funnelChanged = useCallback(() => {
    window.clearTimeout(pending.current.timer)
    pending.current.timer = window.setTimeout(() => {
      pending.current.timer = 0
      void refreshGame()
    }, GAME_DELAY)
  }, [refreshGame])
  useEffect(() => {
    const p = pending.current
    return () => {
      // Leaving the page before the wait is over: the metric gets the new numbers now.
      if (p.timer) {
        window.clearTimeout(p.timer)
        void refreshGame()
      }
    }
  }, [refreshGame])

  // The changes of one lead go to the server one after another, so an undo never overtakes the change it undoes.
  // Only the answer to the last change of a lead is put on the screen.
  const queue = useRef(new Map<string, { chain: Promise<unknown>; last: number }>())
  function send(id: string, body: Record<string, unknown> | undefined, path = '', method: 'PATCH' | 'POST' | 'DELETE' = 'PATCH') {
    const entry = queue.current.get(id) ?? { chain: Promise.resolve(), last: 0 }
    const n = entry.last + 1
    const request = entry.chain.catch(() => undefined).then(() => api<LeadResponse>(`/me/crm/${id}${path}`, { method, body }))
    queue.current.set(id, { chain: request, last: n })
    return { request, isLast: () => queue.current.get(id)?.last === n }
  }

  const replace = (lead: CrmLead) => setLeads((ls) => ls?.map((l) => (l.id === lead.id ? lead : l)) ?? ls)

  /** A quick change (a stage, a follow-up day). The screen and the toast change at once; an error puts the lead back. */
  async function quick(lead: CrmLead, changes: Partial<LeadFields> & { toTop?: boolean }, toast?: Toast) {
    const { toTop, ...fields } = changes
    setLeads((ls) => {
      if (!ls) return ls
      const status = fields.status ?? lead.status
      const rank = toTop ? Math.min(0, ...ls.filter((l) => l.status === status).map((l) => l.rank)) - 1 : lead.rank
      return ls.map((l) => (l.id === lead.id ? { ...l, ...fields, rank } : l))
    })
    if (toast) setToast(toast)
    const { request, isLast } = send(lead.id, changes)
    try {
      const res = await request
      if (isLast()) replace(res.lead)
      if (res.funnel) funnelChanged()
    } catch (err) {
      if (isLast()) {
        replace(lead)
        setToast({ text: errorMessage(err) })
      }
    }
  }

  function move(lead: CrmLead, status: CrmStatus, toTop = false) {
    if (status === lead.status) return
    const moved = { ...lead, status, lostReason: null }
    const open = () => setDialog({ id: lead.id })
    void quick(
      lead,
      { status, ...(toTop ? { toTop } : {}) },
      status === 'won' && lead.value === null
        ? { text: `${lead.name} נסגר/ה. כמה שווה העסקה?`, action: { label: 'הוספת סכום', run: open } }
        : status === 'lost'
          ? { text: `${lead.name} לא נסגר/ה. מה הסיבה?`, action: { label: 'בחירת סיבה', run: open } }
          : { text: `השלב של ${lead.name}: ${CRM_STATUS_LABEL[status]}`, action: { label: 'ביטול', run: () => void quick(moved, { status: lead.status }) } },
    )
  }

  /** The log and the payments of a lead: they go in the lead's line, and the lead on the screen is the answer. */
  const activity =
    (lead: CrmLead): SendActivity =>
    async (path, method, body) => {
      const { request, isLast } = send(lead.id, body, path, method)
      const res = await request
      if (isLast()) replace(res.lead)
      if (res.funnel) funnelChanged()
    }

  function followUp(lead: CrmLead, day: string | null) {
    const moved = { ...lead, followUpOn: day }
    void quick(lead, { followUpOn: day }, {
      text: day ? `נחזור אל ${lead.name} ב־${dayLabel(day)}` : `${lead.name} יצא/ה מהרשימה של היום`,
      action: { label: 'ביטול', run: () => void quick(moved, { followUpOn: lead.followUpOn }) },
    })
  }

  async function saveDialog(lead: CrmLead | null, fields: Partial<LeadFields>) {
    if (lead) {
      const { request, isLast } = send(lead.id, fields)
      const res = await request
      if (isLast()) replace(res.lead)
      if (res.funnel) funnelChanged()
      setToast({ text: `הפרטים של ${res.lead.name} נשמרו` })
    } else {
      const res = await api<LeadResponse>('/me/crm', { method: 'POST', body: fields })
      setLeads((ls) => [res.lead, ...(ls ?? [])])
      funnelChanged()
      setToast({ text: `נוספה פנייה: ${res.lead.name}` })
    }
    setDialog(null)
  }

  async function removeLead(lead: CrmLead) {
    await api<{ ok: boolean }>(`/me/crm/${lead.id}`, { method: 'DELETE' })
    queue.current.delete(lead.id)
    setLeads((ls) => ls?.filter((l) => l.id !== lead.id) ?? ls)
    funnelChanged()
    setDialog(null)
    setToast({ text: `הפנייה של ${lead.name} נמחקה` })
  }

  async function quickAdd(e: FormEvent) {
    e.preventDefault()
    const value = parseAmount(add.value)
    if (!add.name.trim()) {
      setAddError('כתבו לפחות שם')
      addName.current?.focus()
      return
    }
    if (value === undefined || (value !== null && value < 0)) {
      setAddError('כתבו את השווי במספרים, למשל 4,500')
      return
    }
    setAdding(true)
    setAddError(null)
    try {
      const res = await api<LeadResponse>('/me/crm', {
        method: 'POST',
        body: { name: add.name.trim(), phone: add.phone.trim(), source: add.source, want: add.want.trim(), value: value ?? null },
      })
      setLeads((ls) => [res.lead, ...(ls ?? [])])
      funnelChanged()
      // The source stays: a few leads in a row often come from the same place.
      setAdd((a) => ({ ...a, name: '', phone: '', want: '', value: '' }))
      const visible = statusFilter === 'open' || statusFilter === 'all' || statusFilter === 'new'
      if (!visible) setStatusFilter('open')
      setToast({ text: `נוספה פנייה: ${res.lead.name}`, action: { label: 'עוד פרטים', run: () => setDialog({ id: res.lead.id }) } })
      addName.current?.focus()
    } catch (err) {
      setAddError(errorMessage(err))
    } finally {
      setAdding(false)
    }
  }

  // ---------- What the screen shows ----------

  const searched = useMemo(
    () => (leads ?? []).filter((l) => (source === 'all' || l.source === source) && matchesSearch(l, query)),
    [leads, source, query],
  )

  const counts = useMemo(() => {
    const c: Record<StatusFilter, number> = { open: 0, all: searched.length, new: 0, talking: 0, meeting: 0, won: 0, lost: 0 }
    for (const l of searched) {
      c[l.status]++
      if (CRM_OPEN.includes(l.status)) c.open++
    }
    return c
  }, [searched])

  const listed = useMemo(() => {
    const rows = searched.filter((l) => statusFilter === 'all' || (statusFilter === 'open' ? CRM_OPEN.includes(l.status) : l.status === statusFilter))
    const { key, dir } = sort
    const by = (a: CrmLead, b: CrmLead): number => {
      switch (key) {
        case 'name':
          return a.name.localeCompare(b.name, 'he')
        case 'value':
          return (a.value ?? -1) - (b.value ?? -1)
        case 'follow':
          // Leads with no day always go last.
          if (!a.followUpOn || !b.followUpOn) return (a.followUpOn ? 0 : 1) - (b.followUpOn ? 0 : 1)
          return a.followUpOn.localeCompare(b.followUpOn)
        case 'contact':
          if (!a.lastContactOn || !b.lastContactOn) return (a.lastContactOn ? 0 : 1) - (b.lastContactOn ? 0 : 1)
          return a.lastContactOn.localeCompare(b.lastContactOn)
        case 'received':
          return a.receivedOn.localeCompare(b.receivedOn) || a.createdAt.localeCompare(b.createdAt)
      }
    }
    return rows.sort((a, b) => {
      const order = by(a, b)
      if (key === 'follow' && (!a.followUpOn || !b.followUpOn)) return order
      if (key === 'contact' && (!a.lastContactOn || !b.lastContactOn)) return order
      return order * dir
    })
  }, [searched, statusFilter, sort])

  const due = useMemo(
    () => (leads ?? []).filter((l) => isDue(l, today)).sort((a, b) => a.followUpOn!.localeCompare(b.followUpOn!) || a.rank - b.rank),
    [leads, today],
  )

  if (loadError) {
    return (
      <div className="metric metric--biz crm">
        <BusinessTabs />
        <div className="alert alert--error">
          <Icon name="alert" size={18} /> {loadError}
        </div>
      </div>
    )
  }
  if (!leads) {
    return (
      <div className="metric metric--biz crm">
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
  const open = leads.filter((l) => CRM_OPEN.includes(l.status))
  const openValue = open.reduce((sum, l) => sum + (l.value ?? 0), 0)
  const openPriced = open.filter((l) => l.value !== null).length
  const wonNow = leads.filter((l) => l.status === 'won' && l.wonOn?.startsWith(month))
  const wonValue = wonNow.reduce((sum, l) => sum + (l.value ?? 0), 0)
  const collectedNow = leads.reduce((sum, l) => sum + l.payments.filter((p) => p.on.startsWith(month)).reduce((a, p) => a + p.amount, 0), 0)
  const late = due.filter((l) => l.followUpOn! < today).length
  const upcoming = leads.filter((l) => l.followUpOn && l.followUpOn > today).sort((a, b) => a.followUpOn!.localeCompare(b.followUpOn!))[0]

  const sortBy = (key: SortKey) => setSort((s) => (s.key === key ? { key, dir: s.dir === 1 ? -1 : 1 } : { key, dir: key === 'name' || key === 'follow' || key === 'contact' ? 1 : -1 }))
  function exportCsv() {
    downloadCsv(`leads-${today}.csv`, [
      ['שם', 'טלפון', 'מאיפה הגיעו', 'מה רוצים', 'שווי', 'נגבה', 'שלב', 'למה לא נסגר', 'מתי לחזור', 'קשר אחרון', 'הגיעה ב', 'נסגרה ב', 'הערות'],
      ...listed.map((l) => [
        l.name,
        l.phone,
        CRM_SOURCE_LABEL[l.source],
        l.want,
        l.value,
        l.collected || null,
        CRM_STATUS_LABEL[l.status],
        l.lostReason ? CRM_LOST_REASON_LABEL[l.lostReason] : null,
        l.followUpOn,
        l.lastContactOn,
        l.receivedOn,
        l.wonOn,
        l.notes,
      ]),
    ])
  }

  const openRow = (lead: CrmLead) => setDialog({ id: lead.id })
  const dialogLead = dialog?.id ? (leads?.find((l) => l.id === dialog.id) ?? null) : null
  const filtered = query.trim() !== '' || source !== 'all'
  const shownToday = allToday ? due : due.slice(0, TODAY_SHOWN)
  const chips: StatusFilter[] = ['open', ...CRM_STATUSES, 'all']
  const chipLabel = (f: StatusFilter) => (f === 'open' ? 'פתוחות' : f === 'all' ? 'הכול' : CRM_STATUS_LABEL[f])

  return (
    <div className="metric metric--biz crm">
      <BusinessTabs />

      <header className="tool-head">
        <div className="tool-head__text">
          <span className="gta-eyebrow">CRM ומכירות</span>
          <h1 className="gta-title">כל פנייה, עד שהיא נסגרת</h1>
          <p>רשמו כל מי שפנה אליכם, קבעו מתי לחזור אליו והזיזו אותו בשלבים. המספרים של כל חודש נכנסים לבד למדד העסק.</p>
        </div>
        <div className="tool-head__actions">
          <button type="button" className="btn btn--game" onClick={() => setDialog({ id: null })} disabled={leads.length >= max}>
            <Icon name="plus" size={17} />
            פנייה חדשה
          </button>
        </div>
      </header>

      <ul className="stat-row tool-stats">
        <li>
          <small>פניות פתוחות</small>
          <b>{open.length}</b>
          <span>{leads.length === 0 ? 'עוד אין פניות' : `מתוך ${leads.length} פניות בסך הכול`}</span>
        </li>
        <li>
          <small>שווי בתהליך</small>
          <b>{formatShekels(openValue)}</b>
          <span>{open.length === 0 ? 'אין פניות פתוחות' : openPriced === open.length ? 'כל הפניות הפתוחות עם סכום' : `${openPriced} מתוך ${open.length} פניות עם סכום`}</span>
        </li>
        <li>
          <small>נסגרו ב{monthName}</small>
          <b>{wonNow.length}</b>
          <span>
            {wonNow.length ? `בשווי ${formatShekels(wonValue)}` : 'עוד אין עסקאות החודש'}
            {collectedNow > 0 && ` · נגבו ${formatShekels(collectedNow)}`}
          </span>
        </li>
        <li>
          <small>לחזור היום</small>
          <b>{due.length}</b>
          {late > 0 ? (
            <span className="crm-stat-late">
              <Icon name="alert" size={14} />
              {late === 1 ? 'אחת באיחור' : `${late} באיחור`}
            </span>
          ) : (
            <span>{due.length ? 'אף אחת לא באיחור' : 'אין שיחות שמחכות'}</span>
          )}
        </li>
      </ul>

      {/* ---------- To call today ---------- */}
      {due.length > 0 ? (
        <section className="panel crm-today" aria-labelledby="crm-today-title">
          <header className="panel__head">
            <div>
              <h2 id="crm-today-title">
                <Icon name="phone" size={20} />
                לחזור היום
              </h2>
              <p>אחרי השיחה קבעו מתי לחזור שוב, או סמנו שטיפלתם.</p>
            </div>
          </header>
          <ul className="crm-today__list">
            {shownToday.map((lead) => (
              <li key={lead.id} className="crm-today__item">
                <button type="button" className="crm-today__who" onClick={() => openRow(lead)}>
                  <b>{lead.name}</b>
                  <span>{lead.want || CRM_SOURCE_LABEL[lead.source]}</span>
                </button>
                <span className="crm-today__when">
                  <FollowUp day={lead.followUpOn} today={today} long />
                  <StatusTag status={lead.status} />
                </span>
                <PhoneActions lead={lead} />
                <div className="crm-today__next" role="group" aria-label={`מתי לחזור שוב אל ${lead.name}`}>
                  <span className="crm-today__next-label">שוב בעוד</span>
                  {NEXT_DAYS.map((n) => (
                    <button key={n.days} type="button" className="crm-chip-btn" onClick={() => followUp(lead, israelDay(n.days))}>
                      {n.label}
                    </button>
                  ))}
                  <button type="button" className="crm-chip-btn crm-chip-btn--done" onClick={() => followUp(lead, null)}>
                    <Icon name="check" size={14} />
                    טיפלתי
                  </button>
                </div>
              </li>
            ))}
          </ul>
          {due.length > TODAY_SHOWN && (
            <button type="button" className="crm-more" onClick={() => setAllToday((a) => !a)}>
              {allToday ? 'פחות' : `הצגת כל ${due.length}`}
            </button>
          )}
        </section>
      ) : (
        leads.length > 0 && (
          <p className="tool-note">
            <Icon name="clock" size={18} />
            <span>
              אין שיחות שמחכות להיום.{' '}
              {upcoming
                ? `הבאה בתור: ${upcoming.name}, ${daysBetween(today, upcoming.followUpOn!) === 1 ? 'מחר' : `ב־${dayLabel(upcoming.followUpOn!)}`}.`
                : 'קבעו לכל פנייה מתי לחזור אליה, והיא תופיע כאן ביום הזה.'}
            </span>
          </p>
        )
      )}

      {/* ---------- All the leads ---------- */}
      <section className="panel crm-list" aria-label="כל הפניות">
        <form className="crm-add" onSubmit={quickAdd} noValidate>
          <span className="crm-add__title">
            <Icon name="plus" size={16} />
            הוספה מהירה
          </span>
          <input
            ref={addName}
            className="input crm-add__name"
            placeholder="שם"
            aria-label="שם"
            maxLength={80}
            value={add.name}
            onChange={(e) => setAdd((a) => ({ ...a, name: e.target.value }))}
          />
          <input
            className="input crm-add__phone"
            type="tel"
            placeholder="טלפון"
            aria-label="טלפון"
            maxLength={30}
            value={add.phone}
            onChange={(e) => setAdd((a) => ({ ...a, phone: e.target.value }))}
          />
          <select className="select crm-add__source" aria-label="מאיפה הגיעו" value={add.source} onChange={(e) => setAdd((a) => ({ ...a, source: e.target.value as CrmSource }))}>
            {CRM_SOURCES.map((s) => (
              <option key={s} value={s}>
                {CRM_SOURCE_LABEL[s]}
              </option>
            ))}
          </select>
          <input
            className="input crm-add__want"
            placeholder="מה רוצים?"
            aria-label="מה רוצים"
            maxLength={300}
            value={add.want}
            onChange={(e) => setAdd((a) => ({ ...a, want: e.target.value }))}
          />
          <input
            className="input crm-add__value"
            inputMode="decimal"
            placeholder="שווי ₪"
            aria-label="שווי העסקה בשקלים"
            value={add.value}
            onChange={(e) => setAdd((a) => ({ ...a, value: e.target.value }))}
          />
          <button type="submit" className="btn btn--primary crm-add__go" disabled={adding || leads.length >= max}>
            הוספה
          </button>
          {addError && (
            <p className="field__error crm-add__error" role="alert">
              {addError}
            </p>
          )}
        </form>

        {leads.length === 0 ? (
          <div className="crm-empty">
            <Icon name="users" size={28} />
            <b>עוד אין פניות</b>
            <p>התחילו מהפנייה האחרונה שקיבלתם. שם וטלפון מספיקים, ואת השאר אפשר להשלים אחר כך.</p>
          </div>
        ) : (
          <>
            <div className="crm-bar">
              <label className="crm-search">
                <Icon name="search" size={17} />
                <input type="search" className="input" placeholder="חיפוש לפי שם, טלפון או מילה" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="חיפוש פניות" />
              </label>
              <select className="select crm-bar__source" value={source} onChange={(e) => setSource(e.target.value as 'all' | CrmSource)} aria-label="סינון לפי מקור">
                <option value="all">כל המקורות</option>
                {CRM_SOURCES.map((s) => (
                  <option key={s} value={s}>
                    {CRM_SOURCE_LABEL[s]}
                  </option>
                ))}
              </select>
              <div className="crm-view" role="group" aria-label="תצוגה">
                <button type="button" className={view === 'table' ? 'is-on' : ''} aria-pressed={view === 'table'} onClick={() => setView('table')}>
                  <Icon name="list" size={16} />
                  {phone ? 'רשימה' : 'טבלה'}
                </button>
                <button type="button" className={view === 'board' ? 'is-on' : ''} aria-pressed={view === 'board'} onClick={() => setView('board')}>
                  <Icon name="layers" size={16} />
                  לוח
                </button>
              </div>
              <button type="button" className="btn btn--sm btn--ghost-light crm-bar__csv" onClick={exportCsv} disabled={listed.length === 0}>
                <Icon name="download" size={15} />
                CSV
              </button>
            </div>

            {view === 'table' && (
              <div className="crm-filters" role="group" aria-label="סינון לפי שלב">
                {chips.map((f) => (
                  <button key={f} type="button" className={`crm-filter${statusFilter === f ? ' is-on' : ''}`} aria-pressed={statusFilter === f} onClick={() => setStatusFilter(f)}>
                    {chipLabel(f)}
                    <span>{counts[f]}</span>
                  </button>
                ))}
              </div>
            )}

            {view === 'board' ? (
              <CrmBoard leads={searched} today={today} onOpen={openRow} onMove={move} />
            ) : listed.length === 0 ? (
              <p className="crm-nothing">
                {filtered ? 'אין פניות שמתאימות לחיפוש.' : `אין פניות בשלב "${chipLabel(statusFilter)}".`}{' '}
                {filtered && (
                  <button
                    type="button"
                    className="crm-link"
                    onClick={() => {
                      setQuery('')
                      setSource('all')
                    }}
                  >
                    ניקוי החיפוש
                  </button>
                )}
              </p>
            ) : phone ? (
              <ul className="crm-cards">
                {listed.slice(0, limit).map((lead) => (
                  <li key={lead.id} className="crm-card">
                    <button type="button" className="crm-card__open" onClick={() => openRow(lead)}>
                      <span className="crm-card__top">
                        <b className="crm-card__name">{lead.name}</b>
                        {lead.value !== null && <span className="crm-card__value">{formatShekels(lead.value)}</span>}
                      </span>
                      {lead.want && <span className="crm-card__want">{lead.want}</span>}
                      <span className="crm-card__meta">
                        <span>{CRM_SOURCE_LABEL[lead.source]}</span>
                        <span>הגיעה ב־{dayLabel(lead.receivedOn)}</span>
                        {lead.followUpOn && <FollowUp day={lead.followUpOn} today={today} />}
                        {lead.lastContactOn && <span>קשר אחרון: {lead.lastContactOn === today ? 'היום' : dayLabel(lead.lastContactOn)}</span>}
                        {lead.collected > 0 && <span>נגבו {formatShekels(lead.collected)}</span>}
                      </span>
                    </button>
                    <div className="crm-card__actions">
                      <StageSelect lead={lead} onMove={(s) => move(lead, s)} />
                      <PhoneActions lead={lead} />
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <div className="crm-table-wrap">
                <table className="crm-table">
                  <thead>
                    <tr>
                      <SortHead sort={sort} onSort={sortBy} k="name">שם</SortHead>
                      <th scope="col">טלפון</th>
                      <th scope="col">מקור</th>
                      <th scope="col">שלב</th>
                      <SortHead sort={sort} onSort={sortBy} k="value" className="crm-table__num">
                        שווי
                      </SortHead>
                      <SortHead sort={sort} onSort={sortBy} k="follow">לחזור</SortHead>
                      <SortHead sort={sort} onSort={sortBy} k="contact">קשר אחרון</SortHead>
                      <SortHead sort={sort} onSort={sortBy} k="received">הגיעה</SortHead>
                      <th scope="col">
                        <span className="visually-hidden">פעולות</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {listed.slice(0, limit).map((lead) => (
                      <tr key={lead.id} className={lead.status === 'lost' ? 'is-lost' : undefined}>
                        <td className="crm-table__who">
                          <button type="button" className="crm-table__name" onClick={() => openRow(lead)}>
                            {lead.name}
                          </button>
                          {lead.want && <span className="crm-table__want">{lead.want}</span>}
                        </td>
                        <td>
                          <span className="crm-table__phone">
                            <PhoneText phone={lead.phone} />
                            <PhoneActions lead={lead} />
                          </span>
                        </td>
                        <td className="crm-table__muted">{CRM_SOURCE_LABEL[lead.source]}</td>
                        <td>
                          <StageSelect lead={lead} onMove={(s) => move(lead, s)} />
                        </td>
                        <td className="crm-table__num">
                          {lead.value === null ? <span className="crm-none">—</span> : formatShekels(lead.value)}
                          {lead.collected > 0 && <span className="crm-table__paid">נגבו {formatShekels(lead.collected)}</span>}
                        </td>
                        <td>
                          <FollowUp day={lead.followUpOn} today={today} />
                        </td>
                        <td className="crm-table__muted">{lead.lastContactOn ? (lead.lastContactOn === today ? 'היום' : dayLabel(lead.lastContactOn)) : <span className="crm-none">—</span>}</td>
                        <td className="crm-table__muted">{dayLabel(lead.receivedOn)}</td>
                        <td className="crm-table__end">
                          <button type="button" className="icon-btn" onClick={() => openRow(lead)} aria-label={`כל הפרטים של ${lead.name}`} title="כל הפרטים">
                            <Icon name="edit" size={16} />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {view === 'table' && listed.length > limit && (
              <button type="button" className="crm-more" onClick={() => setLimit((n) => n + PAGE)}>
                הצגת עוד {Math.min(PAGE, listed.length - limit)} (מתוך {listed.length})
              </button>
            )}
          </>
        )}
      </section>

      {leads.length > 0 && <CrmNumbers leads={leads} today={today} />}

      <p className="tool-note">
        <Icon name="layers" size={18} />
        <span>
          מקור אחד לכל מספר: פנייה נספרת ב<Link to="/business">מדד העסק</Link> בחודש שבו הגיעה, פגישה או הצעה בחודש שבו הגיעה לשלב הזה, ועסקה בחודש שבו נסגרה, עם השווי שלה.
          מספר שכתבתם בעצמכם בעדכון החודשי נשאר שלכם, ולא נספור פעמיים.
        </span>
      </p>

      {dialog && (dialog.id === null || dialogLead) && (
        <CrmDialog
          key={dialog.id ?? 'new'}
          lead={dialogLead}
          today={today}
          onClose={() => setDialog(null)}
          onSave={(fields) => saveDialog(dialogLead, fields)}
          onDelete={() => removeLead(dialogLead!)}
          send={dialogLead ? activity(dialogLead) : async () => undefined}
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
