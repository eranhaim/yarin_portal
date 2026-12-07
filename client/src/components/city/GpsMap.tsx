import {
  memo,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent,
} from 'react'
import { Icon } from '../Icon'
import { prefersReducedMotion } from '../mascot/webgl'
import { planBuildings } from './buildings'
import { layoutCity, parkingFor, ROAD, seeded, type CityLayout } from './layout'
import { placeLabels, samePlaces, type LabelItem, type Place, type Rect } from './mapLabels'
import type { CityDistrict, CityMission } from './types'

// The navigation map: the same city from above. A small map in the corner shows where the customer is and the way to
// the current mission; the large one shows the whole route, all districts and every mission with its name. Up is
// forward.
// The map stays light: the ground is a few long paths (not an element each) that never render again, the markers
// and names are a thin layer of HTML above it, and a drag moves both straight on the screen, once per frame,
// without React. The names choose their places only when the view stops.

/** The center of the view and the zoom (meters per pixel). */
type Camera = { x: number; z: number; scale: number }
type Box = { w: number; h: number }
type Size = { w: number; h: number }

type Props = {
  districts: CityDistrict[]
  missions: CityMission[]
  playerAt: number
}

/** How far the beach is from the avenue, to its left (meters). */
const SHORE = -236
/** The streets that run along the avenue (meters to its right; negative = left). */
const ALONG = [-190, -118, 118, 190, 262, 350, 450, 560]
/** From this zoom (meters per pixel) the map shows only the districts and the missions that matter now. */
const FAR = 1.35

const points = (layout: CityLayout, from: number, to: number, offset: number) => {
  const list: string[] = []
  const steps = Math.max(2, Math.ceil((to - from) / 8))
  for (let i = 0; i <= steps; i++) {
    const p = layout.point(from + ((to - from) * i) / steps, offset)
    list.push(`${p.x.toFixed(1)},${p.z.toFixed(1)}`)
  }
  return list
}

const path = (layout: CityLayout, from: number, to: number, offset = 0) => `M${points(layout, from, to, offset).join('L')}`

/** A strip along the avenue, between two distances and two offsets. */
const band = (layout: CityLayout, from: number, to: number, left: number, right: number) =>
  `M${[...points(layout, from, to, left), ...points(layout, from, to, right).reverse()].join('L')}Z`

/** The two ends of a straight line across the avenue at a distance. */
const ends = (layout: CityLayout, at: number, left: number, right: number) => {
  const f = layout.frame(at)
  const a = f.position.clone().addScaledVector(f.right, left)
  const b = f.position.clone().addScaledVector(f.right, right)
  return { x1: +a.x.toFixed(1), y1: +a.z.toFixed(1), x2: +b.x.toFixed(1), y2: +b.z.toFixed(1) }
}

/** A straight line across the avenue at a distance. */
const across = (layout: CityLayout, at: number, left: number, right: number) => {
  const { x1, y1, x2, y2 } = ends(layout, at, left, right)
  return `M${x1},${y1}L${x2},${y2}`
}

/** The buildings as rectangles, one path per 300 meters of street and kind. */
function blockPaths(layout: CityLayout) {
  const groups = new Map<string, string[]>()
  for (const b of planBuildings(layout)) {
    const key = `${Math.floor(b.at / 300)}${b.height > 45 ? 't' : 'n'}`
    const cos = Math.cos(-b.angle)
    const sin = Math.sin(-b.angle)
    const w = b.depth / 2
    const h = b.width / 2
    const corner = (dx: number, dy: number) => `${(b.center.x + dx * cos - dy * sin).toFixed(1)},${(b.center.z + dx * sin + dy * cos).toFixed(1)}`
    const shape = `M${corner(-w, -h)}L${corner(w, -h)}L${corner(w, h)}L${corner(-w, h)}Z`
    const list = groups.get(key)
    if (list) list.push(shape)
    else groups.set(key, [shape])
  }
  return [...groups].map(([key, shapes]) => ({ key, tall: key.endsWith('t'), d: shapes.join('') }))
}

/** The city blocks between the streets, and a few parks among them. */
function cityBlocks(layout: CityLayout, end: number) {
  const random = seeded(77)
  // Offsets far from the avenue bend too much on a curve, so the blocks stay near it.
  const rows: [number, number][] = [
    [-190, -118],
    [-118, -ROAD.half - ROAD.sidewalk],
    [ROAD.half + ROAD.sidewalk, 118],
    [118, 190],
    [190, 262],
    [262, 350],
  ]
  const cuts = [-70, ...layout.crossings, end]
  const blocks: string[] = []
  const parks: string[] = []
  for (let i = 0; i < cuts.length - 1; i++) {
    for (const [left, right] of rows) {
      const shape = band(layout, cuts[i]! + 6, cuts[i + 1]! - 6, left + 5, right - 5)
      const near = right <= 118 && left >= -118
      if (!near && random() > 0.8) parks.push(shape)
      else blocks.push(shape)
    }
  }
  return { blocks: blocks.join(''), parks: parks.join('') }
}

