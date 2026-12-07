import { Icon } from '../../../components/Icon'
import { dayLabel } from '../../../lib/business'
import { CONTENT_COLUMN_LABEL, CONTENT_STAGE_ICON, CONTENT_STAGE_LABEL, nearDay } from '../../../lib/content'
import type { ContentItem, ContentStage } from '../../../lib/types'

// Small parts that the content board, the calendar, the list for now and the results share.

/** The stage of an item: an icon and a label, never a color alone. */
export function StageTag({ stage, count, column }: { stage: ContentStage; count?: number; column?: boolean }) {
  return (
    <span className={`crm-tag cnt-stage--${stage}`}>
      <Icon name={CONTENT_STAGE_ICON[stage]} size={14} />
      {column ? CONTENT_COLUMN_LABEL[stage] : CONTENT_STAGE_LABEL[stage]}
      {count !== undefined && <span className="crm-tag__count">{count}</span>}
    </span>
  )
}

/** The days of an item on its card: the shoot day and the publish day; late shows an icon and the word. */
export function ContentDay({ item, today }: { item: ContentItem; today: string }) {
  if (item.stage === 'published') return item.publishOn ? <span>פורסם {item.publishOn === today ? 'היום' : `ב־${dayLabel(item.publishOn)}`}</span> : null
  const shoot = item.shootOn && item.stage !== 'edit' ? item.shootOn : null
  return (
    <>
      {shoot && (
        <span className={`crm-due${shoot === today ? ' crm-due--today' : ''}`}>
          <Icon name="video" size={13} />
          צילום {shoot < today ? `ב־${dayLabel(shoot)}` : nearDay(shoot, today)}
        </span>
      )}
      {item.publishOn &&
        (item.publishOn < today ? (
          <span className="crm-due crm-due--late">
            <Icon name="alert" size={13} />
            באיחור · {dayLabel(item.publishOn)}
          </span>
        ) : (
          <span className={`crm-due${item.publishOn === today ? ' crm-due--today' : ''}`}>
            <Icon name="megaphone" size={13} />
            פרסום {nearDay(item.publishOn, today)}
          </span>
        ))}
    </>
  )
}
