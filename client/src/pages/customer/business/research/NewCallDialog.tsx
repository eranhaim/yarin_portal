import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Icon } from '../../../../components/Icon'
import { Modal } from '../../../../components/Modal'
import { api, ApiError, errorMessage } from '../../../../lib/api'
import { formatBytes } from '../../../../lib/format'
import { formatDay, KIND_LABELS, today, WHO_LABELS, type Call, type CallKind, type CallWho, type ResearchHome } from '../../../../lib/research'
import { contentTypeOf, putFile } from '../../../../lib/upload'

// A new call: a research call or a sales call, in one of three ways: record it here, upload a recording, or paste
// its transcript. A recording needs the customer's word that everyone in the call knows about it and agrees.
// The recording goes straight from the browser to the private bucket; then the server writes it down.

type Way = 'record' | 'upload' | 'text'
type Props = { home: ResearchHome; kind: CallKind; leadId: string | null; onClose: () => void; onCreated: (id: string) => void }

const ACCEPT = 'audio/*,video/mp4,video/quicktime,video/webm,.mp3,.m4a,.wav,.ogg,.opus,.aac,.amr,.flac,.mp4,.mov,.webm'
const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`

export function NewCallDialog({ home, kind: firstKind, leadId, onClose, onCreated }: Props) {
  const [kind, setKind] = useState<CallKind>(firstKind)
  const [title, setTitle] = useState('')
  const [on, setOn] = useState(today())
  const [who, setWho] = useState<CallWho>('')
  const [lead, setLead] = useState(leadId && home.leads.some((l) => l.id === leadId) ? leadId : '')
  const [way, setWay] = useState<Way>(home.recording ? 'record' : 'text')
  const [consent, setConsent] = useState(false)
  const canRead = home.ai && home.usage.left > 0
  const [analyze, setAnalyze] = useState(canRead)
  const [file, setFile] = useState<File | null>(null)
  const [transcript, setTranscript] = useState('')
  const [busy, setBusy] = useState(false)
  const [uploaded, setUploaded] = useState<number | null>(null)
  const [error, setError] = useState('')
  const [fields, setFields] = useState<Record<string, string>>({})
  const recorder = useRecorder()
  const maxMb = Math.round(home.limits.bytes / 1024 ** 2)

  const pick = (chosen: File | null) => {
    setError('')
    setFile(null)
    if (!chosen) return
    if (chosen.size > home.limits.bytes) {
      setError(`ההקלטה גדולה מדי (עד ${maxMb}MB). אפשר לחתוך אותה, או להדביק את התמלול.`)
      return
    }
    setFile(chosen)
  }

  const ready = way === 'text' ? transcript.trim().length >= 40 : way === 'upload' ? Boolean(file) && consent : recorder.state === 'done' && consent

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setError('')
    setFields({})
    setBusy(true)
    const base = { kind, title: title.trim() || `${KIND_LABELS[kind]} ${formatDay(on)}`, on, who: kind === 'research' ? who : '', leadId: kind === 'sales' && lead ? lead : null, analyze: analyze && canRead }
    /** The call that waits for its file: when the upload fails it is removed, so nothing half-made stays. */
    let waiting = ''
    try {
      if (way === 'text') {
        const res = await api<{ call: Call }>('/me/research/calls', { body: { ...base, source: 'text', transcript } })
        onCreated(res.call.id)
        return
      }
      const recording = way === 'record' ? recorder.file() : file
      if (!recording) throw new Error(way === 'record' ? 'הקליטו את השיחה קודם' : 'בחרו קובץ')
      const contentType = way === 'record' ? recording.type || 'audio/webm' : contentTypeOf(recording, 'video')
      const res = await api<{ call: Call; upload: { url: string; headers: Record<string, string> } }>('/me/research/calls', {
        body: { ...base, source: way, consent: true, name: recording.name, contentType, size: recording.size },
      })
      waiting = res.call.id
      setUploaded(0)
      await putFile(res.upload.url, recording, res.upload.headers, setUploaded)
      waiting = ''
      await api(`/me/research/calls/${res.call.id}/start`, { body: { analyze: base.analyze } })
      onCreated(res.call.id)
    } catch (err) {
      if (waiting) void api(`/me/research/calls/${waiting}`, { method: 'DELETE' }).catch(() => undefined)
      setError(errorMessage(err))
      if (err instanceof ApiError) setFields(err.fields)
    } finally {
      setBusy(false)
      setUploaded(null)
    }
  }

  const ways: { id: Way; label: string; icon: 'mic' | 'upload' | 'file'; off?: boolean }[] = [
    { id: 'record', label: 'הקלטה עכשיו', icon: 'mic', off: !home.recording },
    { id: 'upload', label: 'העלאת הקלטה', icon: 'upload', off: !home.recording },
    { id: 'text', label: 'הדבקת תמלול', icon: 'file' },
  ]

  return (
    <Modal
      open
      onClose={busy ? () => undefined : onClose}
      size="lg"
      title="שיחה חדשה"
      footer={
        <>
          <span className="rs-new__spacer" />
          <button type="button" className="btn btn--ghost-light" onClick={onClose} disabled={busy}>
            ביטול
          </button>
          <button type="submit" form="rs-new-form" className="btn btn--game" disabled={busy || !ready}>
            {busy ? <span className="spinner" /> : <Icon name="check" size={16} />}
            {uploaded !== null ? `מעלים… ${Math.round(uploaded * 100)}%` : way === 'text' ? 'שמירת השיחה' : 'שמירה ותמלול'}
          </button>
        </>
      }
    >
      <form id="rs-new-form" className="rs-new" onSubmit={(e) => void submit(e)} noValidate>
        {error && (
          <p className="alert alert--error" role="alert">
            <Icon name="alert" size={18} />
            {error}
          </p>
        )}

        <div className="rs-new__kinds" role="radiogroup" aria-label="סוג השיחה">
          {(['research', 'sales'] as const).map((k) => (
            <button key={k} type="button" role="radio" aria-checked={kind === k} className={`rs-new__kind${kind === k ? ' is-on' : ''}`} onClick={() => setKind(k)}>
              <Icon name={k === 'sales' ? 'briefcase' : 'search'} size={18} />
              <span>
                <b>{KIND_LABELS[k]}</b>
                <small>{k === 'research' ? 'שיחה עם מישהו מקהל היעד, כדי להבין אותו' : 'שיחה עם ליד, לפני או אחרי סגירה'}</small>
              </span>
            </button>
          ))}
        </div>

        <div className="rs-new__grid">
          <label className="field rs-new__wide">
            <span className="field__label">
              שם השיחה <small>(לא חובה)</small>
            </span>
            <input className="input" value={title} maxLength={home.limits.title} placeholder="שם שיזכיר לכם עם מי דיברתם" onChange={(e) => setTitle(e.target.value)} aria-invalid={fields.title ? true : undefined} />
            {fields.title && <span className="field__error">{fields.title}</span>}
          </label>
          <label className="field">
            <span className="field__label">מתי הייתה</span>
            <input className="input" type="date" value={on} max={today()} onChange={(e) => setOn(e.target.value)} required />
          </label>
          {kind === 'research' ? (
            <label className="field">
              <span className="field__label">עם מי דיברתם</span>
              <select className="input" value={who} onChange={(e) => setWho(e.target.value as CallWho)}>
                {(['', 'current', 'past', 'potential'] as const).map((w) => (
                  <option key={w} value={w}>
                    {WHO_LABELS[w]}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <label className="field">
              <span className="field__label">
                ליד ב-CRM <small>(לא חובה)</small>
              </span>
              <select className="input" value={lead} onChange={(e) => setLead(e.target.value)} aria-invalid={fields.leadId ? true : undefined}>
                <option value="">בלי שיוך לליד</option>
                {home.leads.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>

        <div className="rs-new__ways" role="tablist" aria-label="איך מוסיפים את השיחה">
          {ways.map((w) => (
            <button key={w.id} type="button" role="tab" aria-selected={way === w.id} className={`rs-new__way${way === w.id ? ' is-on' : ''}`} disabled={w.off || busy} onClick={() => setWay(w.id)}>
              <Icon name={w.icon} size={16} />
              {w.label}
            </button>
          ))}
        </div>
        {!home.recording && <p className="field__hint">אי אפשר לשמור הקלטות כאן כרגע, אז מדביקים תמלול או סיכום מפורט של השיחה.</p>}

        {way === 'record' && <Recorder recorder={recorder} maxSeconds={home.limits.seconds} />}

        {way === 'upload' && (
          <div className="rs-new__upload">
            <label className="rs-new__drop">
              <input type="file" accept={ACCEPT} onChange={(e) => pick(e.target.files?.[0] ?? null)} disabled={busy} />
              <Icon name="upload" size={22} />
              {file ? (
                <span>
                  <b>{file.name}</b>
                  <small>{formatBytes(file.size)} · לחצו כדי להחליף</small>
                </span>
              ) : (
                <span>
                  <b>בחרו הקלטה מהמכשיר</b>
                  <small>קול או וידאו (mp3, m4a, wav, mp4 ועוד), עד {maxMb}MB ועד שעתיים</small>
                </span>
              )}
            </label>
          </div>
        )}

        {way === 'text' && (
          <label className="field">
            <span className="field__label">התמלול של השיחה</span>
            <textarea
              className="input rs-new__text"
              rows={8}
              value={transcript}
              maxLength={home.limits.transcript}
              placeholder="הדביקו כאן את התמלול, או סיכום מפורט של מה שנאמר. עדיף במילים של מי שדיברתם איתו."
              onChange={(e) => setTranscript(e.target.value)}
              aria-invalid={fields.transcript ? true : undefined}
            />
            {fields.transcript ? <span className="field__error">{fields.transcript}</span> : <span className="field__hint">אין צורך בשמות מלאים או במספרי טלפון. רק מה שנאמר.</span>}
          </label>
        )}

        {way !== 'text' && (
          <label className={`rs-check${fields.consent ? ' is-bad' : ''}`}>
            <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
            <span>
              <b>כל המשתתפים יודעים שהשיחה מוקלטת ומסכימים לכך.</b>
              <small>ההקלטה נשמרת באופן פרטי. רק אתם והצוות המלווה יכולים לפתוח אותה, ואפשר למחוק אותה בכל רגע.</small>
            </span>
          </label>
        )}

        {home.ai ? (
          <label className="rs-check">
            <input type="checkbox" checked={analyze && canRead} disabled={!canRead} onChange={(e) => setAnalyze(e.target.checked)} />
            <span>
              <b>לנתח את השיחה ב-AI{way === 'text' ? '' : ' אחרי התמלול'}</b>
              <small>
                {canRead
                  ? 'המערכת תציע כאבים, אמונות, התנגדויות, רצונות, ניסיונות וציטוטים. שום דבר לא נכנס לאווטאר בלי אישור שלכם.'
                  : 'ניצלתם את ניתוחי ה-AI של החודש. השיחה תישמר, ואפשר להוסיף ממנה ממצאים ידנית.'}
              </small>
            </span>
          </label>
        ) : (
          <p className="field__hint">הבינה המלאכותית לא זמינה כרגע. השיחה תישמר, ואפשר להוסיף ממנה ממצאים ידנית.</p>
        )}
      </form>
    </Modal>
  )
}

// ---------- Recording in the browser ----------

type RecorderState = 'idle' | 'asking' | 'recording' | 'done' | 'denied' | 'unsupported'
/** Why the microphone did not open: each reason has its own way out. */
type Problem = 'blocked' | 'nomic' | 'busy' | 'failed'

/** WhatsApp, Instagram, Facebook and TikTok open links in their own small browser, which often cannot record. */
const inApp = () => typeof navigator !== 'undefined' && /FBAN|FBAV|Instagram|WhatsApp|TikTok|Line\/|; wv\)/i.test(navigator.userAgent)

const problemOf = (err: unknown): Problem => {
  const name = err instanceof DOMException || err instanceof Error ? err.name : ''
  if (name === 'NotAllowedError' || name === 'SecurityError' || name === 'PermissionDeniedError') return 'blocked'
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError' || name === 'OverconstrainedError') return 'nomic'
  if (name === 'NotReadableError' || name === 'TrackStartError' || name === 'AbortError') return 'busy'
  return 'failed'
}

function useRecorder() {
  const supported = typeof window !== 'undefined' && typeof window.MediaRecorder !== 'undefined' && Boolean(navigator.mediaDevices?.getUserMedia)
  const [state, setState] = useState<RecorderState>(supported ? 'idle' : 'unsupported')
  const [seconds, setSeconds] = useState(0)
  const [url, setUrl] = useState<string | null>(null)
  const [problem, setProblem] = useState<Problem | null>(null)
  const media = useRef<MediaRecorder | null>(null)
  const stream = useRef<MediaStream | null>(null)
  const chunks = useRef<Blob[]>([])
  const blob = useRef<Blob | null>(null)
  const timer = useRef<number | null>(null)
  const startedAt = useRef(0)

  const release = () => {
    if (timer.current !== null) window.clearInterval(timer.current)
    timer.current = null
    stream.current?.getTracks().forEach((t) => t.stop())
    stream.current = null
  }

  // Leaving the window in the middle of a recording frees the microphone.
  useEffect(
    () => () => {
      if (media.current && media.current.state !== 'inactive') media.current.stop()
      release()
    },
    [],
  )
  useEffect(() => () => void (url && URL.revokeObjectURL(url)), [url])

  const start = async () => {
    if (!supported) return
    setState('asking')
    setProblem(null)
    try {
      let s: MediaStream
      try {
        s = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } })
      } catch (err) {
        // Some devices refuse the sound options: then the plain microphone.
        if (problemOf(err) === 'blocked') throw err
        s = await navigator.mediaDevices.getUserMedia({ audio: true })
      }
      stream.current = s
      const type = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'].find((t) => MediaRecorder.isTypeSupported?.(t))
      let rec: MediaRecorder
      try {
        // Speech needs little: a small file uploads fast also on a phone.
        rec = new MediaRecorder(s, { ...(type ? { mimeType: type } : {}), audioBitsPerSecond: 48_000 })
      } catch {
        // An older browser that refuses the options records with its own.
        rec = new MediaRecorder(s)
      }
      chunks.current = []
      rec.ondataavailable = (e) => e.data.size > 0 && chunks.current.push(e.data)
      rec.onstop = () => {
        blob.current = new Blob(chunks.current, { type: rec.mimeType || type || 'audio/webm' })
        setUrl(URL.createObjectURL(blob.current))
        setState('done')
        release()
      }
      media.current = rec
      rec.start(1000)
      startedAt.current = Date.now()
      setSeconds(0)
      timer.current = window.setInterval(() => setSeconds(Math.floor((Date.now() - startedAt.current) / 1000)), 500)
      setState('recording')
    } catch (err) {
      release()
      setProblem(problemOf(err))
      setState('denied')
    }
  }

  const stop = () => {
    if (media.current && media.current.state !== 'inactive') media.current.stop()
  }

  const reset = () => {
    blob.current = null
    setUrl(null)
    setSeconds(0)
    setProblem(null)
    setState(supported ? 'idle' : 'unsupported')
  }

  /** The recording as a file to upload. */
  const file = (): File | null => {
    const b = blob.current
    if (!b) return null
    const ext = b.type.includes('mp4') ? 'm4a' : b.type.includes('ogg') ? 'ogg' : 'webm'
    return new File([b], `call-${today()}.${ext}`, { type: b.type.split(';')[0] || 'audio/webm' })
  }

  return { state, problem, seconds, url, start, stop, reset, file }
}

function Recorder({ recorder, maxSeconds }: { recorder: ReturnType<typeof useRecorder>; maxSeconds: number }) {
  const { state, seconds, url } = recorder
  // The server writes down up to two hours: the recording stops there by itself.
  useEffect(() => {
    if (state === 'recording' && seconds >= maxSeconds) recorder.stop()
  }, [state, seconds, maxSeconds, recorder])

  if (state === 'unsupported') {
    return inApp() ? <OpenOutside /> : <p className="alert alert--info">הדפדפן הזה לא מאפשר להקליט. פתחו את האתר ב-Chrome או ב-Safari, או הקליטו במכשיר והעלו את הקובץ.</p>
  }
  return (
    <div className={`rs-rec rs-rec--${state}`}>
      {state === 'done' && url ? (
        <>
          <audio className="rs-rec__audio" controls src={url} />
          <div className="rs-rec__row">
            <span className="rs-rec__time">
              <Icon name="check" size={16} /> הוקלטו {clock(seconds)}
            </span>
            <button type="button" className="btn btn--sm btn--ghost-light" onClick={recorder.reset}>
              <Icon name="refresh" size={15} /> הקלטה מחדש
            </button>
          </div>
        </>
      ) : state === 'recording' ? (
        <div className="rs-rec__row">
          <span className="rs-rec__live" role="status">
            <i /> מקליטים · {clock(seconds)}
          </span>
          <button type="button" className="btn btn--game" onClick={recorder.stop}>
            <Icon name="pause" size={16} /> סיום ההקלטה
          </button>
        </div>
      ) : (
        <>
          <button type="button" className="rs-rec__start" onClick={() => void recorder.start()} disabled={state === 'asking'}>
            <span className="rs-rec__dot">
              <Icon name="mic" size={22} />
            </span>
            <span>
              <b>{state === 'asking' ? 'מבקשים גישה למיקרופון…' : 'התחלת הקלטה'}</b>
              <small>שיחת טלפון: שימו על רמקול ליד המכשיר הזה. שיחת זום: הקליטו בזום, והעלו את הקובץ.</small>
            </span>
          </button>
          {state === 'denied' && (inApp() ? <OpenOutside /> : <p className="field__error">{PROBLEMS[recorder.problem ?? 'failed']}</p>)}
        </>
      )}
    </div>
  )
}

const PROBLEMS: Record<Problem, string> = {
  blocked: 'הדפדפן חוסם את המיקרופון. לחצו על סמל המנעול ליד כתובת האתר, אפשרו "מיקרופון" ונסו שוב. באייפון: הגדרות ← Safari ← מיקרופון ← לאפשר.',
  nomic: 'לא נמצא מיקרופון במכשיר הזה. חברו מיקרופון או אוזניות ונסו שוב, או העלו הקלטה קיימת.',
  busy: 'המיקרופון תפוס באפליקציה אחרת, למשל בשיחת טלפון או בזום פעילים באותו מכשיר. סגרו אותה ונסו שוב, או הקליטו במכשיר אחר והעלו את הקובץ.',
  failed: 'לא הצלחנו להתחיל להקליט בדפדפן הזה. נסו ב-Chrome או ב-Safari, או העלו הקלטה קיימת.',
}

/** In WhatsApp's (or Instagram's) own browser: the way out is the real browser, with the link ready to paste. */
function OpenOutside() {
  const [copied, setCopied] = useState(false)
  const copy = () => {
    void navigator.clipboard?.writeText(window.location.href).then(() => setCopied(true), () => undefined)
  }
  return (
    <p className="alert alert--info">
      הדפדפן של WhatsApp (או של אינסטגרם) לא מאפשר להקליט. פתחו את הקישור ב-Chrome או ב-Safari: לחצו על שלוש הנקודות ובחרו "פתיחה בדפדפן", או העתיקו את הקישור.{' '}
      <button type="button" className="btn btn--sm btn--ghost-light" onClick={copy}>
        <Icon name={copied ? 'check' : 'file'} size={14} /> {copied ? 'הקישור הועתק' : 'העתקת הקישור'}
      </button>
    </p>
  )
}
