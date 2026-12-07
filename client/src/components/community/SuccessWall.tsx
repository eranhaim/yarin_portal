import { useCallback, useEffect, useRef, useState } from 'react'
import { api, errorMessage } from '../../lib/api'
import { dayLabel, linkParts, timeLabel } from '../../lib/chat'
import type { ChatEvent, ChatMessage, ChatRoom, SuccessPost } from '../../lib/types'
import { Avatar } from '../Avatar'
import { Icon } from '../Icon'
import { CHAT_EVENT, CHAT_REOPEN } from './ChatView'
import { readerKey } from './kinds'
import './community.css'

// PDF task 24: the success wall. Every message marked "זו הצלחה" in any room of the plan, newest first,
// with the cheers ("פרגון") live from the stream of the plan.

type Props = {
  /** GET: "/me/chat/successes" or "/admin/chat/plans/<id>/successes" */
  url: string
  /** "/me/chat" or "/admin/chat": the cheer goes to `${base}/messages/<id>/cheer`. */
  base: string
  rooms: ChatRoom[]
  me: { kind: 'customer' | 'admin'; id: string }
  bus: EventTarget
  /** Opens the room of a post. */
  onOpenRoom: (roomId: string) => void
}

export function SuccessWall({ url, base, rooms, me, bus, onOpenRoom }: Props) {
  const [items, setItems] = useState<SuccessPost[] | null>(null)
  const [hasMore, setHasMore] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const roomsRef = useRef(rooms)
  const myKey = readerKey(me)

  useEffect(() => {
    roomsRef.current = rooms
  })

  const load = useCallback(async () => {
    try {
      const res = await api<{ items: SuccessPost[]; hasMore: boolean }>(url)
      setItems(res.items)
      setHasMore(res.hasMore)
      setError('')
    } catch (err) {
      setError(errorMessage(err))
    }
  }, [url])

  useEffect(() => {
    void load()
  }, [load])

  const loadMore = async () => {
    const last = items?.at(-1)
    if (!last || busy) return
    setBusy(true)
    try {
      const res = await api<{ items: SuccessPost[]; hasMore: boolean }>(`${url}?before=${last.id}`)
      setItems((list) => [...(list ?? []), ...res.items.filter((m) => !list?.some((x) => x.id === m.id))])
      setHasMore(res.hasMore)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  const replace = useCallback((message: ChatMessage) => {
    setItems((list) => list?.map((m) => (m.id === message.id ? { ...message, roomName: m.roomName } : m)) ?? list)
  }, [])

  useEffect(() => {
    const onEvent = (e: Event) => {
      const event = (e as CustomEvent<ChatEvent>).detail
      if (event.type === 'message' && event.message.kind === 'success') {
        const roomName = roomsRef.current.find((r) => r.id === event.roomId)?.name ?? ''
        setItems((list) => (list && !list.some((m) => m.id === event.message.id) ? [{ ...event.message, roomName }, ...list] : list))
      } else if (event.type === 'update') {
        replace(event.message)
      } else if (event.type === 'delete') {
        setItems((list) => list?.filter((m) => m.id !== event.id) ?? list)
      }
    }
    const onReopen = () => void load()
    bus.addEventListener(CHAT_EVENT, onEvent)
    bus.addEventListener(CHAT_REOPEN, onReopen)
    return () => {
      bus.removeEventListener(CHAT_EVENT, onEvent)
      bus.removeEventListener(CHAT_REOPEN, onReopen)
    }
  }, [bus, load, replace])

  const cheer = async (m: SuccessPost) => {
    try {
      const res = await api<{ message: ChatMessage }>(`${base}/messages/${m.id}/cheer`, { body: { on: !m.cheers.includes(myKey) } })
      replace(res.message)
    } catch (err) {
      setError(errorMessage(err))
    }
  }

  const cheersTotal = items?.reduce((sum, m) => sum + m.cheers.length, 0) ?? 0

  return (
    <section className="cm-wall" aria-label="קיר ההצלחות">
      <header className="cm-wall__head">
        <span className="cm-wall__badge">
          <Icon name="trophy" size={26} />
        </span>
        <div>
          <h2>קיר ההצלחות</h2>
          <p>כל ההצלחות של חברי התוכנית במקום אחד. כדי לשתף הצלחה, כתבו בכל חדר ולחצו על הגביע ליד תיבת ההודעה.</p>
        </div>
        {items && items.length > 0 && (
          <dl className="cm-wall__stats">
            <div>
              <dt>הצלחות</dt>
              <dd>{hasMore ? `${items.length}+` : items.length}</dd>
            </div>
            <div>
              <dt>פרגונים</dt>
              <dd>{cheersTotal}</dd>
            </div>
          </dl>
        )}
      </header>

      {error && (
        <p className="alert alert--error" role="alert">
          {error}
        </p>
      )}

      {!items ? (
        !error && (
          <div className="cm-list__center">
            <span className="spinner" />
          </div>
        )
      ) : items.length === 0 ? (
        <div className="cm-wall__empty">
          <Icon name="trophy" size={34} />
          <b>עוד אין הצלחות על הקיר</b>
          <span>לקוח ראשון, פוסט ראשון שהביא פנייה, מחיר שהעליתם: כל צעד קדימה הוא הצלחה. שתפו אותו בחדר עם כפתור הגביע.</span>
        </div>
      ) : (
        <>
          <ul className="cm-wall__grid">
            {items.map((m) => {
              const cheered = m.cheers.includes(myKey)
              const picture = m.files.find((f) => f.contentType.startsWith('image/') && f.url)
              return (
                <li key={m.id} className="cm-card">
                  <header className="cm-card__head">
                    <Avatar name={m.author.name} url={m.author.avatarUrl} size={40} />
                    <div>
                      <b>{m.author.name}</b>
                      <span>
                        {dayLabel(m.createdAt)}, {timeLabel(m.createdAt)}
                        {m.roomName && (
                          <>
                            {' · '}
                            <button type="button" className="cm-card__room" onClick={() => onOpenRoom(m.roomId)}>
                              # {m.roomName}
                            </button>
                          </>
                        )}
                      </span>
                    </div>
                  </header>
                  {m.text && (
                    <p className="cm-card__text" dir="auto">
                      {linkParts(m.text).map((part, i) =>
                        typeof part === 'string' ? (
                          part
                        ) : (
                          <a key={i} href={part.href} target="_blank" rel="noopener noreferrer nofollow">
                            {part.label}
                          </a>
                        ),
                      )}
                    </p>
                  )}
                  {picture?.url && <img className="cm-card__img" src={picture.url} alt={picture.fileName} loading="lazy" />}
                  <footer className="cm-card__foot">
                    <button type="button" className={`cm-react__cheer${cheered ? ' is-on' : ''}`} aria-pressed={cheered} onClick={() => void cheer(m)}>
                      <Icon name="heart" size={14} /> {m.cheers.length > 0 ? `${m.cheers.length} פרגונים` : 'פרגון'}
                    </button>
                  </footer>
                </li>
              )
            })}
          </ul>
          {hasMore && (
            <button type="button" className="btn btn--ghost cm-wall__more" onClick={() => void loadMore()} disabled={busy}>
              {busy ? <span className="spinner" /> : 'עוד הצלחות'}
            </button>
          )}
        </>
      )}
    </section>
  )
}
