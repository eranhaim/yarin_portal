import { useEffect, useId, useMemo, useRef, useState, type Ref } from 'react'
import { HelpTip } from '../../../../components/HelpTip'
import { Icon } from '../../../../components/Icon'
import { LongText } from '../../../../components/LongText'
import { LearnNote } from '../../../../components/performance/LearnNote'
import { errorMessage } from '../../../../lib/api'
import { byId } from '../../../../lib/studio'
import type { ContentHook, HookMeta, StudioData } from '../../../../lib/types'
import { spokenSeconds, wordCount, type Draft, type SetDraft } from './card'
import { CtaPick } from './CtaPick'
import { HookWarehouse } from './HookWarehouse'
import { blanks, norm, type HookContext } from './warehouse'
import { ScriptAi } from './ScriptAi'
import { useScriptFlow } from './scriptFlow'
import { ScriptVersions } from './ScriptVersions'
import { useScriptView, type Spoken } from './scriptText'
import { ScriptPoints, ScriptToolbar, ScriptViewTabs } from './ScriptViews'
import { ShootView, type ShootMode } from './ShootView'
import { SourcesPanel } from './SourcesPanel'
import { StructurePart } from './StructurePart'

// Stage 2 of the card: the kind of video and the writing template (with its questions), the hook, the script and the call to action, with the customer's sources beside the script
// (a side panel on a computer, a folding block on a phone) and the script assistant under it.
// Three views of the same text (ScriptViews.tsx): "שאלות" (all of the above), "תסריט מלא" (the text without the template's
// questions) and "נקודות לצילום" (a short list, read only), with a full-screen shooting screen (ShootView.tsx).

type Props = {
  draft: Draft
  set: SetDraft
  errors: Record<string, string>
  hooks: ContentHook[]
  /** The hooks of the customer's other cards (the warehouse's "שכתבתי בעצמי"). */
  pastHooks?: string[]
  onSaveHook: (text: string, meta?: HookMeta) => Promise<unknown>
  scriptRef: Ref<HTMLTextAreaElement>
  /** The card's id (null for a new card): the versions of the script are kept on it. */
  itemId?: string | null
  studio: StudioData | null
  studioError: string | null
  phone: boolean
  /** "מעבר לשלב הצילום", from the script check. */
  onShoot?: () => void
}

