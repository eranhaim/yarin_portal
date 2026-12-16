import { useState, type DragEvent } from 'react'
import { Icon } from '../../../components/Icon'
import { daysBetween } from '../../../lib/business'
import { CONTENT_COLUMN_LABEL, CONTENT_FORMAT_LABEL, CONTENT_NEXT, CONTENT_PLATFORM_LABEL, CONTENT_STAGE_ICON, CONTENT_STAGES, leadsText, shortCount } from '../../../lib/content'
import type { ContentItem, ContentStage } from '../../../lib/types'
import type { DialogFocus } from './ContentDialog'
import { ContentDay, StageTag } from './ContentParts'
import { draftOf } from './studio/card'
import { readyToShoot } from './studio/reviewRules'
import { TeamCardBadge } from '../../../components/TeamBadge'

// The board: a column for every stage, from an idea to a post that is out. On a computer you drag a card to another
// column; every card also has one button for its next step. A phone shows one column at a time, with a chip per stage.

const PAGE = 30

type Props = {
  items: ContentItem[]
  today: string
  phone: boolean
  onOpen: (item: ContentItem, focus?: DialogFocus) => void
  onMove: (item: ContentItem, stage: ContentStage, toTop: boolean) => void
}

/** The order inside a column: posts that are out by their day (newest first), the rest by their place on the board. */
function columnOf(items: ContentItem[], stage: ContentStage): ContentItem[] {
  const column = items.filter((i) => i.stage === stage)
  return stage === 'published' ? column.sort((a, b) => (b.publishOn ?? '').localeCompare(a.publishOn ?? '')) : column.sort((a, b) => a.rank - b.rank)
}