/** Everything that does not depend on where the customer is. */
function useBase(districts: CityDistrict[], missions: CityMission[]) {
  return useMemo(() => {
    const layout = layoutCity(districts, missions)
    const end = layout.length + 120
    const avenue = path(layout, -70, end)
    // Streets that run along the avenue, and the side streets.
    const along = ALONG.map((o) => path(layout, -70, end, o)).join('')
    // The beach follows the avenue; the sea fills everything past it.
    const first = layout.point(-80, SHORE)
    const last = layout.point(layout.length + 260, SHORE)
    const north = -layout.length - 1600
    const shore = `M${first.x.toFixed(1)},900L${path(layout, -80, layout.length + 260, SHORE).slice(1)}L${last.x.toFixed(1)},${north.toFixed(0)}`
    const sea = `${shore}L-2600,${north.toFixed(0)}L-2600,900Z`
    const shallow = path(layout, -80, layout.length + 260, SHORE - 8)
    const surf = path(layout, -80, layout.length + 260, SHORE - 26)
    const beach = band(layout, -80, layout.length + 260, SHORE - 1, SHORE + 16)
    const promenade = band(layout, -80, layout.length + 260, SHORE + 16, SHORE + 30)
    const sides = layout.crossings.map((c) => across(layout, c, -190, 900)).join('')
    const blocks = blockPaths(layout)
    const ground = cityBlocks(layout, end)
    const pins = missions.map((m) => layout.point(layout.missionAt[m.index]!, 0))
    const lit = districts.filter((d) => layout.spans[d.index]!.to > layout.spans[d.index]!.from)
    const tints = lit.map((d) => {
      const span = layout.spans[d.index]!
      return {
        key: `t${d.index}`,
        district: d,
        d: band(layout, span.from, span.to, SHORE + 16, 320),
        edge: ends(layout, span.from, SHORE + 16, 320),
      }
    })
    // The gate of each district: where its part of the avenue starts.
    const gates = lit.map((d) => {
      const span = layout.spans[d.index]!
      const own = missions.filter((m) => m.chapterIndex === d.index)
      const p = layout.point(span.from, 0)
      return { key: `g${d.index}`, district: d, x: p.x, z: p.z, done: own.filter((m) => m.state === 'done').length, total: own.length }
    })
    const finish = layout.point(layout.finishAt, 0)
    return { layout, avenue, along, shore, sea, shallow, surf, beach, promenade, sides, blocks, ground, pins, tints, gates, finish, end }
  }, [districts, missions])
}

type Base = ReturnType<typeof useBase>

/** Where the car is, and where it looks. */
function playerOf(layout: CityLayout, playerAt: number) {
  const here = parkingFor(layout, playerAt)
  const place = layout.point(here, ROAD.lane - 2)
  return { here, x: place.x, z: place.z, heading: (-layout.frame(here).angle * 180) / Math.PI }
}

/** The sea, the beach, the blocks and the streets: drawn once. */
const Ground = memo(function Ground({ base }: { base: Base }) {
  const id = useId().replace(/[^a-zA-Z0-9_-]/g, '')
  return (
    <>
      <defs>
        <linearGradient id={`${id}sea`} x1="1" x2="0" y1="0" y2="0">
          <stop offset="0" stopColor="#17506a" />
          <stop offset="0.07" stopColor="#0f3547" />
          <stop offset="1" stopColor="#091822" />
        </linearGradient>
        {base.tints.map(({ key, district }) => {
          const strength = district.state === 'locked' ? 0.45 : 1
          return (
            <linearGradient key={key} id={`${id}${key}`} x1="0" x2="1" y1="0" y2="0">
              <stop offset="0" stopColor={district.color} stopOpacity={0.03 * strength} />
              <stop offset="0.42" stopColor={district.color} stopOpacity={0.16 * strength} />
              <stop offset="1" stopColor={district.color} stopOpacity={0} />
            </linearGradient>
          )
        })}
        {/* The border of a district is strong at the avenue and fades out at both ends. */}
        {base.tints.map(({ key, district, edge }) => (
          <linearGradient key={key} id={`${id}${key}e`} gradientUnits="userSpaceOnUse" {...edge}>
            <stop offset="0" stopColor={district.color} stopOpacity={0} />
            <stop offset="0.16" stopColor={district.color} stopOpacity={0.4} />
            <stop offset="0.41" stopColor={district.color} stopOpacity={1} />
            <stop offset="0.7" stopColor={district.color} stopOpacity={0.45} />
            <stop offset="1" stopColor={district.color} stopOpacity={0} />
          </linearGradient>
        ))}
      </defs>
      <path d={base.sea} fill={`url(#${id}sea)`} />
      <path d={base.shallow} className="gps__shallow" />
      <path d={base.surf} className="gps__surf" />
      <path d={base.beach} className="gps__beach" />
      <path d={base.promenade} className="gps__park" />
      <path d={base.ground.blocks} className="gps__lot" />
      <path d={base.ground.parks} className="gps__park" />
      {base.tints.map(({ key, d }) => (
        <path key={key} d={d} fill={`url(#${id}${key})`} />
      ))}
      {/* Each building with its shadow, so the city has height. */}
      <g className="gps__shade">
        {base.blocks.map((b) => (
          <path key={b.key} d={b.d} transform={b.tall ? 'translate(5 7)' : 'translate(2.2 3)'} />
        ))}
      </g>
      <g className="gps__blocks">
        {base.blocks.map((b) => (
          <path key={b.key} d={b.d} className={b.tall ? 'is-tall' : undefined} />
        ))}
      </g>
      <path d={base.sides} className="gps__case" />
      <path d={base.along} className="gps__case gps__case--thin" />
      <path d={base.sides} className="gps__street" />
      <path d={base.along} className="gps__street gps__street--thin" />
      <path d={base.avenue} className="gps__avenue-case" />
      <path d={base.avenue} className="gps__avenue" />
      <path d={base.avenue} className="gps__avenue-line" />
      {base.tints.map(({ key, edge }) => (
        <path key={key} d={`M${edge.x1},${edge.y1}L${edge.x2},${edge.y2}`} stroke={`url(#${id}${key}e)`} className="gps__edge" />
      ))}
    </>
  )
})

