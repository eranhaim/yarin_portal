import { useMemo } from 'react'
import { ChatView } from '../../components/community/ChatView'
import { RoomList } from '../../components/community/RoomList'
import { useCommunity } from '../../components/community/useCommunity'
import { Icon } from '../../components/Icon'
import { useCustomer } from './customerContext'
import { NoPlan } from './NoPlan'

/** The community of the customer's plan: everybody in the program, Yarin and Oren, in rooms. */
export function CommunityPage() {
  const { me, plan } = useCustomer()
  const actor = useMemo(() => ({ kind: 'customer' as const, id: me.id }), [me.id])
  const { rooms, error, active, select, bus, onSeen, reload } = useCommunity({
    roomsPath: plan ? '/me/chat/rooms' : null,
    streamUrl: '/api/me/chat/stream',
    me: actor,
    storageKey: 'yp:community-room',
  })

  if (!plan) return <NoPlan name={me.name} />

  return (
    <div className="cx-community">
      {error && !rooms ? (
        <div className="cx-empty">
          <Icon name="alert" size={36} />
          <h2>הקהילה לא נטענה</h2>
          <p>{error.message}</p>
          <button type="button" className="btn btn--game" onClick={() => void reload()}>
            נסו שוב
          </button>
        </div>
      ) : !rooms ? (
        <div className="page-loader">
          <span className="spinner" />
        </div>
      ) : (
        <div className="cm-shell">
          <RoomList rooms={rooms} activeId={active?.id ?? null} onSelect={select} />
          {active && <ChatView key={active.id} base="/me/chat" room={active} me={actor} canDeleteAny={false} bus={bus} onSeen={onSeen} />}
        </div>
      )}
    </div>
  )
}
