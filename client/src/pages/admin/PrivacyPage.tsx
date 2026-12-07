import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router'
import { Icon } from '../../components/Icon'
import { api, errorMessage } from '../../lib/api'
import type { AiSource, AutomationLevel, PrivacyCenter } from '../../lib/types'
import { DraftCard } from './DraftCard'
import { LEVEL_LABEL, LEVELS } from './privacyLabels'
import './privacy.css'

// The permissions and privacy center (PDF task 67): what goes out to customers without a person, the messages that
// wait for approval, one place to stop each automation, what the AI may read, and who sees what. Every change here
// goes into the action log.

const AI_ROWS: { key: AiSource; title: string; text: string }[] = [
  { key: 'works', title: 'העבודות וטפסי העבודה', text: 'מה הלקוח כתב בעבודות שהגיש. בלי זה המאמנים לא מכירים את העסק לעומק.' },
  { key: 'finance', title: 'טבלת הכספים', text: 'הכנסות, הוצאות, חובות ויעד חודשי.' },
  { key: 'crm', title: 'הלידים ב-CRM', text: 'רק המספרים של העסקאות הפתוחות. אף פעם לא שמות או טלפונים של לידים.' },
  { key: 'history', title: 'ההיסטוריה שיובאה', text: 'רק פריטים שסימנתם שה-AI רשאי לקרוא.' },
  { key: 'coachMemory', title: 'הזיכרון של מאמני ה-AI', text: 'מה המאמנים זוכרים משיחות קודמות עם הלקוח.' },
  { key: 'teamNotes', title: 'ההערות הפנימיות של הצוות', text: 'רק בטקסטים שאתם קוראים (ההכנה לפגישה). אף פעם לא בתשובה ללקוח ולא אצל עדי.' },
]

const AUTOMATIONS: { key: 'all' | 'adi' | 'reminder' | 'monthly'; title: string; text: string }[] = [
  { key: 'all', title: 'כל הודעות הוואטסאפ', text: 'המתג הראשי: ללקוחות ולצוות. כבוי = שום הודעה לא יוצאת.' },
  { key: 'adi', title: 'ההודעות של עדי', text: 'תשובות, פתיחת שבוע, בקרות ותזכורות של עדי.' },
  { key: 'reminder', title: 'תזכורת אחרי ימים שקטים', text: 'הודעה ללקוח שלא נכנס כמה ימים.' },
  { key: 'monthly', title: 'בקשת המספרים של החודש', text: 'בתחילת החודש: לעדכן הכנסות, לידים ולקוחות.' },
]

const AUDIENCE: Record<PrivacyCenter['automations']['adiAudience'], string> = {
  none: 'עדי לא כותבת לאף לקוח כרגע.',
  selected: 'עדי כותבת רק ללקוחות שבחרתם.',
  all: 'עדי כותבת לכל הלקוחות הפעילים.',
}

type Tone = 'yes' | 'part' | 'no'
const MATRIX: { what: string; team: [Tone, string]; ai: [Tone, string]; customer: [Tone, string] }[] = [
  { what: 'נתוני העסק: מספרים, כספים, לידים', team: ['yes', 'הכול'], ai: ['part', 'לפי המתגים למטה'], customer: ['part', 'רק של העסק שלו'] },
  { what: 'העבודות שהוגשו', team: ['yes', 'הכול, וההחלטה שלכם קובעת'], ai: ['part', 'הבוחן בודק ומחזיר פידבק'], customer: ['part', 'רק שלו'] },
  { what: 'סיכום פגישה: מה עשינו, משימות, יעד', team: ['yes', 'הכול'], ai: ['yes', 'עדי מזכירה את המשימות'], customer: ['part', 'רק סיכום שסומן „משותף”'] },
  { what: 'סיכום פגישה: הבעיה והנקודות האישיות', team: ['yes', 'הכול'], ai: ['part', 'עדי קוראת לטון בלבד ולא מצטטת'], customer: ['no', 'לא רואה'] },
  { what: 'הערות פנימיות של הצוות', team: ['yes', 'הכול'], ai: ['part', 'רק בהכנה לפגישה, ורק כשמופעל'], customer: ['no', 'לא רואה'] },
  { what: 'הודעות וואטסאפ ללקוח', team: ['yes', 'כותבים ושולחים'], ai: ['part', 'לפי רמת האוטומציה'], customer: ['part', 'מקבל רק את שלו'] },
  { what: 'שינוי תוכנית העבודה', team: ['yes', 'כן'], ai: ['no', 'לא'], customer: ['no', 'לא'] },
  { what: 'תנאי החוזה והתשלום', team: ['yes', 'כן'], ai: ['no', 'לא'], customer: ['no', 'לא משנה'] },
  { what: 'מספרי טלפון', team: ['yes', 'בכרטיס הלקוח'], ai: ['no', 'לא מקבלים'], customer: ['part', 'רק שלו'] },
  { what: 'יומן הפעולות', team: ['yes', 'הכול'], ai: ['no', 'לא'], customer: ['no', 'לא'] },
]
const TONE_ICON = { yes: 'check', part: 'eye', no: 'lock' } as const

