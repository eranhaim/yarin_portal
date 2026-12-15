import { model, Schema, type HydratedDocument, type InferSchemaType, type Types } from 'mongoose'
import { deleteBoosts } from './Boost.ts'
import { deleteContent } from './Content.ts'
import { ProfitPlan } from './ProfitPlan.ts'

// The customer's own business tools: the finance table (money per month) and the CRM (their leads and clients).
// Both belong to the customer. The admins see the finance table and a summary of the CRM, never the leads' details.

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/
const DAY = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/

// ---------- The finance table ----------

/**
 * The kinds of lines: income, fixed expenses, variable expenses ('expense', the old name, so saved tables keep their
 * meaning) and debt repayments. Repayments leave the bank account but are not an expense of the business: they come
 * off the cash flow, not off the profit.
 */
export const FINANCE_KINDS = ['income', 'fixed', 'expense', 'debt'] as const
export type FinanceKind = (typeof FINANCE_KINDS)[number]
export const MAX_FINANCE_LINES = 60
/** Three years of columns at most. */
export const MAX_FINANCE_MONTHS = 36
/**
 * The largest sum one cell or one monthly number can hold: 5 million ₪ a month. Above it is a typo (an extra zero, as
 * in the 10 million ₪ December that opened levels and prizes), not a small business.
 */
export const MAX_MONTH_MONEY = 5_000_000
export const MAX_DEBT_LEFT = 50_000_000
export const MAX_DEBTS = 20

/** A loan or a debt that the business pays back: what is left and the monthly payment. */
const debtSchema = new Schema({
  name: { type: String, trim: true, maxlength: 60, default: '' },
  left: { type: Number, min: 0, default: 0 },
  monthly: { type: Number, min: 0, default: null },
  /** The row of the "money map" lesson that wrote this debt ('' = the customer added it here). See game/lessonMoneyRules.ts. */
  origin: { type: String, default: '', maxlength: 160 },
  /** What the lesson last wrote ({ name, left, monthly }): a field that still equals it follows the lesson. */
  synced: { type: Schema.Types.Mixed, default: null },
})

const financeLineSchema = new Schema({
  kind: { type: String, enum: FINANCE_KINDS, required: true },
  name: { type: String, trim: true, maxlength: 60, default: '' },
  /** ₪ per month ("YYYY-MM"). A month without a key is empty, which is not the same as zero. */
  values: { type: Map, of: Number, default: () => new Map() },
  /** The row of the "money map" lesson that wrote this line ('' = the customer made it here). */
  origin: { type: String, default: '', maxlength: 160 },
  /**
   * What the lesson last wrote in the line ({ name, kind, values }). A cell that still equals it follows the lesson;
   * a cell that the customer changed here is theirs, and the lesson does not write over it.
   */
  synced: { type: Schema.Types.Mixed, default: null },
  /** Per month: who wrote the number, when, and its earlier numbers (see CellMeta in game/lessonMoneyRules.ts). */
  cells: { type: Schema.Types.Mixed, default: null },
})

/** The link of a money table to the "money map" lesson. */
export const lessonLinkSchema = new Schema(
  {
    taskId: { type: String, default: '' },
    /** The last of the lesson's three months, when the customer set it ('' = worked out from the answers). */
    anchor: { type: String, default: '' },
    /** Lines and debts of the lesson that the customer removed here: the lesson does not bring them back. */
    removed: { type: [String], default: [] },
    /** The customer's answer for numbers that waited ("income:2026-10"): 'add' or 'skip'. */
    choices: { type: Map, of: String, default: () => new Map() },
    /** When the lesson last changed something here. */
    at: { type: Date, default: null },
  },
  { _id: false },
)

