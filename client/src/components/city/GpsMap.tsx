import { memo, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent } from 'react'
import { Icon } from '../Icon'
import { planBuildings } from './buildings'
import { layoutCity, parkingFor, ROAD, type CityLayout } from './layout'
import type { CityDistrict, CityMission } from './types'

// The navigation map: the same city from above. A small map in the corner shows where the customer is and the way to
// the current mission; the large one shows the whole route, all districts and every mission. Up is forward.
// The map stays light: the buildings are a few long paths (not an element each), the parts that do not move never
// render again, and a drag moves the view straight on the screen, once per frame, without React.

/** The center of the view and the zoom (meters per pixel). */
type Camera = { x: number; z: number; scale: number }
type Box = { w: number; h: number }

type Props = {
  districts: CityDistrict[]
  missions: CityMission[]
  playerAt: number
}

/** How far the beach is from the avenue, to its left (meters). */
const SHORE = -236

const path = (layout: CityLayout, from: number, to: number, offset = 0) => {
  const points: string[] = []
  const steps = Math.max(2, Math.ceil((to - from) / 8))
  for (let i = 0; i <= steps; i++) {
    const p = layout.point(from + ((to - from) * i) / steps, offset)
    points.push(`${p.x.toFixed(1)},${p.z.toFixed(1)}`)
  }
  return `M${points.join('L')}`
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

/** Everything that does not depend on where the customer is. */
function useBase(districts: CityDistrict[], missions: CityMission[]) {
  return useMemo(() => {
    const layout = layoutCity(districts, missions)
    const end = layout.length + 120
    const avenue = path(layout, -70, end)
    // Streets that run along the avenue, and the side streets.
    const along = [-190, -118, 118, 190, 262, 350, 450, 560].map((o) => path(layout, -70, end, o)).join('')
    // The beach follows the avenue; the sea fills everything past it.
    const first = layout.point(-80, SHORE)
    const last = layout.point(layout.length + 260, SHORE)
    const north = -layout.length - 1600
    const shore = `M${first.x.toFixed(1)},900L${path(layout, -80, layout.length + 260, SHORE).slice(1)}L${last.x.toFixed(1)},${north.toFixed(0)}`
    const sea = `${shore}L-2600,${north.toFixed(0)}L-2600,900Z`
    const sides = layout.crossings.map((c) => {
      const f = layout.frame(c)
      const a = f.position.clone().addScaledVector(f.right, -190)
      const b = f.position.clone().addScaledVector(f.right, 900)
      return `M${a.x.toFixed(1)},${a.z.toFixed(1)}L${b.x.toFixed(1)},${b.z.toFixed(1)}`
    }).join('')
    const blocks = blockPaths(layout)
    const pins = missions.map((m) => layout.point(layout.missionAt[m.index]!, 0))
    const names = districts
      .filter((d) => layout.spans[d.index]!.to > layout.spans[d.index]!.from)
      .map((d) => {
        const span = layout.spans[d.index]!
        const p = layout.point((span.from + span.to) / 2, 30)
        return { district: d, x: p.x, z: p.z }
      })
    return { layout, avenue, along, shore, sea, sides, blocks, pins, names, end }
  }, [districts, missions])
}

type Base = ReturnType<typeof useBase>

/** The sea, the buildings and the streets: drawn once. */
const Ground = memo(function Ground({ base }: { base: Base }) {
  return (
    <>
      <path d={base.sea} className="gps__sea" />
      <path d={base.shore} className="gps__beach" />
      <g className="gps__blocks">
        {base.blocks.map((b) => (
          <path key={b.key} d={b.d} className={b.tall ? 'is-tall' : undefined} />
        ))}
      </g>
      <path d={base.sides} className="gps__street" />
      <path d={base.along} className="gps__street gps__street--thin" />
      <path d={base.avenue} className="gps__avenue" />
    </>
  )
})

type ShapesProps = { base: Base; missions: CityMission[]; playerAt: number; detail: 'small' | 'large'; onSelect?: (m: CityMission) => void }

const MapShapes = memo(function MapShapes({ base, missions, playerAt, detail, onSelect }: ShapesProps) {
  const { layout } = base
  const here = parkingFor(layout, playerAt)
  const target = layout.missionAt[playerAt] ?? layout.finishAt
  const large = detail === 'large'
  const ways = useMemo(
    () => ({ past: path(layout, -20, here), route: path(layout, here, target), future: path(layout, target, layout.finishAt) }),
    [layout, here, target],
  )
  const car = layout.frame(here)
  const place = layout.point(here, ROAD.lane - 2)
  const finish = layout.point(layout.finishAt, 0)
  const goal = layout.point(target, 0)
  return (
    <>
      <Ground base={base} />
      {/* The way so far, and the way to the mission. */}
      <path d={ways.past} className="gps__past" />
      <path d={ways.route} className="gps__route" />
      <path d={ways.future} className="gps__future" />
      {missions.map((m) => {
        const p = base.pins[m.index]!
        const current = m.state === 'current'
        const r = current ? 0 : m.state === 'done' ? 6 : 5
        return (
          <g
            key={m.id}
            className={`gps__pin gps__pin--${m.state}`}
            transform={`translate(${p.x.toFixed(1)} ${p.z.toFixed(1)})`}
            onClick={onSelect && m.state !== 'locked' ? () => onSelect(m) : undefined}
          >
            {large && !current && <circle r={16} className="gps__hit" />}
            {!current && <circle r={large ? r + 2 : r} />}
            {large && !current && (
              <text y={3} textAnchor="middle">
                {m.state === 'done' ? '✓' : m.badge}
              </text>
            )}
          </g>
        )
      })}
      <g transform={`translate(${finish.x.toFixed(1)} ${finish.z.toFixed(1)})`} className="gps__finish">
        <path d="M0-13 3.6-4.6 12.600-3.800 5.800 2.200 7.800 11 0 6.300-7.800 11-5.800 2.200-12.600-3.800-3.600-4.600z" />
      </g>
      {/* The current mission. */}
      <g transform={`translate(${goal.x.toFixed(1)} ${goal.z.toFixed(1)})`} className="gps__target">
        <circle r={22} className="gps__pulse" />
        <circle r={9} />
        <circle r={3.5} className="gps__dot" />
      </g>
      {/* The player. */}
      <g transform={`translate(${place.x.toFixed(1)} ${place.z.toFixed(1)}) rotate(${((-car.angle * 180) / Math.PI).toFixed(1)})`} className="gps__player">
        <path d="M0-11 8 9 0 4.500-8 9z" />
      </g>
    </>
  )
})

const Names = memo(function Names({ base }: { base: Base }) {
  return (
    <>
      {base.names.map(({ district, x, z }) => (
        <g key={district.id} className={`gps__name gps__name--${district.state}`} transform={`translate(${x.toFixed(1)} ${z.toFixed(1)})`} style={{ '--c': district.color } as CSSProperties}>
          <text textAnchor="end" className="gps__name-small" y={-13}>
            שלב {district.index + 1}
          </text>
          <text textAnchor="end">{district.title}</text>
        </g>
      ))}
    </>
  )
})

/** The small map in the corner. */
export function MiniMap({ districts, missions, playerAt, onOpen }: Props & { onOpen: () => void }) {
  const base = useBase(districts, missions)
  const { layout } = base
  const here = layout.point(parkingFor(layout, playerAt), 0)
  const size = 250
  return (
    <button type="button" className="minimap" onClick={onOpen} aria-label="פתיחת המפה המלאה">
      <svg viewBox={`${here.x - size / 2} ${here.z - size * 0.66} ${size} ${size}`} aria-hidden="true">
        <MapShapes base={base} missions={missions} playerAt={playerAt} detail="small" />
      </svg>
      <span className="minimap__open">
        <Icon name="map" size={15} /> מפה
      </span>
    </button>
  )
}

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v))
const MIN_SCALE = 0.22
const MAX_SCALE = 2.6

