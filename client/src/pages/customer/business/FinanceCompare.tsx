import { useState } from 'react'
import { Icon } from '../../../components/Icon'
import { signedShekels, type MonthTotal } from '../../../lib/business'
import { monthLabel, monthShort } from '../../../lib/game'
import type { FinanceCrmMonth } from '../../../lib/types'
import { Money } from './FinanceParts'

// Two months side by side: what went up, what went down, in ₪ and in percent.

type Props = { months: string[]; current: string; totals: Record<string, MonthTotal>; crm: Record<string, FinanceCrmMonth> }
type RowKey = 'income' | 'fixed' | 'expense' | 'profit' | 'flow' | 'value' | 'collected'

/** `better`: which way is good news (more income is good, more expenses is not). */
const ROWS: { key: RowKey; label: string; better: 'up' | 'down' }[] = [
  { key: 'income', label: 'הכנסות', better: 'up' },
  { key: 'fixed', label: 'הוצאות קבועות', better: 'down' },
  { key: 'expense', label: 'הוצאות משתנות', better: 'down' },
  { key: 'profit', label: 'רווח', better: 'up' },
  { key: 'flow', label: 'תזרים', better: 'up' },
  { key: 'value', label: 'מחזור עסקאות', better: 'up' },
  { key: 'collected', label: 'נגבה בפועל', better: 'up' },
]

export function FinanceCompare({ months, current, totals, crm }: Props) {
  const withIncome = months.filter((m) => totals[m]?.income != null)
  // At first: the last two whole months. This month is not over, so next to a whole month it always looks down.
  const whole = withIncome.filter((m) => m !== current)
  const start = whole.length >= 2 ? whole : withIncome
  const [picked, setPicked] = useState<{ a: string; b: string } | null>(null)
  const a = picked?.a ?? start.at(-2) ?? months.at(-2) ?? ''
  const b = picked?.b ?? start.at(-1) ?? months.at(-1) ?? ''

  const valueOf = (month: string, key: RowKey): number | null => {
    const t = totals[month]
    if (key === 'value' || key === 'collected') return crm[month]?.[key] ?? null
    if (!t) return null
    if (key === 'profit' || key === 'flow') {
      if (t.income === null || t.expenses === null) return null
      return t.income - t.expenses - (key === 'flow' ? (t.debt ?? 0) : 0)
    }
    return t[key]
  }

  const picker = (which: 'a' | 'b', value: string, label: string) => (
    <label className="fin-compare__pick">
      <span className="visually-hidden">{label}</span>
      <select className="select" value={value} onChange={(e) => setPicked({ a, b, [which]: e.target.value })}>
        {[...months].reverse().map((m) => (
          <option key={m} value={m}>
            {monthLabel(m)}
          </option>
        ))}
      </select>
    </label>
  )

  const hasCrm = Object.keys(crm).length > 0
  const rows = ROWS.filter((r) => hasCrm || (r.key !== 'value' && r.key !== 'collected'))

  return (
    <section className="panel fin-compare" aria-labelledby="fin-compare-title">
      <div className="fin-panel-head">
        <h2 id="fin-compare-title">
          <Icon name="chart" size={18} /> השוואה בין חודשים
        </h2>
      </div>
      {withIncome.length < 2 ? (
        <p className="fin-empty">כשיהיו בטבלה הכנסות של שני חודשים, תראו כאן מה עלה ומה ירד ביניהם.</p>
      ) : (
        <>
          <div className="fin-compare__picks">
            {picker('a', a, 'החודש הראשון')}
            <span>מול</span>
            {picker('b', b, 'החודש השני')}
          </div>
          <table className="fin-compare__table">
            <thead>
              <tr>
                <th scope="col">
                  <span className="visually-hidden">מה משווים</span>
                </th>
                <th scope="col">{monthShort(a)}</th>
                <th scope="col">{monthShort(b)}</th>
                <th scope="col">שינוי</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const va = valueOf(a, row.key)
                const vb = valueOf(b, row.key)
                return (
                  <tr key={row.key}>
                    <th scope="row">{row.label}</th>
                    <td>
                      <Money value={va} empty="—" />
                    </td>
                    <td>
                      <Money value={vb} empty="—" />
                    </td>
                    <td>
                      <Change from={va} to={vb} better={row.better} />
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          {(a === current || b === current) && <p className="fin-compare__note">החודש עוד לא נגמר, אז ההשוואה אליו חלקית.</p>}
        </>
      )}
    </section>
  )
}

function Change({ from, to, better }: { from: number | null; to: number | null; better: 'up' | 'down' }) {
  if (from === null || to === null) return <span className="sheet__none">—</span>
  const diff = to - from
  if (Math.abs(diff) < 1) return <span className="fin-change">ללא שינוי</span>
  const up = diff > 0
  const good = up === (better === 'up')
  const share = from > 0 ? Math.round((Math.abs(diff) / from) * 100) : null
  return (
    <span className={`fin-change fin-change--${good ? 'good' : 'bad'}`}>
      <Icon name={up ? 'arrowUp' : 'arrowDown'} size={13} />
      <bdi dir="ltr">{signedShekels(Math.abs(diff))}</bdi>
      {share !== null && <small>{share}%</small>}
      <span className="visually-hidden">{up ? 'עלייה' : 'ירידה'}</span>
    </span>
  )
}
