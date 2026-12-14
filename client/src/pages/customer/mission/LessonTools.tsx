import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { Icon } from '../../../components/Icon'
import { api } from '../../../lib/api'
import { ils, PROFIT_WORDS, type ProfitResponse } from '../../../lib/profit'
import type { Worksheet } from '../../../lib/types'
import '../business/profit.css'

// The work tools of a lesson (Yarin, 10 Dec: "every method we teach is available as a work tool"). A lesson whose
// worksheet asks for a calculation gets the tool that does it. Today: the profit calculator, for the lesson on the
// profit of one deal, the bundle and the average basket. The numbers that the customer already saved show here.

const PROFIT_FIELDS = new Set(['unit_costs', 'profit_per_order', 'current_aov', 'expected_aov'])
const PROFIT_WORDS_IN_LABEL = /רווח ל(יחידה|עסקה|הזמנה)|סל ממוצע|נשאר לכם מהזמנה/

const asksForProfit = (ws: Worksheet) => ws.sections.some((s) => s.fields.some((f) => PROFIT_FIELDS.has(f.id) || PROFIT_WORDS_IN_LABEL.test(f.label)))

export function LessonTools({ worksheet }: { worksheet: Worksheet }) {
  const show = asksForProfit(worksheet)
  const [saved, setSaved] = useState<ProfitResponse | null>(null)

  useEffect(() => {
    if (!show) return
    let off = false
    api<ProfitResponse>('/me/profit')
      .then((res) => !off && setSaved(res))
      // The card is extra: the lesson works without it.
      .catch(() => undefined)
    return () => {
      off = true
    }
  }, [show])

  if (!show) return null
  const r = saved?.plan?.price ? saved.result : null
  const w = PROFIT_WORDS[saved?.plan?.kind ?? 'service']
  return (
    <section className="lesson-tool" aria-label="מחשבון הרווח">
      <Icon name="wallet" size={24} />
      <div>
        <b>אין צורך לחשב ביד: מחשבון הרווח עושה את החשבון</b>
        <p>{r ? 'אלה המספרים ששמרתם במחשבון. אפשר להעתיק אותם לתשובות, או לפתוח את המחשבון ולעדכן.' : 'ממלאים מחיר והוצאות פעם אחת, ומקבלים רווח לעסקה, אחוז רווח, סל ממוצע ומה יוסיף באנדל או שירות משלים. כולל מע״מ.'}</p>
      </div>
      <Link to="/business/money/profit" className="btn btn--sm btn--primary">
        <Icon name="arrowLeft" size={15} /> {r ? 'לפתוח את המחשבון' : 'למחשבון הרווח'}
      </Link>
      {r && (
        <ul className="lesson-tool__numbers">
          <li>
            רווח ל{w.deal}: <b dir="ltr">{ils(r.profit)}</b>
            {r.margin !== null && (
              <>
                {' '}
                (<span dir="ltr">{r.margin}%</span>)
              </>
            )}
          </li>
          {r.avgDeal !== null && (
            <li>
              {w.deal} ממוצעת: <b dir="ltr">{ils(r.avgDeal)}</b>
            </li>
          )}
          {r.addon && (
            <li>
              עם {w.theAddon}: <b dir="ltr">{ils(r.addon.newAvg)}</b>
            </li>
          )}
        </ul>
      )}
    </section>
  )
}
