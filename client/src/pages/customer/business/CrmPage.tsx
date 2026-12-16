import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type FormEvent } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { Icon } from '../../../components/Icon'
import { api, ApiError, errorMessage } from '../../../lib/api'
import {
  CRM_HEAT_LABEL,
  CRM_HEAT_SHORT,
  CRM_HEATS,
  CRM_LOST_REASON_LABEL,
  CRM_OPEN,
  CRM_SOURCE_LABEL,
  CRM_SOURCES,
  CRM_STATUS_LABEL,
  CRM_STATUSES,
  type CrmContentChoice,
  contentChoiceLabel,
  dayLabel,
  daysBetween,
  downloadCsv,
  heatRank,
  isDue,
  israelDay,
  isWaiting,
  matchesSearch,
  parseAmount,
} from '../../../lib/business'
import { formatShekels, monthLabel } from '../../../lib/game'
import type { CrmHeat, CrmLead, CrmSource, CrmStatus, SalesPlan } from '../../../lib/types'
import { useCustomer } from '../customerContext'
import { BusinessTabs } from './BusinessTabs'
import type { SendActivity } from './CrmActivity'
import { CrmBoard } from './CrmBoard'
import { CrmDialog, type LeadFields } from './CrmDialog'
import { CrmNumbers } from './CrmNumbers'
import { CrmPlan } from './CrmPlan'
import { FollowUp, HeatSelect, HeatTag, PhoneActions, PhoneText, StageSelect, StatusTag } from './CrmParts'
import { CrmOutcome, CrmStepSheet, type Outcome, type OutcomeNext, type SheetStatus } from './CrmStep'
import './crm.css'
import { TeamCardBadge } from '../../../components/TeamBadge'

// The CRM: everyone who asked about the business, from the first message to a closed deal.
// The numbers of each month (new leads, meetings and offers, closed deals and their value) go to the business
// metric by themselves; a number that the customer typed in the monthly update stays theirs, so nothing counts twice.
// Yarin (7 Dec): 8 stages as in the Sheets, a heat level apart from the stage, views for today / waiting / booked calls,
// and in the morning the customer sees exactly whom to contact and in which order (the hottest first).

type View = 'table' | 'board'
type StatusFilter = 'open' | 'today' | 'waiting' | 'all' | CrmStatus
type HeatFilter = 'all' | 'none' | CrmHeat
type SortKey = 'received' | 'name' | 'value' | 'follow'
type Toast = { text: string; action?: { label: string; run: () => void } }
/** `funnel` says that the numbers of the business metric changed. */
type LeadResponse = { lead: CrmLead; funnel: boolean }
type CrmResponse = { leads: CrmLead[]; today: string; max: number; plan?: SalesPlan | null; financeGoal?: number | null; content?: CrmContentChoice[] }

const PAGE = 100
const TODAY_SHOWN = 8
const VIEW_KEY = 'crm-view'
/** The source of the last quick add: a few leads in a row often come from the same place. */
const SOURCE_KEY = 'crm-add-source'
const savedSource = (): CrmSource => {
  const s = localStorage.getItem(SOURCE_KEY) as CrmSource | null
  return s && CRM_SOURCES.includes(s) ? s : 'other'
}
/** How long the page waits after the last change before it asks for the new game summary. */
const GAME_DELAY = 1500

const phoneQuery = typeof window !== 'undefined' ? window.matchMedia('(max-width: 760px)') : null
const subscribePhone = (cb: () => void) => {
  phoneQuery?.addEventListener('change', cb)
  return () => phoneQuery?.removeEventListener('change', cb)
}
const usePhone = () => useSyncExternalStore(subscribePhone, () => phoneQuery?.matches ?? false)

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

/** A text cell of the table that saves when it loses focus (Enter saves, Escape puts the old text back). */
function CellText({ value, label, max, placeholder, onSave }: { value: string; label: string; max: number; placeholder?: string; onSave: (value: string) => void }) {
  return (
    <input
      key={value}
      className="crm-cell-input"
      defaultValue={value}
      maxLength={max}
      placeholder={placeholder}
      aria-label={label}
      title={value || undefined}
      onBlur={(e) => {
        const next = e.target.value.trim()
        if (next !== value) onSave(next)
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur()
        if (e.key === 'Escape') {
          e.currentTarget.value = value
          e.currentTarget.blur()
        }
      }}
    />
  )
}

