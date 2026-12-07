import { useState, type FormEvent } from 'react'
import { Icon } from '../../../components/Icon'
import { Modal } from '../../../components/Modal'
import { ApiError, errorMessage } from '../../../lib/api'
import { CRM_SOURCE_LABEL, CRM_SOURCES, CRM_STATUS_ICON, CRM_STATUS_LABEL, CRM_STATUSES, dayLabel, formatAmount, israelDay, parseAmount } from '../../../lib/business'
import type { CrmLead, CrmSource, CrmStatus } from '../../../lib/types'

// The full card of a lead: every field, the days of its steps, and delete. It also adds a new lead with all details.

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
}

type Draft = Omit<LeadFields, 'value' | 'followUpOn'> & { value: string; followUpOn: string }

type Props = {
  /** The lead to change; null adds a new one. */
  lead: CrmLead | null
  today: string
  onClose: () => void
  /** Sends the fields (only the changed ones for a lead that exists). Throws an ApiError when the server says no. */
  onSave: (fields: Partial<LeadFields>) => Promise<void>
  onDelete: () => Promise<void>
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
})

const QUICK_DAYS: { label: string; days: number }[] = [
  { label: 'מחר', days: 1 },
  { label: 'בעוד 3 ימים', days: 3 },
  { label: 'בשבוע הבא', days: 7 },
]

export function CrmDialog({ lead, today, onClose, onSave, onDelete }: Props) {
  const [draft, setDraft] = useState<Draft>(() => draftOf(lead, today))
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [error, setError] = useState<string | null>(null)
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

  const steps = lead
    ? [
        { label: 'הגיעה', day: lead.receivedOn },
        { label: 'פגישה / הצעה', day: lead.meetingOn },
        { label: 'נסגרה', day: lead.wonOn },
        { label: 'לא נסגרה', day: lead.lostOn },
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
        </div>

        <fieldset className="crm-dialog__stages">
          <legend className="field__label">שלב</legend>
          <div className="crm-dialog__stage-row">
            {CRM_STATUSES.map((s) => (
              <label key={s} className={`crm-stage-pick crm-stage-pick--${s}${draft.status === s ? ' is-on' : ''}`}>
                <input type="radio" name="crm-status" value={s} checked={draft.status === s} onChange={() => set('status', s)} />
                <Icon name={CRM_STATUS_ICON[s]} size={15} />
                {CRM_STATUS_LABEL[s]}
              </label>
            ))}
          </div>
        </fieldset>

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
    </Modal>
  )
}
