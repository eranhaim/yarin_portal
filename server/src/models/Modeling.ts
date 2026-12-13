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