export function ContentBoard({ items, today, phone, onOpen, onMove }: Props) {
  const [dragging, setDragging] = useState<string | null>(null)
  const [over, setOver] = useState<ContentStage | null>(null)
  const [shown, setShown] = useState<Partial<Record<ContentStage, number>>>({})
  // A phone shows one column: the first one with work in it.
  const [phoneStage, setPhoneStage] = useState<ContentStage>(() => CONTENT_STAGES.find((s) => s !== 'idea' && s !== 'published' && items.some((i) => i.stage === s)) ?? 'idea')

  function drop(e: DragEvent, stage: ContentStage) {
    e.preventDefault()
    setOver(null)
    const item = items.find((i) => i.id === (e.dataTransfer.getData('text/plain') || dragging))
    setDragging(null)
    if (item && item.stage !== stage) onMove(item, stage, true)
  }

  const stages = phone ? [phoneStage] : CONTENT_STAGES

  return (
    <>
      {phone && (
        <div className="crm-filters cnt-phone-stages" role="group" aria-label="שלב">
          {CONTENT_STAGES.map((s) => (
            <button key={s} type="button" className={`crm-filter${phoneStage === s ? ' is-on' : ''}`} aria-pressed={phoneStage === s} onClick={() => setPhoneStage(s)}>
              <Icon name={CONTENT_STAGE_ICON[s]} size={14} />
              {CONTENT_COLUMN_LABEL[s]}
              <span>{items.filter((i) => i.stage === s).length}</span>
            </button>
          ))}
        </div>
      )}
      <div className={`cnt-board${phone ? ' cnt-board--one' : ''}`} aria-label="לוח התוכן">
        {stages.map((stage) => {
          const column = columnOf(items, stage)
          const limit = shown[stage] ?? PAGE
          return (
            <section
              key={stage}
              className={`crm-col cnt-col cnt-stage--${stage}${over === stage ? ' is-over' : ''}`}
              aria-label={CONTENT_COLUMN_LABEL[stage]}
              onDragOver={(e) => {
                if (!dragging) return
                e.preventDefault()
                e.dataTransfer.dropEffect = 'move'
                if (over !== stage) setOver(stage)
              }}
              onDragLeave={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver((o) => (o === stage ? null : o))
              }}
              onDrop={(e) => drop(e, stage)}
            >
              {!phone && (
                <header className="crm-col__head">
                  <StageTag stage={stage} count={column.length} column />
                </header>
              )}

              <ul className="crm-col__list">
                {column.slice(0, limit).map((item) => {
                  const next = item.stage === 'published' ? null : CONTENT_NEXT[item.stage]
                  const noNumbers = item.stage === 'published' && item.stats.views === null && item.publishOn !== null && daysBetween(item.publishOn, today) >= 2
                  return (
                    <li
                      key={item.id}
                      className={`crm-card crm-card--board cnt-card${dragging === item.id ? ' is-dragging' : ''}`}
                      draggable={!phone}
                      onDragStart={(e) => {
                        e.dataTransfer.setData('text/plain', item.id)
                        e.dataTransfer.effectAllowed = 'move'
                        setDragging(item.id)
                      }}
                      onDragEnd={() => {
                        setDragging(null)
                        setOver(null)
                      }}
                    >
                      <button type="button" className="crm-card__open" onClick={() => onOpen(item)}>
                        <b className="cnt-card__title">{item.title}</b>
                        <TeamCardBadge prefix={`content:${item.id}:`} />
                        {item.hook && <span className="cnt-card__hook">״{item.hook}״</span>}
                        <span className="crm-card__meta">
                          <span>
                            {CONTENT_FORMAT_LABEL[item.format]} · {CONTENT_PLATFORM_LABEL[item.platform]}
                          </span>
                          <ContentDay item={item} today={today} />
                          {item.script && item.stage !== 'published' && (
                            <span className="cnt-card__has">
                              <Icon name="file" size={13} />
                              תסריט
                            </span>
                          )}
                          {item.review && readyToShoot(draftOf(item)) && (
                            <span className="cnt-card__has cnt-card__ready" title="בדיקת התסריט עברה: אין תיקון חובה פתוח">
                              <Icon name="check" size={13} />
                              עבר בדיקה
                            </span>
                          )}
                        </span>
                        {item.stage === 'published' && item.stats.views !== null && (
                          <span className="cnt-card__stats">
                            <span>
                              <Icon name="eye" size={13} />
                              {shortCount(item.stats.views)} צפיות
                            </span>
                            {item.stats.leads !== null && item.stats.leads > 0 && (
                              <span>
                                <Icon name="users" size={13} />
                                {leadsText(item.stats.leads)}
                              </span>
                            )}
                          </span>
                        )}
                      </button>
                      {(next || noNumbers) && (
                        <div className="cnt-card__foot">
                          {next ? (
                            <button type="button" className={`crm-chip-btn cnt-next cnt-stage--${next.stage}`} onClick={() => onMove(item, next.stage, true)}>
                              <Icon name={CONTENT_STAGE_ICON[next.stage]} size={14} />
                              {next.label}
                            </button>
                          ) : (
                            <button type="button" className="crm-chip-btn cnt-next cnt-stage--published" onClick={() => onOpen(item, 'stats')}>
                              <Icon name="chart" size={14} />
                              רישום מספרים
                            </button>
                          )}
                        </div>
                      )}
                    </li>
                  )
                })}
                {column.length === 0 && (
                  <li className="crm-col__empty">
                    <Icon name={CONTENT_STAGE_ICON[stage]} size={16} />
                    {dragging ? 'שחררו כאן' : stage === 'idea' ? 'הבנק ריק. הוסיפו רעיון למעלה' : 'אין כאן כלום כרגע'}
                  </li>
                )}
              </ul>
              {column.length > limit && (
                <button type="button" className="crm-col__more" onClick={() => setShown((s) => ({ ...s, [stage]: limit + PAGE }))}>
                  עוד {column.length - limit}
                </button>
              )}
            </section>
          )
        })}
      </div>
    </>
  )
}
