import { useEffect, useRef, useState } from 'react'
import { Icon } from '../../components/Icon'
import { api, errorMessage } from '../../lib/api'
import { contentTypeOf, putFile } from '../../lib/upload'
import type { AdiOwner } from '../../lib/types'
import { WITH } from './adiParts'

// The AI summary of a meeting (PDF task 48): the mentor pastes the transcript or uploads the recording, confirms the
// participant's consent, and the AI fills the summary form. The mentor checks and saves; nothing is sent before that.

export type DraftFields = {
  workedOn: string
  decisions: string
  problem: string
  tasks: string[]
  due: string
  goal: string
  personal: string
  nextMeeting: string
  check: string[]
}

type Draft = {
  id: string
  day: string
  with: AdiOwner
  source: 'text' | 'recording'
  fileName: string
  status: 'uploading' | 'listening' | 'writing' | 'ready' | 'failed'
  progress: number
  seconds: number
  error: string
  transcript: string
  draft: DraftFields | null
  createdAt: string
}

type Status = { ai: boolean; recordings: boolean; etaPerHour: number }

const TRANSCRIPT_FILES = '.txt,.vtt,.srt,text/plain'
const RECORDING_FILES = 'audio/*,video/*,.m4a,.mp3,.mp4,.wav,.webm,.ogg,.aac,.amr,.mov'

/** "WEBVTT", cue numbers and times out of a subtitles file: only the words stay. */
function subtitlesToText(text: string): string {
  if (!/-->/.test(text)) return text
  return text
    .split(/\r?\n/)
    .filter((line) => line.trim() && line.trim() !== 'WEBVTT' && !/^\d+$/.test(line.trim()) && !/-->/.test(line) && !/^NOTE\b/.test(line))
    .join('\n')
}

const minutes = (seconds: number) => Math.max(1, Math.round(seconds / 60))

