import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AutoTextarea } from '../../components/AutoTextarea'
import { Icon } from '../../components/Icon'
import { Modal } from '../../components/Modal'
import { api, ApiError, errorMessage } from '../../lib/api'
import { formatDateTime } from '../../lib/format'
import type { BroadcastAudience, BroadcastRecipientStatus, BroadcastStatus, BroadcastView, BroadcastWindow } from '../../lib/types'
import { AttachmentMedia, BroadcastAttach } from './BroadcastAttach'
import { KIND_ICON, KIND_LABEL, type Draft } from './broadcastFile'
import './broadcast.css'

// "הודעה לכל המשתתפים" (Yarin, 2026-12-08): a button on every admin page. Yarin or Oran write one message, Adi
// sends it on WhatsApp to every active participant. Three steps, so that no wrong or double message goes out:
// write (with a live preview for one real participant), a test send to the team, and the real send only after the
// exact number of participants is typed in. The server checks all of it again.

const TITLE = 'הודעה לכל המשתתפים'

const STATUS: Record<BroadcastStatus, { label: string; tone: string }> = {
  sending: { label: 'נשלחת עכשיו', tone: 'brand' },
  paused: { label: 'ממתינה לשעות של עדי', tone: 'warn' },
  done: { label: 'הסתיימה', tone: 'success' },
  stopped: { label: 'נעצרה', tone: 'warn' },
  failed: { label: 'נעצרה בגלל תקלה', tone: 'danger' },
}

const RECIPIENT: Record<BroadcastRecipientStatus, string> = {
  queued: 'ממתין/ה',
  sending: 'נשלחת',
  sent: 'נשלחה',
  skipped: 'דולג/ה',
  failed: 'נכשלה',
}

type Preview = { name: string; text: string; unknown: string | null }

function newRequestId(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('')
}

/** The server's rule: other spaces or line breaks are the same text (a test of it still holds). */
const sameText = (text: string) => text.replace(/\s+/g, ' ').trim()

function windowText(w: BroadcastWindow, hours: string): string | null {
  if (w.open || !w.opensAt) return null
  return w.reason === 'quiet'
    ? `עכשיו מחוץ לשעות של עדי (${hours}). אפשר לשלוח מ-${formatDateTime(w.opensAt)}.`
    : `שליחה לכל הרשימה לא תסתיים לפני סוף השעות של עדי (${hours}). אפשר לשלוח מ-${formatDateTime(w.opensAt)}, או להסיר אנשים מהרשימה.`
}

export function BroadcastFab() {
  const [open, setOpen] = useState(false)
  // The draft and its request id stay when the dialog closes; a new id only after a message went out.
  const [text, setText] = useState('')
  const [requestId, setRequestId] = useState(newRequestId)
  // The attached file stays with the draft too. After a send it belongs to that message (kept for the history).
  const [draft, setDraft] = useState<Draft | null>(null)
  const fab = useRef<HTMLButtonElement>(null)
  const wasOpen = useRef(false)

  useEffect(() => {
    if (wasOpen.current && !open) fab.current?.focus()
    wasOpen.current = open
  }, [open])

  const sent = useCallback(() => {
    setText('')
    setDraft((old) => {
      if (old?.local) URL.revokeObjectURL(old.local)
      return null
    })
    setRequestId(newRequestId())
  }, [])

  return (
    <>
      <button ref={fab} type="button" className="bc-fab" aria-label={TITLE} title={TITLE} aria-haspopup="dialog" onClick={() => setOpen(true)}>
        <Icon name="megaphone" size={24} />
      </button>
      {open && <BroadcastDialog text={text} onText={setText} draft={draft} onDraft={setDraft} requestId={requestId} onSent={sent} onClose={() => setOpen(false)} />}
    </>
  )
}

type Props = {
  text: string
  onText: (text: string) => void
  draft: Draft | null
  onDraft: (draft: Draft | null) => void
  requestId: string
  onSent: () => void
  onClose: () => void
}

