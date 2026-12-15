import { model, Schema, type HydratedDocument, type InferSchemaType } from 'mongoose'

// "עדי": Yarin and Oren's digital customer success manager on WhatsApp. She writes to each participant three times
// a week, answers their messages, remembers what they said and committed to, tells Yarin and Oren when something
// needs them, gives each participant a status and writes a weekly report.

/**
 * Yarin's four statuses (2026-12-06), set by what the participant really does:
 *   green   מתקדם          executes, answers and moves toward the goals
 *   yellow  תקוע           takes part, but the work does not move (unclear, a professional or mental block)
 *   orange  מתרחק          the contact fades: answers late or not at all, little activity in the system
 *   red     בסיכון עזיבה   dissatisfied, speaks about leaving or money back, gone for long, or in a crisis
 */
export const ADI_LEVELS = ['green', 'yellow', 'orange', 'red'] as const
export type AdiLevel = (typeof ADI_LEVELS)[number]

/** Why a task is not done (Yarin: find out, and help by the reason). */
export const BLOCK_REASONS = ['understanding', 'time', 'ability', 'motivation', 'other'] as const
export type BlockReason = (typeof BLOCK_REASONS)[number]

/** Numbers that the participant reports during a week, for the weekly report. */
const weekSchema = new Schema(
  {
    /** The Sunday that starts the week (Israel time), YYYY-MM-DD. */
    key: { type: String, default: '' },
    motivation: { type: Number, default: null },
    satisfaction: { type: Number, default: null },
    outreach: { type: Number, default: null },
    content: { type: Number, default: null },
    calls: { type: Number, default: null },
    deals: { type: Number, default: null },
    revenue: { type: Number, default: null },
    achievement: { type: String, default: '', maxlength: 600 },
    blocker: { type: String, default: '', maxlength: 600 },
  },
  { _id: false },
)

// One per participant: what Adi knows and where the conversation stands.
const adiThreadSchema = new Schema(
  {
    customerId: { type: Schema.Types.ObjectId, ref: 'Customer', required: true, unique: true },
    status: { type: String, enum: [...ADI_LEVELS, null], default: null },
    statusReason: { type: String, default: '', maxlength: 400 },
    statusAt: { type: Date, default: null },
    /** Set by an admin: Adi's status changes stop overriding it until this time. */
    statusPinnedUntil: { type: Date, default: null },
    /** Lasting facts that Adi learned in the conversation. */
    notes: { type: [new Schema({ text: { type: String, maxlength: 400 }, at: Date })], default: [] },
    /** What the participant committed to (the week's goals, a step for today ...). */
    commitments: {
      type: [new Schema({ text: { type: String, maxlength: 300 }, at: Date, due: { type: Date, default: null }, doneAt: { type: Date, default: null } })],
      default: [],
    },
    week: { type: weekSchema, default: () => ({}) },
    /** Adi's first message (the welcome with the login details, or an introduction). */
    introducedAt: { type: Date, default: null },
    lastInboundAt: { type: Date, default: null },
    /** The last message that a person wrote (not an automatic away message of their business account). */
    lastHeardAt: { type: Date, default: null },
    lastOutboundAt: { type: Date, default: null },
    /** A message that Yarin or Oren wrote to the participant themselves. */
    lastTeamAt: { type: Date, default: null },
    /** New messages wait a little (people send several in a row); then Adi answers all of them at once. */
    replyDue: { type: Date, default: null },
    replyTries: { type: Number, default: 0 },
    /** An admin stopped Adi for this participant (she still records their messages). */
    paused: { type: Boolean, default: false },
    /** The automation level for this customer only (PDF task 67); empty = the level of everyone. */
    automation: { type: String, enum: ['', 'trial', 'approval', 'auto'], default: '' },
    /** The next meeting with Yarin or Oren (set by them; Adi prepares the participant the day before). */
    nextMeetingAt: { type: Date, default: null },
    nextMeetingWith: { type: String, enum: ['', 'yarin', 'oren', 'both'], default: '' },
    /** The Google Meet link of the next meeting (made by the Google Calendar sync); valid only while meetFor = nextMeetingAt. */
    meetUrl: { type: String, default: '', maxlength: 300 },
    meetFor: { type: Date, default: null },
    /** Google's conference data of that Meet, so the calendars of the other team members get the same meeting. */
    meetData: { type: Schema.Types.Mixed, default: null },
    /** Tasks that do not move, and why (what Adi found out in the conversation). */
    blocks: {
      type: [
        new Schema({
          task: { type: String, maxlength: 300 },
          reason: { type: String, enum: BLOCK_REASONS, default: 'other' },
          detail: { type: String, default: '', maxlength: 500 },
          at: Date,
          resolvedAt: { type: Date, default: null },
        }),
      ],
      default: [],
    },
    /** The last time each kind of nudge went out. */
    nudgedAt: { type: Schema.Types.Mixed, default: {} },
    /** The mentor's last approved quick update (Yarin, 2026-12-07): Adi follows it until a newer one. */
    coach: {
      type: new Schema(
        {
          at: Date,
          by: { type: String, default: '' },
          headline: { type: String, default: '' },
          snapshot: { type: String, default: '' },
          outside: { type: [String], default: [] },
          focus: { type: String, default: '' },
          guidance: { type: String, default: '' },
          tasks: { type: [String], default: [] },
        },
        { _id: false },
      ),
      default: null,
    },
  },
  { timestamps: true },
)
adiThreadSchema.index({ replyDue: 1 })

