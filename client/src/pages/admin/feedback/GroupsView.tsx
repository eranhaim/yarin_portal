import { useState } from 'react'
import { AutoTextarea } from '../../../components/AutoTextarea'
import { Icon } from '../../../components/Icon'
import { KIND_LABEL } from '../../../components/complaints/status'
import { api, errorMessage } from '../../../lib/api'
import { formatShortDateTime } from '../../../lib/format'
import { ComplaintCard } from './ComplaintCard'
import { peopleWord, reportsWord, type Complaint, type DevTask, type Group, type Insight } from './types'

// "לפי נושא": the open reports as groups of the same problem (the same kind on the same lesson or screen). The team
// reads a group, can ask the AI for a summary and a proposed fix, and approves it as a development task. Only then
// do the group's reports reach the fix agent.

export function GroupsView({ groups, ai, onChanged }: { groups: Group[]; ai: boolean; onChanged: () => void }) {
  if (groups.length === 0) {
    return (
      <div className="cmpl__empty">
        <Icon name="check" size={22} />
        <p>אין משוב פתוח.</p>
      </div>
    )
  }
  const waiting = groups.filter((g) => g.pending > 0)
  const rest = groups.filter((g) => g.pending === 0)
  return (
    <>
      {waiting.length > 0 && (
        <section className="fbk__section" aria-label="ממתינים לאישור">
          <h2>
            ממתינים לאישור שלכם <small>{waiting.length}</small>
          </h2>
          <p className="adm-muted">משוב של לקוחות. סוכן התיקונים לא רואה אותו עד שתאשרו אותו כמשימת פיתוח.</p>
          <ul className="fbk__groups">
            {waiting.map((g) => (
              <GroupCard key={g.key} group={g} ai={ai} onChanged={onChanged} />
            ))}
          </ul>
        </section>
      )}
      {rest.length > 0 && (
        <section className="fbk__section" aria-label="בטיפול">
          <h2>
            בטיפול <small>{rest.length}</small>
          </h2>
          <p className="adm-muted">דיווחים שכבר אושרו: של הצוות, או של לקוחות אחרי אישור. סוכן התיקונים עובר עליהם כל ערב.</p>
          <ul className="fbk__groups">
            {rest.map((g) => (
              <GroupCard key={g.key} group={g} ai={ai} onChanged={onChanged} />
            ))}
          </ul>
        </section>
      )}
    </>
  )
}

