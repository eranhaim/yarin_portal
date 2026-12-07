import { useState } from 'react'
import { Icon } from '../../components/Icon'
import { formatDateTime } from '../../lib/format'
import type { WorkDetail, WorkRecommend, WorkSummary as Summary } from '../../lib/types'

// The top of a work, read in 10 seconds (Yarin, 7 Dec): where the work stands, what the customer already fixed,
// what still blocks approval, which feedback went out and on which channel, whether the customer opened it, whether
// Adi follows the fixes, and what the system recommends. One button sends the decision; the full check stays below.

const CHOICES: Record<WorkRecommend, { label: string; hint: string }> = {
  approve: { label: 'אישור העבודה והתקדמות', hint: 'הלקוח רואה שהעבודה אושרה וממשיך לשלב הבא.' },
  return: { label: 'אישור הפידבק והחזרה לתיקון', hint: 'ההערות מופיעות בעבודה של הלקוח, ועדי עוקבת אחרי תיקוני החובה.' },
  note: { label: 'הוספת פידבק אישי', hint: 'הערה ללקוח בלי לשנות את מצב העבודה.' },
  meeting: { label: 'העברה לפגישה אישית', hint: 'נפתחת משימת צוות לפגישה הקרובה, והלקוח מקבל הודעה שתעברו על זה יחד.' },
}

const FEEDBACK = { approved: 'אישור', returned: 'החזרה לתיקון', note: 'הערה' } as const
const WHATSAPP = { sent: 'ובוואטסאפ', queued: 'ובוואטסאפ (ממתין לשליחה)', failed: '(הוואטסאפ נכשל)', none: 'בלבד' } as const
const ADI = {
  following: { ok: true, text: 'כן. עדי מכירה את תיקוני החובה ומלווה את הלקוח עד ההגשה הבאה.' },
  on: { ok: true, text: 'עדי פעילה ללקוח. אחרי החזרה לתיקון היא תקבל את התיקונים.' },
  paused: { ok: false, text: 'עדי מושהית ללקוח הזה.' },
  off: { ok: false, text: 'עדי לא מדברת עם הלקוח הזה (אין וואטסאפ, אין תוכנית, או מחוץ לקהל של עדי).' },
} as const

type Props = {
  work: WorkDetail
  summary: Summary
  note: string
  busy: string | null
  /** Send the chosen decision. */
  onSend: (choice: WorkRecommend) => void
}

