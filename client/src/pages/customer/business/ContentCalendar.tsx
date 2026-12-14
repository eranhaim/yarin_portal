import { useState } from 'react'
import { Icon, type IconName } from '../../../components/Icon'
import { dayLabel, daysBetween, monthAfter, monthBefore } from '../../../lib/business'
import { CONTENT_FORMAT_LABEL, monthGrid, nearDay, WEEK_DAYS, weekDay } from '../../../lib/content'
import { monthLabel } from '../../../lib/game'
import { clock, durationText, WINDOW_ICON, WINDOW_LABEL, type RoutineWindow } from '../../../lib/routine'
import type { ContentItem } from '../../../lib/types'
import type { DialogFocus } from './ContentDialog'
import { StageTag } from './ContentParts'

// The calendar of a month: what goes out on each day, what is shot on each day, and what went out.
// Choosing a day shows its list, with a new idea for that day or an idea from the bank.

type Props = {
  items: ContentItem[]
  today: string
  /** The fixed work windows of the week (the content routine): they show on their days, from today on. */
  windows?: RoutineWindow[]
  onOpen: (item: ContentItem, focus?: DialogFocus) => void
  /** A new item for the day: planned to go out on it, or (a day that passed) a post that went out on it. */
  onNew: (day: string) => void
  /** Gives an item that has no day this day to go out. */
  onPlan: (item: ContentItem, day: string) => void
}

type Kind = 'publish' | 'shoot' | 'out' | 'late'
type Entry = { item: ContentItem; kind: Kind }

const KIND: Record<Kind, { icon: IconName; label: string }> = {
  publish: { icon: 'megaphone', label: 'פרסום' },
  shoot: { icon: 'video', label: 'צילום' },
  out: { icon: 'check', label: 'פורסם' },
  late: { icon: 'alert', label: 'באיחור' },
}

const SHOWN = 3

