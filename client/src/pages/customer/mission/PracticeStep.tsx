import { useRef, useState } from 'react'
import { Icon } from '../../../components/Icon'
import { api, errorMessage } from '../../../lib/api'
import { isMediaUpload } from '../../../lib/game'
import type { MyPlan, MyTask, Worksheet, WorksheetView, WorkResult } from '../../../lib/types'
import { HomeworkPanel } from '../HomeworkPanel'
import { HumanComments } from './HumanComments'
import { LessonTools } from './LessonTools'
import { WorksheetPanel } from './WorksheetPanel'

// Practice on the customer's own business, on the in-portal work screen. Since 2026-12-15 this is the only way to
// work (Yarin: "everything inside the portal"): there is no Google Docs copy and no Word file to fill in. When the
// work came back with notes, they stay in view while fixing. A document handed in as a file before that date stays
// here as reference material, and its answers can come over to the questions with the customer's approval.

type Props = {
  task: MyTask
  worksheet: Worksheet
  view: WorksheetView
  onView: (view: WorksheetView) => void
  onWork: (result: WorkResult) => void
  onPlan: (plan: MyPlan | null) => void
  /** The answer that the customer came to fix from the feedback (a field id). */
  target?: string | null
}

const OPEN = ['open', 'edited', 'answered']

export function PracticeStep({ task, worksheet, view, onView, onWork, onPlan, target = null }: Props) {
  const [files, setFiles] = useState(task.submissions.length > 0)
  // The work screen keeps its own copy of the answers; a new key reads them again after answers came from a file.
  const [round, setRound] = useState(0)
  const saveNow = useRef<(() => Promise<void>) | null>(null)
  const { check } = task.flow
  // The examiner's points that are still open; each one also shows next to its answer.
  const points = (check === 'fix' || check === 'passed') && view.review && !view.review.old ? view.review.points.filter((p) => OPEN.includes(p.status)) : []
  const oldFixes = check === 'fix' && view.review?.old ? view.review.points.map((p) => p.now) : []
  // Comments on one answer show next to it; the rest show with the general note.
  const comments = check === 'returned' ? (view.human?.comments ?? []) : []
  const fieldIds = new Set(worksheet.sections.flatMap((s) => s.fields.map((f) => f.id)))
  const general = comments.filter((c) => !fieldIds.has(c.fieldId))
  const beside = comments.length - general.length
  const loose = points.filter((p) => !fieldIds.has(p.fieldId))
  const must = points.filter((p) => p.level === 'must').length
  return (
    <div className="practice">
      {check === 'returned' && view.human && (
        <section className="practice__notes practice__notes--human">
          <h2>
            <Icon name="users" size={17} /> הערות של {view.human.by || 'ירין ואורן'}
          </h2>
          {view.human.note && <p>{view.human.note}</p>}
          <HumanComments comments={general} />
          {beside > 0 && <p className="practice__beside">{beside === 1 ? 'הערה אחת מחכה ליד התשובה שלה, למטה.' : `${beside} הערות מחכות ליד התשובות שלהן, למטה.`}</p>}
        </section>
      )}
      {points.length > 0 && (
        <section className="practice__notes">
          <h2>
            <Icon name="edit" size={17} /> {must > 0 ? (must === 1 ? 'תיקון אחד פתוח' : `${must} תיקונים פתוחים`) : 'המלצה לשיפור (לא חובה)'}
          </h2>
          <p>{points.length - loose.length > 0 ? 'ההערה מחכה ליד התשובה שלה. מה שמסומן "אושר" נשאר כמו שהוא.' : 'מה שמסומן "אושר" נשאר כמו שהוא.'}</p>
          {loose.length > 0 && (
            <ol>
              {loose.map((p) => (
                <li key={p.id}>{p.now || p.missing}</li>
              ))}
            </ol>
          )}
        </section>
      )}
      {oldFixes.length > 0 && (
        <section className="practice__notes">
          <h2>
            <Icon name="edit" size={17} /> מה לתקן בגרסה הזו
          </h2>
          <ol>
            {oldFixes.map((f) => (
              <li key={f}>{f}</li>
            ))}
          </ol>
        </section>
      )}
      <FileWork task={task} view={view} onWork={onWork} onFilled={() => setRound((n) => n + 1)} saveFirst={() => saveNow.current?.() ?? Promise.resolve()} />
      <LessonTools worksheet={worksheet} />
      <WorksheetPanel
        key={round}
        taskId={task.id}
        title={task.title}
        worksheet={worksheet}
        view={view}
        onView={onView}
        onWork={onWork}
        examiner={task.flow.steps.some((s) => s.key === 'check')}
        comments={comments}
        advice={points}
        target={target}
        saveNow={saveNow}
        approved={check === 'approved' || check === 'returned' ? [] : view.approved}
      />
      {task.fileRule !== 'none' && task.fileRule !== 'required' && (
        <div className="practice__files">
          <button type="button" className="btn btn--sm btn--ghost-light" onClick={() => setFiles((v) => !v)} aria-expanded={files}>
            <Icon name="clip" size={15} /> {files ? 'קבצים מצורפים' : 'צירוף קבצים לעבודה (לא חובה)'}
          </button>
          {files && <HomeworkPanel task={task} onPlan={onPlan} />}
        </div>
      )}
    </div>
  )
}

