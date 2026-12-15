import type { Types } from 'mongoose'
import { CrmLead, OtherIncome, SalesPlan } from '../models/Business.ts'
import { Customer } from '../models/Customer.ts'
import { Diagnosis, WorksheetResponse } from '../models/Game.ts'
import { Plan } from '../models/Plan.ts'
import { CHECK_KEYS, type CheckKey, type Readiness, type WorkPlanDoc } from '../models/WorkPlan.ts'

// Sales readiness (Yarin, 15 Dec, answer 4): five checks say whether a customer can sell now.
//
//   service   a service or product that can be delivered now
//   audience  an audience that can be reached
//   problem   they can say what problem it solves
//   offer     a first offer and a price
//   deliver   they can hold a sales call and deliver after it
//
// The system proposes each check from the customer's own data (the opening diagnosis, the lessons they handed in, the
// CRM and the money that came in), by rules only: no AI. Yarin and Oran can set any check, and the whole readiness,
// by hand on the customer page; what they set wins. The readiness is not tied to the stage of the lessons: a customer
// with an existing business sells from the first day.
//
// `checksOf` and `proposeReadiness` are pure, so the rules have a check of their own (scripts/tasks-check.ts).

export type CheckValue = 'yes' | 'no' | 'unknown'
export type Ready = Exclude<Readiness, 'auto'>

export type ReadinessCheck = {
  key: CheckKey
  label: string
  /** The value in force: the team's when they set it, else the system's. */
  value: CheckValue
  /** The value the rules give. */
  auto: CheckValue
  by: 'team' | 'auto'
  /** What the system saw, in one Hebrew line ("אין נתון" when it saw nothing). */
  evidence: string
  /** Where the customer adds the missing fact. */
  path: string
}

export type SalesReadiness = {
  checks: ReadinessCheck[]
  /** The readiness that the five checks give. */
  proposed: Ready
  /** The readiness in force (the team's, when they set one). */
  readiness: Ready
  by: 'team' | 'auto'
  /** The customer already sells (money came in, a deal was won, or the diagnosis says so). */
  existing: boolean
  /** Why the system proposed what it proposed, in one Hebrew line. */
  why: string
}

export const CHECK_LABEL: Record<CheckKey, string> = {
  service: 'יש שירות או מוצר שאפשר לספק כבר עכשיו',
  audience: 'יש קהל שאפשר להגיע אליו',
  problem: 'יודעים להגיד איזו בעיה זה פותר',
  offer: 'יש הצעה ראשונה ומחיר',
  deliver: 'יכולים לנהל שיחת מכירה ולספק אחריה',
}

const CHECK_PATH: Record<CheckKey, string> = {
  service: '/diagnosis',
  audience: '/business/crm',
  problem: '/business/research',
  offer: '/business/crm',
  deliver: '/coach',
}

/** The facts that the rules read. Every number is null when the system has no data for it. */
export type ReadinessFacts = {
  diagnosis: {
    what: string
    revenue: number | null
    leads: number | null
    calls: number | null
    deals: number | null
    price: number | null
    sources: string[]
    /** 1–5: how easy it is for them to hold a sales call and ask for money. */
    selling: number | null
    /** The hours a week they said they have ('2', '4', '8'), and the monthly income they aim for in half a year. */
    hours: string | null
    goalRevenue: number | null
  } | null
  crm: { leads: number; won: number; withValue: number }
  /** Money that came in (payments in the CRM and other income), in all time. */
  income: number
  salesPlanDeal: number | null
  /** Lessons they handed in: the one about their customer (avatar) and the one about the offer. */
  lessons: { customer: string | null; offer: string | null }
  researchCalls: number
}

type Proposed = { value: CheckValue; evidence: string }

const n = (v: number) => v.toLocaleString('he-IL')

