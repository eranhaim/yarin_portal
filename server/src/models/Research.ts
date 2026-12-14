import { model, Schema, type HydratedDocument, type InferSchemaType, type Types } from 'mongoose'
import { deleteObjects } from '../storage.ts'

// "אווטאר ומחקר" (Yarin's list of 12/10, items 3 and 4): the research and sales calls that a customer keeps in the
// portal (a recording, an uploaded file or a pasted transcript), what was learned from them, and the avatar items
// that came out of them. The avatar itself still starts in the lesson's worksheet (content/sources.ts reads it);
// the items here are added on top of it, each with its source, and never without the customer's approval.
//
// Recordings live in the bucket under calls/<customerId>/… . They are private: only signed addresses open them.

// ---------- Categories ----------

/** The categories of the avatar (the same keys as content/sources.ts), and the objections that calls bring up. */
export const RESEARCH_CATEGORIES = ['pains', 'situations', 'limiting', 'mistakes', 'bridges', 'advancing', 'desires', 'goals', 'objections'] as const
export type ResearchCategory = (typeof RESEARCH_CATEGORIES)[number]
export const isResearchCategory = (value: unknown): value is ResearchCategory => typeof value === 'string' && (RESEARCH_CATEGORIES as readonly string[]).includes(value)

export const CALL_KINDS = ['research', 'sales'] as const
export type CallKind = (typeof CALL_KINDS)[number]
/** Who spoke with the customer: the same three kinds as the lesson's interview log. */
export const CALL_WHO = ['', 'current', 'past', 'potential'] as const
export type CallWho = (typeof CALL_WHO)[number]
export const CALL_SOURCES = ['record', 'upload', 'text'] as const
export type CallSource = (typeof CALL_SOURCES)[number]
export const CALL_STATUSES = ['uploading', 'listening', 'ready', 'failed'] as const
export type CallStatus = (typeof CALL_STATUSES)[number]
export const FINDING_STATES = ['proposed', 'added', 'dismissed'] as const
export type FindingState = (typeof FINDING_STATES)[number]

export const RESEARCH_LIMITS = {
  /** The longest transcript that is kept (a two-hour call is about 100,000 characters). */
  transcript: 150_000,
  /** A recording: up to 300 MB. */
  bytes: 300 * 1024 ** 2,
  title: 120,
  item: 600,
  quote: 400,
  /** Calls with a recording that one customer can start in a day (writing a call down takes the server's CPU). */
  recordingsPerDay: 6,
  calls: 400,
  items: 600,
  findings: 40,
} as const

const DAY = /^\d{4}-\d{2}-\d{2}$/

// ---------- A call ----------

const findingSchema = new Schema({
  category: { type: String, enum: RESEARCH_CATEGORIES, required: true },
  /** What was learned, in one sentence. */
  text: { type: String, trim: true, maxlength: RESEARCH_LIMITS.item, required: true },
  /** The speaker's own words, exactly as they are in the transcript. Empty when no exact quote was found. */
  quote: { type: String, trim: true, maxlength: RESEARCH_LIMITS.quote, default: '' },
  state: { type: String, enum: FINDING_STATES, default: 'proposed' },
  /** The avatar item it became, when the customer approved it. */
  itemId: { type: Schema.Types.ObjectId, ref: 'AvatarItem', default: null },
})

const researchCallSchema = new Schema(
  {
    customerId: { type: Schema.Types.ObjectId, ref: 'Customer', required: true },
    kind: { type: String, enum: CALL_KINDS, required: true },
    title: { type: String, trim: true, maxlength: RESEARCH_LIMITS.title, required: true },
    /** The day of the call (Israel day). */
    on: { type: String, match: DAY, required: true },
    who: { type: String, enum: CALL_WHO, default: '' },
    /** A sales call: the lead in the CRM that it belongs to. */
    leadId: { type: Schema.Types.ObjectId, ref: 'CrmLead', default: null },
    source: { type: String, enum: CALL_SOURCES, required: true },
    /** The customer confirmed that everyone in the call knows about the recording and agrees to it. */
    consent: { type: Boolean, default: false },
    consentAt: { type: Date, default: null },
    // The recording in the bucket ('' for a pasted transcript, and after the customer deleted the recording).
    key: { type: String, default: '' },
    fileName: { type: String, default: '', maxlength: 255 },
    contentType: { type: String, default: '', maxlength: 200 },
    size: { type: Number, default: 0 },
    seconds: { type: Number, default: 0 },
    /** The recording was longer than what the server writes down. */
    cut: { type: Boolean, default: false },
    transcript: { type: String, default: '', maxlength: RESEARCH_LIMITS.transcript },
    /** The length of the transcript, so a list that leaves the transcript out still knows whether there is one. */
    chars: { type: Number, default: 0 },
    status: { type: String, enum: CALL_STATUSES, default: 'ready' },
    progress: { type: Number, default: 0 },
    stepAt: { type: Date, default: null },
    error: { type: String, default: '', maxlength: 300 },
    /** The AI's reading of the call. */
    analysis: {
      type: new Schema(
        {
          status: { type: String, enum: ['none', 'running', 'ready', 'failed'], default: 'none' },
          error: { type: String, default: '', maxlength: 300 },
          summary: { type: String, default: '', maxlength: 1200 },
          at: { type: Date, default: null },
          startedAt: { type: Date, default: null },
        },
        { _id: false },
      ),
      default: () => ({}),
    },
    findings: { type: [findingSchema], default: [] },
  },
  { timestamps: true },
)
researchCallSchema.pre('save', function () {
  if (this.isModified('transcript')) this.chars = (this.transcript ?? '').trim().length
})
researchCallSchema.index({ customerId: 1, on: -1, createdAt: -1 })
researchCallSchema.index({ customerId: 1, leadId: 1 })

