import { useId } from 'react'
import { Icon } from '../../components/Icon'
import { SOURCE_OPTIONS } from '../../lib/studio'

// The team maps a question of a writing template to the kinds of the customer's material that answer it (stage 1,
// item 1). The customer's "suggest from my sources" then uses only those kinds. Nothing marked = all of them.

/** The server's limit (models/MethodItem.ts, METHOD_LIMITS.stepSources). */
const MAX_SOURCES = 20

type Props = { value: string[]; onChange: (keys: string[]) => void }

export function StepSources({ value, onChange }: Props) {
  const id = useId()
  const on = new Set(value)
  const summary = value.length ? `${value.length} סוגים` : 'הכל'

  function toggle(key: string) {
    if (on.has(key)) onChange(value.filter((k) => k !== key))
    else if (value.length < MAX_SOURCES) onChange([...value, key])
  }

  return (
    <details className="mth-src">
      <summary>
        <Icon name="layers" size={14} />
        מקורות לשאלה: <b>{summary}</b>
      </summary>
      <p className="field__hint" id={`${id}-hint`}>
        מה מהחומר של הלקוח עונה על השאלה הזאת. ״הציעו מהמקורות שלי״ ישתמש רק במה שמסומן. בלי סימון: בכל החומר.
      </p>
      {SOURCE_OPTIONS.map((g) => (
        <div key={g.group} className="mth-src__group" role="group" aria-label={g.label} aria-describedby={`${id}-hint`}>
          <span className="mth-src__label">{g.label}</span>
          <div className="mth-src__chips">
            {g.items.map((s) => (
              <button key={s.key} type="button" className={`mth-src__chip${on.has(s.key) ? ' is-on' : ''}`} aria-pressed={on.has(s.key)} onClick={() => toggle(s.key)}>
                {on.has(s.key) && <Icon name="check" size={12} />}
                {s.label}
              </button>
            ))}
          </div>
        </div>
      ))}
      {value.length > 0 && (
        <button type="button" className="btn btn--sm btn--ghost mth-src__clear" onClick={() => onChange([])}>
          לנקות (הכל)
        </button>
      )}
    </details>
  )
}
