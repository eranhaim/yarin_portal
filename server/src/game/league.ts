import type { Types } from 'mongoose'
import { ChatMessage } from '../models/Chat.ts'
import type { CustomerDoc } from '../models/Customer.ts'
import { Customer } from '../models/Customer.ts'
import { FollowTask } from '../models/FollowTask.ts'
import { WorksheetResponse, XpEvent } from '../models/Game.ts'
import { fieldLabel, profilesOf, shortName, type FieldKey, type ProfileFacts } from '../models/League.ts'
import { levelState, type PlanDoc } from '../models/Plan.ts'
import { signedUrl } from '../storage.ts'
import { defaultLook, type Look } from './content.ts'
import { dayKey, playerLevel, SKILLS, skillLevel } from './rules.ts'
import { placeInZones, zonesOf } from './zones.ts'

// The league of a plan (PDF tasks 23 and 25). Yarin wants to pay the behavior that leads to results, so the score
// counts only what a participant does: learning points, works that Yarin or Oran approved, follow-up tasks done,
// active days and a capped part for the community. Money (revenue, sales, prizes, referrals) never counts.
//
// Two boards: the season (the calendar month, Israel time; everybody starts again on the 1st) and all the time.
// A season tier comes from fixed thresholds, not from the place: everybody who works can reach gold.
// Nothing is stored: every board is computed from the facts, so a correction (a deleted message, a returned
// work) corrects the board too. Movement compares with the board of yesterday (season) or of a week ago (all time).

/** Season tiers. They are not the business ranks (those come from revenue and stay private). */
export const TIERS = [
  { key: 'bronze', label: 'ברונזה', min: 0 },
  { key: 'silver', label: 'כסף', min: 250 },
  { key: 'gold', label: 'זהב', min: 700 },
  { key: 'platinum', label: 'פלטינה', min: 1400 },
  { key: 'diamond', label: 'יהלום', min: 2400 },
  { key: 'legend', label: 'אגדה', min: 3800 },
] as const
export type TierKey = (typeof TIERS)[number]['key']

/** League points on top of the learning points. The caps of the community are per season. */
export const LEAGUE_POINTS = {
  approvedWork: 120,
  followDone: 80,
  practiceDone: 25,
  activeDay: 15,
  message: 3,
  messageCap: 20,
  success: 40,
  successCap: 3,
  challenge: 30,
  challengeCap: 4,
  cheer: 2,
  cheerCap: 50,
} as const

export function tierOf(score: number) {
  let index = 0
  TIERS.forEach((tier, i) => {
    if (score >= tier.min) index = i
  })
  const tier = TIERS[index]!
  const next = TIERS[index + 1] ?? null
  return { index, key: tier.key as TierKey, label: tier.label, min: tier.min, next: next ? { key: next.key as TierKey, label: next.label, min: next.min } : null }
}

// ---------- Days and seasons (day keys are YYYY-MM-DD in Israel time) ----------

const DAY_MS = 86_400_000
const toTime = (key: string) => Date.UTC(Number(key.slice(0, 4)), Number(key.slice(5, 7)) - 1, Number(key.slice(8, 10)))
export const addDays = (key: string, days: number) => new Date(toTime(key) + days * DAY_MS).toISOString().slice(0, 10)
const daysBetween = (from: string, to: string) => Math.round((toTime(to) - toTime(from)) / DAY_MS)

export function nextMonth(month: string): string {
  const year = Number(month.slice(0, 4))
  const m = Number(month.slice(5, 7))
  return m === 12 ? `${year + 1}-01` : `${year}-${String(m + 1).padStart(2, '0')}`
}

export function seasonOf(today = dayKey()) {
  const month = today.slice(0, 7)
  const start = `${month}-01`
  const end = `${nextMonth(month)}-01`
  const days = daysBetween(start, end)
  const day = daysBetween(start, today) + 1
  return { month, start, end, days, day, daysLeft: days - day }
}

// ---------- The facts, per customer and day ----------

