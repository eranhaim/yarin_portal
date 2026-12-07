import type { AdiBlockReason, AdiLevel, AdiOwner, AdiReport, AdiTicket, AdiTicketKind } from '../../lib/types'

// Shared pieces of Adi's admin screens: labels, the status chip, and the weekly report card.

// Yarin's four statuses (2026-12-06), set by what the participant really does.
export const LEVEL: Record<AdiLevel, { label: string; hint: string }> = {
  green: { label: 'מתקדם', hint: 'מבצע משימות, עונה ומתקדם לעבר היעדים' },
  yellow: { label: 'תקוע', hint: 'משתתף ועונה, אבל העבודה לא זזה: לא ברור לו, חסם מקצועי או מנטלי' },
  orange: { label: 'מתרחק', hint: 'הקשר נחלש: עונה באיחור או לא עונה, מעט פעילות במערכת' },
  red: { label: 'בסיכון עזיבה', hint: 'לא מרוצה, מדבר על עזיבה או החזר, נעלם לזמן ארוך או במשבר' },
}

export const BLOCK_REASON: Record<AdiBlockReason, string> = {
  understanding: 'לא ברור לו מה או איך',
  time: 'אין זמן',
  ability: 'הביצוע קשה לו',
  motivation: 'מוטיבציה',
  other: 'סיבה אחרת',
}

export const WITH: Record<AdiOwner, string> = { yarin: 'ירין', oren: 'אורן', both: 'ירין ואורן' }

export const TICKET_KIND: Record<AdiTicketKind, string> = {
  help: 'בקשת עזרה',
  question: 'שאלה מקצועית',
  negative: 'משוב שלילי',
  urgent: 'דחוף',
  win: 'הצלחה',
  leave: 'רוצה להפסיק',
  technical: 'בעיה טכנית',
  payment: 'תשלום',
}

export const OWNER: Record<AdiOwner, string> = { yarin: 'לירין', oren: 'לאורן', both: 'לשניכם' }

/** What Adi passes with a case (PDF task 53), so that Yarin or Oran do not have to read the whole conversation. */
export function TicketHandoff({ ticket }: { ticket: Pick<AdiTicket, 'context' | 'recommendation'> }) {
  if (!ticket.context && !ticket.recommendation) return null
  return (
    <dl className="adi-handoff">
      {ticket.context && (
        <div>
          <dt>הרקע</dt>
          <dd>{ticket.context}</dd>
        </div>
      )}
      {ticket.recommendation && (
        <div>
          <dt>ההמלצה של עדי</dt>
          <dd>{ticket.recommendation}</dd>
        </div>
      )}
    </dl>
  )
}

export const DAYS = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת']

export function StatusChip({ level, small }: { level: AdiLevel; small?: boolean }) {
  return (
    <span className={`adi-status adi-status--${level}${small ? ' adi-status--sm' : ''}`} title={LEVEL[level].hint}>
      <i aria-hidden="true" /> {LEVEL[level].label}
    </span>
  )
}

/** "לפני 3 ימים" */
export function ago(iso: string | null): string {
  if (!iso) return ''
  const minutes = Math.round((Date.now() - new Date(iso).getTime()) / 60_000)
  if (minutes < 1) return 'עכשיו'
  if (minutes < 60) return `לפני ${minutes} דק׳`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return hours === 1 ? 'לפני שעה' : `לפני ${hours} שעות`
  const days = Math.round(hours / 24)
  return days === 1 ? 'אתמול' : `לפני ${days} ימים`
}

const weekLabel = (week: string) => {
  const [y, m, d] = week.split('-')
  return `${d}.${m}.${y?.slice(2)}`
}

const shekels = (n: number) => `₪${Math.round(n).toLocaleString('he-IL')}`

export function ReportCard({ report, name }: { report: AdiReport; name?: string }) {
  const metrics: { label: string; value: string | null }[] = [
    { label: 'ביצוע משימות', value: report.tasks === null ? null : `${report.tasks}%` },
    { label: 'מוטיבציה מדווחת', value: report.motivation === null ? null : `${report.motivation}/10` },
    { label: 'פניות יזומות', value: report.outreach === null ? null : String(report.outreach) },
    { label: 'תכנים שעלו', value: report.content === null ? null : String(report.content) },
    { label: 'שיחות מכירה', value: report.calls === null ? null : String(report.calls) },
    { label: 'עסקאות שנסגרו', value: report.deals === null ? null : String(report.deals) },
    { label: 'הכנסות השבוע', value: report.revenue === null ? null : shekels(report.revenue) },
    { label: 'שביעות רצון', value: report.satisfaction === null ? null : `${report.satisfaction}/10` },
  ]
  return (
    <article className={`adi-report adi-report--${report.status}`}>
      <header className="adi-report__head">
        <div>
          <h3>דוח התקדמות שבועי</h3>
          <small>
            {name ? `${name} · ` : ''}שבוע שהתחיל ב-{weekLabel(report.week)}
          </small>
        </div>
        <StatusChip level={report.status} />
      </header>
      {report.statusReason && <p className="adi-report__reason">{report.statusReason}</p>}
      <dl className="adi-report__metrics">
        {metrics.map((m) => (
          <div key={m.label} className={m.value === null ? 'is-empty' : ''}>
            <dt>{m.label}</dt>
            <dd>{m.value ?? 'לא דווח'}</dd>
          </div>
        ))}
      </dl>
      <div className="adi-report__notes">
        {report.achievement && (
          <p>
            <b>ההישג של השבוע</b>
            {report.achievement}
          </p>
        )}
        {report.blocker && (
          <p>
            <b>החסם המרכזי</b>
            {report.blocker}
          </p>
        )}
        {report.actionYarin && (
          <p>
            <b>פעולה נדרשת מירין</b>
            {report.actionYarin}
          </p>
        )}
        {report.actionOren && (
          <p>
            <b>פעולה נדרשת מאורן</b>
            {report.actionOren}
          </p>
        )}
      </div>
      {report.recommendation && (
        <p className="adi-report__advice">
          <b>המלצת עדי:</b> {report.recommendation}
        </p>
      )}
      {report.summary && <p className="adi-report__summary">{report.summary}</p>}
    </article>
  )
}
