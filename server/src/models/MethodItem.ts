import { model, Schema, type HydratedDocument, type InferSchemaType } from 'mongoose'

// The method library ("ספריית השיטה"): the professional material of the content tools, which Yarin and Oran write
// and order in the admin. The customer's content card reads only the published items: the strategic concepts, the
// video types, the writing templates (the 16 story templates of lesson 06 and the formats of lessons 19 and 20), the
// hook families and their templates, the visual concepts, the five idea methods and the camera exercises.

export const METHOD_KINDS = ['strategy', 'videoType', 'writingTemplate', 'hookFamily', 'hookTemplate', 'visualConcept', 'ideaMethod', 'cameraDrill'] as const
export type MethodKind = (typeof METHOD_KINDS)[number]

/** A video type serves one strategic concept, or both. */
export const METHOD_CONCEPTS = ['', 'avatar', 'viral', 'both'] as const
export type MethodConcept = (typeof METHOD_CONCEPTS)[number]

/** What a visual concept needs: the customer marks what they have, and the concepts that need more go last. */
export const METHOD_TAGS = ['tripod', 'mic', 'helper', 'edit', 'home', 'outdoor', 'work'] as const
export type MethodTag = (typeof METHOD_TAGS)[number]

/** Yarin's ten hook styles, for the filter of the hook warehouse ("מחסן ההוקים"). Set on a hook family or template; '' = not set. */
export const HOOK_STYLES = ['', 'curiosity', 'provocation', 'emotion', 'pain', 'result', 'belief', 'story', 'relate', 'authority', 'direct'] as const
export type HookStyle = (typeof HOOK_STYLES)[number]

export const MAX_METHOD_ITEMS = 1500
export const METHOD_LIMITS = { title: 300, category: 60, note: 300, summary: 600, body: 6000, stepTitle: 120, stepText: 1500, steps: 30, stepSources: 20, example: 1000, examples: 20, point: 300, points: 12, links: 40 } as const

const stepSchema = new Schema(
  {
    title: { type: String, trim: true, maxlength: METHOD_LIMITS.stepTitle, default: '' },
    text: { type: String, trim: true, maxlength: METHOD_LIMITS.stepText, default: '' },
    /** A writing template's question: the kinds of the customer's material that answer it ("avatar:pains", "me:wins").
     *  The customer's help under the question suggests from these first; empty = all the material. */
    sources: { type: [{ type: String, trim: true, maxlength: 30 }], default: [] },
  },
  { _id: false },
)

const methodItemSchema = new Schema(
  {
    kind: { type: String, enum: METHOD_KINDS, required: true, index: true },
    /** A fixed name that the tools know (an idea method, a camera difficulty, a strategic concept). '' = none. */
    key: { type: String, trim: true, maxlength: 40, default: '' },
    title: { type: String, trim: true, required: true, maxlength: METHOD_LIMITS.title },
    /** One or two lines: what it is, or what it is for. */
    summary: { type: String, trim: true, maxlength: METHOD_LIMITS.summary, default: '' },
    /** A writing template's group in the customer's picker ("תיעוד מסע וימים"). Free text that the team writes; '' = the
     *  old grouping (lesson 06 = the storytelling templates, the rest = the script formats), so older items stay where they were. */
    category: { type: String, trim: true, maxlength: METHOD_LIMITS.category, default: '' },
    /** A short tip that the customer sees in a callout when they pick the item ("up to once a week"). The body is the long
     *  explanation and stays folded, so a tip that must be seen gets its own field. */
    note: { type: String, trim: true, maxlength: METHOD_LIMITS.note, default: '' },
    /** The full explanation: when to use it, how, and what to watch. */
    body: { type: String, trim: true, maxlength: METHOD_LIMITS.body, default: '' },
    /** The parts of a template with their guiding questions, the steps of an exercise, or creation guidance. */
    steps: { type: [stepSchema], default: [] },
    examples: { type: [{ type: String, trim: true, maxlength: METHOD_LIMITS.example }], default: [] },
    pros: { type: [{ type: String, trim: true, maxlength: METHOD_LIMITS.point }], default: [] },
    cons: { type: [{ type: String, trim: true, maxlength: METHOD_LIMITS.point }], default: [] },
    concept: { type: String, enum: METHOD_CONCEPTS, default: '' },
    /** A hook template belongs to a hook family. */
    parentId: { type: Schema.Types.ObjectId, default: null },
    /** The tools that fit: a video type links to its writing templates and hook families. */
    links: { type: [Schema.Types.ObjectId], default: [] },
    tags: { type: [{ type: String, enum: METHOD_TAGS }], default: [] },
    /** The style of a hook family or template (the warehouse filter); a template without one takes its family's. */
    style: { type: String, enum: HOOK_STYLES, default: '' },
    /** The lesson it comes from, for example "06" or "19". */
    lesson: { type: String, trim: true, maxlength: 10, default: '' },
    order: { type: Number, default: 0 },
    /** Only published items reach the customers. */
    published: { type: Boolean, default: false },
    /** A short text that the developer wrote to start with: the team replaces it with the original. */
    starter: { type: Boolean, default: false },
    updatedBy: { type: String, trim: true, maxlength: 120, default: '' },
  },
  { timestamps: true },
)
methodItemSchema.index({ kind: 1, order: 1 })

export type MethodItemDoc = HydratedDocument<InferSchemaType<typeof methodItemSchema>>
export const MethodItem = model('MethodItem', methodItemSchema)

export function toMethodView(item: MethodItemDoc, team = false) {
  return {
    id: item.id as string,
    kind: item.kind as MethodKind,
    key: item.key,
    title: item.title,
    summary: item.summary,
    category: item.category ?? '',
    note: item.note ?? '',
    body: item.body,
    steps: item.steps.map((s) => ({ title: s.title, text: s.text, sources: [...(s.sources ?? [])] })),
    examples: [...item.examples],
    pros: [...item.pros],
    cons: [...item.cons],
    concept: item.concept as MethodConcept,
    parentId: item.parentId?.toString() ?? null,
    links: item.links.map((l) => l.toString()),
    tags: [...item.tags] as MethodTag[],
    style: (item.style ?? '') as HookStyle,
    lesson: item.lesson,
    order: item.order,
    ...(team ? { published: item.published, starter: item.starter, updatedBy: item.updatedBy, updatedAt: item.updatedAt } : {}),
  }
}
export type MethodView = ReturnType<typeof toMethodView>
