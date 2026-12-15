import type { Types } from 'mongoose'
import { israelDay } from '../game/crm.ts'
import { CRM_OPEN_STATUSES, CrmLead } from '../models/Business.ts'
import { TaskTemplates } from '../models/TaskTemplates.ts'
import type { CheckKey } from '../models/WorkPlan.ts'
import type { CheckValue, Ready } from './readiness.ts'

// The P1 task templates (Yarin, 15 Dec, answer 11): the daily lines of sales work, by sales readiness.
//
//   ready to sell   outreach, old leads, follow-ups, booking meetings, sales calls, past customers, open quotes,
//                   collecting payments
//   not ready yet   choosing the direction, research calls, a demand check, a first offer
//
// Each template measures one thing in the customer's data (fixed here); Yarin and Oran edit the wording, the time,
// the level, the order and which ones are on (TaskTemplates in the admin area). A line shows only when there is work
// for it in the data (a lead that waits, a payment that is open), and says how many. A line is "done today" when the
// work of today is recorded in the system. Nothing is created in the database for the customer.

export const READY_KEYS = ['outreach', 'old-leads', 'followups', 'book-meetings', 'sales-calls', 'past-customers', 'open-quotes', 'collect'] as const
export const BUILD_KEYS = ['direction', 'research-calls', 'demand-check', 'first-offer'] as const
export type TemplateKey = (typeof READY_KEYS)[number] | (typeof BUILD_KEYS)[number]
export const TEMPLATE_KEYS: readonly TemplateKey[] = [...READY_KEYS, ...BUILD_KEYS]
export const isTemplateKey = (v: unknown): v is TemplateKey => typeof v === 'string' && (TEMPLATE_KEYS as readonly string[]).includes(v)

export type TaskTemplate = { key: TemplateKey; title: string; result: string; minutes: number; level: 1 | 2 | 3 | 4; active: boolean; order: number }

/** What each template measures, for the admin editor (fixed in the code). */
export const TEMPLATE_MEASURE: Record<TemplateKey, { group: 'ready' | 'build'; when: string; done: string; path: string }> = {
  outreach: { group: 'ready', when: 'תמיד, אצל מי שמוכן למכור או מתחיל לפנות', done: 'נרשמה היום פנייה חדשה ב־CRM', path: '/business/crm' },
  'old-leads': { group: 'ready', when: 'יש פניות פתוחות שלא נגעו בהן 14 יום ומעלה', done: 'נרשם היום קשר עם פנייה ישנה', path: '/business/crm' },
  followups: { group: 'ready', when: 'יש פולואפים שהגיע הזמן שלהם', done: 'כל הפולואפים של היום נרשמו', path: '/business/crm' },
  'book-meetings': { group: 'ready', when: 'יש פניות בשיחה או מתאימות בלי פגישה', done: 'נקבעה היום פגישה', path: '/business/crm' },
  'sales-calls': { group: 'ready', when: 'יש שיחת מכירה היום או ביומיים הקרובים', done: 'נרשמה היום שיחה או פגישה', path: '/business/crm' },
  'past-customers': { group: 'ready', when: 'יש לקוחות שסגרו לפני 30 יום ומעלה ולא היה איתם קשר', done: 'נרשם היום קשר עם לקוח קודם', path: '/business/crm' },
  'open-quotes': { group: 'ready', when: 'יש הצעות מחיר פתוחות (פניות בשלב פולואפ)', done: 'נרשם היום פולואפ על הצעה', path: '/business/crm' },
  collect: { group: 'ready', when: 'יש עסקאות שנסגרו ולא נגבו במלואן', done: 'נרשם היום תשלום', path: '/business/crm' },
  direction: { group: 'build', when: 'בדיקת השירות או הבעיה עוד לא עברה', done: 'נסגר כשהבדיקה עוברת', path: '/business/research' },
  'research-calls': { group: 'build', when: 'תמיד, אצל מי שבודק את הכיוון', done: 'נרשמה היום שיחת מחקר', path: '/business/research' },
  'demand-check': { group: 'build', when: 'בדיקת הקהל עוד לא עברה', done: 'נרשמה היום פנייה או שיחת מחקר', path: '/business/crm' },
  'first-offer': { group: 'build', when: 'בדיקת ההצעה והמחיר עוד לא עברה', done: 'נסגר כשיש מחיר בתוכנית המכירות או ב־CRM', path: '/business/crm' },
}

