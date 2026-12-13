import { useRef, useState, type FormEvent } from 'react'
import { Icon } from '../../../components/Icon'
import { errorMessage } from '../../../lib/api'
import { loadStudio } from '../../../lib/studio'
import type { ContentHook, ContentItem, HookMeta, MethodItem } from '../../../lib/types'
import { HookWarehouse } from './studio/HookWarehouse'

// The hook bank: strong first lines, kept for the days without ideas. A hook can start a new idea in one click.

type Props = {
  hooks: ContentHook[]
  items: ContentItem[]
  /** The hooks written on the cards (the warehouse's "שכתבתי בעצמי"). */
  pastHooks: string[]
  max: number
  onAdd: (text: string, meta?: HookMeta) => Promise<unknown>
  onEdit: (hook: ContentHook, text: string) => Promise<void>
  onDelete: (hook: ContentHook) => Promise<void>
  /** A new idea that starts with this hook (and the library template it came from). */
  onUse: (text: string, templateId?: string | null) => void
  onToast: (text: string) => void
}

/** Openings that work in most businesses; a click puts one in the box, to finish in your own words. */
const STARTERS = [
  'הטעות שעולה ללקוחות שלי הכי הרבה כסף',
  '3 דברים שהייתי רוצה לדעת לפני ש',
  'אם אתם ',
  'מה שאף אחד לא מספר לכם על ',
  'ככה לקוחה שלי הגיעה ל',
]

const SEARCH_FROM = 8