const financeSheetSchema = new Schema(
  {
    customerId: { type: Schema.Types.ObjectId, ref: 'Customer', required: true, unique: true },
    /** The first month column. The table runs from it to the current month. */
    from: { type: String, required: true, match: MONTH },
    lines: { type: [financeLineSchema], default: [] },
    /**
     * The monthly income goal, by the month it starts in. A goal holds for the months after it until a newer one, so
     * the customer sets it once. Zero means no goal from that month.
     */
    goals: { type: Map, of: Number, default: () => new Map() },
    /** A link to the customer's own sheet (Google Sheets, Excel online), so they open it from here. */
    sheetUrl: { type: String, trim: true, maxlength: 500, default: '' },
    debts: { type: [debtSchema], default: [] },
    lesson: { type: lessonLinkSchema, default: null },
    /** Grows on every save, so two open tabs cannot overwrite each other in silence. */
    rev: { type: Number, default: 0 },
  },
  { timestamps: true },
)

export type FinanceSheetDoc = HydratedDocument<InferSchemaType<typeof financeSheetSchema>>
export const FinanceSheet = model('FinanceSheet', financeSheetSchema)

// ---------- The CRM ----------

/** Where the lead came from. 'paid' is a sponsored campaign (Yarin's lead sheet: "ממומן"). */
export const CRM_SOURCES = ['instagram', 'whatsapp', 'facebook', 'referral', 'website', 'paid', 'other'] as const
export type CrmSource = (typeof CRM_SOURCES)[number]
/**
 * The sales funnel of the DM method (Yarin, 7 Dec): new → talking (in the DM) → fit (the needs are clear and they fit)
 * → meeting (a call is booked: the sales call or the offer) → followup (heard the price, waiting for an answer) →
 * won. A lead leaves the funnel as lost (did not close) or unfit (not a fit for the service).
 */
export const CRM_STATUSES = ['new', 'talking', 'fit', 'meeting', 'followup', 'won', 'lost', 'unfit'] as const
export type CrmStatus = (typeof CRM_STATUSES)[number]
/** The stages of a lead that is still in the funnel. */
export const CRM_OPEN_STATUSES: CrmStatus[] = ['new', 'talking', 'fit', 'meeting', 'followup']
/**
 * The heat of a lead, apart from its stage (Yarin's method): 1 = they contacted us on their own, 2 = they answered a
 * call to action, 3 = a warm contact after an interaction, 4 = a cold contact.
 */
export const CRM_HEATS = [1, 2, 3, 4] as const
export type CrmHeat = (typeof CRM_HEATS)[number]
export const MAX_CRM_LEADS = 3000
/** Why a lead did not close. */
export const CRM_LOST_REASONS = ['price', 'timing', 'no-answer', 'not-fit', 'competitor', 'other'] as const
export type CrmLostReason = (typeof CRM_LOST_REASONS)[number]
/** The kinds of contact in a lead's log: a call, a meeting, a message, a follow-up. */
export const CRM_LOG_KINDS = ['call', 'meeting', 'message', 'followup'] as const
export type CrmLogKind = (typeof CRM_LOG_KINDS)[number]
export const MAX_CRM_LOG = 200
export const MAX_CRM_PAYMENTS = 60

const crmLogSchema = new Schema({
  kind: { type: String, enum: CRM_LOG_KINDS, required: true },
  on: { type: String, required: true, match: DAY },
  note: { type: String, trim: true, maxlength: 300, default: '' },
})

/** Money that came in for the deal. Collections stay apart from the deal value (turnover) and from income. */
const crmPaymentSchema = new Schema({
  on: { type: String, required: true, match: DAY },
  amount: { type: Number, required: true, min: 1, max: 100_000_000 },
})