export function WorkSummary({ work, summary: s, note, busy, onSend }: Props) {
  const [choice, setChoice] = useState<WorkRecommend>(s.recommend)
  // A new draft brings a new recommendation.
  const [recommended, setRecommended] = useState(s.recommend)
  if (recommended !== s.recommend) {
    setRecommended(s.recommend)
    setChoice(s.recommend)
  }
  const needsNote = (choice === 'return' || choice === 'note') && !note.trim()
  const tone = s.recommend === 'approve' ? 'good' : s.recommend === 'note' ? 'calm' : 'warn'

  return (
    <section className={`wsum wsum--${tone}`} aria-label="תמונת מצב של העבודה">
      <dl className="wsum__tiles">
        <div>
          <dt>ציון הבוחן</dt>
          <dd>
            {s.score ?? '—'}
            <small>רף מעבר {s.pass}</small>
          </dd>
        </div>
        <div>
          <dt>תשובות ששונו</dt>
          <dd>
            {s.changed ?? '—'}
            <small>{s.changed === null ? 'גרסה ראשונה' : `מגרסה ${s.version - 1} לגרסה ${s.version}`}</small>
          </dd>
        </div>
        <div className={s.mustFix > 0 ? 'is-warn' : ''}>
          <dt>תיקוני חובה</dt>
          <dd>
            {s.mustFix}
            <small>{s.source === 'draft' ? 'לפי הטיוטה' : s.source === 'check' ? 'לפי הבדיקה שנשלחה' : s.source === 'examiner' ? 'לפי הבוחן' : ''}</small>
          </dd>
        </div>
      </dl>

      <div className="wsum__snapshot">
        <h3>
          <Icon name="sparkles" size={16} /> תמונת מצב מקצועית
        </h3>
        <p>{s.snapshot || 'עוד אין תמונת מצב. לחצו למטה על "טיוטה בסגנון ירין".'}</p>
        {s.snapshot && s.snapshotFrom === 'examiner' && <small>מסיכום הבוחן. טיוטה בסגנון ירין כותבת תמונת מצב מדויקת יותר.</small>}
      </div>

      <div className="wsum__lists">
        <div>
          <h3>
            <Icon name="check" size={16} /> מה הלקוח כבר תיקן
          </h3>
          {s.fixed.length ? (
            <ul className="wsum__items is-fixed">
              {s.fixed.map((f, i) => (
                <li key={i}>
                  <b>{f.text}</b>
                  {f.note && <small>{f.note}</small>}
                </li>
              ))}
            </ul>
          ) : (
            <p className="wsum__empty">{s.version > 1 ? (s.source === 'draft' ? 'הטיוטה לא מצאה תיקון מלא.' : 'הטיוטה בסגנון ירין משווה לבדיקה הקודמת ומראה מה תוקן.') : 'זו הגרסה הראשונה.'}</p>
          )}
        </div>
        <div>
          <h3>
            <Icon name="alert" size={16} /> מה עדיין דורש תיקון
          </h3>
          {s.open.length ? (
            <ul className="wsum__items is-open">
              {s.open.map((f, i) => (
                <li key={i}>
                  <b>{f.text}</b>
                  {f.note && <small>איך: {f.note}</small>}
                </li>
              ))}
            </ul>
          ) : (
            <p className="wsum__empty">{s.source === 'none' ? 'עוד אין בדיקה של הגרסה הזאת.' : 'אין תיקון חובה פתוח.'}</p>
          )}
        </div>
      </div>

      <div className="wsum__comm">
        <h3>
          <Icon name="chat" size={16} /> סטטוס תקשורת עם הלקוח
        </h3>
        <ul>
          <li className={s.feedback ? 'is-ok' : ''}>
            <Icon name={s.feedback ? 'check' : 'clock'} size={15} />
            <span>
              <b>פידבק נשלח?</b>
              {s.feedback ? (
                <>
                  {' '}
                  כן: {FEEDBACK[s.feedback.status]} על גרסה {s.feedback.attempt}, {formatDateTime(s.feedback.at)}
                  {s.feedback.by && ` (${s.feedback.by})`}. בפורטל {WHATSAPP[s.feedback.whatsapp]}.
                  {s.feedback.attempt < s.version && <em> · הגרסה הנוכחית עוד לא קיבלה פידבק</em>}
                </>
              ) : (
                ' עוד לא נשלח פידבק אישי על העבודה הזאת.'
              )}
            </span>
          </li>
          <li className={s.seenAt ? 'is-ok' : ''}>
            <Icon name={s.seenAt ? 'eye' : 'eyeOff'} size={15} />
            <span>
              <b>הלקוח צפה בפידבק?</b> {s.feedback ? (s.seenAt ? `כן, ${formatDateTime(s.seenAt)}.` : 'עוד לא פתח אותו בפורטל.') : 'אין עדיין פידבק לצפות בו.'}
            </span>
          </li>
          <li className={ADI[s.adi].ok ? 'is-ok' : 'is-off'}>
            <Icon name="phone" size={15} />
            <span>
              <b>עדי מלווה את התיקונים?</b> {ADI[s.adi].text}
            </span>
          </li>
        </ul>
      </div>

      <div className="wsum__decide">
        <h3>
          המלצת המערכת: <span>{CHOICES[s.recommend].label}</span>
        </h3>
        <p className="wsum__why">{s.why}</p>
        {s.decided && <p className="wsum__done">הגרסה הזאת כבר קיבלה החלטה. אפשר לשלוח החלטה חדשה.</p>}
        <div className="wsum__choices" role="radiogroup" aria-label="מה לעשות">
          {(Object.keys(CHOICES) as WorkRecommend[]).map((key) => (
            <label key={key} className={choice === key ? 'is-on' : ''}>
              <input type="radio" name={`wsum-${work.id}`} checked={choice === key} onChange={() => setChoice(key)} />
              <span>
                <b>
                  {CHOICES[key].label}
                  {key === s.recommend && <em className="chip chip--brand">מומלץ</em>}
                </b>
                <small>{CHOICES[key].hint}</small>
              </span>
            </label>
          ))}
        </div>
        {needsNote && <p className="wsum__need">כתבו ללקוח מה לשפר בתיבה שבתחתית החלון, או צרו טיוטה בסגנון ירין.</p>}
        <button type="button" className="btn btn--primary wsum__send" disabled={busy !== null || needsNote} onClick={() => onSend(choice)}>
          {busy ? <span className="spinner" /> : <Icon name="send" size={16} />} שליחת פידבק וסנכרון עדי
        </button>
        <p className="wsum__after">
          אחרי השליחה: הפידבק מופיע בעבודה של הלקוח, משימות ההמשך המסומנות נפתחות לו במסך הבית, ועדי מקבלת את תיקוני החובה. ההערות והמשימות נלקחות מהבדיקה שלכם למטה.
        </p>
      </div>

      {s.timeline.length > 0 && (
        <details className="wsum__timeline">
          <summary>
            <Icon name="clock" size={15} /> ציר הזמן של העבודה ({s.timeline.length})
          </summary>
          <ol>
            {s.timeline.map((e, i) => (
              <li key={i} className={`is-${e.tone}`}>
                <time>{formatDateTime(e.at)}</time>
                <span>
                  {e.text}
                  {e.by && <small> · {e.by}</small>}
                </span>
              </li>
            ))}
          </ol>
        </details>
      )}
    </section>
  )
}