type DayFacts = {
  /** Learning points (XP) of the day. */
  xp: number
  /** There was at least one learning event (an active day). */
  active: boolean
  works: number
  follow: number
  practice: number
  messages: number
  successes: number
  challenges: number
  /** Cheers that the customer's messages of the day received from others. */
  cheers: number
}

export type Ledger = Map<string, Map<string, DayFacts>>

const emptyDay = (): DayFacts => ({ xp: 0, active: false, works: 0, follow: 0, practice: 0, messages: 0, successes: 0, challenges: 0, cheers: 0 })

/** Everything that counts for the league, for the given customers, grouped by day. */
export async function ledgerOf(ids: readonly Types.ObjectId[]): Promise<Ledger> {
  const ledger: Ledger = new Map()
  if (ids.length === 0) return ledger
  const keys = ids.map((id) => id.toString())
  const dayOf = (customerId: string, day: string) => {
    let days = ledger.get(customerId)
    if (!days) ledger.set(customerId, (days = new Map()))
    let facts = days.get(day)
    if (!facts) days.set(day, (facts = emptyDay()))
    return facts
  }
  const [xp, works, follows, messages, challenges] = await Promise.all([
    XpEvent.aggregate<{ _id: { c: Types.ObjectId; d: string }; points: number }>([
      { $match: { customerId: { $in: [...ids] } } },
      { $group: { _id: { c: '$customerId', d: '$day' }, points: { $sum: '$points' } } },
    ]),
    WorksheetResponse.find({ customerId: { $in: [...ids] }, $or: [{ 'checks.status': 'approved' }, { 'human.status': 'approved' }] })
      .select('customerId checks human')
      .lean(),
    FollowTask.find({ customerId: { $in: [...ids] }, status: 'done', doneAt: { $ne: null } })
      .select('customerId source doneAt')
      .lean(),
    ChatMessage.find({ authorKind: 'customer', authorId: { $in: keys } })
      .select('authorId kind cheers createdAt')
      .lean(),
    ChatMessage.find({ kind: 'challenge', joined: { $in: keys.map((k) => `c:${k}`) } })
      .select('joined createdAt')
      .lean(),
  ])
  for (const row of xp) {
    if (!row._id.d) continue
    const facts = dayOf(row._id.c.toString(), row._id.d)
    facts.xp += row.points
    facts.active = true
  }
  for (const work of works) {
    // A work counts once, on the day of its first approval (checks are oldest first; old works have only `human`).
    const check = (work.checks ?? []).find((c) => c.status === 'approved')
    const at = check?.at ?? (work.human?.status === 'approved' ? work.human.at : null)
    if (at) dayOf(work.customerId.toString(), dayKey(at)).works++
  }
  for (const task of follows) {
    if (!task.doneAt) continue
    const facts = dayOf(task.customerId.toString(), dayKey(task.doneAt))
    // A practice task of an AI coach is marked done by the customer alone: it is worth less.
    if (task.source === 'coach') facts.practice++
    else facts.follow++
  }
  for (const message of messages) {
    if (!message.createdAt) continue
    const facts = dayOf(message.authorId, dayKey(message.createdAt))
    if (message.kind === 'success') facts.successes++
    else facts.messages++
    facts.cheers += (message.cheers ?? []).filter((key) => key !== `c:${message.authorId}`).length
  }
  for (const challenge of challenges) {
    if (!challenge.createdAt) continue
    const day = dayKey(challenge.createdAt)
    for (const key of challenge.joined ?? []) {
      const id = key.startsWith('c:') ? key.slice(2) : ''
      if (keys.includes(id)) dayOf(id, day).challenges++
    }
  }
  return ledger
}

export type Pillars = { learning: number; works: number; streak: number; community: number }
export type Score = Pillars & { total: number; activeDays: number }

const ZERO: Score = { learning: 0, works: 0, streak: 0, community: 0, total: 0, activeDays: 0 }

