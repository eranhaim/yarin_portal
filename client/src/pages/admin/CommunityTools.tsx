import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { AutoTextarea } from '../../components/AutoTextarea'
import { Avatar } from '../../components/Avatar'
import { firstLine, KIND_META } from '../../components/community/kinds'
import { Icon, type IconName } from '../../components/Icon'
import { Modal } from '../../components/Modal'
import { api, ApiError, errorMessage } from '../../lib/api'
import { dayLabel, timeLabel } from '../../lib/chat'
import type { ChatReport, ChatRoom } from '../../lib/types'

// PDF task 64: the team runs the community without a developer. Six tools over the rooms of a plan: an announcement,
// a success, an event, a challenge, the rooms (with the suggested set) and the reports of customers. The AI suggests
// a weekly discussion or challenge from what the plan's participants have in common.

export type PostKind = 'announcement' | 'success' | 'event' | 'challenge'
export type IdeaKind = 'discussion' | 'challenge'

type PlanPicture = {
  participants: number
  bottlenecks: { label: string; count: number }[]
  stages: { label: string; count: number }[]
  lateTasks: number
  returnedTasks: number
  messagesThisWeek: number
  successesThisMonth: number
}

type Idea = { title: string; text: string; why: string }

const TILE_HINT: Record<PostKind, string> = {
  announcement: 'עדכון לכל המשתתפים',
  success: 'הצלחה לקיר ההצלחות',
  event: 'מפגש, לייב או סדנה',
  challenge: 'משימה קצרה לשבוע',
}

type ToolsProps = {
  planId: string
  reportsCount: number
  onPost: (kind: PostKind) => void
  onRooms: () => void
  onReports: () => void
  onIdea: (kind: IdeaKind) => void
}

/** The six tiles and the AI box above the rooms. */
export function CommunityTools({ planId, reportsCount, onPost, onRooms, onReports, onIdea }: ToolsProps) {
  const [picture, setPicture] = useState<{ picture: PlanPicture; ai: boolean } | null>(null)

  useEffect(() => {
    api<{ picture: PlanPicture; ai: boolean }>(`/admin/chat/plans/${planId}/picture`)
      .then(setPicture)
      .catch(() => setPicture(null))
  }, [planId])

  const tiles: { key: string; icon: IconName; label: string; hint: string; onClick: () => void; count?: number }[] = [
    ...(['announcement', 'success', 'event', 'challenge'] as const).map((kind) => ({
      key: kind,
      icon: KIND_META[kind].icon,
      label: { announcement: 'פרסום הודעה', success: 'שיתוף הצלחה', event: 'יצירת אירוע', challenge: 'פתיחת אתגר' }[kind],
      hint: TILE_HINT[kind],
      onClick: () => onPost(kind),
    })),
    { key: 'rooms', icon: 'hash', label: 'ניהול חדרים', hint: 'פתיחה, עריכה וחדרים מומלצים', onClick: onRooms },
    { key: 'reports', icon: 'alert', label: 'ניהול דיווחים', hint: reportsCount ? 'יש דיווחים שמחכים לכם' : 'אין דיווחים פתוחים', onClick: onReports, count: reportsCount },
  ]

  const top = picture?.picture.bottlenecks[0]
  return (
    <div className="cmt">
      <ul className="cmt-tiles">
        {tiles.map((t) => (
          <li key={t.key}>
            <button type="button" className={`cmt-tile cmt-tile--${t.key}`} onClick={t.onClick}>
              <span className="cmt-tile__icon">
                <Icon name={t.icon} size={22} />
              </span>
              <b>{t.label}</b>
              <small>{t.hint}</small>
              {t.count ? <span className="cmt-tile__count">{t.count}</span> : null}
            </button>
          </li>
        ))}
      </ul>
      <section className="cmt-ai" aria-label="הצעת תוכן לקהילה באמצעות AI">
        <span className="cmt-ai__icon">
          <Icon name="sparkles" size={22} />
        </span>
        <div className="cmt-ai__text">
          <b>הצעת תוכן לקהילה באמצעות AI</b>
          <span>
            {picture
              ? top
                ? `החסם הנפוץ בתוכנית: ${top.label} (${top.count} מתוך ${picture.picture.participants}). ${picture.picture.lateTasks} משימות באיחור, ${picture.picture.messagesThisWeek} הודעות השבוע.`
                : `${picture.picture.participants} משתתפים, ${picture.picture.messagesThisWeek} הודעות השבוע.`
              : 'ה-AI רואה רק מספרים של כל התוכנית, בלי שמות ובלי תוכן של לקוחות.'}
          </span>
          {picture && !picture.ai && <span className="cmt-ai__off">הבינה המלאכותית לא מחוברת כרגע.</span>}
        </div>
        <div className="cmt-ai__actions">
          <button type="button" className="btn btn--ghost btn--sm" disabled={picture?.ai === false} onClick={() => onIdea('discussion')}>
            <Icon name="chat" size={16} /> הצעה לדיון שבועי
          </button>
          <button type="button" className="btn btn--ghost btn--sm" disabled={picture?.ai === false} onClick={() => onIdea('challenge')}>
            <Icon name="flag" size={16} /> הצעה לאתגר
          </button>
        </div>
      </section>
    </div>
  )
}

