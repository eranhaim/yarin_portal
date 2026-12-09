import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Icon } from '../../../components/Icon'
import { LongText } from '../../../components/LongText'
import { Modal } from '../../../components/Modal'
import { ApiError, errorMessage } from '../../../lib/api'
import { dayLabel, israelDay, parseAmount } from '../../../lib/business'
import {
  CONTENT_FORMAT_LABEL,
  CONTENT_FORMATS,
  CONTENT_PLATFORM_LABEL,
  CONTENT_PLATFORMS,
  CONTENT_STAGE_ICON,
  CONTENT_STAGE_LABEL,
  CONTENT_STAGES,
  CONTENT_STAT_LABEL,
  CONTENT_STATS,
  israelDayOf,
} from '../../../lib/content'
import type { ContentFormat, ContentHook, ContentItem, ContentPlatform, ContentStage, ContentStat } from '../../../lib/types'

// The full card of a piece of content: the idea, its stage, the hook, the script and the call to action, the shoot
// and publish days, and once it is out, the link and the numbers. It also adds a new item with all details.

export type ContentFields = {
  title: string
  stage: ContentStage
  format: ContentFormat
  platform: ContentPlatform
  hook: string
  script: string
  cta: string
  shootOn: string | null
  publishOn: string | null
  link: string
  stats: Partial<Record<ContentStat, number | null>>
  notes: string
}

/** The part of the card that gets the cursor when it opens. */
export type DialogFocus = 'script' | 'shoot' | 'publish' | 'stats'

type Draft = Omit<ContentFields, 'shootOn' | 'publishOn' | 'stats'> & { shootOn: string; publishOn: string; stats: Record<ContentStat, string> }

type Props = {
  /** The item to change; null adds a new one with the `preset` fields. */
  item: ContentItem | null
  preset?: Partial<ContentFields>
  focus?: DialogFocus
  today: string
  hooks: ContentHook[]
  onClose: () => void
  /** Sends the fields (only the changed ones for an item that exists). Throws an ApiError when the server says no. */
  onSave: (fields: Partial<ContentFields>) => Promise<void>
  onDelete: () => Promise<void>
  onSaveHook: (text: string) => Promise<unknown>
}

function draftOf(item: ContentItem | null, preset: Partial<ContentFields> = {}): Draft {
  const from = item ?? preset
  return {
    title: from.title ?? '',
    stage: from.stage ?? 'idea',
    format: from.format ?? 'reel',
    platform: from.platform ?? 'instagram',
    hook: from.hook ?? '',
    script: from.script ?? '',
    cta: from.cta ?? '',
    shootOn: from.shootOn ?? '',
    publishOn: from.publishOn ?? '',
    link: from.link ?? '',
    stats: Object.fromEntries(CONTENT_STATS.map((key) => [key, item?.stats[key] != null ? String(item.stats[key]) : ''])) as Record<ContentStat, string>,
    notes: from.notes ?? '',
  }
}

const QUICK_DAYS: { label: string; days: number }[] = [
  { label: 'היום', days: 0 },
  { label: 'מחר', days: 1 },
  { label: 'בעוד 3 ימים', days: 3 },
  { label: 'בשבוע הבא', days: 7 },
]

const LINK = /^https?:\/\/\S+$/i

