import { useId, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { Icon } from '../../../../components/Icon'
import { groupTemplates, ideaKey, templateCategory, templatePurpose } from '../../../../lib/studio'
import type { MethodItem } from '../../../../lib/types'

// The writing template picker of the content card: the templates in their categories (the team sets them in the
// admin), each with what it is for, a search when the list is long, and a filter by category. It opens in place
// (no floating layer), so it works the same with a finger, a mouse and the keyboard: the arrows move between the
// templates, Escape closes and returns to the button.

/** From this many templates on, the picker has a search box. */
const SEARCH_FROM = 8

const searchText = (item: MethodItem) => ideaKey([item.title, item.summary, templateCategory(item), ...item.steps.map((s) => s.title)].join(' '))

type Props = {
  templates: MethodItem[]
  value: string | null
  /** The templates that have answers waiting on this card (they come back when picked). */
  saved: Set<string>
  onChange: (id: string | null) => void
}

export function TemplatePicker({ templates, value, saved, onChange }: Props) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState('')
  const trigger = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const id = useId()

  const groups = useMemo(() => groupTemplates(templates), [templates])
  const picked = templates.find((t) => t.id === value) ?? null
  const q = ideaKey(query)
  const shown = groups
    .filter((g) => !category || g.name === category)
    .map((g) => ({ ...g, items: q ? g.items.filter((t) => searchText(t).includes(q)) : g.items }))
    .filter((g) => g.items.length)
  const found = shown.reduce((n, g) => n + g.items.length, 0)

  function close(focus = true) {
    setOpen(false)
    setQuery('')
    if (focus) trigger.current?.focus()
  }

  function pick(next: string | null) {
    onChange(next)
    close()
  }

  /** The arrows move between the options; Escape closes. */
  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key === 'Escape') {
      e.preventDefault()
      close()
      return
    }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp' && e.key !== 'Home' && e.key !== 'End') return
    const options = [...(panel.current?.querySelectorAll<HTMLButtonElement>('[data-tp-option]') ?? [])]
    if (!options.length) return
    e.preventDefault()
    const at = options.indexOf(document.activeElement as HTMLButtonElement)
    const next =
      e.key === 'Home' ? 0 : e.key === 'End' ? options.length - 1 : e.key === 'ArrowDown' ? (at + 1) % options.length : at <= 0 ? options.length - 1 : at - 1
    options[next]?.focus()
  }

  return (
    <div className="field stu-tp">
      <span className="field__label" id={`${id}-label`}>
        תבנית כתיבה <small>(שאלות שעוזרות לבנות את הסיפור)</small>
      </span>
      <button
        ref={trigger}
        type="button"
        className={`stu-tp__trigger${open ? ' is-open' : ''}`}
        aria-expanded={open}
        aria-controls={`${id}-panel`}
        aria-labelledby={`${id}-label ${id}-now`}
        onClick={() => (open ? close(false) : setOpen(true))}
      >
        <Icon name="file" size={17} />
        <span className="stu-tp__now" id={`${id}-now`}>
          {picked ? (
            <>
              <b>{picked.title}</b>
              <small>{templateCategory(picked)}</small>
            </>
          ) : (
            <b>{value ? 'תבנית שכבר לא בספרייה' : 'בחירת תבנית'}</b>
          )}
        </span>
        <Icon name={open ? 'chevronUp' : 'chevronDown'} size={16} />
      </button>

      {open && (
        <div ref={panel} className="stu-tp__panel" id={`${id}-panel`} role="group" aria-labelledby={`${id}-label`} onKeyDown={onKeyDown}>
          {(templates.length >= SEARCH_FROM || groups.length > 1) && (
            <div className="stu-tp__tools">
              {templates.length >= SEARCH_FROM && (
                <label className="stu-tp__search">
                  <Icon name="search" size={15} />
                  <input
                    type="search"
                    className="input"
                    value={query}
                    placeholder="חיפוש: שם, נושא או שאלה"
                    aria-label="חיפוש תבנית"
                    autoFocus
                    onChange={(e) => setQuery(e.target.value)}
                  />
                </label>
              )}
              {groups.length > 1 && (
                <div className="stu-chips stu-tp__cats" role="group" aria-label="קטגוריה">
                  <button type="button" className={`stu-chip${category === '' ? ' is-on' : ''}`} aria-pressed={category === ''} onClick={() => setCategory('')}>
                    הכל <small>{templates.length}</small>
                  </button>
                  {groups.map((g) => (
                    <button key={g.name} type="button" className={`stu-chip${category === g.name ? ' is-on' : ''}`} aria-pressed={category === g.name} onClick={() => setCategory(category === g.name ? '' : g.name)}>
                      {g.name} <small>{g.items.length}</small>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          <div className="stu-tp__list">
            {!q && !category && (
              <button type="button" data-tp-option className={`stu-tp__opt stu-tp__opt--none${value === null ? ' is-on' : ''}`} aria-pressed={value === null} onClick={() => pick(null)}>
                <b>בלי תבנית</b>
                <span>כותבים את התסריט חופשי, בלי שאלות מכוונות.</span>
              </button>
            )}
            {shown.map((g) => (
              <section key={g.name} className="stu-tp__group" aria-labelledby={`${id}-${ideaKey(g.name).replace(/\s+/g, '-')}`}>
                <h4 className="stu-tp__group-name" id={`${id}-${ideaKey(g.name).replace(/\s+/g, '-')}`}>
                  {g.name}
                </h4>
                {g.items.map((t) => {
                  const purpose = templatePurpose(t)
                  return (
                    <button key={t.id} type="button" data-tp-option className={`stu-tp__opt${t.id === value ? ' is-on' : ''}`} aria-pressed={t.id === value} onClick={() => pick(t.id)}>
                      <b>
                        {t.title}
                        {t.id === value && <Icon name="check" size={15} />}
                      </b>
                      {purpose && <span>{purpose}</span>}
                      {(t.note || saved.has(t.id)) && (
                        <span className="stu-tp__marks">
                          {saved.has(t.id) && <span className="stu-tp__mark">יש תשובות שמורות</span>}
                          {t.note && <span className="stu-tp__mark stu-tp__mark--note">{t.note}</span>}
                        </span>
                      )}
                    </button>
                  )
                })}
              </section>
            ))}
            {found === 0 && (
              <p className="stu-tp__empty" role="status">
                לא נמצאה תבנית. נסו מילה אחרת{category ? ', או בחרו ״הכל״' : ''}.
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
