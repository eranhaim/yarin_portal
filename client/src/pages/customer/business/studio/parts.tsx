import type { ReactNode, Ref } from 'react'
import { HelpTip } from '../../../../components/HelpTip'
import { Icon } from '../../../../components/Icon'
import { israelDay } from '../../../../lib/business'
import { CONTENT_STAGE_ICON } from '../../../../lib/content'
import type { ContentStage } from '../../../../lib/types'

// Small shared parts of the content card: a stage section that opens and closes, a day field and a row of chips.

type SectionProps = {
  stage: ContentStage
  title: string
  /** One line about what is in it, shown while it is closed. */
  summary: string
  open: boolean
  /** A stage after the item's stage: closed, with "open now". */
  later: boolean
  onToggle: () => void
  /** A short explanation of the stage, behind a "?" next to the header. */
  help?: ReactNode
  children: ReactNode
}

export function StageSection({ stage, title, summary, open, later, onToggle, help, children }: SectionProps) {
  const head = (
    <button type="button" className="stu-sec__head" aria-expanded={open} onClick={onToggle}>
      <span className="stu-sec__icon">
        <Icon name={CONTENT_STAGE_ICON[stage]} size={16} />
      </span>
      <span className="stu-sec__title">{title}</span>
      {!open && (later ? <span className="stu-sec__later">לפתוח עכשיו</span> : summary && <span className="stu-sec__sum">{summary}</span>)}
      <Icon name={open ? 'chevronUp' : 'chevronDown'} size={18} />
    </button>
  )
  return (
    <section className={`stu-sec cnt-stage--${stage}${open ? ' is-open' : ''}${later ? ' is-later' : ''}`} id={`stu-sec-${stage}`}>
      {help ? (
        <div className="stu-sec__bar">
          {head}
          <HelpTip label={title.replace(/^\d+\.\s*/, '')}>{help}</HelpTip>
        </div>
      ) : (
        head
      )}
      {open && <div className="stu-sec__body">{children}</div>}
    </section>
  )
}

const QUICK_DAYS: { label: string; days: number }[] = [
  { label: 'היום', days: 0 },
  { label: 'מחר', days: 1 },
  { label: 'בעוד 3 ימים', days: 3 },
  { label: 'בשבוע הבא', days: 7 },
]

type DayProps = {
  id: string
  label: string
  value: string
  onChange: (day: string) => void
  /** A day that already passed (when a post went out): today and yesterday, and no day after today. */
  past?: boolean
  today: string
  inputRef?: Ref<HTMLInputElement>
  error?: string
}

export function DayField({ id, label, value, onChange, past, today, inputRef, error }: DayProps) {
  return (
    <div className="field">
      <label className="field__label" htmlFor={id}>
        {label}
      </label>
      <input
        ref={inputRef}
        id={id}
        className="input crm-date"
        type="date"
        value={value}
        max={past ? today : undefined}
        onChange={(e) => onChange(e.target.value)}
        aria-invalid={Boolean(error)}
      />
      <div className="crm-quick-days">
        {(past
          ? [
              { label: 'היום', days: 0 },
              { label: 'אתמול', days: -1 },
            ]
          : QUICK_DAYS
        ).map((q) => (
          <button key={q.days} type="button" className="crm-quick-days__btn" onClick={() => onChange(israelDay(q.days))}>
            {q.label}
          </button>
        ))}
        {value && !past && (
          <button type="button" className="crm-quick-days__btn" onClick={() => onChange('')}>
            בלי תאריך
          </button>
        )}
      </div>
      {error && <span className="field__error">{error}</span>}
    </div>
  )
}

type ChipsProps<T extends string> = {
  label: string
  options: { value: T; label: string }[]
  value: T | ''
  /** A click on the chosen chip clears it. */
  onChange: (value: T | '') => void
}

export function ChipChoice<T extends string>({ label, options, value, onChange }: ChipsProps<T>) {
  return (
    <div className="field">
      <span className="field__label">{label}</span>
      <div className="stu-chips" role="group" aria-label={label}>
        {options.map((o) => (
          <button key={o.value} type="button" className={`stu-chip${value === o.value ? ' is-on' : ''}`} aria-pressed={value === o.value} onClick={() => onChange(value === o.value ? '' : o.value)}>
            {o.label}
          </button>
        ))}
      </div>
    </div>
  )
}

/** Yes / no / not answered. */
export function YesNo({ label, value, onChange }: { label: string; value: boolean | null; onChange: (value: boolean | null) => void }) {
  return (
    <div className="stu-yesno">
      <span>{label}</span>
      <div className="stu-yesno__btns" role="group" aria-label={label}>
        <button type="button" className={`stu-chip${value === true ? ' is-yes' : ''}`} aria-pressed={value === true} onClick={() => onChange(value === true ? null : true)}>
          כן
        </button>
        <button type="button" className={`stu-chip${value === false ? ' is-no' : ''}`} aria-pressed={value === false} onClick={() => onChange(value === false ? null : false)}>
          לא
        </button>
      </div>
    </div>
  )
}
