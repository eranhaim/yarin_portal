import { model, Schema, type HydratedDocument, type InferSchemaType, type Types } from 'mongoose'
import { deleteObject } from '../storage.ts'

// "דוגמנות סרטון" (PDF task 13): the customer brings a short video that worked for another creator (the video
// itself, or its text). The AI breaks it down (hook, beats, type, visual concept) and writes a new script for the
// customer's business with the same structure. The record keeps the reference, the breakdown and the script, so
// the customer can come back to it; "save as a content card" copies the script to the content board.
export const MODELING_STATUSES = ['uploading', 'listening', 'writing', 'ready', 'failed'] as const
export type ModelingStatus = (typeof MODELING_STATUSES)[number]

/** The nine video types of the program, and the eight visual concepts. */
export const VIDEO_TYPES = ['value', 'transformation', 'bridge', 'mistake', 'myth', 'story', 'journey', 'opinion', 'trend'] as const
export type VideoType = (typeof VIDEO_TYPES)[number]
export const VISUAL_CONCEPTS = ['direct', 'action', 'directBroll', 'voiceover', 'split', 'green', 'podcast', 'selfTalk'] as const
export type VisualConcept = (typeof VISUAL_CONCEPTS)[number]

/** The kind of the reference's hook (Yarin's list for the modeling upgrade, 2026-12-13). */
export const HOOK_KINDS = ['curiosity', 'pain', 'identify', 'belief', 'result', 'provocation', 'promise', 'mistake', 'story', 'authority'] as const
export type HookKind = (typeof HOOK_KINDS)[number]

/** What is looked at in the filming, the editing and the delivery of the reference. An empty answer = not known. */
export const SHOOTING_KEYS = ['location', 'angles', 'distance', 'framing', 'light', 'background', 'moves', 'body', 'face', 'props', 'eye'] as const
export const EDITING_KEYS = ['cuts', 'transitions', 'zooms', 'broll', 'angleChanges', 'effects', 'captions', 'emphasis', 'textStyle', 'sound'] as const
export const DELIVERY_KEYS = ['tone', 'speed', 'volume', 'pauses', 'stress', 'energy', 'emotion'] as const

/** The questions of "why did it work". Each answer says if it was seen in the video or is a professional guess. */
export const WHY_KEYS = ['stop', 'identify', 'curiosity', 'attention', 'share', 'save', 'trust', 'authority', 'debate', 'leads', 'improve'] as const
export type WhyKey = (typeof WHY_KEYS)[number]

/** The thirteen alternatives to the personal script, each made on demand. */
export const ALTERNATIVE_KINDS = ['hooks', 'angles', 's15', 's30', 's60', 'emotional', 'direct', 'professional', 'provocative', 'story', 'leads', 'reach', 'trust'] as const
export type AlternativeKind = (typeof ALTERNATIVE_KINDS)[number]

/** The customer's own words about what they saw, where the system could not know: 'hook_visual', 'shooting_light' ... (no dots: these are keys of a Map) */
export const SEEN_KEYS = [
  'hook_visual',
  'hook_textual',
  ...SHOOTING_KEYS.map((k) => `shooting_${k}`),
  ...EDITING_KEYS.map((k) => `editing_${k}`),
  ...DELIVERY_KEYS.map((k) => `delivery_${k}`),
] as readonly string[]

export const PLAN_LIMITS = { rows: 14, cell: 400, list: 8, line: 240 } as const

/** Limits: a short video or its text, and a few a day (the AI reads frames and writes a whole script each time). */
export const MODELING_LIMITS = { perDay: 3, seconds: 180, bytes: 200 * 1024 ** 2, text: 8000, topic: 300, attempts: 3 } as const

