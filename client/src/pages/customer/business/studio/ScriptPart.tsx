import { useState, type Ref } from 'react'
import { Icon } from '../../../../components/Icon'
import { LongText } from '../../../../components/LongText'
import { errorMessage } from '../../../../lib/api'
import type { ContentHook, StudioData } from '../../../../lib/types'
import { spokenSeconds, wordCount, type Draft, type SetDraft } from './card'
import { ScriptAi } from './ScriptAi'
import { SourcesPanel } from './SourcesPanel'
import { StructurePart } from './StructurePart'

// Stage 2 of the card: the kind of video and the writing template (with its questions), the hook, the script and the call to action, with the customer's sources beside the script
// (a side panel on a computer, a folding block on a phone) and the script assistant under it.

type Props = {
  draft: Draft
  set: SetDraft
  errors: Record<string, string>
  hooks: ContentHook[]
  onSaveHook: (text: string) => Promise<unknown>
  scriptRef: Ref<HTMLTextAreaElement>
  studio: StudioData | null
  studioError: string | null
  phone: boolean
}

export function ScriptPart({ draft, set, errors, hooks, onSaveHook, scriptRef, studio, studioError, phone }: Props) {
  const [hookSaved, setHookSaved] = useState(false)
  const [hookError, setHookError] = useState('')
  const hookText = draft.hook.trim()
  const hookInBank = hookText !== '' && hooks.some((h) => h.text === hookText)
  const words = wordCount(draft.script)

  async function saveHook() {
    try {
      await onSaveHook(hookText)
      setHookSaved(true)
    } catch (err) {
      setHookError(errorMessage(err))
    }
  }

  const sources = <SourcesPanel studio={studio} studioError={studioError} picks={draft.picks} onPicks={(picks) => set('picks', picks)} />

  return (
    <div className="stu-script">
      <div className="stu-stack stu-script__main">
        <StructurePart draft={draft} set={set} library={studio?.library ?? []} errors={errors} />

        <div className="field">
          <label className="field__label" htmlFor="cnt-hook">
            הוק <small>(המשפט הראשון, שעוצר את הגלילה)</small>
          </label>
          <div className="cnt-dialog__hook">
            <input
              id="cnt-hook"
              className="input"
              list="cnt-hook-bank"
              value={draft.hook}
              maxLength={300}
              placeholder={hooks.length ? 'כתבו, או בחרו מההוקים השמורים' : 'למשל: אם אתם עושים את זה, אתם מפסידים לקוחות'}
              onChange={(e) => {
                set('hook', e.target.value)
                setHookSaved(false)
                setHookError('')
              }}
            />
            {hookText !== '' && hookText.length <= 200 && (
              <button type="button" className="crm-quick-days__btn cnt-dialog__bank" onClick={saveHook} disabled={hookInBank}>
                <Icon name={hookInBank ? 'check' : 'star'} size={13} />
                {hookInBank ? (hookSaved ? 'נשמר במועדפים' : 'במועדפים') : 'למועדפים'}
              </button>
            )}
          </div>
          <datalist id="cnt-hook-bank">
            {hooks.map((h) => (
              <option key={h.id} value={h.text} />
            ))}
          </datalist>
          {(errors.hook || hookError) && <span className="field__error">{errors.hook || hookError}</span>}
        </div>

        {phone && (
          <details className="stu-fold">
            <summary>
              <Icon name="layers" size={15} />
              המקורות שלי {draft.picks.length > 0 && <span className="stu-src__count is-on">{draft.picks.length} נבחרו</span>}
            </summary>
            {sources}
          </details>
        )}

        <div className="field">
          <span className="field__label">תסריט</span>
          <LongText
            ref={scriptRef}
            label="תסריט"
            rows={7}
            value={draft.script}
            maxLength={6000}
            onChange={(text) => set('script', text)}
            placeholder={'פתיחה: ההוק\nהערך: מה הם לומדים או מרגישים\nסיום: מה הם עושים עכשיו'}
          />
          {errors.script ? (
            <span className="field__error">{errors.script}</span>
          ) : (
            <span className="field__hint">{words ? `${words} מילים, בערך ${spokenSeconds(draft.script)} שניות מול המצלמה.` : 'אפשר גם נקודות קצרות. המטרה: לדעת מה אומרים מול המצלמה.'}</span>
          )}
        </div>

        <label className="field">
          <span className="field__label">
            קריאה לפעולה <small>(מה הצופים עושים בסוף)</small>
          </span>
          <input className="input" value={draft.cta} maxLength={300} placeholder="למשל: כתבו לי ״מדריך״ בתגובות" onChange={(e) => set('cta', e.target.value)} />
          {errors.cta && <span className="field__error">{errors.cta}</span>}
        </label>

        <ScriptAi draft={draft} set={set} studio={studio} />
      </div>
      {!phone && <aside className="stu-script__side">{sources}</aside>}
    </div>
  )
}