/** The way so far, the way ahead (as far as the open missions go), and the locked rest. */
const Routes = memo(function Routes({ base, missions, playerAt }: { base: Base; missions: CityMission[]; playerAt: number }) {
  const { layout } = base
  const ways = useMemo(() => {
    const here = parkingFor(layout, playerAt)
    const locked = missions.find((m) => m.index > playerAt && m.state === 'locked')
    // The way ahead ends between the last open mission and the first locked one.
    const reach = locked ? layout.missionAt[locked.index]! - 26 : layout.finishAt
    return {
      past: here > -20 ? path(layout, -20, here) : '',
      ahead: reach > here ? path(layout, here, reach) : '',
      rest: reach < layout.finishAt ? path(layout, Math.max(here, reach), layout.finishAt) : '',
    }
  }, [layout, missions, playerAt])
  return (
    <g className="gps__routes">
      <path d={ways.rest} className="gps__rest" />
      <path d={ways.past} className="gps__past-case" />
      <path d={ways.past} className="gps__past" />
      <path d={ways.ahead} className="gps__glow gps__glow--wide" />
      <path d={ways.ahead} className="gps__glow" />
      <path d={ways.ahead} className="gps__ahead-case" />
      <path d={ways.ahead} className="gps__ahead" />
    </g>
  )
})

/** The markers of the small map: drawn in meters, inside the picture. */
const SmallPins = memo(function SmallPins({ base, missions, playerAt }: { base: Base; missions: CityMission[]; playerAt: number }) {
  const me = playerOf(base.layout, playerAt)
  const target = missions.find((m) => m.state === 'current')
  const goal = target ? base.pins[target.index]! : base.finish
  return (
    <g className="gps__small">
      {missions.map((m) =>
        m.state === 'current' ? null : (
          <circle key={m.id} cx={base.pins[m.index]!.x.toFixed(1)} cy={base.pins[m.index]!.z.toFixed(1)} r={5} className={`gps__pin is-${m.state}`} />
        ),
      )}
      <g transform={`translate(${base.finish.x.toFixed(1)} ${base.finish.z.toFixed(1)})`} className="gps__finish">
        <path d="M0-13 3.6-4.6 12.600-3.800 5.800 2.200 7.800 11 0 6.300-7.800 11-5.800 2.200-12.600-3.800-3.600-4.600z" />
      </g>
      <g transform={`translate(${goal.x.toFixed(1)} ${goal.z.toFixed(1)})`} className="gps__target">
        <circle r={8.5} />
        <circle r={3.2} className="gps__dot" />
      </g>
      <g transform={`translate(${me.x.toFixed(1)} ${me.z.toFixed(1)})`} className="gps__me">
        <circle r={11} className="gps__me-disc" />
        <path d="M0-8.5 6 6.5 0 3-6 6.5z" transform={`rotate(${me.heading.toFixed(1)})`} />
      </g>
    </g>
  )
})

/** The small map in the corner. */
export function MiniMap({ districts, missions, playerAt, onOpen }: Props & { onOpen: () => void }) {
  const base = useBase(districts, missions)
  const { layout } = base
  const here = layout.point(parkingFor(layout, playerAt), 0)
  const size = 240
  const left = here.x - size / 2
  const top = here.z - size * 0.7
  const me = playerOf(layout, playerAt)
  const target = missions.find((m) => m.state === 'current')
  const goal = target ? base.pins[target.index]! : base.finish
  // The pulses are HTML above the drawing: the browser animates them on its own, and the drawing is never painted
  // again.
  const pulse = (x: number, z: number) => ({ left: `${(((x - left) / size) * 100).toFixed(2)}%`, top: `${(((z - top) / size) * 100).toFixed(2)}%` })
  return (
    <button type="button" className="minimap" onClick={onOpen} aria-label="פתיחת המפה המלאה">
      <span className="minimap__view">
        <span className="minimap__plane">
          <svg viewBox={`${left.toFixed(1)} ${top.toFixed(1)} ${size} ${size}`} aria-hidden="true">
            <Ground base={base} />
            <Routes base={base} missions={missions} playerAt={playerAt} />
            <SmallPins base={base} missions={missions} playerAt={playerAt} />
          </svg>
          <i className="minimap__pulse minimap__pulse--goal" style={pulse(goal.x, goal.z)} />
          <i className="minimap__pulse minimap__pulse--me" style={pulse(me.x, me.z)} />
        </span>
      </span>
      <span className="minimap__open">
        <Icon name="map" size={14} /> מפה
      </span>
    </button>
  )
}

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v))
const MIN_SCALE = 0.22
const MAX_SCALE = 2.6

/**
 * The ground is drawn this many times larger than the map, around its middle. A drag or a flight then only moves (and
 * scales) the picture that is already drawn; the browser draws the ground again when the view stops.
 */
