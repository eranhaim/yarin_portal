import { useState } from 'react'
import { Link } from 'react-router'
import { Icon, type IconName } from '../../../../components/Icon'
import { FIT_QUESTIONS } from '../../../../lib/studio'
import { dismissSuggestion, moreSuggestions, useSuggestions, type Suggestion, type SuggestionKind, type Suggestions } from '../../../../lib/suggestions'

// The ideas that wait for the customer (Yarin, item 7): made from their own avatar, customer research, "who am I" and
// offer, with no button to press and no old document to open. Each idea shows the fact of theirs that it came from.
// The same ideas show on the content page, in a new card and in "אין לי רעיון".

const KIND_ICON: Record<SuggestionKind, IconName> = { avatar: 'users', me: 'heart', offer: 'briefcase' }
const CLOSED_KEY = 'cnt-ready-closed'
/** On a computer the first four show (one row); on a phone they all go in one row that slides sideways. */
const SHOWN = 4

/** Where the idea came from: the label ("אווטאר · כאבים") and the customer's own words. */
export function ReadySource({ idea, quote = true }: { idea: Suggestion; quote?: boolean }) {
  return (
    <span className="stu-ready__src">
      <span className="stu-ready__tag">
        <Icon name={KIND_ICON[idea.source.kind] ?? 'file'} size={13} />
        {idea.source.label}
      </span>
      {quote && <q className="stu-ready__quote">{idea.source.text}</q>}
    </span>
  )
}

function FitMarks({ idea }: { idea: Suggestion }) {
  const yes = FIT_QUESTIONS.filter((q) => idea.fit[q.key])
  if (!yes.length) return null
  return (
    <span className="stu-ready__fit">
      {yes.map((q) => (
        <span key={q.key} className="stu-ready__mark" title={idea.fit[q.key]}>
          <Icon name="check" size={12} />
          {q.short}
        </span>
      ))}
    </span>
  )
}

/** What the strip says when there are no ideas to show (null: nothing to say, the strip hides). */
function emptyText(data: Suggestions): { text: string; link?: boolean; more?: boolean } | null {
  if (data.working) return { text: 'מכינים לכם רעיונות מהאווטאר, מ״מי אני״ ומההצעה שלכם. זה לוקח כחצי דקה, ואפשר להמשיך לעבוד בינתיים.' }
  if (data.can === 'empty') return { text: 'כשתמלאו את האווטאר ואת ״מי אני״, יחכו לכם כאן רעיונות מוכנים מהחומר שלכם.', link: true }
  if (data.can !== 'yes') return null
  if (data.error) return { text: data.error, more: true }
  return { text: 'השתמשתם בכל הרעיונות שהכנו. רוצים עוד כמה?', more: true }
}