const crmLeadSchema = new Schema(
  {
    customerId: { type: Schema.Types.ObjectId, ref: 'Customer', required: true, index: true },
    name: { type: String, trim: true, required: true, maxlength: 80 },
    phone: { type: String, trim: true, maxlength: 30, default: '' },
    source: { type: String, enum: CRM_SOURCES, default: 'other' },
    /** What they want: a product, a service, a question. */
    want: { type: String, trim: true, maxlength: 300, default: '' },
    /** The deal value in ₪, when known. */
    value: { type: Number, min: 0, max: 100_000_000, default: null },
    status: { type: String, enum: CRM_STATUSES, default: 'new' },
    /** 1 (they contacted us) to 4 (cold). Null: not set. */
    heat: { type: Number, min: 1, max: 4, default: null },
    /** Why the lead is stuck, if it is ("סיבת תקיעה"). */
    stuck: { type: String, trim: true, maxlength: 200, default: '' },
    /** The person asked not to get more messages. The lead leaves the follow-up lists, and nobody writes to them. */
    optOut: { type: Boolean, default: false },
    /** The next follow-up, as an Israel day ("YYYY-MM-DD"). */
    followUpOn: { type: String, match: DAY, default: null },
    notes: { type: String, trim: true, maxlength: 2000, default: '' },
    /** The day the lead came in: it counts as a new lead of that month. */
    receivedOn: { type: String, required: true, match: DAY },
    /** The days of the funnel steps (Israel days). They feed the monthly funnel. */
    meetingOn: { type: String, match: DAY, default: null },
    wonOn: { type: String, match: DAY, default: null },
    lostOn: { type: String, match: DAY, default: null },
    /** Why it did not close (for a lost lead). */
    lostReason: { type: String, enum: [...CRM_LOST_REASONS, null], default: null },
    /** Calls, meetings and messages, as the customer logs them. */
    log: { type: [crmLogSchema], default: [] },
    payments: { type: [crmPaymentSchema], default: [] },
    /**
     * The post or video on the content board that brought the lead (Yarin: link leads and deals to the content that
     * made them). Null: not known. Leads saved before this field have none, which reads the same.
     */
    contentId: { type: Schema.Types.ObjectId, ref: 'ContentItem', default: null },
    /** The order inside a board column (lower comes first). */
    rank: { type: Number, default: 0 },
    /**
     * For leads that an outside tool brings (ManyChat: a new Instagram follower). Unique per customer and source.
     * No default: the unique index skips leads without it.
     */
    externalId: { type: String, trim: true, maxlength: 120 },
  },
  { timestamps: true },
)
// A partial index, not a sparse one: a sparse compound index still holds every lead (customerId and source are always
// set), so all the leads without an externalId would clash.
crmLeadSchema.index({ customerId: 1, source: 1, externalId: 1 }, { unique: true, partialFilterExpression: { externalId: { $type: 'string' } } })

export type CrmLeadDoc = HydratedDocument<InferSchemaType<typeof crmLeadSchema>>
export const CrmLead = model('CrmLead', crmLeadSchema)

export function toCrmLeadView(lead: CrmLeadDoc) {
  // The newest first; on the same day, the one logged last.
  const log = lead.log
    .map((entry, i) => ({ id: String(entry._id), kind: entry.kind as CrmLogKind, on: entry.on, note: entry.note, i }))
    .sort((a, b) => b.on.localeCompare(a.on) || b.i - a.i)
    .map(({ i: _i, ...entry }) => entry)
  const payments = lead.payments.map((p) => ({ id: String(p._id), on: p.on, amount: p.amount })).sort((a, b) => b.on.localeCompare(a.on))
  return {
    id: lead.id as string,
    name: lead.name,
    phone: lead.phone,
    source: lead.source as CrmSource,
    want: lead.want,
    value: lead.value ?? null,
    status: lead.status as CrmStatus,
    heat: (lead.heat ?? null) as CrmHeat | null,
    stuck: lead.stuck ?? '',
    optOut: Boolean(lead.optOut),
    followUpOn: lead.followUpOn ?? null,
    notes: lead.notes,
    receivedOn: lead.receivedOn,
    meetingOn: lead.meetingOn ?? null,
    wonOn: lead.wonOn ?? null,
    lostOn: lead.lostOn ?? null,
    lostReason: (lead.lostReason ?? null) as CrmLostReason | null,
    contentId: lead.contentId ? String(lead.contentId) : null,
    log,
    lastContactOn: log[0]?.on ?? null,
    payments,
    collected: payments.reduce((sum, p) => sum + p.amount, 0),
    rank: lead.rank,
    fromOutside: Boolean(lead.externalId),
    createdAt: lead.createdAt,
    updatedAt: lead.updatedAt,
  }
}

// ---------- Income from another source ----------

/**
 * Money that came in without a lead in the CRM: a workshop, a product sold in a shop, a client from before the CRM
 * (Yarin, 7 Dec: "an option to enter income from another source"). With the CRM payments it makes the list of sales
 * on the money page, each one with where it came from.
 */
