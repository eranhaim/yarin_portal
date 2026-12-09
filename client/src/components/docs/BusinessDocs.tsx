import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Link } from 'react-router'
import { api, errorMessage } from '../../lib/api'
import { DOC_SLOT_GROUPS, DOC_SLOT_META } from '../../lib/docSlots'
import { formatBytes, formatDate, formatDateTime } from '../../lib/format'
import type {
  CheckState,
  DocAddedItem,
  DocFile,
  DocFollowItem,
  DocItem,
  DocLessonItem,
  DocMeetingItem,
  DocsCenter,
  DocSlot,
  DocSlotKey,
  DocVersion,
  FollowStatus,
} from '../../lib/types'
import { contentTypeOf, putFile } from '../../lib/upload'
import { AutoTextarea } from '../AutoTextarea'
import { Icon, type IconName } from '../Icon'
import './businessDocs.css'

// "מסמכי העסק" (PDF task 13): fixed slots, and in each slot the documents of the business. The work of a lesson and
// the hand-ins of a follow-up task come in by themselves (the latest version and its feedback, the older versions one
// click away); the customer and the team add files and links by hand. The customer page and the admin customer page
// show the same component.

type Tone = 'ok' | 'info' | 'warn' | 'muted'

const CHECK: Record<CheckState, { label: string; tone: Tone }> = {
  approved: { label: 'אושר', tone: 'ok' },
  passed: { label: 'עבר את הבוחן', tone: 'ok' },
  accepted: { label: 'ממשיכים ומשפרים אחר כך', tone: 'warn' },
  fix: { label: 'מחכה לתיקון', tone: 'warn' },
  returned: { label: 'הוחזר לתיקון', tone: 'warn' },
  defense: { label: 'נשארו כמה שאלות', tone: 'info' },
  waiting: { label: 'מחכה לבדיקה', tone: 'info' },
  none: { label: 'הוגש', tone: 'muted' },
}

const FOLLOW: Record<FollowStatus, { label: string; tone: Tone }> = {
  done: { label: 'אושר', tone: 'ok' },
  submitted: { label: 'מחכה לבדיקה', tone: 'info' },
  returned: { label: 'הוחזר לתיקון', tone: 'warn' },
  open: { label: 'פתוחה', tone: 'muted' },
}

type SignedUpload = { url: string; method: 'PUT'; headers: Record<string, string> }

const KINDS: { key: 'file' | 'link'; label: string; icon: IconName }[] = [
  { key: 'file', label: 'קובץ', icon: 'upload' },
  { key: 'link', label: 'קישור', icon: 'clip' },
]

type Props = {
  /** "/me/business-docs" or "/admin/customers/<id>/business-docs": the page, and where a new document goes. */
  listPath: string
  /** "/me/business-docs" or "/admin/business-docs": the start of the path of one document. */
  docPath: string
  viewer: 'customer' | 'team'
  /** Where the source of a lesson or a follow-up task opens ("#id" scrolls on the same page). */
  sourceLink: (item: DocLessonItem | DocFollowItem) => string | null
}