export function ContentCalendar({ items, today, windows = [], onOpen, onNew, onPlan }: Props) {
  const [month, setMonth] = useState(today.slice(0, 7))
  const [selected, setSelected] = useState(today)

  // Every day's entries: publish days (planned, late or out) and shoot days that are still ahead of the editing.
  const byDay = new Map<string, Entry[]>()
  const put = (day: string, entry: Entry) => byDay.set(day, [...(byDay.get(day) ?? []), entry])
  for (const item of items) {
    if (item.publishOn) put(item.publishOn, { item, kind: item.stage === 'published' ? 'out' : item.publishOn < today ? 'late' : 'publish' })
    if (item.shootOn && (item.stage === 'idea' || item.stage === 'script' || item.stage === 'shoot')) put(item.shootOn, { item, kind: 'shoot' })
  }

  /** The work windows of a day (a routine has no past: only today and the days ahead). */
  const windowsOn = (day: string) => (day < today ? [] : windows.filter((w) => w.weekday === weekDay(day)).sort((a, b) => a.start - b.start))
  const pickedWindows = windowsOn(selected)

  const days = monthGrid(month)
  const picked = byDay.get(selected) ?? []
  const unplanned = items.filter((i) => i.stage !== 'published' && !i.publishOn).sort((a, b) => a.rank - b.rank)
  const past = selected < today
  const [y, m, d] = selected.split('-').map(Number) as [number, number, number]
  const selectedName = `יום ${WEEK_DAYS[weekDay(selected)]}, ${d}.${m}${y !== Number(today.slice(0, 4)) ? `.${String(y).slice(2)}` : ''}`

  function go(to: string) {
    setMonth(to)
    setSelected(to === today.slice(0, 7) ? today : `${to}-01`)
  }

  return (
    <div className="cnt-cal">
      <div className="cnt-cal__bar">
        <button type="button" className="icon-btn" onClick={() => go(monthBefore(month))} aria-label="החודש הקודם">
          <Icon name="chevronLeft" size={18} />
        </button>
        <h3 className="cnt-cal__month" aria-live="polite">
          {monthLabel(month)}
        </h3>
        <button type="button" className="icon-btn" onClick={() => go(monthAfter(month))} aria-label="החודש הבא">
          <Icon name="chevronRight" size={18} />
        </button>
        {month !== today.slice(0, 7) && (
          <button type="button" className="crm-chip-btn cnt-cal__today" onClick={() => go(today.slice(0, 7))}>
            היום
          </button>
        )}
      </div>

      <div className="cnt-cal__grid" role="grid" aria-label={`לוח התוכן של ${monthLabel(month)}`}>
        <div className="cnt-cal__row cnt-cal__row--head" role="row">
          {WEEK_DAYS.map((name) => (
            <span key={name} role="columnheader" className="cnt-cal__wd">
              {name}
            </span>
          ))}
        </div>
        {Array.from({ length: days.length / 7 }, (_, w) => (
          <div key={w} className="cnt-cal__row" role="row">
            {days.slice(w * 7, w * 7 + 7).map((day) => {
              const entries = byDay.get(day) ?? []
              const other = day.slice(0, 7) !== month
              const wins = windowsOn(day)
              return (
                <button
                  key={day}
                  type="button"
                  role="gridcell"
                  aria-selected={day === selected}
                  className={`cnt-cal__day${other ? ' is-other' : ''}${day === today ? ' is-today' : ''}${day === selected ? ' is-on' : ''}${day < today ? ' is-past' : ''}`}
                  onClick={() => setSelected(day)}
                  aria-label={`${dayLabel(day)}${entries.length ? `, ${entries.length} בתוכנית` : ''}${wins.length ? `, ${wins.length === 1 ? 'חלון עבודה אחד' : `${wins.length} חלונות עבודה`}` : ''}`}
                >
                  <span className="cnt-cal__num">{Number(day.slice(8))}</span>
                  {wins.length > 0 && (
                    <span className="cnt-cal__win" title={wins.map((w) => `${clock(w.start)} ${WINDOW_LABEL[w.kind]}`).join(' · ')}>
                      <Icon name="clock" size={11} />
                      <span>{clock(wins[0]!.start)}</span>
                    </span>
                  )}
                  <span className="cnt-cal__entries">
                    {entries.slice(0, SHOWN).map((e) => (
                      <span key={`${e.kind}-${e.item.id}`} className={`cnt-cal__entry cnt-cal__entry--${e.kind}`}>
                        <Icon name={KIND[e.kind].icon} size={12} />
                        <span className="cnt-cal__entry-text">{e.item.title}</span>
                      </span>
                    ))}
                    {entries.length > SHOWN && <span className="cnt-cal__more">+{entries.length - SHOWN}</span>}
                  </span>
                </button>
              )
            })}
          </div>
        ))}
      </div>

      <ul className="cnt-cal__legend" aria-label="מקרא">
        {(Object.keys(KIND) as Kind[]).map((k) => (
          <li key={k} className={`cnt-cal__entry--${k}`}>
            <Icon name={KIND[k].icon} size={13} />
            {KIND[k].label}
          </li>
        ))}
        {windows.length > 0 && (
          <li className="cnt-cal__entry--win">
            <Icon name="clock" size={13} />
            חלון עבודה
          </li>
        )}
      </ul>

      <section className="cnt-day" aria-labelledby="cnt-day-title">
        <h3 id="cnt-day-title" className="cnt-day__title">
          {selectedName}
          {Math.abs(daysBetween(today, selected)) <= 1 && <small>{nearDay(selected, today)}</small>}
        </h3>
        {pickedWindows.length > 0 && (
          <ul className="cnt-day__wins" aria-label="חלונות העבודה של היום">
            {pickedWindows.map((w) => (
              <li key={w.id}>
                <Icon name={WINDOW_ICON[w.kind]} size={14} />
                <b>{clock(w.start)}</b>
                {WINDOW_LABEL[w.kind]}
                <small>{durationText(w.minutes)}</small>
              </li>
            ))}
          </ul>
        )}
        {picked.length === 0 ? (
          <p className="cnt-day__none">{past ? 'לא פורסם ולא צולם כלום ביום הזה.' : 'עוד אין כלום ביום הזה.'}</p>
        ) : (
          <ul className="cnt-day__list">
            {picked.map((e) => (
              <li key={`${e.kind}-${e.item.id}`}>
                <button type="button" className="cnt-day__item" onClick={() => onOpen(e.item, e.kind === 'out' && e.item.stats.views === null ? 'stats' : undefined)}>
                  <span className={`cnt-day__kind cnt-cal__entry--${e.kind}`}>
                    <Icon name={KIND[e.kind].icon} size={14} />
                    {KIND[e.kind].label}
                  </span>
                  <b>{e.item.title}</b>
                  <span className="cnt-day__meta">{CONTENT_FORMAT_LABEL[e.item.format]}</span>
                  <StageTag stage={e.item.stage} />
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className="cnt-day__actions">
          <button type="button" className="btn btn--sm btn--primary" onClick={() => onNew(selected)}>
            <Icon name="plus" size={15} />
            {past ? 'רישום פוסט שפורסם ביום הזה' : 'רעיון חדש ליום הזה'}
          </button>
          {!past && unplanned.length > 0 && (
            <label className="cnt-day__pick">
              <span>או מהבנק:</span>
              <select
                className="select"
                value=""
                onChange={(e) => {
                  const item = unplanned.find((i) => i.id === e.target.value)
                  if (item) onPlan(item, selected)
                }}
              >
                <option value="">בחירת רעיון ({unplanned.length})</option>
                {unplanned.map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.title}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
      </section>
    </div>
  )
}