const analysisSchema = new Schema(
  {
    summary: String,
    hook: { type: new Schema({ text: String, visual: String, why: String }, { _id: false }), default: () => ({}) },
    beats: { type: [new Schema({ name: String, text: String }, { _id: false })], default: [] },
    type: { type: String, enum: VIDEO_TYPES },
    typeWhy: String,
    visual: { type: String, enum: VISUAL_CONCEPTS },
    visualWhy: String,
    cta: String,
    pace: String,
    copy: [String],
    avoid: [String],
    // ---------- The full breakdown (the modeling upgrade, 2026-12-13). All optional: older breakdowns have none. ----------
    /** 2 = the full breakdown is here. sawFrames = the AI saw pictures of the video (else all that is visual is unknown). */
    version: { type: Number, default: 1 },
    sawFrames: { type: Boolean, default: false },
    /** The language of the reference, as a Hebrew word ("אנגלית"). */
    language: { type: String, default: '' },
    /** Text read on the screen (only from frames): when, the text, and its Hebrew translation. */
    screenText: { type: [new Schema({ at: String, text: String, he: String }, { _id: false })], default: [] },
    hooks: {
      type: new Schema(
        {
          verbal: { type: new Schema({ text: String, he: String, appeal: String, emotion: String }, { _id: false }), default: () => ({}) },
          visual: { type: new Schema({ seen: String, stops: String }, { _id: false }), default: () => ({}) },
          textual: { type: new Schema({ text: String, he: String, place: String, role: String }, { _id: false }), default: () => ({}) },
          kind: { type: String, enum: HOOK_KINDS },
          principle: String,
          apply: String,
        },
        { _id: false },
      ),
      default: null,
    },
    /** The structure as a table of times: from and to ("0:03", '' when the source has no times), the part, what happens, its role. */
    timeline: { type: [new Schema({ from: String, to: String, part: String, happens: String, role: String }, { _id: false })], default: [] },
    core: {
      type: new Schema(
        { concept: String, message: String, audience: String, pain: String, desire: String, goal: String, conflict: String, turn: String, retention: String, insight: String },
        { _id: false },
      ),
      default: null,
    },
    shooting: { type: Map, of: String, default: undefined },
    editing: { type: Map, of: String, default: undefined },
    delivery: { type: Map, of: String, default: undefined },
    /** What is worth adopting, and how to do it with only a phone. */
    adopt: { type: [String], default: [] },
    why: { type: [new Schema({ q: { type: String, enum: WHY_KEYS }, a: String, basis: { type: String, enum: ['seen', 'guess'] } }, { _id: false })], default: [] },
  },
  { _id: false },
)

/** A piece of what is said in the reference: its time (null when the source gave none), the words, and their Hebrew. */
const segmentSchema = new Schema(
  {
    start: { type: Number, default: null },
    end: { type: Number, default: null },
    speaker: { type: Number, default: 0 },
    text: { type: String, default: '' },
    he: { type: String, default: '' },
    /** A word here was not heard for sure. */
    unsure: { type: Boolean, default: false },
  },
  { _id: false },
)

const planRowSchema = new Schema({ time: String, say: String, shoot: String, screen: String, edit: String }, { _id: false })
const planSchema = new Schema(
  {
    rows: { type: [planRowSchema], default: [] },
    where: { type: String, default: '' },
    opening: { type: String, default: '' },
    editor: { type: String, default: '' },
    prepare: { type: [String], default: [] },
    gear: { type: [String], default: [] },
    broll: { type: [String], default: [] },
    emphasize: { type: [String], default: [] },
    pauses: { type: [String], default: [] },
  },
  { _id: false },
)

const alternativeSchema = new Schema(
  {
    kind: { type: String, enum: ALTERNATIVE_KINDS, required: true },
    items: { type: [new Schema({ label: String, hook: String, text: String, cta: String }, { _id: false })], default: [] },
    at: { type: Date, default: () => new Date() },
  },
  { _id: false },
)

