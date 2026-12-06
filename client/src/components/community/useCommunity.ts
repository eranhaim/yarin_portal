import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api, errorMessage } from '../../lib/api'
import { useChatStream } from '../../lib/chat'
import type { ChatEvent, ChatRoom } from '../../lib/types'
import { CHAT_EVENT, CHAT_REOPEN } from './ChatView'

type Options = {
  /** GET: the rooms of the plan with what this reader did not see yet. */
  roomsPath: string | null
  /** The event stream of the plan (a full URL path, with "/api"). */
  streamUrl: string | null
  me: { kind: 'customer' | 'admin'; id: string }
  /** Where the last open room is kept, so a return to the page opens it again. */
  storageKey: string
}

/** The rooms of one plan's community, the open room, and the live events (passed to the open room through `bus`). */
export function useCommunity({ roomsPath, streamUrl, me, storageKey }: Options) {
  const [rooms, setRooms] = useState<ChatRoom[] | null>(null)
  const [error, setError] = useState<{ message: string; status: number } | null>(null)
  const [activeId, setActiveId] = useState<string | null>(() => sessionStorage.getItem(storageKey))
  const bus = useMemo(() => new EventTarget(), [])
  const activeRef = useRef(activeId)
  const opened = useRef(false)

  useEffect(() => {
    activeRef.current = activeId
  })

  const loadRooms = useCallback(async () => {
    if (!roomsPath) return
    try {
      const res = await api<{ rooms: ChatRoom[] }>(roomsPath)
      setRooms(res.rooms)
      setError(null)
      // A deleted (or unknown) room: the general room opens.
      setActiveId((id) => (id && res.rooms.some((r) => r.id === id) ? id : (res.rooms[0]?.id ?? null)))
    } catch (err) {
      setError({ message: errorMessage(err), status: (err as { status?: number }).status ?? 0 })
    }
  }, [roomsPath])

  // The pages key this hook by plan, so a new path is a new mount: nothing to reset here.
  useEffect(() => {
    opened.current = false
    void loadRooms()
  }, [loadRooms])

  useEffect(() => {
    if (activeId) sessionStorage.setItem(storageKey, activeId)
  }, [activeId, storageKey])

  const onEvent = useCallback(
    (event: ChatEvent) => {
      if (event.type === 'rooms') void loadRooms()
      if (event.type === 'message' && event.roomId !== activeRef.current && !(event.message.author.kind === me.kind && event.message.author.id === me.id)) {
        setRooms((list) => list?.map((r) => (r.id === event.roomId ? { ...r, unread: Math.min(r.unread + 1, 100), lastMessageAt: event.message.createdAt } : r)) ?? list)
      }
      bus.dispatchEvent(new CustomEvent(CHAT_EVENT, { detail: event }))
    },
    [bus, loadRooms, me.id, me.kind],
  )

  // On every connection the open room loads what came before the stream was there.
  // The list of rooms was just loaded on the first connection; after a lost connection it loads again.
  const onOpen = useCallback(() => {
    if (opened.current) void loadRooms()
    opened.current = true
    bus.dispatchEvent(new Event(CHAT_REOPEN))
  }, [bus, loadRooms])

  useChatStream(rooms ? streamUrl : null, onEvent, onOpen)

  const onSeen = useCallback((roomId: string) => {
    setRooms((list) => list?.map((r) => (r.id === roomId && r.unread ? { ...r, unread: 0 } : r)) ?? list)
  }, [])

  const select = useCallback((id: string) => {
    setActiveId(id)
  }, [])

  const active = rooms?.find((r) => r.id === activeId) ?? null
  return { rooms, error, active, select, bus, onSeen, reload: loadRooms }
}
