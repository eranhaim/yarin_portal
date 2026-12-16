import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { HelpTip } from '../../../components/HelpTip'
import { Icon } from '../../../components/Icon'
import { LongText } from '../../../components/LongText'
import { Modal } from '../../../components/Modal'
import { ApiError, errorMessage } from '../../../lib/api'
import { dayLabel, parseAmount } from '../../../lib/business'
import { CONTENT_FORMAT_LABEL, CONTENT_STAGE_ICON, CONTENT_STAGE_LABEL, CONTENT_STAGES, CONTENT_STAT_LABEL, CONTENT_STATS, israelDayOf, nearDay, shortCount } from '../../../lib/content'
import { GOAL_LABEL, loadStudio, PREP_ITEMS, SOURCE_LABEL } from '../../../lib/studio'
import { suggestionFields, usedSuggestion, type Suggestion } from '../../../lib/suggestions'
import type { ContentHook, ContentItem, ContentStage, ContentStat, HookMeta, StudioData } from '../../../lib/types'
import { changedFields, draftOf, wordCount, type ContentFields, type Draft } from './studio/card'
import { GuideHelp, GuideHelpButton } from './studio/GuideHelp'
import { GuideTour } from './studio/GuideTour'
import { IdeaPart } from './studio/IdeaPart'
import { DayField, StageSection } from './studio/parts'
import { noCtaChosen, statusNow } from './studio/reviewRules'
import { ScriptPart } from './studio/ScriptPart'
import { ShootPart } from './studio/ShootPart'
import { ReadyChips } from './studio/Suggestions'
import './studio/studio.css'
import './studio/guide.css'
import { TeamCardBadge } from '../../../components/TeamBadge'

// The content card (Yarin, item 5): one card that grows with the stages of a piece of content. An idea needs one
// sentence; the tools of each stage (strategy and script, the shoot, the editing, the numbers) open stage by stage.
// The section of the item's stage is open; earlier ones close to a summary; later ones can be opened at any time.

export type { ContentFields }

/** The part of the card that gets the cursor when it opens. */
export type DialogFocus = 'script' | 'shoot' | 'publish' | 'stats'

type Props = {
  /** The item to change; null adds a new one with the `preset` fields. */
  item: ContentItem | null
  preset?: Partial<ContentFields>
  /** The ready idea that the new card starts from. */
  from?: Suggestion
  focus?: DialogFocus
  today: string
  hooks: ContentHook[]
  /** The hooks written on the customer's cards (the hook warehouse's "שכתבתי בעצמי"). */
  pastHooks?: string[]
  /** A narrow screen: the sources fold above the script instead of a side panel. */
  phone: boolean
  onClose: () => void
  /** Sends the fields (only the changed ones for an item that exists). Throws an ApiError when the server says no. */
  onSave: (fields: Partial<ContentFields>, options?: { /** The card stays open after the save (the move to the shoot stage). */ stay?: boolean }) => Promise<void>
  onDelete: () => Promise<void>
  onSaveHook: (text: string, meta?: HookMeta) => Promise<unknown>
}

const SECTION_TITLE: Record<ContentStage, string> = {
  idea: 'הרעיון',
  script: 'אסטרטגיה ותסריט',
  shoot: 'הכנה לצילום',
  edit: 'עריכה ופרסום',
  published: 'אחרי הפרסום',
}

/** What the "?" next to each section header says. */
const SECTION_HELP: Record<ContentStage, string> = {
  idea: 'משפט אחד על הרעיון, המטרה של הסרטון והפורמט. מסמנים מאיפה הרעיון בא, ועונים על שלוש שאלות לפני שמצלמים: אמון, חיבור ושיתוף.',
  script: 'בוחרים סוג סרטון ותבנית, ועונים על השאלות שלה. מכאן נבנים ההוק, התסריט והקריאה לפעולה. העוזר יכול להציע מהחומר שלכם, ושום דבר לא נכנס בלי אישור.',
  shoot: 'יום צילום, קונספט ויזואלי, ואיך מחזיקים את הטקסט מול המצלמה. רשימת ההכנה עוזרת לא לשכוח אור, סאונד וטייקים.',
  edit: 'הערות לעורך: איזה טייק הכי טוב, איפה לחתוך, כתוביות ומוזיקה. ויום הפרסום, כדי שהסרטון יופיע בלוח.',
  published: 'אחרי שהפוסט יוצא, רושמים את המספרים שלו מהאפליקציה ואת הקישור. כך רואים מה עובד ומה כדאי לעשות שוב.',
}