const otherIncomeSchema = new Schema(
  {
    customerId: { type: Schema.Types.ObjectId, ref: 'Customer', required: true, index: true },
    on: { type: String, required: true, match: DAY },
    amount: { type: Number, required: true, min: 1, max: MAX_MONTH_MONEY },
    /** What the money was for. */
    note: { type: String, trim: true, maxlength: 120, default: '' },
    source: { type: String, enum: CRM_SOURCES, default: 'other' },
  },
  { timestamps: true },
)
export const OtherIncome = model('OtherIncome', otherIncomeSchema)
export const MAX_OTHER_INCOMES = 2000

// ---------- The conversion calculator ----------

/**
 * The customer's sales goal and the numbers behind it (Yarin, 7 Dec: "מחשבון המרה ויעדי פעילות"): a monthly income
 * goal, the average deal, the close rate of sales calls and the rate of leads that become calls. The page computes
 * the clients, calls and leads it takes, and the weekly activity goal; Adi compares the week's work with it.
 * The income here is the value of the deals, not the money received and not the profit.
 */
const salesPlanSchema = new Schema(
  {
    customerId: { type: Schema.Types.ObjectId, ref: 'Customer', required: true, unique: true },
    income: { type: Number, required: true, min: 1, max: MAX_MONTH_MONEY },
    deal: { type: Number, required: true, min: 1, max: MAX_MONTH_MONEY },
    /** Percent of the sales calls that become clients. */
    closeRate: { type: Number, required: true, min: 1, max: 100 },
    /** Percent of the leads that become sales calls. */
    callRate: { type: Number, required: true, min: 1, max: 100 },
    /** Work weeks in a month: the monthly goal divided by them is the weekly goal. */
    weeks: { type: Number, required: true, min: 1, max: 5 },
  },
  { timestamps: true },
)
export const SalesPlan = model('SalesPlan', salesPlanSchema)

/** What a plan asks for in a month and in a week. Every count goes up to a whole number (Yarin: round up). */
export function salesPlanNumbers(p: { income: number; deal: number; closeRate: number; callRate: number; weeks: number }) {
  const clients = Math.ceil(p.income / p.deal)
  const calls = Math.ceil((clients * 100) / p.closeRate)
  const leads = Math.ceil((calls * 100) / p.callRate)
  const week = (n: number) => Math.ceil(n / p.weeks)
  return { month: { clients, calls, leads }, week: { clients: week(clients), calls: week(calls), leads: week(leads) } }
}

// ---------- The customer's personal money ----------

/**
 * The customer's own money, apart from the business (Yarin, 14 Dec: "personal and business income apart"): the
 * personal income, expenses and repayments of the "money map" lesson, month by month, and the personal debts.
 * It never goes into the numbers of the business (the monthly reports, the rank, the prizes), and the team does not
 * see it here: it is the customer's.
 */
const personalMoneySchema = new Schema(
  {
    customerId: { type: Schema.Types.ObjectId, ref: 'Customer', required: true, unique: true },
    lines: { type: [financeLineSchema], default: [] },
    debts: { type: [debtSchema], default: [] },
    /** Lines and debts of the lesson that the customer removed here. */
    removed: { type: [String], default: [] },
    rev: { type: Number, default: 0 },
  },
  { timestamps: true },
)
export type PersonalMoneyDoc = HydratedDocument<InferSchemaType<typeof personalMoneySchema>>
export const PersonalMoney = model('PersonalMoney', personalMoneySchema)

/** Removes a deleted customer's business tools: the finance table, the CRM, the content board and the boosts. */
export async function deleteBusinessTools(customerId: Types.ObjectId): Promise<void> {
  await Promise.all([PersonalMoney.deleteMany({ customerId }), FinanceSheet.deleteMany({ customerId }), CrmLead.deleteMany({ customerId }), OtherIncome.deleteMany({ customerId }), SalesPlan.deleteMany({ customerId }), ProfitPlan.deleteMany({ customerId }), deleteContent(customerId), deleteBoosts(customerId)])
}
