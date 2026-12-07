import type { ChatRoom } from '../../lib/types'
import { Icon } from '../Icon'

type Props = {
  rooms: ChatRoom[]
  activeId: string | null
  onSelect: (id: string) => void
  /** Admins only. */
  onCreate?: () => void
  onEdit?: (room: ChatRoom) => void
}

/** The rooms of the plan: a column beside the conversation, and a row of tabs above it on a phone. */
export function RoomList({ rooms, activeId, onSelect, onCreate, onEdit }: Props) {
  return (
    <nav className="cm-rooms" aria-label="חדרים">
      <header className="cm-rooms__head">
        <span>חדרים</span>
        {onCreate && (
          <button type="button" className="icon-btn" onClick={onCreate} aria-label="חדר חדש" title="חדר חדש">
            <Icon name="plus" size={18} />
          </button>
        )}
      </header>
      <ul className="cm-rooms__list">
        {rooms.map((room) => (
          <li key={room.id} className={`cm-room${room.id === activeId ? ' is-active' : ''}${room.unread ? ' has-unread' : ''}`}>
            <button type="button" className="cm-room__main" onClick={() => onSelect(room.id)} aria-current={room.id === activeId ? 'true' : undefined} title={room.description || undefined}>
              <Icon name={room.adminOnly ? 'megaphone' : 'hash'} size={16} />
              <span className="cm-room__name">{room.name}</span>
              {room.unread > 0 && (
                <span className="cm-room__badge" aria-label={`${room.unread} הודעות שלא נקראו`}>
                  {room.unread >= 100 ? '99+' : room.unread}
                </span>
              )}
            </button>
            {onEdit && (
              <button type="button" className="icon-btn cm-room__edit" onClick={() => onEdit(room)} aria-label={`עריכת החדר ${room.name}`} title="עריכת החדר">
                <Icon name="edit" size={14} />
              </button>
            )}
          </li>
        ))}
      </ul>
    </nav>
  )
}
