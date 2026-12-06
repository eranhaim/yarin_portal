// Where the names on the navigation map go. Each name sits to the right or to the left of its marker; the most
// important names are placed first, and a name that would cover another name or a marker waits for a closer zoom.
// Some names may also move up or down from their marker (a line then leads to them).
// All sizes are screen pixels, measured from the middle of the map.

export type Side = 'r' | 'l'

export type Rect = { x0: number; y0: number; x1: number; y1: number }

export type LabelItem = {
  key: string
  /** The point the name belongs to. */
  x: number
  y: number
  w: number
  h: number
  /** Space between the point and the name; it can differ by side. */
  gap: number | Readonly<Record<Side, number>>
  /** The sides to try, in order. */
  sides: readonly Side[]
  /** Lower comes first. */
  priority: number
  /** Moves up (-) or down (+) to try on each side, in order, when the name has no room beside its point. */
  shifts?: readonly number[]
  /** Names that stay under this one when they are on the same side, so a column keeps the order of the route. */
  after?: readonly string[]
  /** A line leads to the name when it moves up or down, or stands farther than this from its point. */
  lead?: number
}

/** Where a name went: its side, its space from the point, its move up or down, and if a line leads to it. */
export type Place = { side: Side; gap: number; dy: number; line: boolean }

type Point = { x: number; y: number }

/**
 * Points along the line to a name, every 3px: from 7px beside the point straight to 7px before the name, then level
 * into it. GpsMap draws the same line.
 */
const linePoints = (item: Pick<LabelItem, 'x' | 'y'>, side: Side, gap: number, dy: number): Point[] => {
  const s = side === 'l' ? -1 : 1
  const path = [
    { x: s * 7, y: 0 },
    { x: s * (gap - 7), y: dy },
    { x: s * gap, y: dy },
  ]
  const points: Point[] = []
  for (let i = 0; i < 2; i++) {
    const a = path[i]!
    const b = path[i + 1]!
    const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 3))
    for (let k = i === 0 ? 1 : 0; k <= n; k++) points.push({ x: item.x + a.x + ((b.x - a.x) * k) / n, y: item.y + a.y + ((b.y - a.y) * k) / n })
  }
  return points
}

const hits = (r: Rect, p: Point) => p.x > r.x0 - 1 && p.x < r.x1 + 1 && p.y > r.y0 - 1 && p.y < r.y1 + 1

/** A little air between two names, so they never touch. */
const AIR = 3
/** Names stay this far inside the edge of the map. */
const EDGE = 6

const overlaps = (a: Rect, b: Rect) => a.x0 < b.x1 + AIR && a.x1 + AIR > b.x0 && a.y0 < b.y1 + AIR && a.y1 + AIR > b.y0

const gapOf = (item: Pick<LabelItem, 'gap'>, side: Side) => (typeof item.gap === 'number' ? item.gap : item.gap[side])

export const rectOf = (item: Pick<LabelItem, 'x' | 'y' | 'w' | 'h' | 'gap'>, side: Side, dy = 0): Rect => {
  const gap = gapOf(item, side)
  const x0 = side === 'r' ? item.x + gap : item.x - gap - item.w
  const y = item.y + dy
  return { x0, y0: y - item.h / 2, x1: x0 + item.w, y1: y + item.h / 2 }
}

/**
 * Choose a place for each name, or none when there is no free place. Every move on the first side comes before the
 * second side, so a column of names stays on one side.
 * `blocked` are the markers and the buttons on the map; a name never covers them.
 */
export function placeLabels(items: LabelItem[], blocked: Rect[], box: { w: number; h: number }): Map<string, Place> {
  const placed: Rect[] = []
  const rects = new Map<string, Rect>()
  const lines: Point[] = []
  const result = new Map<string, Place>()
  const inside = (r: Rect) => r.x0 > -box.w / 2 + EDGE && r.x1 < box.w / 2 - EDGE && r.y0 > -box.h / 2 + EDGE && r.y1 < box.h / 2 - EDGE
  for (const item of [...items].sort((a, b) => a.priority - b.priority)) {
    const moves = [0, ...(item.shifts ?? [])]
    find: for (const side of item.sides) {
      for (const dy of moves) {
        const r = rectOf(item, side, dy)
        if (!inside(r) || placed.some((p) => overlaps(p, r)) || blocked.some((b) => overlaps(b, r))) continue
        if (item.after?.some((key) => result.get(key)?.side === side && r.y1 + AIR > rects.get(key)!.y0)) continue
        if (lines.some((p) => hits(r, p))) continue
        const gap = gapOf(item, side)
        const line = item.lead !== undefined && (dy !== 0 || gap > item.lead)
        let points: Point[] = []
        if (line) {
          // The line crosses no name and no marker (a marker on its own point does not count).
          points = linePoints(item, side, gap, dy)
          const start = { x: item.x, y: item.y }
          if (points.some((p) => placed.some((q) => hits(q, p)) || blocked.some((b) => !hits(b, start) && hits(b, p)))) continue
        }
        placed.push(r)
        rects.set(item.key, r)
        lines.push(...points)
        result.set(item.key, { side, gap, dy, line })
        break find
      }
    }
  }
  return result
}

export const samePlaces = (a: Map<string, Place>, b: Map<string, Place>) =>
  a === b ||
  (a.size === b.size &&
    [...a].every(([key, p]) => {
      const q = b.get(key)
      return q !== undefined && q.side === p.side && q.gap === p.gap && q.dy === p.dy && q.line === p.line
    }))
