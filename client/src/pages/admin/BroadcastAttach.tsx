import { useEffect, useRef, useState, type CSSProperties, type DragEvent } from 'react'
import { Icon } from '../../components/Icon'
import { api, errorMessage } from '../../lib/api'
import { formatBytes } from '../../lib/format'
import type { BroadcastAttachment, BroadcastFileKind } from '../../lib/types'
import { contentTypeOf, putFile } from '../../lib/upload'
import { canRecord, clock, useRecorder } from '../../lib/voice'
import { discardFile, KIND_ICON, KIND_LABEL, kindOf, type Draft } from './broadcastFile'

// The file that goes with a message to everyone (Stage 0 item 2 of Yarin's plan): a video, a voice
// recording made here, a picture or a PDF. The browser uploads it straight to the bucket; the server checks it and
// turns a recording into a WhatsApp voice message. It goes out with the text as its caption (or right before it).

const ACCEPT = 'video/*,audio/*,image/*,application/pdf'
/** A recording stops by itself after 15 minutes. */
const MAX_RECORDING = 15 * 60

type Props = {
  draft: Draft | null
  onDraft: (draft: Draft | null) => void
  /** Green API's largest file. */
  max: number
  /** The storage bucket is set up. */
  enabled: boolean
  onError: (message: string | null) => void
  /** An upload or a recording is in progress (the sends wait for it). */
  onBusy: (busy: boolean) => void
}

type Upload = { name: string; kind: BroadcastFileKind; share: number; step: 'upload' | 'ready' }

