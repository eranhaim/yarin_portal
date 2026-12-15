import { useState } from 'react'
import { Link } from 'react-router'
import { Icon } from '../../../components/Icon'
import { monthBefore, signedShekels, totalsOf, type MonthTotal } from '../../../lib/business'
import { monthLabel, monthShort } from '../../../lib/game'
import type { FinanceGap, FinanceHeld, FinanceLesson, FinancePersonal } from '../../../lib/types'
import { Money } from './FinanceParts'
import './financeLesson.css'

// The "money map" lesson in the money area (Yarin, 14 Dec): what the customer wrote in the lesson fills the tables
// here by itself. The card shows little at first: one line that says so, three numbers of the newest month, and a
// question only where a number could be counted twice. The three months in full, the months of the lesson and what
// did not come in open on a click.

export type LessonPatch = {
  anchor?: string | null
  choice?: { key: string; value: 'add' | 'skip' }
  restore?: true
  /** A gap between the lesson and the money area: the right number for one cell. */
  pick?: { table: FinanceGap['table']; line: string; month: string; value: 'lesson' | 'finance' }
}

const GROUP_LABEL: Record<FinanceHeld['group'], string> = { income: 'הכנסות', expenses: 'הוצאות', debt: 'החזרי חובות' }
const MONTHS_FROM: Record<FinanceLesson['monthsFrom'], string> = {
  date: 'שלושת החודשים שלפני שהתחלתם את השיעור',
  answers: 'לפי החודשים שכתבתם בשיעור',
  customer: 'כפי שקבעתם כאן',
}
/** How many waiting notices show before "show more". */
const HELD_SHOWN = 2
/** How many gaps show before "show more": one, so the first view stays short. */
const GAPS_SHOWN = 1
const dateOf = (iso: string) => new Date(iso).toLocaleDateString('he-IL', { day: 'numeric', month: 'numeric' })

type Props = {
  lesson: FinanceLesson
  /** The totals of the business table, by month. */
  totals: Record<string, MonthTotal>
  personal: FinancePersonal
  current: string
  earliest: string
  busy: boolean
  onAction: (patch: LessonPatch) => void
}

const add = (a: number | null | undefined, b: number | null | undefined) => (a == null && b == null ? null : (a ?? 0) + (b ?? 0))

