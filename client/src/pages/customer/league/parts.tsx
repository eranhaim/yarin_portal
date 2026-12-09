import type { CSSProperties } from 'react'
import { Avatar } from '../../../components/Avatar'
import { Icon, type IconName } from '../../../components/Icon'
import { personThumb, type PersonId } from '../../../components/person/people'
import type { LeaguePillars, TierKey } from '../../../lib/types'

// Small pieces of the league that the customer pages and the admin page share.

/** The color of each season tier (the same order as the tiers on the server). */
export const TIER_COLOR: Record<TierKey, string> = {
  bronze: '#d08a57',
  silver: '#b9c4d2',
  gold: '#f0b84a',
  platinum: '#4fd1c1',
  diamond: '#7fb2ff',
  legend: '#d08cff',
}

export const TIER_LABEL: Record<TierKey, string> = {
  bronze: 'ברונזה',
  silver: 'כסף',
  gold: 'זהב',
  platinum: 'פלטינה',
  diamond: 'יהלום',
  legend: 'אגדה',
}

export const tierStyle = (tier: TierKey) => ({ '--tc': TIER_COLOR[tier] }) as CSSProperties

/** The four parts of the score, in the order they show. */
export const PILLARS: { key: keyof LeaguePillars; label: string; icon: IconName; color: string }[] = [
  { key: 'learning', label: 'למידה', icon: 'star', color: '#6aaaf4' },
  { key: 'works', label: 'עבודות', icon: 'check', color: '#5fca92' },
  { key: 'streak', label: 'התמדה', icon: 'flame', color: '#f39a4a' },
  { key: 'community', label: 'קהילה', icon: 'heart', color: '#e0796b' },
]

/** The photo, else the game character the player designed, else the initials. */
export function PlayerPic({ name, avatarUrl, person, size = 40, className = '' }: { name: string; avatarUrl: string | null; person: PersonId | null; size?: number; className?: string }) {
  if (avatarUrl || !person) return <Avatar name={name} url={avatarUrl} size={size} className={className} />
  return <img src={personThumb(person)} alt="" className={`avatar lg-pic ${className}`} style={{ width: size, height: size }} loading="lazy" decoding="async" />
}

/** A six-sided emblem in the tier's color. */
export function TierEmblem({ tier, size = 34, label = true }: { tier: TierKey; size?: number; label?: boolean }) {
  return (
    <span className="tier-emblem" style={{ ...tierStyle(tier), width: size, height: size }} title={label ? undefined : `דרגת ${TIER_LABEL[tier]}`}>
      <Icon name={tier === 'legend' ? 'crown' : tier === 'diamond' ? 'sparkles' : 'medal'} size={Math.round(size * 0.5)} />
    </span>
  )
}

export function TierPill({ tier }: { tier: TierKey }) {
  return (
    <span className="tier-pill" style={tierStyle(tier)}>
      <i aria-hidden="true" />
      {TIER_LABEL[tier]}
    </span>
  )
}

/** Places up or down since the last look (yesterday in the season, a week ago over all the time). */
export function MoveMark({ move }: { move: number | 'new' | null }) {
  if (move === null) return <span className="lg-move" aria-hidden="true" />
  if (move === 'new') return <span className="lg-move is-new">חדש</span>
  if (move === 0)
    return (
      <span className="lg-move is-same" title="בלי שינוי">
        <i aria-hidden="true" />
        <span className="visually-hidden">בלי שינוי</span>
      </span>
    )
  const up = move > 0
  return (
    <span className={`lg-move ${up ? 'is-up' : 'is-down'}`} title={up ? `עלה ${move} מקומות` : `ירד ${-move} מקומות`}>
      <Icon name={up ? 'arrowUp' : 'arrowDown'} size={12} />
      {Math.abs(move)}
    </span>
  )
}

/** One bar split into the four parts of the score. */
export function PillarsBar({ pillars, className = '' }: { pillars: LeaguePillars; className?: string }) {
  const total = PILLARS.reduce((sum, p) => sum + pillars[p.key], 0)
  return (
    <div className={`lg-pillars ${className}`} role="img" aria-label={PILLARS.map((p) => `${p.label} ${pillars[p.key]}`).join(', ')}>
      {total === 0 ? <span className="lg-pillars__empty" /> : PILLARS.map((p) => pillars[p.key] > 0 && <span key={p.key} style={{ flexGrow: pillars[p.key], background: p.color }} />)}
    </div>
  )
}

export const points = (n: number) => n.toLocaleString('he-IL')

/** "+120" that stays in this order inside Hebrew text. */
export const plus = (n: number) => `\u2066+${points(n)}\u2069`

/** "2026-12" -> "דצמבר" */
export function monthName(month: string): string {
  const [year, m] = month.split('-').map(Number)
  return new Intl.DateTimeFormat('he-IL', { month: 'long' }).format(new Date(year!, (m ?? 1) - 1, 1))
}