export function ScriptPart({ draft, set, errors, hooks, pastHooks = [], onSaveHook, scriptRef, itemId = null, studio, studioError, phone, onShoot }: Props) {
  const flow = useScriptFlow(draft, set, itemId)
  const [view, setView] = useScriptView(itemId)
  const [shoot, setShoot] = useState<ShootMode | null>(null)
  const panelId = useId()
  const [hookSaved, setHookSaved] = useState(false)
  const [hookError, setHookError] = useState('')
  const [warehouse, setWarehouse] = useState(false)
  const hookRef = useRef<HTMLInputElement>(null)
  // After an insert from the warehouse: the cursor goes to the first blank once the drawer is closed.
  const selectBlank = useRef(false)
  const hookText = draft.hook.trim()
  const hookInBank = hookText !== '' && hooks.some((h) => h.text === hookText)
  const hookBlanks = blanks(draft.hook)
  const words = wordCount(draft.script)
  const library = studio?.library ?? null
  const hookTemplate = byId(library ?? [], draft.hookTemplateId)

  const context: HookContext = useMemo(
    () => ({
      title: draft.title,
      concept: draft.concept,
      goal: draft.goal,
      videoType: byId(library ?? [], draft.videoTypeId),
      template: byId(library ?? [], draft.templateId),
      extra: [draft.source.label, ...draft.parts.map((p) => p.text)],
      picks: draft.picks,
    }),
    [draft.title, draft.concept, draft.goal, draft.videoTypeId, draft.templateId, draft.source.label, draft.parts, draft.picks, library],
  )
  const written = useMemo(() => pastHooks.filter((h) => norm(h) !== norm(draft.hook)), [pastHooks, draft.hook])
  const spoken: Spoken = { hook: draft.hook, script: draft.script, cta: draft.cta, parts: draft.parts }

  // A proposal of the assistant is reviewed part by part under the questions, so a new one brings that view back.
  useEffect(() => {
    if (flow.proposal) setView('questions')
  }, [flow.proposal, setView])

  useEffect(() => {
    if (warehouse || !selectBlank.current) return
    selectBlank.current = false
    const input = hookRef.current
    if (!input) return
    input.focus()
    const first = blanks(input.value)[0]
    if (first) input.setSelectionRange(first.start, first.end)
  }, [warehouse])

  async function saveHook() {
    try {
      // The template as it is counts as the library's; once the blanks are filled, the words are the customer's.
      const asIs = hookTemplate !== null && norm(hookText) === norm(hookTemplate.title)
      await onSaveHook(hookText, { origin: asIs ? 'library' : 'own', templateId: hookTemplate?.id ?? null })
      setHookSaved(true)
    } catch (err) {
      setHookError(errorMessage(err))
    }
  }

  function selectRange(start: number, end: number) {
    const input = hookRef.current
    if (!input) return
    input.focus()
    input.setSelectionRange(start, end)
  }

  const sources = <SourcesPanel studio={studio} studioError={studioError} picks={draft.picks} onPicks={(picks) => set('picks', picks)} />

  return (
    <div className={`stu-script sv sv--${view}`}>
      <ScriptViewTabs view={view} onView={setView} spoken={spoken} panelId={panelId} />
      {view === 'points' && (
        <div className="sv__panel" role="tabpanel" id={panelId} aria-labelledby={`${panelId}-tab-points`}>
          <ScriptPoints spoken={spoken} onShoot={() => setShoot('points')} onEdit={() => setView('script')} />
        </div>
      )}
      {shoot && <ShootView spoken={spoken} mode={shoot} onClose={() => setShoot(null)} />}
      {/* The writing column stays mounted in the points view (hidden), so nothing in it loses its state. */}
      <div className="stu-stack stu-script__main" role={view === 'points' ? undefined : 'tabpanel'} id={view === 'points' ? undefined : panelId} aria-labelledby={`${panelId}-tab-${view}`} hidden={view === 'points'}>
        {view === 'questions' ? (
          <StructurePart draft={draft} set={set} library={studio?.library ?? []} errors={errors} flow={flow} />
        ) : (
          <ScriptToolbar spoken={spoken} onShoot={() => setShoot('script')} />
        )}
        {view === 'questions' && <LearnNote dims={['videoType', 'template', 'hookFamily']} nth={1} chosen={{ videoType: draft.videoTypeId, template: draft.templateId, hookFamily: hookTemplate?.parentId ?? null }} />}

        <div className="field">
          <label className="field__label" htmlFor="cnt-hook">
            הוק <small>(המשפט הראשון, שעוצר את הגלילה)</small><HelpTip label="הוק">המשפט הראשון שאומרים, והוא מחליט אם יגללו הלאה. ב״מחסן ההוקים״ יש תבניות לפי סגנון: בוחרים אחת וממלאים את החסר במילים שלכם.</HelpTip>
          </label>
          <div className="cnt-dialog__hook">
            <input
              ref={hookRef}
              id="cnt-hook"
              className="input"
              list="cnt-hook-bank"
              value={draft.hook}
              maxLength={300}
              placeholder={hooks.length ? 'כתבו, או בחרו מההוקים השמורים' : 'למשל: אם אתם עושים את זה, אתם מפסידים לקוחות'}
              aria-describedby={hookBlanks.length ? 'cnt-hook-fill' : undefined}
              onChange={(e) => {
                set('hook', e.target.value)
                if (!e.target.value.trim() && draft.hookTemplateId) set('hookTemplateId', null)
                setHookSaved(false)
                setHookError('')
              }}
            />
            <button type="button" className="crm-chip-btn hw-open" onClick={() => setWarehouse(true)} aria-haspopup="dialog">
              <Icon name="sparkles" size={14} />
              מחסן ההוקים
            </button>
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
          {hookBlanks.length > 0 && (
            <div className="hw-fill" id="cnt-hook-fill">
              <span>להשלים במילים שלכם:</span>
              {hookBlanks.map((b) => (
                <button key={b.start} type="button" onClick={() => selectRange(b.start, b.end)} title="סימון בשדה, כדי לכתוב במקום">
                  {b.label || '...'}
                </button>
              ))}
            </div>
          )}
          {(errors.hook || hookError) && <span className="field__error">{errors.hook || hookError}</span>}
        </div>

        {warehouse && (
          <HookWarehouse
            onClose={() => setWarehouse(false)}
            library={library}
            libraryError={studioError}
            hooks={hooks}
            written={written}
            context={context}
            current={draft.hook}
            onInsert={({ text, templateId }) => {
              set('hook', text)
              set('hookTemplateId', templateId)
              setHookSaved(false)
              setHookError('')
              selectBlank.current = true
              setWarehouse(false)
            }}
            onSave={(text, meta) => onSaveHook(text, meta)}
            ai={studio?.ai ?? null}
            card={{ title: draft.title, script: draft.script, videoTypeId: draft.videoTypeId, picks: draft.picks }}
          />
        )}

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
          <span className="field__label">תסריט<HelpTip label="תסריט">כל מה שאומרים מול המצלמה, לפי הסדר. אפשר מילה במילה או נקודות קצרות. ״גרסאות״ שומר את השלבים, ו״פתיחה בחלון גדול״ נוחה לקריאה.</HelpTip></span>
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
          <ScriptVersions flow={flow} />
        </div>

        <div className="field">
          <span className="field__label">
            <label htmlFor="cnt-cta">
              קריאה לפעולה <small>(מה הצופים עושים בסוף)</small>
            </label>
            <HelpTip label="קריאה לפעולה">משפט אחד שאומר לצופים מה לעשות עכשיו: לכתוב מילה בתגובות, לשלוח הודעה או לשמור את הסרטון. אחת, וברורה.</HelpTip>
          </span>
          <input id="cnt-cta" className="input" value={draft.cta} maxLength={300} placeholder="למשל: כתבו לי ״מדריך״ בתגובות" onChange={(e) => set('cta', e.target.value)} />
          {errors.cta && <span className="field__error">{errors.cta}</span>}
          <CtaPick draft={draft} set={set} ai={studio ? studio.ai.works : null} />
        </div>

        <ScriptAi draft={draft} set={set} studio={studio} flow={flow} onShoot={onShoot} />
      </div>
      {!phone && view !== 'points' && <aside className="stu-script__side">{sources}</aside>}
    </div>
  )
}