function GroupCard({ group: g, ai, onChanged }: { group: Group; ai: boolean; onChanged: () => void }) {
  const [open, setOpen] = useState(false)
  const [insight, setInsight] = useState<Insight | null>(g.insight)
  const [title, setTitle] = useState(g.insight?.title || g.plain.title)
  const [description, setDescription] = useState(g.insight ? `${g.insight.problem}\n\nמה לעשות: ${g.insight.proposal}` : g.plain.description)
  const [busy, setBusy] = useState<'ai' | 'approve' | 'close' | null>(null)
  const [closing, setClosing] = useState(false)
  const [note, setNote] = useState('')
  const [error, setError] = useState('')
  const kind = KIND_LABEL[g.kind]
  const pendingIds = g.reports.filter((r) => r.approval === 'pending').map((r) => r.id)
  const shown = open ? g.reports : g.reports.slice(0, 2)

  const run = async (what: 'ai' | 'approve' | 'close', work: () => Promise<void>) => {
    setBusy(what)
    setError('')
    try {
      await work()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(null)
    }
  }

  const askAi = () =>
    run('ai', async () => {
      const res = await api<{ insight: Insight }>('/admin/complaints/groups/insight', { body: { key: g.key } })
      setInsight(res.insight)
      setTitle(res.insight.title)
      setDescription(`${res.insight.problem}\n\nמה לעשות: ${res.insight.proposal}`)
    })

  const approve = (task: DevTask | null) =>
    run('approve', async () => {
      await api('/admin/complaints/tasks', { body: task ? { ids: pendingIds, taskId: task.id } : { ids: pendingIds, title: title.trim(), description: description.trim() } })
      onChanged()
    })

  const closeAll = () =>
    run('close', async () => {
      for (const id of pendingIds) await api(`/admin/complaints/${id}`, { method: 'PATCH', body: { status: 'wont_fix', note: note.trim() } })
      onChanged()
    })

  return (
    <li className={`fbk__group${g.pending > 0 ? ' is-waiting' : ''}`}>
      <header className="fbk__head">
        <span className="fbk__kind">
          <Icon name={kind.icon} size={15} /> {kind.label}
        </span>
        <h3>{g.place}</h3>
        <div className="fbk__counts">
          {g.total > 1 && <span className="chip chip--warn">חוזר</span>}
          <span className="fbk__n">
            {reportsWord(g.total)} · {peopleWord(g.people)}
          </span>
        </div>
      </header>
      <p className="fbk__when">
        {g.total > 1 ? `מ-${formatShortDateTime(g.first)} עד ${formatShortDateTime(g.last)}` : formatShortDateTime(g.last)}
        {g.task && (
          <span className="fbk__task-tag">
            <Icon name="list" size={13} /> משימת פיתוח #{g.task.number} בתור
          </span>
        )}
        {g.needsHuman > 0 && (
          <span className="fbk__task-tag fbk__task-tag--warn">
            <Icon name="alert" size={13} /> הסוכן החזיר {g.needsHuman === 1 ? 'דיווח אחד' : `${g.needsHuman} דיווחים`} לבדיקה שלכם
          </span>
        )}
      </p>

      <ul className="cmpl__list fbk__reports">
        {shown.map((r) => (
          <ComplaintCard key={r.id} complaint={r as Complaint} onSaved={onChanged} compact />
        ))}
      </ul>
      {g.reports.length > 2 && (
        <button type="button" className="btn btn--ghost btn--sm fbk__more" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
          <Icon name={open ? 'chevronUp' : 'chevronDown'} size={14} /> {open ? 'פחות' : `כל ${g.reports.length} הדיווחים`}
        </button>
      )}

      {insight && (
        <div className="fbk__insight">
          <strong>
            <Icon name="sparkles" size={14} /> סיכום ה-AI
          </strong>
          <p>{insight.problem}</p>
          <p>
            <b>הצעה לפתרון: </b>
            {insight.proposal}
          </p>
          <small>
            נכתב מתוך {reportsWord(insight.reports)}, {formatShortDateTime(insight.at)}. זו הצעה בלבד: אתם מחליטים.
          </small>
        </div>
      )}

      {g.pending > 0 && (
        <div className="fbk__approve">
          {g.task ? (
            <>
              <p>
                לנושא הזה כבר יש משימת פיתוח בתור: <b>#{g.task.number} {g.task.title}</b>. {g.pending === 1 ? 'הגיע דיווח חדש.' : `הגיעו ${g.pending} דיווחים חדשים.`}
              </p>
              <div className="fbk__actions">
                <button type="button" className="btn btn--primary btn--sm" disabled={busy !== null} onClick={() => void approve(g.task)}>
                  {busy === 'approve' ? <span className="spinner" /> : <Icon name="plus" size={15} />} הוספה למשימה #{g.task.number}
                </button>
              </div>
            </>
          ) : (
            <>
              <label className="field">
                <span className="field__label">שם המשימה</span>
                <input className="input" value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} />
              </label>
              <label className="field">
                <span className="field__label">מה לעשות</span>
                <AutoTextarea className="textarea" rows={4} maxLength={3000} value={description} onChange={(e) => setDescription(e.target.value)} />
                <span className="field__hint">זה מה שהמפתח וסוכן התיקונים יקבלו. בלי שמות של לקוחות.</span>
              </label>
              <div className="fbk__actions">
                <button type="button" className="btn btn--primary btn--sm" disabled={busy !== null || title.trim().length < 3} onClick={() => void approve(null)}>
                  {busy === 'approve' ? <span className="spinner" /> : <Icon name="check" size={15} />} אישור ופתיחת משימת פיתוח
                </button>
                {ai ? (
                  <button type="button" className="btn btn--soft btn--sm" disabled={busy !== null} onClick={() => void askAi()}>
                    {busy === 'ai' ? <span className="spinner" /> : <Icon name="sparkles" size={15} />} {insight ? 'סיכום חדש מה-AI' : 'סיכום והצעת פתרון (AI)'}
                  </button>
                ) : (
                  <small className="adm-muted">ה-AI כבוי עכשיו. אפשר לאשר גם בלי הסיכום שלו.</small>
                )}
                <button type="button" className="btn btn--ghost btn--sm" disabled={busy !== null} onClick={() => setClosing((v) => !v)} aria-expanded={closing}>
                  <Icon name="x" size={15} /> לא מטפלים
                </button>
              </div>
            </>
          )}
          {closing && !g.task && (
            <div className="fbk__close">
              <label className="field">
                <span className="field__label">הערה ללקוח (הוא רואה אותה ב"משוב ששלחתי")</span>
                <AutoTextarea className="textarea" rows={2} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} placeholder="למשל: תודה על ההצעה. כרגע אנחנו משאירים את זה כמו שזה." />
              </label>
              <button type="button" className="btn btn--outline btn--sm" disabled={busy !== null} onClick={() => void closeAll()}>
                {busy === 'close' ? <span className="spinner" /> : <Icon name="check" size={15} />} סגירה בלי שינוי ({reportsWord(g.pending)})
              </button>
            </div>
          )}
        </div>
      )}
      {error && <div className="alert alert--error">{error}</div>}
    </li>
  )
}