export function BusinessDocs({ listPath, docPath, viewer, sourceLink }: Props) {
  const [center, setCenter] = useState<DocsCenter | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [slot, setSlot] = useState<DocSlotKey | null>(null)
  // On a phone the list and the open slot take turns: the list first, then one slot with a way back.
  const [open, setOpen] = useState(false)
  const [adding, setAdding] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)

  const load = useCallback(
    () =>
      api<DocsCenter>(listPath)
        .then((res) => {
          setCenter(res)
          setError(null)
          // The first time: the first slot with documents.
          setSlot((current) => current ?? res.slots.find((s) => s.items.length > 0)?.key ?? res.slots[0]?.key ?? null)
        })
        .catch((err) => setError(errorMessage(err))),
    [listPath],
  )

  useEffect(() => {
    void load()
  }, [load])

  if (!center) {
    return error ? (
      <div className="alert alert--error" role="alert">
        <Icon name="alert" size={18} /> {error}
      </div>
    ) : (
      <div className="bdocs__loading">
        <span className="spinner" />
      </div>
    )
  }

  const current = center.slots.find((s) => s.key === slot) ?? center.slots[0]!
  const meta = DOC_SLOT_META[current.key]
  const byKey = new Map(center.slots.map((s) => [s.key, s]))
  const planned = center.slots.filter((s) => s.key !== 'other')
  const started = planned.filter((s) => s.items.length > 0).length
  // What needs someone now: the customer fixes, the team checks.
  const needs = center.slots.flatMap((s) => s.items.filter((i) => (viewer === 'team' ? waitsForTeam(i) : waitsForFix(i))).map((item) => ({ slot: s.key, item })))

  const select = (key: DocSlotKey) => {
    setSlot(key)
    setAdding(false)
    setOpen(true)
    // On a phone the slot takes the place of the list: show it from its top.
    requestAnimationFrame(() => {
      const root = rootRef.current
      if (root && root.getBoundingClientRect().top < 0) root.scrollIntoView({ block: 'start' })
    })
  }

  const remove = async (item: DocAddedItem) => {
    if (!window.confirm(`למחוק את "${item.title}"?`)) return
    try {
      await api(`${docPath}/${item.id}`, { method: 'DELETE' })
      await load()
    } catch (err) {
      setError(errorMessage(err))
    }
  }

  return (
    <div className="bdocs" ref={rootRef}>
      <div className={`bdocs__layout${open ? ' is-open' : ''}`}>
        <div className="bdocs__side">
          <div className="bdocs__summary">
            <span>
              <b>{started}</b> מתוך {planned.length} המסמכים {viewer === 'team' ? 'כבר התחילו' : 'כבר בדרך'}
            </span>
            <div className="bdocs__bar" aria-hidden="true">
              <i style={{ width: `${Math.round((started / Math.max(1, planned.length)) * 100)}%` }} />
            </div>
          </div>

          {needs.length > 0 && (
            <div className="bdocs__needs" role="status">
              <b>
                <Icon name="alert" size={16} />
                {viewer === 'team'
                  ? needs.length === 1
                    ? 'מסמך אחד מחכה לבדיקה שלכם'
                    : `${needs.length} מסמכים מחכים לבדיקה שלכם`
                  : needs.length === 1
                    ? 'מסמך אחד מחכה לתיקון שלכם'
                    : `${needs.length} מסמכים מחכים לתיקון שלכם`}
              </b>
              <ul>
                {needs.slice(0, 3).map(({ slot: key, item }) => (
                  <li key={`${item.kind}-${item.id}`}>
                    <button type="button" className="bdoc__link" onClick={() => select(key)}>
                      {item.title}
                      <Icon name="chevronLeft" size={14} />
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <nav className="bdocs__list" aria-label="המסמכים של העסק">
            {DOC_SLOT_GROUPS.map((group) => (
              <div key={group.label} className="bdocs__group">
                <small className="bdocs__group-title">{group.label}</small>
                <div className="bdocs__slots">
                  {group.keys.map((key) => {
                    const s = byKey.get(key)
                    return s ? <SlotTile key={key} slot={s} viewer={viewer} active={key === current.key} onSelect={() => select(key)} /> : null
                  })}
                </div>
              </div>
            ))}
          </nav>
        </div>

        <section className="bdocs__panel" aria-label={current.label}>
          <button type="button" className="bdocs__back" onClick={() => setOpen(false)}>
            <Icon name="chevronRight" size={16} /> כל המסמכים
          </button>

          <header className="bdocs__head">
            <div>
              <h3>
                <Icon name={meta.icon} size={19} /> {current.label}
              </h3>
              <p>{current.hint}</p>
            </div>
            {!adding && current.key !== 'meetings' && (
              <button type="button" className="btn btn--sm" onClick={() => setAdding(true)}>
                <Icon name="plus" size={15} /> הוספת מסמך
              </button>
            )}
          </header>

          {error && (
            <div className="alert alert--error" role="alert">
              <Icon name="alert" size={18} /> {error}
            </div>
          )}

          {adding && (
            <AddForm
              slot={current.key}
              slots={center.slots.filter((s) => s.key !== 'meetings')}
              listPath={listPath}
              docPath={docPath}
              onCancel={() => setAdding(false)}
              onDone={async (target) => {
                setAdding(false)
                setSlot(target)
                await load()
              }}
            />
          )}

          {current.items.length === 0 ? (
            <p className="bdocs__empty">
              {current.key === 'meetings'
                ? 'כאן יופיעו הסיכומים של הפגישות האישיות, אחרי כל פגישה.'
                : viewer === 'customer'
                  ? 'עוד אין כאן מסמך. העבודה שתגישו בשיעור של הנושא הזה תיכנס לכאן לבד. יש לכם כבר מסמך? הוסיפו אותו כקובץ או כקישור.'
                  : 'עוד אין כאן מסמך. העבודה של השיעור בנושא הזה תיכנס לכאן לבד, ואפשר להוסיף קובץ או קישור.'}
            </p>
          ) : (
            <ul className="bdocs__items">
              {current.items.map((item) => (
                <li key={`${item.kind}-${item.id}`}>
                  {item.kind === 'lesson' || item.kind === 'follow' ? (
                    <WorkCard item={item} link={sourceLink(item)} viewer={viewer} />
                  ) : item.kind === 'meeting' ? (
                    <MeetingCard item={item} />
                  ) : (
                    <AddedCard item={item} viewer={viewer} onDelete={() => void remove(item)} />
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  )
}

/** Work that waits for the customer: the examiner or Yarin asked for a fix. */
const waitsForFix = (i: DocItem) => (i.kind === 'lesson' && (i.check === 'fix' || i.check === 'returned')) || (i.kind === 'follow' && i.status === 'returned')
/** Work that waits for the team: handed in and not checked yet. */
const waitsForTeam = (i: DocItem) => (i.kind === 'lesson' && i.check === 'waiting') || (i.kind === 'follow' && i.status === 'submitted')

function SlotTile({ slot, viewer, active, onSelect }: { slot: DocSlot; viewer: Props['viewer']; active: boolean; onSelect: () => void }) {
  const count = slot.items.length
  const fix = slot.items.some(waitsForFix)
  const check = viewer === 'team' && slot.items.some(waitsForTeam)
  return (
    <button type="button" aria-current={active ? 'true' : undefined} className={`bdocs__slot${active ? ' is-active' : ''}${count ? '' : ' is-empty'}`} onClick={onSelect}>
      <span className="bdocs__slot-icon" aria-hidden="true">
        <Icon name={DOC_SLOT_META[slot.key].icon} size={18} />
      </span>
      <b>{slot.label}</b>
      <small>
        {fix ? (
          <span className="bdocs__slot-state is-warn">מחכה לתיקון</span>
        ) : check ? (
          <span className="bdocs__slot-state is-info">מחכה לבדיקה</span>
        ) : count === 0 ? (
          'ריק'
        ) : count === 1 ? (
          'מסמך אחד'
        ) : (
          `${count} מסמכים`
        )}
      </small>
    </button>
  )
}

function StateChip({ label, tone }: { label: string; tone: Tone }) {
  return <span className={`bdoc__state is-${tone}`}>{label}</span>
}

function SourceLink({ to, children }: { to: string; children: ReactNode }) {
  if (to.startsWith('#')) {
    return (
      <button type="button" className="btn btn--sm btn--ghost" onClick={() => document.getElementById(to.slice(1))?.scrollIntoView({ behavior: 'smooth', block: 'start' })}>
        {children}
      </button>
    )
  }
  return (
    <Link to={to} className="btn btn--sm btn--ghost">
      {children}
    </Link>
  )
}

/** The work of a lesson or a follow-up task: the latest version and its feedback, and the older versions. */
function WorkCard({ item, link, viewer }: { item: DocLessonItem | DocFollowItem; link: string | null; viewer: Props['viewer'] }) {
  const [showOlder, setShowOlder] = useState(false)
  const state = item.kind === 'lesson' ? CHECK[item.check] : FOLLOW[item.status]
  const source = item.kind === 'lesson' ? `מסמך עבודה אישי · ${item.chapterTitle}` : item.sourceTitle ? `משימת המשך · ${item.sourceTitle}` : 'משימת המשך'
  return (
    <article className={`bdoc bdoc--${item.kind}`}>
      <header className="bdoc__head">
        <span className="bdoc__icon" aria-hidden="true">
          <Icon name={item.kind === 'lesson' ? 'star' : 'flag'} size={17} />
        </span>
        <div className="bdoc__title">
          <b>{item.title}</b>
          <small>{source}</small>
        </div>
        <StateChip {...state} />
      </header>

      <Version version={item.latest} latest />

      {showOlder && (
        <ol className="bdoc__older" aria-label="גרסאות קודמות">
          {item.older.map((v) => (
            <li key={v.number}>
              <Version version={v} />
            </li>
          ))}
        </ol>
      )}

      <footer className="bdoc__actions">
        {item.older.length > 0 && (
          <button type="button" className="btn btn--sm btn--ghost" aria-expanded={showOlder} onClick={() => setShowOlder((v) => !v)}>
            <Icon name={showOlder ? 'chevronUp' : 'chevronDown'} size={15} />
            {showOlder ? 'הסתרת הגרסאות הקודמות' : item.older.length === 1 ? 'גרסה קודמת אחת' : `${item.older.length} גרסאות קודמות`}
          </button>
        )}
        {link && (
          <SourceLink to={link}>
            <Icon name={item.kind === 'lesson' ? 'arrowLeft' : 'flag'} size={15} />
            {item.kind === 'lesson' ? (viewer === 'team' ? 'לבדיקת העבודה' : 'לשיעור') : 'למשימה'}
          </SourceLink>
        )}
      </footer>
    </article>
  )
}

function Version({ version, latest }: { version: DocVersion; latest?: boolean }) {
  // The latest version opens with its answers, like a document; an older one opens on a click.
  const [showAnswers, setShowAnswers] = useState(Boolean(latest))
  const { feedback } = version
  const empty = !version.note && version.files.length === 0 && version.answers.length === 0
  return (
    <div className={`bdoc__version${latest ? ' is-latest' : ''}`}>
      <div className="bdoc__version-head">
        <b>{latest ? `הגרסה האחרונה · גרסה ${version.number}` : `גרסה ${version.number}`}</b>
        {version.at && <span>{formatDateTime(version.at)}</span>}
      </div>
      {version.note && <p className="bdoc__note">{version.note}</p>}
      {version.files.length > 0 && <Files files={version.files} />}
      {version.answers.length > 0 && (
        <div className="bdoc__answers">
          <button type="button" className="bdoc__link" aria-expanded={showAnswers} onClick={() => setShowAnswers((v) => !v)}>
            <Icon name={showAnswers ? 'chevronUp' : 'chevronDown'} size={14} /> {showAnswers ? 'הסתרת התשובות' : `התשובות בדף העבודה (${version.answers.length})`}
          </button>
          {showAnswers && (
            <dl>
              {version.answers.map((a, i) => (
                <div key={i}>
                  <dt>
                    <span className="ltr">{String(i + 1).padStart(2, '0')}</span> | {a.label}
                  </dt>
                  <dd>{a.text}</dd>
                </div>
              ))}
            </dl>
          )}
        </div>
      )}
      {empty && <p className="bdoc__muted">העבודה נשמרה בתוך השיעור.</p>}
      {feedback && <Feedback feedback={feedback} />}
    </div>
  )
}

function Feedback({ feedback }: { feedback: NonNullable<DocVersion['feedback']> }) {
  const tone = feedback.verdict === 'approved' || feedback.verdict === 'passed' ? 'ok' : feedback.verdict ? 'warn' : 'info'
  const who = feedback.from === 'team' ? `המשוב של ${feedback.by}` : 'המשוב של הבוחן'
  if (!feedback.text && feedback.points.length === 0 && feedback.score === null && !feedback.verdict) return null
  return (
    <div className={`bdoc__feedback is-${tone}`}>
      <div className="bdoc__feedback-head">
        <Icon name={feedback.from === 'team' ? 'chat' : 'eye'} size={15} />
        <b>{who}</b>
        {feedback.score !== null && <span className="bdoc__score">{feedback.score}</span>}
        {feedback.at && <small>{formatDate(feedback.at)}</small>}
      </div>
      {feedback.text && <p>{feedback.text}</p>}
      {feedback.points.length > 0 && (
        <>
          <small className="bdoc__points-title">מה לשפר</small>
          <ul className="bdoc__points">
            {feedback.points.map((p, i) => (
              <li key={i}>{p}</li>
            ))}
          </ul>
        </>
      )}
    </div>
  )
}

function Files({ files }: { files: DocFile[] }) {
  return (
    <ul className="bdoc__files">
      {files.map((f, i) => (
        <li key={i}>
          <Icon name="file" size={15} />
          {f.url ? (
            <a href={f.url} target="_blank" rel="noreferrer">
              <bdi>{f.name}</bdi>
            </a>
          ) : (
            <bdi>{f.name}</bdi>
          )}
          {f.size !== null && <small className="ltr">{formatBytes(f.size)}</small>}
          {f.downloadUrl && (
            <a href={f.downloadUrl} className="icon-btn" aria-label={`הורדה: ${f.name}`} title="הורדה">
              <Icon name="download" size={15} />
            </a>
          )}
        </li>
      ))}
    </ul>
  )
}

function MeetingCard({ item }: { item: DocMeetingItem }) {
  const [open, setOpen] = useState(false)
  const parts = [
    { label: 'על מה עבדנו', text: item.workedOn },
    { label: 'ההחלטות', text: item.decisions },
    { label: 'המטרה עד הפגישה הבאה', text: item.goal },
  ].filter((p) => p.text.trim())
  return (
    <article className="bdoc bdoc--meeting">
      <header className="bdoc__head">
        <span className="bdoc__icon" aria-hidden="true">
          <Icon name="chat" size={17} />
        </span>
        <div className="bdoc__title">
          <b>{item.title}</b>
          <small>{formatDate(item.at)}</small>
        </div>
      </header>
      {(open ? parts : parts.slice(0, 1)).map((p) => (
        <div key={p.label} className="bdoc__section">
          <small>{p.label}</small>
          <p className={open ? '' : 'bdoc__clamp'}>{p.text}</p>
        </div>
      ))}
      {open && item.tasks.length > 0 && (
        <div className="bdoc__section">
          <small>המשימות</small>
          <ul className="bdoc__points">
            {item.tasks.map((t, i) => (
              <li key={i}>{t}</li>
            ))}
          </ul>
        </div>
      )}
      <footer className="bdoc__actions">
        {(parts.length > 1 || item.tasks.length > 0 || (parts[0]?.text.length ?? 0) > 160) && (
          <button type="button" className="btn btn--sm btn--ghost" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
            <Icon name={open ? 'chevronUp' : 'chevronDown'} size={15} /> {open ? 'פחות' : 'כל הסיכום'}
          </button>
        )}
        {item.recordingUrl && (
          <a href={item.recordingUrl} target="_blank" rel="noreferrer" className="btn btn--sm btn--ghost">
            <Icon name="play" size={14} /> ההקלטה
          </a>
        )}
      </footer>
    </article>
  )
}

function AddedCard({ item, viewer, onDelete }: { item: DocAddedItem; viewer: Props['viewer']; onDelete: () => void }) {
  const who = item.addedBy === 'team' ? (viewer === 'team' ? `הוסיף: ${item.byName}` : `מ${item.byName}`) : viewer === 'team' ? `הוסיף/ה: ${item.byName}` : 'הוספתם'
  return (
    <article className="bdoc bdoc--added">
      <header className="bdoc__head">
        <span className="bdoc__icon" aria-hidden="true">
          <Icon name={item.type === 'link' ? 'clip' : 'file'} size={17} />
        </span>
        <div className="bdoc__title">
          {item.url ? (
            <a href={item.url} target="_blank" rel="noreferrer">
              <b>{item.title}</b>
            </a>
          ) : (
            <b>{item.title}</b>
          )}
          <small>
            {who} · {formatDate(item.at)}
            {item.type === 'file' && item.size !== null && <span className="ltr"> · {formatBytes(item.size)}</span>}
          </small>
        </div>
        {item.addedBy === 'team' && <StateChip label="מהצוות" tone="info" />}
      </header>
      {item.note && <p className="bdoc__note">{item.note}</p>}
      <footer className="bdoc__actions">
        {item.url && (
          <a href={item.url} target="_blank" rel="noreferrer" className="btn btn--sm btn--ghost">
            <Icon name={item.type === 'link' ? 'arrowLeft' : 'eye'} size={15} /> {item.type === 'link' ? 'לקישור' : 'פתיחה'}
          </a>
        )}
        {item.downloadUrl && (
          <a href={item.downloadUrl} className="btn btn--sm btn--ghost">
            <Icon name="download" size={15} /> הורדה
          </a>
        )}
        {item.canDelete && (
          <button type="button" className="btn btn--sm btn--ghost bdoc__delete" onClick={onDelete}>
            <Icon name="trash" size={15} /> מחיקה
          </button>
        )}
      </footer>
    </article>
  )
}

type AddProps = {
  slot: DocSlotKey
  slots: DocSlot[]
  listPath: string
  docPath: string
  onCancel: () => void
  onDone: (slot: DocSlotKey) => void
}

function AddForm({ slot, slots, listPath, docPath, onCancel, onDone }: AddProps) {
  const [kind, setKind] = useState<'file' | 'link'>('file')
  const [target, setTarget] = useState<DocSlotKey>(slot)
  const [title, setTitle] = useState('')
  const [url, setUrl] = useState('')
  const [note, setNote] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [progress, setProgress] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)
  const busy = progress !== null

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (kind === 'file' && !file) {
      setError('בחרו קובץ')
      return
    }
    setError(null)
    setProgress(0)
    try {
      if (kind === 'link') {
        await api(listPath, { body: { kind: 'link', slot: target, title, url, note } })
      } else if (file) {
        const { doc, upload } = await api<{ doc: { id: string }; upload: SignedUpload }>(listPath, {
          body: { kind: 'file', slot: target, title, note, fileName: file.name, contentType: contentTypeOf(file), size: file.size },
        })
        try {
          await putFile(upload.url, file, upload.headers, setProgress)
          await api(`${docPath}/${doc.id}/complete`, { method: 'POST' })
        } catch (err) {
          // Remove the unfinished document, so it does not stay "pending".
          await api(`${docPath}/${doc.id}`, { method: 'DELETE' }).catch(() => undefined)
          throw err
        }
      }
      onDone(target)
    } catch (err) {
      setError(errorMessage(err))
      setProgress(null)
    }
  }

  return (
    <form className="bdocs__add" onSubmit={(e) => void submit(e)}>
      <div className="bdocs__kinds" role="radiogroup" aria-label="מה מוסיפים">
        {KINDS.map((k) => (
          <button key={k.key} type="button" role="radio" aria-checked={kind === k.key} disabled={busy} onClick={() => setKind(k.key)}>
            <Icon name={k.icon} size={15} /> {k.label}
          </button>
        ))}
      </div>

      <div className="bdocs__fields">
        {kind === 'file' ? (
          <label className="field" key="file">
            <span className="field__label">הקובץ</span>
            <input type="file" className="input" disabled={busy} onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
          </label>
        ) : (
          <label className="field" key="link">
            <span className="field__label">הקישור</span>
            <input
              type="url"
              className="input"
              inputMode="url"
              autoComplete="url"
              enterKeyHint="next"
              required
              placeholder="https://drive.google.com/..."
              value={url}
              disabled={busy}
              onChange={(e) => setUrl(e.target.value)}
            />
          </label>
        )}
        <label className="field">
          <span className="field__label">{kind === 'file' ? 'שם (לא חובה)' : 'שם'}</span>
          <input
            className="input"
            maxLength={200}
            required={kind === 'link'}
            placeholder={kind === 'file' ? 'השם של הקובץ, אם לא כותבים' : 'למשל: המצגת של ההצעה'}
            value={title}
            disabled={busy}
            onChange={(e) => setTitle(e.target.value)}
          />
        </label>
        <label className="field">
          <span className="field__label">המקום</span>
          <select className="select" value={target} disabled={busy} onChange={(e) => setTarget(e.target.value as DocSlotKey)}>
            {slots.map((s) => (
              <option key={s.key} value={s.key}>
                {s.label}
              </option>
            ))}
          </select>
        </label>
        <label className="field bdocs__note-field">
          <span className="field__label">הערה (לא חובה)</span>
          <AutoTextarea rows={2} maxLength={1000} value={note} disabled={busy} placeholder="למשל: הגרסה ששלחתי ללקוח הראשון" onChange={(e) => setNote(e.target.value)} />
        </label>
      </div>

      {progress !== null && kind === 'file' && (
        <div className="progress" aria-label="ההעלאה">
          <div className="progress__bar" style={{ width: `${Math.round(progress * 100)}%` }} />
        </div>
      )}
      {error && <span className="field__error">{error}</span>}

      <div className="bdocs__add-actions">
        <button type="submit" className="btn btn--primary btn--sm" disabled={busy}>
          {busy ? <span className="spinner bdocs__spinner" /> : <Icon name="check" size={15} />} שמירה
        </button>
        <button type="button" className="btn btn--sm btn--ghost" disabled={busy} onClick={onCancel}>
          ביטול
        </button>
      </div>
    </form>
  )
}