export function FinanceLessonCard({ lesson, totals, personal, current, earliest, busy, onAction }: Props) {
  const [picking, setPicking] = useState<string | null>(null)
  const [allHeld, setAllHeld] = useState(false)
  const [allGaps, setAllGaps] = useState(false)
  const months = lesson.months
  const last = months[months.length - 1] ?? current
  const lessonLink = `/level/${lesson.task.chapterId}/task/${lesson.task.id}`

  // The months that the customer can choose as the last month of the lesson: this month and back, so that the three
  // months stay inside the table.
  const choices: string[] = []
  for (let m = current; monthBefore(monthBefore(m)) >= earliest && choices.length < 34; m = monthBefore(m)) choices.push(m)

  const own = totalsOf(personal.lines, months)
  const rows = months.map((m) => {
    const b = totals[m]
    const p = own[m]
    const profit = b && b.income !== null && b.expenses !== null ? b.income - b.expenses : null
    const flow = profit === null ? null : profit - (b?.debt ?? 0)
    const personalOut = add(p?.expenses, p?.debt)
    const personalLeft = p?.income == null ? null : p.income - (personalOut ?? 0)
    const income = add(b?.income, p?.income)
    const businessOut = add(b?.expenses, b?.debt)
    const out = add(businessOut, personalOut)
    // A side with money out and no known income is not complete: "what is left" of the two together would be wrong
    // (expenses with no income against them), so it is not shown.
    const complete = !(b?.income == null && businessOut !== null) && !(p?.income == null && personalOut !== null)
    return {
      deals: lesson.deals[m]?.value ?? null,
      income: b?.income ?? null,
      expenses: b?.expenses ?? null,
      profit,
      debt: b?.debt ?? null,
      flow,
      personalIncome: p?.income ?? null,
      personalOut,
      personalLeft,
      allIncome: income,
      allOut: out,
      allLeft: income === null || !complete ? null : income - (out ?? 0),
    }
  })
  type Row = (typeof rows)[number]
  const line = (label: string, key: keyof Row, strong = false) => (
    <tr className={strong ? 'fin-map__strong' : undefined}>
      <th scope="row">{label}</th>
      {rows.map((r, i) => (
        <td key={months[i]}>
          <Money value={r[key]} empty="—" />
        </td>
      ))}
    </tr>
  )
  const hasPersonal = personal.lines.length > 0
  // The numbers at the top: the newest of the three months whose picture is whole; else the newest with any income.
  const whole = rows.findLastIndex((r) => (hasPersonal ? r.allLeft !== null : r.flow !== null))
  const shown = whole >= 0 ? whole : Math.max(0, rows.findLastIndex((r) => r.allIncome !== null))
  const top = rows[shown]
  const stats: [string, number | null | undefined][] = hasPersonal
    ? [
        ['נשאר בעסק', top?.flow],
        ['נשאר אישי', top?.personalLeft],
        ['נשאר ביחד', top?.allLeft],
      ]
    : [
        ['כסף שהתקבל', top?.income],
        ['רווח', top?.profit],
        ['תזרים', top?.flow],
      ]
  const held = allHeld ? lesson.held : lesson.held.slice(0, HELD_SHOWN)
  const allGapList = lesson.gaps ?? []
  const gaps = allGaps ? allGapList : allGapList.slice(0, GAPS_SHOWN)
  const missing = lesson.unclear.length + lesson.unread.length + (lesson.full > 0 ? 1 : 0) + (lesson.gone > 0 ? 1 : 0)

  return (
    <section className="panel fin-lesson" aria-labelledby="fin-lesson-title">
      <div className="fin-panel-head">
        <h2 id="fin-lesson-title">
          <Icon name="map" size={18} /> מפת הכסף שלי
        </h2>
        <Link to={lessonLink} className="btn btn--sm btn--ghost-light">
          <Icon name="edit" size={15} /> לשיעור
        </Link>
      </div>

      {!lesson.filled ? (
        <p className="fin-panel-sub">כשתמלאו את השיעור ״מפת הכסף״, ההכנסות, ההוצאות והחובות שתכתבו בו ייכנסו לכאן לבד. לא מקלידים פעמיים.</p>
      ) : (
        <>
          <p className="fin-panel-sub">מה שכתבתם בשיעור נכנס לכאן לבד. תיקון בשיעור מתעדכן כאן, ומספר ששיניתם כאן נשאר שלכם.</p>

          {held.map((h) => (
            <div className="fin-lesson__held" role="status" key={h.key}>
              <div className="fin-gap__text">
                <b>
                  ב{monthLabel(h.month)} כבר יש בטבלה {GROUP_LABEL[h.group]} משלכם
                </b>
                <span>
                  בטבלה <bdi dir="ltr">{signedShekels(h.table)}</bdi>, בשיעור <bdi dir="ltr">{signedShekels(h.lesson)}</bdi>. לא הוספנו, כדי לא לספור פעמיים.
                </span>
              </div>
              <div className="fin-gap__buttons">
                <button type="button" className="btn btn--sm btn--game" disabled={busy} onClick={() => onAction({ choice: { key: h.key, value: 'add' } })}>
                  <Icon name="plus" size={15} /> להוסיף את של השיעור
                </button>
                <button type="button" className="btn btn--sm btn--ghost-light" disabled={busy} onClick={() => onAction({ choice: { key: h.key, value: 'skip' } })}>
                  כבר כלול אצלי
                </button>
              </div>
            </div>
          ))}
          {lesson.held.length > HELD_SHOWN && !allHeld && (
            <button type="button" className="fin-goal__edit fin-lesson__more" onClick={() => setAllHeld(true)}>
              הצג עוד ({lesson.held.length - HELD_SHOWN})
            </button>
          )}

          {/* Lesson 02 is the first input; after it the money area is the source of truth (Yarin, 15 Dec). Where the two
              differ for the same month and line, the customer picks the right number. A pick sets one cell: nothing is
              added twice. */}
          {gaps.map((g) => (
            <GapNotice key={g.key} gap={g} busy={busy} onPick={(value) => onAction({ pick: { table: g.table, line: g.lineId, month: g.month, value } })} />
          ))}
          {allGapList.length > GAPS_SHOWN && !allGaps && (
            <button type="button" className="fin-goal__edit fin-lesson__more" onClick={() => setAllGaps(true)}>
              הצג עוד פערים ({allGapList.length - GAPS_SHOWN})
            </button>
          )}

          <ul className="stat-row tool-stats fin-lesson__stats" aria-label={monthLabel(months[shown] ?? last)}>
            {stats.map(([label, value]) => (
              <li key={label}>
                <small>{label}</small>
                <b>{typeof value === 'number' ? signedShekels(value) : '—'}</b>
                <span>{monthShort(months[shown] ?? last)}</span>
              </li>
            ))}
          </ul>

          <details className="fin-fold">
            <summary>
              <Icon name="chevronDown" size={16} /> שלושת החודשים בפירוט
            </summary>
            <div className="fin-map__wrap">
              <table className="fin-map">
                <caption className="visually-hidden">שלושת החודשים של השיעור: העסק, הכסף האישי והכול ביחד</caption>
                <thead>
                  <tr>
                    <td />
                    {months.map((m) => (
                      <th scope="col" key={m}>
                        {monthShort(m)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  <tr className="fin-map__section">
                    <th scope="colgroup" colSpan={months.length + 1}>
                      העסק
                    </th>
                  </tr>
                  {line('מחזור עסקאות', 'deals')}
                  {line('כסף שהתקבל', 'income')}
                  {line('הוצאות', 'expenses')}
                  {line('רווח', 'profit', true)}
                  {line('החזרי חובות', 'debt')}
                  {line('תזרים', 'flow', true)}
                </tbody>
                {hasPersonal && (
                  <tbody>
                    <tr className="fin-map__section">
                      <th scope="colgroup" colSpan={months.length + 1}>
                        אישי
                      </th>
                    </tr>
                    {line('הכנסות', 'personalIncome')}
                    {line('הוצאות והחזרים', 'personalOut')}
                    {line('נשאר', 'personalLeft', true)}
                  </tbody>
                )}
                {hasPersonal && (
                  <tbody>
                    <tr className="fin-map__section">
                      <th scope="colgroup" colSpan={months.length + 1}>
                        הכול ביחד
                      </th>
                    </tr>
                    {line('סך הכנסות שהתקבלו', 'allIncome')}
                    {line('סך הוצאות', 'allOut')}
                    {line('מה נשאר', 'allLeft', true)}
                  </tbody>
                )}
              </table>
            </div>
            <p className="fin-lesson__small">
              מחושב מהטבלאות שבעמוד הזה. מחזור הוא שווי העסקאות שסגרתם; כסף שהתקבל הוא מה שנכנס בפועל.
              {hasPersonal && ' כסף שמשכתם מהעסק ורשמתם גם כהכנסה אישית נספר ב״הכול ביחד״ פעמיים.'}
            </p>
            {(lesson.balance.text || lesson.balance.savings !== null) && (
              <p className="fin-lesson__small">
                {lesson.balance.text && (
                  <>
                    <b>יתרה זמינה:</b> {lesson.balance.text}
                  </>
                )}
                {lesson.balance.text && lesson.balance.savings !== null && ' · '}
                {lesson.balance.savings !== null && (
                  <>
                    <b>חסכונות נזילים:</b> <bdi dir="ltr">{signedShekels(lesson.balance.savings)}</bdi>
                  </>
                )}
              </p>
            )}
            <p className="fin-lesson__legend">
              <i className="fin-dot fin-dot--lesson" /> מספר מהשיעור
              <i className="fin-dot fin-dot--own" /> מספר ששיניתם כאן
            </p>
          </details>

          <details className="fin-fold">
            <summary>
              <Icon name="chevronDown" size={16} /> החודשים של השיעור: {monthShort(months[0] ?? last)} עד {monthShort(last)}
            </summary>
            <div className="fin-lesson__months">
              {picking === null ? (
                <>
                  <span>
                    <b>
                      {monthLabel(months[0] ?? last)} עד {monthLabel(last)}
                    </b>{' '}
                    · {MONTHS_FROM[lesson.monthsFrom]}
                  </span>
                  <button type="button" className="fin-goal__edit" onClick={() => setPicking(last)} disabled={busy}>
                    <Icon name="calendar" size={14} /> שינוי החודשים
                  </button>
                </>
              ) : (
                <form
                  className="fin-lesson__pick"
                  onSubmit={(e) => {
                    e.preventDefault()
                    onAction({ anchor: picking })
                    setPicking(null)
                  }}
                >
                  <label className="field">
                    <span className="field__label">החודש האחרון מבין שלושת החודשים</span>
                    <select className="select" value={picking} onChange={(e) => setPicking(e.target.value)}>
                      {choices.map((m) => (
                        <option key={m} value={m}>
                          {monthLabel(m)}
                        </option>
                      ))}
                    </select>
                  </label>
                  <div className="fin-lesson__buttons">
                    <button type="submit" className="btn btn--sm btn--game" disabled={busy}>
                      <Icon name="check" size={15} /> שמירה
                    </button>
                    {lesson.monthsFrom === 'customer' && (
                      <button
                        type="button"
                        className="btn btn--sm btn--ghost-light"
                        disabled={busy}
                        onClick={() => {
                          onAction({ anchor: null })
                          setPicking(null)
                        }}
                      >
                        כמו בשיעור
                      </button>
                    )}
                    <button type="button" className="btn btn--sm btn--ghost-light" onClick={() => setPicking(null)}>
                      ביטול
                    </button>
                  </div>
                </form>
              )}
            </div>
          </details>

          {(missing > 0 || lesson.removed > 0) && (
            <details className="fin-fold">
              <summary>
                <Icon name="chevronDown" size={16} /> מה לא נכנס, ולמה ({missing + lesson.removed})
              </summary>
              <ul className="fin-lesson__notes">
                {lesson.unclear.length > 0 && (
                  <li>
                    <Icon name="alert" size={15} />
                    <span>
                      <b>לא שויכו, ולכן לא נספרות:</b> {lesson.unclear.join(' · ')}. רשמו אותן בשיעור כאישיות או כעסקיות, והן ייכנסו.
                    </span>
                  </li>
                )}
                {lesson.unread.length > 0 && (
                  <li>
                    <Icon name="alert" size={15} />
                    <span>
                      <b>אין שם סכום אחד ברור:</b> {lesson.unread.map((u) => `״${u.text}״ (${u.where})`).join(' · ')}. לא ניחשנו. כתבו בשיעור מספר אחד, והוא ייכנס.
                    </span>
                  </li>
                )}
                {lesson.full > 0 && (
                  <li>
                    <Icon name="alert" size={15} />
                    <span>{lesson.full === 1 ? 'שורה אחת לא נכנסה' : `${lesson.full} שורות לא נכנסו`}, כי הטבלה מלאה. מחקו שורות שלא צריך, והן ייכנסו.</span>
                  </li>
                )}
                {lesson.gone > 0 && (
                  <li>
                    <Icon name="layers" size={15} />
                    <span>{lesson.gone === 1 ? 'שורה אחת כבר לא בשיעור' : `${lesson.gone} שורות כבר לא בשיעור`}, ונשארה כאן כי שיניתם אותה. אפשר למחוק אותה בטבלה.</span>
                  </li>
                )}
                {lesson.removed > 0 && (
                  <li>
                    <Icon name="trash" size={15} />
                    <span>
                      הסרתם כאן {lesson.removed === 1 ? 'דבר אחד' : `${lesson.removed} דברים`} שהגיעו מהשיעור.{' '}
                      <button type="button" className="fin-goal__edit" disabled={busy} onClick={() => onAction({ restore: true })}>
                        <Icon name="refresh" size={14} /> להחזיר מהשיעור
                      </button>
                    </span>
                  </li>
                )}
              </ul>
            </details>
          )}
        </>
      )}
    </section>
  )
}

/** One gap: the line and the month, the two numbers, and two buttons. The number of the money area comes first. */
function GapNotice({ gap, busy, onPick }: { gap: FinanceGap; busy: boolean; onPick: (value: 'lesson' | 'finance') => void }) {
  return (
    <div className="fin-lesson__held fin-lesson__gap" role="status">
      <div className="fin-gap__text">
        <b>
          {gap.name || 'שורה בלי שם'}
          {gap.table === 'personal' ? ' (אישי)' : ''} · {monthLabel(gap.month)}: איזה מספר נכון?
        </b>
        <span>
          כאן <bdi dir="ltr">{signedShekels(gap.finance)}</bdi>
          {gap.at ? ` (עודכן ב־${dateOf(gap.at)})` : ''}, בשיעור <bdi dir="ltr">{signedShekels(gap.lesson)}</bdi>.
        </span>
      </div>
      <div className="fin-gap__buttons">
        <button type="button" className="btn btn--sm btn--game" disabled={busy} onClick={() => onPick('finance')}>
          <Icon name="check" size={15} /> <bdi dir="ltr">{signedShekels(gap.finance)}</bdi> נכון
        </button>
        <button type="button" className="btn btn--sm btn--ghost-light" disabled={busy} onClick={() => onPick('lesson')}>
          לקחת מהשיעור <bdi dir="ltr">{signedShekels(gap.lesson)}</bdi>
        </button>
      </div>
    </div>
  )
}