export function ContentDialog({ item, preset, focus, today, hooks, onClose, onSave, onDelete, onSaveHook }: Props) {
  const [draft, setDraft] = useState<Draft>(() => draftOf(item, preset))
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [hookSaved, setHookSaved] = useState(false)

  const scriptRef = useRef<HTMLTextAreaElement>(null)
  const shootRef = useRef<HTMLInputElement>(null)
  const publishRef = useRef<HTMLInputElement>(null)
  const statsRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    // The dialog opens first (it focuses its first field); then the part that the button asked for gets the cursor.
    const target = { script: scriptRef, shoot: shootRef, publish: publishRef, stats: statsRef }[focus ?? 'script']
    if (!focus || !target.current) return
    target.current.focus({ preventScroll: true })
    target.current.scrollIntoView({ block: 'center' })
  }, [focus])

  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => {
    setDraft((d) => ({ ...d, [key]: value }))
    setErrors((e) => (e[key] ? { ...e, [key]: '' } : e))
  }
  const setStat = (key: ContentStat, value: string) => {
    setDraft((d) => ({ ...d, stats: { ...d.stats, [key]: value } }))
    setErrors((e) => (e[`stats.${key}`] ? { ...e, [`stats.${key}`]: '' } : e))
  }

  const published = draft.stage === 'published'
  const hasStats = CONTENT_STATS.some((key) => draft.stats[key] !== '')
  const hookText = draft.hook.trim()
  const hookInBank = hookText !== '' && hooks.some((h) => h.text === hookText)

  async function submit(e?: FormEvent) {
    e?.preventDefault()
    const found: Record<string, string> = {}
    if (!draft.title.trim()) found.title = 'מה הרעיון? משפט אחד מספיק'
    const stats = {} as Record<ContentStat, number | null>
    for (const key of CONTENT_STATS) {
      const value = parseAmount(draft.stats[key])
      if (value === undefined || (value !== null && (value < 0 || !Number.isInteger(value)))) found[`stats.${key}`] = 'מספר שלם'
      else stats[key] = value
    }
    const link = draft.link.trim()
    if (link && !LINK.test(link)) found.link = 'הדביקו קישור מלא, שמתחיל ב־https://'
    if (published && draft.publishOn > today) found.publishOn = 'היום הזה עוד לא הגיע. מתי זה פורסם?'
    if (Object.keys(found).length) {
      setErrors(found)
      return
    }
    const fields: ContentFields = {
      title: draft.title.trim(),
      stage: draft.stage,
      format: draft.format,
      platform: draft.platform,
      hook: hookText,
      script: draft.script.trim(),
      cta: draft.cta.trim(),
      shootOn: draft.shootOn || null,
      // A post that is out always has its day: today, unless another day is written.
      publishOn: published ? draft.publishOn || today : draft.publishOn || null,
      link,
      stats,
      notes: draft.notes.trim(),
    }
    let changes: Partial<ContentFields> = fields
    if (item) {
      // An item that exists sends only what changed.
      const { stats: _, ...rest } = fields
      changes = Object.fromEntries(Object.entries(rest).filter(([key, v]) => item[key as keyof ContentItem] !== v)) as Partial<ContentFields>
      const statChanges = Object.fromEntries(CONTENT_STATS.filter((key) => item.stats[key] !== stats[key]).map((key) => [key, stats[key]]))
      if (Object.keys(statChanges).length) changes.stats = statChanges
      if (Object.keys(changes).length === 0) {
        onClose()
        return
      }
    }
    setBusy(true)
    setError(null)
    try {
      await onSave(changes)
    } catch (err) {
      if (err instanceof ApiError && err.fields) setErrors(err.fields)
      setError(errorMessage(err))
      setBusy(false)
    }
  }

  async function remove() {
    if (!confirmDelete) {
      setConfirmDelete(true)
      return
    }
    setBusy(true)
    try {
      await onDelete()
    } catch (err) {
      setError(errorMessage(err))
      setBusy(false)
      setConfirmDelete(false)
    }
  }

  async function saveHook() {
    try {
      await onSaveHook(hookText)
      setHookSaved(true)
    } catch (err) {
      setErrors((e) => ({ ...e, hook: errorMessage(err) }))
    }
  }

  const fieldError = (key: string) =>
    errors[key] ? (
      <span className="field__error" id={`cnt-${key.replace('.', '-')}-error`}>
        {errors[key]}
      </span>
    ) : null

  const dayPicker = (key: 'shootOn' | 'publishOn', past: boolean) => (
    <div className="crm-quick-days">
      {past ? (
        <>
          <button type="button" className="crm-quick-days__btn" onClick={() => set(key, today)}>
            היום
          </button>
          <button type="button" className="crm-quick-days__btn" onClick={() => set(key, israelDay(-1))}>
            אתמול
          </button>
        </>
      ) : (
        QUICK_DAYS.map((q) => (
          <button key={q.days} type="button" className="crm-quick-days__btn" onClick={() => set(key, israelDay(q.days))}>
            {q.label}
          </button>
        ))
      )}
      {draft[key] && !past && (
        <button type="button" className="crm-quick-days__btn" onClick={() => set(key, '')}>
          בלי תאריך
        </button>
      )}
    </div>
  )

  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={item ? item.title : preset?.stage === 'published' ? 'פוסט שכבר פורסם' : 'רעיון חדש'}
      footer={
        <>
          {item && (
            <button type="button" className={`btn crm-dialog__delete${confirmDelete ? ' is-confirm' : ''}`} onClick={remove} disabled={busy}>
              <Icon name="trash" size={16} />
              {confirmDelete ? 'כן, למחוק לתמיד' : 'מחיקה'}
            </button>
          )}
          <span className="crm-dialog__spacer" />
          <button type="button" className="btn btn--ghost-light" onClick={onClose} disabled={busy}>
            ביטול
          </button>
          <button type="submit" form="cnt-form" className="btn btn--game" disabled={busy}>
            <Icon name="check" size={16} />
            {item ? 'שמירה' : 'הוספה'}
          </button>
        </>
      }
    >
      <form id="cnt-form" className="crm-dialog cnt-dialog" onSubmit={submit} noValidate>
        {error && (
          <p className="alert alert--error" role="alert">
            <Icon name="alert" size={18} />
            {error}
          </p>
        )}
        {confirmDelete && (
          <p className="alert alert--error">
            <Icon name="alert" size={18} />
            הפריט יימחק עם התסריט והמספרים שלו.
          </p>
        )}

        <label className="field">
          <span className="field__label">הרעיון</span>
          <input
            className="input"
            value={draft.title}
            maxLength={120}
            placeholder="למשל: 3 טעויות שלקוחות עושים לפני שהם פונים אליי"
            onChange={(e) => set('title', e.target.value)}
            autoFocus={!item && !focus}
            aria-invalid={Boolean(errors.title)}
          />
          {fieldError('title')}
        </label>

        <fieldset className="crm-dialog__stages">
          <legend className="field__label">שלב</legend>
          <div className="crm-dialog__stage-row">
            {CONTENT_STAGES.map((s) => (
              <label key={s} className={`crm-stage-pick cnt-stage--${s}${draft.stage === s ? ' is-on' : ''}`}>
                <input type="radio" name="cnt-stage" value={s} checked={draft.stage === s} onChange={() => set('stage', s)} />
                <Icon name={CONTENT_STAGE_ICON[s]} size={15} />
                {CONTENT_STAGE_LABEL[s]}
              </label>
            ))}
          </div>
        </fieldset>

        <div className="crm-dialog__grid">
          <label className="field">
            <span className="field__label">סוג</span>
            <select className="select" value={draft.format} onChange={(e) => set('format', e.target.value as ContentFormat)}>
              {CONTENT_FORMATS.map((f) => (
                <option key={f} value={f}>
                  {CONTENT_FORMAT_LABEL[f]}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span className="field__label">איפה מפרסמים</span>
            <select className="select" value={draft.platform} onChange={(e) => set('platform', e.target.value as ContentPlatform)}>
              {CONTENT_PLATFORMS.map((p) => (
                <option key={p} value={p}>
                  {CONTENT_PLATFORM_LABEL[p]}
                </option>
              ))}
            </select>
          </label>

          <div className="field crm-dialog__wide">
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
                placeholder={hooks.length ? 'כתבו, או בחרו מבנק ההוקים' : 'למשל: אם אתם עושים את זה, אתם מפסידים לקוחות'}
                onChange={(e) => {
                  set('hook', e.target.value)
                  setHookSaved(false)
                }}
              />
              {hookText !== '' && hookText.length <= 200 && (
                <button type="button" className="crm-quick-days__btn cnt-dialog__bank" onClick={saveHook} disabled={hookInBank}>
                  <Icon name={hookInBank ? 'check' : 'plus'} size={13} />
                  {hookInBank ? (hookSaved ? 'נשמר בבנק' : 'בבנק') : 'לבנק ההוקים'}
                </button>
              )}
            </div>
            <datalist id="cnt-hook-bank">
              {hooks.map((h) => (
                <option key={h.id} value={h.text} />
              ))}
            </datalist>
            {fieldError('hook')}
          </div>

          <div className="field crm-dialog__wide">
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
            {fieldError('script') ?? <span className="field__hint">אפשר גם נקודות קצרות. המטרה: לדעת מה אומרים מול המצלמה.</span>}
          </div>

          <label className="field crm-dialog__wide">
            <span className="field__label">
              קריאה לפעולה <small>(מה הצופים עושים בסוף)</small>
            </span>
            <input className="input" value={draft.cta} maxLength={300} placeholder="למשל: כתבו לי ״מדריך״ בתגובות" onChange={(e) => set('cta', e.target.value)} />
            {fieldError('cta')}
          </label>

          {!published && (
            <div className="field">
              <label className="field__label" htmlFor="cnt-shoot">
                יום צילום
              </label>
              <input ref={shootRef} id="cnt-shoot" className="input crm-date" type="date" value={draft.shootOn} onChange={(e) => set('shootOn', e.target.value)} />
              {dayPicker('shootOn', false)}
              {fieldError('shootOn')}
            </div>
          )}
          <div className="field">
            <label className="field__label" htmlFor="cnt-publish">
              {published ? 'מתי פורסם' : 'יום פרסום'}
            </label>
            <input
              ref={publishRef}
              id="cnt-publish"
              className="input crm-date"
              type="date"
              value={draft.publishOn}
              max={published ? today : undefined}
              onChange={(e) => set('publishOn', e.target.value)}
              aria-invalid={Boolean(errors.publishOn)}
            />
            {dayPicker('publishOn', published)}
            {fieldError('publishOn')}
          </div>
        </div>

        {(published || hasStats) && (
          <fieldset className="cnt-dialog__stats">
            <legend className="field__label">
              <Icon name="chart" size={16} />
              המספרים של הפוסט
            </legend>
            <p className="field__hint">העתיקו מהאפליקציה יומיים־שלושה אחרי הפרסום. מה שלא ידוע, השאירו ריק.</p>
            <div className="cnt-dialog__stat-grid">
              {CONTENT_STATS.map((key, i) => (
                <label key={key} className="field">
                  <span className="field__label">{CONTENT_STAT_LABEL[key]}</span>
                  <input
                    ref={i === 0 ? statsRef : undefined}
                    className="input cnt-num"
                    inputMode="numeric"
                    value={draft.stats[key]}
                    onChange={(e) => setStat(key, e.target.value)}
                    aria-invalid={Boolean(errors[`stats.${key}`])}
                  />
                  {fieldError(`stats.${key}`)}
                </label>
              ))}
            </div>
            <label className="field">
              <span className="field__label">קישור לפוסט</span>
              <input className="input cnt-link" type="url" dir="ltr" value={draft.link} maxLength={500} placeholder="https://" onChange={(e) => set('link', e.target.value)} aria-invalid={Boolean(errors.link)} />
              {fieldError('link')}
            </label>
          </fieldset>
        )}

        <div className="field">
          <span className="field__label">הערות</span>
          <LongText label="הערות" rows={3} value={draft.notes} maxLength={2000} onChange={(text) => set('notes', text)} placeholder="רפרנס, לוקיישן, מה ללבוש, מה ללמוד מהפוסט" />
          {fieldError('notes')}
        </div>

        {item && (
          <p className="crm-dialog__steps">
            <Icon name="clock" size={15} />
            <span>נוסף ב־{dayLabel(israelDayOf(item.createdAt))}</span>
            {item.statsOn && <span> · המספרים עודכנו ב־{dayLabel(item.statsOn)}</span>}
          </p>
        )}
      </form>
    </Modal>
  )
}
