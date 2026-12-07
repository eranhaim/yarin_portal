import { useState, type FormEvent } from 'react'
import { Icon } from '../../../components/Icon'
import { Modal } from '../../../components/Modal'
import { ApiError, errorMessage } from '../../../lib/api'
import {
  CRM_HEAT_LABEL,
  CRM_HEATS,
  CRM_LOST_REASON_LABEL,
  CRM_LOST_REASONS,
  CRM_SOURCE_LABEL,
  CRM_SOURCES,
  CRM_STATUS_HINT,
  CRM_STATUS_ICON,
  CRM_STATUS_LABEL,
  CRM_STATUSES,
  dayLabel,
  formatAmount,
  israelDay,
  parseAmount,
} from '../../../lib/business'
import type { CrmHeat, CrmLead, CrmLostReason, CrmSource, CrmStatus } from '../../../lib/types'
import { CrmLog, CrmPayments, type SendActivity } from './CrmActivity'

// The full card of a lead: every field, the log of calls and meetings, the money that came in, the days of its steps,
// and delete. It also adds a new lead with all details.

export type LeadFields = {
  name: string
  phone: string
  source: CrmSource
  want: string
  value: number | null
  status: CrmStatus
  followUpOn: string | null
  notes: string
  receivedOn: string
  lostReason: CrmLostReason | null
  heat: CrmHeat | null
  stuck: string
  optOut: boolean
}

type Draft = Omit<LeadFields, 'value' | 'followUpOn' | 'lostReason'> & { value: string; followUpOn: string; lostReason: CrmLostReason | '' }

type Props = {
  /** The lead to change; null adds a new one. */
  lead: CrmLead | null
  today: string
  onClose: () => void
  /** Sends the fields (only the changed ones for a lead that exists). Throws an ApiError when the server says no. */
  onSave: (fields: Partial<LeadFields>) => Promise<void>
  /** Opens another lead (the card that already has this phone number). */
  onOpenOther: (id: string) => void
  onDelete: () => Promise<void>
  /** Saves an entry of the log or a payment at once (a lead that exists). */
  send: SendActivity
}

const draftOf = (lead: CrmLead | null, today: string): Draft => ({
  name: lead?.name ?? '',
  phone: lead?.phone ?? '',
  source: lead?.source ?? 'other',
  want: lead?.want ?? '',
  value: lead?.value != null ? formatAmount(lead.value) : '',
  status: lead?.status ?? 'new',
  followUpOn: lead?.followUpOn ?? '',
  notes: lead?.notes ?? '',
  receivedOn: lead?.receivedOn ?? today,
  lostReason: lead?.lostReason ?? '',
  heat: lead?.heat ?? null,
  stuck: lead?.stuck ?? '',
  optOut: lead?.optOut ?? false,
})

const QUICK_DAYS: { label: string; days: number }[] = [
  { label: 'מחר', days: 1 },
  { label: 'בעוד 3 ימים', days: 3 },
  { label: 'בשבוע הבא', days: 7 },
]

