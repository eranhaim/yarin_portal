import { useMemo, useState } from 'react'
import { ChatView } from '../../components/community/ChatView'
import { RoomList } from '../../components/community/RoomList'
import { SuccessWall } from '../../components/community/SuccessWall'
import { useCommunity } from '../../components/community/useCommunity'
import { Icon } from '../../components/Icon'
import { useCustomer } from './customerContext'
import { NoPlan } from './NoPlan'

/** The community of the customer's plan: everybody in the program, Yarin and Oran, in rooms, and the success wall. */
export function CommunityPage() {
  const { me, plan } = useCustomer()
  const actor = useMemo(() => ({ kind: 'customer' as const, id: me.id }), [me.id])
  const { rooms, error, active, select, bus, onSeen, reload } = useCommunity({
    roomsPath: plan ? '/me/chat/rooms' : null,
    streamUrl: '/api/me/chat/stream',
    me: actor,
    storageKey: 'yp:community-room',
  })
  const [tab, setTab] = useState<'rooms' | 'wall'>('rooms')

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
        <>
          <div className="cm-tabs" role="tablist" aria-label="תצוגת הקהילה">
            <button type="button" role="tab" aria-selected={tab === 'rooms'} className="cm-tab" onClick={() => setTab('rooms')}>
              <Icon name="hash" size={16} /> חדרים
            </button>
            <button type="button" role="tab" aria-selected={tab === 'wall'} className="cm-tab" onClick={() => setTab('wall')}>
              <Icon name="trophy" size={16} /> קיר ההצלחות
            </button>
          </div>
          {tab === 'rooms' ? (
            <div className="cm-shell">
              <RoomList rooms={rooms} activeId={active?.id ?? null} onSelect={select} />
              {active && <ChatView key={active.id} base="/me/chat" room={active} me={actor} canDeleteAny={false} bus={bus} onSeen={onSeen} playerLinks={plan.league !== false} />}
            </div>
          ) : (
            <div className="cm-wall-shell">
              <SuccessWall
                url="/me/chat/successes"
                base="/me/chat"
                rooms={rooms}
                me={actor}
                bus={bus}
                onOpenRoom={(id) => {
                  select(id)
                  setTab('rooms')
                }}
              />
            </div>
          )}
        </>
      )}
    </div>
  )
}
