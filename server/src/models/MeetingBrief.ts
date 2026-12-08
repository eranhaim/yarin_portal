import { model, Schema, type HydratedDocument, type InferSchemaType } from 'mongoose'

// Adi's brief to the team before a customer meeting (Yarin, 7 Dec): one per meeting, so a restart or a second server
// never sends it twice. The text stays for the record ("what did Adi tell me before the meeting").
export const BRIEF_RESULTS = ['sending', 'queued', 'skipped', 'failed'] as const

const meetingBriefSchema = new Schema(
  {
    customerId: { type: Schema.Types.ObjectId, ref: 'Customer', required: true },
    meetingAt: { type: Date, required: true },
    with: { type: String, default: '' },
    text: { type: String, default: '', maxlength: 4000 },
    /** The names it went to (never a phone number). */
    to: { type: [String], default: [] },
    result: { type: String, enum: BRIEF_RESULTS, default: 'sending' },
    detail: { type: String, default: '', maxlength: 300 },
  },
  { timestamps: true },
)
meetingBriefSchema.index({ customerId: 1, meetingAt: 1 }, { unique: true })
// Half a year of briefs is enough.
meetingBriefSchema.index({ createdAt: 1 }, { expireAfterSeconds: 183 * 86_400 })

export type MeetingBriefDoc = HydratedDocument<InferSchemaType<typeof meetingBriefSchema>>
export const MeetingBrief = model('MeetingBrief', meetingBriefSchema)