/**
 * Work that was done in a file before all work moved into the portal: the file and its text stay here to read, and
 * its answers can move to the questions. Nothing is written into the work until the customer approves.
 */
function FileWork({ task, view, onWork, onFilled, saveFirst }: { task: MyTask; view: WorksheetView; onWork: (result: WorkResult) => void; onFilled: () => void; saveFirst: () => Promise<void> }) {
  const [busy, setBusy] = useState<'import' | 'accept' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [all, setAll] = useState(false)
  const documents = task.submissions.filter((s) => !isMediaUpload(s))
  const imported = view.imported
  if (!imported && !(task.fromFile && (documents.length > 0 || view.fileText))) return null
  const labels = new Map((task.worksheet?.sections ?? []).flatMap((s) => s.fields.map((f) => [f.id, f.label] as const)))
  const found = imported ? Object.entries(imported.answers).filter(([id]) => labels.has(id)) : []
  // An answer that the customer already wrote in the portal is never written over.
  const taken = (id: string) => {
    const value = view.answers[id]
    return Array.isArray(value) ? value.length > 0 : value !== undefined && String(value).trim() !== ''
  }
  const fresh = found.filter(([id]) => !taken(id))

  const send = async (kind: 'import' | 'accept', path: string, body?: unknown) => {
    setBusy(kind)
    setError(null)
    try {
      // What the customer typed a moment ago is saved first, so the answers from the file never write over it.
      await saveFirst()
      onWork(await api<WorkResult>(`/me/tasks/${task.id}/${path}`, { method: 'POST', body }))
      if (kind === 'accept') onFilled()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(null)
    }
  }

  return (
    <details className="panel filework" open={Boolean(imported) || undefined}>
      <summary>
        <Icon name="file" size={18} /> המסמך שהגשתם כקובץ
        <small>נשאר כאן לעיון</small>
      </summary>
      <p>מעכשיו ממלאים את המשימות כאן בפורטל. הקובץ שהגשתם שמור כאן עם כל ההיסטוריה שלו, ושום דבר לא נמחק.</p>
      {documents.length > 0 && (
        <ul className="filework__files">
          {documents.map((s) => (
            <li key={s.id}>
              <Icon name="file" size={15} />
              <bdi>{s.fileName}</bdi>
              {s.downloadUrl && (
                <a href={s.downloadUrl} aria-label={`הורדת ${s.fileName}`}>
                  <Icon name="download" size={15} /> הורדה
                </a>
              )}
            </li>
          ))}
        </ul>
      )}
      {view.fileText && (
        <details className="filework__text">
          <summary>הטקסט מהקובץ</summary>
          <p>{view.fileText}</p>
        </details>
      )}

      {imported ? (
        <div className="filework__found">
          <p>
            <b>{fresh.length > 0 ? `מצאנו בקובץ ${fresh.length === 1 ? 'תשובה אחת' : `${fresh.length} תשובות`} לשאלות הריקות.` : 'כל השאלות שמצאנו בקובץ כבר מלאות אצלכם.'}</b> התשובות הועתקו מילה במילה מהקובץ. מה שכבר כתבתם בפורטל לא משתנה.
          </p>
          {fresh.length > 0 && (
            <dl>
              {(all ? fresh : fresh.slice(0, 3)).map(([id, text]) => (
                <div key={id}>
                  <dt>{labels.get(id)}</dt>
                  <dd>{text}</dd>
                </div>
              ))}
            </dl>
          )}
          {fresh.length > 3 && !all && (
            <button type="button" className="fix__link" onClick={() => setAll(true)}>
              הצג עוד ({fresh.length - 3})
            </button>
          )}
          <div className="filework__actions">
            {fresh.length > 0 && (
              <button type="button" className="btn btn--game" disabled={busy !== null} onClick={() => void send('accept', 'worksheet/import/accept', { accept: true })}>
                {busy === 'accept' ? <span className="spinner" /> : <Icon name="check" size={17} />} אישור והעברה לשאלות
              </button>
            )}
            <button type="button" className="btn btn--ghost-light" disabled={busy !== null} onClick={() => void send('accept', 'worksheet/import/accept', { accept: false })}>
              {fresh.length > 0 ? 'לא להעביר' : 'סגירה'}
            </button>
          </div>
        </div>
      ) : (
        documents.length > 0 && (
          <div className="filework__actions">
            <button type="button" className="btn btn--ghost-light" disabled={busy !== null} onClick={() => void send('import', 'worksheet/import')}>
              {busy === 'import' ? <span className="spinner" /> : <Icon name="sparkles" size={16} />} העברת התשובות מהקובץ לשאלות
            </button>
            <small>תראו כל תשובה לפני שהיא נכנסת, ותאשרו.</small>
          </div>
        )
      )}
      {error && (
        <div className="alert alert--error" role="alert">
          <Icon name="alert" size={18} /> {error}
        </div>
      )}
    </details>
  )
}
