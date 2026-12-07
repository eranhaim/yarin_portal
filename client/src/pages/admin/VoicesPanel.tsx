import { useEffect, useRef, useState } from 'react'
import { Icon } from '../../components/Icon'
import { api, errorMessage } from '../../lib/api'
import { formatDate } from '../../lib/format'
import type { CoachPersona, CoachSpeaker, HostVoiceKey, VoiceSettings, VoicesStatus } from '../../lib/types'
import { contentTypeOf } from '../../lib/upload'
import { clock, useRecorder } from '../../lib/voice'

// Yarin's and Oren's own voices (ElevenLabs instant clones): their recorded permission, who speaks for each coach,
// a new clone from a recording, a preview, and how many characters were read aloud this month (PDF task 22).

const HOSTS: { key: HostVoiceKey; name: string }[] = [
  { key: 'yarin', name: 'ירין' },
  { key: 'oren', name: 'אורן' },
]
const COACHES: { key: CoachPersona; label: string }[] = [
  { key: 'sales', label: 'סימולטור מכירות' },
  { key: 'scripts', label: 'המשווק' },
  { key: 'mental', label: 'מאמן מנטלי' },
]
const SPEAKERS: { key: CoachSpeaker; label: string }[] = [
  { key: 'yarin', label: 'הקול של ירין' },
  { key: 'oren', label: 'הקול של אורן' },
  { key: 'device', label: 'הקול של המכשיר' },
]
const SAMPLE = 'היי, טוב שבאתם. מה הכי מעסיק אתכם היום בעסק? ספרו לי במשפט אחד, ונבחר יחד צעד קטן להיום.'
const number = (n: number) => n.toLocaleString('he-IL')

type Draft = Pick<VoiceSettings, 'coaches' | 'model' | 'monthlyLimit'>
const draftOf = (s: VoiceSettings): Draft => ({ coaches: s.coaches, model: s.model, monthlyLimit: s.monthlyLimit })

