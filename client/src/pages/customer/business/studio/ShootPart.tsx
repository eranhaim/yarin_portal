import type { Ref } from 'react'
import { Icon } from '../../../../components/Icon'
import { LearnNote } from '../../../../components/performance/LearnNote'
import { ofKind, PREP_ITEMS } from '../../../../lib/studio'
import type { MethodItem, PrepKey, ScriptMode } from '../../../../lib/types'
import type { Draft, SetDraft } from './card'
import { DayField } from './parts'
import { MethodPick } from './StructurePart'

// Stage 3 of the card: getting ready to film. The day, the visual concept, how to hold the text, and a short checklist.

type Props = {
  draft: Draft
  set: SetDraft
  today: string
  errors: Record<string, string>
  shootRef: Ref<HTMLInputElement>
  /** The team's method library (the visual concepts); empty while it loads. */
  library: MethodItem[]
}

const MODES: { value: Exclude<ScriptMode, ''>; label: string; text: string }[] = [
  { value: 'points', label: 'נקודות כלליות', text: 'זוכרים 3-4 נקודות ומדברים חופשי. יוצא טבעי, ואפשר לטעות ולהמשיך.' },
  { value: 'verbatim', label: 'תסריט מילה במילה', text: 'קוראים או משננים משפט אחרי משפט. מדויק וקצר, אבל צריך תרגול כדי שלא יישמע מוקרא.' },
]

export function ShootPart({ draft, set, today, errors, shootRef, library }: Props) {
  const togglePrep = (key: PrepKey) => set('prep', draft.prep.includes(key) ? draft.prep.filter((k) => k !== key) : [...draft.prep, key])
  return (
    <div className="stu-stack">
      {draft.stage !== 'published' && (
        <DayField id="cnt-shoot" label="יום צילום" value={draft.shootOn} onChange={(day) => set('shootOn', day)} today={today} inputRef={shootRef} error={errors.shootOn} />
      )}

      <MethodPick label="קונספט ויזואלי" items={ofKind(library, 'visualConcept')} value={draft.visualId} onChange={(id) => set('visualId', id)} showTags />
      <LearnNote dims={['visual']} chosen={{ visual: draft.visualId }} own />

      <fieldset className="stu-box">
        <legend className="field__label">איך מחזיקים את הטקסט</legend>
        <div className="stu-modes">
          {MODES.map((m) => (
            <label key={m.value} className={`stu-mode${draft.scriptMode === m.value ? ' is-on' : ''}`}>
              <input type="radio" name="stu-mode" checked={draft.scriptMode === m.value} onChange={() => set('scriptMode', m.value)} />
              <b>{m.label}</b>
              <span>{m.text}</span>
            </label>
          ))}
        </div>
      </fieldset>

      <fieldset className="stu-box">
        <legend className="field__label">
          רגע לפני שמצלמים <small>({draft.prep.length}/{PREP_ITEMS.length})</small>
        </legend>
        <ul className="stu-checks">
          {PREP_ITEMS.map((p) => (
            <li key={p.key}>
              <label className={draft.prep.includes(p.key) ? 'is-on' : ''}>
                <input type="checkbox" checked={draft.prep.includes(p.key)} onChange={() => togglePrep(p.key)} />
                <Icon name={draft.prep.includes(p.key) ? 'check' : 'clock'} size={14} />
                {p.label}
              </label>
            </li>
          ))}
        </ul>
      </fieldset>
    </div>
  )
}
