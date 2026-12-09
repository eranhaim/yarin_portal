import { model, Schema, Types, type HydratedDocument, type InferSchemaType } from 'mongoose'

// The league (PDF tasks 23 and 25): the participants of a plan compete on behavior and progress, never on money.
// Every customer has a player profile that the other participants of the same plan can open. This document holds
// only what the customer chose to tell the others, their privacy choices and the team's moderation.
// A customer without a document is a player with the safe defaults (first name and last initial, nothing else).

/** Business fields, so members find others like them. "other" = the free text says it. */
export const FIELDS = [
  { key: 'beauty', label: 'יופי וטיפוח' },
  { key: 'health', label: 'בריאות וטיפול' },
  { key: 'fitness', label: 'כושר ותנועה' },
  { key: 'food', label: 'אוכל ואירוח' },
  { key: 'coaching', label: 'אימון וייעוץ' },
  { key: 'education', label: 'הוראה והדרכה' },
  { key: 'creative', label: 'עיצוב, צילום ויצירה' },
  { key: 'marketing', label: 'שיווק ודיגיטל' },
  { key: 'tech', label: 'טכנולוגיה' },
  { key: 'realestate', label: 'נדל״ן' },
  { key: 'finance', label: 'פיננסים וביטוח' },
  { key: 'home', label: 'בית ושיפוצים' },
  { key: 'retail', label: 'חנות ומוצרים' },
  { key: 'events', label: 'אירועים' },
  { key: 'other', label: 'אחר' },
] as const
export type FieldKey = (typeof FIELDS)[number]['key']
export const FIELD_KEYS = FIELDS.map((f) => f.key) as [FieldKey, ...FieldKey[]]
export const isFieldKey = (value: unknown): value is FieldKey => typeof value === 'string' && (FIELD_KEYS as string[]).includes(value)
export const fieldLabel = (key: string | null | undefined) => FIELDS.find((f) => f.key === key)?.label ?? null

/** The parts of the profile that a customer can hide from the others (the name and the level always show). */
export const SHOW_KEYS = ['skills', 'journey', 'badges', 'wins'] as const
export type ShowKey = (typeof SHOW_KEYS)[number]

const reportSchema = new Schema(
  {
    by: { type: Schema.Types.ObjectId, ref: 'Customer', required: true },
    // The reporter's name at the time of the report, for the team only.
    name: { type: String, default: '', maxlength: 120 },
    reason: { type: String, trim: true, default: '', maxlength: 300 },
    at: { type: Date, default: Date.now },
  },
  { _id: false },
)

const playerProfileSchema = new Schema(
  {
    customerId: { type: Schema.Types.ObjectId, ref: 'Customer', required: true, unique: true },
    // The name in the league. Empty = the first name and the first letter of the last name.
    nickname: { type: String, trim: true, default: '', maxlength: 30 },
    field: { type: String, enum: [...FIELD_KEYS, null], default: null },
    // In the customer's words, for example "סטודיו לפילאטיס בחיפה".
    fieldText: { type: String, trim: true, default: '', maxlength: 60 },
    bio: { type: String, trim: true, default: '', maxlength: 220 },
    canHelp: { type: String, trim: true, default: '', maxlength: 100 },
    lookingFor: { type: String, trim: true, default: '', maxlength: 100 },
    // What the others see as the picture: the uploaded photo, or only the game character.
    picture: { type: String, enum: ['photo', 'character'], default: 'photo' },
    show: {
      type: new Schema(
        {
          skills: { type: Boolean, default: true },
          journey: { type: Boolean, default: true },
          badges: { type: Boolean, default: true },
          wins: { type: Boolean, default: true },
        },
        { _id: false },
      ),
      default: () => ({}),
    },
    // The customer left the league: the others do not see them on the boards and cannot open the profile.
    hidden: { type: Boolean, default: false },
    // Players this customer does not want to see (and who do not see them).
    blocked: { type: [Schema.Types.ObjectId], default: [] },
    introSeenAt: { type: Date, default: null },
    // Moderation: the team took the profile off the league (the customer sees that it is hidden, not the note).
    teamHidden: { type: Boolean, default: false },
    teamNote: { type: String, trim: true, default: '', maxlength: 300 },
    teamBy: { type: String, default: '', maxlength: 120 },
    teamAt: { type: Date, default: null },
    // Reports of other participants that the team did not handle yet.
    reports: { type: [reportSchema], default: [] },
  },
  { timestamps: true },
)
playerProfileSchema.index({ 'reports.at': -1 })