/** The score from the days in [from, to) (both optional). */
export function scoreIn(days: Map<string, DayFacts> | undefined, from?: string, to?: string): Score {
  if (!days) return ZERO
  let learning = 0
  let works = 0
  let activeDays = 0
  const community = new Map<string, { messages: number; successes: number; challenges: number; cheers: number }>()
  for (const [day, f] of days) {
    if ((from && day < from) || (to && day >= to)) continue
    learning += f.xp
    works += f.works * LEAGUE_POINTS.approvedWork + f.follow * LEAGUE_POINTS.followDone + f.practice * LEAGUE_POINTS.practiceDone
    if (f.active) activeDays++
    const month = day.slice(0, 7)
    const c = community.get(month) ?? { messages: 0, successes: 0, challenges: 0, cheers: 0 }
    c.messages += f.messages
    c.successes += f.successes
    c.challenges += f.challenges
    c.cheers += f.cheers
    community.set(month, c)
  }
  let social = 0
  for (const c of community.values()) {
    social +=
      Math.min(c.messages, LEAGUE_POINTS.messageCap) * LEAGUE_POINTS.message +
      Math.min(c.successes, LEAGUE_POINTS.successCap) * LEAGUE_POINTS.success +
      Math.min(c.challenges, LEAGUE_POINTS.challengeCap) * LEAGUE_POINTS.challenge +
      Math.min(c.cheers, LEAGUE_POINTS.cheerCap) * LEAGUE_POINTS.cheer
  }
  const streak = activeDays * LEAGUE_POINTS.activeDay
  return { learning, works, streak, community: social, total: learning + works + streak + social, activeDays }
}

/** The current run of active days (it ends today or yesterday) and the longest run ever. */
export function streaksOf(days: Map<string, DayFacts> | undefined, today = dayKey()) {
  const active = [...(days ?? new Map<string, DayFacts>()).entries()].filter(([, f]) => f.active).map(([day]) => day).sort()
  let best = 0
  let run = 0
  let last: string | null = null
  for (const day of active) {
    run = last && addDays(last, 1) === day ? run + 1 : 1
    best = Math.max(best, run)
    last = day
  }
  const set = new Set(active)
  let cursor = set.has(today) ? today : addDays(today, -1)
  let current = 0
  while (set.has(cursor)) {
    current++
    cursor = addDays(cursor, -1)
  }
  return { current, best }
}

/** Standard competition ranks (1, 2, 2, 4) for the players with points; 0 points = no rank yet. */
export function ranksOf(scores: Map<string, number>): Map<string, number> {
  const sorted = [...scores.entries()].filter(([, s]) => s > 0).sort((a, b) => b[1] - a[1])
  const ranks = new Map<string, number>()
  sorted.forEach(([id, score], i) => {
    const before = sorted[i - 1]
    ranks.set(id, before && before[1] === score ? ranks.get(before[0])! : i + 1)
  })
  return ranks
}

// ---------- The league of a plan ----------

const MEMBER_FIELDS = 'name avatarKey look track stage taskProgress openedChapters skippedTasks holds planId planAssignedAt createdAt'

export type Member = CustomerDoc

export type LeagueState = Awaited<ReturnType<typeof leagueState>>

/**
 * Everything the boards need for one plan: the members, their profiles, the facts and the scores.
 * `pool` = the players who compete (not hidden by themselves or by the team).
 */
