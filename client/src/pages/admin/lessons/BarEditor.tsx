import { useEffect, useState } from 'react'
import { Icon } from '../../../components/Icon'
import { api, errorMessage } from '../../../lib/api'
import { formatShortDateTime } from '../../../lib/format'
import { ListEditor } from './CardPanel'
import { BAR_LEVEL_KEYS, BAR_LEVELS, BAR_STATUS, cleanBar, MAX_BAR_CRITERIA, MAX_BAR_SETS, newBarSet, sameBar, type BarContent, type BarItem, type BarLevel, type BarLevelKey, type BarSet, type CardTestView } from './types'

// The checking bar of one task (Yarin, Dec 2026, on item 18): what the examiner must check, and sample answers at
// three levels, each with why it got its level and the feedback that the participant gets. The bot writes a draft;
// the team edits it here and approves it. Only an approved bar reaches the examiner, the draft of the team's check
// and the coaches. Used on the lesson page (tab "רף ודוגמאות") and on the page of all the bars of a plan.

type Props = {
  /** The task's address on the server: /admin/lesson-center/plans/:planId/tasks/:taskId */
  base: string
  item: BarItem
  ai: boolean
  onItem: (item: BarItem) => void
  /** After an approval (the page of all bars opens the next task). */
  onApproved?: () => void
}

type Busy = 'save' | 'approve' | 'write' | 'force' | `test:${number}:${BarLevelKey}` | `restore:${number}` | null

