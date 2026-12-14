import { useState, type FormEvent } from 'react'
import { Link } from 'react-router'
import { AutoTextarea } from '../../../../components/AutoTextarea'
import { Icon } from '../../../../components/Icon'
import { api, errorMessage } from '../../../../lib/api'
import { formatDay, type AvatarItem, type ResearchCategoryView, type ResearchHome } from '../../../../lib/research'

// The avatar, category by category. In every category: the questions to ask the audience (the team writes them),
// what the customer wrote in the lesson, and what they added from calls or by hand. An item from a call shows the
// call it came from; the customer can fix or remove what they added here. The lesson's text is edited in the lesson.

type Props = { home: ResearchHome; onChanged: () => void; onOpenCall: (id: string) => void; onError: (message: string) => void }

export function AvatarBoard({ home, onChanged, onOpenCall, onError }: Props) {
  const total = home.categories.reduce((n, c) => n + c.lesson.length + c.items.length, 0)
  const lesson = home.lessons.find((l) => l.chapterId)
  return (
    <>
      {total === 0 && (
        <section className="panel">
          <div className="crm-empty rs-empty">
            <Icon name="users" size={30} />
            <b>האווטאר עוד ריק</b>
            <p>מתחילים בדף האווטאר שבשיעור, ואחר כך כל שיחה עם לקוח מוסיפה כאן כאבים, רצונות וציטוטים אמיתיים. אפשר גם להוסיף ממצא ידנית בכל קטגוריה.</p>
            {lesson && (
              <Link className="btn btn--game" to={`/level/${lesson.chapterId}/task/${lesson.taskId}`}>
                <Icon name="edit" size={16} /> לדף האווטאר בשיעור
              </Link>
            )}
          </div>
        </section>
      )}
      <div className="rs-board">
        {home.categories.map((c) => (
          <CategoryCard key={c.key} category={c} limit={home.limits.item} onChanged={onChanged} onOpenCall={onOpenCall} onError={onError} />
        ))}
      </div>
    </>
  )
}