export async function leagueState(planId: Types.ObjectId) {
  const members = await Customer.find({ planId, active: { $ne: false } }).select(MEMBER_FIELDS)
  const ids = members.map((m) => m._id)
  const [profiles, ledger] = await Promise.all([profilesOf(ids), ledgerOf(ids)])
  const today = dayKey()
  const season = seasonOf(today)
  const weekFrom = addDays(today, -6)
  const profileOf = (id: string) => profiles.get(id) ?? null
  const pool = members.filter((m) => {
    const p = profileOf(m.id as string)
    return !p?.hidden && !p?.teamHidden
  })
  const poolIds = new Set(pool.map((m) => m.id as string))

  const scores = new Map<string, { season: Score; seasonBefore: Score; all: Score; allBefore: Score; week: Score; xp: number; streak: { current: number; best: number } }>()
  for (const m of members) {
    const days = ledger.get(m.id as string)
    const all = scoreIn(days)
    scores.set(m.id as string, {
      season: scoreIn(days, season.start),
      // The board at the end of yesterday: the arrows show the change of today.
      seasonBefore: scoreIn(days, season.start, today),
      all,
      allBefore: scoreIn(days, undefined, addDays(today, -6)),
      week: scoreIn(days, weekFrom),
      xp: all.learning,
      streak: streaksOf(days, today),
    })
  }
  const rankBy = (pick: (s: NonNullable<ReturnType<typeof scores.get>>) => number) =>
    ranksOf(new Map(pool.map((m) => [m.id as string, pick(scores.get(m.id as string)!)])))
  const ranks = {
    season: rankBy((s) => s.season.total),
    seasonBefore: rankBy((s) => s.seasonBefore.total),
    all: rankBy((s) => s.all.total),
    allBefore: rankBy((s) => s.allBefore.total),
    week: rankBy((s) => s.week.total),
  }
  return { members, profiles, profileOf, ledger, pool, poolIds, scores, ranks, season, today }
}

/** The game character of a member (a default one for a member who never designed it). */
export const lookOf = (member: Member): Look => (member.look as Look | null) ?? defaultLook(member.name)

/** The name and the picture that the others see. `person`: the character the player designed (shown when there is no photo). */
export async function publicIdentity(member: Member, profile: ProfileFacts | null) {
  const usePhoto = profile?.picture !== 'character'
  return {
    name: profile?.nickname || shortName(member.name),
    avatarUrl: usePhoto && member.avatarKey ? await signedUrl(member.avatarKey).catch(() => null) : null,
    person: member.look ? (lookOf(member).person ?? null) : null,
  }
}

export function fieldOf(profile: ProfileFacts | null): { key: FieldKey; label: string; text: string } | null {
  if (!profile?.field) return null
  return { key: profile.field, label: fieldLabel(profile.field) ?? '', text: profile.fieldText }
}

/** Does one of the two block the other? */
export const blockedBetween = (state: LeagueState, a: string, b: string) =>
  Boolean(state.profileOf(a)?.blocked.includes(b) || state.profileOf(b)?.blocked.includes(a))

/** One row of a board. */
export async function boardRow(state: LeagueState, member: Member, board: 'season' | 'all' | 'week', meId: string | null) {
  const id = member.id as string
  const profile = state.profileOf(id)
  const s = state.scores.get(id)!
  const score = board === 'season' ? s.season.total : board === 'all' ? s.all.total : s.week.total
  const rank = state.ranks[board].get(id) ?? null
  const before = board === 'season' ? state.ranks.seasonBefore.get(id) : board === 'all' ? state.ranks.allBefore.get(id) : undefined
  // A positive number: places up. "new": on the board for the first time since the last look.
  const move: number | 'new' | null = board === 'week' || rank === null ? null : before === undefined ? 'new' : before - rank
  return {
    id,
    ...(await publicIdentity(member, profile)),
    field: fieldOf(profile),
    level: playerLevel(s.xp).level,
    streak: s.streak.current,
    tier: tierOf(s.season.total).key,
    score,
    rank,
    move,
    me: id === meId,
  }
}

export type BoardRow = Awaited<ReturnType<typeof boardRow>>

/** The finished seasons of the plan, with the place of every player (the trophy cabinet and the badges). */
export function pastSeasons(state: LeagueState, limit = 12) {
  const months = new Set<string>()
  for (const days of state.ledger.values()) for (const day of days.keys()) if (day < state.season.start) months.add(day.slice(0, 7))
  return [...months]
    .sort()
    .slice(-limit)
    .reverse()
    .map((month) => {
      const from = `${month}-01`
      const to = `${nextMonth(month)}-01`
      const scores = new Map(state.pool.map((m) => [m.id as string, scoreIn(state.ledger.get(m.id as string), from, to).total]))
      return { month, scores, ranks: ranksOf(scores) }
    })
}