export const DEFAULT_TEMPLATES: TaskTemplate[] = [
  { key: 'followups', title: 'פולואפ לפניות שמחכות', result: 'הודעה או שיחה לכל פנייה, ורישום של מה שקרה בכרטיס שלה', minutes: 20, level: 1, active: true, order: 1 },
  { key: 'sales-calls', title: 'שיחות המכירה הקרובות', result: 'שיחה שהתקיימה, ותוצאה רשומה ב־CRM: נסגר, פולואפ או לא מתאים', minutes: 45, level: 1, active: true, order: 2 },
  { key: 'collect', title: 'גבייה מעסקאות שנסגרו', result: 'תשלום שנרשם ב־CRM, או מועד תשלום שסוכם', minutes: 15, level: 1, active: true, order: 3 },
  { key: 'open-quotes', title: 'סגירת הצעות מחיר פתוחות', result: 'תשובה מכל מי שקיבל הצעה: כן, לא, או מועד לשיחה', minutes: 20, level: 1, active: true, order: 4 },
  { key: 'book-meetings', title: 'קביעת שיחות מכירה', result: 'מועד לשיחה עם פניות שכבר מדברות איתכם', minutes: 20, level: 1, active: true, order: 5 },
  { key: 'outreach', title: 'פניות יזומות ללקוחות פוטנציאליים', result: 'פניות חדשות שנרשמו היום ב־CRM', minutes: 30, level: 1, active: true, order: 6 },
  { key: 'old-leads', title: 'חזרה לפניות ישנות', result: 'הודעה לפניות שלא דיברתם איתן שבועיים, ורישום ב־CRM', minutes: 20, level: 1, active: true, order: 7 },
  { key: 'past-customers', title: 'פנייה ללקוחות קודמים', result: 'הודעה ללקוח קודם: המשך, הפניה או המלצה', minutes: 15, level: 1, active: true, order: 8 },
  { key: 'direction', title: 'בחירת כיוון: שירות אחד ולמי הוא', result: 'משפט אחד: מה אתם מוכרים, למי, ואיזו בעיה זה פותר', minutes: 30, level: 1, active: true, order: 9 },
  { key: 'research-calls', title: 'שיחת מחקר עם אדם מהקהל', result: 'שיחה רשומה בדף המחקר, עם מה שלמדתם', minutes: 30, level: 1, active: true, order: 10 },
  { key: 'demand-check', title: 'בדיקת ביקוש', result: 'פנייה או שיחה עם אנשים מהקהל, רשומה ב־CRM או בדף המחקר', minutes: 25, level: 1, active: true, order: 11 },
  { key: 'first-offer', title: 'בניית הצעה ראשונה ומחיר', result: 'הצעה אחת עם מחיר, רשומה בתוכנית המכירות', minutes: 30, level: 1, active: true, order: 12 },
]

/** The templates in force: the saved ones, with every template the code knows (a new one comes from the defaults). */
export async function taskTemplates(): Promise<{ templates: TaskTemplate[]; by: string; at: Date | null; saved: boolean }> {
  const doc = await TaskTemplates.findOne({ key: 'main' }).lean()
  const saved = new Map((doc?.templates ?? []).filter((t) => isTemplateKey(t.key)).map((t) => [t.key as TemplateKey, t]))
  const templates = DEFAULT_TEMPLATES.map((d) => {
    const s = saved.get(d.key)
    return s ? { key: d.key, title: s.title, result: s.result ?? '', minutes: s.minutes ?? d.minutes, level: (s.level ?? d.level) as TaskTemplate['level'], active: s.active !== false, order: s.order ?? d.order } : d
  }).sort((a, b) => a.order - b.order)
  return { templates, by: doc?.by ?? '', at: doc?.updatedAt ?? null, saved: Boolean(doc) }
}

