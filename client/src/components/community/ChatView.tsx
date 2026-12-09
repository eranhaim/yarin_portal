import { Fragment, memo, useCallback, useEffect, useLayoutEffect, useRef, useState, type ClipboardEvent, type DragEvent, type FormEvent, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { Link } from 'react-router'
import { api, errorMessage } from '../../lib/api'
import { dateTimeLabel, dayKey, dayLabel, discardChatUpload, linkParts, MAX_CHAT_FILE_BYTES, MAX_CHAT_FILES, timeLabel, uploadChatFile, type ChatUpload } from '../../lib/chat'
import { formatBytes } from '../../lib/format'
import type { ChatEvent, ChatFile, ChatMessage, ChatRoom } from '../../lib/types'
import { Avatar } from '../Avatar'
import { Icon } from '../Icon'
import { firstLine, KIND_META, readerKey, REPORT_REASONS } from './kinds'
import './community.css'

// One room of the community: the conversation, older messages on scroll, and the box to write in (with files).
// The page gives the live events of the plan through `bus`; the view loads what it missed when the stream opens again.

export const CHAT_EVENT = 'chat'
export const CHAT_REOPEN = 'reopen'

type Me = { kind: 'customer' | 'admin'; id: string }

type Props = {
  /** "/me/chat" or "/admin/chat" */
  base: string
  room: ChatRoom
  me: Me
  /** Admins delete any message; customers delete their own. */
  canDeleteAny: boolean
  bus: EventTarget
  /** The reader saw the room up to its newest message. */
  onSeen: (roomId: string) => void
  /** The names of customers open their card in the league (customers only, when the plan has the league). */
  playerLinks?: boolean
}

type Pending = {
  id: string
  file: File
  preview: string | null
  progress: number
  upload: ChatUpload | null
  error: string | null
  controller: AbortController
}

/** Signed file links live at least an hour; a screen that was away longer loads the room again. */
const RELOAD_AFTER_MS = 45 * 60_000
const NEAR_BOTTOM_PX = 120
const GROUP_MS = 5 * 60_000

const byId = (a: ChatMessage, b: ChatMessage) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
const MAX_PINNED = 3

function merge(list: ChatMessage[], incoming: ChatMessage[]): ChatMessage[] {
  const known = new Set(list.map((m) => m.id))
  const fresh = incoming.filter((m) => !known.has(m.id))
  return fresh.length ? [...list, ...fresh].sort(byId) : list
}

const touchScreen = () => window.matchMedia('(pointer: coarse)').matches

export function ChatView({ base, room, me, canDeleteAny, bus, onSeen, playerLinks = false }: Props) {
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [hasMore, setHasMore] = useState(false)
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading')
  const [loadError, setLoadError] = useState('')
  const [olderBusy, setOlderBusy] = useState(false)
  const [fresh, setFresh] = useState(0)
  // The first message the reader did not see when the room opened.
  const [firstUnreadId, setFirstUnreadId] = useState<string | null>(null)
  const [text, setText] = useState('')
  const [pending, setPending] = useState<Pending[]>([])
  const [sending, setSending] = useState(false)
  const [sendError, setSendError] = useState('')
  const [dragging, setDragging] = useState(false)
  const [viewer, setViewer] = useState<ChatFile | null>(null)
  const [pinned, setPinned] = useState<ChatMessage[]>([])
  const [openPin, setOpenPin] = useState<string | null>(null)
  // The next message is a success (PDF task 24): it also goes to the success wall.
  const [success, setSuccess] = useState(false)
  const [actionError, setActionError] = useState('')
  const myKey = readerKey(me)
  const isAdmin = me.kind === 'admin'
  // A room where only the team writes: customers read, cheer and join.
  const readOnly = room.adminOnly && !isAdmin

  const listRef = useRef<HTMLDivElement>(null)
  const textRef = useRef<HTMLTextAreaElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const messagesRef = useRef(messages)
  const pendingRef = useRef(pending)
  const atBottom = useRef(true)
  const scrollPlan = useRef<'bottom' | { height: number; top: number } | null>(null)
  const loadedAt = useRef(0)
  const readId = useRef<string | null>(null)
  const unreadAtOpen = useRef(room.unread)
  const messagesUrl = `${base}/rooms/${room.id}/messages`

  useEffect(() => {
    messagesRef.current = messages
    pendingRef.current = pending
  })

  // ---------- Loading ----------

  const loadLatest = useCallback(async () => {
    try {
      const res = await api<{ messages: ChatMessage[]; hasMore: boolean; pinned?: ChatMessage[] }>(`${messagesUrl}?limit=40`)
      loadedAt.current = Date.now()
      scrollPlan.current = 'bottom'
      setMessages(res.messages)
      setPinned(res.pinned ?? [])
      setHasMore(res.hasMore)
      setFresh(0)
      setState('ready')
      return res.messages
    } catch (err) {
      setLoadError(errorMessage(err))
      setState((s) => (s === 'ready' ? s : 'error'))
      return null
    }
  }, [messagesUrl])

  useEffect(() => {
    void loadLatest().then((list) => {
      const unread = unreadAtOpen.current
      if (list && unread > 0 && unread < list.length) setFirstUnreadId(list[list.length - unread]!.id)
    })
  }, [loadLatest])

  /** After a lost connection or a hidden tab: the messages that came in the meantime. */
  const catchUp = useCallback(async () => {
    // The first load is still on its way, and it brings everything.
    if (loadedAt.current === 0) return
    const last = messagesRef.current.at(-1)
    if (!last || Date.now() - loadedAt.current > RELOAD_AFTER_MS) {
      await loadLatest()
      return
    }
    try {
      const res = await api<{ messages: ChatMessage[] }>(`${messagesUrl}?after=${last.id}`)
      if (res.messages.length) {
        if (!atBottom.current) setFresh((n) => n + res.messages.filter((m) => !(m.author.kind === me.kind && m.author.id === me.id)).length)
        setMessages((list) => merge(list, res.messages))
      }
    } catch {
      // The next event or visit tries again.
    }
  }, [loadLatest, me.id, me.kind, messagesUrl])

  const loadOlder = useCallback(async () => {
    const first = messagesRef.current[0]
    const el = listRef.current
    if (!first || !el || olderBusy) return
    setOlderBusy(true)
    try {
      const res = await api<{ messages: ChatMessage[]; hasMore: boolean }>(`${messagesUrl}?limit=40&before=${first.id}`)
      scrollPlan.current = { height: el.scrollHeight, top: el.scrollTop }
      setMessages((list) => merge(list, res.messages))
      setHasMore(res.hasMore)
    } catch (err) {
      setLoadError(errorMessage(err))
    } finally {
      setOlderBusy(false)
    }
  }, [messagesUrl, olderBusy])

  // ---------- Live events ----------

  /** A message changed (a cheer, a join, a pin): the new view replaces the old one, and the pinned strip follows. */
  const applyUpdate = useCallback((message: ChatMessage) => {
    setMessages((list) => (list.some((m) => m.id === message.id) ? list.map((m) => (m.id === message.id ? message : m)) : list))
    setPinned((list) => {
      const rest = list.filter((m) => m.id !== message.id)
      if (!message.pinnedAt) return rest.length === list.length ? list : rest
      return [message, ...rest].sort((a, b) => Date.parse(b.pinnedAt ?? '') - Date.parse(a.pinnedAt ?? '')).slice(0, MAX_PINNED)
    })
  }, [])

  useEffect(() => {
    const onEvent = (e: Event) => {
      const event = (e as CustomEvent<ChatEvent>).detail
      if (event.type === 'message' && event.roomId === room.id) {
        const mine = event.message.author.kind === me.kind && event.message.author.id === me.id
        if (mine) scrollPlan.current = 'bottom'
        else if (!atBottom.current) setFresh((n) => n + 1)
        setMessages((list) => merge(list, [event.message]))
        if (event.message.pinnedAt) applyUpdate(event.message)
      } else if (event.type === 'update' && event.roomId === room.id) {
        applyUpdate(event.message)
      } else if (event.type === 'delete' && event.roomId === room.id) {
        setMessages((list) => list.filter((m) => m.id !== event.id))
        setPinned((list) => list.filter((m) => m.id !== event.id))
      }
    }
    const onReopen = () => void catchUp()
    bus.addEventListener(CHAT_EVENT, onEvent)
    bus.addEventListener(CHAT_REOPEN, onReopen)
    return () => {
      bus.removeEventListener(CHAT_EVENT, onEvent)
      bus.removeEventListener(CHAT_REOPEN, onReopen)
    }
  }, [applyUpdate, bus, catchUp, me.id, me.kind, room.id])

  // ---------- Scroll and read marks ----------

  const markRead = useCallback(() => {
    const last = messagesRef.current.at(-1)
    if (!last || !atBottom.current || document.visibilityState !== 'visible' || readId.current === last.id) return
    readId.current = last.id
    setFresh(0)
    onSeen(room.id)
    void api(`${base}/rooms/${room.id}/read`, { body: { lastId: last.id } }).catch(() => {
      readId.current = null
    })
  }, [base, onSeen, room.id])

  const scrollToBottom = useCallback((smooth = false) => {
    const el = listRef.current
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: smooth ? 'smooth' : 'auto' })
  }, [])

  useLayoutEffect(() => {
    const el = listRef.current
    if (!el) return
    const plan = scrollPlan.current
    scrollPlan.current = null
    if (plan === 'bottom' || (plan === null && atBottom.current)) {
      el.scrollTop = el.scrollHeight
      atBottom.current = true
    } else if (plan) {
      el.scrollTop = el.scrollHeight - plan.height + plan.top
    }
    markRead()
  }, [messages, markRead])

  const onScroll = () => {
    const el = listRef.current
    if (!el) return
    atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_BOTTOM_PX
    if (atBottom.current) markRead()
    if (el.scrollTop < 80 && hasMore && !olderBusy) void loadOlder()
  }

  /** A picture or video without a known size grows when it loads: the bottom stays the bottom. */
  const onMediaLoad = useCallback(() => {
    if (atBottom.current) scrollToBottom()
  }, [scrollToBottom])

  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return
      void catchUp()
      markRead()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [catchUp, markRead])

  // ---------- Files ----------

  const updatePending = (id: string, change: Partial<Pending>) => setPending((list) => list.map((p) => (p.id === id ? { ...p, ...change } : p)))

  const addFiles = (files: File[]) => {
    if (files.length === 0) return
    setSendError('')
    const room_ = MAX_CHAT_FILES - pendingRef.current.length
    if (files.length > room_) setSendError(`עד ${MAX_CHAT_FILES} קבצים בהודעה`)
    const added: Pending[] = files.slice(0, Math.max(0, room_)).map((file) => ({
      id: crypto.randomUUID(),
      file,
      preview: file.type.startsWith('image/') ? URL.createObjectURL(file) : null,
      progress: 0,
      upload: null,
      error: file.size > MAX_CHAT_FILE_BYTES ? 'גדול מ-500MB' : null,
      controller: new AbortController(),
    }))
    setPending((list) => [...list, ...added])
    for (const p of added) {
      if (p.error) continue
      uploadChatFile(base, room.id, p.file, (progress) => updatePending(p.id, { progress }), p.controller.signal)
        .then((upload) => {
          // Removed while it went up: the file goes too.
          if (!pendingRef.current.some((x) => x.id === p.id)) discardChatUpload(base, upload.key)
          else updatePending(p.id, { upload, progress: 1 })
        })
        .catch((err: unknown) => {
          if (!p.controller.signal.aborted) updatePending(p.id, { error: errorMessage(err) })
        })
    }
  }

  const removePending = (p: Pending) => {
    p.controller.abort()
    if (p.upload) discardChatUpload(base, p.upload.key)
    if (p.preview) URL.revokeObjectURL(p.preview)
    setPending((list) => list.filter((x) => x.id !== p.id))
  }

  // Leaving the room: files that did not go out in a message are deleted.
  useEffect(
    () => () => {
      for (const p of pendingRef.current) {
        p.controller.abort()
        if (p.upload) discardChatUpload(base, p.upload.key)
        if (p.preview) URL.revokeObjectURL(p.preview)
      }
    },
    [base],
  )

  const onDragOver = (e: DragEvent) => {
    if (!e.dataTransfer.types.includes('Files')) return
    e.preventDefault()
    setDragging(true)
  }
  const onDragLeave = (e: DragEvent) => {
    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false)
  }
  const onDrop = (e: DragEvent) => {
    if (!e.dataTransfer.files.length) return
    e.preventDefault()
    setDragging(false)
    addFiles([...e.dataTransfer.files])
  }
  const onPaste = (e: ClipboardEvent) => {
    const files = [...e.clipboardData.files]
    // A screenshot comes as a file only; text copied from a document can carry a picture of itself too.
    if (files.length && !e.clipboardData.types.includes('text/plain')) {
      e.preventDefault()
      addFiles(files)
    }
  }

  // ---------- Sending ----------

  const uploading = pending.some((p) => !p.upload && !p.error)
  const failed = pending.some((p) => p.error)
  const empty = text.trim() === '' && pending.length === 0
  // A success needs words: what happened.
  const canSend = !(success && text.trim() === '') && !empty && !uploading && !failed && !sending && pending.length <= MAX_CHAT_FILES

  const send = async (e?: FormEvent) => {
    e?.preventDefault()
    if (!canSend) return
    const sentText = text.trim()
    const sentFiles = pending
    setSending(true)
    setSendError('')
    // The box empties at once: what is written or attached while the message goes out belongs to the next one.
    setText('')
    setPending([])
    try {
      const files = sentFiles.flatMap((p) => (p.upload ? [p.upload] : []))
      const res = await api<{ message: ChatMessage }>(messagesUrl, { body: { text: sentText, files, kind: success ? 'success' : 'message' } })
      for (const p of sentFiles) if (p.preview) URL.revokeObjectURL(p.preview)
      setSuccess(false)
      setFirstUnreadId(null)
      scrollPlan.current = 'bottom'
      setMessages((list) => merge(list, [res.message]))
      textRef.current?.focus()
    } catch (err) {
      // Nothing went out: the message comes back to the box, before anything written meanwhile.
      setText((current) => (current.trim() ? `${sentText}\n${current}` : sentText))
      setPending((list) => [...sentFiles, ...list])
      setSendError(errorMessage(err))
    } finally {
      setSending(false)
    }
  }

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    // On a phone, Enter is a new line; the send button sends.
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && !touchScreen()) {
      e.preventDefault()
      void send()
    }
  }

  // The box grows with the text, up to a limit.
  useLayoutEffect(() => {
    const el = textRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 180)}px`
  }, [text])

  // ---------- Deleting ----------

  const remove = useCallback(
    async (id: string) => {
      try {
        await api(`${base}/messages/${id}`, { method: 'DELETE' })
        setMessages((list) => list.filter((m) => m.id !== id))
        setPinned((list) => list.filter((m) => m.id !== id))
      } catch (err) {
        setActionError(errorMessage(err))
      }
    },
    [base],
  )

  // ---------- Cheers, challenges, pins and reports ----------

  /** "cheer" and "join" for everybody, "pin" for the team. */
  const act = useCallback(
    async (id: string, action: 'cheer' | 'join' | 'pin', on: boolean) => {
      try {
        const res = await api<{ message: ChatMessage }>(`${base}/messages/${id}/${action}`, { body: { on } })
        applyUpdate(res.message)
      } catch (err) {
        setActionError(errorMessage(err))
      }
    },
    [applyUpdate, base],
  )

  const report = useCallback(
    async (id: string, reason: string) => {
      await api(`${base}/messages/${id}/report`, { body: { reason } })
    },
    [base],
  )

  useEffect(() => {
    if (!actionError) return
    const timer = window.setTimeout(() => setActionError(''), 6000)
    return () => window.clearTimeout(timer)
  }, [actionError])

  /** A pinned post in the strip: to the message when it is on the screen, otherwise its full text opens in the strip. */
  const goToPinned = (id: string) => {
    const el = document.getElementById(`m-${id}`)
    if (!el) {
      setOpenPin((open) => (open === id ? null : id))
      return
    }
    setOpenPin(null)
    el.scrollIntoView({ block: 'center', behavior: 'smooth' })
    el.classList.remove('is-flash')
    void el.offsetWidth
    el.classList.add('is-flash')
  }

  // ---------- View ----------

  return (
    <section className={`cm-view${dragging ? ' is-dragging' : ''}`} onDragOver={onDragOver} onDragLeave={onDragLeave} onDrop={onDrop} aria-label={`החדר ${room.name}`}>
      <header className="cm-view__head">
        <Icon name={room.adminOnly ? 'megaphone' : 'hash'} size={18} />
        <div>
          <h2>{room.name}</h2>
          {room.description && <p>{room.description}</p>}
        </div>
      </header>

      {pinned.length > 0 && (
        <ul className="cm-pins" aria-label="הודעות נעוצות">
          {pinned.map((p) => {
            const meta = p.kind === 'message' ? null : KIND_META[p.kind]
            return (
              <li key={p.id} className={`cm-pin${openPin === p.id ? ' is-open' : ''}`}>
                <button type="button" className="cm-pin__main" onClick={() => goToPinned(p.id)} aria-expanded={openPin === p.id}>
                  <Icon name={meta?.icon ?? 'pin'} size={16} />
                  <b>{meta?.label ?? 'נעוץ'}</b>
                  <span dir="auto">{openPin === p.id ? p.text : firstLine(p.text) || p.author.name}</span>
                </button>
                {isAdmin && (
                  <button type="button" className="icon-btn" onClick={() => void act(p.id, 'pin', false)} aria-label="ביטול הנעיצה" title="ביטול הנעיצה">
                    <Icon name="x" size={14} />
                  </button>
                )}
              </li>
            )
          })}
        </ul>
      )}

      <div className="cm-list" ref={listRef} onScroll={onScroll} role="log" aria-live="polite" aria-relevant="additions">
        {state === 'loading' ? (
          <div className="cm-list__center">
            <span className="spinner" />
          </div>
        ) : state === 'error' ? (
          <div className="cm-list__center">
            <Icon name="alert" size={28} />
            <p>{loadError}</p>
            <button type="button" className="btn btn--ghost btn--sm" onClick={() => void loadLatest()}>
              נסו שוב
            </button>
          </div>
        ) : (
          <>
            {hasMore ? (
              <button type="button" className="cm-list__older" onClick={() => void loadOlder()} disabled={olderBusy}>
                {olderBusy ? <span className="spinner" /> : 'הודעות קודמות'}
              </button>
            ) : (
              <div className="cm-list__start">
                <Icon name="hash" size={26} />
                <b>{room.isDefault ? 'ברוכים הבאים לחדר הכללי' : `ברוכים הבאים ל-# ${room.name}`}</b>
                <span>{messages.length ? 'זו תחילת השיחה בחדר.' : 'עוד אין כאן הודעות. כתבו את הראשונה.'}</span>
              </div>
            )}
            {messages.map((m, i) => {
              const prev = messages[i - 1]
              const newDay = !prev || dayKey(prev.createdAt) !== dayKey(m.createdAt)
              const unreadLine = m.id === firstUnreadId
              const grouped =
                prev !== undefined &&
                !newDay &&
                !unreadLine &&
                m.kind === 'message' &&
                prev.kind === 'message' &&
                prev.author.kind === m.author.kind &&
                prev.author.id === m.author.id &&
                Date.parse(m.createdAt) - Date.parse(prev.createdAt) < GROUP_MS
              const mine = m.author.kind === me.kind && m.author.id === me.id
              return (
                <Fragment key={m.id}>
                  {newDay && (
                    <div className="cm-day">
                      <span>{dayLabel(m.createdAt)}</span>
                    </div>
                  )}
                  {unreadLine && (
                    <div className="cm-unread-line">
                      <span>הודעות חדשות</span>
                    </div>
                  )}
                  <MessageRow
                    message={m}
                    grouped={grouped}
                    mine={mine}
                    myKey={myKey}
                    playerHref={playerLinks && m.author.kind === 'customer' ? `/players/${m.author.id}` : null}
                    canDelete={mine || canDeleteAny}
                    canPin={isAdmin}
                    canReport={!isAdmin && !mine}
                    onDelete={remove}
                    onAct={act}
                    onReport={report}
                    onOpen={setViewer}
                    onMediaLoad={onMediaLoad}
                  />
                </Fragment>
              )
            })}
          </>
        )}
      </div>

      {fresh > 0 && (
        <button type="button" className="cm-fresh" onClick={() => scrollToBottom(true)}>
          <Icon name="arrowDown" size={15} /> {fresh === 1 ? 'הודעה חדשה' : `${fresh} הודעות חדשות`}
        </button>
      )}

      {actionError && (
        <p className="cm-toast" role="alert">
          <Icon name="alert" size={16} /> {actionError}
        </p>
      )}

      {readOnly ? (
        <p className="cm-compose cm-compose--readonly">
          <Icon name="megaphone" size={18} />
          בחדר הזה רק ירין ואורן כותבים. אפשר לפרגן ולהצטרף לאתגרים.
        </p>
      ) : (
      <form className={`cm-compose${success ? ' is-success' : ''}`} onSubmit={send}>
        {success && (
          <p className="cm-compose__kind">
            <Icon name="trophy" size={15} /> ההודעה תעלה גם לקיר ההצלחות. ספרו מה קרה ומה עזר.
          </p>
        )}
        {pending.length > 0 && (
          <ul className="cm-compose__files">
            {pending.map((p) => (
              <li key={p.id} className={`cm-att${p.error ? ' is-error' : ''}`}>
                {p.preview ? <img src={p.preview} alt="" /> : <Icon name="file" size={20} />}
                <span className="cm-att__name" title={p.file.name}>
                  {p.file.name}
                  <small>{p.error ?? (p.upload ? formatBytes(p.file.size) : `${Math.round(p.progress * 100)}%`)}</small>
                </span>
                {!p.upload && !p.error && <i className="cm-att__bar" style={{ inlineSize: `${Math.round(p.progress * 100)}%` }} />}
                <button type="button" className="icon-btn" onClick={() => removePending(p)} aria-label={`הסרת ${p.file.name}`}>
                  <Icon name="x" size={14} />
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className="cm-compose__row">
          <button type="button" className="icon-btn cm-compose__attach" onClick={() => fileRef.current?.click()} aria-label="צירוף קבצים" title="צירוף תמונה, סרטון או קובץ">
            <Icon name="clip" size={20} />
          </button>
          <input
            ref={fileRef}
            type="file"
            multiple
            hidden
            onChange={(e) => {
              addFiles([...(e.target.files ?? [])])
              e.target.value = ''
            }}
          />
          <button
            type="button"
            className={`icon-btn cm-compose__attach cm-compose__success${success ? ' is-on' : ''}`}
            onClick={() => setSuccess((on) => !on)}
            aria-pressed={success}
            aria-label="זו הצלחה"
            title="זו הצלחה: ההודעה תעלה גם לקיר ההצלחות"
          >
            <Icon name="trophy" size={19} />
          </button>
          <textarea
            ref={textRef}
            className="cm-compose__text"
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={onKeyDown}
            onPaste={onPaste}
            rows={1}
            maxLength={4000}
            dir="auto"
            placeholder={success ? 'ספרו על ההצלחה…' : `הודעה ל-# ${room.name}`}
            aria-label="הודעה"
          />
          <button type="submit" className="btn btn--game cm-compose__send" disabled={!canSend} aria-label="שליחה" title={uploading ? 'הקבצים עולים…' : 'שליחה'}>
            {sending || uploading ? <span className="spinner" /> : <Icon name="send" size={18} className="cm-send-icon" />}
          </button>
        </div>
        {sendError && (
          <p className="cm-compose__error" role="alert">
            {sendError}
          </p>
        )}
      </form>
      )}

      {dragging && (
        <div className="cm-drop" aria-hidden="true">
          <Icon name="upload" size={30} />
          <b>שחררו כאן כדי לצרף</b>
        </div>
      )}

      {viewer && <ImageViewer file={viewer} onClose={() => setViewer(null)} />}
    </section>
  )
}

// ---------- One message ----------

type RowProps = {
  message: ChatMessage
  grouped: boolean
  mine: boolean
  /** The reader key of the viewer ("c:<id>" or "a:<id>"), to show their own cheer and join. */
  myKey: string
  /** The league card of the writer, or null. */
  playerHref: string | null
  canDelete: boolean
  canPin: boolean
  canReport: boolean
  onDelete: (id: string) => Promise<void>
  onAct: (id: string, action: 'cheer' | 'join' | 'pin', on: boolean) => Promise<void>
  onReport: (id: string, reason: string) => Promise<void>
  onOpen: (file: ChatFile) => void
  onMediaLoad: () => void
}

const MessageRow = memo(function MessageRow({ message: m, grouped, mine, myKey, playerHref, canDelete, canPin, canReport, onDelete, onAct, onReport, onOpen, onMediaLoad }: RowProps) {
  const [panel, setPanel] = useState<null | 'delete' | 'report'>(null)
  const [busy, setBusy] = useState(false)
  // On a phone (no hover) a tap on the message shows its tools.
  const [tapped, setTapped] = useState(false)
  const [reported, setReported] = useState<'' | 'done' | string>('')
  // The time the row first showed: enough to tell an ended challenge.
  const [now] = useState(() => Date.now())
  const staff = m.author.kind === 'admin'
  const meta = m.kind === 'message' ? null : KIND_META[m.kind]
  const cheered = m.cheers.includes(myKey)
  const joined = m.joined.includes(myKey)
  const ended = m.challengeEndsAt !== null && Date.parse(m.challengeEndsAt) < now
  // Posts of the team and successes always show the cheer; a plain message shows it once somebody cheered.
  const showCheers = m.kind !== 'message' || m.cheers.length > 0

  const run = async (work: () => Promise<void>) => {
    setBusy(true)
    try {
      await work()
    } finally {
      setBusy(false)
    }
  }

  const sendReport = (reason: string) =>
    run(async () => {
      try {
        await onReport(m.id, reason)
        setReported('done')
        setPanel(null)
      } catch (err) {
        setReported(errorMessage(err))
      }
    })

  return (
    <article
      id={`m-${m.id}`}
      className={`cm-msg${grouped ? ' is-grouped' : ''}${mine ? ' is-mine' : ''}${staff ? ' is-staff' : ''}${meta ? ` is-kind is-${m.kind}` : ''}`}
      onClick={() => {
        if (touchScreen()) setTapped((t) => !t)
      }}
    >
      <div className="cm-msg__side">{grouped ? <time className="cm-msg__hover-time">{timeLabel(m.createdAt)}</time> : <Avatar name={m.author.name} url={m.author.avatarUrl} size={38} />}</div>
      <div className="cm-msg__body">
        {!grouped && (
          <header className="cm-msg__head">
            {playerHref ? (
              <Link to={playerHref} className="cm-msg__name" title="לכרטיס בליגה" onClick={(e) => e.stopPropagation()}>
                <b>{m.author.name}</b>
              </Link>
            ) : (
              <b>{m.author.name}</b>
            )}
            {staff && <span className="cm-msg__staff">צוות</span>}
            {meta && (
              <span className={`cm-kind cm-kind--${m.kind}`}>
                <Icon name={meta.icon} size={13} /> {meta.label}
              </span>
            )}
            {m.pinnedAt && (
              <span className="cm-kind cm-kind--pin">
                <Icon name="pin" size={13} /> נעוץ
              </span>
            )}
            <time dateTime={m.createdAt}>{timeLabel(m.createdAt)}</time>
          </header>
        )}
        {m.event && (
          <div className="cm-event">
            <Icon name="calendar" size={20} />
            <div>
              <b>{dateTimeLabel(m.event.at)}</b>
              {m.event.place && <span dir="auto">{m.event.place}</span>}
            </div>
          </div>
        )}
        {m.text && (
          <p className="cm-msg__text" dir="auto">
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
        {m.files.length > 0 && (
          <div className="cm-msg__files">
            {m.files.map((f, i) => (
              <FileView key={i} file={f} onOpen={onOpen} onLoad={onMediaLoad} />
            ))}
          </div>
        )}
        {(showCheers || m.kind === 'challenge') && (
          <div className="cm-react">
            {m.kind === 'challenge' && (
              <>
                <span className={`cm-react__ends${ended ? ' is-ended' : ''}`}>
                  <Icon name="clock" size={14} /> {ended ? 'האתגר הסתיים' : m.challengeEndsAt ? `עד ${dateTimeLabel(m.challengeEndsAt)}` : 'אתגר פתוח'}
                </span>
                {(!ended || joined) && (
                  <button
                    type="button"
                    className={`cm-react__join${joined ? ' is-on' : ''}`}
                    aria-pressed={joined}
                    disabled={busy || (ended && !joined)}
                    onClick={(e) => {
                      e.stopPropagation()
                      void run(() => onAct(m.id, 'join', !joined))
                    }}
                  >
                    <Icon name={joined ? 'check' : 'flag'} size={14} /> {joined ? 'הצטרפתי' : 'אני בפנים'}
                  </button>
                )}
                {m.joined.length > 0 && <span className="cm-react__count">{m.joined.length === 1 ? 'משתתף אחד' : `${m.joined.length} משתתפים`}</span>}
              </>
            )}
            {showCheers && (
              <button
                type="button"
                className={`cm-react__cheer${cheered ? ' is-on' : ''}`}
                aria-pressed={cheered}
                aria-label={cheered ? 'ביטול הפרגון' : 'פרגון'}
                title={cheered ? 'ביטול הפרגון' : 'פרגון'}
                disabled={busy}
                onClick={(e) => {
                  e.stopPropagation()
                  void run(() => onAct(m.id, 'cheer', !cheered))
                }}
              >
                <Icon name="heart" size={14} /> {m.cheers.length > 0 ? m.cheers.length : 'פרגון'}
              </button>
            )}
          </div>
        )}
        {panel === 'report' && (
          <div className="cm-report" onClick={(e) => e.stopPropagation()}>
            <b>למה לדווח על ההודעה? רק הצוות יראה את הדיווח.</b>
            <div className="cm-report__reasons">
              {REPORT_REASONS.map((reason) => (
                <button key={reason} type="button" className="btn btn--ghost btn--sm" disabled={busy} onClick={() => void sendReport(reason)}>
                  {reason}
                </button>
              ))}
              <button type="button" className="btn btn--ghost btn--sm" onClick={() => setPanel(null)}>
                ביטול
              </button>
            </div>
            {reported && reported !== 'done' && <p className="cm-compose__error">{reported}</p>}
          </div>
        )}
        {reported === 'done' && (
          <p className="cm-report__done" role="status">
            <Icon name="check" size={14} /> תודה. הצוות יבדוק את ההודעה.
          </p>
        )}
      </div>
      <div className={`cm-msg__tools${panel || tapped ? ' is-open' : ''}`} onClick={(e) => e.stopPropagation()}>
        {panel === 'delete' ? (
          <>
            <button type="button" className="btn btn--danger btn--sm" disabled={busy} onClick={() => void run(async () => onDelete(m.id)).then(() => setPanel(null))}>
              מחיקה
            </button>
            <button type="button" className="btn btn--ghost btn--sm" onClick={() => setPanel(null)}>
              ביטול
            </button>
          </>
        ) : (
          <>
            {!showCheers && (
              <button type="button" className="icon-btn" disabled={busy} onClick={() => void run(() => onAct(m.id, 'cheer', true))} aria-label="פרגון" title="פרגון">
                <Icon name="heart" size={15} />
              </button>
            )}
            {canPin && (
              <button
                type="button"
                className={`icon-btn${m.pinnedAt ? ' is-on' : ''}`}
                disabled={busy}
                onClick={() => void run(() => onAct(m.id, 'pin', !m.pinnedAt))}
                aria-label={m.pinnedAt ? 'ביטול הנעיצה' : 'נעיצה בראש החדר'}
                title={m.pinnedAt ? 'ביטול הנעיצה' : 'נעיצה בראש החדר'}
              >
                <Icon name="pin" size={15} />
              </button>
            )}
            {canReport && reported !== 'done' && (
              <button type="button" className="icon-btn" onClick={() => setPanel('report')} aria-label="דיווח לצוות" title="דיווח לצוות">
                <Icon name="alert" size={15} />
              </button>
            )}
            {canDelete && (
              <button type="button" className="icon-btn icon-btn--danger" onClick={() => setPanel('delete')} aria-label="מחיקת ההודעה" title="מחיקת ההודעה">
                <Icon name="trash" size={15} />
              </button>
            )}
          </>
        )}
      </div>
    </article>
  )
})

/** A picture or video fits a box of 360 x 320 and keeps its shape; the box has its size before the file loads. */
function fit(file: ChatFile) {
  if (!file.width || !file.height) return undefined
  const scale = Math.min(1, 360 / file.width, 320 / file.height)
  return { width: Math.round(file.width * scale), aspectRatio: `${file.width} / ${file.height}` }
}

function FileView({ file, onOpen, onLoad }: { file: ChatFile; onOpen: (file: ChatFile) => void; onLoad: () => void }) {
  if (!file.url) {
    return (
      <span className="cm-file cm-file--doc is-missing">
        <Icon name="alert" size={18} /> הקובץ לא זמין
      </span>
    )
  }
  if (file.contentType.startsWith('image/')) {
    return (
      <button type="button" className="cm-file cm-file--image" onClick={() => onOpen(file)} aria-label={`פתיחת התמונה ${file.fileName}`}>
        <img src={file.url} alt={file.fileName} loading="lazy" style={fit(file)} onLoad={onLoad} />
      </button>
    )
  }
  if (file.contentType.startsWith('video/')) {
    return <video className="cm-file cm-file--video" src={file.url} controls preload="metadata" playsInline style={fit(file)} onLoadedMetadata={onLoad} />
  }
  if (file.contentType.startsWith('audio/')) {
    return (
      <div className="cm-file cm-file--audio">
        <span className="cm-file__name">{file.fileName}</span>
        <audio src={file.url} controls preload="none" />
      </div>
    )
  }
  return (
    <a className="cm-file cm-file--doc" href={file.downloadUrl ?? file.url} download={file.fileName}>
      <Icon name="file" size={22} />
      <span className="cm-file__name">
        {file.fileName}
        <small>{formatBytes(file.size)}</small>
      </span>
      <Icon name="download" size={18} />
    </a>
  )
}

function ImageViewer({ file, onClose }: { file: ChatFile; onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  // On the body: the page moves in with a transform, and a fixed box inside it would sit in the page, not on the screen.
  return createPortal(
    <div className="cm-viewer" role="dialog" aria-modal="true" aria-label={file.fileName} onClick={onClose}>
      <img src={file.url ?? ''} alt={file.fileName} onClick={(e) => e.stopPropagation()} />
      <div className="cm-viewer__bar" onClick={(e) => e.stopPropagation()}>
        <span>{file.fileName}</span>
        <a className="btn btn--light btn--sm" href={file.downloadUrl ?? file.url ?? ''} download={file.fileName}>
          <Icon name="download" size={16} /> הורדה
        </a>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="סגירה">
          <Icon name="x" />
        </button>
      </div>
    </div>,
    document.body,
  )
}
