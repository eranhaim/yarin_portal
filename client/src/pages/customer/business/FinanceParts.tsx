import { useState, type FormEvent } from 'react'
import { Icon } from '../../../components/Icon'
import { formatAmount } from '../../../lib/business'
import { monthLabel } from '../../../lib/game'

// Small parts of the finance page: a sum of money, the change from another month, and the link to the customer's sheet.

/** "₪12,500" (or "−₪300"), left to right inside the Hebrew line. */
export function Money({ value, empty = '' }: { value: number | null | undefined; empty?: string }) {
  if (typeof value !== 'number') return empty ? <span className="sheet__none">{empty}</span> : null
  return (
    <bdi dir="ltr" className={value < 0 ? 'sheet__neg' : undefined}>
      {value < 0 && '−'}
      <span className="sheet__cur">₪</span>
      {formatAmount(Math.round(Math.abs(value)))}
    </bdi>
  )
}

/** The change from another month, in percent, with an arrow and words (not only a color). */
export function Delta({ value, base, month }: { value: number; base: number | null | undefined; month: string | undefined }) {
  if (!month || typeof base !== 'number' || base <= 0) return <span>אין חודש קודם להשוואה</span>
  const change = value / base - 1
  if (Math.abs(change) < 0.005) return <span>כמו ב{monthLabel(month)}</span>
  return (
    <span className={`change change--${change > 0 ? 'up' : 'down'}`}>
      <Icon name={change > 0 ? 'arrowUp' : 'arrowDown'} size={14} />
      {change > 0 ? 'עלייה' : 'ירידה'} של {Math.round(Math.abs(change) * 100)}% מ{monthLabel(month)}
    </span>
  )
}

const isLink = (text: string) => /^https?:\/\/\S+$/i.test(text) && URL.canParse(text)

/**
 * The customer's own sheet (Google Sheets, Excel online): a saved link that opens it from here. The numbers come over
 * by copy and paste, so nothing is typed twice.
 */
export function FinanceLink({ url, onChange }: { url: string; onChange: (url: string) => void }) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(url)
  const [error, setError] = useState('')
  const host = url && isLink(url) ? new URL(url).hostname.replace(/^www\./, '') : ''

  const submit = (e: FormEvent) => {
    e.preventDefault()
    const text = draft.trim()
    if (text && !isLink(text)) {
      setError('הדביקו קישור מלא, שמתחיל ב־https://')
      return
    }
    onChange(text)
    setEditing(false)
  }

  return (
    <section className="panel fin-link">
      <div className="fin-link__text">
        <h2>
          <Icon name="file" size={18} /> הטבלה שלכם
        </h2>
        <p>
          כבר מנהלים כספים בגוגל שיטס או באקסל? שמרו כאן קישור ופתחו אותה מכאן. כדי לא להקליד פעמיים, מסמנים שם, מעתיקים ומדביקים בטבלה למעלה.
        </p>
      </div>
      {editing || !url ? (
        <form className="fin-link__form" onSubmit={submit} noValidate>
          <input
            className="input"
            type="url"
            dir="ltr"
            inputMode="url"
            maxLength={500}
            placeholder="https://docs.google.com/spreadsheets/…"
            aria-label="קישור לטבלה שלכם"
            aria-invalid={Boolean(error) || undefined}
            value={draft}
            onChange={(e) => {
              setDraft(e.target.value)
              setError('')
            }}
          />
          <button type="submit" className="btn btn--sm btn--game" disabled={!draft.trim() && !url}>
            שמירת הקישור
          </button>
          {url && (
            <button
              type="button"
              className="btn btn--sm btn--ghost-light"
              onClick={() => {
                setDraft(url)
                setError('')
                setEditing(false)
              }}
            >
              ביטול
            </button>
          )}
          {error && (
            <span className="fin-link__error" role="alert">
              <Icon name="alert" size={14} /> {error}
            </span>
          )}
        </form>
      ) : (
        <div className="fin-link__saved">
          <a className="btn btn--sm btn--game" href={url} target="_blank" rel="noopener noreferrer">
            <Icon name="external" size={15} /> פתיחת הטבלה שלכם
          </a>
          <bdi dir="ltr" className="fin-link__host">
            {host}
          </bdi>
          <button
            type="button"
            className="btn btn--sm btn--ghost-light"
            onClick={() => {
              setDraft(url)
              setEditing(true)
            }}
          >
            <Icon name="edit" size={14} /> שינוי
          </button>
          <button
            type="button"
            className="btn btn--sm btn--ghost-light"
            onClick={() => {
              setDraft('')
              onChange('')
            }}
          >
            <Icon name="trash" size={14} /> הסרה
          </button>
        </div>
      )}
    </section>
  )
}
