import { useEffect, useRef, useState } from 'react'
import { errorMessage } from '../lib/api'
import { saveTeamNote, useTeamEdit, useTeamEdits, useTeamMode, type TeamEdit, type TeamNote } from '../lib/teamEdits'
import { Avatar } from './Avatar'
import { Icon } from './Icon'
import './TeamBadge.css'

const dateOf = (at: string | null) => (at ? new Date(at).toLocaleDateString('he-IL', { day: 'numeric', month: 'numeric' }) : '')

/** The pill: "נערך ע״י ירין", or "הערה מירין" when the team only left a note. A bubble icon says there is a note. */
function Pill({ edit }: { edit: TeamEdit }) {
  const by = edit.by || 'הצוות'
  if (edit.edited) {
    return (
      <>
        <Icon name="edit" size={12} /> נערך ע״י {by}
        {edit.note && <Icon name="chat" size={12} />}
      </>
    )
  }
  return (
    <>
      <Icon name="chat" size={12} /> הערה מ{edit.note?.by || by}
    </>
  )
}

function NoteView({ note }: { note: TeamNote }) {
  const by = note.by || 'הצוות'
  return (
    <div className="team-bubble__note">
      {note.avatarUrl && <Avatar name={by} url={note.avatarUrl} size={34} />}
      <div>
        <b>
          {by} <small>{dateOf(note.at)}</small>
        </b>
        <p>{note.text}</p>
      </div>
    </div>
  )
}

/** Closes the bubble on a click outside it or on Escape. */
function useOutside(open: boolean, close: () => void) {
  const ref = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    if (!open) return
    const onDown = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) close()
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close()
    }
    document.addEventListener('pointerdown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open, close])
  return ref
}

/** The team's editor of a note, in the bubble. */
function NoteEditor({ k, note, onDone }: { k: string; note: TeamNote | null; onDone: () => void }) {
  const [text, setText] = useState(note?.text ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const save = async (value: string) => {
    setBusy(true)
    setError(null)
    try {
      await saveTeamNote(k, value)
      onDone()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="team-bubble__form">
      <textarea
        className="input"
        rows={3}
        maxLength={600}
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder="הערה ללקוח על השדה הזה. הוא יראה אותה עם התמונה שלך."
        autoFocus
      />
      {error && <small className="field__error">{error}</small>}
      <div className="team-bubble__actions">
        <button type="button" className="btn btn--sm btn--primary" disabled={busy || !text.trim()} onClick={() => void save(text)}>
          {busy ? <span className="spinner" /> : <Icon name="send" size={14} />} שמירה
        </button>
        {note && (
          <button type="button" className="btn btn--sm btn--danger-soft" disabled={busy} onClick={() => void save('')}>
            <Icon name="trash" size={14} /> מחיקה
          </button>
        )}
      </div>
    </div>
  )
}

/**
 * "נערך ע״י ירין": a team member changed this field for the customer. With a note, the badge opens a bubble with the
 * note and the writer's photo. A team member who entered as the customer can write the note here (Yarin, 16 Dec).
 */
export function TeamBadge({ k }: { k: string }) {
  const edit = useTeamEdit(k)
  const team = useTeamMode()
  const [open, setOpen] = useState(false)
  const [writing, setWriting] = useState(false)
  const close = () => {
    setOpen(false)
    setWriting(false)
  }
  const ref = useOutside(open, close)
  const note = edit?.note ?? null
  if (!edit?.edited && !note && !team) return null
  if (!note && !team) {
    return (
      <span className="team-badge" title={`${edit?.by || 'הצוות'} ערך את זה בשבילכם (${dateOf(edit?.at ?? null)}). שינוי שלכם מוריד את הסימון.`}>
        {edit && <Pill edit={edit} />}
      </span>
    )
  }
  return (
    <span className="team-badge-wrap" ref={ref}>
      {edit?.edited || note ? (
        <button type="button" className={`team-badge team-badge--btn${note ? ' has-note' : ''}`} aria-expanded={open} onClick={() => setOpen((v) => !v)}>
          {edit && <Pill edit={edit} />}
        </button>
      ) : (
        <button type="button" className="team-badge team-badge--add" aria-expanded={open} onClick={() => { setOpen(true); setWriting(true) }} title="הערה ללקוח על השדה הזה">
          <Icon name="chat" size={12} /> הערה
        </button>
      )}
      {open && (
        <span className="team-bubble" role="dialog" aria-label="הערה מהצוות">
          {edit?.edited && (
            <small className="team-bubble__edited">
              {edit.by || 'הצוות'} ערך את השדה הזה בשבילכם ({dateOf(edit.at)}). שינוי שלכם מוריד את הסימון.
            </small>
          )}
          {writing ? (
            <NoteEditor k={k} note={note} onDone={close} />
          ) : (
            <>
              {note && <NoteView note={note} />}
              {team && (
                <button type="button" className="btn btn--sm btn--outline" onClick={() => setWriting(true)}>
                  <Icon name={note ? 'edit' : 'chat'} size={14} /> {note ? 'עריכת ההערה' : 'הוספת הערה'}
                </button>
              )}
            </>
          )}
        </span>
      )}
    </span>
  )
}

/**
 * The same badge for a whole card: any of its fields (keys that start with the prefix). On a board the card is one
 * button, so the badge only shows a bubble icon; `notes` (inside an open card) also shows the notes themselves.
 */
export function TeamCardBadge({ prefix, notes = false }: { prefix: string; notes?: boolean }) {
  const list = useTeamEdits(prefix)
  if (list.length === 0) return null
  const edited = list.filter((e) => e.edited)
  const withNotes = list.filter((e) => e.note)
  const last = (edited.length > 0 ? edited : list).reduce((a, b) => (a.at > b.at ? a : b))
  const pill = (
    <span className="team-badge">
      <Pill edit={{ ...last, note: withNotes[0]?.note ?? null }} />
    </span>
  )
  if (!notes || withNotes.length === 0) return pill
  return (
    <span className="team-card-notes">
      {pill}
      {withNotes.map((e, i) => e.note && <NoteView key={i} note={e.note} />)}
    </span>
  )
}
