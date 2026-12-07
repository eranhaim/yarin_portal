import { useCallback, useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { Avatar } from '../../components/Avatar'
import { Icon } from '../../components/Icon'
import { Modal } from '../../components/Modal'
import { api, errorMessage } from '../../lib/api'
import { formatDateTime } from '../../lib/format'
import type { FollowTask, FollowTaskItem } from '../../lib/types'
import { FollowTaskDetail, TaskChips } from './FollowTasks'
import { useInbox } from './inbox'
import { WorkTabs } from './WorksPage'

// The queue of follow-up hand-ins: what customers handed in for their personal next steps, oldest first.

export function FollowPage() {
  const { works: counts, refresh } = useInbox()
  const [filter, setFilter] = useState<'waiting' | 'all'>('waiting')
  const [items, setItems] = useState<FollowTaskItem[] | null>(null)
  const [params, setParams] = useSearchParams()
  // "?task=<id>" opens one hand-in at once (a link from the control center).
  const [openId, setOpenId] = useState<string | null>(() => params.get('task'))
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      const res = await api<{ tasks: FollowTaskItem[] }>(`/admin/follow-tasks${filter === 'all' ? '?filter=all' : ''}`)
      setItems(res.tasks)
      setError(null)
    } catch (err) {
      setError(errorMessage(err))
    }
  }, [filter])

  useEffect(() => {
    void load()
  }, [load])

  const close = () => {
    setOpenId(null)
    if (params.has('task')) setParams({}, { replace: true })
    void load()
    void refresh()
  }

  return (
    <div className="adm-page">
      <header className="adm-page__head">
        <div>
          <h1>משימות המשך</h1>
          <p>
            מה שהלקוחות הגישו במשימות האישיות שנתתם להם. נותנים משימה חדשה מתוך בדיקת עבודה או מעמוד הלקוח.
            {counts.follow > 0 && ` ${counts.follow === 1 ? 'הגשה אחת מחכה' : `${counts.follow} הגשות מחכות`} לכם.`}
          </p>
        </div>
      </header>
      <WorkTabs />
      <div className="adm-filter" role="radiogroup" aria-label="סינון">
        {(['waiting', 'all'] as const).map((f) => (
          <button key={f} type="button" role="radio" aria-checked={filter === f} onClick={() => setFilter(f)}>
            {f === 'waiting' ? 'מחכות לכם' : 'כל המשימות'}
          </button>
        ))}
      </div>

      {error && (
        <div className="alert alert--error" role="alert">
          <Icon name="alert" size={18} /> {error}
        </div>
      )}

      {items === null ? (
        !error && (
          <div className="page-loader">
            <span className="spinner" />
          </div>
        )
      ) : items.length === 0 ? (
        <div className="adm-empty">
          <span className="adm-empty__icon">
            <Icon name="check" size={30} />
          </span>
          <h2>{filter === 'waiting' ? 'אין הגשות שמחכות' : 'עוד אין משימות המשך'}</h2>
          <p>כשאתם בודקים עבודה, תנו ללקוח משימת המשך: כותרת, מה לעשות, וקבצים אם צריך. הוא רואה אותה במסך הבית ומגיש לכאן.</p>
        </div>
      ) : (
        <ul className="adm-works">
          {items.map((t) => (
            <li key={t.id}>
              <button type="button" onClick={() => setOpenId(t.id)}>
                <Avatar name={t.customer.name} url={t.customer.avatarUrl} size={42} />
                <span className="adm-works__who">
                  <strong>{t.customer.name}</strong>
                  <small>{formatDateTime(t.status === 'submitted' ? t.submittedAt : t.updatedAt)}</small>
                </span>
                <span className="adm-works__task">
                  <strong>{t.title}</strong>
                  <small>
                    {t.sourceTitle ? `מתוך „${t.sourceTitle}”` : 'משימה אישית'}
                    {t.handIns.length > 1 && ` · הגשה ${t.handIns.length}`}
                  </small>
                </span>
                <TaskChips task={t} />
              </button>
            </li>
          ))}
        </ul>
      )}

      {openId && <FollowModal id={openId} onClose={close} />}
    </div>
  )
}

function FollowModal({ id, onClose }: { id: string; onClose: () => void }) {
  const [task, setTask] = useState<FollowTaskItem | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    api<{ task: FollowTaskItem }>(`/admin/follow-tasks/${id}`)
      .then((res) => setTask(res.task))
      .catch((err) => setError(errorMessage(err)))
  }, [id])

  // The detail sends the task without the customer: keep the customer we have.
  const update = (next: FollowTask) => setTask((old) => (old ? { ...next, customer: old.customer } : old))

  return (
    <Modal open onClose={onClose} title={task ? `${task.customer.name} · ${task.title}` : 'משימת המשך'} size="lg">
      {error && (
        <div className="alert alert--error" role="alert">
          <Icon name="alert" size={18} /> {error}
        </div>
      )}
      {!task ? (
        !error && (
          <div className="page-loader">
            <span className="spinner" />
          </div>
        )
      ) : (
        <>
          <p className="follow-modal__links">
            <Link to={`/admin/customers/${task.customer.id}`}>לעמוד הלקוח</Link>
            {task.sourceTitle && <span>מתוך השיעור „{task.sourceTitle}”</span>}
            <TaskChips task={task} />
          </p>
          <FollowTaskDetail task={task} onTask={update} onDeleted={onClose} />
        </>
      )}
    </Modal>
  )
}
