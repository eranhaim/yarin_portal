import { Router, type Response } from 'express'
import { isValidObjectId } from 'mongoose'
import { z } from 'zod'
import { adminOf } from '../../auth/admin.ts'
import { LEAGUE_POINTS, leagueState, tierOf, TIERS } from '../../game/league.ts'
import { playerLevel } from '../../game/rules.ts'
import { parseBody } from '../../http.ts'
import { Customer } from '../../models/Customer.ts'
import { fieldLabel, ownProfile, PlayerProfile, shortName } from '../../models/League.ts'
import { Plan } from '../../models/Plan.ts'
import { signedUrl } from '../../storage.ts'

// The league for the team ("/api/admin/league/..."): the same boards that the customers see, with the full names,
// the players who left the league or were hidden, the reports on profiles, and the switch of the league per plan.

export const adminLeagueRouter = Router()

async function findPlan(planId: string, res: Response) {
  const plan = isValidObjectId(planId) ? await Plan.findById(planId) : null
  if (!plan) res.status(404).json({ error: 'התוכנית לא נמצאה' })
  return plan
}

adminLeagueRouter.get('/league/plans/:planId', async (req, res) => {
  const plan = await findPlan(String(req.params.planId), res)
  if (!plan) return
  const state = await leagueState(plan._id)
  const rows = await Promise.all(
    state.members.map(async (m) => {
      const id = m.id as string
      const p = state.profileOf(id)
      const s = state.scores.get(id)!
      return {
        id,
        name: m.name,
        leagueName: p?.nickname || shortName(m.name),
        avatarUrl: m.avatarKey ? await signedUrl(m.avatarKey).catch(() => null) : null,
        field: p?.field ? { key: p.field, label: fieldLabel(p.field) ?? '', text: p.fieldText } : null,
        level: playerLevel(s.xp).level,
        streak: s.streak.current,
        tier: tierOf(s.season.total).key,
        season: { score: s.season.total, rank: state.ranks.season.get(id) ?? null, pillars: { learning: s.season.learning, works: s.season.works, streak: s.season.streak, community: s.season.community } },
        all: { score: s.all.total, rank: state.ranks.all.get(id) ?? null },
        week: s.week.total,
        hidden: Boolean(p?.hidden),
        teamHidden: Boolean(p?.teamHidden),
        teamNote: p?.teamNote ?? '',
        reports: p?.reports.length ?? 0,
        blocks: [...state.profiles.values()].filter((other) => other.blocked.includes(id)).length,
      }
    }),
  )
  rows.sort((a, b) => (a.season.rank ?? Infinity) - (b.season.rank ?? Infinity) || b.all.score - a.all.score || a.name.localeCompare(b.name, 'he'))
  res.json({
    plan: { id: plan.id as string, title: plan.title },
    on: plan.league !== false,
    season: state.season,
    tiers: TIERS,
    points: LEAGUE_POINTS,
    players: state.pool.length,
    rows,
  })
})

/** The league of a plan on or off. Off: the customers of the plan do not see the league page or the profiles. */
adminLeagueRouter.patch('/league/plans/:planId', async (req, res) => {
  const body = parseBody(z.object({ on: z.boolean() }), req, res)
  if (!body) return
  const plan = await findPlan(String(req.params.planId), res)
  if (!plan) return
  plan.league = body.on
  await plan.save()
  res.json({ on: plan.league })
})

/** The team takes a player off the league (or brings them back). The player sees that the profile is hidden. */
adminLeagueRouter.post('/league/players/:customerId/hide', async (req, res) => {
  const body = parseBody(z.object({ on: z.boolean(), note: z.string().trim().max(300, 'עד 300 תווים').default('') }), req, res)
  if (!body) return
  const id = String(req.params.customerId)
  const customer = isValidObjectId(id) ? await Customer.findById(id).select('_id') : null
  if (!customer) {
    res.status(404).json({ error: 'הלקוח לא נמצא' })
    return
  }
  const doc = await ownProfile(customer._id)
  doc.set({ teamHidden: body.on, teamNote: body.on ? body.note : '', teamBy: adminOf(res).name, teamAt: new Date() })
  await doc.save()
  res.json({ ok: true, teamHidden: doc.teamHidden })
})

/** The reports on the profiles of a plan, newest first. */
adminLeagueRouter.get('/league/plans/:planId/reports', async (req, res) => {
  const plan = await findPlan(String(req.params.planId), res)
  if (!plan) return
  const members = await Customer.find({ planId: plan._id }).select('name')
  const docs = await PlayerProfile.find({ customerId: { $in: members.map((m) => m._id) }, 'reports.0': { $exists: true } })
  const nameOf = new Map(members.map((m) => [m.id as string, m.name]))
  const reports = docs
    .map((doc) => {
      const id = doc.customerId.toString()
      const list = doc.reports.map((r) => ({ name: r.name, reason: r.reason, at: r.at })).sort((a, b) => +new Date(b.at ?? 0) - +new Date(a.at ?? 0))
      return {
        id,
        name: nameOf.get(id) ?? '',
        leagueName: doc.nickname || shortName(nameOf.get(id) ?? ''),
        bio: doc.bio,
        fieldText: doc.fieldText,
        canHelp: doc.canHelp,
        lookingFor: doc.lookingFor,
        teamHidden: doc.teamHidden,
        reports: list,
        last: list[0]?.at ?? null,
      }
    })
    .sort((a, b) => +new Date(b.last ?? 0) - +new Date(a.last ?? 0))
  res.json({ reports })
})

/** The team read the reports on a profile and keeps it (or already hid it). */
adminLeagueRouter.post('/league/players/:customerId/reports/clear', async (req, res) => {
  const id = String(req.params.customerId)
  const done = isValidObjectId(id) ? await PlayerProfile.updateOne({ customerId: id }, { $set: { reports: [] } }) : null
  if (!done?.matchedCount) {
    res.status(404).json({ error: 'הפרופיל לא נמצא' })
    return
  }
  res.json({ ok: true })
})

/** Open reports on profiles of all plans: the badge on "ליגה" in the menu of the admin panel. */
adminLeagueRouter.get('/league/reports/count', async (_req, res) => {
  const waiting = await PlayerProfile.countDocuments({ 'reports.0': { $exists: true } })
  res.json({ waiting })
})
