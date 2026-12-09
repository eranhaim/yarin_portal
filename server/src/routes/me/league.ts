import { Router } from 'express'
import { rateLimit } from 'express-rate-limit'
import { isValidObjectId, Types } from 'mongoose'
import { z } from 'zod'
import {
  blockedBetween,
  boardRow,
  LEAGUE_POINTS,
  leagueState,
  playerProfile,
  tierOf,
  TIERS,
  type BoardRow,
  type LeagueState,
} from '../../game/league.ts'
import { playerLevel } from '../../game/rules.ts'
import { parseBody } from '../../http.ts'
import { Customer } from '../../models/Customer.ts'
import { FIELD_KEYS, FIELDS, ownProfile, PlayerProfile, profileFacts, profilesOf, shortName } from '../../models/League.ts'
import { customerOf, planOf } from './shared.ts'

// The league and the player profiles for customers ("/api/me/league", "/api/me/players/:id", "/api/me/player-profile").
// A customer sees only the participants of their own plan, and only the ones who did not leave the league,
// were not hidden by the team, and did not block them (or were not blocked by them).

export const leagueRouter = Router()

const CLOSED = { error: 'הליגה סגורה כרגע בתוכנית שלכם' }
const NOT_FOUND = { error: 'הפרופיל הזה לא זמין' }

/** Rows with a rank first (by rank), then the customer's own row without points. */
const byRank = (a: BoardRow, b: BoardRow) => (a.rank ?? Infinity) - (b.rank ?? Infinity) || b.score - a.score || a.name.localeCompare(b.name, 'he')

async function board(state: LeagueState, meId: string, kind: 'season' | 'all' | 'week') {
  const visible = state.members.filter((m) => m.id === meId || (state.poolIds.has(m.id as string) && !blockedBetween(state, meId, m.id as string)))
  const rows = await Promise.all(visible.map((m) => boardRow(state, m, kind, meId)))
  return rows.filter((r) => r.me || (r.score > 0 && r.rank !== null)).sort(byRank)
}

leagueRouter.get('/league', async (_req, res) => {
  const customer = customerOf(res)
  const plan = await planOf(customer)
  if (!plan) {
    res.json({ on: false, reason: 'no-plan' })
    return
  }
  if (plan.league === false) {
    res.json({ on: false, reason: 'off' })
    return
  }
  const state = await leagueState(plan._id)
  const meId = customer.id as string
  const mine = state.profileOf(meId)
  const [season, all, week] = await Promise.all([board(state, meId, 'season'), board(state, meId, 'all'), board(state, meId, 'week')])
  const s = state.scores.get(meId)
  const seasonRow = season.find((r) => r.me)
  const fields = new Map<string, number>()
  for (const row of all) if (row.field) fields.set(row.field.key, (fields.get(row.field.key) ?? 0) + 1)

  res.json({
    on: true,
    season: state.season,
    tiers: TIERS,
    points: LEAGUE_POINTS,
    players: state.pool.length,
    me: {
      id: meId,
      name: mine?.nickname || shortName(customer.name),
      hidden: Boolean(mine?.hidden),
      teamHidden: Boolean(mine?.teamHidden),
      introSeen: Boolean(mine?.introSeen),
      fieldSet: Boolean(mine?.field),
      level: playerLevel(s?.xp ?? 0),
      streak: s?.streak ?? { current: 0, best: 0 },
      season: {
        score: s?.season.total ?? 0,
        rank: state.ranks.season.get(meId) ?? null,
        move: seasonRow?.move ?? null,
        tier: tierOf(s?.season.total ?? 0),
        activeDays: s?.season.activeDays ?? 0,
        pillars: { learning: s?.season.learning ?? 0, works: s?.season.works ?? 0, streak: s?.season.streak ?? 0, community: s?.season.community ?? 0 },
      },
      all: { score: s?.all.total ?? 0, rank: state.ranks.all.get(meId) ?? null },
      week: { score: s?.week.total ?? 0, rank: state.ranks.week.get(meId) ?? null },
    },
    boards: { season, all },
    hot: week.filter((r) => r.rank !== null && r.rank <= 3).slice(0, 3),
    fields: FIELDS.filter((f) => fields.has(f.key)).map((f) => ({ ...f, count: fields.get(f.key)! })),
  })
})

/** The welcome card of the league was read. */
leagueRouter.post('/league/intro', async (_req, res) => {
  const customer = customerOf(res)
  await PlayerProfile.updateOne({ customerId: customer._id }, { $set: { introSeenAt: new Date() } }, { upsert: true })
  res.json({ ok: true })
})

leagueRouter.get('/players/:id', async (req, res) => {
  const customer = customerOf(res)
  const id = String(req.params.id)
  const plan = await planOf(customer)
  if (!plan || plan.league === false) {
    res.status(404).json(CLOSED)
    return
  }
  if (!isValidObjectId(id)) {
    res.status(404).json(NOT_FOUND)
    return
  }
  const state = await leagueState(plan._id)
  const own = id === customer.id
  const member = state.members.find((m) => m.id === id)
  if (!member || (!own && (!state.poolIds.has(id) || blockedBetween(state, customer.id as string, id)))) {
    res.status(404).json(NOT_FOUND)
    return
  }
  // The player sees their own profile in full, or (with ?view=public) as the others see it.
  const player = await playerProfile(state, member, plan, own && req.query.view !== 'public')
  const mine = state.profileOf(id)
  res.json({
    player: { ...player, me: own, ...(own ? { hidden: Boolean(mine?.hidden), teamHidden: Boolean(mine?.teamHidden) } : {}) },
    tiers: TIERS,
    season: state.season,
  })
})