// ---------- One player's profile ----------

export const BADGES = [
  { key: 'first-task', icon: 'flag', label: 'צעד ראשון', hint: 'סיימו משימה ראשונה' },
  { key: 'tasks-10', icon: 'list', label: 'עשר משימות', hint: 'סיימו 10 משימות' },
  { key: 'level-1', icon: 'map', label: 'שלב שלם', hint: 'השלימו שלב שלם בתוכנית' },
  { key: 'level-3', icon: 'route', label: 'על המסלול', hint: 'השלימו 3 שלבים' },
  { key: 'streak-7', icon: 'flame', label: 'שבוע רצוף', hint: '7 ימי פעילות ברצף' },
  { key: 'streak-30', icon: 'flame', label: 'חודש רצוף', hint: '30 ימי פעילות ברצף' },
  { key: 'approved-1', icon: 'check', label: 'אושר!', hint: 'עבודה ראשונה שירין או אורן אישרו' },
  { key: 'approved-5', icon: 'shield', label: 'חמש מאושרות', hint: '5 עבודות שהצוות אישר' },
  { key: 'top-work', icon: 'star', label: 'עבודה מצטיינת', hint: 'ציון 90 ומעלה בבדיקה' },
  { key: 'skill-5', icon: 'bulb', label: 'מומחה', hint: 'מיומנות אחת ברמה 5' },
  { key: 'all-round', icon: 'layers', label: 'רב-תחומי', hint: '6 מיומנויות ברמה 2 ומעלה' },
  { key: 'voice', icon: 'chat', label: 'קול בקהילה', hint: '10 הודעות בקהילה' },
  { key: 'cheer', icon: 'heart', label: 'מפרגן/ת', hint: 'פרגנו 25 פעמים בקהילה' },
  { key: 'success', icon: 'sparkles', label: 'סיפור הצלחה', hint: 'שתפו הצלחה בקיר ההצלחות' },
  { key: 'challenger', icon: 'target', label: 'אוהב/ת אתגרים', hint: 'הצטרפו ל-3 אתגרים' },
  { key: 'gold', icon: 'medal', label: 'ליגת זהב', hint: 'הגיעו לזהב בעונה' },
  { key: 'podium', icon: 'trophy', label: 'פודיום', hint: 'סיימו עונה במקומות 1–3' },
  { key: 'champion', icon: 'crown', label: 'אלופ/ת העונה', hint: 'סיימו עונה במקום הראשון' },
] as const