const OVER = 2
/** In a move, the picture may grow up to this much before it is drawn again (it gets soft). */
const SOFT = 1.8

const viewBoxOf = (v: Camera, b: Box) => {
  const w = b.w * v.scale * OVER
  const h = b.h * v.scale * OVER
  return `${(v.x - w / 2).toFixed(2)} ${(v.z - h / 2).toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)}`
}

/** Zoom by a factor and keep the point under (px, py) in place; px and py are pixels from the center. */
const zoomAt = (v: Camera, factor: number, px: number, py: number): Camera => {
  const scale = clamp(v.scale * factor, MIN_SCALE, MAX_SCALE)
  return { x: v.x + px * (v.scale - scale), z: v.z + py * (v.scale - scale), scale }
}

/** A marker's place on the map, for the CSS of the layer. */
const at = (x: number, z: number, more?: Record<string, string>) => ({ '--x': x.toFixed(1), '--z': z.toFixed(1), ...more }) as CSSProperties

/** The class and the place of a name; without a place the name is hidden. */
const placeOf = (place: Place | undefined) =>
  place
    ? { className: ` is-${place.side}`, style: { '--gap': `${place.gap}px`, '--dy': `${place.dy}px` } as CSSProperties }
    : { className: ' is-hidden', style: undefined }

/** A district name away from its gate (far away): a straight line leads to it. The names keep the order of the route,
 * so two lines never cross. */
function Lead({ place }: { place: Place | undefined }) {
  if (!place?.line) return null
  const s = place.side === 'l' ? -1 : 1
  return (
    <svg className="gpsx__lead" aria-hidden="true">
      <path d={`M${s * 7},0L${s * (place.gap - 7)},${place.dy}H${s * place.gap}`} />
    </svg>
  )
}

const CHECK = <path d="M5 12.5l4.2 4.2L19 7" />
const LOCK = (
  <>
    <rect x="5.5" y="10.5" width="13" height="9.5" rx="2" />
    <path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5" />
  </>
)

type LayerProps = {
  base: Base
  missions: CityMission[]
  player: ReturnType<typeof playerOf>
  nextId: string | undefined
  focus: string | null
  placement: Map<string, Place>
  onPick: (m: CityMission) => void
}

/** After a drag most names keep their places: then the layer with all the markers does not render again. */
const sameLayer = (a: LayerProps, b: LayerProps) =>
  a.base === b.base &&
  a.missions === b.missions &&
  a.player === b.player &&
  a.nextId === b.nextId &&
  a.focus === b.focus &&
  a.onPick === b.onPick &&
  samePlaces(a.placement, b.placement)

/** The markers and the names above the ground. Each one keeps its place in meters; the layer moves them. */
const Layer = memo(function Layer({ base, missions, player, nextId, focus, placement, onPick }: LayerProps) {
  return (
    <>
      {base.gates.map(({ key, district, x, z, done, total }) => (
        <div key={key} className={`gpsx__at gpsx__gate is-${district.state}`} style={at(x, z, { '--c': district.color })}>
          <Lead place={placement.get(key)} />
          <span className={`gpsx__label gpsx__label--gate${placeOf(placement.get(key)).className}`} style={placeOf(placement.get(key)).style} data-label={key}>
            <b>שלב {district.index + 1}</b>
            <span className="gpsx__text">{district.title}</span>
            {district.state === 'completed' || (total > 0 && done === total) ? (
              <svg viewBox="0 0 24 24" className="gpsx__icon gpsx__icon--done" aria-hidden="true">
                {CHECK}
              </svg>
            ) : district.state === 'locked' ? (
              <svg viewBox="0 0 24 24" className="gpsx__icon" aria-hidden="true">
                {LOCK}
              </svg>
            ) : (
              <small>
                {done}/{total}
              </small>
            )}
          </span>
        </div>
      ))}
      {missions.map((m) => {
        const current = m.state === 'current'
        const next = m.id === nextId
        return (
          <button
            key={m.id}
            type="button"
            tabIndex={-1}
            className={`gpsx__at gpsx__m is-${m.state}${m.id === focus ? ' is-focus' : ''}${next ? ' is-next' : ''}`}
            style={at(base.pins[m.index]!.x, base.pins[m.index]!.z)}
            onClick={() => onPick(m)}
            aria-disabled={m.state === 'locked' || undefined}
            title={m.state === 'locked' ? `${m.title} · נפתח בהמשך` : m.title}
          >
            {current ? (
              <span className="gpsx__pin">
                <svg viewBox="0 0 32 42" aria-hidden="true">
                  <path d="M16 41C16 41 3 26.5 3 15.5a13 13 0 0 1 26 0C29 26.5 16 41 16 41Z" />
                </svg>
                <b>{m.badge}</b>
              </span>
            ) : (
              <span className="gpsx__dot">
                {m.state === 'done' ? (
                  <svg viewBox="0 0 24 24" aria-hidden="true">
                    {CHECK}
                  </svg>
                ) : m.state === 'locked' ? (
                  <svg viewBox="0 0 24 24" aria-hidden="true">
                    {LOCK}
                  </svg>
                ) : (
                  <b>{m.badge}</b>
                )}
              </span>
            )}
            <span className={`gpsx__label${placeOf(placement.get(m.id)).className}`} style={placeOf(placement.get(m.id)).style} data-label={m.id}>
              {current && <em>עכשיו</em>}
              {next && !current && <em>הבאה</em>}
              <span className="gpsx__text">{m.title}</span>
            </span>
          </button>
        )
      })}
      <div className="gpsx__at gpsx__finish" style={at(base.finish.x, base.finish.z)}>
        <span className="gpsx__flag">
          <Icon name="flag" size={14} />
        </span>
        <span className={`gpsx__label gpsx__label--finish${placeOf(placement.get('finish')).className}`} style={placeOf(placement.get('finish')).style} data-label="finish">
          <span className="gpsx__text">סוף המסלול</span>
        </span>
      </div>
      <div className="gpsx__at gpsx__me" style={at(player.x, player.z, { '--a': `${player.heading.toFixed(1)}deg` })}>
        <span className="gpsx__me-pulse" />
        <span className="gpsx__me-disc">
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M12 3.5l6.5 16-6.5-3.6-6.5 3.6z" />
          </svg>
        </span>
      </div>
    </>
  )
}, sameLayer)