// ---------- The customer's own profile ----------

/** No phone numbers and no e-mail addresses in what the others read (PDF task 25: personal details stay private). */
const CONTACT = /[\w.+-]+@[\w-]+\.[\w.]+|(?:\+?\d[\d\s-]{7,}\d)/
const publicText = (max: number, tooLong: string) =>
  z
    .string()
    .trim()
    .max(max, tooLong)
    .refine((v) => !CONTACT.test(v), 'בלי טלפון ובלי אימייל בפרופיל. מי שרוצה ליצור קשר כותב לכם בקהילה.')

const profileInput = z
  .object({
    nickname: publicText(30, 'השם בליגה ארוך מדי (עד 30 תווים)'),
    field: z.enum(FIELD_KEYS).nullable(),
    fieldText: publicText(60, 'התיאור של התחום ארוך מדי (עד 60 תווים)'),
    bio: publicText(220, 'הטקסט ארוך מדי (עד 220 תווים)'),
    canHelp: publicText(100, 'ארוך מדי (עד 100 תווים)'),
    lookingFor: publicText(100, 'ארוך מדי (עד 100 תווים)'),
    picture: z.enum(['photo', 'character']),
    show: z.object({ skills: z.boolean(), journey: z.boolean(), badges: z.boolean(), wins: z.boolean() }).partial(),
    hidden: z.boolean(),
  })
  .partial()

async function ownView(customerId: Types.ObjectId, name: string, hasPhoto: boolean) {
  const doc = await PlayerProfile.findOne({ customerId })
  const facts = profileFacts(doc)
  const blockedIds = facts.blocked.filter((id) => isValidObjectId(id))
  const [blocked, blockedProfiles] = await Promise.all([Customer.find({ _id: { $in: blockedIds } }).select('name'), profilesOf(blockedIds)])
  return {
    nickname: facts.nickname,
    defaultName: shortName(name),
    field: facts.field,
    fieldText: facts.fieldText,
    bio: facts.bio,
    canHelp: facts.canHelp,
    lookingFor: facts.lookingFor,
    picture: facts.picture,
    hasPhoto,
    show: facts.show,
    hidden: facts.hidden,
    teamHidden: facts.teamHidden,
    blocked: blocked.map((b) => ({ id: b.id as string, name: blockedProfiles.get(b.id as string)?.nickname || shortName(b.name) })),
  }
}

leagueRouter.get('/player-profile', async (_req, res) => {
  const customer = customerOf(res)
  res.json({ profile: await ownView(customer._id, customer.name, Boolean(customer.avatarKey)), fields: FIELDS })
})

leagueRouter.put('/player-profile', async (req, res) => {
  const body = parseBody(profileInput, req, res)
  if (!body) return
  const customer = customerOf(res)
  const doc = await ownProfile(customer._id)
  const { show, ...rest } = body
  doc.set(rest)
  if (show) for (const [key, value] of Object.entries(show)) if (typeof value === 'boolean') doc.set(`show.${key}`, value)
  await doc.save()
  res.json({ profile: await ownView(customer._id, customer.name, Boolean(customer.avatarKey)) })
})

// ---------- Reports and blocks ----------

const limiter = rateLimit({
  windowMs: 60 * 60_000,
  limit: 20,
  keyGenerator: (_req, res) => `league:${customerOf(res).id as string}`,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: 'יותר מדי דיווחים בשעה. נסו שוב מאוחר יותר.' },
})

/** Another participant of the same plan, or a 404. */
async function otherPlayer(customerId: string, planId: Types.ObjectId | null | undefined, id: string) {
  if (!planId || !isValidObjectId(id) || id === customerId) return null
  return Customer.findOne({ _id: id, planId }).select('_id')
}

/** A customer reports a profile. Only the team sees reports (on the league page of the admin panel). */
leagueRouter.post('/players/:id/report', limiter, async (req, res) => {
  const body = parseBody(z.object({ reason: z.string().trim().max(300, 'עד 300 תווים').default(''), block: z.boolean().default(false) }), req, res)
  if (!body) return
  const customer = customerOf(res)
  const target = await otherPlayer(customer.id as string, customer.planId, String(req.params.id))
  if (!target) {
    res.status(404).json(NOT_FOUND)
    return
  }
  await ownProfile(target._id)
  // One report per person and profile: a second report changes the reason.
  await PlayerProfile.updateOne({ customerId: target._id }, { $pull: { reports: { by: customer._id } } })
  await PlayerProfile.updateOne({ customerId: target._id }, { $push: { reports: { by: customer._id, name: customer.name, reason: body.reason, at: new Date() } } })
  if (body.block) {
    await ownProfile(customer._id)
    await PlayerProfile.updateOne({ customerId: customer._id }, { $addToSet: { blocked: target._id } })
  }
  res.json({ ok: true })
})

leagueRouter.post('/players/:id/block', limiter, async (req, res) => {
  const body = parseBody(z.object({ on: z.boolean() }), req, res)
  if (!body) return
  const customer = customerOf(res)
  const id = String(req.params.id)
  // Unblocking works also for a player who moved to another plan.
  const target = body.on ? await otherPlayer(customer.id as string, customer.planId, id) : isValidObjectId(id) ? { _id: new Types.ObjectId(id) } : null
  if (!target) {
    res.status(404).json(NOT_FOUND)
    return
  }
  await ownProfile(customer._id)
  await PlayerProfile.updateOne({ customerId: customer._id }, body.on ? { $addToSet: { blocked: target._id } } : { $pull: { blocked: target._id } })
  res.json({ profile: await ownView(customer._id, customer.name, Boolean(customer.avatarKey)) })
})