export type AdiThreadDoc = HydratedDocument<InferSchemaType<typeof adiThreadSchema>>
export const AdiThread = model('AdiThread', adiThreadSchema)

export const ADI_MESSAGE_KINDS = [
  'customer',
  'team',
  'reply',
  'welcome',
  'intro',
  'weekStart',
  'midWeek',
  'weekEnd',
  'noTasks',
  'noReply',
  'followUp',
  'prep',
  'overdue',
  'followTask',
  // The service centre (Yarin, 15 Dec): a reminder after a working day with no execution, and the search for the block after two.
  'serviceRemind',
  'serviceAdapt',
  // A message from Yarin or Oran to all the participants (role team), sent by Adi.
  'broadcast',
] as const
export type AdiMessageKind = (typeof ADI_MESSAGE_KINDS)[number]

// The conversation, both ways. Adi's messages go out through the WhatsApp queue (outboxKey).
const adiMessageSchema = new Schema(
  {
    customerId: { type: Schema.Types.ObjectId, ref: 'Customer', required: true },
    role: { type: String, enum: ['customer', 'adi', 'team'], required: true },
    kind: { type: String, enum: ADI_MESSAGE_KINDS, required: true },
    text: { type: String, default: '', maxlength: 8000 },
    /** A voice message (the text is what was said) or a picture (the text is its caption). */
    media: { type: String, enum: ['', 'voice', 'image', 'video', 'file', 'other'], default: '' },
    /** Who wrote a team message. */
    by: { type: String, default: '', maxlength: 120 },
    at: { type: Date, default: () => new Date() },
    waId: { type: String, default: '' },
    outboxKey: { type: String, default: '' },
    /** The titles of the approved knowledge items that Adi's answer relied on (PDF task 58). */
    knowledge: { type: [{ type: String, maxlength: 200 }], default: [] },
  },
  { timestamps: true },
)
adiMessageSchema.index({ customerId: 1, at: -1 })
adiMessageSchema.index({ waId: 1 }, { sparse: true })

export type AdiMessageDoc = HydratedDocument<InferSchemaType<typeof adiMessageSchema>>
export const AdiMessage = model('AdiMessage', adiMessageSchema)

export const ADI_TICKET_KINDS = ['help', 'question', 'negative', 'urgent', 'win', 'leave', 'technical', 'payment'] as const
export type AdiTicketKind = (typeof ADI_TICKET_KINDS)[number]
export const ADI_OWNERS = ['yarin', 'oren', 'both'] as const
export type AdiOwner = (typeof ADI_OWNERS)[number]

// Something that Yarin or Oren must know or do: a request for help, a professional question, negative feedback,
// an urgent problem, a deal that closed, a wish to leave. When they mark it done, Adi checks with the participant.
const adiTicketSchema = new Schema(
  {
    customerId: { type: Schema.Types.ObjectId, ref: 'Customer', required: true },
    kind: { type: String, enum: ADI_TICKET_KINDS, required: true },
    owner: { type: String, enum: ADI_OWNERS, default: 'both' },
    text: { type: String, required: true, maxlength: 1000 },
    /** The handoff to a person (PDF task 53): what led to it and what Adi already tried, and her recommendation. */
    context: { type: String, default: '', maxlength: 1000 },
    recommendation: { type: String, default: '', maxlength: 500 },
    /** Who opened it: Adi, or the customer from a session with an AI coach ("שאלה לירין ואורן", PDF task 20). */
    source: { type: String, enum: ['adi', 'coach'], default: 'adi' },
    coachSessionId: { type: Schema.Types.ObjectId, default: null },
    status: { type: String, enum: ['open', 'done'], default: 'open' },
    doneAt: { type: Date, default: null },
    doneBy: { type: String, default: '', maxlength: 120 },
    /** When Adi asks the participant whether they got an answer. */
    followUpAt: { type: Date, default: null },
    followedUpAt: { type: Date, default: null },
    /** The participant said that they got what they needed. */
    confirmedAt: { type: Date, default: null },
    /** Yarin was reminded once that it is still open. */
    remindedAt: { type: Date, default: null },
  },
  { timestamps: true },
)
adiTicketSchema.index({ status: 1, createdAt: -1 })
adiTicketSchema.index({ customerId: 1, createdAt: -1 })

