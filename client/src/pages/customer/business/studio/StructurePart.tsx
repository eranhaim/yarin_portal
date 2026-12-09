import { useState } from 'react'
import { AutoTextarea } from '../../../../components/AutoTextarea'
import { Icon } from '../../../../components/Icon'
import { byId, GEAR_LABEL, ofKind } from '../../../../lib/studio'
import type { ContentPart, MethodItem } from '../../../../lib/types'
import type { Draft, SetDraft } from './card'

// Yarin's items 8, 11 and 12 on the content card: the kind of video, the writing template and the visual concept,
// each with the team's description and the example videos. A template turns into its questions on the card: the
// answers stay with the item, and one button puts them into the script (or the script assistant uses them).

/** The server's limits for a card's parts (models/Content.ts). */
const MAX_PARTS = 12
const SCRIPT_MAX = 6000
/** The storytelling templates are lesson 06; the other templates are formats. */
const STORY_LESSON = '06'

const isLink = (text: string) => /^https?:\/\/\S+$/i.test(text.trim())

/** The example videos of an item (the team keeps them as links in its examples). */
export function ExampleLinks({ item }: { item: MethodItem }) {
  const links = item.examples.map((e) => e.trim()).filter(isLink)
  if (!links.length) return null
  return (
    <span className="stu-ex">
      {links.map((url, i) => (
        <a key={url} href={url} target="_blank" rel="noopener noreferrer" className="stu-ex__link">
          <Icon name="play" size={12} />
          {links.length > 1 ? `דוגמה ${i + 1}` : 'צפייה בדוגמה'}
        </a>
      ))}
    </span>
  )
}

/** A row of chips to pick one item (a second tap on the picked one clears it), and what the picked one is. */
export function MethodPick({ label, items, value, onChange, showTags }: { label: string; items: MethodItem[]; value: string | null; onChange: (id: string | null) => void; showTags?: boolean }) {
  const picked = items.find((m) => m.id === value) ?? null
  if (!items.length) return null
  return (
    <div className="field">
      <span className="field__label">{label}</span>
      <div className="stu-chips" role="group" aria-label={label}>
        {items.map((m) => (
          <button key={m.id} type="button" className={`stu-chip${m.id === value ? ' is-on' : ''}`} aria-pressed={m.id === value} onClick={() => onChange(m.id === value ? null : m.id)}>
            {m.title}
          </button>
        ))}
      </div>
      {picked && (
        <div className="stu-pick">
          {picked.summary && <p>{picked.summary}</p>}
          {showTags && picked.tags.length > 0 && <p className="stu-pick__tags">צריך: {picked.tags.map((t) => GEAR_LABEL[t]).join(', ')}</p>}
          <ExampleLinks item={picked} />
        </div>
      )}
    </div>
  )
}

const partsOf = (item: MethodItem): ContentPart[] => item.steps.slice(0, MAX_PARTS).map((s) => ({ title: s.title.slice(0, 120), question: s.text.slice(0, 1500), text: '' }))

type Props = { draft: Draft; set: SetDraft; library: MethodItem[]; errors: Record<string, string> }