/** The tour shows by itself once per customer, the first time a card opens (this browser). */
const TOUR_SEEN = (user: string) => `yp:card-guide:${user}`

const LINK = /^https?:\/\/\S+$/i

const focusStage = (focus: DialogFocus | undefined, stage: ContentStage): ContentStage | null =>
  focus === 'script' ? 'script' : focus === 'shoot' ? 'shoot' : focus === 'stats' ? 'published' : focus === 'publish' ? (stage === 'published' ? 'published' : 'edit') : null

export function ContentDialog({ item, preset, from, focus, today, hooks, pastHooks, phone, onClose, onSave, onDelete, onSaveHook }: Props) {
  const [draft, setDraft] = useState<Draft>(() => draftOf(item, preset))
  // A new card can start from a ready idea (Yarin, item 7): the pick fills the title, the source and the three questions.
  const [picked, setPicked] = useState<Suggestion | null>(from ?? null)
  const [open, setOpen] = useState<Set<ContentStage>>(() => new Set([draft.stage, focusStage(focus, draft.stage) ?? draft.stage]))
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  // The method library and the customer's sources (loaded once a visit, shared by all the cards).
  const [studio, setStudio] = useState<StudioData | null>(null)
  const [studioError, setStudioError] = useState<string | null>(null)
  // The guide: the 8-step tour and the help panel. The tour opens sections to show them; at the end the card's
  // sections go back to how they were (the card's stage never changes).
  const [tour, setTour] = useState(false)
  const [help, setHelp] = useState(false)
  const beforeTour = useRef<Set<ContentStage> | null>(null)

  const scriptRef = useRef<HTMLTextAreaElement>(null)
  const shootRef = useRef<HTMLInputElement>(null)
  const publishRef = useRef<HTMLInputElement>(null)
  const statsRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    let live = true
    loadStudio().then(
      (data) => live && setStudio(data),
      (err) => live && setStudioError(errorMessage(err)),
    )
    return () => {
      live = false
    }
  }, [])

  useEffect(() => {
    // The dialog opens first (it focuses its first field); then the part that the button asked for gets the cursor.
    const target = { script: scriptRef, shoot: shootRef, publish: publishRef, stats: statsRef }[focus ?? 'script']
    if (!focus || !target.current) return
    target.current.focus({ preventScroll: true })
    target.current.scrollIntoView({ block: 'center' })
  }, [focus])

  const startTour = () => {
    beforeTour.current = open
    setHelp(false)
    setTour(true)
  }
  const endTour = () => {
    setTour(false)
    if (beforeTour.current) setOpen(beforeTour.current)
    beforeTour.current = null
  }
  const openStage = (stage: ContentStage) => setOpen((s) => (s.has(stage) ? s : new Set([...s, stage])))

  // The first card a customer opens shows the tour by itself (once; a team member viewing the portal never gets it).
  useEffect(() => {
    const guide = studio?.guide
    if (!guide || guide.team) return
    let seen = true
    try {
      seen = Boolean(localStorage.getItem(TOUR_SEEN(guide.user)))
    } catch {
      // No storage (private mode): no automatic tour, the help button still has it.
    }
    if (seen) return
    const timer = window.setTimeout(() => {
      try {
        localStorage.setItem(TOUR_SEEN(guide.user), new Date().toISOString())
      } catch {
        // Nothing to keep.
      }
      startTour()
    }, 400)
    return () => window.clearTimeout(timer)
    // Only when the studio data arrives; startTour reads the sections that are open at that moment.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [studio])

  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => {
    setDraft((d) => ({ ...d, [key]: value }))
    setErrors((e) => (e[key] ? { ...e, [key]: '' } : e))
  }
  const setStat = (key: ContentStat, value: string) => {
    setDraft((d) => ({ ...d, stats: { ...d.stats, [key]: value } }))
    setErrors((e) => (e[`stats.${key}`] ? { ...e, [`stats.${key}`]: '' } : e))
  }
  const toggle = (stage: ContentStage) =>
    setOpen((s) => {
      const next = new Set(s)
      if (next.has(stage)) next.delete(stage)
      else next.add(stage)
      return next
    })
  const moveTo = (stage: ContentStage) => {
    set('stage', stage)
    // The stage's tools open at once (the shoot prep, when the card moves to the shoot).
    setOpen((s) => new Set([...s, stage]))
    requestAnimationFrame(() => document.getElementById(`stu-sec-${stage}`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }))
  }

  /** "מעבר לשלב הצילום", from the script check: the card moves to the shoot stage, is saved, and opens the shoot prep. */
  const toShoot = () => {
    if (draft.stage === 'idea' || draft.stage === 'script') {
      moveTo('shoot')
      void submit(undefined, 'shoot')
      return
    }
    setOpen((s) => new Set([...s, 'shoot']))
    requestAnimationFrame(() => document.getElementById('stu-sec-shoot')?.scrollIntoView({ block: 'start', behavior: 'smooth' }))
  }

  const published = draft.stage === 'published'
  const stageIndex = CONTENT_STAGES.indexOf(draft.stage)

  /** Saves the card. `to` also moves it to a stage, and keeps the card open ("מעבר לשלב הצילום"). */
  async function submit(e?: FormEvent, to?: ContentStage) {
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
      // The first section with a mistake opens.
      const where: ContentStage = found.title ? draft.stage : found.publishOn || found.link || Object.keys(found).some((k) => k.startsWith('stats.')) ? 'published' : draft.stage
      setOpen((s) => new Set([...s, where]))
      return
    }
    const fields: ContentFields = {
      ...draft,
      stage: to ?? draft.stage,
      // A call that is written wins over "בלי קריאה לפעולה"; the check's status is counted from the card as it is saved.
      noCta: noCtaChosen(draft),
      // The assistant's last word belongs to the status that it was written for: it goes when the status moved.
      review: draft.review ? { ...draft.review, status: statusNow(draft), final: statusNow(draft) === draft.review.status ? draft.review.final : '' } : null,
      title: draft.title.trim(),
      hook: draft.hook.trim(),
      script: draft.script.trim(),
      cta: draft.cta.trim(),
      shootOn: draft.shootOn || null,
      // A post that is out always has its day: today, unless another day is written.
      publishOn: published ? draft.publishOn || today : draft.publishOn || null,
      link,
      stats,
      notes: draft.notes.trim(),
      message: draft.message.trim(),
      editNotes: draft.editNotes.trim(),
      source: { kind: draft.source.kind, label: draft.source.label.trim() },
      parts: draft.parts.map((p) => ({ ...p, text: p.text.trim() })),
    }
    let changes: Partial<ContentFields> = fields
    if (item) {
      // An item that exists sends only what changed.
      changes = changedFields(item, fields)
      if (Object.keys(changes).length === 0) {
        if (!to) onClose()
        return
      }
    }
    setBusy(true)
    setError(null)
    try {
      await onSave(changes, { stay: Boolean(to) })
      if (!item && picked) usedSuggestion(picked, fields.title)
      // The card stays open: the customer goes on to the shoot prep.
      if (to) setBusy(false)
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

  const pick = (idea: Suggestion) => {
    const { title, source, fit, notes } = suggestionFields(idea)
    // The notes of the last pick give way to the new one; notes that the customer wrote stay.
    const ownNotes = draft.notes.trim() && (!picked || draft.notes !== suggestionFields(picked).notes)
    setDraft((d) => ({ ...d, title, source, fit, notes: ownNotes ? d.notes : notes }))
    setErrors((e) => (e.title ? { ...e, title: '' } : e))
    setPicked(idea)
  }

  const fieldError = (key: string) => (errors[key] ? <span className="field__error">{errors[key]}</span> : null)

  // What a closed section shows about itself.
  const fitYes = Object.values(draft.fit).filter((v) => v === true).length
  const words = wordCount(draft.script)
  const counted = CONTENT_STATS.filter((k) => draft.stats[k] !== '')
  const summary: Record<ContentStage, string> = {
    idea: [draft.goal && GOAL_LABEL[draft.goal], CONTENT_FORMAT_LABEL[draft.format], draft.source.kind && SOURCE_LABEL[draft.source.kind], fitYes > 0 && `${fitYes}/3 כן`]
      .filter(Boolean)
      .join(' · '),
    script: [draft.hook.trim() && `״${draft.hook.trim()}״`, words ? `${words} מילים` : 'עוד אין תסריט', draft.picks.length > 0 && `${draft.picks.length} מקורות`].filter(Boolean).join(' · '),
    shoot: [draft.shootOn && `צילום ${nearDay(draft.shootOn, today)}`, `${draft.prep.length}/${PREP_ITEMS.length} מוכן`].filter(Boolean).join(' · '),
    edit: [draft.publishOn ? `פרסום ${nearDay(draft.publishOn, today)}` : 'בלי יום פרסום', draft.editNotes.trim() && 'יש הערות עריכה'].filter(Boolean).join(' · '),
    published: counted.length ? counted.map((k) => `${shortCount(Number(draft.stats[k]) || 0)} ${CONTENT_STAT_LABEL[k]}`).join(' · ') : 'עוד אין מספרים',
  }

  const section = (stage: ContentStage, body: ReactNode) => (
    <StageSection
      key={stage}
      stage={stage}
      title={`${CONTENT_STAGES.indexOf(stage) + 1}. ${SECTION_TITLE[stage]}`}
      summary={summary[stage]}
      open={open.has(stage)}
      later={CONTENT_STAGES.indexOf(stage) > stageIndex}
      onToggle={() => toggle(stage)}
      help={SECTION_HELP[stage]}
    >
      {body}
    </StageSection>
  )

  return (
    <Modal
      open
      // While the tour runs, Escape (or the close button) ends the tour, not the card.
      onClose={tour ? endTour : onClose}
      size="xl"
      title={item ? item.title : preset?.stage === 'published' ? 'פוסט שכבר פורסם' : 'רעיון חדש'}
      headerExtra={<GuideHelpButton onClick={() => setHelp(true)} />}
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
      <form id="cnt-form" className="crm-dialog cnt-dialog stu-card" onSubmit={submit} noValidate>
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

        {item && <TeamCardBadge prefix={`content:${item.id}:`} notes />}
        {!item && preset?.stage !== 'published' && <ReadyChips picked={picked} onPick={pick} />}

        <label className="field">
          <span className="field__label">הרעיון, במשפט אחד</span>
          <input
            className="input stu-title"
            value={draft.title}
            maxLength={120}
            placeholder="למשל: 3 טעויות שלקוחות עושים לפני שהם פונים אליי"
            onChange={(e) => set('title', e.target.value)}
            autoFocus={!item && !focus}
            aria-invalid={Boolean(errors.title)}
          />
          {fieldError('title')}
        </label>

        <fieldset className="crm-dialog__stages" data-tour="stages">
          <legend className="field__label">
            שלב
            <HelpTip label="השלבים של הכרטיס">
              רעיון ← תסריט ← לצילום ← בעריכה ← פורסם. לוחצים על שלב כדי להעביר אליו את הכרטיס; הכלים שלו נפתחים למטה. את החלקים של כל שלב אפשר לפתוח גם לפני הזמן.
            </HelpTip>
          </legend>
          <div className="crm-dialog__stage-row stu-steps">
            {CONTENT_STAGES.map((s, i) => (
              <label key={s} className={`crm-stage-pick cnt-stage--${s}${draft.stage === s ? ' is-on' : ''}${i < stageIndex ? ' is-done' : ''}`}>
                <input type="radio" name="cnt-stage" value={s} checked={draft.stage === s} onChange={() => moveTo(s)} />
                <Icon name={i < stageIndex ? 'check' : CONTENT_STAGE_ICON[s]} size={15} />
                {CONTENT_STAGE_LABEL[s]}
              </label>
            ))}
          </div>
        </fieldset>

        <div className="stu-secs">
          {section('idea', <IdeaPart draft={draft} set={set} errors={errors} />)}
          {section('script', <ScriptPart draft={draft} set={set} errors={errors} hooks={hooks} pastHooks={pastHooks} onSaveHook={onSaveHook} scriptRef={scriptRef} itemId={item?.id ?? null} studio={studio} studioError={studioError} phone={phone} onShoot={toShoot} />)}
          {section('shoot', <ShootPart draft={draft} set={set} today={today} errors={errors} shootRef={shootRef} library={studio?.library ?? []} />)}
          {section(
            'edit',
            <div className="stu-stack">
              <div className="field">
                <span className="field__label">הערות לעריכה</span>
                <LongText
                  label="הערות לעריכה"
                  rows={3}
                  value={draft.editNotes}
                  maxLength={2000}
                  onChange={(text) => set('editNotes', text)}
                  placeholder="איזה טייק הכי טוב, איפה לחתוך, כתוביות, מוזיקה, טקסט על המסך"
                />
                {fieldError('editNotes')}
              </div>
              {!published && <DayField id="cnt-publish" label="יום פרסום" value={draft.publishOn} onChange={(day) => set('publishOn', day)} today={today} inputRef={publishRef} error={errors.publishOn} />}
            </div>,
          )}
          {section(
            'published',
            <div className="stu-stack">
              {published ? (
                <DayField id="cnt-publish" label="מתי פורסם" value={draft.publishOn} onChange={(day) => set('publishOn', day)} past today={today} inputRef={publishRef} error={errors.publishOn} />
              ) : (
                <p className="field__hint">אחרי שהפוסט יוצא, העבירו את הכרטיס ל״פורסם״ ורשמו כאן מה הוא הביא.</p>
              )}
              <fieldset className="cnt-dialog__stats">
                <legend className="field__label">
                  <Icon name="chart" size={16} />
                  המספרים של הפוסט
                </legend>
                <p className="field__hint">העתיקו מהאפליקציה יומיים־שלושה אחרי הפרסום. מה שלא ידוע, השאירו ריק (ריק אינו אפס). ״פניות״ הן מי שפנו אליכם בעקבות הסרטון.</p>
                <div className="cnt-dialog__stat-grid">
                  {CONTENT_STATS.map((key, i) => (
                    <label key={key} className="field">
                      <span className="field__label">
                        {CONTENT_STAT_LABEL[key]}
                        {item?.statsFrom?.[key] === 'auto' && item.stats[key] !== null && String(item.stats[key]) === draft.stats[key] && <small className="cnt-auto-tag">אוטומטי</small>}
                      </span>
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
                  <input
                    className="input cnt-link"
                    type="url"
                    dir="ltr"
                    value={draft.link}
                    maxLength={500}
                    placeholder="https://"
                    onChange={(e) => set('link', e.target.value)}
                    aria-invalid={Boolean(errors.link)}
                  />
                  {fieldError('link')}
                </label>
              </fieldset>
            </div>,
          )}
        </div>

        {tour && <GuideTour openStage={openStage} onClose={endTour} />}
        <GuideHelp open={help} onClose={() => setHelp(false)} onStartTour={startTour} video={studio?.guide?.video ?? ''} team={studio?.guide?.team ?? false} />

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
