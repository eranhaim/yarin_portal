import { useCallback, useEffect, useState } from 'react'
import { useSearchParams } from 'react-router'
import { api, errorMessage } from '../../lib/api'
import { Icon } from '../../components/Icon'
import { ComplaintCard } from './feedback/ComplaintCard'
import { GroupsView } from './feedback/GroupsView'
import { TasksView } from './feedback/TasksView'
import type { Complaint, GroupsReply } from './feedback/types'
import '../../components/help/help.css'
import '../../components/complaints/complaints.css'
import './feedback/feedback.css'

// "משוב ותקלות": every report from the "משוב" tab, from customers and from the team (Yarin's list of 12/10, item 18).
// - "לפי נושא": the open reports as groups of the same repeated problem. The team approves a group as a development
//   task; a customer's report reaches the fix agent only after that.
// - "משימות פיתוח": the approved tasks in their order.
// - "כל הדיווחים": the plain list, with each report's state and note.
// Each evening a cloud agent reads the approved reports, fixes what it can and marks them; the team handles the rest.

type View = 'groups' | 'tasks' | 'list'
type Show = 'open' | 'done' | 'all'

const SHOWS: { id: Show; label: string }[] = [
  { id: 'open', label: 'פתוחים' },
  { id: 'done', label: 'טופלו' },
  { id: 'all', label: 'הכול' },
]

export function ComplaintsPage({ onChange }: { onChange?: () => void }) {
  const [params, setParams] = useSearchParams()
  const asked = params.get('view')
  const view: View = asked === 'tasks' || asked === 'list' ? asked : 'groups'
  const [data, setData] = useState<GroupsReply | null>(null)
  const [error, setError] = useState('')

  const load = useCallback(() => {
    setError('')
    api<GroupsReply>('/admin/complaints/groups')
      .then(setData)
      .catch((err) => setError(errorMessage(err)))
  }, [])

  useEffect(() => {
    load()
  }, [load])

  const changed = () => {
    load()
    onChange?.()
  }

  const waiting = data?.groups.filter((g) => g.pending > 0).length ?? 0
  const VIEWS: { id: View; label: string; count: number }[] = [
    { id: 'groups', label: 'לפי נושא', count: waiting },
    { id: 'tasks', label: 'משימות פיתוח', count: data?.tasks.length ?? 0 },
    { id: 'list', label: 'כל הדיווחים', count: 0 },
  ]

  return (
    <div className="adm-page cmpl fbk">
      <header className="adm-page__head">
        <div>
          <h1>משוב ותקלות</h1>
          <p>
            מה שלקוחות והצוות שולחים מהלשונית "משוב" שבצד המסך: תקלה, שאלה לא מובנת, משימה מבלבלת או הצעה לשיפור. משוב של לקוחות מחכה כאן לאישור שלכם. אחרי האישור הוא הופך למשימת פיתוח, וסוכן התיקונים מטפל בה בערב.
          </p>
        </div>
        <div className="adm-page__actions">
          <button type="button" className="btn btn--ghost btn--sm" onClick={load}>
            <Icon name="refresh" size={15} /> רענון
          </button>
        </div>
      </header>

      <div className="adm-tabs" role="tablist" aria-label="תצוגות המשוב">
        {VIEWS.map((v) => (
          <button key={v.id} type="button" role="tab" className="adm-tab" aria-selected={view === v.id} onClick={() => setParams(v.id === 'groups' ? {} : { view: v.id })}>
            {v.label}
            {v.count > 0 && <span className="adm-tab__count">{v.count}</span>}
          </button>
        ))}
      </div>

      {error && <div className="alert alert--error">{error}</div>}
      {view === 'groups' && !data && !error && (
        <div className="cmpl__empty">
          <span className="spinner" />
        </div>
      )}
      {view === 'groups' && data && <GroupsView groups={data.groups} ai={data.ai} onChanged={changed} />}
      {view === 'tasks' && <TasksView onChanged={changed} />}
      {view === 'list' && <ListView onChange={changed} />}
    </div>
  )
}

/** The plain list of the reports, newest first. */
function ListView({ onChange }: { onChange: () => void }) {
  const [show, setShow] = useState<Show>('open')
  const [list, setList] = useState<Complaint[] | null>(null)
  const [error, setError] = useState('')

  const load = useCallback(() => {
    setError('')
    api<{ complaints: Complaint[] }>(`/admin/complaints?show=${show}`)
      .then((res) => setList(res.complaints))
      .catch((err) => setError(errorMessage(err)))
  }, [show])

  useEffect(() => {
    load()
  }, [load])

  const saved = (c: Complaint) => {
    setList((old) => old?.map((x) => (x.id === c.id ? c : x)) ?? null)
    onChange()
  }

  return (
    <>
      <div className="fbk__filter" role="group" aria-label="סינון הדיווחים">
        {SHOWS.map((s) => (
          <button key={s.id} type="button" className={`btn btn--sm ${show === s.id ? 'btn--soft' : 'btn--ghost'}`} aria-pressed={show === s.id} onClick={() => setShow(s.id)}>
            {s.label}
          </button>
        ))}
      </div>
      {error && <div className="alert alert--error">{error}</div>}
      {!list && !error && (
        <div className="cmpl__empty">
          <span className="spinner" />
        </div>
      )}
      {list && list.length === 0 && (
        <div className="cmpl__empty">
          <Icon name="check" size={22} />
          <p>{show === 'open' ? 'אין דיווחים פתוחים.' : 'אין כאן דיווחים.'}</p>
        </div>
      )}
      {list && list.length > 0 && (
        <ul className="cmpl__list">
          {list.map((c) => (
            <ComplaintCard key={c.id} complaint={c} onSaved={saved} />
          ))}
        </ul>
      )}
    </>
  )
}