export type ResearchCallDoc = HydratedDocument<InferSchemaType<typeof researchCallSchema>>
export const ResearchCall = model('ResearchCall', researchCallSchema)

export const callKey = (customerId: Types.ObjectId | string, safeName: string, id: string) => `calls/${customerId.toString()}/${id}-${safeName}`

// ---------- An avatar item that the customer added (from a call, or by hand) ----------

const avatarItemSchema = new Schema(
  {
    customerId: { type: Schema.Types.ObjectId, ref: 'Customer', required: true },
    category: { type: String, enum: RESEARCH_CATEGORIES, required: true },
    text: { type: String, trim: true, maxlength: RESEARCH_LIMITS.item, required: true },
    quote: { type: String, trim: true, maxlength: RESEARCH_LIMITS.quote, default: '' },
    /** Where it came from: a call (its id and title are kept, the title also after the call is deleted), or typed by hand. */
    source: { type: String, enum: ['call', 'manual'], required: true },
    callId: { type: Schema.Types.ObjectId, ref: 'ResearchCall', default: null },
    callTitle: { type: String, default: '', maxlength: RESEARCH_LIMITS.title },
    callKind: { type: String, enum: [...CALL_KINDS, ''], default: '' },
    callOn: { type: String, default: '' },
  },
  { timestamps: true },
)
avatarItemSchema.index({ customerId: 1, category: 1, createdAt: 1 })

export type AvatarItemDoc = HydratedDocument<InferSchemaType<typeof avatarItemSchema>>
export const AvatarItem = model('AvatarItem', avatarItemSchema)

// ---------- The state of the avatar ----------

/** One line per customer: they moved on with a first avatar that is still a hypothesis, to check it in calls later. */
const avatarStateSchema = new Schema(
  {
    customerId: { type: Schema.Types.ObjectId, ref: 'Customer', required: true, unique: true },
    hypothesis: { type: Boolean, default: false },
    hypothesisAt: { type: Date, default: null },
  },
  { timestamps: true },
)
export const AvatarState = model('AvatarState', avatarStateSchema)

// ---------- Use: the monthly limit of AI readings, and what they cost ----------

const researchMonthSchema = new Schema({
  customerId: { type: Schema.Types.ObjectId, ref: 'Customer', required: true },
  month: { type: String, required: true },
  count: { type: Number, default: 0 },
})
researchMonthSchema.index({ customerId: 1, month: 1 }, { unique: true })
researchMonthSchema.index({ month: 1 })
export const ResearchMonth = model('ResearchMonth', researchMonthSchema)

/** One request to the model that a call's reading made. No words of the customer: only tokens and an estimated price. */
const researchAiCallSchema = new Schema({
  customerId: { type: Schema.Types.ObjectId, ref: 'Customer', required: true },
  month: { type: String, required: true },
  at: { type: Date, default: () => new Date() },
  model: { type: String, default: '' },
  inputTokens: { type: Number, default: 0 },
  outputTokens: { type: Number, default: 0 },
  cacheReadTokens: { type: Number, default: 0 },
  cacheWriteTokens: { type: Number, default: 0 },
  costUsd: { type: Number, default: 0 },
  priced: { type: Boolean, default: true },
})
researchAiCallSchema.index({ month: 1, customerId: 1 })
export const ResearchAiCall = model('ResearchAiCall', researchAiCallSchema)

/** Removes a deleted customer's calls, recordings, avatar items and monthly counts (the cost lines stay, without a name). */
export async function deleteResearch(customerId: Types.ObjectId): Promise<void> {
  const calls = await ResearchCall.find({ customerId, key: { $ne: '' } }, { key: 1 })
  const keys = calls.map((c) => c.key).filter(Boolean)
  if (keys.length) await deleteObjects(keys).catch((err) => console.warn('Could not delete call recordings', err))
  await Promise.all([ResearchCall.deleteMany({ customerId }), AvatarItem.deleteMany({ customerId }), AvatarState.deleteMany({ customerId }), ResearchMonth.deleteMany({ customerId })])
}