/** The strip on the content page: the ready ideas, open by default (it folds, and remembers). */
export function ReadyStrip({ phone, disabled, onAdd, onOpen }: { phone: boolean; disabled: boolean; onAdd: (idea: Suggestion) => Promise<void>; onOpen: (idea: Suggestion) => void }) {
  const { data, asking, error } = useSuggestions()
  const [closed, setClosed] = useState(() => localStorage.getItem(CLOSED_KEY) === '1')
  const [all, setAll] = useState(false)
  const [busy, setBusy] = useState('')
  if (!data) return null
  const ideas = data.ideas
  const empty = ideas.length ? null : emptyText(data)
  if (!ideas.length && !empty) return null

  const fold = () => {
    localStorage.setItem(CLOSED_KEY, closed ? '0' : '1')
    setClosed(!closed)
  }
  const add = async (idea: Suggestion) => {
    setBusy(idea.key)
    try {
      await onAdd(idea)
    } finally {
      setBusy('')
    }
  }
  const max = phone ? ideas.length : SHOWN
  const shown = all ? ideas : ideas.slice(0, max)
  const canMore = data.can === 'yes' && !data.working

  return (
    <section className="panel stu-ready" aria-labelledby="stu-ready-title">
      <header className="stu-ready__head">
        <button type="button" className="stu-ready__fold" onClick={fold} aria-expanded={!closed}>
          <Icon name="sparkles" size={19} />
          <span>
            <b id="stu-ready-title">רעיונות שהכנו לכם מהחומר שלכם</b>
            <small>{ideas.length ? (ideas.length === 1 ? 'רעיון אחד מחכה' : `${ideas.length} רעיונות מחכים`) : data.working ? 'בהכנה' : 'מהאווטאר, מ״מי אני״ ומההצעה'}</small>
          </span>
          <span className={`stu-ready__chev${closed ? '' : ' is-open'}`} aria-hidden>
            ‹
          </span>
        </button>
        {!closed && ideas.length > 0 && (
          <span className="stu-ready__tools">
            {data.working ? (
              <span className="stu-muted">
                <span className="spinner" aria-hidden /> מכינים עוד...
              </span>
            ) : (
              canMore && (
                <button type="button" className="btn btn--sm btn--ghost-light" onClick={() => void moreSuggestions()} disabled={asking}>
                  <Icon name="refresh" size={14} />
                  עוד רעיונות
                </button>
              )
            )}
          </span>
        )}
      </header>

      {!closed && (
        <>
          <p className="stu-ready__lead">כל רעיון בא מדבר שכתבתם: אפשר להכניס אותו לבנק כמו שהוא, לפתוח אותו ככרטיס, או לוותר עליו.</p>
          {(error || (ideas.length > 0 && data.error && !data.working)) && <p className="field__error">{error || data.error}</p>}
          {empty ? (
            <div className="stu-ready__empty">
              {data.working && <span className="spinner" aria-hidden />}
              <p>{empty.text}</p>
              {empty.link && data.lesson?.chapterId && (
                <Link className="btn btn--sm btn--ghost-light" to={`/level/${data.lesson.chapterId}/task/${data.lesson.taskId}`}>
                  <Icon name="file" size={14} />
                  {data.lesson.title || 'לדף האווטאר'}
                </Link>
              )}
              {empty.more && (
                <button type="button" className="btn btn--sm btn--ghost-light" onClick={() => void moreSuggestions()} disabled={asking}>
                  <Icon name="refresh" size={14} />
                  עוד רעיונות
                </button>
              )}
            </div>
          ) : (
            <ul className="stu-ready__list">
              {shown.map((idea) => (
                <li key={idea.key} className="stu-ready__card">
                  <ReadySource idea={idea} />
                  <b className="stu-ready__title">{idea.title}</b>
                  {idea.why && <p className="stu-ready__why">{idea.why}</p>}
                  <FitMarks idea={idea} />
                  <div className="stu-ready__acts">
                    <button type="button" className="btn btn--sm btn--primary" onClick={() => void add(idea)} disabled={disabled || busy === idea.key}>
                      {busy === idea.key ? <span className="spinner" aria-hidden /> : <Icon name="plus" size={14} />}
                      לבנק
                    </button>
                    <button type="button" className="btn btn--sm btn--ghost-light" onClick={() => onOpen(idea)} disabled={disabled}>
                      פתיחה
                    </button>
                    <button type="button" className="stu-ready__no" onClick={() => void dismissSuggestion(idea)}>
                      לא מתאים
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
          {ideas.length > max && (
            <button type="button" className="crm-more" onClick={() => setAll((a) => !a)}>
              {all ? 'פחות' : `הצגת כל ${ideas.length}`}
            </button>
          )}
        </>
      )}
    </section>
  )
}

/** In a new card: the ready ideas as a short pick list above the title (a pick fills the card). */
export function ReadyChips({ picked, onPick }: { picked: Suggestion | null; onPick: (idea: Suggestion) => void }) {
  const { data } = useSuggestions()
  const [all, setAll] = useState(false)
  const ideas = data?.ideas ?? []
  if (!ideas.length && !data?.working) return null
  const shown = all ? ideas : ideas.slice(0, 4)
  return (
    <div className="stu-ready-pick">
      <span className="field__label">
        <Icon name="sparkles" size={15} />
        רעיונות מוכנים מהחומר שלכם
      </span>
      {!ideas.length ? (
        <p className="stu-muted">
          <span className="spinner" aria-hidden /> מכינים לכם רעיונות...
        </p>
      ) : (
        <div className="stu-ready-pick__list">
          {shown.map((idea) => (
            <button
              key={idea.key}
              type="button"
              className={`stu-ready-pick__one${picked?.key === idea.key ? ' is-on' : ''}`}
              aria-pressed={picked?.key === idea.key}
              title={`${idea.source.label}: ${idea.source.text}`}
              onClick={() => onPick(idea)}
            >
              <b>{idea.title}</b>
              <small>{idea.source.label}</small>
            </button>
          ))}
          {ideas.length > shown.length && (
            <button type="button" className="stu-link" onClick={() => setAll(true)}>
              עוד {ideas.length - shown.length}
            </button>
          )}
        </div>
      )}
      {picked && (
        <p className="stu-ready-pick__from">
          <ReadySource idea={picked} />
        </p>
      )}
    </div>
  )
}

/** In "אין לי רעיון": the ready ideas first, to move into the list with the rest. */
export function ReadyList({ hidden, onTake }: { hidden: Set<string>; onTake: (ideas: Suggestion[]) => void }) {
  const { data } = useSuggestions()
  const ideas = (data?.ideas ?? []).filter((i) => !hidden.has(i.key))
  if (!ideas.length && !data?.working) return null
  return (
    <section className="stu-box stu-ready-box" aria-label="רעיונות מוכנים">
      <div className="stu-ready-box__head">
        <span className="stu-box__title">
          <Icon name="sparkles" size={16} />
          מוכנים בשבילכם
        </span>
        {ideas.length > 1 && (
          <button type="button" className="btn btn--sm btn--ghost-light" onClick={() => onTake(ideas)}>
            כל {ideas.length} לרשימה
          </button>
        )}
      </div>
      {!ideas.length ? (
        <p className="stu-muted">
          <span className="spinner" aria-hidden /> מכינים לכם רעיונות מהאווטאר, מ״מי אני״ ומההצעה...
        </p>
      ) : (
        <ul className="stu-ready-box__list">
          {ideas.slice(0, 5).map((idea) => (
            <li key={idea.key}>
              <span>
                <b>{idea.title}</b>
                <ReadySource idea={idea} quote={false} />
              </span>
              <button type="button" className="icon-btn" aria-label={`להוסיף לרשימה: ${idea.title}`} title="לרשימה" onClick={() => onTake([idea])}>
                <Icon name="plus" size={16} />
              </button>
            </li>
          ))}
        </ul>
      )}
      {ideas.length > 5 && <p className="stu-muted">ועוד {ideas.length - 5}. ״כל {ideas.length} לרשימה״ מעביר את כולם.</p>}
    </section>
  )
}
