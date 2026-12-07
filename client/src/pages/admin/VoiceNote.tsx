import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { Icon } from '../../components/Icon'
import { api } from '../../lib/api'
import { clock, useDictation } from '../../lib/voice'

// Spoken feedback for the team (PDF task 44): Yarin or Oran press the microphone, talk, and the server's Hebrew
// model writes the words into the text box (after what is already there). Nothing is sent to the customer here.

/** The server writes down up to five minutes; the recording stops by itself then. */
const MAX_SECONDS = 300

/** Whether the server can write speech down (asked once per page load). */
let serverSpeech: boolean | null = null

type Props = {
  /** The text in the box now: the spoken words come after it. */
  value: string
  onText: (text: string) => void
  /** The longest text the box takes. */
  max: number
  label?: string
}

export function VoiceNote({ value, onText, max, label = 'להקליט במקום להקליד' }: Props) {
  const [speech, setSpeech] = useState<boolean | null>(serverSpeech)
  useEffect(() => {
    if (serverSpeech !== null) return
    let alive = true
    void api<{ speech: boolean }>('/admin/voice/status')
      .then((r) => {
        serverSpeech = r.speech
        if (alive) setSpeech(r.speech)
      })
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [])

  const dictation = useDictation((text) => onText(text.slice(0, max)), true, { path: '/api/admin/voice', serverOnly: true })
  const listening = dictation.state === 'listening'

  // At five minutes the recording stops and is written down (once).
  const stopped = useRef(false)
  useEffect(() => {
    if (!listening) {
      stopped.current = false
      return
    }
    if (dictation.seconds >= MAX_SECONDS && !stopped.current) {
      stopped.current = true
      void dictation.stop(value)
    }
  })

  if (!dictation.supported) return null
  const off = speech === false

  return (
    <div className={`voice-note${listening ? ' is-on' : ''}`}>
      {listening ? (
        <>
          <span className="voice-note__live" aria-live="polite">
            <i className="voice-note__dot" style={{ '--level': dictation.level.toFixed(2) } as CSSProperties} aria-hidden="true" />
            מקליטים · {clock(dictation.seconds)} מתוך {clock(MAX_SECONDS)}
          </span>
          <button
            type="button"
            className="btn btn--sm btn--primary"
            onClick={() => {
              stopped.current = true
              void dictation.stop(value)
            }}
          >
            <Icon name="check" size={14} /> סיום
          </button>
          <button type="button" className="btn btn--sm btn--ghost" onClick={dictation.cancel}>
            ביטול
          </button>
        </>
      ) : (
        <button
          type="button"
          className="btn btn--sm btn--ghost voice-note__start"
          disabled={dictation.state === 'working' || off}
          title={off ? 'זיהוי הדיבור לא פעיל בשרת הזה. אפשר להקליד.' : 'מדברים, והטקסט נכתב בתיבה. עד 5 דקות.'}
          onClick={() => void dictation.start(value)}
        >
          {dictation.state === 'working' ? <span className="spinner" /> : <Icon name="mic" size={15} />}
          {dictation.state === 'working' ? 'כותבים את מה שאמרתם…' : label}
        </button>
      )}
      {dictation.error && (
        <small className="voice-note__error" role="alert">
          {dictation.error}
        </small>
      )}
    </div>
  )
}
