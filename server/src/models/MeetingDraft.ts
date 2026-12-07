import { model, Schema, type HydratedDocument, type InferSchemaType } from 'mongoose'

// A meeting summary that the AI writes from a transcript or a recording (PDF task 48). It is only a draft: it fills
// the summary form, and the mentor checks it, changes it and saves it. Nothing is saved as a meeting or sent to the
// participant before that. The recording is deleted after it is written down; the draft and its transcript are
// kept for 60 days, so the mentor can come back to them.
export const DRAFT_STATUSES = ['uploading', 'listening', 'writing', 'ready', 'failed'] as const
export type DraftStatus = (typeof DRAFT_STATUSES)[number]

const meetingDraftSchema = new Schema(
  {
    customerId: { type: Schema.Types.ObjectId, ref: 'Customer', required: true },
    /** The day of the meeting (YYYY-MM-DD, Israel time) and who met the participant. */
    day: { type: String, default: '' },
    with: { type: String, enum: ['yarin', 'oren', 'both'], default: 'yarin' },
    source: { type: String, enum: ['text', 'recording'], required: true },
    /** A meeting (a talk between the mentor and the participant), or the mentor's own spoken feedback (PDF task 44). */
    kind: { type: String, enum: ['meeting', 'feedback'], default: 'meeting' },
    fileName: { type: String, default: '' },
    size: { type: Number, default: 0 },
    /** The recording in the bucket, while it waits to be written down ('' after that). */
    key: { type: String, default: '' },
    /** Who confirmed that the participant agreed to the recording, and when (for feedback: the mentor who recorded it). */
    consentBy: { type: String, required: true },
    consentAt: { type: Date, required: true },
    status: { type: String, enum: DRAFT_STATUSES, default: 'writing' },
    /** 0..1 while the recording is written down. */
    progress: { type: Number, default: 0 },
    seconds: { type: Number, default: 0 },
    error: { type: String, default: '' },
    transcript: { type: String, default: '' },
    draft: {
      type: new Schema(
        {
          workedOn: String,
          decisions: String,
          problem: String,
          tasks: [String],
          due: String,
          goal: String,
          personal: String,
          nextMeeting: String,
          check: [String],
        },
        { _id: false },
      ),
      default: null,
    },
    by: { type: String, default: '' },
  },
  { timestamps: true },
)
meetingDraftSchema.index({ customerId: 1, createdAt: -1 })
meetingDraftSchema.index({ createdAt: 1 }, { expireAfterSeconds: 60 * 86_400 })

export type MeetingDraftDoc = HydratedDocument<InferSchemaType<typeof meetingDraftSchema>>
export const MeetingDraft = model('MeetingDraft', meetingDraftSchema)