/** Each check by rule. */
export function checksOf(f: ReadinessFacts): Record<CheckKey, Proposed> {
  const d = f.diagnosis
  const sold = (d?.revenue ?? 0) > 0 || (d?.deals ?? 0) > 0 || f.crm.won > 0 || f.income > 0

  const service: Proposed =
    f.crm.won > 0
      ? { value: 'yes', evidence: `${n(f.crm.won)} עסקאות שנסגרו ב־CRM` }
      : f.income > 0
        ? { value: 'yes', evidence: `נכנסו ${n(f.income)} ₪ לפי הכספים` }
        : (d?.revenue ?? 0) > 0
          ? { value: 'yes', evidence: `באבחון: הכנסה של ${n(d!.revenue!)} ₪ בחודש האחרון` }
          : (d?.deals ?? 0) > 0
            ? { value: 'yes', evidence: `באבחון: ${n(d!.deals!)} לקוחות חדשים שילמו` }
            : d && d.revenue === 0 && (d.deals ?? 0) === 0
              ? { value: 'no', evidence: 'באבחון: עוד לא היה לקוח שילם על השירות' }
              : { value: 'unknown', evidence: 'אין נתון: אין אבחון, עסקה או הכנסה' }

  const realSources = (d?.sources ?? []).filter((s) => s !== 'none')
  const audience: Proposed =
    f.crm.leads > 0
      ? { value: 'yes', evidence: `${n(f.crm.leads)} פניות ב־CRM` }
      : (d?.leads ?? 0) > 0
        ? { value: 'yes', evidence: `באבחון: ${n(d!.leads!)} פניות בחודש האחרון` }
        : realSources.length > 0
          ? { value: 'yes', evidence: `באבחון: לקוחות מגיעים מ־${realSources.length} מקורות` }
          : f.researchCalls > 0
            ? { value: 'yes', evidence: `${n(f.researchCalls)} שיחות מחקר עם הקהל` }
            : d && (d.sources.includes('none') || d.leads === 0)
              ? { value: 'no', evidence: 'באבחון: אין עדיין מקור קבוע של פניות' }
              : { value: 'unknown', evidence: 'אין נתון על הקהל' }

  const what = d?.what.trim() ?? ''
  const problem: Proposed = f.lessons.customer
    ? { value: 'yes', evidence: `הגישו את „${f.lessons.customer}”` }
    : what.length >= 25
      ? { value: 'yes', evidence: `באבחון: „${what.length > 70 ? `${what.slice(0, 69)}…` : what}”` }
      : what
        ? { value: 'unknown', evidence: 'באבחון יש תשובה קצרה מדי על מה מוכרים ולמי' }
        : { value: 'unknown', evidence: 'אין נתון: עוד לא כתבו מה מוכרים ולמי' }

  const offer: Proposed =
    (d?.price ?? 0) > 0
      ? { value: 'yes', evidence: `באבחון: מחיר ${n(d!.price!)} ₪ להצעה המרכזית` }
      : (f.salesPlanDeal ?? 0) > 0
        ? { value: 'yes', evidence: `בתוכנית המכירות: עסקה של ${n(f.salesPlanDeal!)} ₪` }
        : f.crm.withValue > 0
          ? { value: 'yes', evidence: `${n(f.crm.withValue)} פניות ב־CRM עם סכום עסקה` }
          : f.lessons.offer
            ? { value: 'yes', evidence: `הגישו את „${f.lessons.offer}”` }
            : d && d.price === 0
              ? { value: 'no', evidence: 'באבחון: אין עדיין מחיר להצעה' }
              : { value: 'unknown', evidence: 'אין נתון על הצעה ומחיר' }

  const deliver: Proposed =
    f.crm.won > 0
      ? { value: 'yes', evidence: 'כבר סגרו עסקה ב־CRM' }
      : (d?.deals ?? 0) > 0
        ? { value: 'yes', evidence: 'באבחון: לקוחות כבר שילמו אחרי שיחה' }
        : (d?.selling ?? 0) >= 4 && service.value === 'yes'
          ? { value: 'yes', evidence: `באבחון: נוח להם לנהל שיחת מכירה (${d!.selling} מתוך 5)` }
          : d?.selling != null && d.selling <= 2 && !sold
            ? { value: 'no', evidence: `באבחון: עוד לא נוח להם לבקש כסף (${d.selling} מתוך 5)` }
            : { value: 'unknown', evidence: 'אין נתון על שיחות מכירה' }

  return { service, audience, problem, offer, deliver }
}

/** The customer already sells. */
export const isExisting = (f: ReadinessFacts) => (f.diagnosis?.revenue ?? 0) > 0 || (f.diagnosis?.deals ?? 0) > 0 || f.crm.won > 0 || f.income > 0

/**
 * The readiness that the checks give.
 * selling: all five are yes, or the business already sells and no check is a clear no.
 * outreach: an audience and an offer (or a service and an audience), or an existing business: they start reaching out.
 * research: the rest. They check the direction first.
 */
export function proposeReadiness(values: Record<CheckKey, CheckValue>, existing: boolean): { ready: Ready; why: string } {
  const yes = (k: CheckKey) => values[k] === 'yes'
  const missing = CHECK_KEYS.filter((k) => !yes(k))
  if (missing.length === 0) return { ready: 'selling', why: 'כל חמש הבדיקות עברו' }
  if (existing && CHECK_KEYS.every((k) => values[k] !== 'no')) return { ready: 'selling', why: 'עסק שכבר מוכר: מוכרים מהיום הראשון' }
  if ((yes('audience') && yes('offer')) || (yes('service') && yes('audience')) || existing) {
    return { ready: 'outreach', why: existing ? 'עסק שכבר מוכר, ויש בדיקה שעוד לא עברה' : `יש קהל ו${yes('offer') ? 'הצעה' : 'שירות'}: מתחילים לפנות` }
  }
  return { ready: 'research', why: `חסר: ${missing.map((k) => CHECK_LABEL[k]).join(', ')}` }
}

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null)