/** Why a lead is on today's list: a follow-up that is late or for today, or a new lead that waits for an answer. */
function orderReason(lead: CrmLead, today: string): string {
  if (lead.followUpOn && lead.followUpOn <= today) {
    if (lead.followUpOn === today) return 'פולואפ להיום'
    const late = daysBetween(lead.followUpOn, today)
    return late === 1 ? 'פולואפ מאתמול' : `פולואפ באיחור של ${late} ימים`
  }
  const waited = daysBetween(lead.receivedOn, today)
  return waited <= 0 ? 'מחכה למענה, הגיעה היום' : waited === 1 ? 'מחכה למענה מאתמול' : `מחכה למענה ${waited} ימים`
}

export function CrmPage() {
  const { refreshGame } = useCustomer()
  const phone = usePhone()
  const [leads, setLeads] = useState<CrmLead[] | null>(null)
  const [today, setToday] = useState(() => israelDay())
  const [max, setMax] = useState(3000)
  const [loadError, setLoadError] = useState<string | null>(null)
  /** The conversion calculator's saved goal, and the income goal of this month on the money page. */
  const [plan, setPlan] = useState<SalesPlan | null>(null)
  const [financeGoal, setFinanceGoal] = useState<number | null>(null)
  /** The content board's items, so a lead can name the post that brought it. */
  const [content, setContent] = useState<CrmContentChoice[]>([])
  const navigate = useNavigate()

  const [query, setQuery] = useState('')
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('open')
  const [source, setSource] = useState<'all' | CrmSource>('all')
  const [heat, setHeat] = useState<HeatFilter>('all')
  const [view, setView] = useState<View>(() => (localStorage.getItem(VIEW_KEY) === 'board' ? 'board' : 'table'))
  const [sort, setSort] = useState<Sort>({ key: 'received', dir: -1 })
  const [limit, setLimit] = useState(PAGE)
  const [allToday, setAllToday] = useState(false)
  /** The lead on today's list whose "what happened" panel is open. Undefined: the first one (the next to work on). */
  const [openItem, setOpenItem] = useState<string | null | undefined>(undefined)
  /** The short sheet after a stage change that needs one more detail (a deal value, a reason, a day). */
  const [sheet, setSheet] = useState<{ id: string; status: SheetStatus } | null>(null)

  /** The open card: the id of a lead, or null for a new lead. */
  const [dialog, setDialog] = useState<{ id: string | null } | null>(() => {
    const id = new URLSearchParams(window.location.search).get('lead')
    return id ? { id } : null
  })
  const [params, setParams] = useSearchParams()
  const [toast, setToast] = useState<Toast | null>(null)

  const [add, setAdd] = useState({ name: '', phone: '', source: savedSource(), heat: null as CrmHeat | null, want: '', value: '', contentId: '' })
  /** On a phone the quick add shows the name, the phone and the source; the rest opens on request. */
  const [addMore, setAddMore] = useState(false)
  const [addError, setAddError] = useState<string | null>(null)
  /** The lead that already has the phone number of the quick add (the server refuses a second card). */
  const [addDuplicate, setAddDuplicate] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const addName = useRef<HTMLInputElement>(null)

  useEffect(() => {
    api<CrmResponse>('/me/crm')
      .then((res) => {
        setLeads(res.leads)
        setToday(res.today)
        setMax(res.max)
        setPlan(res.plan ?? null)
        setFinanceGoal(res.financeGoal ?? null)
        setContent(res.content ?? [])
      })
      .catch((err) => setLoadError(errorMessage(err)))
  }, [])

  // A link from another page (the sales on the money page) opens the lead's card (see the dialog's first state).
  // The address then loses the lead, so a refresh does not open it again.
  const asked = params.get('lead')
  useEffect(() => {
    if (!asked) return
    setParams(
      (p) => {
        p.delete('lead')
        return p
      },
      { replace: true },
    )
  }, [asked, setParams])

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

  /** A quick change (a stage, a follow-up day, a cell of the table). The screen and the toast change at once; an error
   * puts the lead back. `followedUp` also writes a follow-up in the lead's history. Gives the lead from the server. */
  async function quick(lead: CrmLead, changes: Partial<LeadFields> & { toTop?: boolean; followedUp?: boolean }, toast?: Toast): Promise<CrmLead | null> {
    const { toTop, followedUp: _logged, ...fields } = changes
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
      return res.lead
    } catch (err) {
      if (isLast()) {
        replace(lead)
        setToast({
          text: errorMessage(err),
          action: err instanceof ApiError && err.duplicateId ? { label: 'פתיחת הכרטיס הקיים', run: () => setDialog({ id: err.duplicateId }) } : undefined,
        })
      }
      return null
    }
  }

  /**
   * A stage change. A deal, no deal, a booked call and a follow-up after the price open a short sheet for the one
   * detail they need (the value and the money, the reason, the day), so nothing sends the customer to the full card.
   */
  function move(lead: CrmLead, status: CrmStatus, toTop = false) {
    if (status === lead.status) return
    const moved = { ...lead, status, lostReason: null }
    void quick(
      lead,
      { status, ...(toTop ? { toTop } : {}) },
      { text: `השלב של ${lead.name}: ${CRM_STATUS_LABEL[status]}`, action: { label: 'ביטול', run: () => void quick(moved, { status: lead.status }) } },
    )
    const dayAhead = lead.followUpOn !== null && lead.followUpOn >= today
    if (status === 'won' || status === 'lost' || ((status === 'meeting' || status === 'followup') && !dayAhead)) setSheet({ id: lead.id, status })
  }

  /** Saves fields of a lead and gives the lead from the server. Throws when the server says no (the caller shows it). */
  async function patch(lead: CrmLead, changes: Partial<LeadFields>): Promise<CrmLead> {
    const { request, isLast } = send(lead.id, changes)
    const res = await request
    if (isLast()) replace(res.lead)
    if (res.funnel) funnelChanged()
    return res.lead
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

  /**
   * What happened with a lead on today's list, and what comes next. The log entry and the next day go in one request
   * (a call that nobody answered does not move the lead on). Undo removes the entry and puts the day and stage back.
   */
  async function record(lead: CrmLead, outcome: Outcome, note: string, next: OutcomeNext) {
    const meeting = 'meeting' in next ? next.meeting : null
    const said = outcome === 'noanswer' ? ['לא ענו', note].filter(Boolean).join(' · ') : note
    const nextDay = 'day' in next ? next.day : meeting
    const body = {
      kind: meeting ? 'meeting' : outcome === 'message' ? 'message' : 'call',
      on: today,
      note: (meeting ? [`נקבעה שיחה ל־${dayLabel(meeting)}`, said].filter(Boolean).join(' · ') : said).slice(0, 300),
      advance: outcome !== 'noanswer',
      next: nextDay,
    }
    const { request, isLast } = send(lead.id, body, '/log', 'POST')
    const res = await request
    if (isLast()) replace(res.lead)
    if (res.funnel) funnelChanged()
    setOpenItem(undefined)
    if ('status' in next) {
      if (res.lead.status === next.status) setToast({ text: `נרשם. ${lead.name} יצא/ה מהרשימה של היום` })
      else move(res.lead, next.status)
      return
    }
    let after = res.lead
    // A new lead that got an answer in a message is in the DM conversation now (a call moves it on the server).
    if (outcome === 'message' && after.status === 'new') after = (await quick(after, { status: 'talking' })) ?? after
    // A lead that did not close, back on the list on its day, books a call: it is in the funnel again.
    if (meeting && (after.status === 'lost' || after.status === 'unfit')) after = (await quick(after, { status: 'meeting' })) ?? after
    const stage = after.status !== lead.status ? ` · עבר/ה לשלב "${CRM_STATUS_LABEL[after.status]}"` : ''
    setToast({
      text: meeting
        ? `נרשם: שיחה עם ${lead.name} ב־${meeting === today ? 'היום' : dayLabel(meeting)}${stage}`
        : nextDay
          ? `נרשם. נחזור אל ${lead.name} ${nextDay === israelDay(1) ? 'מחר' : `ב־${dayLabel(nextDay)}`}${stage}`
          : `נרשם. ${lead.name} יצא/ה מהרשימה של היום${stage}`,
      action: { label: 'ביטול', run: () => void undoRecord(lead, after) },
    })
  }

  async function undoRecord(before: CrmLead, after: CrmLead) {
    const added = after.log.find((e) => !before.log.some((b) => b.id === e.id))
    try {
      if (added) await activity(before)(`/log/${added.id}`, 'DELETE')
      const back: Partial<LeadFields> = {}
      if (after.followUpOn !== before.followUpOn) back.followUpOn = before.followUpOn
      if (after.status !== before.status) back.status = before.status
      if (Object.keys(back).length > 0) await quick(after, back)
    } catch (err) {
      setToast({ text: errorMessage(err) })
    }
  }

  /** Money that came in, from the sheet of a new deal. It shows on the money page with the lead's source. */
  async function pay(lead: CrmLead, amount: number, on: string) {
    await activity(lead)('/payments', 'POST', { amount, on })
    setToast({ text: `נרשם תשלום של ${formatShekels(amount)} מ־${lead.name}. הוא מופיע בדף הכספים.`, action: { label: 'לכספים', run: () => navigate('/business/money') } })
  }

  async function saveDialog(lead: CrmLead | null, fields: Partial<LeadFields>) {
    if (lead) {
      const saved = await patch(lead, fields)
      setToast({ text: `הפרטים של ${saved.name} נשמרו` })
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
    setAddDuplicate(null)
    try {
      const res = await api<LeadResponse>('/me/crm', {
        method: 'POST',
        body: { name: add.name.trim(), phone: add.phone.trim(), source: add.source, heat: add.heat, want: add.want.trim(), value: value ?? null, contentId: add.contentId || null },
      })
      setLeads((ls) => [res.lead, ...(ls ?? [])])
      funnelChanged()
      // The source, the heat and the post stay: a few leads in a row often come from the same place.
      localStorage.setItem(SOURCE_KEY, add.source)
      setAdd((a) => ({ ...a, name: '', phone: '', want: '', value: '' }))
      const visible = statusFilter === 'open' || statusFilter === 'all' || statusFilter === 'new' || statusFilter === 'waiting'
      if (!visible) setStatusFilter('open')
      if (heat !== 'all' && heat !== (res.lead.heat ?? 'none')) setHeat('all')
      setToast({ text: `נוספה פנייה: ${res.lead.name}`, action: { label: 'עוד פרטים', run: () => setDialog({ id: res.lead.id }) } })
      addName.current?.focus()
    } catch (err) {
      setAddError(errorMessage(err))
      if (err instanceof ApiError && err.duplicateId) setAddDuplicate(err.duplicateId)
    } finally {
      setAdding(false)
    }
  }

  // ---------- What the screen shows ----------

  const searched = useMemo(
    () =>
      (leads ?? []).filter(
        (l) => (source === 'all' || l.source === source) && (heat === 'all' || (heat === 'none' ? l.heat === null : l.heat === heat)) && matchesSearch(l, query),
      ),
    [leads, source, heat, query],
  )

  const inView = useCallback(
    (l: CrmLead, f: StatusFilter) =>
      f === 'all' ? true : f === 'open' ? CRM_OPEN.includes(l.status) : f === 'today' ? isDue(l, today) : f === 'waiting' ? isWaiting(l, today) : l.status === f,
    [today],
  )

  const counts = useMemo(() => {
    const c = { open: 0, today: 0, waiting: 0, all: searched.length } as Record<StatusFilter, number>
    for (const s of CRM_STATUSES) c[s] = 0
    for (const l of searched) {
      c[l.status]++
      if (CRM_OPEN.includes(l.status)) c.open++
      if (isDue(l, today)) c.today++
      if (isWaiting(l, today)) c.waiting++
    }
    return c
  }, [searched, today])

  const listed = useMemo(() => {
    const rows = searched.filter((l) => inView(l, statusFilter))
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
        case 'received':
          return a.receivedOn.localeCompare(b.receivedOn) || a.createdAt.localeCompare(b.createdAt)
      }
    }
    return rows.sort((a, b) => {
      const order = by(a, b)
      if (key === 'follow' && (!a.followUpOn || !b.followUpOn)) return order
      return order * dir
    })
  }, [searched, statusFilter, inView, sort])

  const due = useMemo(() => (leads ?? []).filter((l) => isDue(l, today)), [leads, today])
  const waiting = useMemo(() => (leads ?? []).filter((l) => isWaiting(l, today)), [leads, today])
  // The order of work for today: the hottest first (Yarin's heat levels), then the one that waits the longest.
  const order = useMemo(
    () =>
      (leads ?? [])
        .filter((l) => isDue(l, today) || isWaiting(l, today))
        .sort((a, b) => heatRank(a.heat) - heatRank(b.heat) || (a.followUpOn ?? a.receivedOn).localeCompare(b.followUpOn ?? b.receivedOn) || a.rank - b.rank),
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
  const upcoming = leads.filter((l) => !l.optOut && l.followUpOn && l.followUpOn > today).sort((a, b) => a.followUpOn!.localeCompare(b.followUpOn!))[0]
  const booked = leads.filter((l) => l.status === 'meeting').length
  const bookedNow = leads.filter((l) => l.meetingOn?.startsWith(month)).length
  const heatCounts = [...CRM_HEATS, null].map((h) => ({ heat: h, n: order.filter((l) => l.heat === h).length })).filter((h) => h.n > 0)
  const first = order[0]

  const sortBy = (key: SortKey) => setSort((s) => (s.key === key ? { key, dir: s.dir === 1 ? -1 : 1 } : { key, dir: key === 'name' || key === 'follow' ? 1 : -1 }))
  function exportCsv() {
    downloadCsv(`leads-${today}.csv`, [
      ['שם', 'טלפון', 'מאיפה הגיעו', 'רמת חום', 'מה רוצים', 'סיבת תקיעה', 'שווי', 'נגבה', 'שלב', 'למה לא נסגר', 'מתי לחזור', 'קשר אחרון', 'הגיעה ב', 'נסגרה ב', 'לא לפנות', 'הערות'],
      ...listed.map((l) => [
        l.name,
        l.phone,
        CRM_SOURCE_LABEL[l.source],
        l.heat ? CRM_HEAT_LABEL[l.heat] : null,
        l.want,
        l.stuck || null,
        l.value,
        l.collected || null,
        CRM_STATUS_LABEL[l.status],
        l.lostReason ? CRM_LOST_REASON_LABEL[l.lostReason] : null,
        l.followUpOn,
        l.lastContactOn,
        l.receivedOn,
        l.wonOn,
        l.optOut ? 'כן' : null,
        l.notes,
      ]),
    ])
  }

  const openRow = (lead: CrmLead) => setDialog({ id: lead.id })
  const dialogLead = dialog?.id ? (leads?.find((l) => l.id === dialog.id) ?? null) : null
  const filtered = query.trim() !== '' || source !== 'all'
  const shownToday = allToday ? order : order.slice(0, TODAY_SHOWN)
  // The panel of the next lead to work on is open by itself; after a lead is done, the next one opens.
  const openId = openItem === undefined ? first?.id : openItem
  const sheetLead = sheet ? (leads.find((l) => l.id === sheet.id) ?? null) : null
  // Yarin's views: today's follow-ups, leads that wait for an answer, booked calls, closed deals, leads that do not fit.
  const chips: StatusFilter[] = ['open', 'today', 'waiting', ...CRM_STATUSES, 'all']
  const CHIP: Partial<Record<StatusFilter, string>> = {
    open: 'פתוחות',
    today: 'פולואפים להיום',
    waiting: 'מחכות למענה',
    meeting: 'שיחות שנקבעו',
    won: 'נסגרו',
    lost: 'לא נסגרו',
    unfit: 'לא מתאימים',
    all: 'הכול',
  }
  const chipLabel = (f: StatusFilter) => CHIP[f] ?? CRM_STATUS_LABEL[f as CrmStatus]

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
          <small>לידים פתוחים</small>
          <b>{open.length}</b>
          <span>
            {open.length === 0
              ? leads.length === 0
                ? 'עוד אין פניות'
                : 'אין פניות פתוחות'
              : openValue > 0
                ? `שווי בתהליך ${formatShekels(openValue)}${openPriced < open.length ? `, לפי ${openPriced === 1 ? 'פנייה אחת' : `${openPriced} פניות`} עם סכום` : ''}`
                : `מתוך ${leads.length} פניות בסך הכול`}
          </span>
        </li>
        <li>
          <small>פולואפים היום</small>
          <b>{due.length}</b>
          {late > 0 ? (
            <span className="crm-stat-late">
              <Icon name="alert" size={14} />
              {late === 1 ? 'אחד באיחור' : `${late} באיחור`}
            </span>
          ) : (
            <span>{waiting.length ? `ועוד ${waiting.length} מחכות למענה` : due.length ? 'אף אחד לא באיחור' : 'אין פולואפים שמחכים'}</span>
          )}
        </li>
        <li>
          <small>שיחות שנקבעו</small>
          <b>{booked}</b>
          <span>{bookedNow ? `${bookedNow} נקבעו ב${monthName}` : `עוד לא נקבעו שיחות ב${monthName}`}</span>
        </li>
        <li>
          <small>עסקאות החודש</small>
          <b>{wonNow.length}</b>
          <span>
            {wonNow.length ? `בשווי ${formatShekels(wonValue)}` : `עוד אין עסקאות ב${monthName}`}
            {collectedNow > 0 && ` · נגבו ${formatShekels(collectedNow)}`}
          </span>
        </li>
      </ul>

      {/* ---------- The order of work for today ---------- */}
      {order.length > 0 ? (
        <section className="panel crm-today" aria-labelledby="crm-today-title">
          <header className="panel__head">
            <div>
              <h2 id="crm-today-title">
                <Icon name="route" size={20} />
                סדר העבודה היום
              </h2>
              <p>
                {due.length > 0 && `${due.length === 1 ? 'פולואפ אחד' : `${due.length} פולואפים`}`}
                {due.length > 0 && waiting.length > 0 && ' ו־'}
                {waiting.length > 0 && `${waiting.length === 1 ? 'פנייה אחת שמחכה' : `${waiting.length} פניות שמחכות`} למענה`}. הסדר לפי רמת החום: מי שפנה אליכם מיוזמתו קודם.
              </p>
            </div>
          </header>
          {heatCounts.length > 1 && (
            <ul className="crm-order__heats" aria-label="לפי רמת חום">
              {heatCounts.map((h) => (
                <li key={h.heat ?? 'none'}>
                  {h.heat ? <HeatTag heat={h.heat} /> : <span className="crm-heat crm-heat--none">לא סומן</span>}
                  <b>{h.n}</b>
                </li>
              ))}
            </ul>
          )}
          {first && (
            <p className="crm-order__next">
              <Icon name="sparkles" size={16} />
              <span>
                <b>הפעולה הבאה שלך:</b> לפנות אל {first.name}
                {first.want && ` (${first.want})`}. {orderReason(first, today)}.
              </span>
            </p>
          )}
          <ol className="crm-today__list">
            {shownToday.map((lead) => {
              const isFollow = isDue(lead, today)
              return (
                <li key={lead.id} className={`crm-today__item${lead.id === openId ? ' is-open' : ''}`}>
                  <button type="button" className="crm-today__who" onClick={() => openRow(lead)}>
                    <b>{lead.name}</b>
                    <span>
                      {lead.want || CRM_SOURCE_LABEL[lead.source]}
                      {lead.stuck && ` · תקוע: ${lead.stuck}`}
                    </span>
                  </button>
                  <span className="crm-today__when">
                    {lead.heat && <HeatTag heat={lead.heat} />}
                    {isFollow ? <FollowUp day={lead.followUpOn} today={today} long /> : <span className="crm-due crm-due--wait">{orderReason(lead, today)}</span>}
                    <StatusTag status={lead.status} />
                  </span>
                  <PhoneActions lead={lead} />
                  {lead.id === openId ? (
                    <CrmOutcome key={lead.id} lead={lead} first={isFollow ? 'talked' : 'message'} onRecord={(outcome, note, next) => record(lead, outcome, note, next)} />
                  ) : (
                    <button type="button" className="crm-chip-btn crm-today__open" aria-expanded={false} onClick={() => setOpenItem(lead.id)}>
                      <Icon name="edit" size={14} />
                      מה היה?
                    </button>
                  )}
                </li>
              )
            })}
          </ol>
          {order.length > TODAY_SHOWN && (
            <button type="button" className="crm-more" onClick={() => setAllToday((a) => !a)}>
              {allToday ? 'פחות' : `הצגת כל ${order.length}`}
            </button>
          )}
        </section>
      ) : (
        leads.length > 0 && (
          <p className="tool-note">
            <Icon name="clock" size={18} />
            <span>
              אין פולואפים ואין פניות שמחכות למענה היום.{' '}
              {upcoming
                ? `הבא בתור: ${upcoming.name}, ${daysBetween(today, upcoming.followUpOn!) === 1 ? 'מחר' : `ב־${dayLabel(upcoming.followUpOn!)}`}.`
                : 'קבעו לכל פנייה מתי לחזור אליה, והיא תופיע כאן ביום הזה.'}
            </span>
          </p>
        )
      )}

      {/* ---------- All the leads ---------- */}
      <section className="panel crm-list" aria-label="כל הפניות">
        <form className={`crm-add${addMore ? ' crm-add--more' : ''}`} onSubmit={quickAdd} noValidate>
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
            autoComplete="off"
            enterKeyHint="next"
            value={add.name}
            onChange={(e) => setAdd((a) => ({ ...a, name: e.target.value }))}
          />
          <input
            className="input crm-add__phone"
            type="tel"
            inputMode="tel"
            placeholder="טלפון"
            aria-label="טלפון"
            maxLength={30}
            autoComplete="off"
            enterKeyHint="done"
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
          <HeatSelect className="select crm-add__heat crm-add__extra" label="רמת חום" value={add.heat} onChange={(h) => setAdd((a) => ({ ...a, heat: h }))} />
          <input
            className="input crm-add__want crm-add__extra"
            placeholder="מה רוצים?"
            aria-label="מה רוצים"
            maxLength={300}
            enterKeyHint="done"
            value={add.want}
            onChange={(e) => setAdd((a) => ({ ...a, want: e.target.value }))}
          />
          <input
            className="input crm-add__value crm-add__extra"
            inputMode="decimal"
            placeholder="שווי ₪"
            aria-label="שווי העסקה בשקלים"
            enterKeyHint="done"
            value={add.value}
            onChange={(e) => setAdd((a) => ({ ...a, value: e.target.value }))}
          />
          <button type="button" className="btn btn--sm btn--ghost-light crm-add__more" aria-expanded={addMore} onClick={() => setAddMore((m) => !m)}>
            <Icon name={addMore ? 'chevronUp' : 'chevronDown'} size={15} />
            {addMore ? 'פחות פרטים' : 'עוד פרטים'}
          </button>
          <button type="submit" className="btn btn--primary crm-add__go" disabled={adding || leads.length >= max}>
            הוספה
          </button>
          {content.length > 0 && (
            <select
              className="select crm-add__post crm-add__extra"
              aria-label="מאיזה תוכן הגיעו"
              value={add.contentId}
              onChange={(e) => {
                const id = e.target.value
                const platform = content.find((c) => c.id === id)?.platform
                // A post on Instagram or Facebook also says the source.
                const from = platform === 'instagram' || platform === 'facebook' ? platform : null
                setAdd((a) => ({ ...a, contentId: id, ...(from && a.source === 'other' ? { source: from } : {}) }))
              }}
            >
              <option value="">מאיזה תוכן הגיעו? (לא חובה)</option>
              {content.map((c) => (
                <option key={c.id} value={c.id}>
                  {contentChoiceLabel(c)}
                </option>
              ))}
            </select>
          )}
          {addError && (
            <p className="field__error crm-add__error" role="alert">
              {addError}
              {addDuplicate && (
                <button type="button" className="crm-link" onClick={() => setDialog({ id: addDuplicate })}>
                  פתיחת הכרטיס הקיים
                </button>
              )}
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
              <select className="select crm-bar__source" value={heat} onChange={(e) => setHeat(e.target.value === 'all' || e.target.value === 'none' ? e.target.value : (Number(e.target.value) as CrmHeat))} aria-label="סינון לפי רמת חום">
                <option value="all">כל רמות החום</option>
                {CRM_HEATS.map((h) => (
                  <option key={h} value={h}>
                    {CRM_HEAT_SHORT[h]}
                  </option>
                ))}
                <option value="none">חום לא סומן</option>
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
              <div className="crm-filters" role="group" aria-label="תצוגות ושלבים">
                {chips.map((f) => (
                  <button key={f} type="button" className={`crm-filter${statusFilter === f ? ' is-on' : ''}`} aria-pressed={statusFilter === f} onClick={() => setStatusFilter(f)}>
                    {chipLabel(f)}
                    <span>{counts[f] ?? 0}</span>
                  </button>
                ))}
              </div>
            )}

            {view === 'board' ? (
              <CrmBoard leads={searched} today={today} onOpen={openRow} onMove={move} />
            ) : listed.length === 0 ? (
              <p className="crm-nothing">
                {filtered ? 'אין פניות שמתאימות לחיפוש.' : `אין פניות ב"${chipLabel(statusFilter)}".`}{' '}
                {filtered && (
                  <button
                    type="button"
                    className="crm-link"
                    onClick={() => {
                      setQuery('')
                      setSource('all')
                      setHeat('all')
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
                        <TeamCardBadge prefix={`crm:${lead.id}:`} />
                        {lead.value !== null && <span className="crm-card__value">{formatShekels(lead.value)}</span>}
                      </span>
                      {lead.want && <span className="crm-card__want">{lead.want}</span>}
                      {lead.stuck && <span className="crm-card__stuck">תקוע: {lead.stuck}</span>}
                      <span className="crm-card__meta">
                        {lead.heat && <HeatTag heat={lead.heat} />}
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
                <table className="crm-table crm-table--sheet">
                  <thead>
                    <tr>
                      <SortHead sort={sort} onSort={sortBy} k="received">כניסה</SortHead>
                      <SortHead sort={sort} onSort={sortBy} k="follow">מתי לטפל</SortHead>
                      <SortHead sort={sort} onSort={sortBy} k="name">שם וטלפון</SortHead>
                      <th scope="col">סטטוס</th>
                      <th scope="col">חום</th>
                      <th scope="col">מקור</th>
                      <th scope="col">פרטים</th>
                      <th scope="col">סיבת תקיעה</th>
                      <SortHead sort={sort} onSort={sortBy} k="value" className="crm-table__num">
                        שווי
                      </SortHead>
                      <th scope="col">
                        <span className="visually-hidden">פעולות</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {listed.slice(0, limit).map((lead) => (
                      <tr key={lead.id} className={lead.status === 'lost' || lead.status === 'unfit' ? 'is-lost' : undefined}>
                        <td className="crm-table__muted">{dayLabel(lead.receivedOn)}</td>
                        <td>
                          <FollowUp day={lead.followUpOn} today={today} />
                        </td>
                        <td className="crm-table__who">
                          <button type="button" className="crm-table__name" onClick={() => openRow(lead)}>
                            {lead.name}
                          </button>
                          <span className="crm-table__phone">
                            <PhoneText phone={lead.phone} />
                            <PhoneActions lead={lead} />
                          </span>
                        </td>
                        <td>
                          <StageSelect compact lead={lead} onMove={(s) => move(lead, s)} />
                        </td>
                        <td>
                          <HeatSelect short label={`רמת החום של ${lead.name}`} value={lead.heat} onChange={(h) => void quick(lead, { heat: h })} />
                        </td>
                        <td>
                          <select className="crm-cell-select" value={lead.source} aria-label={`המקור של ${lead.name}`} onChange={(e) => void quick(lead, { source: e.target.value as CrmSource })}>
                            {CRM_SOURCES.map((s) => (
                              <option key={s} value={s}>
                                {CRM_SOURCE_LABEL[s]}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="crm-table__text">
                          <CellText value={lead.want} max={300} label={`מה ${lead.name} רוצה`} placeholder="מה רוצים?" onSave={(v) => void quick(lead, { want: v })} />
                        </td>
                        <td className="crm-table__text">
                          <CellText value={lead.stuck} max={200} label={`סיבת התקיעה של ${lead.name}`} placeholder="—" onSave={(v) => void quick(lead, { stuck: v })} />
                        </td>
                        <td className="crm-table__num">
                          {lead.value === null ? <span className="crm-none">—</span> : formatShekels(lead.value)}
                          {lead.collected > 0 && <span className="crm-table__paid">נגבו {formatShekels(lead.collected)}</span>}
                        </td>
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

      <CrmPlan leads={leads} today={today} saved={plan} financeGoal={financeGoal} onSaved={setPlan} />

      {leads.length > 0 && <CrmNumbers leads={leads} today={today} content={content} />}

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
          onOpenOther={(id) => setDialog({ id })}
          onDelete={() => removeLead(dialogLead!)}
          send={dialogLead ? activity(dialogLead) : async () => undefined}
          content={content}
        />
      )}

      {sheet && sheetLead && (
        <CrmStepSheet
          key={`${sheet.id}-${sheet.status}`}
          lead={sheetLead}
          status={sheet.status}
          today={today}
          onClose={() => setSheet(null)}
          onFields={(changes) => patch(sheetLead, changes)}
          onPay={(amount, on) => pay(sheetLead, amount, on)}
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