export function VoicesPanel() {
  const [status, setStatus] = useState<VoicesStatus | null>(null)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const load = async () => {
    try {
      const res = await api<VoicesStatus>('/admin/voices')
      setStatus(res)
      setDraft(draftOf(res.settings))
    } catch (err) {
      setError(errorMessage(err))
    }
  }
  useEffect(() => {
    void load()
  }, [])

  const run = async (key: string, work: () => Promise<{ settings: VoiceSettings }>, done: string) => {
    setBusy(key)
    setError(null)
    setNotice(null)
    try {
      const res = await work()
      setStatus((s) => (s ? { ...s, settings: res.settings } : s))
      setDraft(draftOf(res.settings))
      setNotice(done)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(null)
    }
  }

  const save = () => void run('save', () => api('/admin/voices/settings', { method: 'PUT', body: draft }), 'ההגדרות של הקולות נשמרו.')

  const clone = (host: HostVoiceKey, file: File) => {
    const name = HOSTS.find((h) => h.key === host)!.name
    if (status?.settings.voices[host] && !window.confirm(`ליצור קול חדש ל${name} מההקלטה? הקול הנוכחי יוחלף.`)) return
    const raw = new Blob([file], { type: contentTypeOf(file) })
    void run(host, () => api(`/admin/voices/${host}/clone`, { method: 'POST', raw }), `הקול החדש של ${name} מוכן. נסו אותו בכפתור ההשמעה.`)
  }

  const consent = (host: HostVoiceKey, given: boolean) => {
    const name = HOSTS.find((h) => h.key === host)!.name
    if (!given && !window.confirm(`לבטל את האישור? המאמנים יפסיקו מיד לדבר בקול של ${name} וידברו בקול של המכשיר.`)) return
    void run(host, () => api(`/admin/voices/${host}/consent`, { method: 'PUT', body: { given } }), given ? `האישור של ${name} נרשם.` : `האישור בוטל. המאמנים לא משתמשים בקול של ${name}.`)
  }

  const choose = (host: HostVoiceKey, voiceId: string) => {
    if (!voiceId && !window.confirm(`להסיר את הקול של ${HOSTS.find((h) => h.key === host)!.name}? המאמנים שלו ידברו בקול של המכשיר.`)) return
    void run(host, () => api(`/admin/voices/${host}`, { method: 'PUT', body: { voiceId: voiceId || null } }), 'הקול הוחלף.')
  }

  const dirty = status && draft && JSON.stringify(draft) !== JSON.stringify(draftOf(status.settings))

  return (
    <section className="adm-card adm-voices">
      <div className="adm-card__head">
        <div>
          <h2>הקולות</h2>
          <p>
            המאמנים מדברים בקול של ירין ושל אורן: בשיחה קולית, ובהשמעה של תשובות בצ׳אט. הקולות נוצרים ב-ElevenLabs מהקלטה קצרה, ורק עם אישור מפורש. הלקוח
            תמיד רואה שזו דמות AI ולא ירין או אורן עצמם.
          </p>
        </div>
        {status?.configured && dirty && (
          <button type="button" className="btn btn--primary" onClick={save} disabled={busy !== null}>
            {busy === 'save' ? <span className="spinner" /> : <Icon name="check" size={16} />} שמירה
          </button>
        )}
      </div>

      {error && (
        <div className="alert alert--error" role="alert">
          <Icon name="alert" size={18} /> {error}
        </div>
      )}
      {notice && <div className="alert alert--info">{notice}</div>}

      {!status || !draft ? (
        !error && <span className="spinner" />
      ) : !status.configured ? (
        <p>ElevenLabs לא מוגדר בשרת (ELEVENLABS_API_KEY). עד אז המאמנים מדברים בקול של המכשיר.</p>
      ) : (
        <>
          <div className="adm-voices__hosts">
            {HOSTS.map((h) => (
              <HostVoiceCard
                key={h.key}
                host={h.key}
                name={h.name}
                status={status}
                busy={busy === h.key}
                disabled={busy !== null}
                onFile={(file) => clone(h.key, file)}
                onChoose={(id) => choose(h.key, id)}
                onConsent={(given) => consent(h.key, given)}
              />
            ))}
          </div>

          <div className="adm-voices__grid">
            <fieldset className="adm-voices__group">
              <legend>מי מדבר בכל מאמן</legend>
              {COACHES.map((c) => (
                <label key={c.key} className="adm-voices__row">
                  <span>{c.label}</span>
                  <select
                    className="select"
                    value={draft.coaches[c.key]}
                    onChange={(e) => setDraft({ ...draft, coaches: { ...draft.coaches, [c.key]: e.target.value as CoachSpeaker } })}
                  >
                    {SPEAKERS.map((s) => (
                      <option key={s.key} value={s.key} disabled={s.key !== 'device' && !status.settings.voices[s.key]}>
                        {s.label}
                        {s.key !== 'device' && status.settings.voices[s.key] && !status.settings.consent[s.key] ? ' (אין אישור: קול המכשיר)' : ''}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
            </fieldset>

            <fieldset className="adm-voices__group">
              <legend>איכות</legend>
              <label className="toggle">
                <input type="radio" name="voice-model" checked={draft.model === 'eleven_v4'} onChange={() => setDraft({ ...draft, model: 'eleven_v4' })} />
                <span>
                  הכי דומה לקול האמיתי
                  <small>מתחיל לדבר אחרי כשנייה.</small>
                </span>
              </label>
              <label className="toggle">
                <input type="radio" name="voice-model" checked={draft.model === 'eleven_v4_turbo'} onChange={() => setDraft({ ...draft, model: 'eleven_v4_turbo' })} />
                <span>
                  מהיר יותר
                  <small>מתחיל לדבר אחרי פחות מחצי שנייה, קצת פחות דומה.</small>
                </span>
              </label>
            </fieldset>

            <fieldset className="adm-voices__group">
              <legend>שימוש החודש</legend>
              <p>
                הפורטל השמיע <strong>{number(status.used)}</strong> תווים מתוך <strong>{number(draft.monthlyLimit)}</strong>.
              </p>
              {status.account && (
                <p className="adm-voices__muted">
                  בכל חשבון ElevenLabs ({status.account.tier}): {number(status.account.used)} מתוך {number(status.account.limit)}
                  {status.account.resetAt && `, מתאפס ב-${formatDate(status.account.resetAt)}`}. החשבון משותף לפרויקטים אחרים.
                </p>
              )}
              <label className="field">
                <span className="field__label">
                  תקרה חודשית בתווים <small>(אחריה המאמנים מדברים בקול של המכשיר עד החודש הבא)</small>
                </span>
                <input
                  className="input ltr"
                  type="number"
                  min={0}
                  step={10000}
                  value={draft.monthlyLimit}
                  onChange={(e) => setDraft({ ...draft, monthlyLimit: Math.max(0, Math.round(Number(e.target.value) || 0)) })}
                />
              </label>
            </fieldset>
          </div>
        </>
      )}
    </section>
  )
}

type CardProps = {
  host: HostVoiceKey
  name: string
  status: VoicesStatus
  busy: boolean
  disabled: boolean
  onFile: (file: File) => void
  onChoose: (voiceId: string) => void
  onConsent: (given: boolean) => void
}

function HostVoiceCard({ host, name, status, busy, disabled, onFile, onChoose, onConsent }: CardProps) {
  const voice = status.settings.voices[host]
  const consent = status.settings.consent[host]
  const recorder = useRecorder()
  const fileInput = useRef<HTMLInputElement>(null)
  const player = useRef<HTMLAudioElement | null>(null)
  const [text, setText] = useState(SAMPLE)
  const [playing, setPlaying] = useState(false)

  useEffect(() => () => player.current?.pause(), [])

  const play = () => {
    if (playing) {
      player.current?.pause()
      setPlaying(false)
      return
    }
    const el = (player.current ??= new Audio())
    el.onended = () => setPlaying(false)
    el.onerror = () => setPlaying(false)
    el.src = `/api/admin/voices/${host}/preview?text=${encodeURIComponent(text.trim().slice(0, 400))}`
    setPlaying(true)
    el.play().catch(() => setPlaying(false))
  }

  const stopRecording = async () => {
    const recording = await recorder.stop(`${host}-voice`)
    if (!recording) return
    if (recording.seconds < 45 && !window.confirm(`ההקלטה באורך ${clock(recording.seconds)} בלבד. קול טוב צריך דקה עד שלוש דקות. להשתמש בה בכל זאת?`)) return
    onFile(recording.file)
  }

  return (
    <div className="adm-voice">
      <div className="adm-voice__head">
        <strong>{name}</strong>
        {!voice ? <span className="chip chip--warn">אין קול</span> : consent ? <span className="chip chip--success">בשימוש</span> : <span className="chip chip--warn">לא בשימוש: אין אישור</span>}
      </div>
      <small className="adm-voices__muted">{voice ? `${voice.name}${voice.at ? ` · ${formatDate(voice.at)}` : ''}` : 'העלו הקלטה או הקליטו כאן.'}</small>

      <label className="toggle adm-voice__consent">
        <input type="checkbox" checked={Boolean(consent)} onChange={(e) => onConsent(e.target.checked)} disabled={disabled} />
        <span>
          {name} אישר במפורש להשתמש בקול שלו בפורטל
          <small>
            {!consent
              ? 'בלי האישור אי אפשר ליצור קול, והמאמנים מדברים בקול של המכשיר.'
              : consent.at
                ? `נרשם ע״י ${consent.by} ב-${formatDate(consent.at)}.`
                : 'הקול נוצר מהקלטות שנמסרו לפני שהפורטל רשם אישורים.'}
          </small>
        </span>
      </label>

      {voice && (
        <div className="adm-voice__try">
          <input className="input" type="text" value={text} maxLength={400} onChange={(e) => setText(e.target.value)} aria-label={`טקסט לשמוע בקול של ${name}`} />
          <button type="button" className="btn btn--outline" onClick={play} disabled={!text.trim()}>
            <Icon name={playing ? 'volumeMute' : 'volume'} size={16} /> {playing ? 'עצירה' : 'השמעה'}
          </button>
        </div>
      )}

      <div className="adm-voice__actions">
        {recorder.state === 'idle' ? (
          <>
            <button type="button" className="btn btn--ghost" onClick={() => fileInput.current?.click()} disabled={disabled || !consent}>
              {busy ? <span className="spinner" /> : <Icon name="upload" size={16} />} {busy ? 'יוצרים קול…' : 'קול חדש מקובץ'}
            </button>
            <button type="button" className="btn btn--ghost" onClick={() => void recorder.start()} disabled={disabled || !consent}>
              <Icon name="mic" size={16} /> הקלטה כאן
            </button>
          </>
        ) : (
          <button type="button" className="btn btn--primary" onClick={() => void stopRecording()}>
            <Icon name="check" size={16} /> סיום ההקלטה ({clock(recorder.seconds)})
          </button>
        )}
        <input
          ref={fileInput}
          type="file"
          accept="audio/*,.m4a,.mp3,.ogg,.opus,.wav,.webm"
          hidden
          onChange={(e) => {
            const file = e.target.files?.[0]
            e.target.value = ''
            if (file) onFile(file)
          }}
        />
      </div>
      {recorder.error && <small className="adm-voices__error">{recorder.error}</small>}
      {recorder.state !== 'idle' && <small className="adm-voices__muted">דברו בטבעיות, בחדר שקט, דקה עד שלוש דקות. ככה הקול יישמע כמוכם.</small>}

      {status.available.length > 0 && (
        <label className="field">
          <span className="field__label">או קול שכבר נמצא בחשבון ElevenLabs</span>
          <select className="select" value={voice?.id ?? ''} onChange={(e) => onChoose(e.target.value)} disabled={disabled || (!consent && !voice)}>
            <option value="">בלי קול</option>
            {voice && !status.available.some((v) => v.id === voice.id) && <option value={voice.id}>{voice.name}</option>}
            {status.available.map((v) => (
              <option key={v.id} value={v.id}>
                {v.name}
              </option>
            ))}
          </select>
        </label>
      )}
    </div>
  )
}
