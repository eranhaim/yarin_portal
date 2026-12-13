import { useState } from 'react'
import { Link } from 'react-router'
import { Icon } from '../../../../components/Icon'
import { GROUP_LABEL } from '../../../../lib/studio'
import type { SourceGroup, SourcePick, StudioData } from '../../../../lib/types'
import { categoryLabel, MAX_PICKS } from './card'
import { usePartFocus } from './partFocus'

// The sources of a script (Yarin, item 6): what the customer wrote about their audience (the avatar, lesson 04) and
// about themselves ("מי אני", lesson 06), sorted into the categories of the method. The customer picks the facts that
// the script stands on; the assistant only connects them. Nothing here is written by AI.

type Props = {
  studio: StudioData | null
  studioError: string | null
  picks: SourcePick[]
  onPicks: (picks: SourcePick[]) => void
}

const samePick = (a: SourcePick, b: SourcePick) => a.group === b.group && a.category === b.category && a.text === b.text

export function SourcesPanel({ studio, studioError, picks, onPicks }: Props) {
  const [group, setGroup] = useState<SourceGroup>('avatar')
  const [full, setFull] = useState(false)
  /** The question in focus on the card, and the kinds of material that the team mapped to it. */
  const focus = usePartFocus()

  if (!studio) {
    return (
      <div className="stu-src">
        <p className="stu-src__empty">{studioError ? `לא הצלחנו לטעון את המקורות: ${studioError}` : 'טוען את המקורות שלכם…'}</p>
      </div>
    )
  }

  const entries = studio.sources.entries.filter((e) => e.group === group)
  const lessons = studio.sources.lessons.filter((l) => l.group === group)
  const files = studio.sources.files.filter((f) => f.group === group)
  const categories = studio.sources.categories[group]
  const filled = categories.filter((c) => entries.some((e) => e.category === c.key))
  const missing = categories.filter((c) => !entries.some((e) => e.category === c.key))
  const count = (g: SourceGroup) => studio.sources.entries.filter((e) => e.group === g).length
  const mapped = new Set(focus?.keys ?? [])
  const isMapped = (g: SourceGroup, key?: string) => (key ? mapped.has(`${g}:${key}`) : [...mapped].some((k) => k.startsWith(`${g}:`)))
  const mappedLabels = [...mapped].map((k) => {
    const [g, key] = k.split(':') as [SourceGroup, string]
    return categoryLabel(studio, g, key)
  })

  function toggle(pick: SourcePick) {
    setFull(false)
    if (picks.some((p) => samePick(p, pick))) onPicks(picks.filter((p) => !samePick(p, pick)))
    else if (picks.length >= MAX_PICKS) setFull(true)
    else onPicks([...picks, pick])
  }

  const lessonLink = lessons[0] && lessons[0].chapterId ? `/level/${lessons[0].chapterId}/task/${lessons[0].taskId}` : null

  return (
    <div className="stu-src">
      <div className="stu-src__head">
        <h4 className="stu-src__title">
          <Icon name="layers" size={16} />
          המקורות שלי
        </h4>
        <span className={`stu-src__count${picks.length ? ' is-on' : ''}`}>
          {picks.length}/{MAX_PICKS} נבחרו
        </span>
      </div>
      <p className="stu-src__hint">בחרו משהו של הקהל ומשהו שלכם. התסריט נבנה רק ממה שבחרתם.</p>
      {focus && mappedLabels.length > 0 && (
        <p className="stu-src__focus" role="status">
          לשאלה „{focus.title}” מתאים: <b>{mappedLabels.join(', ')}</b>
        </p>
      )}

      {picks.length > 0 && (
        <ul className="stu-src__picked" aria-label="המקורות שנבחרו">
          {picks.map((p, i) => (
            <li key={`${p.group}-${p.category}-${i}`}>
              <span className="stu-src__tag">
                P{i + 1} · {categoryLabel(studio, p.group, p.category)}
              </span>
              <span className="stu-src__ptext">{p.text}</span>
              <button type="button" className="icon-btn" aria-label="להסיר" onClick={() => toggle(p)}>
                <Icon name="x" size={14} />
              </button>
            </li>
          ))}
        </ul>
      )}
      {full && <p className="stu-warn">אפשר לבחור עד {MAX_PICKS}. הסירו אחד כדי להוסיף אחר.</p>}

      <div className="stu-src__tabs" role="group" aria-label="מאיפה">
        {(['avatar', 'me'] as const).map((g) => (
          <button key={g} type="button" className={`stu-chip${group === g ? ' is-on' : ''}${isMapped(g) ? ' is-mapped' : ''}`} aria-pressed={group === g} onClick={() => setGroup(g)}>
            {g === 'avatar' ? 'הקהל: ' : 'אני: '}
            {GROUP_LABEL[g]} <small>{count(g)}</small>
          </button>
        ))}
      </div>

      {entries.length === 0 ? (
        <div className="stu-src__empty">
          <p>
            {group === 'avatar' ? 'עוד אין כאן כלום על הקהל שלכם.' : 'עוד אין כאן כלום עליכם.'} המקורות מגיעים ממה שכתבתם בדף העבודה של{' '}
            {lessons[0]?.title ?? (group === 'avatar' ? 'שיעור האווטאר' : 'שיעור מי אני')}.
          </p>
          {lessonLink && (
            <Link className="btn btn--sm btn--ghost" to={lessonLink}>
              <Icon name="edit" size={14} />
              למלא את דף העבודה
            </Link>
          )}
        </div>
      ) : (
        <div className="stu-src__list">
          {filled.map((c) => (
            <div key={c.key} className={`stu-src__cat${isMapped(group, c.key) ? ' is-mapped' : ''}`}>
              <h5>{c.label}</h5>
              {entries
                .filter((e) => e.category === c.key)
                .map((e) => {
                  const pick = { group, category: c.key, text: e.text }
                  const on = picks.some((p) => samePick(p, pick))
                  return (
                    <button key={e.id} type="button" className={`stu-src__item${on ? ' is-on' : ''}`} aria-pressed={on} onClick={() => toggle(pick)} title={`מתוך: ${e.from}`}>
                      <Icon name={on ? 'check' : 'plus'} size={13} />
                      <span>{e.text}</span>
                    </button>
                  )
                })}
            </div>
          ))}
          {missing.length > 0 && (
            <p className="stu-src__missing">
              עוד ריק: {missing.map((c) => c.label).join(', ')}.{' '}
              {lessonLink && (
                <Link to={lessonLink} className="stu-link">
                  להשלים בדף העבודה
                </Link>
              )}
            </p>
          )}
        </div>
      )}

      {files.map((f) => (
        <details key={f.taskId} className="stu-src__file">
          <summary>מתוך הקובץ שהגשתם: {f.from}</summary>
          <p>{f.text}</p>
        </details>
      ))}
    </div>
  )
}