const scriptSchema = new Schema(
  {
    /** The fields of a content card, as the customer edited them. */
    title: { type: String, default: '' },
    hook: { type: String, default: '' },
    body: { type: String, default: '' },
    cta: { type: String, default: '' },
    /** How to film it, and what the customer must fill in (the [brackets] of the script). */
    shots: { type: String, default: '' },
    questions: { type: [String], default: [] },
    /** The same script as general points (the customer chooses how to hold the text). */
    points: { type: String, default: '' },
    mode: { type: String, enum: ['verbatim', 'points'], default: 'verbatim' },
  },
  { _id: false },
)

const modelingSchema = new Schema(
  {
    customerId: { type: Schema.Types.ObjectId, ref: 'Customer', required: true },
    /** The Israel day it was made (YYYY-MM-DD), for the daily limit. */
    day: { type: String, required: true },
    source: { type: String, enum: ['video', 'text'], required: true },
    /** What the customer wants their own video to be about (optional). */
    topic: { type: String, default: '' },
    fileName: { type: String, default: '' },
    size: { type: Number, default: 0 },
    /** The video in the bucket, while it waits to be read ('' after that: the video itself is not kept). */
    key: { type: String, default: '' },
    status: { type: String, enum: MODELING_STATUSES, default: 'writing' },
    /** 0..1 while the video is written down, and when the current step began. */
    progress: { type: Number, default: 0 },
    stepAt: { type: Date, default: () => new Date() },
    /** The expected seconds of the speech step. */
    eta: { type: Number, default: 0 },
    seconds: { type: Number, default: 0 },
    error: { type: String, default: '' },
    /** The run reached a paid step (speech or AI): it counts in the daily limit. */
    charged: { type: Boolean, default: false },
    attempts: { type: Number, default: 0 },
    /** What is said in the reference (or the text the customer pasted), and how it is said. */
    transcript: { type: String, default: '' },
    delivery: { type: String, default: '' },
    analysis: { type: analysisSchema, default: null },
    script: { type: scriptSchema, default: null },
    // ---------- The modeling upgrade (2026-12-13). All optional: older modelings have none of these. ----------
    /** Which of the two AI steps runs now: the breakdown of the reference, then the personal script. */
    phase: { type: String, enum: ['', 'analysis', 'script'], default: '' },
    /** What is said, piece by piece, with the Hebrew translation. `timed` = the times are real (from the video, or written in the pasted text). */
    segments: { type: [segmentSchema], default: [] },
    timed: { type: Boolean, default: false },
    /** The script of the reference itself, in Hebrew. */
    sourceScript: { type: new Schema({ hook: String, body: String, cta: String }, { _id: false }), default: null },
    plan: { type: planSchema, default: null },
    alternatives: { type: [alternativeSchema], default: [] },
    /** What the customer wrote about things the system could not know (SEEN_KEYS). */
    seen: { type: Map, of: String, default: undefined },
    /** The content card made from the script. */
    contentId: { type: Schema.Types.ObjectId, ref: 'ContentItem', default: null },
    /** The customer marked it as a favorite in the modeling library. */
    favorite: { type: Boolean, default: false },
  },
  { timestamps: true },
)
modelingSchema.index({ customerId: 1, createdAt: -1 })
modelingSchema.index({ customerId: 1, day: 1 })
// The program runs six months; a modeling is kept that long (the script itself also lives on in its content card).
modelingSchema.index({ createdAt: 1 }, { expireAfterSeconds: 200 * 86_400 })

export type ModelingDoc = HydratedDocument<InferSchemaType<typeof modelingSchema>>
export const Modeling = model('Modeling', modelingSchema)

/** Removes a deleted customer's modelings (and any video that still waits in the bucket). */
export async function deleteModelings(customerId: Types.ObjectId): Promise<void> {
  const waiting = await Modeling.find({ customerId, key: { $ne: '' } }, { key: 1 })
  for (const m of waiting) await deleteObject(m.key).catch(() => undefined)
  await Modeling.deleteMany({ customerId })
}
