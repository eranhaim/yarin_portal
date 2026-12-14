import FullCalendar, { type CalendarRef, type DateSelectInfo, type DatesSetInfo, type EventClickInfo, type EventDropInfo, type EventInput } from '@fullcalendar/react'
import dayGridPlugin from '@fullcalendar/react/daygrid'
import interactionPlugin from '@fullcalendar/react/interaction'
import listPlugin from '@fullcalendar/react/list'
import heLocale from '@fullcalendar/react/locales/he'
import '@fullcalendar/react/skeleton.css'
import formaTheme from '@fullcalendar/react/themes/forma'
import '@fullcalendar/react/themes/forma/theme.css'
import timeGridPlugin from '@fullcalendar/react/timegrid'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router'
import { Icon } from '../../components/Icon'
import { api, errorMessage } from '../../lib/api'
import { addDays, dayKey, weekStart, ZONE } from '../../lib/calendar'
import { israelDay, israelInput } from '../../lib/format'
import { MeetingPanel, NewMeetingPanel, TaskPanel } from './CalendarPanel'
import { GoogleBox, SyncBox } from './CalendarSync'
import { InvitesBox } from './CalendarInvites'
import { COLORS, dateTime, MEETING_MINUTES, shows, WHO_LABEL, WITH_HE, type CalendarData, type Due, type Meeting, type Who } from './calendarData'
import './calendar.css'

// The team calendar (PDF task 49; Yarin, 7 Dec: "an easier time preparing for personal meetings"). A real calendar
// (FullCalendar: month, week, day and list) with the meetings with the customers and the team tasks by due date. A
// click on a meeting opens its preparation and Adi's brief; a drag moves it; a click on a free hour sets a new one.
// The meetings also go to each admin's Google Calendar, and to the calendar links.

/** The summary under the title (stats, meetings without a summary, the default panel): from today, 5 weeks ahead. */
const SUMMARY_DAYS = 35
const DAY_MS = 86_400_000
const PLUGINS = [dayGridPlugin, timeGridPlugin, listPlugin, interactionPlugin, formaTheme]
const TOOLBAR = { start: 'prev,next today', center: 'title', end: 'dayGridMonth,timeGridWeek,timeGridDay,listWeek' }
const narrowScreen = () => typeof window !== 'undefined' && window.matchMedia('(max-width: 720px)').matches

type Selected = { kind: 'meeting'; customerId: string } | { kind: 'task'; id: string } | { kind: 'new'; at: string }
type Range = { from: string; days: number }