/** The facts from the database. */
export async function readinessFacts(customerId: Types.ObjectId): Promise<ReadinessFacts> {
  const [diagnosis, leads, won, withValue, paid, other, sales, customer, research] = await Promise.all([
    Diagnosis.findOne({ customerId, submittedAt: { $ne: null } }).sort({ submittedAt: -1 }).select('answers').lean(),
    CrmLead.countDocuments({ customerId }),
    CrmLead.countDocuments({ customerId, status: 'won' }),
    CrmLead.countDocuments({ customerId, value: { $gt: 0 } }),
    CrmLead.aggregate<{ sum: number }>([{ $match: { customerId } }, { $unwind: '$payments' }, { $group: { _id: null, sum: { $sum: '$payments.amount' } } }]),
    OtherIncome.aggregate<{ sum: number }>([{ $match: { customerId } }, { $group: { _id: null, sum: { $sum: '$amount' } } }]),
    SalesPlan.findOne({ customerId }).select('deal').lean(),
    Customer.findById(customerId).select('planId taskProgress').lean(),
    import('../models/Research.ts').then((m) => m.ResearchCall.countDocuments({ customerId, kind: 'research' })),
  ])
  const a = (diagnosis?.answers ?? null) as Record<string, unknown> | null

  // The lessons about their customer and their offer that they handed in (or finished).
  const lessons: ReadinessFacts['lessons'] = { customer: null, offer: null }
  if (customer?.planId) {
    const plan = await Plan.findById(customer.planId).select('chapters.tasks._id chapters.tasks.title chapters.tasks.skill').lean()
    const bySkill = (plan?.chapters ?? []).flatMap((c) => c.tasks).filter((t) => t.skill === 'customer' || t.skill === 'offer')
    if (bySkill.length > 0) {
      const ids = bySkill.map((t) => t._id)
      const handed = await WorksheetResponse.find({ customerId, taskId: { $in: ids }, submittedAt: { $ne: null } }).select('taskId').lean()
      const done = new Set([...handed.map((r) => r.taskId.toString()), ...(customer.taskProgress ?? []).filter((p) => p.completedAt).map((p) => p.taskId.toString())])
      for (const t of bySkill) {
        const key = t.skill as 'customer' | 'offer'
        if (!lessons[key] && done.has(t._id.toString())) lessons[key] = t.title
      }
    }
  }

  return {
    diagnosis: a
      ? {
          what: typeof a.what === 'string' ? a.what : '',
          revenue: num(a.revenue),
          leads: num(a.leads),
          calls: num(a.calls),
          deals: num(a.deals),
          price: num(a.price),
          sources: Array.isArray(a.sources) ? a.sources.filter((s): s is string => typeof s === 'string') : [],
          selling: num(a.selling),
          hours: typeof a.hours === 'string' ? a.hours : null,
          goalRevenue: num(a.goalRevenue),
        }
      : null,
    crm: { leads, won, withValue },
    income: (paid[0]?.sum ?? 0) + (other[0]?.sum ?? 0),
    salesPlanDeal: num(sales?.deal),
    lessons,
    researchCalls: research,
  }
}

/** The five checks, with the team's values, and the readiness in force. */
export function salesReadinessOf(facts: ReadinessFacts, plan: WorkPlanDoc | null | undefined): SalesReadiness {
  const auto = checksOf(facts)
  const manual = new Map((plan?.checks ?? []).map((c) => [c.key as CheckKey, c.value as 'yes' | 'no']))
  const checks: ReadinessCheck[] = CHECK_KEYS.map((key) => {
    const set = manual.get(key)
    return { key, label: CHECK_LABEL[key], value: set ?? auto[key].value, auto: auto[key].value, by: set ? 'team' : 'auto', evidence: auto[key].evidence, path: CHECK_PATH[key] }
  })
  const existing = isExisting(facts)
  const values = Object.fromEntries(checks.map((c) => [c.key, c.value])) as Record<CheckKey, CheckValue>
  const { ready, why } = proposeReadiness(values, existing)
  const byTeam = plan && plan.readiness && plan.readiness !== 'auto' ? (plan.readiness as Ready) : null
  return { checks, proposed: ready, readiness: byTeam ?? ready, by: byTeam ? 'team' : 'auto', existing, why }
}

export async function salesReadiness(customerId: Types.ObjectId, plan: WorkPlanDoc | null | undefined): Promise<SalesReadiness> {
  return salesReadinessOf(await readinessFacts(customerId), plan)
}

/** The readiness in one English paragraph, for the coaches and Adi: what is known and what is still missing. */
export function readinessText(r: SalesReadiness): string {
  const EN: Record<CheckKey, string> = {
    service: 'a service or product they can deliver now',
    audience: 'an audience they can reach',
    problem: 'they can say what problem it solves',
    offer: 'a first offer and a price',
    deliver: 'they can hold a sales call and deliver',
  }
  const lines = r.checks.map((c) => `- ${EN[c.key]}: ${c.value === 'yes' ? 'yes' : c.value === 'no' ? 'NO' : 'not known yet'}${c.by === 'team' ? ' (set by Yarin and Oran)' : ''}`)
  return [`## Sales readiness (${r.readiness}${r.by === 'team' ? ', set by Yarin and Oran' : ', proposed by the system'}${r.existing ? '; the business already sells' : ''})`, ...lines].join('\n')
}