export function MeetingDraftBox({ customerId, day, person, onDraft }: { customerId: string; day: string; person: AdiOwner; onDraft: (fields: DraftFields) => void }) {
  const [open, setOpen] = useState(false)
  const [status, setStatus] = useState<Status | null>(null)
  const [mode, setMode] = useState<'text' | 'recording'>('text')
  const [transcript, setTranscript] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [consent, setConsent] = useState(false)
  const [upload, setUpload] = useState<number | null>(null)
  const [job, setJob] = useState<Draft | null>(null)
  const [recent, setRecent] = useState<Draft[]>([])
  const [error, setError] = useState<string | null>(null)
  const used = useRef<string | null>(null)

  useEffect(() => {
    if (!open || status) return
    void Promise.all([api<Status>('/admin/adi/meeting-drafts/status'), api<{ drafts: Draft[] }>(`/admin/adi/customers/${customerId}/meeting-drafts`)])
      .then(([s, r]) => {
        setStatus(s)
        setRecent(r.drafts.filter((d) => d.status === 'ready' || d.status === 'listening' || d.status === 'writing'))
      })
      .catch((err: unknown) => setError(errorMessage(err)))
  }, [open, status, customerId])

  // While the recording is written down and the AI writes, the draft is checked every few seconds.
  const working = job !== null && (job.status === 'listening' || job.status === 'writing')
  useEffect(() => {
    if (!working || !job) return
    const timer = window.setInterval(() => {
      void api<{ draft: Draft }>(`/admin/adi/meeting-drafts/${job.id}`)
        .then((r) => setJob(r.draft))
        .catch(() => undefined)
    }, 4000)
    return () => window.clearInterval(timer)
  }, [working, job])

  // A finished draft fills the form once.
  useEffect(() => {
    if (job?.status === 'ready' && job.draft && used.current !== job.id) {
      used.current = job.id
      onDraft(job.draft)
    }
  }, [job, onDraft])

  const busy = upload !== null || working

  const start = async () => {
    setError(null)
    if (!consent) {
      setError('צריך לסמן שהמשתתף/ת הסכים/ה להקלטה ולסיכום.')
      return
    }
    try {
      if (mode === 'text') {
        const r = await api<{ draft: Draft }>(`/admin/adi/customers/${customerId}/meeting-drafts`, { body: { source: 'text', day, with: person, consent: true, transcript } })
        setJob(r.draft)
        return
      }
      if (!file) return
      const contentType = contentTypeOf(file)
      const place = await api<{ draft: Draft; upload: { url: string; headers: Record<string, string> } }>(`/admin/adi/customers/${customerId}/meeting-drafts`, {
        body: { source: 'recording', day, with: person, consent: true, name: file.name, contentType, size: file.size },
      })
      setUpload(0)
      await putFile(place.upload.url, file, place.upload.headers, setUpload)
      setUpload(null)
      const r = await api<{ draft: Draft }>(`/admin/adi/meeting-drafts/${place.draft.id}/start`, { method: 'POST' })
      setJob(r.draft)
    } catch (err) {
      setUpload(null)
      setError(errorMessage(err))
    }
  }

  const readFile = (f: File | undefined) => {
    if (!f) return
    void f.text().then((text) => setTranscript(subtitlesToText(text).slice(0, 200_000)))
  }

  if (!open) {
    return (
      <button type="button" className="mdr-open" onClick={() => setOpen(true)}>
        <Icon name="sparkles" size={16} />
        <span>
          <b>לכתוב טיוטה מהפגישה עם AI</b>
          <small>מדביקים תמלול או מעלים הקלטה, וה-AI ממלא את השדות. אתם בודקים ושומרים.</small>
        </span>
      </button>
    )
  }

  return (
    <section className="mdr" aria-label="טיוטת סיכום מתמלול או מהקלטה">
      <header className="mdr__head">
        <Icon name="sparkles" size={16} />
        <b>טיוטת סיכום עם AI</b>
        <button type="button" className="icon-btn" title="סגירה" aria-label="סגירת הטיוטה" onClick={() => setOpen(false)} disabled={busy}>
          <Icon name="x" size={15} />
        </button>
      </header>

      {status && !status.ai ? (
        <p className="adi-hint">ה-AI לא מחובר בשרת הזה, ולכן אין כאן טיוטות.</p>
      ) : job && job.status !== 'failed' ? (
        <JobState job={job} etaPerHour={status?.etaPerHour ?? 0} onAgain={() => setJob(null)} />
      ) : (
        <>
          {recent.length > 0 && (
            <div className="mdr__recent">
              <span>טיוטות קודמות:</span>
              {recent.map((d) => (
                <button key={d.id} type="button" className="adm-link-btn" onClick={() => setJob(d)}>
                  {d.day.split('-').reverse().join('.')} · {d.source === 'recording' ? d.fileName || 'הקלטה' : 'תמלול'}
                </button>
              ))}
            </div>
          )}
          <div className="mdr__tabs" role="tablist">
            <button type="button" role="tab" aria-selected={mode === 'text'} className={mode === 'text' ? 'is-on' : ''} onClick={() => setMode('text')}>
              <Icon name="file" size={14} /> תמלול
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'recording'}
              className={mode === 'recording' ? 'is-on' : ''}
              onClick={() => setMode('recording')}
              disabled={status !== null && !status.recordings}
              title={status && !status.recordings ? 'אין כאן זיהוי דיבור. אפשר להדביק תמלול.' : undefined}
            >
              <Icon name="mic" size={14} /> הקלטה
            </button>
          </div>

          {mode === 'text' ? (
            <label className="field">
              <span className="field__label">
                התמלול של הפגישה <small>(מזום, מגוגל מיט או מכל אפליקציה. אפשר גם לבחור קובץ txt, vtt או srt)</small>
              </span>
              <textarea className="textarea" rows={6} value={transcript} maxLength={200_000} onChange={(e) => setTranscript(e.target.value)} placeholder="מדביקים כאן את כל השיחה…" />
              <input className="mdr__file" type="file" accept={TRANSCRIPT_FILES} onChange={(e) => readFile(e.target.files?.[0])} aria-label="קובץ תמלול" />
            </label>
          ) : (
            <label className="field">
              <span className="field__label">
                ההקלטה <small>(קול או וידאו, עד שעתיים)</small>
              </span>
              <input className="input" type="file" accept={RECORDING_FILES} onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
              {status && status.etaPerHour > 0 && <small className="adi-hint">שעת פגישה נכתבת בערך תוך {minutes(status.etaPerHour)} דקות. אפשר לסגור את הטופס ולחזור לטיוטה אחר כך.</small>}
            </label>
          )}

          <label className="toggle mdr__consent">
            <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
            <span>המשתתף/ת הסכים/ה שהפגישה תוקלט ותסוכם בעזרת AI</span>
          </label>

          {upload !== null && (
            <div className="mdr__bar" role="progressbar" aria-valuenow={Math.round(upload * 100)} aria-valuemin={0} aria-valuemax={100} aria-label="העלאת ההקלטה">
              <i style={{ width: `${Math.round(upload * 100)}%` }} />
              <span>מעלים את ההקלטה: {Math.round(upload * 100)}%</span>
            </div>
          )}
          {job?.status === 'failed' && <div className="alert alert--error">{job.error || 'הטיוטה לא נכתבה. נסו שוב.'}</div>}
          {error && <div className="alert alert--error">{error}</div>}

          <div className="mdr__actions">
            <button
              type="button"
              className="btn btn--sm btn--primary"
              onClick={() => void start()}
              disabled={busy || !consent || (mode === 'text' ? transcript.trim().length < 200 : !file)}
            >
              <Icon name="sparkles" size={15} /> לכתוב טיוטה
            </button>
            <small className="adi-hint">
              {WITH[person]} · {day.split('-').reverse().join('.')}. ההקלטה נמחקת אחרי התמלול. התמלול והטיוטה נשמרים 60 יום רק לצוות.
            </small>
          </div>
        </>
      )}
    </section>
  )
}