export type AdiTicketDoc = HydratedDocument<InferSchemaType<typeof adiTicketSchema>>
export const AdiTicket = model('AdiTicket', adiTicketSchema)

// A meeting summary that Yarin or Oren write after a meeting (Yarin's six fields, 2026-12-06). Adi works from it:
// she follows the tasks, does not ask what it already answers, and prepares the participant for the next meeting.
const adiMeetingSchema = new Schema(
  {
    customerId: { type: Schema.Types.ObjectId, ref: 'Customer', required: true },
    /** When the meeting took place. */
    at: { type: Date, required: true },
    with: { type: String, enum: ['yarin', 'oren', 'both'], default: 'yarin' },
    /** על מה עבדנו */
    workedOn: { type: String, default: '', maxlength: 3000 },
    /** הבעיה המרכזית */
    problem: { type: String, default: '', maxlength: 2000 },
    /** המשימות שקיבל, each with its own state. */
    tasks: {
      type: [
        new Schema({
          /** The short title of the task. */
          text: { type: String, maxlength: 400 },
          /** The full guidance that opens on a click: line breaks, numbered points, links (Yarin, 15 Dec). */
          details: { type: String, default: '', maxlength: 60_000 },
          /** The level of importance P1–P4 set by hand (null: by rule, tasks/priority.ts). */
          level: { type: Number, enum: [1, 2, 3, 4, null], default: null },
          doneAt: { type: Date, default: null },
          checkedAt: { type: Date, default: null },
          /** The customer's follow-up task for it (meetingTasks.ts). */
          followTaskId: { type: Schema.Types.ObjectId, default: null },
        }),
      ],
      default: [],
    },
    /** תאריך יעד for the tasks. */
    due: { type: Date, default: null },
    /** המטרה עד הפגישה הבאה */
    goal: { type: String, default: '', maxlength: 2000 },
    /** דגשים אישיים ומנטליים (only for Yarin, Oren and Adi). */
    personal: { type: String, default: '', maxlength: 2000 },
    /** ההחלטות שהתקבלו */
    decisions: { type: String, default: '', maxlength: 2000 },
    /** A link to the recording (Zoom, Drive, YouTube). */
    recordingUrl: { type: String, default: '', maxlength: 500 },
    /** The customer sees the summary in "הליווי האישי שלי" (without the problem and the personal points). */
    shared: { type: Boolean, default: true },
    /** Who wrote it. */
    by: { type: String, default: '', maxlength: 120 },
  },
  { timestamps: true },
)
adiMeetingSchema.index({ customerId: 1, at: -1 })

export type AdiMeetingDoc = HydratedDocument<InferSchemaType<typeof adiMeetingSchema>>
export const AdiMeeting = model('AdiMeeting', adiMeetingSchema)

// The weekly report about one participant, for Yarin and Oren (Yarin's "דוח התקדמות שבועי").
const adiReportSchema = new Schema(
  {
    customerId: { type: Schema.Types.ObjectId, ref: 'Customer', required: true },
    week: { type: String, required: true },
    status: { type: String, enum: ADI_LEVELS, required: true },
    statusReason: { type: String, default: '' },
    tasks: { type: Number, default: null },
    motivation: { type: Number, default: null },
    satisfaction: { type: Number, default: null },
    outreach: { type: Number, default: null },
    content: { type: Number, default: null },
    calls: { type: Number, default: null },
    deals: { type: Number, default: null },
    revenue: { type: Number, default: null },
    achievement: { type: String, default: '' },
    blocker: { type: String, default: '' },
    actionYarin: { type: String, default: '' },
    actionOren: { type: String, default: '' },
    recommendation: { type: String, default: '' },
    summary: { type: String, default: '' },
  },
  { timestamps: true },
)
adiReportSchema.index({ customerId: 1, week: 1 }, { unique: true })

export type AdiReportDoc = HydratedDocument<InferSchemaType<typeof adiReportSchema>>
export const AdiReport = model('AdiReport', adiReportSchema)