// ---------- A post of the team ----------

const TITLES: Record<PostKind, string> = {
  announcement: 'פרסום הודעה לקהילה',
  success: 'שיתוף הצלחה',
  event: 'יצירת אירוע',
  challenge: 'פתיחת אתגר',
}

const PLACEHOLDERS: Record<PostKind, string> = {
  announcement: 'מה חשוב שכל המשתתפים יידעו?',
  success: 'איזו הצלחה קרתה? למשל: לקוחה מהתוכנית סגרה את העסקה הראשונה שלה אחרי שיחת מכירה אחת.',
  event: 'על מה המפגש, למי הוא מתאים ומה להכין.',
  challenge: 'מה עושים השבוע, ואיך מדווחים בקהילה.',
}

/** The room a post goes to when the team did not choose: a team room for team posts, a success room for successes. */
function defaultRoom(rooms: ChatRoom[], kind: PostKind): string {
  const general = rooms.find((r) => r.isDefault) ?? rooms[0]
  const byName = (word: string) => rooms.find((r) => r.name.includes(word))
  if (kind === 'success') return (byName('הצלח') ?? general)?.id ?? ''
  if (kind === 'challenge') return (byName('אתגר') ?? rooms.find((r) => r.adminOnly) ?? general)?.id ?? ''
  return (rooms.find((r) => r.adminOnly) ?? general)?.id ?? ''
}

