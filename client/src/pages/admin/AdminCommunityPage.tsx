import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { Link } from 'react-router'
import { AutoTextarea } from '../../components/AutoTextarea'
import { ChatView } from '../../components/community/ChatView'
import { RoomList } from '../../components/community/RoomList'
import { SuccessWall } from '../../components/community/SuccessWall'
import { useCommunity } from '../../components/community/useCommunity'
import { Icon } from '../../components/Icon'
import { Modal } from '../../components/Modal'
import { api, ApiError, errorMessage } from '../../lib/api'
import type { AdminIdentity, ChatRoom, PlanListItem } from '../../lib/types'
import { CommunityTools, PostModal, ReportsModal, RoomsModal, type IdeaKind, type PostKind } from './CommunityTools'

const PLAN_KEY = 'yp:admin-community-plan'

type Props = {
  me: AdminIdentity
  /** What the admin did not see yet, per plan (kept by the admin shell for the badge in the menu). */
  unreadByPlan: Record<string, number>
  /** Called after the admin saw new messages, so the badge in the menu loads again. */
  onRead: () => void
}

/** The community of each plan, as the admins see it: all rooms, write anywhere, open and close rooms. */
export function AdminCommunityPage({ me, unreadByPlan, onRead }: Props) {
  const [plans, setPlans] = useState<PlanListItem[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [planId, setPlanId] = useState<string | null>(() => localStorage.getItem(PLAN_KEY))

  useEffect(() => {
    api<{ plans: PlanListItem[] }>('/admin/plans')
      .then((res) => {
        setPlans(res.plans)
        // A deleted (or unknown) plan: the first plan opens.
        setPlanId((id) => (id && res.plans.some((p) => p.id === id) ? id : (res.plans[0]?.id ?? null)))
      })
      .catch((err) => setError(errorMessage(err)))
  }, [])

  useEffect(() => {
    if (planId) localStorage.setItem(PLAN_KEY, planId)
  }, [planId])

  const plan = plans?.find((p) => p.id === planId) ?? null

  return (
    <div className="adm-page adm-community">
      <header className="adm-page__head">
        <div>
          <h1>קהילה</h1>
          <p>חדרי השיחה של הלקוחות בכל תוכנית: הודעות, הצלחות, אירועים ואתגרים. כל מי שמשויך לתוכנית רואה את החדרים שלה.</p>
        </div>
        {plans && plans.length > 1 && (
          <label className="adm-community__plan">
            <span className="field__label">תוכנית</span>
            <select className="input" value={planId ?? ''} onChange={(e) => setPlanId(e.target.value)}>
              {plans.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title}
                  {p.id !== planId && unreadByPlan[p.id] ? ` · ${unreadByPlan[p.id] >= 100 ? '99+' : unreadByPlan[p.id]} חדשות` : ''}
                </option>
              ))}
            </select>
          </label>
        )}
      </header>

      {error && (
        <div className="alert alert--error" role="alert">
          <Icon name="alert" size={18} /> {error}
        </div>
      )}

      {plans === null && !error ? (
        <div className="page-loader">
          <span className="spinner" />
        </div>
      ) : plans && plans.length === 0 ? (
        <div className="adm-empty">
          <span className="adm-empty__icon">
            <Icon name="chat" size={30} />
          </span>
          <h2>עדיין אין תוכניות</h2>
          <p>לכל תוכנית יש קהילה משלה, עם חדר כללי. צרו תוכנית ושייכו אליה לקוחות.</p>
          <Link to="/admin/plans/new" className="btn btn--primary">
            <Icon name="plus" size={18} /> תוכנית חדשה
          </Link>
        </div>
      ) : (
        plan && <PlanCommunity key={plan.id} planId={plan.id} me={me} onRead={onRead} />
      )}
    </div>
  )
}

const REPORTS_POLL_MS = 60_000