function BroadcastDialog({ text, onText, draft, onDraft, requestId, onSent, onClose }: Props) {
  const [audience, setAudience] = useState<BroadcastAudience | null>(null)
  const [history, setHistory] = useState<BroadcastView[]>([])
  const [removed, setRemoved] = useState<ReadonlySet<string>>(new Set())
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [busy, setBusy] = useState<'test' | 'send' | 'stop' | null>(null)
  const [previewId, setPreviewId] = useState('')
  const [preview, setPreview] = useState<Preview | null>(null)
  const [testedText, setTestedText] = useState<string | null>(null)
  // The file of the last test: a test with another file (or none) does not open the real send.
  const [testedKey, setTestedKey] = useState<string | null>(null)
  const [attaching, setAttaching] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [typed, setTyped] = useState('')
  const area = useRef<HTMLTextAreaElement>(null)
  const people = useRef<HTMLUListElement>(null)

  const loadAudience = useCallback(async () => {
    try {
      setAudience(await api<BroadcastAudience>('/admin/broadcasts/recipients'))
    } catch (err) {
      setError(errorMessage(err))
    }
  }, [])

  const loadHistory = useCallback(async () => {
    try {
      setHistory((await api<{ broadcasts: BroadcastView[] }>('/admin/broadcasts')).broadcasts)
    } catch {
      // The list of earlier messages is not needed to write a new one.
    }
  }, [])

  useEffect(() => {
    void loadAudience()
    void loadHistory()
    area.current?.focus()
  }, [loadAudience, loadHistory])

  const sending = history.some((b) => b.status === 'sending' || b.status === 'paused')
  useEffect(() => {
    if (!sending) return
    const timer = setInterval(() => void loadHistory(), 3000)
    return () => clearInterval(timer)
  }, [sending, loadHistory])

  const chosen = useMemo(() => audience?.recipients.filter((r) => !removed.has(r.id)) ?? [], [audience, removed])
  const count = chosen.length
  const sample = chosen.find((r) => r.id === previewId) ?? chosen[0] ?? null
  const sampleId = sample?.id ?? ''
  const trimmed = text.trim()
  const max = audience?.max ?? 2000
  const tooLong = trimmed.length > max
  const fileKey = draft?.file.key ?? null
  const tested = testedText !== null && sameText(testedText) === sameText(text) && testedKey === fileKey
  const hasContent = Boolean(trimmed) || Boolean(draft)

  // The live preview comes from the server: the same template code as Adi's own messages.
  useEffect(() => {
    if (!sampleId || !trimmed) return
    const control = new AbortController()
    const timer = setTimeout(() => {
      api<Preview>('/admin/broadcasts/preview', { body: { text, customerId: sampleId }, signal: control.signal })
        .then(setPreview)
        .catch(() => undefined)
    }, 300)
    return () => {
      clearTimeout(timer)
      control.abort()
    }
  }, [text, trimmed, sampleId])
  const shown = trimmed && sample ? preview : null
  const unknown = shown?.unknown ?? null
  // WhatsApp shows a caption under a video, a picture or a PDF (up to 1024 characters). A voice message has none:
  // then the text goes as a second message right after the file (the server makes the same choice).
  const captionMax = audience?.captionMax ?? 1024
  const captionFits = Boolean(draft) && draft?.file.kind !== 'audio' && (shown?.text ?? trimmed).length <= captionMax
  const separate = Boolean(draft) && Boolean(trimmed) && !captionFits
  const attachmentInput = draft ? { key: draft.file.key, name: draft.file.name } : null

  const insert = (token: string, caret: number) => {
    const el = area.current
    const start = el?.selectionStart ?? text.length
    const end = el?.selectionEnd ?? text.length
    onText(text.slice(0, start) + token + text.slice(end))
    requestAnimationFrame(() => {
      el?.focus()
      el?.setSelectionRange(start + caret, start + caret)
    })
  }

  const remove = (id: string, index: number) => {
    setRemoved((old) => new Set([...old, id]))
    setConfirming(false)
    setTyped('')
    // Keep the keyboard focus in the list: the next name, or the one before the last.
    requestAnimationFrame(() => {
      const buttons = people.current?.querySelectorAll('button')
      const next = buttons?.[Math.min(index, buttons.length - 1)]
      if (next) next.focus()
      else area.current?.focus()
    })
  }

  const restore = (id: string) => {
    setRemoved((old) => new Set([...old].filter((x) => x !== id)))
    setConfirming(false)
    setTyped('')
  }

  const runTest = async () => {
    if (!sample || busy) return
    setBusy('test')
    setError(null)
    setNotice(null)
    try {
      const res = await api<{ sent: number }>('/admin/broadcasts/test', { body: { text, customerId: sample.id, attachment: attachmentInput } })
      setTestedText(text)
      setTestedKey(fileKey)
      setNotice(
        `הבדיקה נשלחה לצוות (${res.sent === 1 ? 'מספר אחד' : `${res.sent} מספרים`}) כפי שהיא תיראה אצל ${sample.name}${draft ? `, עם ה${KIND_LABEL[draft.file.kind]}` : ''}. בדקו אותה בוואטסאפ, ואז שלחו לכולם.`,
      )
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(null)
    }
  }

  const send = async () => {
    if (busy || !tested || Number(typed) !== count) return
    setBusy('send')
    setError(null)
    setNotice(null)
    try {
      await api('/admin/broadcasts', {
        body: { requestId, text, attachment: attachmentInput, customerIds: chosen.map((r) => r.id), confirmCount: Number(typed) },
      })
      setNotice(`ההודעה יוצאת עכשיו ל-${count} משתתפים, אחת אחת. אפשר לסגור את החלון: השליחה ממשיכה בשרת.`)
      setConfirming(false)
      setTyped('')
      setTestedText(null)
      setRemoved(new Set())
      setPreview(null)
      onSent()
    } catch (err) {
      setError(errorMessage(err))
      // The server already has this message (a second click, or a retry after a lost answer): start a new draft.
      if (err instanceof ApiError && err.duplicateId) {
        setConfirming(false)
        setTyped('')
        setTestedText(null)
        onSent()
      }
    } finally {
      setBusy(null)
      void loadHistory()
      void loadAudience()
    }
  }

  const stop = async (b: BroadcastView) => {
    if (busy || !window.confirm('לעצור את השליחה? מי שעוד לא קיבל/ה את ההודעה לא יקבל/ה אותה.')) return
    setBusy('stop')
    setError(null)
    try {
      await api(`/admin/broadcasts/${b.id}/stop`, { method: 'POST' })
      setNotice('השליחה נעצרה.')
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(null)
      void loadHistory()
    }
  }

  const closed = audience ? windowText(audience.window, audience.hours) : null
  // Why the real send is not possible yet (the first reason only).
  const blocker = !audience
    ? 'טוען…'
    : !audience.configured
      ? 'Green API לא מוגדר בשרת, ולכן אי אפשר לשלוח.'
      : !audience.sendOn
        ? 'הודעות הוואטסאפ של עדי ללקוחות כבויות בעמוד הוואטסאפ.'
        : sending || audience.busy
          ? 'הודעה אחרת לכל המשתתפים עוד נשלחת.'
          : audience.window.reason === 'quiet' && closed
            ? closed
            : attaching
              ? 'מחכים לסוף ההעלאה או ההקלטה.'
              : !hasContent
                ? 'כתבו את ההודעה, או צרפו סרטון, הקלטה, תמונה או קובץ.'
                : tooLong
                ? `ההודעה ארוכה מדי: עד ${max} תווים.`
                : unknown
                  ? `${unknown} לא מוכר.`
                  : count === 0
                    ? 'אין אף משתתף ברשימה.'
                    : !tested
                      ? 'קודם שלחו בדיקה לצוות (אחרי כל שינוי בנוסח צריך בדיקה חדשה).'
                      : null
  const canTest = Boolean(audience?.configured && audience.testOn && hasContent && !attaching && !tooLong && !unknown && sample && !busy)
  const minutes = audience ? Math.max(1, Math.ceil((count * audience.perMessageMs) / 60_000)) : 0

  const footer = (
    <div className="bc-footer">
      {confirming && !blocker ? (
        <form
          className="bc-confirm"
          onSubmit={(e) => {
            e.preventDefault()
            void send()
          }}
        >
          <label className="bc-confirm__label" htmlFor="bc-count">
            ההודעה תישלח מהוואטסאפ של עדי ל-<strong>{count}</strong> משתתפים. כדי לאשר, הקלידו את המספר {count}:
          </label>
          <div className="bc-confirm__row">
            <input
              id="bc-count"
              className="input bc-confirm__input"
              inputMode="numeric"
              autoComplete="off"
              value={typed}
              onChange={(e) => setTyped(e.target.value.replace(/\D/g, ''))}
              autoFocus
            />
            <button type="submit" className="btn btn--primary" disabled={Boolean(busy) || Number(typed) !== count}>
              {busy === 'send' ? <span className="spinner" aria-hidden="true" /> : <Icon name="send" size={18} />}
              שליחה עכשיו ל-{count} משתתפים
            </button>
            <button type="button" className="btn btn--ghost" onClick={() => setConfirming(false)} disabled={busy === 'send'}>
              ביטול
            </button>
          </div>
        </form>
      ) : (
        <>
          {blocker && <p className="bc-footer__why">{blocker}</p>}
          <div className="bc-footer__row">
            <button type="button" className="btn btn--ghost" onClick={onClose}>
              סגירה
            </button>
            <button type="button" className={`btn ${tested ? 'btn--ghost' : 'btn--primary'}`} onClick={() => void runTest()} disabled={!canTest}>
              {busy === 'test' ? <span className="spinner" aria-hidden="true" /> : <Icon name={tested ? 'check' : 'eye'} size={18} />}
              {tested ? 'בדיקה נוספת לצוות' : '2. שליחת בדיקה לצוות'}
            </button>
            <button
              type="button"
              className="btn btn--primary"
              onClick={() => {
                setTyped('')
                setConfirming(true)
              }}
              disabled={Boolean(blocker) || Boolean(busy)}
            >
              <Icon name="send" size={18} /> 3. שליחה ל-{count} משתתפים…
            </button>
          </div>
        </>
      )}
    </div>
  )

  return (
    <Modal open onClose={onClose} title={TITLE} size="lg" footer={footer}>
      <div className="bc">
        <div className="alert alert--info bc-from">
          <Icon name="megaphone" size={18} />
          <span>
            ההודעה יוצאת <strong>מהוואטסאפ של עדי</strong>, לכל משתתף/ת בנפרד (לא בקבוצה), כמה שניות בין הודעה להודעה
            {count > 0 ? ` (${minutes === 1 ? 'עד דקה' : `כ-${minutes} דקות`} לכולם)` : ''}. תשובות נכנסות לשיחה של עדי עם כל אחד/ת. שעות השליחה: {audience?.hours ?? '…'}.
          </span>
        </div>

        {error && (
          <div className="alert alert--error" role="alert">
            <Icon name="alert" size={18} /> {error}
          </div>
        )}
        {notice && (
          <div className="alert alert--info" role="status">
            <Icon name="check" size={18} /> {notice}
          </div>
        )}
        {audience && !audience.configured && (
          <div className="alert alert--error">
            <Icon name="alert" size={18} /> Green API לא מוגדר בשרת הזה: אפשר לכתוב ולראות תצוגה מקדימה, אבל לא לשלוח.
          </div>
        )}
        {audience?.configured && !audience.testOn && (
          <div className="alert alert--error">
            <Icon name="alert" size={18} /> שליחת הבדיקה לצוות משתמשת ב"עדכונים מעדי". הפעילו אותם בעמוד הוואטסאפ.
          </div>
        )}
        {closed && audience?.window.reason === 'late' && (
          <div className="alert alert--info">
            <Icon name="clock" size={18} /> {closed}
          </div>
        )}

        <section className="bc-section" aria-labelledby="bc-step1">
          <h3 id="bc-step1" className="bc-section__title">
            <span className="bc-step">1</span> ההודעה
          </h3>
          <label className="field">
            <span className="field__label visually-hidden">הנוסח של ההודעה</span>
            <AutoTextarea
              ref={area}
              className="textarea bc-text"
              rows={6}
              value={text}
              maxLength={max + 200}
              onChange={(e) => {
                onText(e.target.value)
                setConfirming(false)
              }}
              aria-invalid={tooLong || Boolean(unknown)}
              aria-describedby="bc-text-hint"
              placeholder="היי {שם}! ..."
            />
          </label>
          <div className="bc-tools" id="bc-text-hint">
            <span className={`bc-count${tooLong ? ' is-over' : ''}`}>
              {trimmed.length}/{max}
            </span>
            <button type="button" className="chip bc-chip" onClick={() => insert('{שם}', 4)}>
              + {'{שם}'} שם פרטי
            </button>
            <button type="button" className="chip bc-chip" onClick={() => insert('{|}', 1)}>
              + {'{זכר|נקבה}'}
            </button>
            <span className="adm-muted bc-small">למשל {'{מוכן|מוכנה}'}: המילה הראשונה לגברים, השנייה לנשים.</span>
          </div>
          <BroadcastAttach
            draft={draft}
            onDraft={(next) => {
              onDraft(next)
              setConfirming(false)
            }}
            max={audience?.fileMax ?? 100_000_000}
            enabled={audience?.files ?? true}
            onError={setError}
            onBusy={setAttaching}
          />
          {unknown && (
            <p className="bc-warn" role="alert">
              {unknown} לא מוכר, והוא היה נשלח כמו שהוא. אפשר להשתמש ב: {(audience?.placeholders ?? []).join(' ')}
            </p>
          )}
        </section>

        <section className="bc-section" aria-labelledby="bc-preview">
          <div className="bc-section__head">
            <h3 id="bc-preview" className="bc-section__title">
              תצוגה מקדימה
            </h3>
            {chosen.length > 0 && (
              <label className="bc-inline">
                <span>אצל</span>
                <select className="select" value={sampleId} onChange={(e) => setPreviewId(e.target.value)}>
                  {chosen.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
          <div className="bc-phone">
            {draft && (
              <div className={`bc-bubble bc-bubble--media bc-bubble--${draft.file.kind}`}>
                <AttachmentMedia file={draft.file} src={draft.local ?? draft.file.url} />
                {captionFits && trimmed && (
                  <p className="bc-bubble__caption" aria-live="polite">
                    {shown?.text ?? ''}
                  </p>
                )}
              </div>
            )}
            {(!draft || separate) && (
              <p className="bc-bubble" aria-live="polite">
                {shown?.text || <span className="adm-muted">ההודעה, כפי שהמשתתף/ת יקבל/ו אותה, תופיע כאן.</span>}
              </p>
            )}
            {separate && (
              <span className="bc-phone__note">
                {draft?.file.kind === 'audio'
                  ? 'להודעה קולית אין כיתוב בוואטסאפ: הטקסט יישלח כהודעה נפרדת מיד אחרי ההקלטה.'
                  : `הטקסט ארוך מ-${captionMax} תווים, ולכן הוא יישלח כהודעה נפרדת מיד אחרי הקובץ.`}
              </span>
            )}
            <span className="bc-phone__from">מאת: עדי (הוואטסאפ של התוכנית)</span>
          </div>
        </section>

        <section className="bc-section" aria-labelledby="bc-to">
          <div className="bc-section__head">
            <h3 id="bc-to" className="bc-section__title">
              נמענים: {audience ? count : '…'}
            </h3>
            {removed.size > 0 && (
              <button type="button" className="btn btn--ghost btn--sm" onClick={() => setRemoved(new Set())}>
                <Icon name="refresh" size={16} /> החזרת כולם ({removed.size})
              </button>
            )}
          </div>
          <p className="adm-muted bc-small">כל הלקוחות הפעילים שיש להם מספר וואטסאפ. אפשר להסיר אנשים מהרשימה של ההודעה הזאת.</p>
          {!audience ? (
            <span className="spinner" aria-label="טוען" />
          ) : (
            <ul className="bc-people" ref={people} aria-label="מי יקבל את ההודעה">
              {chosen.map((r, i) => (
                <li key={r.id} className="bc-person">
                  {r.name}
                  <button type="button" className="bc-person__x" aria-label={`הסרת ${r.name} מהרשימה`} title="הסרה מהרשימה" onClick={() => remove(r.id, i)}>
                    <Icon name="x" size={14} />
                  </button>
                </li>
              ))}
            </ul>
          )}
          {removed.size > 0 && audience && (
            <details className="bc-details">
              <summary>הוסרו מהרשימה ({removed.size})</summary>
              <ul className="bc-list">
                {audience.recipients
                  .filter((r) => removed.has(r.id))
                  .map((r) => (
                    <li key={r.id}>
                      {r.name}{' '}
                      <button type="button" className="btn btn--ghost btn--sm" onClick={() => restore(r.id)}>
                        החזרה
                      </button>
                    </li>
                  ))}
              </ul>
            </details>
          )}
          {audience && (audience.excluded.length > 0 || audience.inactive > 0) && (
            <details className="bc-details">
              <summary>לא יקבלו את ההודעה ({audience.excluded.length + audience.inactive})</summary>
              <ul className="bc-list">
                {audience.excluded.map((x) => (
                  <li key={x.id}>
                    {x.name} <span className="adm-muted">· {x.reason}</span>
                  </li>
                ))}
                {audience.inactive > 0 && <li className="adm-muted">{audience.inactive} לקוחות לא פעילים</li>}
              </ul>
            </details>
          )}
        </section>

        <section className="bc-section" aria-labelledby="bc-history">
          <h3 id="bc-history" className="bc-section__title">
            הודעות אחרונות לכולם
          </h3>
          {history.length === 0 ? (
            <p className="adm-muted bc-small">עוד לא נשלחו הודעות לכולם.</p>
          ) : (
            <ul className="bc-history">
              {history.map((b) => (
                <li key={b.id} className="bc-item">
                  <div className="bc-item__head">
                    <span className={`chip chip--${STATUS[b.status].tone}`}>{STATUS[b.status].label}</span>
                    {b.attachment && (
                      <span className="bc-item__media" title={b.attachment.name}>
                        <Icon name={KIND_ICON[b.attachment.kind]} size={14} /> {KIND_LABEL[b.attachment.kind]}
                      </span>
                    )}
                    <span className="adm-muted bc-small">
                      {formatDateTime(b.createdAt)} · {b.by}
                    </span>
                    {(b.status === 'sending' || b.status === 'paused') && (
                      <button type="button" className="btn btn--ghost btn--sm bc-item__stop" onClick={() => void stop(b)} disabled={Boolean(busy)}>
                        <Icon name="pause" size={14} /> עצירה
                      </button>
                    )}
                  </div>
                  <p className="bc-item__counts">
                    נשלחה ל-{b.counts.sent} מתוך {b.counts.total}
                    {b.counts.failed > 0 && <span className="bc-bad"> · נכשלו {b.counts.failed}</span>}
                    {b.counts.skipped > 0 && <> · דולגו {b.counts.skipped}</>}
                    {b.counts.queued > 0 && <> · ממתינות {b.counts.queued}</>}
                  </p>
                  {b.status === 'paused' && b.holdUntil && <p className="bc-small">ממשיכה לבד ב-{formatDateTime(b.holdUntil)}.</p>}
                  {b.note && <p className="adm-muted bc-small">{b.note}</p>}
                  <details className="bc-details">
                    <summary>{b.attachment ? 'הנוסח, הקובץ ומי קיבל' : 'הנוסח ומי קיבל'}</summary>
                    {b.attachment && (
                      <div className="bc-item__file">
                        <AttachmentMedia file={b.attachment} src={b.attachment.url} />
                      </div>
                    )}
                    {b.text && <p className="bc-item__text">{b.text}</p>}
                    <ul className="bc-list">
                      {b.recipients.map((r) => (
                        <li key={r.customerId}>
                          <span className={`bc-dot bc-dot--${r.status}`} aria-hidden="true" /> {r.name} · {RECIPIENT[r.status]}
                          {r.reason && <span className="adm-muted"> · {r.reason}</span>}
                        </li>
                      ))}
                    </ul>
                  </details>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </Modal>
  )
}