/** The moves up and down that a district name may take far away (px): close ones first. */
const SHIFTS = Array.from({ length: 8 }, (_, i) => [-(i + 1) * 14, (i + 1) * 14]).flat()

type FullMapProps = {
  /** The one thing to do now, and the way to it. */
  focusTitle: string
  onGo: () => void
  onSelect: (m: CityMission) => void
  /** Without it the map stands in for the street, and stays. */
  onClose?: () => void
}

type RouteListProps = Pick<Props, 'districts' | 'missions'> &
  Pick<FullMapProps, 'focusTitle' | 'onGo' | 'onSelect' | 'onClose'> & {
    focus: string | null
    onChoose: (m: CityMission) => void
  }

/** The list beside the map: every district and its missions. It renders again only when the route or the focus changes. */
const RouteList = memo(function RouteList({ districts, missions, focus, focusTitle, onGo, onSelect, onClose, onChoose }: RouteListProps) {
  const doneCount = missions.filter((m) => m.state === 'done').length
  return (
    <aside className="fullmap__list">
      <header>
        <div>
          <h2>המסלול שלי</h2>
          <p>
            {doneCount} מתוך {missions.length} משימות
          </p>
        </div>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="סגירת המפה">
          <Icon name="x" size={20} />
        </button>
      </header>
      <button type="button" className="fullmap__now" onClick={onGo}>
        <Icon name="target" size={20} />
        <span>
          <small>היעד עכשיו</small>
          <strong>{focusTitle}</strong>
        </span>
        <Icon name="chevronRight" size={17} />
      </button>
      <ol>
        {districts.map((d) => {
          const own = missions.filter((m) => m.chapterIndex === d.index)
          if (own.length === 0) return null
          return (
            <li key={d.id} style={{ '--c': d.color } as CSSProperties} className={`is-${d.state}`}>
              <h3>
                <i /> {d.title}
                <small>
                  {own.filter((m) => m.state === 'done').length}/{own.length}
                </small>
              </h3>
              <ul>
                {own.map((m) => {
                  const locked = m.state === 'locked'
                  return (
                    <li key={m.id} className={`is-${m.state}${focus === m.id ? ' is-focus' : ''}`}>
                      {/* One press opens the lesson. A locked one cannot open: the press shows where it is. */}
                      <button
                        type="button"
                        className="fullmap__row"
                        onClick={() => (locked ? onChoose(m) : onSelect(m))}
                        aria-current={m.state === 'current' ? 'step' : undefined}
                        title={locked ? 'נפתח בהמשך' : undefined}
                      >
                        <span>{m.state === 'done' ? <Icon name="check" size={12} /> : locked ? <Icon name="lock" size={11} /> : m.badge}</span>
                        <b>{m.title}</b>
                        {!locked && <Icon name="chevronRight" size={15} />}
                      </button>
                      <button type="button" className="fullmap__spot" onClick={() => onChoose(m)} aria-label={`הצגה במפה: ${m.title}`} title="הצגה במפה">
                        <Icon name="map" size={15} />
                      </button>
                    </li>
                  )
                })}
              </ul>
            </li>
          )
        })}
      </ol>
    </aside>
  )
})

type Gesture = { moved: boolean; points: Map<number, { x: number; y: number }> }