function JobState({ job, etaPerHour, onAgain }: { job: Draft; etaPerHour: number; onAgain: () => void }) {
  if (job.status === 'listening' || job.status === 'writing' || job.status === 'uploading') {
    const listening = job.status !== 'writing'
    const share = Math.round((listening ? job.progress : 1) * 100)
    return (
      <div className="mdr__work" aria-live="polite">
        <span className="spinner" />
        <div>
          <b>{listening ? 'כותבים את מה שנאמר בהקלטה…' : 'ה-AI כותב את הטיוטה…'}</b>
          <small>
            {listening
              ? `${share > 0 ? `${share}% · ` : ''}${job.seconds && etaPerHour ? `בערך ${minutes((job.seconds / 3600) * etaPerHour)} דקות. ` : ''}אפשר להמשיך לעבוד: הטיוטה תמלא את הטופס כשתהיה מוכנה.`
              : 'בדרך כלל פחות מדקה.'}
          </small>
          {listening && (
            <div className="mdr__bar">
              <i style={{ width: `${Math.max(3, share)}%` }} />
            </div>
          )}
        </div>
      </div>
    )
  }
  const d = job.draft
  return (
    <div className="mdr__ready">
      <p className="mdr__done">
        <Icon name="check" size={15} /> הטיוטה מולאה בטופס למטה. קראו, תקנו ושמרו. שום דבר לא נשמר ולא נשלח למשתתף לפני השמירה.
      </p>
      {d && d.check.length > 0 && (
        <div className="mdr__check">
          <b>כדאי לבדוק:</b>
          <ul>
            {d.check.map((c) => (
              <li key={c}>{c}</li>
            ))}
          </ul>
        </div>
      )}
      {d?.nextMeeting && (
        <p className="adi-hint">
          <Icon name="clock" size={13} /> בפגישה נקבעה פגישה הבאה: {d.nextMeeting}. קבעו את המועד בשדה „הפגישה הבאה”.
        </p>
      )}
      {job.transcript && (
        <details className="mdr__transcript">
          <summary>התמלול</summary>
          <pre>{job.transcript}</pre>
        </details>
      )}
      <button type="button" className="adm-link-btn" onClick={onAgain}>
        <Icon name="refresh" size={13} /> טיוטה חדשה
      </button>
    </div>
  )
}