export function CrmDialog({ lead, today, onClose, onSave, onOpenOther, onDelete, send }: Props) {
  const [draft, setDraft] = useState<Draft>(() => draftOf(lead, today))
  const [seen, setSeen] = useState(lead?.status)
  if (lead && lead.status !== seen) {
    // A call or a meeting in the log moved the lead: the stage on the card follows, unless it was changed here.
    setSeen(lead.status)
    if (draft.status === seen) setDraft((d) => ({ ...d, status: lead.status }))
  }
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [error, setError] = useState<string | null>(null)
  const [duplicate, setDuplicate] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)

  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => {
    setDraft((d) => ({ ...d, [key]: value }))
    setErrors((e) => (e[key] ? { ...e, [key]: '' } : e))
  }

  async function submit(e?: FormEvent) {
    e?.preventDefault()
    const value = parseAmount(draft.value)
    const found: Record<string, string> = {}
    if (!draft.name.trim()) found.name = 'מה השם?'
    if (value === undefined) found.value = 'כתבו סכום במספרים, למשל 4,500'
    else if (value !== null && value < 0) found.value = 'הסכום לא יכול להיות שלילי'
    if (!draft.receivedOn) found.receivedOn = 'מתי הפנייה הגיעה?'
    if (Object.keys(found).length) {
      setErrors(found)
      return
    }
    const fields: LeadFields = {
      name: draft.name.trim(),
      phone: draft.phone.trim(),
      source: draft.source,
      want: draft.want.trim(),
      value: value ?? null,
      status: draft.status,
      followUpOn: draft.followUpOn || null,
      notes: draft.notes.trim(),
      receivedOn: draft.receivedOn,
      lostReason: draft.status === 'lost' ? draft.lostReason || null : null,
      heat: draft.heat,
      stuck: draft.stuck.trim(),
      optOut: draft.optOut,
    }
    // A lead that exists sends only what changed.
    const changes = lead
      ? (Object.fromEntries(Object.entries(fields).filter(([key, v]) => lead[key as keyof LeadFields] !== v)) as Partial<LeadFields>)
      : fields
    if (lead && Object.keys(changes).length === 0) {
      onClose()
      return
    }
    setBusy(true)
    setError(null)
    setDuplicate(null)
    try {
      await onSave(changes)
    } catch (err) {
      if (err instanceof ApiError && err.fields) setErrors(err.fields)
      if (err instanceof ApiError && err.status === 409 && err.duplicateId) setDuplicate(err.duplicateId)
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

  const steps = lead
    ? [
        { label: 'הגיעה', day: lead.receivedOn },
        { label: 'נקבעה שיחה', day: lead.meetingOn },
        { label: 'נסגרה', day: lead.wonOn },
        { label: lead.status === 'unfit' ? 'לא מתאים' : 'לא נסגרה', day: lead.lostOn },
      ].filter((s): s is { label: string; day: string } => Boolean(s.day))
    : []

  const fieldError = (key: string) =>
    errors[key] ? (
      <span className="field__error" id={`crm-${key}-error`}>
        {errors[key]}
      </span>
    ) : null

  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={lead ? lead.name : 'פנייה חדשה'}
      footer={
        <>
          {lead && (
            <button type="button" className={`btn crm-dialog__delete${confirmDelete ? ' is-confirm' : ''}`} onClick={remove} disabled={busy}>
              <Icon name="trash" size={16} />
              {confirmDelete ? 'כן, למחוק לתמיד' : 'מחיקה'}
            </button>
          )}
          <span className="crm-dialog__spacer" />
          <button type="button" className="btn btn--ghost-light" onClick={onClose} disabled={busy}>
            ביטול
          </button>
          <button type="submit" form="crm-lead-form" className="btn btn--game" disabled={busy}>
            <Icon name="check" size={16} />
            {lead ? 'שמירה' : 'הוספה'}
          </button>
        </>
      }
    >
      <form id="crm-lead-form" className="crm-dialog" onSubmit={submit} noValidate>
        {error && (
          <p className="alert alert--error" role="alert">
            <Icon name="alert" size={18} />
            {error}
            {duplicate && (
              <button type="button" className="btn btn--sm btn--ghost-light crm-dialog__dup" onClick={() => onOpenOther(duplicate)}>
                פתיחת הכרטיס הקיים
              </button>
            )}
          </p>
        )}
        {confirmDelete && (
          <p className="alert alert--error">
            <Icon name="alert" size={18} />
            הפנייה תימחק עם כל הפרטים שלה, והמספרים של החודש שלה במדד יתעדכנו.
          </p>
        )}

        <div className="crm-dialog__grid">
          <label className="field">
            <span className="field__label">שם</span>
            <input className="input" value={draft.name} maxLength={80} onChange={(e) => set('name', e.target.value)} autoFocus={!lead} aria-invalid={Boolean(errors.name)} />
            {fieldError('name')}
          </label>
          <label className="field">
            <span className="field__label">טלפון</span>
            <input className="input" type="tel" value={draft.phone} maxLength={30} onChange={(e) => set('phone', e.target.value)} aria-invalid={Boolean(errors.phone)} />
            {fieldError('phone')}
          </label>

          <label className="field crm-dialog__wide">
            <span className="field__label">
              מה רוצים? <small>(מוצר, שירות, שאלה)</small>
            </span>
            <input className="input" value={draft.want} maxLength={300} onChange={(e) => set('want', e.target.value)} />
            {fieldError('want')}
          </label>

          <label className="field">
            <span className="field__label">מאיפה הגיעו</span>
            <select className="select" value={draft.source} onChange={(e) => set('source', e.target.value as CrmSource)}>
              {CRM_SOURCES.map((s) => (
                <option key={s} value={s}>
                  {CRM_SOURCE_LABEL[s]}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span className="field__label">
              שווי העסקה <small>(₪)</small>
            </span>
            <input
              className="input crm-dialog__money"
              inputMode="decimal"
              value={draft.value}
              placeholder="למשל 4,500"
              onChange={(e) => set('value', e.target.value)}
              aria-invalid={Boolean(errors.value)}
            />
            {fieldError('value')}
          </label>

          <label className="field">
            <span className="field__label">
              רמת חום <small>(איך הפנייה התחילה)</small>
            </span>
            <select className="select" value={draft.heat ?? ''} onChange={(e) => set('heat', e.target.value ? (Number(e.target.value) as CrmHeat) : null)}>
              <option value="">לא סומן</option>
              {CRM_HEATS.map((h) => (
                <option key={h} value={h}>
                  {h} · {CRM_HEAT_LABEL[h]}
                </option>
              ))}
            </select>
            <span className="field__hint">1 הכי חם. החום נשאר גם כשהשלב משתנה.</span>
          </label>
          <label className="field">
            <span className="field__label">
              סיבת תקיעה <small>(אם יש)</small>
            </span>
            <input className="input" value={draft.stuck} maxLength={200} onChange={(e) => set('stuck', e.target.value)} placeholder="למשל: מחכה לאישור מבן הזוג" />
            {fieldError('stuck')}
          </label>
        </div>

        <fieldset className="crm-dialog__stages">
          <legend className="field__label">שלב</legend>
          <div className="crm-dialog__stage-row">
            {CRM_STATUSES.map((s) => (
              <label key={s} className={`crm-stage-pick crm-stage-pick--${s}${draft.status === s ? ' is-on' : ''}`} title={CRM_STATUS_HINT[s]}>
                <input type="radio" name="crm-status" value={s} checked={draft.status === s} onChange={() => set('status', s)} />
                <Icon name={CRM_STATUS_ICON[s]} size={15} />
                {CRM_STATUS_LABEL[s]}
              </label>
            ))}
          </div>
          <p className="field__hint crm-dialog__stage-hint">{CRM_STATUS_HINT[draft.status]}</p>
        </fieldset>

        {draft.status === 'lost' && (
          <label className="field crm-dialog__reason">
            <span className="field__label">למה זה לא נסגר?</span>
            <select className="select" value={draft.lostReason} onChange={(e) => set('lostReason', e.target.value as CrmLostReason | '')}>
              <option value="">לא ידוע</option>
              {CRM_LOST_REASONS.map((r) => (
                <option key={r} value={r}>
                  {CRM_LOST_REASON_LABEL[r]}
                </option>
              ))}
            </select>
            <span className="field__hint">כשיש כמה פניות, תראו מה הסיבה שחוזרת הכי הרבה.</span>
          </label>
        )}

        <div className="crm-dialog__grid">
          <div className="field">
            <label className="field__label" htmlFor="crm-follow">
              מתי לחזור אליהם
            </label>
            <input id="crm-follow" className="input crm-date" type="date" value={draft.followUpOn} onChange={(e) => set('followUpOn', e.target.value)} />
            <div className="crm-quick-days">
              {QUICK_DAYS.map((q) => (
                <button key={q.days} type="button" className="crm-quick-days__btn" onClick={() => set('followUpOn', israelDay(q.days))}>
                  {q.label}
                </button>
              ))}
              {draft.followUpOn && (
                <button type="button" className="crm-quick-days__btn" onClick={() => set('followUpOn', '')}>
                  בלי תאריך
                </button>
              )}
            </div>
            {fieldError('followUpOn')}
            <label className="crm-dialog__optout">
              <input type="checkbox" checked={draft.optOut} onChange={(e) => set('optOut', e.target.checked)} />
              ביקש/ה לא לקבל הודעות
            </label>
            {draft.optOut && <span className="field__hint">הפנייה לא תופיע ברשימת הפולואפים, ואין כפתור וואטסאפ.</span>}
          </div>
          <label className="field">
            <span className="field__label">מתי הפנייה הגיעה</span>
            <input className="input crm-date" type="date" value={draft.receivedOn} max={today} onChange={(e) => set('receivedOn', e.target.value)} aria-invalid={Boolean(errors.receivedOn)} />
            {fieldError('receivedOn') ?? <span className="field__hint">לפי היום הזה הפנייה נספרת במדד של החודש.</span>}
          </label>

          <label className="field crm-dialog__wide">
            <span className="field__label">הערות</span>
            <textarea className="textarea" rows={4} value={draft.notes} maxLength={2000} onChange={(e) => set('notes', e.target.value)} placeholder="מה דיברנו, מה הם צריכים, מה הצעד הבא" />
            {fieldError('notes')}
          </label>
        </div>

        {lead && (
          <p className="crm-dialog__steps">
            <Icon name="route" size={15} />
            {steps.map((s, i) => (
              <span key={s.label}>
                {i > 0 && <span aria-hidden="true"> · </span>}
                {s.label} ב־{dayLabel(s.day)}
              </span>
            ))}
            {lead.fromOutside && <span className="crm-dialog__outside"> · נכנסה אוטומטית מכלי חיצוני</span>}
          </p>
        )}
      </form>

      {lead ? (
        <div className="crm-dialog__activity">
          <CrmLog lead={lead} today={today} send={send} />
          {(lead.status === 'won' || draft.status === 'won' || lead.payments.length > 0) && <CrmPayments lead={lead} today={today} send={send} />}
        </div>
      ) : (
        <p className="crm-act__hint crm-dialog__later">
          <Icon name="phone" size={15} />
          אחרי ההוספה אפשר לרשום כאן שיחות, פגישות וכסף שנכנס.
        </p>
      )}
    </Modal>
  )
}