export function BroadcastAttach({ draft, onDraft, max, enabled, onError, onBusy }: Props) {
  const [upload, setUpload] = useState<Upload | null>(null)
  const [dragging, setDragging] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const control = useRef<AbortController | null>(null)
  const recorder = useRecorder()
  const recording = recorder.state !== 'idle'
  const latest = useRef(draft)
  useEffect(() => {
    latest.current = draft
  })

  useEffect(() => onBusy(Boolean(upload) || recording), [upload, recording, onBusy])
  // Closing the dialog stops an upload that has not finished.
  useEffect(() => () => control.current?.abort(), [])

  const attach = async (file: File, voice = false) => {
    onError(null)
    const type = contentTypeOf(file)
    const kind = kindOf(type)
    if (!kind) {
      onError('אפשר לצרף סרטון, הקלטה, תמונה או PDF.')
      return
    }
    if (file.size > max) {
      onError(`הקובץ גדול מדי לוואטסאפ (${formatBytes(file.size)}). אפשר עד ${formatBytes(max)}: קצרו או כווצו את הסרטון.`)
      return
    }
    const abort = new AbortController()
    control.current = abort
    setUpload({ name: file.name, kind, share: 0, step: 'upload' })
    let key: string | null = null
    try {
      const signed = await api<{ key: string; upload: { url: string; headers: Record<string, string> } }>('/admin/broadcasts/uploads', {
        body: { fileName: file.name, contentType: type, size: file.size },
        signal: abort.signal,
      })
      key = signed.key
      await putFile(signed.upload.url, file, signed.upload.headers, (share) => setUpload((u) => (u ? { ...u, share } : u)), abort.signal)
      setUpload((u) => (u ? { ...u, share: 1, step: 'ready' } : u))
      const { attachment } = await api<{ attachment: BroadcastAttachment }>('/admin/broadcasts/uploads/ready', {
        body: { key, name: file.name, voice },
        signal: abort.signal,
      })
      const old = latest.current
      onDraft({ file: attachment, local: URL.createObjectURL(file) })
      discardFile(old)
    } catch (err) {
      if (key) void api('/admin/broadcasts/uploads/discard', { body: { key } }).catch(() => undefined)
      if (!(err instanceof DOMException && err.name === 'AbortError')) onError(errorMessage(err))
    } finally {
      if (control.current === abort) control.current = null
      setUpload(null)
    }
  }

  const finishRecording = async () => {
    const done = await recorder.stop('הודעה קולית')
    if (done) await attach(done.file, true)
    else onError('ההקלטה קצרה מדי. נסו שוב.')
  }

  // The recording stops by itself at the limit (once).
  const stopped = useRef(false)
  useEffect(() => {
    if (!recording) {
      stopped.current = false
      return
    }
    if (recorder.seconds >= MAX_RECORDING && !stopped.current) {
      stopped.current = true
      void finishRecording()
    }
  })

  const choose = () => input.current?.click()
  const startRecording = () => {
    onError(null)
    void recorder.start()
  }

  const drop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    setDragging(false)
    const file = e.dataTransfer.files[0]
    if (file && !upload && !recording) void attach(file)
  }

  if (!enabled) return <p className="adm-muted bc-small">צירוף קבצים לא זמין: אחסון הקבצים לא מוגדר בשרת הזה.</p>

  const micOk = canRecord()

  return (
    <div
      className={`bc-attach${dragging ? ' is-drag' : ''}`}
      onDragOver={(e) => {
        if (upload || recording || !e.dataTransfer.types.includes('Files')) return
        e.preventDefault()
        setDragging(true)
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={drop}
    >
      <input
        ref={input}
        type="file"
        accept={ACCEPT}
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0]
          e.target.value = ''
          if (file) void attach(file)
        }}
      />

      {recording ? (
        <div className="bc-attach__row bc-rec" role="group" aria-label="הקלטה קולית">
          <span className="voice-note__live" aria-live="polite">
            <i className="voice-note__dot" style={{ '--level': recorder.state === 'recording' ? recorder.level.toFixed(2) : '0' } as CSSProperties} aria-hidden="true" />
            {recorder.state === 'paused' ? 'ההקלטה בהשהיה' : 'מקליטים'} · {clock(recorder.seconds)}
          </span>
          <span className="bc-attach__grow" />
          <button type="button" className="btn btn--sm btn--ghost" onClick={recorder.pause}>
            <Icon name={recorder.state === 'paused' ? 'mic' : 'pause'} size={15} /> {recorder.state === 'paused' ? 'המשך' : 'השהיה'}
          </button>
          <button type="button" className="btn btn--sm btn--ghost" onClick={recorder.cancel}>
            ביטול
          </button>
          <button type="button" className="btn btn--sm btn--primary" onClick={() => void finishRecording()}>
            <Icon name="check" size={15} /> סיום וצירוף
          </button>
        </div>
      ) : upload ? (
        <div className="bc-attach__row bc-up" role="status">
          <span className="bc-attach__icon" aria-hidden="true">
            <Icon name={KIND_ICON[upload.kind]} size={18} />
          </span>
          <div className="bc-up__body">
            <span className="bc-attach__name">{upload.name}</span>
            <div className="progress bc-up__bar" aria-hidden="true">
              <div className="progress__bar" style={{ width: `${Math.round(upload.share * 100)}%` }} />
            </div>
            <span className="adm-muted bc-small">{upload.step === 'upload' ? `מעלים… ${Math.round(upload.share * 100)}%` : upload.kind === 'audio' ? 'מכינים הודעה קולית לוואטסאפ…' : 'בודקים את הקובץ…'}</span>
          </div>
          <button type="button" className="btn btn--sm btn--ghost" onClick={() => control.current?.abort()}>
            ביטול
          </button>
        </div>
      ) : draft ? (
        <div className="bc-attach__row bc-file">
          <span className={`bc-attach__icon bc-attach__icon--${draft.file.kind}`} aria-hidden="true">
            <Icon name={KIND_ICON[draft.file.kind]} size={18} />
          </span>
          <div className="bc-file__body">
            <span className="bc-attach__name" dir="auto">
              {draft.file.name}
            </span>
            <span className="adm-muted bc-small">
              {KIND_LABEL[draft.file.kind]} · {formatBytes(draft.file.size)}
            </span>
          </div>
          <span className="bc-attach__grow" />
          <button type="button" className="btn btn--sm btn--ghost" onClick={choose} title="צירוף קובץ אחר במקום">
            <Icon name="refresh" size={15} /> החלפה
          </button>
          {micOk && (
            <button type="button" className="btn btn--sm btn--ghost" onClick={startRecording} title="הקלטה חדשה במקום הקובץ">
              <Icon name="mic" size={15} /> הקלטה
            </button>
          )}
          <button
            type="button"
            className="btn btn--sm btn--ghost bc-file__remove"
            onClick={() => {
              discardFile(draft)
              onDraft(null)
            }}
            aria-label={`הסרת ${draft.file.name}`}
          >
            <Icon name="trash" size={15} /> הסרה
          </button>
        </div>
      ) : (
        <div className="bc-attach__row bc-attach__empty">
          <button type="button" className="btn btn--sm btn--ghost" onClick={choose}>
            <Icon name="clip" size={16} /> סרטון, תמונה או קובץ
          </button>
          {micOk && (
            <button type="button" className="btn btn--sm btn--ghost" onClick={startRecording}>
              <Icon name="mic" size={16} /> הקלטה קולית
            </button>
          )}
          <span className="adm-muted bc-small bc-attach__hint">אפשר גם לגרור לכאן · עד {formatBytes(max)}</span>
        </div>
      )}
      {recorder.error && (
        <small className="bc-warn" role="alert">
          {recorder.error}
        </small>
      )}
    </div>
  )
}

/** The file as WhatsApp shows it: a player, a picture, or a file to open. */
export function AttachmentMedia({ file, src }: { file: Pick<BroadcastAttachment, 'kind' | 'name' | 'size'>; src: string | null }) {
  if (!src) {
    return (
      <span className="bc-filechip">
        <Icon name={KIND_ICON[file.kind]} size={18} /> <span dir="auto">{file.name}</span>
      </span>
    )
  }
  if (file.kind === 'video') return <video className="bc-media" src={src} controls playsInline preload="metadata" aria-label={file.name} />
  if (file.kind === 'image') return <img className="bc-media" src={src} alt={file.name} loading="lazy" />
  if (file.kind === 'audio') {
    return (
      <span className="bc-voice">
        <span className="bc-voice__mic" aria-hidden="true">
          <Icon name="mic" size={16} />
        </span>
        <audio src={src} controls preload="metadata" aria-label={file.name} />
      </span>
    )
  }
  return (
    <a className="bc-filechip" href={src} target="_blank" rel="noreferrer">
      <span className="bc-filechip__icon" aria-hidden="true">
        <Icon name="file" size={20} />
      </span>
      <span className="bc-filechip__text">
        <span dir="auto">{file.name}</span>
        <small>PDF · {formatBytes(file.size)}</small>
      </span>
    </a>
  )
}