export function ContentHooks({ hooks, items, pastHooks, max, onAdd, onEdit, onDelete, onUse, onToast }: Props) {
  const [warehouse, setWarehouse] = useState(false)
  const [library, setLibrary] = useState<MethodItem[] | null>(null)
  const [libraryError, setLibraryError] = useState<string | null>(null)
  const [text, setText] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [query, setQuery] = useState('')
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null)
  const [confirm, setConfirm] = useState<string | null>(null)
  const input = useRef<HTMLInputElement>(null)

  async function add(e: FormEvent) {
    e.preventDefault()
    const value = text.trim()
    if (!value) {
      setError('כתבו את ההוק')
      input.current?.focus()
      return
    }
    setBusy(true)
    setError(null)
    try {
      await onAdd(value)
      setText('')
      input.current?.focus()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  function openWarehouse() {
    setWarehouse(true)
    if (library) return
    setLibraryError(null)
    loadStudio()
      .then((studio) => setLibrary(studio.library))
      .catch((err) => setLibraryError(errorMessage(err)))
  }

  async function saveEdit(hook: ContentHook) {
    if (!editing) return
    const value = editing.text.trim()
    if (!value || value === hook.text) {
      setEditing(null)
      return
    }
    try {
      await onEdit(hook, value)
      setEditing(null)
    } catch (err) {
      onToast(errorMessage(err))
    }
  }

  async function remove(hook: ContentHook) {
    if (confirm !== hook.id) {
      setConfirm(hook.id)
      return
    }
    try {
      await onDelete(hook)
    } catch (err) {
      onToast(errorMessage(err))
    }
    setConfirm(null)
  }

  async function copy(hook: ContentHook) {
    try {
      await navigator.clipboard.writeText(hook.text)
      onToast('ההוק הועתק')
    } catch {
      onToast('לא הצלחנו להעתיק. סמנו את הטקסט והעתיקו ידנית.')
    }
  }

  const q = query.trim().toLowerCase()
  const shown = q ? hooks.filter((h) => h.text.toLowerCase().includes(q)) : hooks
  const used = (hook: ContentHook) => items.filter((i) => i.hook.trim() === hook.text).length

  return (
    <div className="cnt-hooks">
      <div className="cnt-hooks__warehouse">
        <span className="hw__badge" aria-hidden="true">
          <Icon name="sparkles" size={18} />
        </span>
        <div>
          <b>מחסן ההוקים</b>
          <p>תבניות פתיחה מהשיטה, לפי משפחה וסגנון: סקרנות, כאב, סמכות ועוד. בחרו אחת, והיא פותחת רעיון חדש.</p>
        </div>
        <button type="button" className="btn btn--sm btn--primary" onClick={openWarehouse} aria-haspopup="dialog">
          פתיחת המחסן
        </button>
      </div>

      {warehouse && (
        <HookWarehouse
          onClose={() => setWarehouse(false)}
          library={library}
          libraryError={libraryError}
          hooks={hooks}
          written={pastHooks}
          insertLabel="רעיון מההוק"
          onInsert={({ text, templateId }) => {
            setWarehouse(false)
            onUse(text, templateId)
          }}
          onSave={onAdd}
        />
      )}

      <form className="cnt-hooks__add" onSubmit={add} noValidate>
        <input
          ref={input}
          className="input"
          value={text}
          maxLength={200}
          placeholder="משפט פתיחה שעוצר את הגלילה"
          aria-label="הוק חדש"
          onChange={(e) => {
            setText(e.target.value)
            setError(null)
          }}
        />
        <button type="submit" className="btn btn--primary" disabled={busy || hooks.length >= max}>
          <Icon name="plus" size={16} />
          לבנק
        </button>
        {error && (
          <p className="field__error cnt-hooks__error" role="alert">
            {error}
          </p>
        )}
      </form>

      {hooks.length < 5 && (
        <div className="cnt-hooks__starters">
          <span>פתיחות שעובדות, להשלמה במילים שלכם:</span>
          {STARTERS.map((s) => (
            <button
              key={s}
              type="button"
              className="crm-quick-days__btn"
              onClick={() => {
                setText(s)
                input.current?.focus()
              }}
            >
              {s.trim()}…
            </button>
          ))}
        </div>
      )}

      {hooks.length >= SEARCH_FROM && (
        <label className="crm-search cnt-hooks__search">
          <Icon name="search" size={17} />
          <input type="search" className="input" placeholder="חיפוש בבנק" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="חיפוש הוקים" />
        </label>
      )}

      {hooks.length === 0 ? (
        <div className="crm-empty">
          <Icon name="sparkles" size={28} />
          <b>הבנק עוד ריק</b>
          <p>ראיתם פתיחה טובה אצל מישהו? עלה לכם משפט באמצע היום? שמרו אותו כאן, ותשתמשו בו ביום שאין רעיונות.</p>
        </div>
      ) : shown.length === 0 ? (
        <p className="crm-nothing">אין הוקים שמתאימים לחיפוש.</p>
      ) : (
        <ul className="cnt-hooks__list">
          {shown.map((hook) => {
            const n = used(hook)
            return (
              <li key={hook.id} className="cnt-hook">
                {editing?.id === hook.id ? (
                  <form
                    className="cnt-hook__edit"
                    onSubmit={(e) => {
                      e.preventDefault()
                      void saveEdit(hook)
                    }}
                  >
                    <input
                      className="input"
                      value={editing.text}
                      maxLength={200}
                      autoFocus
                      aria-label="עריכת ההוק"
                      onChange={(e) => setEditing({ id: hook.id, text: e.target.value })}
                      onKeyDown={(e) => e.key === 'Escape' && setEditing(null)}
                    />
                    <button type="submit" className="btn btn--sm btn--primary">
                      שמירה
                    </button>
                    <button type="button" className="btn btn--sm btn--ghost-light" onClick={() => setEditing(null)}>
                      ביטול
                    </button>
                  </form>
                ) : (
                  <>
                    <p className="cnt-hook__text">
                      ״{hook.text}״
                      {n > 0 && <small>{n === 1 ? 'בשימוש בפוסט אחד' : `בשימוש ב־${n} פוסטים`}</small>}
                      {hook.origin === 'library' && <small>מהמחסן</small>}
                    </p>
                    <div className="cnt-hook__actions">
                      <button type="button" className="crm-chip-btn" onClick={() => onUse(hook.text)}>
                        <Icon name="bulb" size={14} />
                        רעיון מההוק
                      </button>
                      <button type="button" className="icon-btn" onClick={() => copy(hook)} aria-label="העתקת ההוק" title="העתקה">
                        <Icon name="copy" size={16} />
                      </button>
                      <button type="button" className="icon-btn" onClick={() => setEditing({ id: hook.id, text: hook.text })} aria-label="עריכת ההוק" title="עריכה">
                        <Icon name="edit" size={16} />
                      </button>
                      <button
                        type="button"
                        className={`icon-btn cnt-hook__delete${confirm === hook.id ? ' is-confirm' : ''}`}
                        onClick={() => remove(hook)}
                        onBlur={() => setConfirm((c) => (c === hook.id ? null : c))}
                        aria-label={confirm === hook.id ? 'לחצו שוב כדי למחוק' : 'מחיקת ההוק'}
                        title={confirm === hook.id ? 'לחצו שוב כדי למחוק' : 'מחיקה'}
                      >
                        <Icon name={confirm === hook.id ? 'check' : 'trash'} size={16} />
                      </button>
                    </div>
                  </>
                )}
              </li>
            )
          })}
        </ul>
      )}
      <p className="cnt-hooks__count">
        {hooks.length} הוקים בבנק{hooks.length >= max && ` · הגעתם למקסימום (${max}). מחקו ישנים כדי להוסיף.`}
      </p>
    </div>
  )
}
