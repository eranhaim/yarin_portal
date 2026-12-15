import { useId, useState } from 'react'
import { Icon } from '../../../../components/Icon'
import { api, errorMessage } from '../../../../lib/api'
import { GOAL_LABEL } from '../../../../lib/studio'
import type { ContentGoal } from '../../../../lib/types'
import type { Draft, SetDraft } from './card'
import { joinParts } from './scriptFlow'
import './ctaPick.css'

// Stage 2: ideas for the call to action, by the goal of the video. A ready bank per goal works without the assistant;
// "בלי קריאה לפעולה" is a real choice too; and the assistant can suggest calls that fit this script. Nothing goes into
// the field without a click, and the last insert can be undone. The bank never offers a product, a gift or a link that
// the customer may not have: only simple actions (a comment, a save, a share, a follow, a private message).

const BANK: Record<Exclude<ContentGoal, ''> | 'none', string[]> = {
  reach: ['שתפו את זה עם מי שצריך לשמוע את זה', 'שמרו את הסרטון, כדי לחזור אליו כשתצטרכו', 'עקבו אחריי לעוד סרטונים כאלה', 'תייגו בתגובות מישהו שזה בדיוק בשבילו'],
  trust: ['שמרו את זה, כדי שיהיה לכם בפעם הבאה', 'יש לכם שאלה על זה? כתבו לי בתגובות ואענה', 'איזה מהדברים האלה הכי נכון אצלכם? כתבו לי בתגובות', 'עקבו אחריי, ואמשיך לשתף ממה שאני רואה בעבודה'],
  connect: ['גם אתם מכירים את זה? ספרו לי בתגובות', 'אם זה נגע בכם, כתבו לי מילה אחת בתגובות', 'שלחו את זה למי שחשבתם עליו כשראיתם את הסרטון'],
  leads: ['רוצים לבדוק אם זה מתאים לכם? שלחו לי הודעה פרטית', 'כתבו לי ״רוצה״ בתגובות, ואחזור אליכם בהודעה', 'יש לכם שאלה על המצב שלכם? כתבו לי בפרטי ונדבר'],
  sale: ['רוצים לשמוע איך זה עובד? שלחו לי הודעה פרטית', 'כתבו לי ״פרטים״ בתגובות, ואשלח לכם בפרטי', 'לפרטים ולהרשמה, כתבו לי בהודעה פרטית'],
  none: ['שמרו את הסרטון, כדי לחזור אליו כשתצטרכו', 'גם אתם מכירים את זה? ספרו לי בתגובות', 'רוצים לדבר על זה? שלחו לי הודעה פרטית'],
}

type Option = { text: string; why: string }

type Props = { draft: Draft; set: SetDraft; /** Whether the assistant works (null while the studio loads). */ ai: boolean | null }

export function CtaPick({ draft, set, ai }: Props) {
  const id = useId()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [options, setOptions] = useState<Option[]>([])
  /** The field before the last insert from here, for "ביטול". */
  const [undo, setUndo] = useState<string | null>(null)
  /** The customer chose to end without a call to action: the choice is a field of the card, so it is saved with it. */
  const none = draft.noCta
  const setNone = (on: boolean) => {
    if (on !== draft.noCta) set('noCta', on)
  }
  const goal = draft.goal
  const bank = BANK[goal || 'none']
  const script = draft.script.trim() || joinParts(draft.parts)
  const current = draft.cta.trim()

  function put(text: string) {
    if (text === current) return
    setUndo(draft.cta)
    set('cta', text)
    setNone(false)
  }

  function chooseNone() {
    if (current) setUndo(draft.cta)
    set('cta', '')
    setNone(true)
  }

  async function ask() {
    setBusy(true)
    setError('')
    try {
      const out = await api<{ options: Option[] }>('/me/content/ai/cta', {
        method: 'POST',
        body: { goal, title: draft.title, hook: draft.hook, script: script.slice(0, 6000), cta: draft.cta, videoTypeId: draft.videoTypeId, templateId: draft.templateId },
      })
      setOptions(out.options)
      if (!out.options.length) setError('העוזר לא מצא הצעות חדשות. אפשר לבחור מהרעיונות שלמעלה, או לכתוב לבד.')
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  const blocked = !script && !draft.hook.trim() ? 'כתבו קודם את התסריט, גם קצר' : ''

  return (
    <div className="cta-pick">
      <span className="cta-pick__lead" id={`${id}-lead`}>
        {goal ? (
          <>
            רעיונות למטרה <b>{GOAL_LABEL[goal]}</b>:
          </>
        ) : (
          'רעיונות (בלי מטרה לסרטון):'
        )}
      </span>
      <div className="cta-pick__chips" role="group" aria-labelledby={`${id}-lead`}>
        {bank.map((text) => (
          <button key={text} type="button" className={`cta-pick__chip${current === text ? ' is-on' : ''}`} aria-pressed={current === text} onClick={() => put(text)}>
            {text}
          </button>
        ))}
        <button type="button" className={`cta-pick__chip cta-pick__chip--none${none && !current ? ' is-on' : ''}`} aria-pressed={none && !current} onClick={chooseNone}>
          <Icon name="x" size={13} />
          בלי קריאה לפעולה
        </button>
      </div>

      {none && !current && (
        <p className="cta-pick__note" role="status">
          <Icon name="bulb" size={14} />
          <span>גם זו בחירה. בסרטון של ערך או של חיבור אישי, סיום בלי בקשה משאיר את הצופים עם המסר עצמו. כדאי לא לוותר עליה בכל סרטון.</span>
        </p>
      )}

      {ai && (
        <div className="cta-pick__ai">
          <button type="button" className="btn btn--sm btn--ghost" disabled={busy || Boolean(blocked)} title={blocked || undefined} onClick={ask}>
            {busy ? <span className="spinner" aria-hidden /> : <Icon name="sparkles" size={14} />}
            {options.length ? 'עוד הצעות לפי התסריט' : 'הציעו לפי התסריט'}
          </button>
          {blocked && <span className="field__hint">{blocked}</span>}
        </div>
      )}

      {options.length > 0 && (
        <ul className="cta-pick__opts" aria-label="הצעות לקריאה לפעולה">
          {options.map((o) => (
            <li key={o.text}>
              <p>{o.text}</p>
              {o.why && <small>{o.why}</small>}
              <button type="button" className="btn btn--sm btn--ghost-light" disabled={current === o.text} onClick={() => put(o.text)}>
                <Icon name={current === o.text ? 'check' : 'plus'} size={13} />
                {current === o.text ? 'בשדה' : 'להכניס'}
              </button>
            </li>
          ))}
        </ul>
      )}

      {undo !== null && undo.trim() !== current && (
        <p className="cta-pick__undo" role="status">
          {!current ? 'הקריאה לפעולה הוסרה מהשדה.' : undo.trim() ? 'הקריאה לפעולה הוחלפה.' : 'הקריאה לפעולה נכנסה לשדה.'}
          <button
            type="button"
            className="cta-pick__undo-btn"
            onClick={() => {
              set('cta', undo)
              setUndo(null)
              setNone(false)
            }}
          >
            {undo.trim() ? 'החזרת מה שהיה' : 'ביטול'}
          </button>
        </p>
      )}

      {error && (
        <p className="field__error" role="alert">
          {error}
        </p>
      )}
    </div>
  )
}
