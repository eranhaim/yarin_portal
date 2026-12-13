import { useState } from 'react'
import { AutoTextarea } from '../../../../components/AutoTextarea'
import { HelpTip } from '../../../../components/HelpTip'
import { Icon } from '../../../../components/Icon'
import { byId, GEAR_LABEL, ofKind } from '../../../../lib/studio'
import type { ContentPart, MethodItem } from '../../../../lib/types'
import type { Draft, SetDraft } from './card'
import { PartActions } from './PartActions'
import { PartHelp } from './PartHelp'
import { PartFix, ScriptProgress, StateBadge } from './PartStatus'
import { ScriptDiff } from './ScriptDiff'
import { partState, type ScriptFlow } from './scriptFlow'
import { TemplatePicker } from './TemplatePicker'

// Yarin's items 8, 11 and 12 on the content card: the kind of video, the writing template and the visual concept,
// each with the team's description and the example videos. A template turns into its questions on the card: the
// answers stay with the item, and one button puts them into the script (or the script assistant uses them).
// Switching template keeps the answers: the ones of the template that goes wait on the card (savedParts), and come
// back when the customer picks that template again.

/** The server's limits for a card's parts (models/Content.ts). */
const MAX_PARTS = 12
const MAX_SAVED_TEMPLATES = 8
const SCRIPT_MAX = 6000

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

/** The template's questions as they are now, with the answers that were saved for it (matched by the part's name).
 *  An answer whose part the team removed since stays at the end, so nothing that the customer wrote is lost. */
function restore(item: MethodItem, saved: ContentPart[]): ContentPart[] {
  const used = new Set<number>()
  const parts = partsOf(item).map((p) => {
    const i = saved.findIndex((s, j) => !used.has(j) && s.title === p.title)
    if (i < 0) return p
    used.add(i)
    return { ...p, text: saved[i]!.text }
  })
  return [...parts, ...saved.filter((s, j) => !used.has(j) && s.text.trim())].slice(0, MAX_PARTS)
}

const hasText = (parts: ContentPart[]) => parts.some((p) => p.text.trim())

type Props = { draft: Draft; set: SetDraft; library: MethodItem[]; errors: Record<string, string>; flow?: ScriptFlow }

export function StructurePart({ draft, set, library, errors, flow }: Props) {
  /** A template that waits for "replace" (the answers on the card would go); undefined = none. */
  const [pending, setPending] = useState<string | null | undefined>(undefined)
  const [note, setNote] = useState('')
  /** What happened to the answers on the last switch of template. */
  const [moved, setMoved] = useState('')
  const templates = ofKind(library, 'writingTemplate')
  const template = byId(library, draft.templateId)
  const written = hasText(draft.parts)
  const answers = draft.parts.map((p) => p.text.trim()).filter(Boolean)
  const saved = new Set(draft.savedParts.filter((s) => hasText(s.parts)).map((s) => s.templateId))

  function apply(id: string | null) {
    const item = byId(library, id)
    const back = item ? draft.savedParts.find((s) => s.templateId === item.id) : undefined
    // The answers of the template that goes wait on the card (newest first); the ones of the template that comes are used.
    const rest = draft.savedParts.filter((s) => s.templateId !== draft.templateId && s.templateId !== item?.id)
    const keep = draft.templateId && written ? [{ templateId: draft.templateId, parts: draft.parts }, ...rest] : rest
    set('templateId', item ? item.id : null)
    set('parts', item ? (back ? restore(item, back.parts) : partsOf(item)) : [])
    set('savedParts', keep.slice(0, MAX_SAVED_TEMPLATES))
    setPending(undefined)
    const from = template?.title ?? 'התבנית הקודמת'
    setNote('')
    setMoved(
      back && hasText(back.parts)
        ? 'התשובות שכתבתם בתבנית הזאת חזרו.'
        : draft.templateId && written
          ? `התשובות של „${from}” נשמרו בכרטיס. בוחרים בה שוב, והן חוזרות.`
          : '',
    )
  }

  function choose(id: string | null) {
    if (id === draft.templateId) return
    // Answers without a template have nowhere to wait (older cards): ask before they go.
    if (written && !draft.templateId) setPending(id)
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
      <legend className="field__label">המבנה של הסרטון<HelpTip label="סוג הסרטון והתבנית">סוג הסרטון אומר מה הסרטון עושה. התבנית נותנת שאלות קצרות לפי הסדר: עונים עליהן, ומהתשובות נבנה התסריט.</HelpTip></legend>

      <MethodPick label="סוג הסרטון" items={ofKind(library, 'videoType')} value={draft.videoTypeId} onChange={(id) => set('videoTypeId', id)} />

      {templates.length > 0 && (
        <>
          <TemplatePicker templates={templates} value={draft.templateId} saved={saved} onChange={choose} />
          {draft.templateId && !template && <span className="field__hint">התבנית הזאת כבר לא בספרייה. התשובות שכתבתם נשארו כאן.</span>}
          <span className="field__hint stu-tp__moved" role="status">
            {moved}
          </span>
        </>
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

      {template?.note && (
        <p className="stu-tp__note" role="note">
          <Icon name="flag" size={16} />
          <span>{template.note}</span>
        </p>
      )}

      {template && (template.summary || template.body || template.examples.some(isLink)) && (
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
          {flow && <ScriptProgress parts={draft.parts} flow={flow} />}
          <ol className="stu-parts">
            {draft.parts.map((p, i) => (
              <li key={i} className="field stu-part">
                <div className="sf-part-head">
                  <label className="field__label" htmlFor={`stu-part-${i}`}>
                    {p.title}
                  </label>
                  {flow && <StateBadge state={partState(p, flow.flags[i])} />}
                </div>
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
                <PartHelp index={i} draft={draft} template={template} onAnswer={(text) => answer(i, text)} />
                {flow && <PartActions draft={draft} index={i} flow={flow} />}
                {flow && <PartFix draft={draft} index={i} flow={flow} />}
              </li>
            ))}
          </ol>
          <div className="stu-parts__foot">
            <button type="button" className="btn btn--sm btn--ghost-light" disabled={!answers.length} onClick={toScript}>
              <Icon name="copy" size={14} />
              העתקה לתסריט
            </button>
            <span className="field__hint">{note || 'או ״מלאו את השאלות״ בעוזר שלמטה: הוא מציע טקסט לכל חלק, ואתם מאשרים.'}</span>
          </div>
          {flow && <ScriptDiff draft={draft} flow={flow} />}
        </>
      )}
    </fieldset>
  )
}