/** The full map: the whole route, the districts, and a list that leads to every mission. */
export function FullMap({ districts, missions, playerAt, focusTitle, onGo, onSelect, onClose }: Props & FullMapProps) {
  const base = useBase(districts, missions)
  const { layout } = base
  const frame = useRef<HTMLDivElement>(null)
  const svg = useRef<SVGSVGElement>(null)
  const layer = useRef<HTMLDivElement>(null)
  const [box, setBox] = useState<Box>({ w: 800, h: 700 })
  const [reduced] = useState(prefersReducedMotion)
  const player = useMemo(() => playerOf(layout, playerAt), [layout, playerAt])
  const home = useMemo<Camera>(() => {
    const here = layout.point(player.here, 0)
    return { x: here.x, z: here.z - 60, scale: 0.62 }
  }, [layout, player.here])
  // React keeps the view of the last stop; `live` is the view on the screen, also in the middle of a drag.
  const [view, setView] = useState<Camera>(home)
  const live = useRef<Camera>(home)
  // The view the ground was last drawn for, and the view the markers were last placed for. A drag moves both as they
  // are.
  const drawn = useRef<Camera>(home)
  const placed = useRef<Camera>(home)
  const boxNow = useRef<Box>(box)
  const pending = useRef(0)
  const settle = useRef(0)
  const flight = useRef(0)
  const gesture = useRef<Gesture>({ moved: false, points: new Map() })
  /** A mission chosen in the list: the map flies to it and shows its name first. */
  const [focus, setFocus] = useState<string | null>(null)
  const [sizes, setSizes] = useState<Map<string, Size>>(() => new Map())

  const limit = useCallback(
    (v: Camera): Camera => ({ scale: clamp(v.scale, MIN_SCALE, MAX_SCALE), x: clamp(v.x, -260, 300), z: clamp(v.z, -layout.length - 120, 60) }),
    [layout.length],
  )
  /**
   * Put a view on the screen: the ground and the layer together. In a move (not `sharp`) the ground is the picture of
   * the last drawing, moved and scaled on the screen; it is drawn again when it no longer covers the map.
   */
  const apply = useCallback((cam: Camera, sharp = false) => {
    const ground = svg.current
    if (ground) {
      const b = boxNow.current
      const d = drawn.current
      const k = d.scale / cam.scale
      const tx = (d.x - cam.x) / cam.scale
      const ty = (d.z - cam.z) / cam.scale
      const half = (k * OVER) / 2
      const covers = Math.abs(tx) + b.w / 2 <= half * b.w && Math.abs(ty) + b.h / 2 <= half * b.h
      if (sharp || !covers || k > SOFT) {
        ground.setAttribute('viewBox', viewBoxOf(cam, b))
        ground.style.transform = ''
        drawn.current = cam
      } else ground.style.transform = `translate3d(${tx.toFixed(1)}px, ${ty.toFixed(1)}px, 0) scale(${k.toFixed(4)})`
    }
    const el = layer.current
    if (!el) return
    const p = placed.current
    if (sharp || p.scale !== cam.scale) {
      // A zoom moves every marker on its own.
      el.style.setProperty('--cx', cam.x.toFixed(2))
      el.style.setProperty('--cz', cam.z.toFixed(2))
      el.style.setProperty('--s', cam.scale.toFixed(4))
      el.style.transform = ''
      el.classList.toggle('is-far', cam.scale > FAR)
      placed.current = cam
    } else el.style.transform = `translate3d(${((p.x - cam.x) / cam.scale).toFixed(1)}px, ${((p.z - cam.z) / cam.scale).toFixed(1)}px, 0)`
  }, [])
  /** Show a view now (once per frame), without a render. */
  const draw = useCallback(
    (next: Camera) => {
      live.current = limit(next)
      if (pending.current) return
      pending.current = requestAnimationFrame(() => {
        pending.current = 0
        apply(live.current)
      })
    },
    [limit, apply],
  )
  /** Keep a view: the end of a drag or of a flight. */
  const commit = useCallback(
    (next: Camera) => {
      cancelAnimationFrame(flight.current)
      flight.current = 0
      live.current = limit(next)
      setView(live.current)
    },
    [limit],
  )
  /** Move smoothly to a view; the zoom changes at an even pace. */
  const fly = useCallback(
    (to: Camera) => {
      cancelAnimationFrame(flight.current)
      const from = live.current
      const end = limit(to)
      const distance = Math.hypot(end.x - from.x, end.z - from.z) / from.scale + Math.abs(Math.log(end.scale / from.scale)) * 240
      if (reduced || distance < 2) {
        commit(end)
        return
      }
      const ms = clamp(240 + distance * 0.4, 280, 620)
      const start = performance.now()
      const step = (now: number) => {
        const t = Math.min(1, (now - start) / ms)
        const e = 1 - (1 - t) ** 3
        live.current = {
          x: from.x + (end.x - from.x) * e,
          z: from.z + (end.z - from.z) * e,
          scale: from.scale * (end.scale / from.scale) ** e,
        }
        apply(live.current)
        if (t < 1) flight.current = requestAnimationFrame(step)
        else commit(end)
      }
      flight.current = requestAnimationFrame(step)
    },
    [apply, commit, limit, reduced],
  )

  // At rest, the ground is drawn sharp for the view. After a pan at the same zoom, the moved picture is already
  // sharp: drawing it again only costs time (a slow phone feels it when the finger lifts).
  const sharpFor = useRef<Box | null>(null)
  useLayoutEffect(() => {
    const cam = live.current
    const sharp = sharpFor.current !== box || cam.scale !== drawn.current.scale || cam.scale !== placed.current.scale
    sharpFor.current = box
    apply(cam, sharp)
  }, [view, box, apply])

  useEffect(() => {
    const el = frame.current
    if (!el) return
    const read = () => {
      boxNow.current = { w: el.clientWidth, h: el.clientHeight }
      setBox(boxNow.current)
      setView(live.current)
    }
    read()
    const observer = new ResizeObserver(read)
    observer.observe(el)
    const wheel = (e: WheelEvent) => {
      e.preventDefault()
      cancelAnimationFrame(flight.current)
      flight.current = 0
      const r = el.getBoundingClientRect()
      draw(zoomAt(live.current, Math.exp(e.deltaY * 0.0012), e.clientX - r.left - r.width / 2, e.clientY - r.top - r.height / 2))
      window.clearTimeout(settle.current)
      settle.current = window.setTimeout(() => setView(live.current), 180)
    }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => {
      observer.disconnect()
      el.removeEventListener('wheel', wheel)
      window.clearTimeout(settle.current)
      cancelAnimationFrame(pending.current)
      cancelAnimationFrame(flight.current)
    }
  }, [draw])

  // The keyboard: Escape closes; + and - zoom; the arrows move the map.
  useEffect(() => {
    if (!onClose) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose()
        return
      }
      const target = e.target as HTMLElement | null
      if (e.altKey || e.ctrlKey || e.metaKey || target?.closest('input, textarea, select, [contenteditable], .fullmap__list')) return
      const v = live.current
      const step = 140 * v.scale
      const moves: Record<string, Camera> = {
        '+': zoomAt(v, 1 / 1.5, 0, 0),
        '=': zoomAt(v, 1 / 1.5, 0, 0),
        '-': zoomAt(v, 1.5, 0, 0),
        ArrowUp: { ...v, z: v.z - step },
        ArrowDown: { ...v, z: v.z + step },
        ArrowLeft: { ...v, x: v.x - step },
        ArrowRight: { ...v, x: v.x + step },
      }
      const next = moves[e.key]
      if (!next) return
      e.preventDefault()
      fly(next)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose, fly])

  // The size of every name, for the places; again when the font arrives and when the map changes size.
  useLayoutEffect(() => {
    const el = layer.current
    if (!el) return
    // A name is never wider than the room beside a marker in the middle of the map.
    el.style.setProperty('--room', `${Math.max(120, Math.floor(box.w / 2 - 34))}px`)
    let alive = true
    const measure = () => {
      if (!alive) return
      const next = new Map<string, Size>()
      for (const n of el.querySelectorAll<HTMLElement>('[data-label]')) next.set(n.dataset.label!, { w: n.offsetWidth, h: n.offsetHeight })
      setSizes(next)
    }
    measure()
    void document.fonts?.ready.then(measure)
    return () => {
      alive = false
    }
  }, [missions, districts, box.w])

  const nextId = useMemo(() => missions.find((m) => m.index > playerAt && m.state !== 'done')?.id, [missions, playerAt])
  const compact = box.w < 600
  const away = Math.hypot(view.x - home.x, view.z - home.z) / view.scale > Math.min(box.w, box.h) * 0.3 || Math.abs(Math.log(view.scale / home.scale)) > 0.85

  // The places of the names, for the view at rest.
  const placement = useMemo(() => {
    if (sizes.size === 0) return new Map<string, Place>()
    const s = view.scale
    const far = s > FAR
    const screen = (x: number, z: number) => ({ x: (x - view.x) / s, y: (z - view.z) / s })
    const blocked: Rect[] = []
    const items: LabelItem[] = []
    const r = far ? 7 : 12
    for (const m of missions) {
      const p = screen(base.pins[m.index]!.x, base.pins[m.index]!.z)
      const current = m.state === 'current'
      blocked.push(current ? { x0: p.x - 16, y0: p.y - 44, x1: p.x + 16, y1: p.y + 3 } : { x0: p.x - r, y0: p.y - r, x1: p.x + r, y1: p.y + r })
      const size = sizes.get(m.id)
      const next = m.id === nextId
      if (!size || (far && !current && !next && m.id !== focus)) continue
      items.push({
        key: m.id,
        x: p.x,
        y: current ? p.y - 27 : p.y,
        ...size,
        // Far away the markers stand close: a name keeps clear of the pin and the car beside its own small dot.
        gap: current ? 19 : far ? 20 : r + 7,
        sides: ['r', 'l'],
        // Far away the next mission comes before the districts: a district name can move up or down, a mission name
        // cannot.
        priority: current ? 0 : m.id === focus ? 1 : next ? (far ? 1.5 : 3) : 10 + Math.abs(m.index - playerAt),
      })
    }
    const me = screen(player.x, player.z)
    blocked.push({ x0: me.x - 17, y0: me.y - 17, x1: me.x + 17, y1: me.y + 17 })
    const end = screen(base.finish.x, base.finish.z)
    blocked.push({ x0: end.x - 15, y0: end.y - 15, x1: end.x + 15, y1: end.y + 15 })
    const finish = sizes.get('finish')
    if (finish) items.push({ key: 'finish', x: end.x, y: end.y, ...finish, gap: 21, sides: ['r', 'l'], priority: 40 })
    // Far away the districts are short: their names stand in a column beside the route, in the order of the route,
    // and move up or down with a line to their gate. The column is straight, and clear of the route where it bends.
    const seen = far ? base.pins.map((q) => screen(q.x, q.z)).filter((q) => Math.abs(q.y) < box.h / 2) : []
    const west = Math.min(...seen.map((q) => q.x))
    const east = Math.max(...seen.map((q) => q.x))
    base.gates.forEach((g, i) => {
      const p = screen(g.x, g.z)
      blocked.push({ x0: p.x - 7, y0: p.y - 7, x1: p.x + 7, y1: p.y + 7 })
      const size = sizes.get(g.key)
      if (!size) return
      items.push({
        key: g.key,
        x: p.x,
        y: p.y,
        ...size,
        gap: seen.length ? { l: 22 + Math.round(Math.max(0, p.x - west)), r: 22 + Math.round(Math.max(0, east - p.x)) } : 22,
        sides: ['l', 'r'],
        priority: 2 + g.district.index * 0.01,
        shifts: far ? SHIFTS : undefined,
        after: far ? base.gates.slice(0, i).map((o) => o.key) : undefined,
        lead: 22,
      })
    })
    // The buttons in the corner of the map.
    const inset = compact ? 12 : 24
    blocked.push({ x0: -box.w / 2, y0: box.h / 2 - inset - 152, x1: -box.w / 2 + inset + (away ? 150 : 48), y1: box.h / 2 })
    return placeLabels(items, blocked, box)
  }, [sizes, view, missions, base, nextId, focus, playerAt, player, box, compact, away])

  const pick = useCallback(
    (m: CityMission) => {
      if (!gesture.current.moved && m.state !== 'locked') onSelect(m)
    },
    [onSelect],
  )

  const down = (e: PointerEvent) => {
    const g = gesture.current
    if (g.points.size === 0) g.moved = false
    g.points.set(e.pointerId, { x: e.clientX, y: e.clientY })
    if (flight.current) {
      // A finger stops a flight where it is.
      cancelAnimationFrame(flight.current)
      flight.current = 0
    }
  }
  const move = (e: PointerEvent) => {
    const g = gesture.current
    const before = g.points.get(e.pointerId)
    if (!before) return
    const now = { x: e.clientX, y: e.clientY }
    g.points.set(e.pointerId, now)
    const v = live.current
    if (g.points.size === 1) {
      const dx = now.x - before.x
      const dy = now.y - before.y
      if (!g.moved && Math.abs(dx) + Math.abs(dy) <= 3) {
        // Not a drag yet: a click on a marker stays a click.
        g.points.set(e.pointerId, before)
        return
      }
      if (!g.moved) {
        g.moved = true
        // From here the canvas follows the finger, also outside it.
        frame.current?.setPointerCapture(e.pointerId)
        frame.current?.classList.add('is-dragging')
      }
      draw({ ...v, x: v.x - dx * v.scale, z: v.z - dy * v.scale })
      return
    }
    // Two fingers: pinch to zoom, and move with the middle point.
    const other = [...g.points].find(([id]) => id !== e.pointerId)?.[1]
    const el = frame.current
    if (!other || !el) return
    g.moved = true
    el.classList.add('is-dragging')
    const r = el.getBoundingClientRect()
    const gap = (a: { x: number; y: number }) => Math.hypot(a.x - other.x, a.y - other.y) || 1
    const mid = (a: { x: number; y: number }) => ({ x: (a.x + other.x) / 2 - r.left - r.width / 2, y: (a.y + other.y) / 2 - r.top - r.height / 2 })
    const m0 = mid(before)
    const m1 = mid(now)
    const zoomed = zoomAt(v, gap(before) / gap(now), m1.x, m1.y)
    draw({ ...zoomed, x: zoomed.x - (m1.x - m0.x) * zoomed.scale, z: zoomed.z - (m1.y - m0.y) * zoomed.scale })
  }
  const up = (e: PointerEvent) => {
    const g = gesture.current
    g.points.delete(e.pointerId)
    if (g.points.size > 0) return
    frame.current?.classList.remove('is-dragging')
    // The next press starts a new gesture; until then a click still sees the drag. A flight stopped by the finger
    // also ends here.
    if (g.moved || !flight.current) setView(live.current)
  }

  /** From the list: show a mission on the map, with its name first. */
  const choose = useCallback(
    (m: CityMission) => {
      setFocus(m.id)
      const p = base.pins[m.index]!
      fly({ x: p.x, z: p.z, scale: Math.min(live.current.scale, 0.5) })
    },
    [base, fly],
  )
  const zoom = (factor: number) => fly(zoomAt(live.current, factor, 0, 0))

  return (
    <div className={`fullmap${onClose ? '' : ' fullmap--base'}`} role={onClose ? 'dialog' : undefined} aria-modal={onClose ? true : undefined} aria-label="מפת המסלול">
      <div ref={frame} className="fullmap__canvas" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
        <svg ref={svg} aria-hidden="true">
          <Ground base={base} />
          <Routes base={base} missions={missions} playerAt={playerAt} />
        </svg>
        <div ref={layer} className="gpsx" aria-hidden="true">
          <Layer base={base} missions={missions} player={player} nextId={nextId} focus={focus} placement={placement} onPick={pick} />
        </div>
        <div className="fullmap__tools" onPointerDown={(e) => e.stopPropagation()}>
          <div className="fullmap__zoom">
            <button type="button" onClick={() => zoom(1 / 1.5)} aria-label="הגדלה">
              <Icon name="plus" size={18} />
            </button>
            <button type="button" onClick={() => zoom(1.5)} aria-label="הקטנה">
              <svg viewBox="0 0 24 24" width={18} height={18} aria-hidden="true">
                <path d="M5 12h14" />
              </svg>
            </button>
          </div>
          <button type="button" className={`fullmap__locate${away ? ' is-away' : ''}`} onClick={() => fly(home)} aria-label="חזרה למיקום שלי">
            <svg viewBox="0 0 24 24" width={19} height={19} aria-hidden="true">
              <path d="M12 3.5l6.5 16-6.5-3.6-6.5 3.6z" />
            </svg>
            <span>חזרה אליי</span>
          </button>
        </div>
      </div>

      <RouteList
        districts={districts}
        missions={missions}
        focus={focus}
        focusTitle={focusTitle}
        onGo={onGo}
        onClose={onClose}
        onChoose={choose}
        onSelect={onSelect}
      />
    </div>
  )
}
