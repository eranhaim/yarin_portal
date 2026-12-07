import { Icon } from '../../../components/Icon'
import { CRM_STATUS_ICON, CRM_STATUS_LABEL, CRM_STATUSES, dayLabel, daysBetween, whatsappLink } from '../../../lib/business'
import type { CrmLead, CrmStatus } from '../../../lib/types'

// Small parts that the CRM's table, board, list for today and dialog share.

/** The stage of a lead: an icon and a label, never a color alone. */
export function StatusTag({ status, count }: { status: CrmStatus; count?: number }) {
  return (
    <span className={`crm-tag crm-tag--${status}`}>
      <Icon name={CRM_STATUS_ICON[status]} size={14} />
      {CRM_STATUS_LABEL[status]}
      {count !== undefined && <span className="crm-tag__count">{count}</span>}
    </span>
  )
}

/** A menu that moves the lead to another stage (on the table, on a phone's board and in the list for today). */
export function StageSelect({ lead, onMove, compact }: { lead: CrmLead; onMove: (status: CrmStatus) => void; compact?: boolean }) {
  return (
    <span className={`crm-stage crm-stage--${lead.status}${compact ? ' crm-stage--compact' : ''}`}>
      <Icon name={CRM_STATUS_ICON[lead.status]} size={14} />
      <select
        value={lead.status}
        aria-label={`השלב של ${lead.name}`}
        onChange={(e) => onMove(e.target.value as CrmStatus)}
        onClick={(e) => e.stopPropagation()}
      >
        {CRM_STATUSES.map((s) => (
          <option key={s} value={s}>
            {CRM_STATUS_LABEL[s]}
          </option>
        ))}
      </select>
      <Icon name="chevronDown" size={13} className="crm-stage__caret" />
    </span>
  )
}

/** Call and WhatsApp buttons. A number that WhatsApp cannot read gets only the call button. */
export function PhoneActions({ lead }: { lead: CrmLead }) {
  if (!lead.phone) return null
  const wa = whatsappLink(lead.phone)
  return (
    <span className="crm-phone">
      <a className="icon-btn crm-phone__btn" href={`tel:${lead.phone.replace(/[^\d+]/g, '')}`} aria-label={`להתקשר אל ${lead.name}`} title="שיחה">
        <Icon name="phone" size={17} />
      </a>
      {wa && (
        <a className="icon-btn crm-phone__btn crm-phone__btn--wa" href={wa} target="_blank" rel="noreferrer" aria-label={`וואטסאפ אל ${lead.name}`} title="וואטסאפ">
          <Icon name="chat" size={17} />
        </a>
      )}
    </span>
  )
}

/** The phone number as written, left to right inside the Hebrew text. */
export function PhoneText({ phone }: { phone: string }) {
  return phone ? (
    <bdi dir="ltr" className="crm-phone__text">
      {phone}
    </bdi>
  ) : (
    <span className="crm-none">—</span>
  )
}

/** When to call back: late (an icon and the words), today, tomorrow or the day. */
export function FollowUp({ day, today, long }: { day: string | null; today: string; long?: boolean }) {
  if (!day) return <span className="crm-none">{long ? 'לא נקבע' : '—'}</span>
  const diff = daysBetween(today, day)
  if (diff < 0) {
    const late = -diff === 1 ? 'מאתמול' : `${-diff} ימים`
    return (
      <span className="crm-due crm-due--late" title={dayLabel(day)}>
        <Icon name="alert" size={14} />
        {long ? `באיחור (${late})` : `באיחור · ${dayLabel(day)}`}
      </span>
    )
  }
  if (diff === 0)
    return (
      <span className="crm-due crm-due--today">
        <Icon name="clock" size={14} />
        היום
      </span>
    )
  return <span className="crm-due">{diff === 1 ? 'מחר' : dayLabel(day)}</span>
}