/** One plan's rooms. Keyed by the plan, so a change of plan starts clean (rooms, open room, stream). */
function PlanCommunity({ planId, me, onRead }: { planId: string; me: AdminIdentity; onRead: () => void }) {
  const actor = useMemo(() => ({ kind: 'admin' as const, id: me.id }), [me.id])
  const { rooms, error, active, select, bus, onSeen, reload } = useCommunity({
    roomsPath: `/admin/chat/plans/${planId}/rooms`,
    streamUrl: `/api/admin/chat/plans/${planId}/stream`,
    me: actor,
    storageKey: `yp:admin-community-room:${planId}`,
  })
  // null: closed; 'new': a new room; a room: edit it.
  const [editing, setEditing] = useState<ChatRoom | 'new' | null>(null)
  const [tab, setTab] = useState<'rooms' | 'wall'>('rooms')
  const [post, setPost] = useState<{ kind: PostKind; idea?: IdeaKind } | null>(null)
  const [dialog, setDialog] = useState<'rooms' | 'reports' | null>(null)
  const [reportsCount, setReportsCount] = useState(0)

  // Reports never go through the stream (customers share it), so the count loads now and then.
  const loadReports = useCallback(async () => {
    try {
      const res = await api<{ items: unknown[] }>(`/admin/chat/plans/${planId}/reports`)
      setReportsCount(res.items.length)
    } catch {
      // The next round tries again.
    }
  }, [planId])

  useEffect(() => {
    void loadReports()
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void loadReports()
    }, REPORTS_POLL_MS)
    return () => window.clearInterval(timer)
  }, [loadReports])

  const seen = useCallback(
    (roomId: string) => {
      onSeen(roomId)
      onRead()
    },
    [onRead, onSeen],
  )

  if (error && !rooms) {
    return (
      <div className="alert alert--error" role="alert">
        <Icon name="alert" size={18} /> {error.message}
        <button type="button" className="btn btn--ghost btn--sm" onClick={() => void reload()}>
          נסו שוב
        </button>
      </div>
    )
  }
  if (!rooms) {
    return (
      <div className="page-loader">
        <span className="spinner" />
      </div>
    )
  }

  return (
    <>
      <CommunityTools
        planId={planId}
        reportsCount={reportsCount}
        onPost={(kind) => setPost({ kind })}
        onRooms={() => setDialog('rooms')}
        onReports={() => setDialog('reports')}
        onIdea={(idea) => setPost({ kind: idea === 'challenge' ? 'challenge' : 'announcement', idea })}
      />
      <div className="adm-tabs" role="tablist" aria-label="תצוגת הקהילה">
        <button type="button" role="tab" aria-selected={tab === 'rooms'} className="adm-tab" onClick={() => setTab('rooms')}>
          <Icon name="hash" size={16} /> חדרים
        </button>
        <button type="button" role="tab" aria-selected={tab === 'wall'} className="adm-tab" onClick={() => setTab('wall')}>
          <Icon name="trophy" size={16} /> קיר ההצלחות
        </button>
      </div>
      {tab === 'rooms' ? (
        <div className="cm-shell">
          <RoomList rooms={rooms} activeId={active?.id ?? null} onSelect={select} onCreate={() => setEditing('new')} onEdit={setEditing} />
          {active && <ChatView key={active.id} base="/admin/chat" room={active} me={actor} canDeleteAny bus={bus} onSeen={seen} />}
        </div>
      ) : (
        <div className="cm-wall-shell">
          <SuccessWall
            url={`/admin/chat/plans/${planId}/successes`}
            base="/admin/chat"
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
      {post && (
        <PostModal
          planId={planId}
          rooms={rooms}
          kind={post.kind}
          idea={post.idea}
          onClose={() => setPost(null)}
          onPosted={(roomId) => {
            setPost(null)
            select(roomId)
            setTab('rooms')
          }}
        />
      )}
      {dialog === 'rooms' && !editing && (
        <RoomsModal planId={planId} rooms={rooms} onClose={() => setDialog(null)} onEdit={setEditing} onAdded={reload} />
      )}
      {dialog === 'reports' && <ReportsModal planId={planId} onClose={() => setDialog(null)} onChanged={() => void loadReports()} />}
      {editing && (
        <RoomFormModal
          planId={planId}
          room={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          // The dialog stays (busy) until the list has the change, so the room never shows in its old state.
          onSaved={async (id) => {
            await reload()
            select(id)
            setEditing(null)
          }}
          onDeleted={async () => {
            await reload()
            setEditing(null)
          }}
        />
      )}
    </>
  )
}

type FormProps = {
  planId: string
  room: ChatRoom | null
  onClose: () => void
  onSaved: (roomId: string) => Promise<void>
  onDeleted: () => Promise<void>
}

/** Mount only while open, so each opening starts with a fresh form. */
function RoomFormModal({ planId, room, onClose, onSaved, onDeleted }: FormProps) {
  const [name, setName] = useState(room?.name ?? '')
  const [description, setDescription] = useState(room?.description ?? '')
  const [adminOnly, setAdminOnly] = useState(room?.adminOnly ?? false)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setErrors({})
    setFormError(null)
    try {
      const body = { name, description, adminOnly }
      if (room) {
        await api(`/admin/chat/rooms/${room.id}`, { method: 'PATCH', body })
        await onSaved(room.id)
      } else {
        const res = await api<{ room: { id: string } }>(`/admin/chat/plans/${planId}/rooms`, { body })
        await onSaved(res.room.id)
      }
    } catch (err) {
      if (err instanceof ApiError) setErrors(err.fields)
      setFormError(errorMessage(err))
      setBusy(false)
    }
  }

  const remove = async () => {
    if (!room) return
    setBusy(true)
    setFormError(null)
    try {
      await api(`/admin/chat/rooms/${room.id}`, { method: 'DELETE' })
      await onDeleted()
    } catch (err) {
      setFormError(errorMessage(err))
      setBusy(false)
      setConfirmDelete(false)
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={room ? `עריכת החדר # ${room.name}` : 'חדר חדש'}
      footer={
        confirmDelete ? (
          <>
            <span className="adm-community__confirm">למחוק את החדר עם כל ההודעות והקבצים שבו? אי אפשר לבטל את זה.</span>
            <button type="button" className="btn btn--ghost" onClick={() => setConfirmDelete(false)} disabled={busy}>
              ביטול
            </button>
            <button type="button" className="btn btn--danger" onClick={() => void remove()} disabled={busy}>
              {busy && <span className="spinner" />} מחיקת החדר
            </button>
          </>
        ) : (
          <>
            {room && !room.isDefault && (
              <button type="button" className="btn btn--ghost adm-community__delete" onClick={() => setConfirmDelete(true)} disabled={busy}>
                <Icon name="trash" size={16} /> מחיקה
              </button>
            )}
            <button type="button" className="btn btn--ghost" onClick={onClose} disabled={busy}>
              ביטול
            </button>
            <button type="submit" form="room-form" className="btn btn--primary" disabled={busy}>
              {busy && <span className="spinner" />}
              {room ? 'שמירה' : 'פתיחת החדר'}
            </button>
          </>
        )
      }
    >
      <form id="room-form" className="adm-form" onSubmit={submit} noValidate>
        {formError && (
          <div className="alert alert--error" role="alert">
            <Icon name="alert" size={18} /> {formError}
          </div>
        )}
        <label className="field">
          <span className="field__label">שם החדר *</span>
          <span className="adm-community__name">
            <span aria-hidden="true">#</span>
            <input
              className="input"
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={41}
              placeholder="למשל: מכירות, שאלות, הצלחות"
              aria-invalid={Boolean(errors.name)}
              autoFocus
              required
            />
          </span>
          {errors.name && <span className="field__error">{errors.name}</span>}
        </label>
        <label className="field">
          <span className="field__label">תיאור</span>
          <AutoTextarea
            className="textarea"
            rows={3}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            maxLength={200}
            placeholder="על מה מדברים בחדר הזה"
            aria-invalid={Boolean(errors.description)}
          />
          {errors.description && <span className="field__error">{errors.description}</span>}
        </label>
        <label className="toggle">
          <input type="checkbox" checked={adminOnly} onChange={(e) => setAdminOnly(e.target.checked)} />
          <span>רק הצוות כותב בחדר הזה (הודעות ועדכונים). המשתתפים קוראים, מפרגנים ומצטרפים לאתגרים.</span>
        </label>
        {room?.isDefault && <p className="field__hint">זה החדר הכללי של התוכנית. אפשר לשנות לו שם ותיאור, אבל לא למחוק אותו.</p>}
        {!room && <p className="field__hint">כל הלקוחות בתוכנית יראו את החדר מיד.</p>}
      </form>
    </Modal>
  )
}
