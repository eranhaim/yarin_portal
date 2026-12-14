import { model, Schema, type HydratedDocument, type InferSchemaType, type Types } from 'mongoose'

// The first idea bank (Yarin's 12/10 list, item 9): once the avatar is approved, the system puts 30-40 ideas from the
// customer's own material into their idea bank, so that nobody opens content management with an empty bank. The ideas
// themselves are content items (models/Content.ts, batch 'starter'); this document holds only the state of the work:
// when the bank was built, how (the AI, or the fixed patterns when the AI is off), and what each run cost.

export const BANK_WAYS = ['ai', 'rules'] as const
export type BankWay = (typeof BANK_WAYS)[number]
/** What started the first build: the team approved the avatar, the customer opened the content page, or they asked. */
export const BANK_TRIGGERS = ['approval', 'visit', 'ask'] as const
export type BankTrigger = (typeof BANK_TRIGGERS)[number]

const runSchema = new Schema(
  {
    at: { type: Date, default: () => new Date() },
    kind: { type: String, enum: ['build', 'refresh'], default: 'build' },
    way: { type: String, enum: BANK_WAYS, default: 'rules' },
    added: { type: Number, default: 0 },
    /** The requests to the model that the run made (no words of the customer: only tokens and an estimated price). */
    inputTokens: { type: Number, default: 0 },
    outputTokens: { type: Number, default: 0 },
    costUsd: { type: Number, default: 0 },
  },
  { _id: false },
)

const ideaBankSchema = new Schema(
  {
    customerId: { type: Schema.Types.ObjectId, ref: 'Customer', required: true, unique: true },
    status: { type: String, enum: ['idle', 'working', 'failed'], default: 'idle' },
    /** What the run that is on now does. */
    doing: { type: String, enum: ['build', 'refresh'], default: 'build' },
    startedAt: { type: Date, default: null },
    error: { type: String, default: '' },
    /** When the first bank was built (null = not yet). */
    builtAt: { type: Date, default: null },
    way: { type: String, enum: [...BANK_WAYS, ''], default: '' },
    trigger: { type: String, enum: [...BANK_TRIGGERS, ''], default: '' },
    /** How many ideas the first build put into the bank, and the last refresh after it. */
    added: { type: Number, default: 0 },
    refreshedAt: { type: Date, default: null },
    refreshAdded: { type: Number, default: 0 },
    /** The customer closed the "your bank is ready" note. */
    seenAt: { type: Date, default: null },
    /** Ideas of the bank that the customer removed: a refresh does not bring them back. */
    removed: { type: [String], default: [] },
    runs: { type: [runSchema], default: [] },
  },
  { timestamps: true },
)

export type IdeaBankDoc = HydratedDocument<InferSchemaType<typeof ideaBankSchema>>
export const IdeaBank = model('IdeaBank', ideaBankSchema)

/** Removes a deleted customer's bank state. */
export async function deleteIdeaBank(customerId: Types.ObjectId): Promise<void> {
  await IdeaBank.deleteMany({ customerId })
}
