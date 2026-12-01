import { FileList } from '../../../components/FileList'
import { Icon } from '../../../components/Icon'
import type { MyPlan, MyTask, WorksheetView } from '../../../lib/types'
import { HomeworkPanel } from '../HomeworkPanel'

// The work is done in the task's Word file: download it, fill it in on your own business, upload it.
// When the work came back with notes, they stay in view while fixing. (The in-app work screen that was here before
// 2026-12-01 lives on the git branch "in-app-worksheets".)

type Props = {
  task: MyTask
  /** The state of the check (notes to fix); null while it loads or when the task has no check. */
  view: WorksheetView | null
  onPlan: (plan: MyPlan | null) => void
}

const isWord = (name: string) => /\.docx?$/i.test(name)

export function HandInStep({ task, view, onPlan }: Props) {
  const { check } = task.flow
  const toFix = check === 'fix' && view?.review ? view.review.improvements : []
  const sheets = task.files.filter((f) => isWord(f.fileName))
  return (
    <div className="practice">
      {check === 'returned' && view?.human && (
        <section className="practice__notes practice__notes--human">
          <h2>
            <Icon name="users" size={17} /> הערות של {view.human.by || 'ירין ואורן'}
          </h2>
          <p>{view.human.note}</p>
        </section>
      )}
      {toFix.length > 0 && (
        <section className="practice__notes">
          <h2>
            <Icon name="edit" size={17} /> מה לשפר בגרסה הבאה
          </h2>
          <ol>
            {toFix.map((f) => (
              <li key={f}>{f}</li>
            ))}
          </ol>
          <p>מתקנים בקובץ, מעלים את הגרסה החדשה, והבוחן בודק שוב.</p>
        </section>
      )}
      {sheets.length > 0 && (
        <section className="panel">
          <h2 className="panel__title">
            <Icon name="file" size={18} /> קובץ המשימה
          </h2>
          <ol className="practice__how">
            <li>מורידים את הקובץ.</li>
            <li>ממלאים אותו על העסק שלכם, בוורד או ב-Google Docs.</li>
            <li>שומרים ומעלים אותו כאן למטה. אפשר גם צילום מסך או PDF.</li>
          </ol>
          <FileList files={sheets} />
        </section>
      )}
      <HomeworkPanel task={task} onPlan={onPlan} />
    </div>
  )
}