export function CalendarPage() {
  // The page's clock: fixed when the page opens, and again with each refresh or change.
  const [now, setNow] = useState(() => Date.now())
  const today = dayKey(new Date(now))
  const [who, setWho] = useState<Who>('all')
  const [range, setRange] = useState<Range | null>(null)
  const [data, setData] = useState<CalendarData | null>(null)
  const [summary, setSummary] = useState<CalendarData | null>(null)
  const [selected, setSelected] = useState<Selected | null>(null)
  const [closed, setClosed] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const calendar = useRef<CalendarRef>(null)
  const panel = useRef<HTMLElement>(null)
  const [initialView] = useState(() => (narrowScreen() ? 'listWeek' : 'timeGridWeek'))

  // The dates the calendar shows.
  useEffect(() => {
    if (!range) return
    let alive = true
    api<CalendarData>(`/admin/calendar?from=${range.from}&days=${range.days}`)
      .then((res) => {
        if (!alive) return
        setData(res)
        setError(null)
      })
      .catch((err) => alive && setError(errorMessage(err)))
    return () => {
      alive = false
    }
  }, [range, now])

  // The weeks ahead, for the numbers, the meetings without a summary and the next meeting.
  useEffect(() => {
    let alive = true
    api<CalendarData>(`/admin/calendar?from=${today}&days=${SUMMARY_DAYS}`)
      .then((res) => alive && setSummary(res))
      .catch((err) => alive && setError(errorMessage(err)))
    return () => {
      alive = false
    }
  }, [today, now])

  const refresh = useCallback(() => setNow(Date.now()), [])

  const onDates = useCallback((info: DatesSetInfo) => {
    const from = israelDay(info.start.toISOString())
    const days = Math.min(120, Math.max(1, Math.round((info.end.getTime() - info.start.getTime()) / DAY_MS)))
    setRange((r) => (r && r.from === from && r.days === days ? r : { from, days }))
  }, [])

  const events = useMemo<EventInput[]>(() => {
    if (!data) return []
    const meetings = data.meetings
      .filter((m) => shows(who, m.with))
      .map((m): EventInput => {
        const start = new Date(m.at)
        return {
          id: `m:${m.customerId}`,
          title: `${m.customerName}${m.with === 'both' ? '' : ` · ${WITH_HE[m.with]}`}`,
          start,
          end: new Date(start.getTime() + MEETING_MINUTES * 60_000),
          ...COLORS[m.with],
          startEditable: start.getTime() > now,
          durationEditable: false,
          extendedProps: { kind: 'meeting', meeting: m },
        }
      })
    const tasks = data.due
      .filter((t) => shows(who, t.owner))
      .map(
        (t): EventInput => ({
          id: `t:${t.id}`,
          title: `✓ ${t.title} · ${t.customerName}`,
          start: israelDay(t.dueAt),
          allDay: true,
          editable: false,
          ...COLORS.task,
          extendedProps: { kind: 'task', task: t },
        }),
      )
    return [...meetings, ...tasks]
  }, [data, who, now])

  const findMeeting = (customerId: string): Meeting | null =>
    data?.meetings.find((m) => m.customerId === customerId) ?? summary?.meetings.find((m) => m.customerId === customerId) ?? null
  const findTask = (id: string): Due | null => data?.due.find((t) => t.id === id) ?? summary?.due.find((t) => t.id === id) ?? null

  const upcoming = (summary?.meetings ?? []).filter((m) => shows(who, m.with) && new Date(m.at).getTime() >= now)
  const missing = (summary?.missing ?? []).filter((m) => shows(who, m.with))
  const thisWeek = upcoming.filter((m) => dayKey(m.at) < addDays(weekStart(today), 7)).length

  // The panel: what was clicked, else the next meeting (the one to prepare for).
  const shown: Selected | null = selected ?? (!closed && upcoming[0] ? { kind: 'meeting', customerId: upcoming[0].customerId } : null)
  const shownMeeting = shown?.kind === 'meeting' ? findMeeting(shown.customerId) : null
  const shownTask = shown?.kind === 'task' ? findTask(shown.id) : null

  const open = (next: Selected) => {
    setSelected(next)
    setClosed(false)
    // On a narrow screen the panel is under the calendar: bring it into view.
    if (window.matchMedia('(max-width: 1100px)').matches) requestAnimationFrame(() => panel.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }))
  }
  const close = () => {
    setSelected(null)
    setClosed(true)
  }
  const changed = (customerId: string | null) => {
    if (customerId) open({ kind: 'meeting', customerId })
    else close()
    refresh()
  }

  const onClick = (info: EventClickInfo) => {
    info.jsEvent.preventDefault()
    const props = info.event.extendedProps as { kind: string; meeting?: Meeting; task?: Due }
    if (props.kind === 'meeting' && props.meeting) open({ kind: 'meeting', customerId: props.meeting.customerId })
    else if (props.kind === 'task' && props.task) open({ kind: 'task', id: props.task.id })
  }

  const onSelect = (info: DateSelectInfo) => {
    calendar.current?.getApi().unselect()
    const day = israelDay(info.start.toISOString())
    // A whole day (the month view): 10:00 that day, or the next round hour when today is already past 10:00.
    let at = info.allDay ? `${day}T10:00` : israelInput(info.start.toISOString())
    if (info.allDay && day === today && new Date(`${day}T10:00:00`).getTime() < Date.now()) {
      const hour = new Date(Math.ceil((Date.now() + 1) / 3_600_000) * 3_600_000)
      at = israelInput(hour.toISOString())
    }
    open({ kind: 'new', at })
  }

  const onDrop = async (info: EventDropInfo) => {
    const meeting = (info.event.extendedProps as { meeting?: Meeting }).meeting
    const start = info.event.start
    if (!meeting || !start || start.getTime() <= Date.now()) return info.revert()
    if (!window.confirm(`להעביר את הפגישה עם ${meeting.customerName} ל-${dateTime.format(start)}?`)) return info.revert()
    try {
      await api(`/admin/adi/customers/${meeting.customerId}`, { method: 'PATCH', body: { nextMeeting: { at: israelInput(start.toISOString()), with: meeting.with } } })
      changed(meeting.customerId)
    } catch (err) {
      info.revert()
      setError(errorMessage(err))
    }
  }

  const newMeeting = () => {
    const hour = new Date(Math.ceil((Date.now() + 3_600_000) / 3_600_000) * 3_600_000)
    open({ kind: 'new', at: israelInput(hour.toISOString()) })
  }

  return (
    <div className="adm-page acal">
      <header className="adm-page__head">
        <div>
          <h1>יומן פגישות</h1>
          <p>הפגישות עם הלקוחות ומשימות הצוות לפי תאריך. לחיצה על פגישה פותחת את ההכנה ואת התדריך של עדי; גרירה מזיזה אותה; לחיצה על שעה פנויה קובעת פגישה חדשה.</p>
        </div>
        <div className="adm-page__actions">
          <div className="adm-filter" role="radiogroup" aria-label="של מי הפגישות">
            {(['all', 'yarin', 'oren'] as const).map((w) => (
              <button key={w} type="button" role="radio" aria-checked={who === w} onClick={() => setWho(w)}>
                {WHO_LABEL[w]}
              </button>
            ))}
          </div>
          <button type="button" className="btn btn--ghost btn--sm" onClick={refresh}>
            <Icon name="refresh" size={15} /> רענון
          </button>
          <button type="button" className="btn btn--primary btn--sm" onClick={newMeeting}>
            <Icon name="plus" size={15} /> פגישה חדשה
          </button>
        </div>
      </header>

      {error && <div className="alert alert--error">{error}</div>}

      <div className="acal-stats" aria-live="polite">
        <span className="acal-stat">
          <b>{thisWeek}</b> {thisWeek === 1 ? 'פגישה השבוע' : 'פגישות השבוע'}
        </span>
        <span className="acal-stat">
          <b>{upcoming.length}</b> {upcoming.length === 1 ? 'פגישה קבועה' : 'פגישות קבועות'} ב-5 השבועות הקרובים
        </span>
        <span className={`acal-stat${missing.length > 0 ? ' acal-stat--warn' : ''}`}>
          <b>{missing.length}</b> בלי סיכום
        </span>
      </div>

      {missing.length > 0 && (
        <section className="adm-card acal-missing">
          <div className="adm-card__head">
            <div>
              <h2>
                <Icon name="alert" size={18} /> פגישות שעברו בלי סיכום
              </h2>
              <p>עדי והלקוח עובדים מהסיכום: המשימות, המטרה וההחלטות. כתבו אותו בכרטיס הלקוח.</p>
            </div>
          </div>
          <ul className="acal-missing__list">
            {missing.map((m) => (
              <li key={`${m.customerId}-${m.at}`}>
                <span>
                  <b>{m.customerName}</b> · {dateTime.format(new Date(m.at))} · עם {WITH_HE[m.with]}
                </span>
                <Link to={`/admin/customers/${m.customerId}#adi`} className="btn btn--sm btn--primary">
                  <Icon name="edit" size={14} /> כתיבת סיכום
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="acal-layout">
        <section className="adm-card acal-cal" aria-label="לוח הפגישות">
          <div className="acal-legend" aria-hidden="true">
            <span className="acal-key acal-key--yarin">ירין</span>
            <span className="acal-key acal-key--oren">אורן</span>
            <span className="acal-key acal-key--both">ירין ואורן</span>
            <span className="acal-key acal-key--task">משימת צוות</span>
          </div>
          <FullCalendar
            ref={calendar}
            plugins={PLUGINS}
            locale={heLocale}
            direction="rtl"
            timeZone={ZONE}
            firstDay={0}
            initialView={initialView}
            headerToolbar={TOOLBAR}
            height="auto"
            slotMinTime="07:00:00"
            slotMaxTime="22:00:00"
            scrollTime="08:00:00"
            allDayText="משימות"
            nowIndicator
            selectable
            selectMirror
            editable
            eventDurationEditable={false}
            dayMaxEvents={3}
            events={events}
            eventAllow={(span) => !span.allDay && span.start.getTime() > Date.now()}
            selectAllow={(span) => span.end.getTime() > Date.now()}
            datesSet={onDates}
            eventClick={onClick}
            select={onSelect}
            eventDrop={(info) => void onDrop(info)}
            // v7 class names are hashed: these stable names are for the site's CSS and the tests.
            className="acal-fc"
            viewClass={(info) => `acal-view acal-view--${info.view.type}`}
            toolbarClass="acal-toolbar"
            eventClass="acal-ev"
            listItemEventClass="acal-ev"
            slotLaneClass={(info) => (info.isPast ? 'acal-slot' : 'acal-slot acal-slot--future')}
          />
          {data && events.length === 0 && <p className="adm-muted acal-empty">אין פגישות או משימות צוות בתאריכים האלה. לחצו על שעה פנויה כדי לקבוע פגישה.</p>}
        </section>

        <aside className="adm-card acal-panel" ref={panel} aria-live="polite">
          {shown?.kind === 'new' ? (
            <NewMeetingPanel at={shown.at} now={now} onDone={(id) => changed(id)} onClose={close} />
          ) : shownMeeting ? (
            <MeetingPanel meeting={shownMeeting} now={now} onChanged={changed} onClose={close} />
          ) : shownTask ? (
            <TaskPanel task={shownTask} onClose={close} />
          ) : (
            <div className="acal-panel__body acal-panel__empty">
              <Icon name="calendar" size={28} />
              <p>{summary ? 'אין פגישה קבועה בשבועות הקרובים.' : 'טוען...'}</p>
              <p className="adm-muted">לחצו על פגישה ביומן כדי לראות את ההכנה ואת התדריך של עדי, או על שעה פנויה כדי לקבוע פגישה.</p>
              <button type="button" className="btn btn--primary btn--sm" onClick={newMeeting}>
                <Icon name="plus" size={14} /> פגישה חדשה
              </button>
            </div>
          )}
        </aside>
      </div>

      <GoogleBox />
      <InvitesBox />
      <SyncBox />
    </div>
  )
}