export function StructurePart({ draft, set, library, errors }: Props) {
  /** A template that waits for "replace" (the answers on the card would go); undefined = none. */
  const [pending, setPending] = useState<string | null | undefined>(undefined)
  const [note, setNote] = useState('')
  const templates = ofKind(library, 'writingTemplate')
  const stories = templates.filter((t) => t.lesson === STORY_LESSON)
  const formats = templates.filter((t) => t.lesson !== STORY_LESSON)
  const template = byId(library, draft.templateId)
  const written = draft.parts.some((p) => p.text.trim())
  const answers = draft.parts.map((p) => p.text.trim()).filter(Boolean)

  function apply(id: string | null) {
    const item = byId(library, id)
    set('templateId', item ? item.id : null)
    set('parts', item ? partsOf(item) : [])
    setPending(undefined)
    setNote('')
  }

  function choose(id: string | null) {
    if (id === draft.templateId) return
    if (written) setPending(id)
    else apply(id)
  }

  function answer(i: number, text: string) {
    set(
      'parts',
      draft.parts.map((p, j) => (j === i ? { ...p, text } : p)),
    )
    setNote('')
  }

  function toScript() {
    const add = answers.join('\n\n')
    const script = draft.script.trim() ? `${draft.script.trimEnd()}\n\n${add}` : add
    if (script.length > SCRIPT_MAX) {
      setNote('התסריט יהיה ארוך מדי. קצרו את התשובות או את התסריט, ונסו שוב.')
      return
    }
    set('script', script)
    setNote(draft.script.trim() ? 'התשובות נוספו בסוף התסריט, למטה. עכשיו מחברים אותן לטקסט אחד שזורם.' : 'התשובות הועתקו לתסריט, למטה. עכשיו מחברים אותן לטקסט אחד שזורם.')
  }

  if (!templates.length && !ofKind(library, 'videoType').length) return null

  return (
    <fieldset className="stu-box stu-structure">
      <legend className="field__label">המבנה של הסרטון</legend>

      <MethodPick label="סוג הסרטון" items={ofKind(library, 'videoType')} value={draft.videoTypeId} onChange={(id) => set('videoTypeId', id)} />

      {templates.length > 0 && (
        <div className="field">
          <label className="field__label" htmlFor="stu-template">
            תבנית כתיבה <small>(שאלות שעוזרות לבנות את הסיפור)</small>
          </label>
          <select id="stu-template" className="select" value={draft.templateId ?? ''} onChange={(e) => choose(e.target.value || null)}>
            <option value="">בלי תבנית</option>
            {stories.length > 0 && (
              <optgroup label="תבניות סטוריטלינג (שיעור 6)">
                {stories.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.title}
                  </option>
                ))}
              </optgroup>
            )}
            {formats.length > 0 && (
              <optgroup label="מבנים לתסריט">
                {formats.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.title}
                  </option>
                ))}
              </optgroup>
            )}
          </select>
          {draft.templateId && !template && <span className="field__hint">התבנית הזאת כבר לא בספרייה. התשובות שכתבתם נשארו כאן.</span>}
        </div>
      )}

      {pending !== undefined && (
        <div className="stu-confirm" role="alert">
          <span>{pending ? 'בתבנית החדשה יש שאלות אחרות.' : 'בלי תבנית, השאלות יורדות מהכרטיס.'} התשובות שכתבתם כאן יימחקו (מה שכבר בתסריט נשאר).</span>
          <span className="stu-confirm__btns">
            <button type="button" className="btn btn--sm btn--primary" onClick={() => apply(pending)}>
              להחליף
            </button>
            <button type="button" className="btn btn--sm btn--ghost" onClick={() => setPending(undefined)}>
              להשאיר את התשובות
            </button>
          </span>
        </div>
      )}

      {template && (
        <div className="stu-pick">
          {template.summary && <p>{template.summary}</p>}
          <ExampleLinks item={template} />
          {template.body && (
            <details className="stu-pick__more">
              <summary>איך עובדים עם התבנית</summary>
              <p>{template.body}</p>
            </details>
          )}
        </div>
      )}

      {draft.parts.length > 0 && (
        <>
          <ol className="stu-parts">
            {draft.parts.map((p, i) => (
              <li key={i} className="field stu-part">
                <label className="field__label" htmlFor={`stu-part-${i}`}>
                  {p.title}
                </label>
                {p.question && (
                  <span className="field__hint stu-part__q" id={`stu-part-q-${i}`}>
                    {p.question}
                  </span>
                )}
                <AutoTextarea
                  id={`stu-part-${i}`}
                  aria-describedby={p.question ? `stu-part-q-${i}` : undefined}
                  rows={2}
                  maxLength={2000}
                  value={p.text}
                  placeholder="התשובה שלכם, במילים שלכם"
                  onChange={(e) => answer(i, e.target.value)}
                />
                {errors[`parts.${i}.text`] && <span className="field__error">{errors[`parts.${i}.text`]}</span>}
              </li>
            ))}
          </ol>
          <div className="stu-parts__foot">
            <button type="button" className="btn btn--sm btn--ghost-light" disabled={!answers.length} onClick={toScript}>
              <Icon name="copy" size={14} />
              העתקה לתסריט
            </button>
            <span className="field__hint">{note || 'או ״כתבו טיוטה״ בעוזר שלמטה: הוא כותב תסריט מהתשובות.'}</span>
          </div>
        </>
      )}
    </fieldset>
  )
}