export function PrivacyPage({ onChange }: { onChange?: () => void }) {
  const [data, setData] = useState<PrivacyCenter | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [added, setAdded] = useState<string[]>([])

  const load = useCallback(async () => {
    try {
      setData(await api<PrivacyCenter>('/admin/privacy'))
      setError(null)
    } catch (err) {
      setError(errorMessage(err))
    }
    onChange?.()
  }, [onChange])

  useEffect(() => {
    void load()
  }, [load])

  const act = async (key: string, run: () => Promise<unknown>) => {
    setBusy(key)
    setError(null)
    try {
      await run()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(null)
      await load()
    }
  }

  if (!data) {
    return (
      <div className="adm-page prv">
        <header className="adm-page__head">
          <div>
            <h1>הרשאות ופרטיות</h1>
          </div>
        </header>
        {error ? <div className="alert alert--error">{error}</div> : <span className="spinner" />}
      </div>
    )
  }

  const saveSettings = (level: AutomationLevel, ai: Record<AiSource, boolean>) => act('settings', () => api('/admin/privacy', { method: 'PUT', body: { level, ai } }))
  const setAutomation = (kind: (typeof AUTOMATIONS)[number]['key'], on: boolean) => {
    if (kind === 'all' && !on && !window.confirm('לעצור את כל הודעות הוואטסאפ, ללקוחות ולצוות?')) return
    void act(`auto-${kind}`, () => api('/admin/privacy/automations', { method: 'PUT', body: { kind, on } }))
  }
  const setCustomer = (id: string, body: { automation?: '' | AutomationLevel; paused?: boolean }) =>
    act(`c-${id}`, () => api(`/admin/privacy/customers/${id}`, { method: 'PUT', body }))

  const rows = [
    ...data.overrides,
    ...added
      .filter((id) => !data.overrides.some((o) => o.customerId === id))
      .map((id) => ({ customerId: id, name: data.customers.find((c) => c.id === id)?.name ?? '', automation: '' as const, paused: false })),
  ]
  const free = data.customers.filter((c) => !rows.some((r) => r.customerId === c.id))
  const level = data.settings.level

  return (
    <div className="adm-page prv">
      <header className="adm-page__head">
        <div>
          <h1>הרשאות ופרטיות</h1>
          <p>מה יוצא ללקוחות בלי אדם, מה ה-AI רשאי לקרוא, ומי רואה מה. כל שינוי כאן נכנס ליומן הפעולות.</p>
        </div>
        <div className="adm-page__actions">
          <Link to="/admin/log" className="btn btn--ghost btn--sm">
            <Icon name="list" size={15} /> יומן הפעולות
          </Link>
          <button type="button" className="btn btn--ghost btn--sm" onClick={() => void load()} disabled={busy !== null}>
            <Icon name="refresh" size={15} /> רענון
          </button>
        </div>
      </header>

      {error && <div className="alert alert--error">{error}</div>}

      <section className="adm-card prv-pending" aria-labelledby="prv-pending">
        <div className="adm-card__head">
          <div>
            <h2 id="prv-pending">
              הודעות שמחכות לאישור {data.pending.length > 0 && <span className="chip chip--warn">{data.pending.length}</span>}
            </h2>
            <p>הודעות אוטומטיות ללקוחות שלא יוצאות לבד. הודעה חדשה מאותו סוג מחליפה הודעה ישנה שעוד מחכה, והודעה שמחכה יותר משבוע לא נשלחת.</p>
          </div>
        </div>
        {data.pending.length === 0 ? (
          <p className="empty-note">
            אין הודעות שמחכות.{' '}
            {level === 'auto' ? 'ברמה „אוטומטי” ההודעות יוצאות לבד, חוץ מלקוחות שקבעתם להם רמה אחרת.' : 'הודעות חדשות יופיעו כאן.'}
          </p>
        ) : (
          <ul className="prv-drafts">
            {data.pending.map((d) => (
              <DraftCard key={d.id} draft={d} onDone={() => void load()} />
            ))}
          </ul>
        )}
      </section>

      <div className="prv-grid">
        <section className="adm-card" aria-labelledby="prv-level">
          <div className="adm-card__head">
            <div>
              <h2 id="prv-level">רמת האוטומציה</h2>
              <p>לכל הלקוחות. ללקוח אחד אפשר לקבוע רמה אחרת למטה. הודעות שאתם כותבים בעצמכם יוצאות תמיד.</p>
            </div>
          </div>
          <div className="prv-levels" role="radiogroup" aria-label="רמת האוטומציה">
            {LEVELS.map((l) => (
              <label key={l.key} className={`prv-level${level === l.key ? ' is-on' : ''}`}>
                <input type="radio" name="prv-level" checked={level === l.key} disabled={busy !== null} onChange={() => void saveSettings(l.key, data.settings.ai)} />
                <span className="prv-level__icon" aria-hidden="true">
                  <Icon name={l.icon} size={20} />
                </span>
                <span className="prv-level__body">
                  <strong>{l.title}</strong>
                  <span>{l.text}</span>
                </span>
              </label>
            ))}
          </div>
        </section>

        <section className="adm-card" aria-labelledby="prv-stop">
          <div className="adm-card__head">
            <div>
              <h2 id="prv-stop">עצירת אוטומציות</h2>
              <p>עצירה כאן חלה מיד על כל הלקוחות. הודעות שכבר בתור לא יוצאות כל עוד הסוג שלהן כבוי.</p>
            </div>
          </div>
          <ul className="prv-switches">
            {AUTOMATIONS.map((a) => {
              const on = data.automations[a.key]
              const blocked = a.key !== 'all' && !data.automations.all
              return (
                <li key={a.key} className={on && !blocked ? '' : 'is-off'}>
                  <span>
                    <strong>{a.title}</strong>
                    <small>{a.text}</small>
                  </span>
                  <label className="toggle">
                    <input type="checkbox" checked={on} disabled={busy !== null} onChange={(e) => setAutomation(a.key, e.target.checked)} aria-label={a.title} />
                    {on ? (blocked ? 'כבוי במתג הראשי' : 'פועל') : 'עצור'}
                  </label>
                </li>
              )
            })}
          </ul>
          <p className="prv-note">
            <Icon name="sparkles" size={15} /> {AUDIENCE[data.automations.adiAudience]} <Link to="/admin/adi">לקהל של עדי</Link>
          </p>
        </section>
      </div>

      <section className="adm-card" aria-labelledby="prv-ai">
        <div className="adm-card__head">
          <div>
            <h2 id="prv-ai">מה ה-AI רשאי לקרוא</h2>
            <p>עדי, מאמני ה-AI והבוחן מקבלים „תיק עסק” של הלקוח. האבחון והמספרים החודשיים תמיד בפנים: בלעדיהם אי אפשר לאמן. השאר לפי המתגים.</p>
          </div>
        </div>
        <ul className="prv-sources">
          {AI_ROWS.map((r) => (
            <li key={r.key} className={data.settings.ai[r.key] ? '' : 'is-off'}>
              <label className="toggle">
                <input
                  type="checkbox"
                  checked={data.settings.ai[r.key]}
                  disabled={busy !== null}
                  onChange={(e) => void saveSettings(level, { ...data.settings.ai, [r.key]: e.target.checked })}
                />
                <span>
                  <strong>{r.title}</strong>
                  <small>{r.text}</small>
                </span>
              </label>
            </li>
          ))}
        </ul>
      </section>

      <section className="adm-card" aria-labelledby="prv-one">
        <div className="adm-card__head">
          <div>
            <h2 id="prv-one">לקוח אחד</h2>
            <p>רמת אוטומציה אחרת ללקוח מסוים, או עצירה של עדי רק אצלו.</p>
          </div>
          {free.length > 0 && (
            <select
              className="select prv-add"
              value=""
              onChange={(e) => e.target.value && setAdded((list) => [...list, e.target.value])}
              aria-label="הוספת לקוח"
            >
              <option value="">+ הוספת לקוח</option>
              {free.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          )}
        </div>
        {rows.length === 0 ? (
          <p className="empty-note">כל הלקוחות לפי הרמה הכללית ({LEVEL_LABEL[level]}), ועדי לא עצורה לאף לקוח.</p>
        ) : (
          <ul className="prv-people">
            {rows.map((r) => (
              <li key={r.customerId}>
                <Link to={`/admin/customers/${r.customerId}#adi`} className="prv-people__name">
                  {r.name || 'לקוח'}
                </Link>
                <select
                  className="select"
                  value={r.automation}
                  disabled={busy !== null}
                  onChange={(e) => void setCustomer(r.customerId, { automation: e.target.value as '' | AutomationLevel })}
                  aria-label={`רמת האוטומציה של ${r.name}`}
                >
                  <option value="">כמו כולם ({LEVEL_LABEL[level]})</option>
                  {LEVELS.map((l) => (
                    <option key={l.key} value={l.key}>
                      {l.title}
                    </option>
                  ))}
                </select>
                <label className="toggle">
                  <input type="checkbox" checked={r.paused} disabled={busy !== null} onChange={(e) => void setCustomer(r.customerId, { paused: e.target.checked })} />
                  עדי עצורה
                </label>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="adm-card" aria-labelledby="prv-who">
        <div className="adm-card__head">
          <div>
            <h2 id="prv-who">מי רואה מה</h2>
            <p>לקוח רואה רק את הנתונים שלו: כל מסך של לקוח קורא רק את החשבון שמחובר. הסיכום ללקוח נפרד מההערות הפנימיות שלכם.</p>
          </div>
        </div>
        <div className="prv-matrix-wrap">
          <table className="prv-matrix">
            <thead>
              <tr>
                <th scope="col">מידע או פעולה</th>
                <th scope="col">ירין ואורן</th>
                <th scope="col">עדי ומאמני ה-AI</th>
                <th scope="col">הלקוח</th>
              </tr>
            </thead>
            <tbody>
              {MATRIX.map((row) => (
                <tr key={row.what}>
                  <th scope="row">{row.what}</th>
                  {[row.team, row.ai, row.customer].map(([tone, text], i) => (
                    <td key={i} className={`prv-cell prv-cell--${tone}`}>
                      <Icon name={TONE_ICON[tone]} size={14} /> {text}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="adm-card" aria-labelledby="prv-recent">
        <div className="adm-card__head">
          <div>
            <h2 id="prv-recent">החלטות אחרונות</h2>
            <p>הודעות שנשלחו אחרי אישור, נדחו, הוחלפו, או נשמרו כניסיון. הכול גם ביומן הפעולות.</p>
          </div>
          <Link to="/admin/log?group=adi" className="btn btn--ghost btn--sm">
            <Icon name="list" size={15} /> ביומן
          </Link>
        </div>
        {data.recent.length === 0 ? (
          <p className="empty-note">עוד אין.</p>
        ) : (
          <ul className="prv-drafts prv-drafts--compact">
            {data.recent.map((d) => (
              <DraftCard key={d.id} draft={d} onDone={() => void load()} />
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}