function CategoryCard({ category: c, limit, onChanged, onOpenCall, onError }: { category: ResearchCategoryView; limit: number; onChanged: () => void; onOpenCall: (id: string) => void; onError: (message: string) => void }) {
  const [adding, setAdding] = useState(false)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const count = c.lesson.length + c.items.length
  const hasGuide = c.guide.questions.length > 0 || Boolean(c.guide.why) || Boolean(c.guide.lookFor)
  const fromCalls = c.items.filter((i) => i.source === 'call').length

  const add = async (e: FormEvent) => {
    e.preventDefault()
    if (!text.trim()) return
    setBusy(true)
    try {
      await api('/me/research/items', { body: { category: c.key, text: text.trim() } })
      setText('')
      setAdding(false)
      onChanged()
    } catch (err) {
      onError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="panel rs-cat" aria-labelledby={`rs-cat-${c.key}`}>
      <header className="rs-cat__head">
        <h2 id={`rs-cat-${c.key}`}>{c.label}</h2>
        <span className="rs-cat__count" title={fromCalls ? `${fromCalls} מתוכם משיחות` : undefined}>
          {count}
        </span>
      </header>

      {(hasGuide || c.lessonQuestions.length > 0) && (
        <details className="rs-ask">
          <summary>
            <Icon name="chat" size={15} />
            {c.guide.questions.length > 0 ? `מה לשאול בשיחת מחקר (${c.guide.questions.length})` : 'מה מחפשים כאן'}
            <Icon name="chevronDown" size={15} />
          </summary>
          <div className="rs-ask__body">
            {c.guide.questions.length > 0 && (
              <ol className="rs-ask__questions">
                {c.guide.questions.map((q) => (
                  <li key={q}>{q}</li>
                ))}
              </ol>
            )}
            {c.guide.why && (
              <p>
                <b>למה שואלים: </b>
                {c.guide.why}
              </p>
            )}
            {c.guide.lookFor && (
              <p>
                <b>איזה מידע מחפשים: </b>
                {c.guide.lookFor}
              </p>
            )}
            {c.lessonQuestions.length > 0 && (
              <>
                <b className="rs-ask__sub">מה צריך לדעת בסוף, לפי השיעור:</b>
                <ul className="rs-ask__lesson">
                  {c.lessonQuestions.map((q) => (
                    <li key={q}>{q}</li>
                  ))}
                </ul>
              </>
            )}
          </div>
        </details>
      )}

      {count === 0 ? (
        <p className="rs-cat__none">עוד אין כאן כלום.</p>
      ) : (
        <ul className="rs-items">
          {c.lesson.map((e) => (
            <li key={e.id} className="rs-item">
              <p className="rs-item__text">{e.text}</p>
              <span className="rs-item__meta">
                {e.chapterId ? (
                  <Link className="rs-src rs-src--lesson" to={`/level/${e.chapterId}/task/${e.taskId}`} title={`מתוך ${e.from}. עורכים בדף העבודה של השיעור.`}>
                    <Icon name="file" size={12} /> מהשיעור
                  </Link>
                ) : (
                  <span className="rs-src rs-src--lesson">
                    <Icon name="file" size={12} /> מהשיעור
                  </span>
                )}
              </span>
            </li>
          ))}
          {c.items.map((i) => (
            <OwnItem key={i.id} item={i} limit={limit} onChanged={onChanged} onOpenCall={onOpenCall} onError={onError} />
          ))}
        </ul>
      )}

      {adding ? (
        <form className="rs-add" onSubmit={(e) => void add(e)}>
          <AutoTextarea className="input" rows={2} value={text} maxLength={limit} placeholder={`מה למדתם על ${c.label}? במילים של הלקוח, אם אפשר.`} onChange={(e) => setText(e.target.value)} autoFocus aria-label={`ממצא חדש: ${c.label}`} />
          <div className="rs-add__actions">
            <button type="submit" className="btn btn--sm btn--game" disabled={busy || !text.trim()}>
              {busy ? <span className="spinner" /> : <Icon name="check" size={15} />} הוספה
            </button>
            <button type="button" className="btn btn--sm btn--ghost" onClick={() => setAdding(false)}>
              ביטול
            </button>
          </div>
        </form>
      ) : (
        <button type="button" className="rs-cat__add" onClick={() => setAdding(true)}>
          <Icon name="plus" size={15} /> הוספה ידנית
        </button>
      )}
    </section>
  )
}

/** An item that the customer added (from a call or by hand): they can fix its wording or remove it. */
function OwnItem({ item, limit, onChanged, onOpenCall, onError }: { item: AvatarItem; limit: number; onChanged: () => void; onOpenCall: (id: string) => void; onError: (message: string) => void }) {
  const [edit, setEdit] = useState<string | null>(null)
  const [asking, setAsking] = useState(false)
  const [busy, setBusy] = useState(false)

  const run = async (work: () => Promise<unknown>) => {
    setBusy(true)
    try {
      await work()
      setEdit(null)
      setAsking(false)
      onChanged()
    } catch (err) {
      onError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  if (edit !== null) {
    return (
      <li className="rs-item is-editing">
        <AutoTextarea className="input" rows={2} value={edit} maxLength={limit} onChange={(e) => setEdit(e.target.value)} autoFocus aria-label="עריכת הממצא" />
        <div className="rs-add__actions">
          <button type="button" className="btn btn--sm btn--game" disabled={busy || !edit.trim()} onClick={() => void run(() => api(`/me/research/items/${item.id}`, { method: 'PATCH', body: { text: edit.trim() } }))}>
            שמירה
          </button>
          <button type="button" className="btn btn--sm btn--ghost" onClick={() => setEdit(null)}>
            ביטול
          </button>
        </div>
      </li>
    )
  }

  return (
    <li className="rs-item">
      <p className="rs-item__text">{item.text}</p>
      {item.quote && <q className="rs-item__quote">{item.quote}</q>}
      <span className="rs-item__meta">
        {item.source === 'call' ? (
          item.callId ? (
            <button type="button" className="rs-src rs-src--call" onClick={() => onOpenCall(item.callId!)} title="לשיחה שממנה זה הגיע">
              <Icon name="mic" size={12} /> {item.callTitle || 'שיחה'}
              {item.callOn && ` · ${formatDay(item.callOn)}`}
            </button>
          ) : (
            <span className="rs-src rs-src--call" title="השיחה עצמה נמחקה">
              <Icon name="mic" size={12} /> {item.callTitle || 'שיחה'} (נמחקה)
            </span>
          )
        ) : (
          <span className="rs-src">
            <Icon name="edit" size={12} /> הוספתם ידנית
          </span>
        )}
        {asking ? (
          <span className="rs-item__ask">
            להסיר?
            <button type="button" className="crm-link" disabled={busy} onClick={() => void run(() => api(`/me/research/items/${item.id}`, { method: 'DELETE' }))}>
              כן
            </button>
            <button type="button" className="crm-link" onClick={() => setAsking(false)}>
              לא
            </button>
          </span>
        ) : (
          <span className="rs-item__tools">
            <button type="button" className="rs-icon" aria-label="עריכה" title="עריכה" onClick={() => setEdit(item.text)}>
              <Icon name="edit" size={14} />
            </button>
            <button type="button" className="rs-icon" aria-label="הסרה מהאווטאר" title="הסרה מהאווטאר" onClick={() => setAsking(true)}>
              <Icon name="trash" size={14} />
            </button>
          </span>
        )}
      </span>
    </li>
  )
}
