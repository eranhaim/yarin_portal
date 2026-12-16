import { useState, type DragEvent } from 'react'
import { Icon } from '../../../components/Icon'
import { CRM_SOURCE_LABEL, CRM_STATUS_LABEL, CRM_STATUSES } from '../../../lib/business'
import { formatShekels } from '../../../lib/game'
import type { CrmLead, CrmStatus } from '../../../lib/types'
import { FollowUp, HeatTag, StageSelect, StatusTag } from './CrmParts'
import { TeamCardBadge } from '../../../components/TeamBadge'

// The board: a column for every stage. On a computer you drag a card to another column;
// on a phone every card has a menu of the stages. Opening a card (click or Enter) shows all its details.

const PAGE = 40

type Props = {
  leads: CrmLead[]
  today: string
  onOpen: (lead: CrmLead) => void
  onMove: (lead: CrmLead, status: CrmStatus, toTop: boolean) => void
}

export function CrmBoard({ leads, today, onOpen, onMove }: Props) {
  const [dragging, setDragging] = useState<string | null>(null)
  const [over, setOver] = useState<CrmStatus | null>(null)
  const [shown, setShown] = useState<Partial<Record<CrmStatus, number>>>({})

  const byStatus = (status: CrmStatus) => leads.filter((l) => l.status === status).sort((a, b) => a.rank - b.rank)

  function drop(e: DragEvent, status: CrmStatus) {
    e.preventDefault()
    setOver(null)
    const lead = leads.find((l) => l.id === (e.dataTransfer.getData('text/plain') || dragging))
    setDragging(null)
    if (lead && lead.status !== status) onMove(lead, status, true)
  }

  return (
    <div className="crm-board" aria-label="לוח השלבים">
      {CRM_STATUSES.map((status) => {
        const column = byStatus(status)
        const sum = column.reduce((total, l) => total + (l.value ?? 0), 0)
        const limit = shown[status] ?? PAGE
        return (
          <section
            key={status}
            className={`crm-col crm-col--${status}${over === status ? ' is-over' : ''}`}
            aria-label={CRM_STATUS_LABEL[status]}
            onDragOver={(e) => {
              if (!dragging) return
              e.preventDefault()
              e.dataTransfer.dropEffect = 'move'
              if (over !== status) setOver(status)
            }}
            onDragLeave={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver((o) => (o === status ? null : o))
            }}
            onDrop={(e) => drop(e, status)}
          >
            <header className="crm-col__head">
              <StatusTag status={status} count={column.length} />
              <span className="crm-col__sum">{sum > 0 ? formatShekels(sum) : ''}</span>
            </header>

            <ul className="crm-col__list">
              {column.slice(0, limit).map((lead) => (
                <li
                  key={lead.id}
                  className={`crm-card crm-card--board${dragging === lead.id ? ' is-dragging' : ''}`}
                  draggable
                  onDragStart={(e) => {
                    e.dataTransfer.setData('text/plain', lead.id)
                    e.dataTransfer.effectAllowed = 'move'
                    setDragging(lead.id)
                  }}
                  onDragEnd={() => {
                    setDragging(null)
                    setOver(null)
                  }}
                >
                  <button type="button" className="crm-card__open" onClick={() => onOpen(lead)}>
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
                      {lead.followUpOn && <FollowUp day={lead.followUpOn} today={today} />}
                    </span>
                  </button>
                  <div className="crm-card__move">
                    <StageSelect lead={lead} compact onMove={(s) => onMove(lead, s, true)} />
                  </div>
                </li>
              ))}
              {column.length === 0 && (
                <li className="crm-col__empty">
                  <Icon name="layers" size={16} />
                  {dragging ? 'שחררו כאן' : 'אין כאן פניות'}
                </li>
              )}
            </ul>
            {column.length > limit && (
              <button type="button" className="crm-col__more" onClick={() => setShown((s) => ({ ...s, [status]: limit + PAGE }))}>
                עוד {column.length - limit}
              </button>
            )}
          </section>
        )
      })}
    </div>
  )
}
