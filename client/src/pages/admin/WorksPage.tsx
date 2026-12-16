import { useCallback, useEffect, useState } from 'react'
import { Link, NavLink, useSearchParams } from 'react-router'
import { AutoTextarea } from '../../components/AutoTextarea'
import { Avatar } from '../../components/Avatar'
import { FileBadge } from '../../components/FileList'
import { Icon } from '../../components/Icon'
import { Modal } from '../../components/Modal'
import { api, errorMessage } from '../../lib/api'
import { formatBytes, formatDateTime } from '../../lib/format'
import type { CheckState, WorkDetail, WorkItem, WorkRecommend } from '../../lib/types'
import { FollowTasksPanel } from './FollowTasks'
import { useInbox } from './inbox'
import { CheckComposer, composerOf, decisionExtras, emptyComposer, newComment, type Composer } from './ReviewDraft'
import { AnswerSheet, MAX_COMMENTS, QuotePicker } from './AnswerSheet'
import { ReviewView } from './ReviewView'
import { CheckHistory, VersionCompare } from './WorkCompare'
import { WorkSummary } from './WorkSummary'
import { HandOverCard } from './HandOverCard'

// The review queue. The AI checked the work already; Yarin and Oren approve it, send it back, or add a note.
// Their decision always wins.

const CHECK: Record<CheckState, { label: string; tone: string }> = {
  none: { label: 'עוד לא נבדק', tone: '' },
  fix: { label: 'הבוחן החזיר', tone: 'warn' },
  defense: { label: 'בשאלות', tone: 'brand' },
  passed: { label: 'עבר', tone: 'success' },
  returned: { label: 'החזרתם', tone: 'warn' },
  approved: { label: 'אישרתם', tone: 'success' },
  accepted: { label: 'המשיך הלאה', tone: 'warn' },
  waiting: { label: 'מחכה לכם', tone: 'danger' },
}

export function WorkTabs() {
  const { summary, works } = useInbox()
  return (
    <div className="adm-tabs">
      <NavLink to="/admin/works" className="adm-tab">
        עבודות לבדיקה {works.open > 0 && <span className="adm-tab__count">{works.open}</span>}
      </NavLink>
      <NavLink to="/admin/follow" className="adm-tab">
        משימות המשך {works.follow > 0 && <span className="adm-tab__count">{works.follow}</span>}
      </NavLink>
      <NavLink to="/admin/inbox" className="adm-tab">
        קבצים {summary.unread > 0 && <span className="adm-tab__count">{summary.unread}</span>}
      </NavLink>
      <NavLink to="/admin/review-style" className="adm-tab">
        הסגנון של ירין
      </NavLink>
    </div>
  )
}

export function WorksPage() {
  const { works: counts, refresh } = useInbox()
  const [filter, setFilter] = useState<'open' | 'all'>('open')
  const [items, setItems] = useState<WorkItem[] | null>(null)
  // ?work=<id> opens one work at once (a link from the customer's status card).
  const [params, setParams] = useSearchParams()
  const [openId, setOpenId] = useState<string | null>(() => params.get('work'))
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      const res = await api<{ works: WorkItem[] }>(`/admin/works?filter=${filter}`)
      setItems(res.works)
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
    if (params.has('work')) setParams({}, { replace: true })
    void load()
    void refresh()
  }

  return (
    <div className="adm-page">
      <header className="adm-page__head">
        <div>
          <h1>עבודות</h1>
          <p>
            הבוחן כבר בדק. אתם מאשרים, מחזירים לתיקון או מוסיפים הערה, וההחלטה שלכם קובעת.
            {counts.requested > 0 && ` ${counts.requested === 1 ? 'לקוח אחד ביקש' : `${counts.requested} לקוחות ביקשו`} שתסתכלו.`}
          </p>
        </div>
      </header>
      <WorkTabs />
      <div className="adm-filter" role="radiogroup" aria-label="סינון">
        {(['open', 'all'] as const).map((f) => (
          <button key={f} type="button" role="radio" aria-checked={filter === f} onClick={() => setFilter(f)}>
            {f === 'open' ? 'מחכות לכם' : 'הכול'}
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
          <h2>{filter === 'open' ? 'אין עבודות שמחכות' : 'עוד לא הוגשו עבודות'}</h2>
          <p>כשלקוח מגיש עבודה (קובץ המשימה שמילא), היא מופיעה כאן עם הבדיקה של הבוחן.</p>
        </div>
      ) : (
        <ul className="adm-works">
          {items.map((w) => (
            <li key={w.id} className={w.human?.status === 'requested' ? 'is-requested' : ''}>
              <Link to={`/admin/works/${w.id}/review`} className="adm-works__row">
                <Avatar name={w.customer.name} url={w.customer.avatarUrl} size={42} />
                <span className="adm-works__who">
                  <strong>{w.customer.name}</strong>
                  <small>{formatDateTime(w.submittedAt)}</small>
                </span>
                <span className="adm-works__task">
                  <strong>{w.taskTitle}</strong>
                  <small>
                    {w.chapterTitle} {w.version > 1 && `· גרסה ${w.version}`}
                    {w.human?.status === 'requested' && w.human.request && ` · „${w.human.request}”`}
                  </small>
                </span>
                {w.score !== null && <b className="adm-works__score">{w.score}</b>}
                <span className={`chip${CHECK[w.check].tone ? ` chip--${CHECK[w.check].tone}` : ''}`}>{w.stuck ? 'נתקע אחרי 2 סבבים · לבדיקה אישית' : w.human?.status === 'requested' ? 'מבקש שתסתכלו' : CHECK[w.check].label}</span>
              </Link>
              <button type="button" className="adm-works__quick" onClick={() => setOpenId(w.id)} aria-label="חלון מהיר" title="חלון מהיר">
                <Icon name="eye" size={18} />
              </button>
            </li>
          ))}
        </ul>
      )}

      {openId && <WorkModal id={openId} onClose={close} />}
    </div>
  )
}

