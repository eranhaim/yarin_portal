import { useState, type FormEvent } from 'react'
import { FileList } from '../../../components/FileList'
import { Icon } from '../../../components/Icon'
import { api, errorMessage } from '../../../lib/api'
import { isMediaUpload } from '../../../lib/game'
import type { MyPlan, MyTask, WorksheetView } from '../../../lib/types'
import { HomeworkPanel } from '../HomeworkPanel'
import { HumanComments } from './HumanComments'

// The work handed in as files (since 2026-12-01): the task's Word file filled in on the customer's own business,
// a video (camera lessons, since 2026-12-06), or both. When the work came back with notes, they stay in view while
// fixing. Tasks without a Word file of their own use the in-app work screen (PracticeStep).

type Props = {
  task: MyTask
  /** The state of the check (notes to fix); null while it loads or when the task has no check. */
  view: WorksheetView | null
  onPlan: (plan: MyPlan | null) => void
  /** Switches a task that also has an in-portal document back to the portal (PDF tasks 29 and 37). */
  onWay: (way: 'portal' | 'file') => Promise<void>
}

const isWord = (name: string) => /\.docx?$/i.test(name)

const FIX_HOW = {
  file: 'מתקנים בקובץ, מעלים את הגרסה החדשה, והבוחן בודק שוב.',
  video: 'מצלמים טייק חדש לפי ההערות, מעלים אותו, והבוחן צופה שוב.',
  both: 'מתקנים את מה שצריך: בדף העבודה, בסרטון או בשניהם, ומעלים רק את מה שהשתנה. הבוחן בודק שוב את שני החלקים.',
} as const