/** The public profile of a player (`full`: the player looks at their own profile, so nothing is hidden). */
export async function playerProfile(state: LeagueState, member: Member, plan: PlanDoc, full: boolean) {
  const id = member.id as string
  const profile = state.profileOf(id)
  const s = state.scores.get(id)!
  const days = state.ledger.get(id)
  const show = (key: 'skills' | 'journey' | 'badges' | 'wins') => full || profile?.show[key] !== false

  const [bySkill, topWork, cheersGiven, wins] = await Promise.all([
    XpEvent.aggregate<{ _id: string; points: number }>([{ $match: { customerId: member._id } }, { $group: { _id: '$skill', points: { $sum: '$points' } } }]),
    WorksheetResponse.exists({ customerId: member._id, 'attempts.score': { $gte: 90 } }),
    ChatMessage.countDocuments({ cheers: `c:${id}`, $nor: [{ authorKind: 'customer', authorId: id }] }),
    ChatMessage.find({ authorKind: 'customer', authorId: id, kind: 'success' }).sort({ _id: -1 }).limit(5).select('text cheers createdAt'),
  ])
  const points = new Map(bySkill.map((s) => [s._id, s.points]))
  const skills = SKILLS.map((skill) => ({ key: skill.key, label: skill.label, points: points.get(skill.key) ?? 0, ...skillLevel(points.get(skill.key) ?? 0) }))

  const levels = levelState(plan, member)
  const levelsDone = levels.chapters.filter((c) => c.state === 'completed').length
  const placed = placeInZones(plan.chapters)
  const zones = zonesOf(plan.zones)
  const reachedZones = new Set(placed.chapters.slice(0, Math.min(levels.index + 1, placed.chapters.length)))
  const currentZone = placed.chapters[Math.min(levels.index, placed.chapters.length - 1)]
  const zoneTitle = (key: string | undefined) => zones.find((z) => z.key === key)?.title ?? null

  const totals = scoreIn(days)
  let count = { messages: 0, successes: 0, challenges: 0, works: 0 }
  for (const f of days?.values() ?? []) {
    count = { messages: count.messages + f.messages, successes: count.successes + f.successes, challenges: count.challenges + f.challenges, works: count.works + f.works }
  }
  const tasksDone = member.taskProgress.filter((p) => p.completedAt).length
  const seasons = pastSeasons(state)
    .map((season) => ({ month: season.month, score: season.scores.get(id) ?? 0, rank: season.ranks.get(id) ?? null, players: season.ranks.size }))
    .filter((season) => season.score > 0)
    .map((season) => ({ ...season, tier: tierOf(season.score).key }))
  const bestTier = Math.max(tierOf(s.season.total).index, ...seasons.map((x) => tierOf(x.score).index))
  const earned: Record<(typeof BADGES)[number]['key'], boolean> = {
    'first-task': tasksDone >= 1,
    'tasks-10': tasksDone >= 10,
    'level-1': levelsDone >= 1,
    'level-3': levelsDone >= 3,
    'streak-7': s.streak.best >= 7,
    'streak-30': s.streak.best >= 30,
    'approved-1': count.works >= 1,
    'approved-5': count.works >= 5,
    'top-work': Boolean(topWork),
    'skill-5': skills.some((k) => k.level >= 5),
    'all-round': skills.filter((k) => k.level >= 2).length >= 6,
    voice: count.messages >= 10,
    cheer: cheersGiven >= 25,
    success: count.successes >= 1,
    challenger: count.challenges >= 3,
    gold: bestTier >= 2,
    podium: seasons.some((x) => x.rank !== null && x.rank <= 3),
    champion: seasons.some((x) => x.rank === 1),
  }
  const tier = tierOf(s.season.total)

  return {
    id,
    ...(await publicIdentity(member, profile)),
    look: lookOf(member),
    field: fieldOf(profile),
    bio: profile?.bio ?? '',
    canHelp: profile?.canHelp ?? '',
    lookingFor: profile?.lookingFor ?? '',
    since: member.planAssignedAt ?? member.createdAt ?? null,
    level: playerLevel(s.xp),
    xp: s.xp,
    streak: s.streak,
    tier,
    season: { score: s.season.total, rank: state.ranks.season.get(id) ?? null, pillars: pick(s.season), activeDays: s.season.activeDays },
    all: { score: totals.total, rank: state.ranks.all.get(id) ?? null, pillars: pick(totals) },
    players: state.pool.length,
    skills: show('skills') ? skills : null,
    journey: show('journey')
      ? {
          levelsDone,
          levels: levels.total,
          current: levels.finished ? null : levels.title,
          finished: levels.finished,
          zone: currentZone ? { key: currentZone, title: zoneTitle(currentZone) } : null,
          zonesReached: reachedZones.size,
          zonesTotal: new Set(placed.chapters).size,
        }
      : null,
    badges: show('badges') ? BADGES.map((b) => ({ ...b, earned: earned[b.key] })).filter((b) => full || b.earned) : null,
    seasons: show('badges') ? seasons : null,
    wins: show('wins') ? wins.map((w) => ({ id: w.id as string, text: w.text.slice(0, 400), cheers: w.cheers.length, at: w.createdAt })) : null,
  }
}

const pick = (score: Score): Pillars => ({ learning: score.learning, works: score.works, streak: score.streak, community: score.community })