/** What the customer gets when the work moves to a meeting and the note box is empty. */
const MEETING_NOTE = 'נעבור על העבודה הזאת יחד בפגישה האישית הקרובה. עד אז אפשר להמשיך במשימות הבאות.'

function WorkModal({ id, onClose }: { id: string; onClose: () => void }) {
  const [work, setWork] = useState<WorkDetail | null>(null)
  const [note, setNote] = useState('')
  const [check, setCheck] = useState<Composer>(emptyComposer)
  const [version, setVersion] = useState<number | null>(null)
  // A new version opens on what changed; the first version opens on the whole work.
  const [tab, setTab] = useState<'changes' | 'all'>('changes')
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    api<{ work: WorkDetail }>(`/admin/works/${id}`)
      .then((res) => {
        setWork(res.work)
        setCheck(composerOf(res.work))
        // A saved draft of this version wins over the note that was sent before it.
        setNote(res.work.draft ? res.work.draft.note : res.work.human?.status === 'returned' ? res.work.human.note : '')
      })
      .catch((err) => setError(errorMessage(err)))
  }, [id])

  /** "meeting" = a note to the customer and a team task for the next personal meeting. */
  const decide = async (action: 'approve' | 'return' | 'note', meeting = false) => {
    const extras = decisionExtras(check)
    if (action === 'approve' && extras.comments.some((c) => c.level === 'must') && !window.confirm('יש הערות "חובה לתקן". לאשר בכל זאת? הלקוח יראה אותן כהערות.')) return
    setBusy(meeting ? 'meeting' : action)
    setError(null)
    try {
      await api(`/admin/works/${id}/decision`, { body: { action, note: meeting && !note.trim() ? MEETING_NOTE : note, ...extras, meeting } })
      onClose()
    } catch (err) {
      setError(errorMessage(err))
      setBusy(null)
    }
  }
  const send = (choice: WorkRecommend) => void (choice === 'meeting' ? decide('note', true) : decide(choice))

  // A new draft changes the summary at the top (the snapshot, the fixes and the recommendation).
  const refreshSummary = () => {
    api<{ work: WorkDetail }>(`/admin/works/${id}`)
      .then((res) => setWork((w) => (w ? { ...w, summary: res.work.summary, draft: res.work.draft } : res.work)))
      .catch(() => undefined)
  }

  // "Enter as the customer" right from the work (Yarin, 7 Dec): the customer's own task screen in a new tab, where
  // the team can also fill in fields (each change is marked). The tab opens on the click itself, so no popup blocker stops it.
  const [viewing, setViewing] = useState(false)
  const viewAsCustomer = async () => {
    if (!work) return
    const tab = window.open('', '_blank')
    setViewing(true)
    try {
      await api(`/admin/customers/${work.customer.id}/view-as`, { method: 'POST' })
      const url = work.chapterId ? `/level/${work.chapterId}/task/${work.taskId}` : '/map'
      if (tab) tab.location.replace(url)
      else window.location.assign(url)
    } catch (err) {
      tab?.close()
      setError(errorMessage(err))
    } finally {
      setViewing(false)
    }
  }

  // A comment on a question or on marked words in it (Yarin's chat, 7 Dec): it joins the comment list below, which
  // opens on it so Yarin writes what to fix.
  const full = check.comments.length >= MAX_COMMENTS
  const openComment = (index: number) =>
    window.setTimeout(() => {
      const item = document.getElementById(`adm-comment-${index}`)
      item?.scrollIntoView({ behavior: 'smooth', block: 'center' })
      item?.querySelector('textarea')?.focus({ preventScroll: true })
    }, 60)
  const addComment = (fieldId: string, quote: string) => {
    if (!work || full) return
    const label = work.fields.find((f) => f.id === fieldId)?.label ?? ''
    setCheck((c) => ({ ...c, comments: [...c.comments, { ...newComment(), fieldId, label, quote }] }))
    openComment(check.comments.length)
  }

  const shownText = work ? (work.attempts.find((a) => a.number === version)?.text ?? work.text) : ''
  const compare = work?.compare ?? null
  const showChanges = compare !== null && tab === 'changes'

  return (
    <Modal
      open
      onClose={onClose}
      title={work ? `${work.customer.name} · ${work.taskTitle}` : 'עבודה'}
      size="xl"
      footer={
        work && (
          <div className="adm-decision">
            <AutoTextarea className="textarea" rows={2} maxShare={0.3} maxLength={4000} value={note} onChange={(e) => setNote(e.target.value)} placeholder="הערה ללקוח: מה טוב, ומה בדיוק לשפר" aria-label="הערה ללקוח" />
            <div>
              <button type="button" className={`btn btn--primary${check.verdict === 'approve' ? ' is-suggested' : ''}`} disabled={busy !== null} onClick={() => void decide('approve')}>
                {busy === 'approve' ? <span className="spinner" /> : <Icon name="check" size={16} />} אישור
              </button>
              <button type="button" className={`btn btn--outline${check.verdict === 'return' ? ' is-suggested' : ''}`} disabled={busy !== null || !note.trim()} onClick={() => void decide('return')}>
                {busy === 'return' ? <span className="spinner" /> : <Icon name="edit" size={16} />} החזרה לתיקון
              </button>
              <button type="button" className="btn btn--ghost" disabled={busy !== null || !note.trim()} onClick={() => void decide('note')}>
                רק הערה
              </button>
            </div>
          </div>
        )
      }
    >
      {error && (
        <div className="alert alert--error" role="alert">
          <Icon name="alert" size={18} /> {error}
        </div>
      )}
      {!work ? (
        !error && (
          <div className="page-loader">
            <span className="spinner" />
          </div>
        )
      ) : (
        <>
        {work.summary && <WorkSummary work={work} summary={work.summary} note={note} busy={busy} onSend={send} />}
        <div className="adm-work">
          <div className="adm-work__answers">
            <p className="adm-work__meta">
              <span className="adm-work__links">
                <Link to={`/admin/customers/${work.customer.id}`}>לעמוד הלקוח</Link>
                <button type="button" className="btn btn--sm btn--outline" disabled={viewing} onClick={() => void viewAsCustomer()} title="המסך של הלקוח במשימה הזאת, בלשונית חדשה. כל שינוי מסומן אצלו">
                  {viewing ? <span className="spinner" /> : <Icon name="eye" size={15} />} כניסה כלקוח
                </button>
              </span>
              {compare && (
                <span className="adm-filter adm-work__tabs" role="radiogroup" aria-label="תצוגה">
                  <button type="button" role="radio" aria-checked={tab === 'changes'} onClick={() => setTab('changes')}>
                    מה השתנה
                  </button>
                  <button type="button" role="radio" aria-checked={tab === 'all'} onClick={() => setTab('all')}>
                    כל העבודה
                  </button>
                </span>
              )}
              {!showChanges && work.attempts.length > 1 && (
                <select className="select" value={version ?? ''} onChange={(e) => setVersion(e.target.value ? Number(e.target.value) : null)} aria-label="גרסה">
                  <option value="">הגרסה האחרונה</option>
                  {work.attempts.map((a) => (
                    <option key={a.number} value={a.number}>
                      גרסה {a.number}
                      {a.score !== null && ` · ${a.score}`}
                    </option>
                  ))}
                </select>
              )}
            </p>
            {work.handOver ? (
              <HandOverCard handOver={work.handOver} />
            ) : (
              work.human?.status === 'requested' &&
              work.human.request && (
                <div className="alert alert--info">
                  <Icon name="users" size={17} /> הלקוח ביקש: {work.human.request}
                </div>
              )
            )}
            <QuotePicker onPick={addComment} full={full}>
              {showChanges ? (
                <VersionCompare compare={compare} />
              ) : version === null && work.fields.some((f) => f.answer) ? (
                <AnswerSheet fields={work.fields} comments={check.comments} onComment={addComment} onOpen={openComment} full={full} />
              ) : (
                <pre className="adm-worksheets__answers">{shownText || 'אין מסך עבודה.'}</pre>
              )}
            </QuotePicker>
            {work.files.length > 0 && (
              <ul className="adm-subs">
                {work.files.map((f) => (
                  <li key={f.id} className="adm-subs__item">
                    <FileBadge fileName={f.fileName} />
                    <span className="adm-subs__text">
                      <bdi>{f.fileName}</bdi>
                      <small className="ltr">{formatBytes(f.size)}</small>
                      {f.note && <span className="adm-subs__note">„{f.note}”</span>}
                    </span>
                    {f.downloadUrl && (
                      <a className="btn btn--sm" href={f.downloadUrl}>
                        <Icon name="download" size={15} /> הורדה
                      </a>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div className="adm-work__review">{work.review ? <ReviewView review={work.review} chat={work.chat} /> : <p className="empty-note">הבוחן עוד לא בדק את העבודה.</p>}</div>
          {work.checks.length > 0 && (
            <div className="adm-work__history">
              <CheckHistory checks={work.checks} />
            </div>
          )}
          <CheckComposer work={work} value={check} onChange={setCheck} onNote={setNote} onDraft={refreshSummary} />
          <section className="adm-work__follow">
            <h3>משימות המשך מהעבודה הזאת</h3>
            <FollowTasksPanel customerId={work.customer.id} workId={work.id} />
          </section>
        </div>
        </>
      )}
    </Modal>
  )
}
