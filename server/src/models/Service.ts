import { model, Schema, type HydratedDocument, type InferSchemaType } from 'mongoose'

// The service centre's memory of one customer (Yarin, 15 Dec, answer 5): the open case (since when, which step was
// done), the vacations the team marked, the alarm messages already handled, and what was solved without the team.

export const SERVICE_KINDS = ['fine', 'waitingTeam', 'notExecuting', 'stuckPro', 'stuckTech', 'dropout'] as const
export const SOLVED_BY = ['adi', 'system', 'self', 'team'] as const

const DAY = /^\d{4}-\d{2}-\d{2}$/

const stepSchema = new Schema(
  {
    at: { type: Date, default: Date.now },
    step: { type: Number, required: true },
    /** What was done: "adiRemind", "adiAdapt", "coachAlert", "dropoutCheck", "urgentAlert". */
    action: { type: String, required: true, maxlength: 40 },
    /** off, team (a rehearsal), live, held, rehearsal, queued, skipped, failed. */
    result: { type: String, default: '', maxlength: 40 },
    /** For the screen (never a phone number). */
    text: { type: String, default: '', maxlength: 300 },
  },
  { _id: false },
)

const serviceStateSchema = new Schema(
  {
    customerId: { type: Schema.Types.ObjectId, ref: 'Customer', required: true, unique: true },
    kind: { type: String, enum: SERVICE_KINDS, default: 'fine' },
    step: { type: Number, default: 0 },
    reason: { type: String, default: '', maxlength: 300 },
    /** Frustration, a wish to stop or a complaint in the last 3 days: the team must hear now. */
    urgent: { type: Boolean, default: false },
    /** When the open case started (null: no case). One case is one stretch of non-execution or one alarm. */
    caseAt: { type: Date, default: null },
    /** The steps done in the open case and before (the last 30). */
    steps: { type: [stepSchema], default: [] },
    /** The vacations and rest days that the team marked: these days are not working days for this customer. */
    away: {
      type: [new Schema({ from: { type: String, match: DAY, required: true }, to: { type: String, match: DAY, required: true }, note: { type: String, default: '', maxlength: 120 }, by: { type: String, default: '' } }, { _id: false })],
      default: [],
    },
    /** The keys of alarm messages already sent to the team (the last 200). */
    seen: { type: [String], default: [] },
    /** Cases that ended without the team (the last 30): what, and who solved it. */
    solved: {
      type: [new Schema({ at: { type: Date, default: Date.now }, what: { type: String, maxlength: 200 }, by: { type: String, enum: SOLVED_BY } }, { _id: false })],
      default: [],
    },
    checkedAt: { type: Date, default: null },
  },
  { timestamps: true },
)

export type ServiceStateDoc = HydratedDocument<InferSchemaType<typeof serviceStateSchema>>
export const ServiceState = model('ServiceState', serviceStateSchema)