/** The data of each template for one customer: how many are waiting (null: no data), and whether today's work is recorded. */
export type TemplateFact = { count: number | null; doneToday: boolean; detail: string }
export type TemplateFacts = Record<TemplateKey, TemplateFact>

const plural = (n: number, one: string, many: string) => (n === 1 ? one : `${n} ${many}`)

/** Which templates show for a customer, in order. Pure: the rules have a check of their own. */
export function templateLines(
  templates: TaskTemplate[],
  readiness: Ready,
  checks: Record<CheckKey, CheckValue>,
  facts: TemplateFacts,
  max = 4,
): (TaskTemplate & TemplateFact & { group: 'ready' | 'build'; path: string })[] {
  const groups: ('ready' | 'build')[] = readiness === 'selling' ? ['ready'] : readiness === 'research' ? ['build'] : ['ready', 'build']
  const shows = (t: TaskTemplate): boolean => {
    const f = facts[t.key]
    switch (t.key) {
      case 'outreach':
      case 'research-calls':
        return true
      case 'direction':
        return checks.service !== 'yes' || checks.problem !== 'yes'
      case 'demand-check':
        return checks.audience !== 'yes'
      case 'first-offer':
        return checks.offer !== 'yes'
      default:
        // A line of the CRM shows when there is work for it (or when it was done today, so the day keeps it).
        return (f.count ?? 0) > 0 || f.doneToday
    }
  }
  const lines = templates
    .filter((t) => t.active && groups.includes(TEMPLATE_MEASURE[t.key].group) && shows(t))
    .sort((a, b) => groups.indexOf(TEMPLATE_MEASURE[a.key].group) - groups.indexOf(TEMPLATE_MEASURE[b.key].group) || a.order - b.order)
  return lines.slice(0, max).map((t) => ({ ...t, ...facts[t.key], group: TEMPLATE_MEASURE[t.key].group, path: TEMPLATE_MEASURE[t.key].path }))
}

/** The moment the Israel day starts (00:00 in Israel, 2 or 3 hours before 00:00 UTC). */
const israelMidnight = (day: string) => {
  const utc = new Date(`${day}T00:00:00Z`)
  const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Jerusalem', hour: '2-digit', hourCycle: 'h23' }).format(utc))
  return new Date(utc.getTime() - hour * 3_600_000)
}