export function BarEditor({ base, item, ai, onItem, onApproved }: Props) {
  const [edit, setEdit] = useState<BarContent>(item.draft)
  const [shown, setShown] = useState(item)
  const [busy, setBusy] = useState<Busy>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  // A new bar from the server: take it, unless the team is in the middle of an edit.
  if (shown !== item) {
    setShown(item)
    if (sameBar(edit, shown.draft)) setEdit(item.draft)
  }
  const dirty = !sameBar(edit, item.draft)
  const status = BAR_STATUS[item.status]
  const clean = cleanBar(edit)
  const empty = clean.criteria.length === 0 && clean.sets.length === 0

  useEffect(() => {
    if (!dirty) return
    const onLeave = (e: BeforeUnloadEvent) => e.preventDefault()
    window.addEventListener('beforeunload', onLeave)
    return () => window.removeEventListener('beforeunload', onLeave)
  }, [dirty])

  useEffect(() => {
    if (!notice) return
    const t = window.setTimeout(() => setNotice(''), 3000)
    return () => window.clearTimeout(t)
  }, [notice])

  const call = async (what: Busy, path: string, body: unknown, method?: 'PUT'): Promise<BarItem | null> => {
    setBusy(what)
    setError('')
    try {
      const r = await api<{ bar: BarItem }>(`${base}/${path}`, { method, body })
      onItem(r.bar)
      return r.bar
    } catch (err) {
      setError(errorMessage(err))
      return null
    } finally {
      setBusy(null)
    }
  }

  const save = async (): Promise<boolean> => {
    if (!dirty) return true
    const r = await call('save', 'bar', { content: edit }, 'PUT')
    if (r) setNotice('הטיוטה נשמרה. ה-AI יקרא אותה אחרי אישור.')
    return !!r
  }

  const approve = async () => {
    if (dirty && !(await save())) return
    const r = await call('approve', 'bar/approve', {})
    if (r) {
      setNotice(`גרסה ${r.approved?.version ?? ''} אושרה. הבוחן קורא אותה מהעבודה הבאה.`)
      onApproved?.()
    }
  }

  const write = async (force: boolean) => {
    if (force && !window.confirm('לכתוב טיוטה חדשה מהחומר של המשימה? הטיוטה הנוכחית תוחלף. הגרסה המאושרת נשארת פעילה עד שתאשרו את החדשה.')) return
    if (!force && dirty && !(await save())) return
    await call(force ? 'force' : 'write', 'bar/write', { force })
  }

  const test = async (set: number, sample: BarLevelKey) => {
    if (dirty && !(await save())) return
    await call(`test:${set}:${sample}`, 'bar/test', { sample, set })
  }

  const restore = async (version: number, live: boolean) => {
    const ask = live ? `לבטל את השינויים ולחזור לגרסה ${version}, הגרסה המאושרת?` : `להחזיר את גרסה ${version} לטיוטה? הטיוטה הנוכחית תוחלף. הבוחן יקרא אותה רק אחרי אישור.`
    if (!window.confirm(ask)) return
    await call(`restore:${version}`, 'bar/restore', { version })
  }

  const setSet = (i: number, s: BarSet) => setEdit({ ...edit, sets: edit.sets.map((x, j) => (j === i ? s : x)) })
  const removeSet = (i: number) => {
    const s = edit.sets[i]
    const filled = BAR_LEVEL_KEYS.some((k) => s[k].text.trim())
    if (filled && !window.confirm(`למחוק את דוגמה ${i + 1}?`)) return
    setEdit({ ...edit, sets: edit.sets.filter((_, j) => j !== i) })
  }

  const problems = dirty ? localProblems(clean) : item.problems
  const canApprove = !empty && problems.length === 0 && (dirty || item.status === 'draft' || item.status === 'changed')
  const versions = [...(item.approved ? [{ ...item.approved, live: true }] : []), ...item.versions.map((v) => ({ ...v, live: false }))]

  return (
    <div className="lb-ed">
      <div className="lb-ed__top">
        <span className={`chip ${status.chip}`}>{item.status === 'changed' && item.approved ? `גרסה ${item.approved.version} פעילה · ${status.label}` : item.status === 'approved' && item.approved ? `גרסה ${item.approved.version} מאושרת` : status.label}</span>
        {item.aiUntouched && !dirty && <span className="chip chip--brand">טיוטת AI: עוד לא נערכה</span>}
        {dirty && <span className="chip chip--brand">שינויים שלא נשמרו</span>}
        {item.at && (
          <small className="adm-muted">
            נשמר {formatShortDateTime(item.at)}
            {item.by && `, ${item.by}`}
          </small>
        )}
        <span className="lb-ed__ai">
          {item.status === 'none' && !dirty ? (
            <button type="button" className="btn btn--primary btn--sm" disabled={!ai || busy !== null} onClick={() => void write(false)}>
              {busy === 'write' ? <span className="spinner" /> : <Icon name="sparkles" size={14} />} כתיבת טיוטה עם AI
            </button>
          ) : (
            <button type="button" className="btn btn--ghost btn--sm" disabled={!ai || busy !== null} onClick={() => void write(true)}>
              {busy === 'force' ? <span className="spinner" /> : <Icon name="refresh" size={14} />} טיוטה חדשה מה-AI
            </button>
          )}
        </span>
      </div>
      {(busy === 'write' || busy === 'force') && <p className="alert alert--info">ה-AI קורא את מסך העבודה, תקן הבדיקה והחומר של השיעור, וכותב. זה לוקח עד שתי דקות.</p>}
      {item.aiUntouched && !dirty && <p className="lb-ed__aihint">ה-AI כתב את הטיוטה הזו. קראו כל רמה: האם ההבדל בין הרמות הוא באיכות החשיבה ולא באורך? האם המשוב היה עוזר ללקוח? תקנו במילים שלכם ואשרו.</p>}

      <section className="lb-crit" aria-label="מה הבוחן חייב לבדוק">
        <div className="lb-h">
          <b>
            <Icon name="check" size={14} /> מה הבוחן חייב לבדוק
          </b>
          <small>דברים שאפשר לבדוק בעבודה. לא אורך ולא כמות טקסט.</small>
        </div>
        <ListEditor id={`${base}-criteria`} items={edit.criteria} placeholder="למשל: מתאר מצב יומיומי אחד, מוחשי, של הלקוח האידיאלי" max={MAX_BAR_CRITERIA} lineMax={600} onChange={(criteria) => setEdit({ ...edit, criteria })} />
      </section>

      {edit.sets.map((s, i) => (
        <SetEditor key={s.id} i={i} s={s} item={item} dirty={dirty} ai={ai} busy={busy} onChange={(x) => setSet(i, x)} onRemove={() => removeSet(i)} onTest={(k) => void test(i, k)} />
      ))}
      {edit.sets.length < MAX_BAR_SETS && (
        <button type="button" className="lc-add lb-addset" onClick={() => setEdit({ ...edit, sets: [...edit.sets, newBarSet()] })}>
          <Icon name="plus" size={14} /> {edit.sets.length ? 'דוגמה נוספת (שאלה אחרת או עסק אחר)' : 'הוספת דוגמה: תשובה אחת בשלוש רמות'}
        </button>
      )}

      <footer className="lb-ed__foot">
        {problems.length > 0 && !empty && (
          <ul className="lb-ed__problems">
            {problems.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        )}
        <div className="lb-ed__acts">
          <button type="button" className="btn btn--primary btn--sm" disabled={!canApprove || busy !== null} onClick={() => void approve()} title={canApprove ? 'הבוחן, טיוטת הבדיקה של הצוות והמאמנים יקראו את הרף הזה' : undefined}>
            {busy === 'approve' ? <span className="spinner" /> : <Icon name="check" size={14} />} {dirty ? 'שמירה ואישור' : 'אישור הרף'}
          </button>
          {dirty && (
            <>
              <button type="button" className="btn btn--soft btn--sm" disabled={busy !== null} onClick={() => void save()}>
                {busy === 'save' ? <span className="spinner" /> : <Icon name="edit" size={14} />} שמירת טיוטה
              </button>
              <button type="button" className="btn btn--ghost btn--sm" disabled={busy !== null} onClick={() => window.confirm('לבטל את השינויים שלא נשמרו?') && setEdit(item.draft)}>
                ביטול
              </button>
            </>
          )}
          {!dirty && item.status === 'changed' && item.approved && (
            <button type="button" className="btn btn--ghost btn--sm" disabled={busy !== null} onClick={() => void restore(item.approved!.version, true)}>
              {busy === `restore:${item.approved.version}` ? <span className="spinner" /> : <Icon name="refresh" size={14} />} חזרה לגרסה המאושרת
            </button>
          )}
          {!canApprove && !dirty && item.status === 'approved' && <small className="adm-muted">הבוחן קורא את הגרסה הזו. כל שינוי יחכה לאישור.</small>}
          {notice && (
            <small className="lb-ed__notice" role="status">
              {notice}
            </small>
          )}
        </div>
        {error && <div className="alert alert--error">{error}</div>}
        {versions.length > 1 && (
          <details className="lb-vers">
            <summary>גרסאות מאושרות ({versions.length})</summary>
            <ol>
              {versions.map((v) => (
                <li key={v.version}>
                  <b>{v.version}</b>
                  <span>
                    {formatShortDateTime(v.at)}
                    {v.by && `, ${v.by}`}
                  </span>
                  {v.live ? (
                    <span className="chip chip--success">פעילה</span>
                  ) : (
                    <button type="button" className="btn btn--ghost btn--sm" disabled={busy !== null} onClick={() => void restore(v.version, false)}>
                      {busy === `restore:${v.version}` ? <span className="spinner" /> : <Icon name="refresh" size={14} />} החזרה לטיוטה
                    </button>
                  )}
                </li>
              ))}
            </ol>
          </details>
        )}
      </footer>
    </div>
  )
}

/** The same check as the server's (knowledge/barText.ts barProblems), for a draft that is not saved yet. */
function localProblems(b: BarContent): string[] {
  const out: string[] = []
  b.sets.forEach((s, i) => {
    const missing = BAR_LEVEL_KEYS.filter((k) => !s[k].text).map((k) => BAR_LEVELS[k].short)
    if (missing.length) out.push(`בדוגמה ${i + 1} חסרה תשובה ${missing.join(', ')}.`)
  })
  return out
}

type SetProps = {
  i: number
  s: BarSet
  item: BarItem
  dirty: boolean
  ai: boolean
  busy: Busy
  onChange: (s: BarSet) => void
  onRemove: () => void
  onTest: (k: BarLevelKey) => void
}

function SetEditor({ i, s, item, dirty, ai, busy, onChange, onRemove, onTest }: SetProps) {
  const level = (k: BarLevelKey, patch: Partial<BarLevel>) => onChange({ ...s, [k]: { ...s[k], ...patch } })
  const id = `bar-${s.id}`
  return (
    <section className="lb-set" aria-label={`דוגמה ${i + 1}`}>
      <div className="lb-set__head">
        <b className="lb-set__n">דוגמה {i + 1}</b>
        <label className="lb-set__q">
          <span>השאלה</span>
          <input id={`${id}-q`} className="input" maxLength={600} value={s.question} placeholder="השאלה ממסך העבודה שהתשובות עונות עליה" onChange={(e) => onChange({ ...s, question: e.target.value })} />
        </label>
        <label className="lb-set__biz">
          <span>העסק לדוגמה</span>
          <input className="input" maxLength={120} value={s.business} placeholder="למשל: קונדיטורית ביתית" onChange={(e) => onChange({ ...s, business: e.target.value })} />
        </label>
        <button type="button" className="lc-icon" onClick={onRemove} aria-label={`מחיקת דוגמה ${i + 1}`} title="מחיקת הדוגמה">
          <Icon name="trash" size={15} />
        </button>
      </div>
      <div className="lb-levels">
        {BAR_LEVEL_KEYS.map((k) => {
          const m = BAR_LEVELS[k]
          const v = s[k]
          // The test that ran on this sample of the saved draft (the server knows the set by its place).
          const last = dirty ? undefined : item.tests.find((t) => t.barHash === item.hash && t.sample === k && t.set === i)
          const running = busy === `test:${i}:${k}`
          return (
            <div key={k} className={`lb-lvl lb-lvl--${k}`}>
              <div className="lb-lvl__head">
                <b>
                  <Icon name={m.icon} size={14} /> {m.label}
                </b>
                <em>{m.expect}</em>
              </div>
              <textarea className="textarea lc-grow lb-lvl__text" rows={5} maxLength={3000} value={v.text} placeholder="התשובה, כמו שלקוח היה כותב אותה במסך העבודה" aria-label={`${m.label}, דוגמה ${i + 1}`} onChange={(e) => level(k, { text: e.target.value })} />
              <label className="lb-lvl__field">
                <span>למה הרמה הזו</span>
                <textarea className="textarea lc-grow" rows={2} maxLength={800} value={v.why} placeholder={m.hint} onChange={(e) => level(k, { why: e.target.value })} />
              </label>
              <label className="lb-lvl__field">
                <span>המשוב שהלקוח מקבל</span>
                <textarea className="textarea lc-grow" rows={3} maxLength={1500} value={v.feedback} placeholder={k === 'excellent' ? 'מה חזק, וצעד אחד הלאה' : 'מה טוב, מה חסר, ושאלה ממוקדת שעוזרת להשלים'} onChange={(e) => level(k, { feedback: e.target.value })} />
              </label>
              <div className="lb-lvl__test">
                <button type="button" className="btn btn--ghost btn--sm" disabled={!ai || busy !== null || !v.text.trim()} onClick={() => onTest(k)} title="הבוחן האמיתי בודק את התשובה הזו עם הרף, כאילו לקוח הגיש אותה">
                  {running ? <span className="spinner" /> : <Icon name="shield" size={13} />} בדיקה בבוחן
                </button>
                {running && <small className="adm-muted">בערך חצי דקה</small>}
                {last && !running && <TestChip t={last} />}
              </div>
            </div>
          )
        })}
      </div>
    </section>
  )
}

function TestChip({ t }: { t: CardTestView }) {
  const passed = t.score !== null && t.passScore !== null && t.score >= t.passScore
  return (
    <details className="lb-tchip">
      <summary>
        <span className={`chip ${passed ? 'chip--success' : 'chip--warn'}`}>
          {t.score ?? '–'} · {t.verdict}
        </span>
        {t.asExpected !== null && <span className={`chip ${t.asExpected ? 'chip--success' : 'chip--danger'}`}>{t.asExpected ? 'כמו שציפינו' : 'לא כמו שציפינו'}</span>}
      </summary>
      <div className="lb-tchip__body">
        {t.asExpected === false && (
          <p className="lc-result__why">{t.expectPass ? 'התשובה המצוינת לא עברה. בדקו שהקריטריונים לא מחמירים מדי, או שהתשובה באמת עומדת ברף.' : 'תשובה שצריכה לחזור עברה. הוסיפו לקריטריונים את מה שחסר בה, או חדדו את "למה הרמה הזו".'}</p>
        )}
        {t.summary && <p>{t.summary}</p>}
        {t.improvements.length > 0 && (
          <ul>
            {t.improvements.map((x) => (
              <li key={x}>{x}</li>
            ))}
          </ul>
        )}
        <small className="adm-muted">
          {formatShortDateTime(t.at)}
          {t.by && `, ${t.by}`}
        </small>
      </div>
    </details>
  )
}
