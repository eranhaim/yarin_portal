import { model, Schema, type HydratedDocument, type InferSchemaType, type Types } from 'mongoose'

// The customer's own business tools: the finance table (money per month) and the CRM (their leads and clients).
// Both belong to the customer. The admins see the finance table and a summary of the CRM, never the leads' details.

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/
const DAY = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/

// ---------- The finance table ----------

export const FINANCE_KINDS = ['income', 'expense'] as const
export type FinanceKind = (typeof FINANCE_KINDS)[number]
export const MAX_FINANCE_LINES = 60
/** Three years of columns at most. */
export const MAX_FINANCE_MONTHS = 36

const financeLineSchema = new Schema({
  kind: { type: String, enum: FINANCE_KINDS, required: true },
  name: { type: String, trim: true, maxlength: 60, default: '' },
  /** ₪ per month ("YYYY-MM"). A month without a key is empty, which is not the same as zero. */
  values: { type: Map, of: Number, default: () => new Map() },
})

const financeSheetSchema = new Schema(
  {
    customerId: { type: Schema.Types.ObjectId, ref: 'Customer', required: true, unique: true },
    /** The first month column. The table runs from it to the current month. */
    from: { type: String, required: true, match: MONTH },
    lines: { type: [financeLineSchema], default: [] },
    /** Grows on every save, so two open tabs cannot overwrite each other in silence. */
    rev: { type: Number, default: 0 },
  },
  { timestamps: true },
)

export type FinanceSheetDoc = HydratedDocument<InferSchemaType<typeof financeSheetSchema>>
export const FinanceSheet = model('FinanceSheet', financeSheetSchema)

// ---------- The CRM ----------

export const CRM_SOURCES = ['instagram', 'whatsapp', 'facebook', 'referral', 'website', 'other'] as const
export type CrmSource = (typeof CRM_SOURCES)[number]
/** new → talking → meeting (a meeting or an offer, the sales call) → won / lost. */
export const CRM_STATUSES = ['new', 'talking', 'meeting', 'won', 'lost'] as const
export type CrmStatus = (typeof CRM_STATUSES)[number]
export const MAX_CRM_LEADS = 3000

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
    /** The next follow-up, as an Israel day ("YYYY-MM-DD"). */
    followUpOn: { type: String, match: DAY, default: null },
    notes: { type: String, trim: true, maxlength: 2000, default: '' },
    /** The day the lead came in: it counts as a new lead of that month. */
    receivedOn: { type: String, required: true, match: DAY },
    /** The days of the funnel steps (Israel days). They feed the monthly funnel. */
    meetingOn: { type: String, match: DAY, default: null },
    wonOn: { type: String, match: DAY, default: null },
    lostOn: { type: String, match: DAY, default: null },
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
  return {
    id: lead.id as string,
    name: lead.name,
    phone: lead.phone,
    source: lead.source as CrmSource,
    want: lead.want,
    value: lead.value ?? null,
    status: lead.status as CrmStatus,
    followUpOn: lead.followUpOn ?? null,
    notes: lead.notes,
    receivedOn: lead.receivedOn,
    meetingOn: lead.meetingOn ?? null,
    wonOn: lead.wonOn ?? null,
    lostOn: lead.lostOn ?? null,
    rank: lead.rank,
    fromOutside: Boolean(lead.externalId),
    createdAt: lead.createdAt,
    updatedAt: lead.updatedAt,
  }
}

/** Removes a deleted customer's business tools. */
export async function deleteBusinessTools(customerId: Types.ObjectId): Promise<void> {
  await Promise.all([FinanceSheet.deleteMany({ customerId }), CrmLead.deleteMany({ customerId })])
}