export type PlayerProfileDoc = HydratedDocument<InferSchemaType<typeof playerProfileSchema>>
export const PlayerProfile = model('PlayerProfile', playerProfileSchema)

/** The plain values of a profile, with the defaults for a customer without a document. */
export type ProfileFacts = {
  nickname: string
  field: FieldKey | null
  fieldText: string
  bio: string
  canHelp: string
  lookingFor: string
  picture: 'photo' | 'character'
  show: Record<ShowKey, boolean>
  hidden: boolean
  blocked: string[]
  introSeen: boolean
  teamHidden: boolean
  teamNote: string
  reports: { by: string; name: string; reason: string; at: Date }[]
}

export function profileFacts(doc: PlayerProfileDoc | null | undefined): ProfileFacts {
  const show = (doc?.show ?? {}) as Partial<Record<ShowKey, boolean | null>>
  return {
    nickname: doc?.nickname ?? '',
    field: isFieldKey(doc?.field) ? doc.field : null,
    fieldText: doc?.fieldText ?? '',
    bio: doc?.bio ?? '',
    canHelp: doc?.canHelp ?? '',
    lookingFor: doc?.lookingFor ?? '',
    picture: doc?.picture === 'character' ? 'character' : 'photo',
    show: Object.fromEntries(SHOW_KEYS.map((key) => [key, show[key] !== false])) as Record<ShowKey, boolean>,
    hidden: Boolean(doc?.hidden),
    blocked: (doc?.blocked ?? []).map((id) => id.toString()),
    introSeen: Boolean(doc?.introSeenAt),
    teamHidden: Boolean(doc?.teamHidden),
    teamNote: doc?.teamNote ?? '',
    reports: (doc?.reports ?? []).map((r) => ({ by: r.by.toString(), name: r.name ?? '', reason: r.reason ?? '', at: r.at ?? new Date(0) })),
  }
}

/** The profiles of several customers, by customer id (customers without a document are missing). */
export async function profilesOf(ids: readonly (Types.ObjectId | string)[]): Promise<Map<string, ProfileFacts>> {
  const docs = ids.length ? await PlayerProfile.find({ customerId: { $in: ids } }) : []
  return new Map(docs.map((doc) => [doc.customerId.toString(), profileFacts(doc)]))
}

/** The customer's own document, created on the first change. */
export async function ownProfile(customerId: Types.ObjectId): Promise<PlayerProfileDoc> {
  return (
    (await PlayerProfile.findOneAndUpdate({ customerId }, { $setOnInsert: { customerId } }, { upsert: true, new: true })) ??
    (await PlayerProfile.create({ customerId }))
  )
}

/** "דנה כהן" → "דנה כ." The league shows this name unless the customer chose another one. */
export function shortName(full: string): string {
  const parts = full.trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return 'שחקן/ית'
  if (parts.length === 1) return parts[0]!
  return `${parts[0]} ${[...parts.at(-1)!][0]}.`
}

/** A deleted customer's profile goes, and so do their reports and blocks on the profiles of others. */
export async function deletePlayerProfile(customerId: Types.ObjectId): Promise<void> {
  await PlayerProfile.deleteOne({ customerId })
  await PlayerProfile.updateMany({ $or: [{ blocked: customerId }, { 'reports.by': customerId }] }, { $pull: { blocked: customerId, reports: { by: customerId } } })
}