const pad = (n: number) => String(n).padStart(2, '0')
const dateInput = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`

type PostProps = {
  planId: string
  rooms: ChatRoom[]
  kind: PostKind
  /** Opened from the AI box: the suggestion loads at once. */
  idea?: IdeaKind
  onClose: () => void
  onPosted: (roomId: string) => void
}

/** Mount only while open, so each opening starts with a fresh form. */
export function PostModal({ planId, rooms, kind, idea, onClose, onPosted }: PostProps) {
  const [roomId, setRoomId] = useState(() => defaultRoom(rooms, kind))
  const [text, setText] = useState('')
  const [eventDate, setEventDate] = useState(() => dateInput(new Date(Date.now() + 2 * 86_400_000)))
  const [eventTime, setEventTime] = useState('19:00')
  const [place, setPlace] = useState('')
  const [endDate, setEndDate] = useState(() => dateInput(new Date(Date.now() + 7 * 86_400_000)))
  const [pin, setPin] = useState(kind !== 'success')
  const [today] = useState(() => dateInput(new Date()))
  const [hint, setHint] = useState('')
  const [why, setWhy] = useState('')
  const [aiBusy, setAiBusy] = useState(false)
  const [busy, setBusy] = useState(false)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState<string | null>(null)
  const aiKind: IdeaKind | null = kind === 'challenge' ? 'challenge' : kind === 'announcement' ? 'discussion' : null

  const suggest = useCallback(
    async (which: IdeaKind, note: string) => {
      setAiBusy(true)
      setFormError(null)
      try {
        const res = await api<{ idea: Idea }>(`/admin/chat/plans/${planId}/idea`, { body: { kind: which, hint: note } })
        setText(res.idea.text)
        setWhy(res.idea.why)
      } catch (err) {
        setFormError(errorMessage(err))
      } finally {
        setAiBusy(false)
      }
    },
    [planId],
  )

  useEffect(() => {
    if (idea) void suggest(idea, '')
  }, [idea, suggest])

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setErrors({})
    setFormError(null)
    if (!text.trim()) {
      setErrors({ text: 'כתבו את תוכן הפוסט' })
      return
    }
    const at = kind === 'event' ? new Date(`${eventDate}T${eventTime || '00:00'}`) : null
    if (at && Number.isNaN(at.getTime())) {
      setErrors({ event: 'בחרו תאריך ושעה לאירוע' })
      return
    }
    const ends = kind === 'challenge' ? new Date(`${endDate}T23:59`) : null
    if (ends && (Number.isNaN(ends.getTime()) || ends.getTime() < Date.now())) {
      setErrors({ challengeEndsAt: 'בחרו תאריך סיום עתידי' })
      return
    }
    setBusy(true)
    try {
      await api(`/admin/chat/rooms/${roomId}/messages`, {
        body: {
          text: text.trim(),
          files: [],
          kind,
          pin,
          event: at ? { at: at.toISOString(), place: place.trim() } : null,
          challengeEndsAt: ends ? ends.toISOString() : null,
        },
      })
      onPosted(roomId)
    } catch (err) {
      if (err instanceof ApiError) setErrors(err.fields)
      setFormError(errorMessage(err))
      setBusy(false)
    }
  }

  const meta = KIND_META[kind]
  return (
    <Modal
      open
      onClose={onClose}
      title={TITLES[kind]}
      footer={
        <>
          <button type="button" className="btn btn--ghost" onClick={onClose} disabled={busy}>
            ביטול
          </button>
          <button type="submit" form="post-form" className="btn btn--primary" disabled={busy || aiBusy || !roomId}>
            {busy ? <span className="spinner" /> : <Icon name={meta.icon} size={16} />} פרסום
          </button>
        </>
      }
    >
      <form id="post-form" className="adm-form cmt-post" onSubmit={submit} noValidate>
        {formError && (
          <div className="alert alert--error" role="alert">
            <Icon name="alert" size={18} /> {formError}
          </div>
        )}
        <label className="field">
          <span className="field__label">חדר</span>
          <select className="input" value={roomId} onChange={(e) => setRoomId(e.target.value)}>
            {rooms.map((r) => (
              <option key={r.id} value={r.id}>
                # {r.name}
                {r.adminOnly ? ' (רק הצוות כותב)' : ''}
              </option>
            ))}
          </select>
        </label>

        {aiKind && (
          <div className="cmt-post__ai">
            <input
              className="input"
              value={hint}
              onChange={(e) => setHint(e.target.value)}
              maxLength={500}
              placeholder={aiKind === 'challenge' ? 'נושא לאתגר (לא חובה), למשל: פנייה ללקוחות ישנים' : 'נושא לדיון (לא חובה), למשל: תמחור'}
              aria-label="נושא להצעה"
            />
            <button type="button" className="btn btn--ghost btn--sm" onClick={() => void suggest(aiKind, hint)} disabled={aiBusy || busy}>
              {aiBusy ? <span className="spinner" /> : <Icon name="sparkles" size={16} />} הצעה בעזרת AI
            </button>
          </div>
        )}
        {why && (
          <p className="cmt-post__why">
            <Icon name="bulb" size={15} /> {why}
          </p>
        )}

        <label className="field">
          <span className="field__label">התוכן *</span>
          <AutoTextarea
            className="textarea"
            rows={6}
            value={text}
            onChange={(e) => setText(e.target.value)}
            maxLength={4000}
            placeholder={aiBusy ? 'ה-AI כותב הצעה…' : PLACEHOLDERS[kind]}
            aria-invalid={Boolean(errors.text)}
            autoFocus={!idea}
          />
          {errors.text && <span className="field__error">{errors.text}</span>}
        </label>

        {kind === 'event' && (
          <div className="cmt-post__row">
            <label className="field">
              <span className="field__label">תאריך *</span>
              <input className="input" type="date" value={eventDate} onChange={(e) => setEventDate(e.target.value)} aria-invalid={Boolean(errors.event)} />
            </label>
            <label className="field">
              <span className="field__label">שעה *</span>
              <input className="input" type="time" value={eventTime} onChange={(e) => setEventTime(e.target.value)} />
            </label>
            <label className="field cmt-post__place">
              <span className="field__label">איפה</span>
              <input className="input" value={place} onChange={(e) => setPlace(e.target.value)} maxLength={200} placeholder="קישור לזום או כתובת" dir="auto" />
            </label>
            {errors.event && <span className="field__error">{errors.event}</span>}
          </div>
        )}

        {kind === 'challenge' && (
          <label className="field">
            <span className="field__label">האתגר נגמר בתאריך</span>
            <input className="input" type="date" value={endDate} min={today} onChange={(e) => setEndDate(e.target.value)} aria-invalid={Boolean(errors.challengeEndsAt)} />
            {errors.challengeEndsAt && <span className="field__error">{errors.challengeEndsAt}</span>}
          </label>
        )}

        <label className="toggle">
          <input type="checkbox" checked={pin} onChange={(e) => setPin(e.target.checked)} />
          <span>לנעוץ בראש החדר (עד 3 הודעות נעוצות מוצגות)</span>
        </label>
        {kind === 'success' && <p className="field__hint">ההצלחה עולה לחדר ולקיר ההצלחות של התוכנית. אל תכתבו פרטים של לקוח בלי הסכמה שלו.</p>}
      </form>
    </Modal>
  )
}

// ---------- Reports ----------

export function ReportsModal({ planId, onClose, onChanged }: { planId: string; onClose: () => void; onChanged: () => void }) {
  const [items, setItems] = useState<ChatReport[] | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      const res = await api<{ items: ChatReport[] }>(`/admin/chat/plans/${planId}/reports`)
      setItems(res.items)
    } catch (err) {
      setError(errorMessage(err))
    }
  }, [planId])

  useEffect(() => {
    void load()
  }, [load])

  const decide = async (id: string, action: 'delete' | 'keep') => {
    setBusy(id)
    setError('')
    try {
      if (action === 'delete') await api(`/admin/chat/messages/${id}`, { method: 'DELETE' })
      else await api(`/admin/chat/messages/${id}/reports/dismiss`, { body: {} })
      setItems((list) => list?.filter((r) => r.message.id !== id) ?? list)
      onChanged()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(null)
    }
  }

  return (
    <Modal open onClose={onClose} title="דיווחים של משתתפים" size="lg">
      <div className="cmt-reports">
        {error && (
          <div className="alert alert--error" role="alert">
            <Icon name="alert" size={18} /> {error}
          </div>
        )}
        {!items ? (
          !error && <span className="spinner" />
        ) : items.length === 0 ? (
          <p className="cmt-empty">
            <Icon name="check" size={20} /> אין דיווחים פתוחים. כשמשתתף ידווח על הודעה, היא תופיע כאן.
          </p>
        ) : (
          <ul className="cmt-reports__list">
            {items.map((r) => (
              <li key={r.message.id} className="cmt-report">
                <header>
                  <Avatar name={r.message.author.name} url={r.message.author.avatarUrl} size={32} />
                  <b>{r.message.author.name}</b>
                  <span>
                    # {r.roomName} · {dayLabel(r.message.createdAt)}, {timeLabel(r.message.createdAt)}
                  </span>
                </header>
                <p className="cmt-report__text" dir="auto">
                  {r.message.text || (r.message.files.length ? `${r.message.files.length} קבצים` : '')}
                </p>
                <ul className="cmt-report__why">
                  {r.reports.map((x, i) => (
                    <li key={i}>
                      <Icon name="alert" size={13} /> <b>{x.reason || 'בלי סיבה'}</b> · {x.name} · {dayLabel(x.at)}
                    </li>
                  ))}
                </ul>
                <div className="cmt-report__actions">
                  <button type="button" className="btn btn--danger btn--sm" disabled={busy !== null} onClick={() => void decide(r.message.id, 'delete')}>
                    {busy === r.message.id ? <span className="spinner" /> : <Icon name="trash" size={15} />} מחיקת ההודעה
                  </button>
                  <button type="button" className="btn btn--ghost btn--sm" disabled={busy !== null} onClick={() => void decide(r.message.id, 'keep')}>
                    <Icon name="check" size={15} /> השארת ההודעה
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Modal>
  )
}

// ---------- Rooms ----------

type Suggested = { name: string; description: string; adminOnly: boolean }

type RoomsProps = {
  planId: string
  rooms: ChatRoom[]
  onClose: () => void
  onEdit: (room: ChatRoom | 'new') => void
  /** The suggested rooms were added: load the list again. */
  onAdded: () => Promise<void>
}

export function RoomsModal({ planId, rooms, onClose, onEdit, onAdded }: RoomsProps) {
  const [suggested, setSuggested] = useState<Suggested[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    api<{ rooms: Suggested[] }>('/admin/chat/suggested-rooms')
      .then((res) => setSuggested(res.rooms))
      .catch((err) => setError(errorMessage(err)))
  }, [])

  const taken = new Set(rooms.map((r) => r.name.trim()))
  const missing = suggested?.filter((s) => !taken.has(s.name)) ?? []

  const addSuggested = async () => {
    setBusy(true)
    setError('')
    try {
      const res = await api<{ added: string[] }>(`/admin/chat/plans/${planId}/rooms/suggested`, { body: {} })
      await onAdded()
      setNote(res.added.length ? `נפתחו ${res.added.length} חדרים: ${res.added.join(', ')}` : 'כל החדרים המומלצים כבר פתוחים.')
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title="ניהול חדרים"
      footer={
        <>
          <button type="button" className="btn btn--ghost" onClick={onClose}>
            סגירה
          </button>
          <button type="button" className="btn btn--primary" onClick={() => onEdit('new')}>
            <Icon name="plus" size={16} /> חדר חדש
          </button>
        </>
      }
    >
      <div className="cmt-rooms">
        {error && (
          <div className="alert alert--error" role="alert">
            <Icon name="alert" size={18} /> {error}
          </div>
        )}
        {note && <div className="alert alert--info">{note}</div>}
        <ul className="cmt-rooms__list">
          {rooms.map((r) => (
            <li key={r.id}>
              <Icon name={r.adminOnly ? 'megaphone' : 'hash'} size={16} />
              <div>
                <b>{r.name}</b>
                <small>{r.adminOnly ? 'רק הצוות כותב · ' : ''}{r.description ? firstLine(r.description, 70) : 'בלי תיאור'}</small>
              </div>
              <button type="button" className="icon-btn" onClick={() => onEdit(r)} aria-label={`עריכת ${r.name}`} title="עריכה">
                <Icon name="edit" size={16} />
              </button>
            </li>
          ))}
        </ul>
        {missing.length > 0 && (
          <section className="cmt-rooms__suggested">
            <b>החדרים המומלצים לקהילה</b>
            <ul>
              {missing.map((s) => (
                <li key={s.name}>
                  <Icon name={s.adminOnly ? 'megaphone' : 'hash'} size={14} /> {s.name}
                  <small> · {s.description}</small>
                </li>
              ))}
            </ul>
            <button type="button" className="btn btn--ghost btn--sm" onClick={() => void addSuggested()} disabled={busy}>
              {busy ? <span className="spinner" /> : <Icon name="plus" size={15} />} פתיחת {missing.length === 1 ? 'החדר המומלץ' : `${missing.length} החדרים המומלצים`}
            </button>
          </section>
        )}
      </div>
    </Modal>
  )
}