export function HandInStep({ task, view, onPlan, onWay }: Props) {
  const [switching, setSwitching] = useState(false)
  const { check, handIn } = task.flow
  const toFix = check === 'fix' && view?.review ? view.review.improvements : []
  const sheets = task.files.filter((f) => isWord(f.fileName))
  const videos = task.submissions.filter(isMediaUpload).length
  // A worksheet answered on the old in-app screen counts as the worksheet.
  const sheetDone = task.submissions.length > videos || Object.keys(view?.answers ?? {}).length > 0
  return (
    <div className="practice">
      {check === 'returned' && view?.human && (
        <section className="practice__notes practice__notes--human">
          <h2>
            <Icon name="users" size={17} /> הערות של {view.human.by || 'ירין ואורן'}
          </h2>
          {view.human.note && <p>{view.human.note}</p>}
          <HumanComments comments={view.human.comments ?? []} />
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
          <p>{FIX_HOW[handIn]}</p>
        </section>
      )}

      {task.workWay === 'file' && (
        <div className="way-bar way-bar--offer">
          <span>
            <Icon name="sparkles" size={16} /> אפשר למלא את המסמך כאן בפורטל, בלי להוריד ולהעלות קבצים. נשמר אוטומטית.
          </span>
          <button
            type="button"
            className="btn btn--sm btn--game"
            disabled={switching}
            onClick={() => {
              setSwitching(true)
              void onWay('portal').finally(() => setSwitching(false))
            }}
          >
            {switching ? <span className="spinner" /> : <Icon name="edit" size={15} />} למילוי בפורטל
          </button>
        </div>
      )}

      {task.docCopyUrl && handIn !== 'video' && <GoogleDocPanel task={task} url={task.docCopyUrl} sheets={handIn === 'file' ? sheets : []} onPlan={onPlan} />}

      {handIn === 'file' && sheets.length > 0 && !task.docCopyUrl && (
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

      {handIn === 'video' && (
        <section className="panel">
          <h2 className="panel__title">
            <Icon name="video" size={18} /> מצלמים ומגישים סרטון
          </h2>
          <ol className="practice__how">
            <li>מצלמים את הסרטון לפי השיעור. טלפון, אור טוב וסאונד ברור מספיקים.</li>
            <li>מעלים אותו כאן למטה (MP4 או MOV, ישר מהטלפון).</li>
            <li>הבוחן צופה בסרטון ואומר מה עובד ומה לשפר בטייק הבא.</li>
          </ol>
          <Parts items={[{ label: 'הסרטון', hint: 'מדברים למצלמה, ברור וטבעי', done: videos > 0 }]} />
          {sheets.length > 0 && (
            <div className="handin__prep">
              <p>
                <Icon name="bulb" size={15} /> דף העבודה עוזר להתכונן לצילום. לא חובה להגיש אותו.
              </p>
              <FileList files={sheets} />
            </div>
          )}
        </section>
      )}

      {handIn === 'both' && (
        <section className="panel">
          <h2 className="panel__title">
            <Icon name="layers" size={18} /> מגישים שני חלקים
          </h2>
          <ol className="practice__how">
            <li>ממלאים את דף העבודה על העסק שלכם: זה התכנון.</li>
            <li>מצלמים את הסרטון לפי התכנון: זה הביצוע.</li>
            <li>מעלים את שניהם כאן למטה. הבוחן בודק גם את התכנון וגם את הביצוע.</li>
          </ol>
          <Parts
            items={[
              { label: 'דף העבודה', hint: 'וורד, PDF או צילום מסך', done: sheetDone },
              { label: 'הסרטון', hint: 'MP4 או MOV, ישר מהטלפון', done: videos > 0 },
            ]}
          />
          {sheets.length > 0 && <FileList files={sheets} />}
        </section>
      )}

      {task.mustPass && (
        <p className="handin__must">
          <Icon name="shield" size={15} /> במשימה הזו ממשיכים הלאה אחרי שהבוחן מאשר את העבודה. ככה בטוח שהמיומנות נרכשה.
        </p>
      )}
      <HomeworkPanel task={task} onPlan={onPlan} />
    </div>
  )
}

/**
 * The lesson's document in Google Docs: the customer opens a personal copy in their own Drive, fills it in there,
 * and hands it in by pasting its link. The server saves a Word copy of it, so the examiner reads it like a file.
 */
function GoogleDocPanel({ task, url, sheets, onPlan }: { task: MyTask; url: string; sheets: MyTask['files']; onPlan: (plan: MyPlan | null) => void }) {
  // A document shared by several lessons: the customer's copy from an earlier lesson is ready to hand in again.
  const [link, setLink] = useState(task.myDocUrl ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [sent, setSent] = useState(false)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const res = await api<{ plan: MyPlan | null }>(`/me/tasks/${task.id}/gdoc`, { body: { url: link.trim() } })
      setLink('')
      setSent(true)
      onPlan(res.plan)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="panel gdoc">
      <h2 className="panel__title">
        <Icon name="file" size={18} /> המסמך ב-Google Docs
      </h2>
      {task.myDocUrl ? (
        <>
          <ol className="practice__how">
            <li>המסמך הזה משותף לכמה שיעורים. ממשיכים באותו עותק שכבר יצרתם, בלי עותק חדש.</li>
            <li>ממלאים בו את החלק של השיעור הזה.</li>
            <li>לוחצים "הגשת המסמך". הקישור לעותק שלכם כבר מחכה בשדה.</li>
          </ol>
          <a className="btn btn--game gdoc__open" href={task.myDocUrl} target="_blank" rel="noreferrer">
            <Icon name="external" size={16} /> פתיחת העותק שלי
          </a>
          <a className="gdoc__fresh" href={url} target="_blank" rel="noreferrer">
            או פתיחת עותק חדש
          </a>
        </>
      ) : (
        <>
          <ol className="practice__how">
            <li>פותחים עותק אישי של המסמך. הוא נשמר ב-Google Drive שלכם, ורק אתם רואים אותו.</li>
            <li>ממלאים אותו על העסק שלכם.</li>
            <li>
              לוחצים ב-Google Docs על "שיתוף", בוחרים "כל מי שיש לו את הקישור", מעתיקים את הקישור ומדביקים אותו כאן.
            </li>
          </ol>
          <a className="btn btn--game gdoc__open" href={url} target="_blank" rel="noreferrer">
            <Icon name="external" size={16} /> פתיחת עותק ב-Google Docs
          </a>
        </>
      )}
      <form className="gdoc__form" onSubmit={submit}>
        <label className="field">
          <span className="field__label">הקישור למסמך שמילאתם</span>
          <input
            className="input"
            type="url"
            inputMode="url"
            autoComplete="off"
            enterKeyHint="send"
            value={link}
            onChange={(e) => {
              setLink(e.target.value)
              setSent(false)
            }}
            placeholder="https://docs.google.com/document/d/..."
            required
          />
        </label>
        <button type="submit" className="btn btn--primary" disabled={busy || !link.trim()}>
          {busy ? <span className="spinner" /> : <Icon name="send" size={16} />} הגשת המסמך
        </button>
      </form>
      {error && (
        <div className="alert alert--error" role="alert">
          <Icon name="alert" size={18} /> {error}
        </div>
      )}
      {sent && !error && (
        <p className="gdoc__sent" role="status">
          <Icon name="check" size={15} /> המסמך הוגש. הוא מופיע ברשימת הקבצים למטה.
        </p>
      )}
      {sheets.length > 0 && (
        <div className="gdoc__alt">
          <p>מעדיפים Word? מורידים את הקובץ, ממלאים ומעלים אותו למטה.</p>
          <FileList files={sheets} />
        </div>
      )}
    </section>
  )
}

/** What the task asks for, and what is already handed in. */
function Parts({ items }: { items: { label: string; hint: string; done: boolean }[] }) {
  return (
    <ul className="handin__parts" aria-label="מה מגישים">
      {items.map((item) => (
        <li key={item.label} className={item.done ? 'is-done' : ''}>
          <span className="handin__mark" aria-hidden="true">
            {item.done ? <Icon name="check" size={14} /> : null}
          </span>
          <b>{item.label}</b>
          <small>{item.done ? 'הוגש' : item.hint}</small>
          {!item.done && <span className="visually-hidden">עוד לא הוגש</span>}
        </li>
      ))}
    </ul>
  )
}