const addDays = (day: string, n: number) => {
  const d = new Date(`${day}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}

/** The facts of the templates, from the CRM and the research calls. */
export async function templateFacts(customerId: Types.ObjectId, today = israelDay(), outreachLeft: number | null = null): Promise<TemplateFacts> {
  const ago14 = new Date(Date.now() - 14 * 86_400_000)
  const ago30 = new Date(Date.now() - 30 * 86_400_000)
  const day30 = addDays(today, -30)
  const open = { customerId, status: { $in: CRM_OPEN_STATUSES }, optOut: { $ne: true } }
  const { ResearchCall } = await import('../models/Research.ts')
  const [anyLead, newToday, old, oldToday, due, dueTodayLeft, talking, bookedToday, soon, callsToday, past, pastToday, quotes, quotesToday, won, paidToday, research, researchToday] = await Promise.all([
    CrmLead.exists({ customerId }),
    CrmLead.countDocuments({ customerId, receivedOn: today }),
    CrmLead.countDocuments({ ...open, updatedAt: { $lt: ago14 } }),
    CrmLead.countDocuments({ ...open, receivedOn: { $lte: addDays(today, -14) }, 'log.on': today }),
    CrmLead.countDocuments({ ...open, followUpOn: { $ne: null, $lte: today } }),
    CrmLead.countDocuments({ ...open, followUpOn: { $ne: null, $lte: today }, 'log.on': { $ne: today } }),
    CrmLead.countDocuments({ ...open, status: { $in: ['talking', 'fit'] }, $or: [{ meetingOn: null }, { meetingOn: { $lt: today } }] }),
    CrmLead.countDocuments({ customerId, meetingOn: { $gte: today }, updatedAt: { $gte: israelMidnight(today) } }),
    CrmLead.countDocuments({ customerId, meetingOn: { $gte: today, $lte: addDays(today, 2) } }),
    CrmLead.countDocuments({ customerId, log: { $elemMatch: { on: today, kind: { $in: ['call', 'meeting'] } } } }),
    CrmLead.countDocuments({ customerId, status: 'won', wonOn: { $ne: null, $lte: day30 }, optOut: { $ne: true }, updatedAt: { $lt: ago30 } }),
    CrmLead.countDocuments({ customerId, status: 'won', wonOn: { $lte: day30 }, 'log.on': today }),
    CrmLead.countDocuments({ ...open, status: 'followup' }),
    CrmLead.countDocuments({ ...open, status: 'followup', 'log.on': today }),
    CrmLead.find({ customerId, status: 'won', value: { $gt: 0 } }).select('value payments').limit(500).lean(),
    CrmLead.countDocuments({ customerId, 'payments.on': today }),
    ResearchCall.countDocuments({ customerId, kind: 'research', on: { $gte: addDays(today, -6) } }),
    ResearchCall.countDocuments({ customerId, kind: 'research', on: today }),
  ])
  const crm = Boolean(anyLead)
  const unpaid = won.filter((l) => (l.payments ?? []).reduce((s, p) => s + p.amount, 0) < (l.value ?? 0))
  const owed = unpaid.reduce((s, l) => s + (l.value ?? 0) - (l.payments ?? []).reduce((x, p) => x + p.amount, 0), 0)
  const c = (n: number) => (crm ? n : null)
  return {
    outreach: {
      count: outreachLeft,
      doneToday: newToday > 0,
      detail: outreachLeft !== null && outreachLeft > 0 ? `עוד ${outreachLeft} פניות עד היעד של השבוע` : newToday > 0 ? `${newToday} פניות נרשמו היום` : 'פניות לאנשים מהקהל, ורישום שלהן ב־CRM',
    },
    'old-leads': { count: c(old), doneToday: oldToday > 0, detail: plural(old, 'פנייה אחת לא קיבלה מענה שבועיים', 'פניות לא קיבלו מענה שבועיים') },
    followups: { count: c(due), doneToday: crm && due > 0 && dueTodayLeft === 0, detail: plural(due, 'פנייה אחת מחכה לפולואפ', 'פניות מחכות לפולואפ') },
    'book-meetings': { count: c(talking), doneToday: bookedToday > 0, detail: plural(talking, 'פנייה אחת בשיחה בלי פגישה קבועה', 'פניות בשיחה בלי פגישה קבועה') },
    'sales-calls': { count: c(soon), doneToday: callsToday > 0, detail: plural(soon, 'שיחה אחת היום או ביומיים הקרובים', 'שיחות היום או ביומיים הקרובים') },
    'past-customers': { count: c(past), doneToday: pastToday > 0, detail: plural(past, 'לקוח קודם אחד בלי קשר חודש', 'לקוחות קודמים בלי קשר חודש') },
    'open-quotes': { count: c(quotes), doneToday: quotesToday > 0, detail: plural(quotes, 'הצעה אחת מחכה לתשובה', 'הצעות מחכות לתשובה') },
    collect: { count: c(unpaid.length), doneToday: paidToday > 0, detail: unpaid.length ? `${plural(unpaid.length, 'עסקה אחת', 'עסקאות')} עם ${Math.round(owed).toLocaleString('he-IL')} ₪ שעוד לא נגבו` : '' },
    direction: { count: null, doneToday: false, detail: 'כתבו את זה גם באבחון או בדף המחקר' },
    'research-calls': { count: research, doneToday: researchToday > 0, detail: research > 0 ? `${research} שיחות מחקר השבוע` : 'שיחה של 20 דקות עם אדם מהקהל, רשומה בדף המחקר' },
    'demand-check': { count: null, doneToday: newToday > 0 || researchToday > 0, detail: 'פנייה או שיחה עם אנשים מהקהל, כדי לראות אם יש ביקוש' },
    'first-offer': { count: null, doneToday: false, detail: 'מה מקבלים, ובכמה. רושמים בתוכנית המכירות ב־CRM' },
  }
}
