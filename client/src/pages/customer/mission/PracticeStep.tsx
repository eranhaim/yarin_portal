import { useState } from 'react'
import { Icon } from '../../../components/Icon'
import type { MyPlan, MyTask, Worksheet, WorksheetView, WorkResult } from '../../../lib/types'
import { HomeworkPanel } from '../HomeworkPanel'
import { HumanComments } from './HumanComments'
import { LessonTools } from './LessonTools'
import { WorksheetPanel } from './WorksheetPanel'

// Practice on the customer's own business. When the work came back with notes, they stay in view while fixing.

type Props = {
  task: MyTask
  worksheet: Worksheet
  view: WorksheetView
  onView: (view: WorksheetView) => void
  onWork: (result: WorkResult) => void
  onPlan: (plan: MyPlan | null) => void
  /** Switches a task that also has a Google Doc or a Word file to working outside the portal (PDF tasks 29 and 37). */
  onWay: (way: 'portal' | 'file') => Promise<void>
}

export function PracticeStep({ task, worksheet, view, onView, onWork, onPlan, onWay }: Props) {
  const [switching, setSwitching] = useState(false)
  const [files, setFiles] = useState(task.submissions.length > 0)
  const { check } = task.flow
  const toFix = check === 'fix' && view.review ? view.review.improvements : []
  // Comments on one answer show next to it; the rest show with the general note.
  const comments = check === 'returned' ? (view.human?.comments ?? []) : []
  const fieldIds = new Set(worksheet.sections.flatMap((s) => s.fields.map((f) => f.id)))
  const general = comments.filter((c) => !fieldIds.has(c.fieldId))
  const beside = comments.length - general.length
  return (
    <div className="practice">
      {task.workWay === 'portal' && (
        <div className="way-bar">
          <span>
            <Icon name="edit" size={16} /> ממלאים את המסמך כאן בפורטל. הכול נשמר אוטומטית.
          </span>
          <button
            type="button"
            className="btn btn--sm btn--ghost-light"
            disabled={switching}
            onClick={() => {
              // The copy opens now, in the click itself, so the browser does not block the new tab.
              if (task.myDocUrl || task.docCopyUrl) window.open((task.myDocUrl || task.docCopyUrl)!, '_blank', 'noopener')
              setSwitching(true)
              void onWay('file').finally(() => setSwitching(false))
            }}
          >
            {switching ? <span className="spinner" /> : <Icon name="file" size={15} />} {task.docCopyUrl ? 'מעדיפים לעבוד ב-Google Docs?' : 'מעדיפים לעבוד בקובץ?'}
          </button>
        </div>
      )}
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
      {toFix.length > 0 && (
        <section className="practice__notes">
          <h2>
            <Icon name="edit" size={17} /> מה לשפר בגרסה הזו
          </h2>
          <ol>
            {toFix.map((f) => (
              <li key={f}>{f}</li>
            ))}
          </ol>
        </section>
      )}
      <LessonTools worksheet={worksheet} />
      <WorksheetPanel taskId={task.id} title={task.title} worksheet={worksheet} view={view} onView={onView} onWork={onWork} examiner={task.flow.steps.some((s) => s.key === 'check')} comments={comments} />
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
