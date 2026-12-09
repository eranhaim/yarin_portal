import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { api, errorMessage } from '../../lib/api'
import { AutoTextarea } from '../AutoTextarea'
import { Icon } from '../Icon'
import { HelpMarkdown, type HelpSide } from './HelpMarkdown'

// The team's tab in the help drawer: questions the manual did not answer (or answers marked 👎), and the team's own
// answers ("תשובה למדריך"). A team answer joins the manual's index at once, so the next person gets it.

type Question = {
  id: string
  side: HelpSide
  who: string
  question: string
  answer: string
  path: string
  found: boolean
  ai: boolean
  helpful: boolean | null
  handled: boolean
  createdAt: string
}
type Note = { id: string; side: HelpSide; title: string; body: string; route: string; keywords: string; createdBy: string; updatedAt: string }
type Counts = { total: number; open: number; helpful: number; notHelpful: number }
type Draft = { id?: string; questionId?: string; side: HelpSide; title: string; body: string; route: string; keywords: string }

const when = (iso: string) => new Date(iso).toLocaleDateString('he-IL', { day: 'numeric', month: 'numeric' })

export function HelpGaps() {
  const [show, setShow] = useState<'gaps' | 'all' | 'notes'>('gaps')
  const [questions, setQuestions] = useState<Question[] | null>(null)
  const [counts, setCounts] = useState<Counts | null>(null)
  const [notes, setNotes] = useState<Note[] | null>(null)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [openAnswer, setOpenAnswer] = useState<string | null>(null)

  const load = useCallback(async () => {
    setError('')
    try {
      if (show === 'notes') {
        const res = await api<{ notes: Note[] }>('/admin/help/notes')
        setNotes(res.notes)
      } else {
        const res = await api<{ questions: Question[]; counts: Counts }>(`/admin/help/questions?show=${show}`)
        setQuestions(res.questions)
        setCounts(res.counts)
      }
    } catch (err) {
      setError(errorMessage(err))
    }
  }, [show])

  useEffect(() => {
    void load()
  }, [load])

  const markHandled = async (id: string) => {
    try {
      await api(`/admin/help/questions/${id}/handled`, { method: 'POST' })
      setQuestions((list) => (show === 'gaps' ? (list ?? []).filter((q) => q.id !== id) : (list ?? []).map((q) => (q.id === id ? { ...q, handled: true } : q))))
      setCounts((c) => (c ? { ...c, open: Math.max(0, c.open - 1) } : c))
    } catch (err) {
      setError(errorMessage(err))
    }
  }

  const save = async (e: FormEvent) => {
    e.preventDefault()
    if (!draft) return
    setBusy(true)
    setError('')
    try {
      const { id, ...fields } = draft
      if (id) await api(`/admin/help/notes/${id}`, { method: 'PATCH', body: { side: fields.side, title: fields.title, body: fields.body, route: fields.route, keywords: fields.keywords } })
      else await api('/admin/help/notes', { body: fields })
      setDraft(null)
      await load()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  const remove = async (note: Note) => {
    if (!window.confirm(`למחוק את התשובה "${note.title}"?`)) return
    try {
      await api(`/admin/help/notes/${note.id}`, { method: 'DELETE' })
      setNotes((list) => (list ?? []).filter((n) => n.id !== note.id))
    } catch (err) {
      setError(errorMessage(err))
    }
  }

  if (draft) {
    return (
      <form className="help-note-form" onSubmit={save}>
        <h3>{draft.id ? 'עריכת תשובה למדריך' : 'תשובה למדריך'}</h3>
        <p className="help-muted">כתבו את התשובה כמו שהייתם מסבירים בטלפון: צעד אחרי צעד, עם שמות הכפתורים. היא נכנסת למדריך מיד, והעוזר יענה ממנה.</p>
        <label>
          למי התשובה
          <select value={draft.side} onChange={(e) => setDraft({ ...draft, side: e.target.value as HelpSide })}>
            <option value="customer">ללקוחות (והצוות רואה גם)</option>
            <option value="admin">לצוות בלבד</option>
          </select>
        </label>
        <label>
          כותרת (השאלה במילים פשוטות)
          <input value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} maxLength={160} required enterKeyHint="next" placeholder="למשל: איך מעלים קובץ להגשה?" />
        </label>
        <label>
          התשובה
          <AutoTextarea className="" value={draft.body} onChange={(e) => setDraft({ ...draft, body: e.target.value })} rows={9} maxLength={6000} required placeholder={'1. נכנסים ל...\n2. לוחצים על **...**\n3. ...'} />
        </label>
        <div className="help-note-form__row">
          <label>
            המסך (לא חובה)
            <input value={draft.route} onChange={(e) => setDraft({ ...draft, route: e.target.value })} placeholder="/business/crm" dir="ltr" autoCapitalize="off" spellCheck={false} />
          </label>
          <label>
            מילים נוספות לחיפוש
            <input value={draft.keywords} onChange={(e) => setDraft({ ...draft, keywords: e.target.value })} placeholder="למשל: העלאה, קובץ, צירוף" />
          </label>
        </div>
        {error && <p className="help-error">{error}</p>}
        <div className="help-note-form__actions">
          <button type="submit" className="btn btn--primary" disabled={busy}>
            {busy ? 'שומר…' : 'שמירה במדריך'}
          </button>
          <button type="button" className="btn btn--ghost" onClick={() => setDraft(null)} disabled={busy}>
            ביטול
          </button>
        </div>
      </form>
    )
  }

  return (
    <div className="help-gaps">
      <div className="help-seg" role="group" aria-label="תצוגה">
        <button type="button" className={show === 'gaps' ? 'is-on' : ''} onClick={() => setShow('gaps')}>
          בלי תשובה{counts && counts.open > 0 ? ` (${counts.open})` : ''}
        </button>
        <button type="button" className={show === 'all' ? 'is-on' : ''} onClick={() => setShow('all')}>
          כל השאלות
        </button>
        <button type="button" className={show === 'notes' ? 'is-on' : ''} onClick={() => setShow('notes')}>
          התשובות שלנו
        </button>
      </div>

      {counts && show !== 'notes' && (
        <p className="help-muted">
          ב-30 הימים האחרונים: {counts.total} שאלות · 👍 {counts.helpful} · 👎 {counts.notHelpful}
        </p>
      )}
      {error && <p className="help-error">{error}</p>}

      {show !== 'notes' &&
        (questions == null ? (
          <p className="help-empty">טוען…</p>
        ) : questions.length === 0 ? (
          <p className="help-empty">{show === 'gaps' ? 'אין שאלות פתוחות. המדריך ענה על הכול.' : 'עוד לא שאלו שאלות.'}</p>
        ) : (
          <ul className="help-qlist">
            {questions.map((q) => (
              <li key={q.id} className={q.handled ? 'is-handled' : ''}>
                <div className="help-q__meta">
                  <span className={`help-chip help-chip--${q.side}`}>{q.side === 'admin' ? `צוות · ${q.who}` : 'לקוח'}</span>
                  {!q.found && <span className="help-chip help-chip--warn">לא נמצא במדריך</span>}
                  {q.helpful === false && <span className="help-chip help-chip--warn">👎</span>}
                  {q.helpful === true && <span className="help-chip">👍</span>}
                  {q.handled && <span className="help-chip">טופל</span>}
                  <span className="help-q__date">
                    {when(q.createdAt)}
                    {q.path && (
                      <>
                        {' · '}
                        <bdi dir="ltr">{q.path}</bdi>
                      </>
                    )}
                  </span>
                </div>
                <p className="help-q__text">{q.question}</p>
                {q.answer && (
                  <button type="button" className="help-link" onClick={() => setOpenAnswer(openAnswer === q.id ? null : q.id)}>
                    {openAnswer === q.id ? 'הסתרת התשובה שניתנה' : 'התשובה שניתנה'}
                  </button>
                )}
                {openAnswer === q.id && (
                  <div className="help-q__answer">
                    <HelpMarkdown text={q.answer} />
                  </div>
                )}
                {!q.handled && (
                  <div className="help-q__actions">
                    <button
                      type="button"
                      className="btn btn--primary btn--sm"
                      onClick={() => setDraft({ questionId: q.id, side: q.side, title: q.question.slice(0, 160), body: '', route: q.path.startsWith('/') ? q.path.split('?')[0]! : '', keywords: '' })}
                    >
                      <Icon name="edit" size={14} /> תשובה למדריך
                    </button>
                    <button type="button" className="btn btn--ghost btn--sm" onClick={() => void markHandled(q.id)}>
                      <Icon name="check" size={14} /> סימון כטופל
                    </button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        ))}

      {show === 'notes' && (
        <>
          <button type="button" className="btn btn--soft btn--sm" onClick={() => setDraft({ side: 'customer', title: '', body: '', route: '', keywords: '' })}>
            <Icon name="plus" size={14} /> תשובה חדשה
          </button>
          {notes == null ? (
            <p className="help-empty">טוען…</p>
          ) : notes.length === 0 ? (
            <p className="help-empty">עוד אין תשובות של הצוות. כשהעוזר לא יודע לענות, כתבו כאן את התשובה, והיא תיכנס למדריך.</p>
          ) : (
            <ul className="help-qlist">
              {notes.map((n) => (
                <li key={n.id}>
                  <div className="help-q__meta">
                    <span className={`help-chip help-chip--${n.side}`}>{n.side === 'admin' ? 'לצוות' : 'ללקוחות'}</span>
                    <span className="help-q__date">
                      {n.createdBy ? `${n.createdBy} · ` : ''}
                      {when(n.updatedAt)}
                    </span>
                  </div>
                  <p className="help-q__text">{n.title}</p>
                  <div className="help-q__actions">
                    <button type="button" className="btn btn--ghost btn--sm" onClick={() => setDraft({ id: n.id, side: n.side, title: n.title, body: n.body, route: n.route, keywords: n.keywords })}>
                      <Icon name="edit" size={14} /> עריכה
                    </button>
                    <button type="button" className="btn btn--ghost btn--sm" onClick={() => void remove(n)}>
                      <Icon name="trash" size={14} /> מחיקה
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  )
}