const viewBoxOf = (v: Camera, b: Box) => {
  const w = b.w * v.scale
  const h = b.h * v.scale
  return `${(v.x - w / 2).toFixed(2)} ${(v.z - h / 2).toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)}`
}

/** Zoom by a factor and keep the point under (px, py) in place; px and py are pixels from the center. */
const zoomAt = (v: Camera, factor: number, px: number, py: number): Camera => {
  const scale = clamp(v.scale * factor, MIN_SCALE, MAX_SCALE)
  return { x: v.x + px * (v.scale - scale), z: v.z + py * (v.scale - scale), scale }
}

type FullMapProps = {
  /** The one thing to do now, and the way to it. */
  focusTitle: string
  onGo: () => void
  onSelect: (m: CityMission) => void
  /** Without it the map stands in for the street, and stays. */
  onClose?: () => void
}

type Gesture = { moved: boolean; points: Map<number, { x: number; y: number }> }

/** The full map: the whole route, the districts, and a list that leads to every mission. */
export function FullMap({ districts, missions, playerAt, focusTitle, onGo, onSelect, onClose }: Props & FullMapProps) {
  const base = useBase(districts, missions)
  const { layout } = base
  const frame = useRef<HTMLDivElement>(null)
  const svg = useRef<SVGSVGElement>(null)
  const [box, setBox] = useState<Box>({ w: 800, h: 700 })
  const home = useMemo<Camera>(() => {
    const here = layout.point(parkingFor(layout, playerAt), 0)
    return { x: here.x, z: here.z - 60, scale: 0.62 }
  }, [layout, playerAt])
  // React keeps the view of the last stop; `live` is the view on the screen, also in the middle of a drag.
  const [view, setView] = useState<Camera>(home)
  const live = useRef<Camera>(home)
  const boxNow = useRef<Box>(box)
  const pending = useRef(0)
  const settle = useRef(0)
  const gesture = useRef<Gesture>({ moved: false, points: new Map() })

  const limit = useCallback(
    (v: Camera): Camera => ({ scale: v.scale, x: clamp(v.x, -260, 300), z: clamp(v.z, -layout.length - 120, 60) }),
    [layout.length],
  )
  /** Show a view now (once per frame), without a render. */
  const draw = useCallback(
    (next: Camera) => {
      live.current = limit(next)
      if (pending.current) return
      pending.current = requestAnimationFrame(() => {
        pending.current = 0
        svg.current?.setAttribute('viewBox', viewBoxOf(live.current, boxNow.current))
      })
    },
    [limit],
  )
  /** Keep a view: buttons, the end of a drag. */
  const commit = useCallback(
    (next: Camera) => {
      live.current = limit(next)
      setView(live.current)
    },
    [limit],
  )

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
    }
  }, [draw])

  useEffect(() => {
    if (!onClose) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const down = (e: PointerEvent) => {
    const g = gesture.current
    if (g.points.size === 0) g.moved = false
    g.points.set(e.pointerId, { x: e.clientX, y: e.clientY })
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
        // Not a drag yet: a click on a pin stays a click.
        g.points.set(e.pointerId, before)
        return
      }
      if (!g.moved) {
        g.moved = true
        // From here the canvas follows the finger, also outside it.
        frame.current?.setPointerCapture(e.pointerId)
      }
      draw({ ...v, x: v.x - dx * v.scale, z: v.z - dy * v.scale })
      return
    }
    // Two fingers: pinch to zoom, and move with the middle point.
    const other = [...g.points].find(([id]) => id !== e.pointerId)?.[1]
    const el = frame.current
    if (!other || !el) return
    g.moved = true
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
    // The next press starts a new gesture; until then a click still sees the drag.
    if (g.moved) setView(live.current)
  }

  const select = useCallback(
    (m: CityMission) => {
      if (!gesture.current.moved) onSelect(m)
    },
    [onSelect],
  )
  const zoom = (factor: number) => commit(zoomAt(live.current, factor, 0, 0))
  const goTo = (m: CityMission) => {
    const p = base.pins[m.index]!
    commit({ x: p.x, z: p.z, scale: Math.min(live.current.scale, 0.45) })
  }
  const doneCount = missions.filter((m) => m.state === 'done').length

  return (
    <div className={`fullmap${onClose ? '' : ' fullmap--base'}`} role={onClose ? 'dialog' : undefined} aria-modal={onClose ? true : undefined} aria-label="מפת המסלול">
      <div ref={frame} className="fullmap__canvas" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
        <svg ref={svg} viewBox={viewBoxOf(view, box)} aria-hidden="true">
          <MapShapes base={base} missions={missions} playerAt={playerAt} detail="large" onSelect={select} />
          <Names base={base} />
        </svg>
      </div>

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
                  {own.map((m) => (
                    <li key={m.id}>
                      <button type="button" onClick={() => goTo(m)} onDoubleClick={() => m.state !== 'locked' && onSelect(m)} className={`is-${m.state}`}>
                        <span>{m.state === 'done' ? <Icon name="check" size={12} /> : m.state === 'locked' ? <Icon name="lock" size={11} /> : m.badge}</span>
                        {m.title}
                      </button>
                    </li>
                  ))}
                </ul>
              </li>
            )
          })}
        </ol>
      </aside>

      <div className="fullmap__zoom">
        <button type="button" onClick={() => zoom(1 / 1.35)} aria-label="הגדלה">
          +
        </button>
        <button type="button" onClick={() => zoom(1.35)} aria-label="הקטנה">
          −
        </button>
        <button type="button" onClick={() => commit(home)} aria-label="חזרה למיקום שלי" title="המיקום שלי">
          <Icon name="compass" size={18} />
        </button>
      </div>
    </div>
  )
}
