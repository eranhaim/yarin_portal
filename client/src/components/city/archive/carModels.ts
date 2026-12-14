// ARCHIVED on 2026-12-13 (see README.md here): not used by the app any more.
import * as THREE from 'three'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'
import { mergeGeometries, toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js'

// The player's cars before the concept car, built here from simple shapes (no model files, nothing to download): an
// old family sedan of the 80s (an old Toyota, with no logo), a hatchback, and a new sedan (see cars.ts for when each
// comes). Each car is drawn in its own side view: x runs from the rear bumper (0) to the front, y up from the road,
// z across (+z = the right side). The parts carry the names that PlayerCar looks for: the wheels WheelFrontL/R and
// WheelRearL/R, and the materials Paint, Headlight, Brakelight and License. In the end the parts of one material are
// merged into one mesh, so a car costs a few draw calls.

/** A point of a side view; with four numbers, the last two pull the line into a curve. */
type P = [number, number] | [number, number, number, number]

type Mats = ReturnType<typeof materials>

type Spec = {
  length: number
  width: number
  wheelR: number
  tireW: number
  /** The rim's radius, as a part of the wheel's radius. */
  rim: number
  /** x of the rear and the front axle. */
  rear: number
  front: number
  /** The underside of the body. */
  bottom: number
  /** How round the body's edges are: in the side view, and across the car. */
  round: [number, number]
  /** How much narrower the windows are than the body, on each side. */
  tumble: number
  /** How much the windows lean in: the part of the width lost per meter above the belt. */
  lean: number
  /** The body's top line: from the front bottom corner, over the bonnet and the boot, to the rear bottom corner. */
  body: P[]
  glass: P[]
  roof: P[]
  /** The pillar behind the rear door (a plate on each side). */
  pillar: P[]
  /** The dark pillar between the doors: x, and its bottom and top. */
  bPillar: [number, number, number]
  /** The lines of the doors (x) and the door handles (x, y). */
  doors: number[]
  handles: [number, number][]
  mirror: [number, number]
  /** The fuel door on the right side (x, y). */
  fuel: [number, number]
  /** x of the front seats' backs and of the rear seat's back. */
  seats: [number, number]
  plates: { front: [number, number]; rear: [number, number] }
  paint: THREE.Material
  seat: THREE.Material
  /** The strip under the side windows. */
  belt: THREE.Material
  /** The trim around the wheel arches: its material and thickness. */
  arch?: [THREE.Material, number]
  /** The strip under the doors. */
  skirt?: THREE.Material
  roofMat?: THREE.Material
  handleMat?: THREE.Material
  mirrorMat?: THREE.Material
  wheelFace: (wheel: THREE.Group, rim: number, face: number, m: Mats) => void
  extras: (add: Adder, m: Mats, at: Measures) => void
}

type Adder = (geometry: THREE.BufferGeometry, material: THREE.Material, x?: number, y?: number, z?: number) => THREE.Mesh

/** Heights and places read from a car's side view. */
type Measures = {
  /** The top of the body at x. */
  top: (x: number) => number
  /** The top of the windows at x. */
  roof: (x: number) => number
  /** How much narrower the glasshouse is at height y (1 at the belt). */
  lean: (y: number) => number
  /** Half the width of the windows at the belt. */
  half: number
}

function materials() {
  return {
    // Tinted and see-through: the seats and the dashboard show inside.
    glass: new THREE.MeshStandardMaterial({ name: 'Glass', color: '#16202a', roughness: 0.03, metalness: 0.6, envMapIntensity: 2, transparent: true, opacity: 0.58, depthWrite: false }),
    black: new THREE.MeshStandardMaterial({ name: 'Trim', color: '#17181b', roughness: 0.55 }),
    gloss: new THREE.MeshPhysicalMaterial({ name: 'Trim', color: '#0c0d0f', roughness: 0.18, clearcoat: 1, clearcoatRoughness: 0.05 }),
    gap: new THREE.MeshStandardMaterial({ name: 'Hardware', color: '#0a0a0b', roughness: 0.8 }),
    chrome: new THREE.MeshStandardMaterial({ name: 'Chrome', color: '#e2e6ea', metalness: 1, roughness: 0.12 }),
    tire: new THREE.MeshStandardMaterial({ name: 'Tire', color: '#1d1d1f', roughness: 0.9 }),
    rimBack: new THREE.MeshStandardMaterial({ name: 'Rim2', color: '#1a1b1d', roughness: 0.7 }),
    disc: new THREE.MeshStandardMaterial({ name: 'Disc', color: '#6d7074', metalness: 0.8, roughness: 0.45 }),
    head: new THREE.MeshStandardMaterial({ name: 'Headlight', color: '#f4f6f8', roughness: 0.08, metalness: 0.2 }),
    brake: new THREE.MeshStandardMaterial({ name: 'Brakelight', color: '#a3150f', roughness: 0.2 }),
    signal: new THREE.MeshStandardMaterial({ name: 'Signallight', color: '#e8922a', roughness: 0.25 }),
    // The clear parts of the lamps (reverse lights, fog lights), which do not glow.
    lens: new THREE.MeshStandardMaterial({ name: 'Lens', color: '#dde3e9', roughness: 0.06, metalness: 0.4 }),
    // The bright bowl behind a lamp's glass.
    bowl: new THREE.MeshStandardMaterial({ name: 'Housing', color: '#9aa1a8', metalness: 1, roughness: 0.22 }),
    mirror: new THREE.MeshStandardMaterial({ name: 'Mirror', color: '#cfd8e0', metalness: 1, roughness: 0.04 }),
    plate: new THREE.MeshStandardMaterial({ name: 'License', roughness: 0.5 }),
    well: new THREE.MeshStandardMaterial({ name: 'Interior', color: '#09090a', roughness: 1 }),
    cabin: new THREE.MeshStandardMaterial({ name: 'Interior', color: '#2a2b2e', roughness: 0.85 }),
    dash: new THREE.MeshStandardMaterial({ name: 'Dashboard', color: '#1b1c1f', roughness: 0.6 }),
  }
}

function trace(path: THREE.Path, points: P[]) {
  points.forEach((p, i) => {
    if (i === 0) path.moveTo(p[0], p[1])
    else if (p.length === 4) path.quadraticCurveTo(p[2], p[3], p[0], p[1])
    else path.lineTo(p[0], p[1])
  })
}

function outline(points: P[]) {
  const s = new THREE.Shape()
  trace(s, points)
  s.closePath()
  return s
}

/** Points along a side view's line (the curves cut into short pieces). */
function polyline(points: P[], closed = false) {
  const path = new THREE.Path()
  trace(path, points)
  if (closed) path.closePath()
  return path.getPoints(16)
}

/** Where a line crosses x = v (axis 'x') or y = v (axis 'y'): the other coordinate of each crossing. */
function crossings(line: THREE.Vector2[], v: number, axis: 'x' | 'y') {
  const other = axis === 'x' ? 'y' : 'x'
  const found: number[] = []
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1]!
    const b = line[i]!
    if (a[axis] === b[axis] || v < Math.min(a[axis], b[axis]) || v > Math.max(a[axis], b[axis])) continue
    const t = (v - a[axis]) / (b[axis] - a[axis])
    found.push(a[other] + t * (b[other] - a[other]))
  }
  return found
}

/** The body's side view: the top line, then the underside from the rear to the front, up and over each wheel. */
function bodyShape(top: P[], bottom: number, arches: { x: number; cy: number; r: number }[]) {
  const s = new THREE.Shape()
  trace(s, top)
  for (const a of arches) {
    const h = a.cy - bottom
    const dx = Math.sqrt(a.r * a.r - h * h)
    const phi = Math.atan2(h, dx)
    s.lineTo(a.x - dx, bottom)
    s.absarc(a.x, a.cy, a.r, Math.PI + phi, -phi, true)
  }
  s.closePath()
  return s
}

/** A side view made solid across the car (centred on z = 0). The edges round over by `size` in the side view and by
 * `thick` across the car, inside the side view (so the lamps on the ends show). `bend` may move the points first. */
function slab(shape: THREE.Shape, width: number, size: number, thick = size, bend?: (g: THREE.BufferGeometry) => void) {
  const depth = Math.max(0.001, width - 2 * thick)
  const round = size > 0 && thick > 0
  const g = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: round,
    bevelThickness: thick,
    bevelSize: size,
    bevelOffset: -size,
    bevelSegments: round ? 6 : 1,
    curveSegments: 24,
  })
  g.translate(0, 0, round ? -depth / 2 : -width / 2)
  bend?.(g)
  return toCreasedNormals(g, 0.6)
}

const rounded = (x: number, y: number, z: number, r: number) => new RoundedBoxGeometry(x, y, z, 3, Math.min(r, x / 2 - 0.001, y / 2 - 0.001, z / 2 - 0.001))

/** A cylinder whose axis runs across the car (along z), like a wheel. */
const disc = (r: number, depth: number, segments = 28, r2 = r) => new THREE.CylinderGeometry(r, r2, depth, segments).rotateX(Math.PI / 2)

/** Merges the meshes right under `group` by material, so each material is drawn once. */
function mergeByMaterial(group: THREE.Object3D) {
  const parts = new Map<THREE.Material, THREE.BufferGeometry[]>()
  for (const child of [...group.children]) {
    const mesh = child as THREE.Mesh
    if (!mesh.isMesh) continue
    mesh.updateMatrix()
    const g = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry
    if (g !== mesh.geometry) mesh.geometry.dispose()
    g.applyMatrix4(mesh.matrix)
    for (const name of Object.keys(g.attributes)) if (name !== 'position' && name !== 'normal' && name !== 'uv') g.deleteAttribute(name)
    if (!g.attributes.uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position!.count * 2), 2))
    if (!g.attributes.normal) g.computeVertexNormals()
    g.clearGroups()
    group.remove(mesh)
    const material = mesh.material as THREE.Material
    parts.set(material, [...(parts.get(material) ?? []), g])
  }
  for (const [material, list] of parts) {
    const merged = mergeGeometries(list)
    for (const g of list) g.dispose()
    if (merged) group.add(new THREE.Mesh(merged, material))
  }
}

function wheel(name: string, x: number, z: number, s: Spec, m: Mats) {
  const group = new THREE.Group()
  group.name = name
  group.position.set(x, s.wheelR, z)
  const r = s.wheelR
  const w = s.tireW
  const rim = r * s.rim
  // The tire's cross-section: a round shoulder from the sidewall to the tread.
  const tire: [number, number][] = [
    [rim, -w / 2 + 0.01],
    [rim + 0.012, -w / 2],
    [r - 0.06, -w / 2 + 0.004],
    [r - 0.025, -w / 2 + 0.014],
    [r - 0.007, -w / 2 + 0.034],
    [r, -w / 2 + 0.06],
    [r, w / 2 - 0.06],
    [r - 0.007, w / 2 - 0.034],
    [r - 0.025, w / 2 - 0.014],
    [r - 0.06, w / 2 - 0.004],
    [rim + 0.012, w / 2],
    [rim, w / 2 - 0.01],
  ]
  group.add(new THREE.Mesh(new THREE.LatheGeometry(tire.map(([a, b]) => new THREE.Vector2(a, b)), 48).rotateX(Math.PI / 2), m.tire))
  // The inside of the rim is dark, so the face of the wheel stands out.
  group.add(new THREE.Mesh(disc(rim, w * 0.8), m.rimBack))
  s.wheelFace(group, rim, Math.sign(z) * w * 0.36, m)
  mergeByMaterial(group)
  return group
}

/** Spokes from the hub to the rim on the outer face of the wheel, with the brake disc behind them and the nuts. */
function spokes(wheel: THREE.Group, rim: number, face: number, count: number, width: number, metal: THREE.Material, m: Mats) {
  const out = Math.sign(face)
  wheel.add(new THREE.Mesh(disc(rim * 0.66, 0.025).translate(0, 0, face - out * 0.06), m.disc))
  // Each spoke is wide at the hub and narrow at the rim, with round edges.
  const spoke = new THREE.Shape()
  spoke.moveTo(-width * 0.7, rim * 0.22)
  spoke.lineTo(width * 0.7, rim * 0.22)
  spoke.lineTo(width * 0.42, rim * 0.93)
  spoke.lineTo(-width * 0.42, rim * 0.93)
  spoke.closePath()
  for (let k = 0; k < count; k++) {
    const g = new THREE.ExtrudeGeometry(spoke, { depth: 0.018, bevelEnabled: true, bevelThickness: 0.008, bevelSize: Math.min(0.01, width * 0.2), bevelSegments: 2 })
    g.translate(0, 0, -0.009).rotateZ((k / count) * Math.PI * 2).translate(0, 0, face)
    wheel.add(new THREE.Mesh(g, metal))
  }
  wheel.add(new THREE.Mesh(new THREE.TorusGeometry(rim - 0.012, 0.016, 8, 48).translate(0, 0, face), metal))
  wheel.add(new THREE.Mesh(disc(rim * 0.27, 0.04, 24, rim * 0.3).translate(0, 0, face + out * 0.006), metal))
  for (let k = 0; k < 5; k++) {
    const a = (k / 5) * Math.PI * 2
    wheel.add(new THREE.Mesh(disc(0.011, 0.02, 6).translate(Math.cos(a) * rim * 0.17, Math.sin(a) * rim * 0.17, face + out * 0.03), m.chrome))
  }
  wheel.add(new THREE.Mesh(disc(rim * 0.08, 0.02, 16).translate(0, 0, face + out * 0.03), m.gap))
}

function assemble(s: Spec, m: Mats) {
  const model = new THREE.Group()
  const car = new THREE.Group()
  // The side view's front (+x) turns to -z, where PlayerCar expects a car to look.
  car.rotation.y = Math.PI / 2
  model.add(car)
  const add: Adder = (geometry, material, x = 0, y = 0, z = 0) => {
    const mesh = new THREE.Mesh(geometry, material)
    mesh.position.set(x, y, z)
    car.add(mesh)
    return mesh
  }
  const both = (fn: (side: 1 | -1) => void) => [1, -1].forEach((side) => fn(side as 1 | -1))
  const W = s.width
  const [size, thick] = s.round
  const archR = s.wheelR + 0.075
  const arches = [s.rear, s.front].map((x) => ({ x, cy: s.wheelR, r: archR }))

  // Measures from the side view.
  const topLine = polyline(s.body)
  const glassLine = polyline(s.glass, true)
  const top = (x: number) => Math.max(s.bottom, ...crossings(topLine, x, 'x'))
  const roof = (x: number) => Math.max(0, ...crossings(glassLine, x, 'x'))
  const glassFront = (y: number) => Math.max(...crossings(glassLine, y, 'y'))
  const glassRear = (y: number) => Math.min(...crossings(glassLine, y, 'y'))
  const base = Math.min(...s.glass.map((p) => p[1]))
  const lean = (y: number) => 1 - s.lean * Math.max(0, y - base)
  const bend = (g: THREE.BufferGeometry) => {
    const p = g.attributes.position as THREE.BufferAttribute
    for (let i = 0; i < p.count; i++) p.setZ(i, p.getZ(i) * lean(p.getY(i)))
    p.needsUpdate = true
    return g
  }
  /** A part of the glasshouse: moved into place, then leaned in with the windows. */
  const upper = (g: THREE.BufferGeometry, material: THREE.Material, x: number, y: number, z: number) => {
    return add(bend(g.translate(x, y, z)), material)
  }

  add(slab(bodyShape(s.body, s.bottom, arches), W, size, thick), s.paint)
  // The wheel wells: a dark solid in each arch, inside the wheels (it stays in the arch, so it never shows elsewhere).
  for (const a of arches) {
    const r = a.r - 0.005
    const h = a.cy - s.bottom
    const dx = Math.sqrt(r * r - h * h)
    const phi = Math.atan2(h, dx)
    const well = new THREE.Shape()
    well.moveTo(a.x - dx, s.bottom)
    well.absarc(a.x, a.cy, r, Math.PI + phi, -phi, true)
    well.closePath()
    const depth = W - 2 * (s.tireW + 0.06)
    add(new THREE.ExtrudeGeometry(well, { depth, bevelEnabled: false, curveSegments: 18 }).translate(0, 0, -depth / 2), m.well)
  }

  // The glasshouse: the windows (see-through), the roof and the pillars, all leaning in toward the top.
  const glassW = W - 2 * s.tumble
  add(slab(outline(s.glass), glassW, 0.035, 0.07, bend), m.glass)
  const roofMat = s.roofMat ?? s.paint
  add(slab(outline(s.roof), glassW + 0.03, 0.025, 0.07, bend), roofMat)
  const [bx, by0, by1] = s.bPillar
  // The front pillars along the sides of the windscreen.
  const [w0, w1] = [s.glass[0]!, s.glass[1]!]
  const along = new THREE.Vector2(w1[0] - w0[0], w1[1] - w0[1])
  const pillarLength = along.length()
  const outward = new THREE.Vector2(along.y, -along.x).normalize()
  both((side) => {
    add(slab(outline(s.pillar), 0.03, 0, 0, (g) => bend(g.translate(0, 0, side * (glassW / 2 + 0.008)))), roofMat)
    upper(new THREE.BoxGeometry(0.09, by1 - by0, 0.03), m.black, bx, (by0 + by1) / 2, side * (glassW / 2 + 0.008))
    upper(
      rounded(pillarLength, 0.075, 0.07, 0.03).rotateZ(Math.atan2(along.y, along.x)),
      roofMat,
      (w0[0] + w1[0]) / 2 - outward.x * 0.025,
      (w0[1] + w1[1]) / 2 - outward.y * 0.025,
      side * (glassW / 2 - 0.02),
    )
  })

  // The strip under the side windows, along the top of the doors.
  const beltFrom = glassRear(top(s.glass[s.glass.length - 1]![0]) + 0.03) + 0.02
  const beltTo = glassFront(top(w0[0]) + 0.03) - 0.02
  const belt = new THREE.Shape()
  const steps = 12
  for (let i = 0; i <= steps; i++) {
    const x = beltFrom + ((beltTo - beltFrom) * i) / steps
    if (i === 0) belt.moveTo(x, top(x) + 0.022)
    else belt.lineTo(x, top(x) + 0.022)
  }
  for (let i = steps; i >= 0; i--) {
    const x = beltFrom + ((beltTo - beltFrom) * i) / steps
    belt.lineTo(x, top(x) - 0.01)
  }
  belt.closePath()
  both((side) => add(slab(belt, 0.014, 0, 0, (g) => bend(g.translate(0, 0, side * (glassW / 2 + 0.01)))), s.belt))

  // Inside: the trim over the body under the windows, the dashboard, the steering wheel (on the left) and the seats.
  const inFrom = glassRear(top(beltFrom) + 0.08) + 0.03
  const inTo = glassFront(top(beltTo) + 0.08) - 0.03
  const tub = new THREE.Shape()
  for (let i = 0; i <= steps; i++) {
    const x = inFrom + ((inTo - inFrom) * i) / steps
    if (i === 0) tub.moveTo(x, top(x) + 0.03)
    else tub.lineTo(x, top(x) + 0.03)
  }
  tub.lineTo(inTo, base - 0.12)
  tub.lineTo(inFrom, base - 0.12)
  tub.closePath()
  add(slab(tub, glassW - 0.05, 0, 0, bend), m.cabin)
  const dashTop = top(inTo) + 0.13
  const dash = new THREE.Shape()
  dash.moveTo(inTo - 0.4, top(inTo) - 0.02)
  dash.lineTo(inTo - 0.4, dashTop - 0.03)
  dash.quadraticCurveTo(inTo - 0.4, dashTop, inTo - 0.34, dashTop)
  dash.lineTo(glassFront(dashTop) - 0.03, dashTop)
  dash.lineTo(glassFront(top(inTo)) - 0.02, top(inTo) - 0.02)
  dash.closePath()
  add(slab(dash, glassW - 0.12, 0.02, 0.03), m.dash)
  const wheelX = inTo - 0.5
  const wheelY = dashTop + 0.05
  const steering = new THREE.TorusGeometry(0.165, 0.017, 8, 32).rotateY(Math.PI / 2).rotateZ(-0.45)
  add(steering, m.dash, wheelX, wheelY, -W * 0.2)
  add(disc(0.05, 0.05, 16).rotateY(Math.PI / 2).rotateZ(-0.45), m.dash, wheelX + 0.02, wheelY + 0.01, -W * 0.2)
  const seatTop = (x: number, rise: number) => Math.min(top(x) + rise, roof(x - 0.1) - 0.2)
  const [frontSeat, rearSeat] = s.seats
  for (const side of [1, -1]) {
    const y = seatTop(frontSeat, 0.26)
    add(rounded(0.13, 0.5, 0.46, 0.06).rotateZ(0.2), s.seat, frontSeat, y - 0.24, side * W * 0.2)
    add(rounded(0.1, 0.15, 0.26, 0.045).rotateZ(0.2), s.seat, frontSeat - 0.07, y + 0.08, side * W * 0.2)
  }
  const rearTop = seatTop(rearSeat, 0.2)
  add(rounded(0.13, 0.46, glassW - 0.2, 0.06).rotateZ(0.28), s.seat, rearSeat, rearTop - 0.22, 0)
  for (const side of [1, -1]) add(rounded(0.09, 0.13, 0.24, 0.04).rotateZ(0.28), s.seat, rearSeat - 0.07, rearTop + 0.06, side * W * 0.22)

  // The wipers, lying at the bottom of the windscreen.
  const wiperX = glassFront(top(w0[0]) + 0.02) - 0.035
  for (const [z, turn] of [[-W * 0.12, 0.1], [W * 0.2, 0.06]] as const) {
    add(new THREE.BoxGeometry(0.022, 0.016, W * 0.36).rotateY(turn), m.black, wiperX, top(wiperX) + 0.016, z)
  }

  const [mx, my] = s.mirror
  both((side) => {
    // The wheel arch trims and the strip under the doors.
    if (s.arch) {
      const [material, t] = s.arch
      for (const a of arches) {
        const r = a.r + size * 0.55
        const phi = Math.asin(Math.min(0.99, (a.cy - s.bottom) / r))
        add(new THREE.TorusGeometry(r, t, 8, 48, Math.PI + 2 * phi).rotateZ(-phi).scale(1, 1, 0.7), material, a.x, a.cy, side * (W / 2 - t * 0.3))
      }
    }
    if (s.skirt) {
      const from = s.rear + archR + size
      const to = s.front - archR - size
      add(rounded(to - from, 0.08, 0.05, 0.02), s.skirt, (from + to) / 2, s.bottom + 0.06, side * (W / 2 - 0.012))
    }
    // The mirror: an arm from the door, the housing, and the glass that looks back.
    add(rounded(0.1, 0.035, 0.12, 0.015), m.black, mx + 0.03, my - 0.035, side * (W / 2 + 0.02))
    add(rounded(0.13, 0.1, 0.19, 0.04), s.mirrorMat ?? s.paint, mx, my, side * (W / 2 + 0.12))
    add(rounded(0.01, 0.08, 0.165, 0.004), m.mirror, mx - 0.064, my, side * (W / 2 + 0.12))
    // Door lines, from above the wheel arch (where the door goes around it) up to under the round top of the side.
    for (const x of s.doors) {
      let low = s.bottom + size + 0.03
      for (const a of arches) {
        const dx = Math.abs(x - a.x)
        const r = archR + size
        if (dx < r) low = Math.max(low, a.cy + Math.sqrt(r * r - dx * dx) + 0.03)
      }
      const high = top(x) - size * 0.9
      if (high > low) add(new THREE.BoxGeometry(0.01, high - low, 0.012), m.gap, x, (low + high) / 2, side * W / 2)
    }
    for (const [x, y] of s.handles) {
      add(rounded(0.17, 0.045, 0.01, 0.01), m.gap, x, y, side * (W / 2 + 0.001))
      add(rounded(0.15, 0.032, 0.03, 0.012), s.handleMat ?? m.chrome, x, y, side * (W / 2 + 0.01))
    }
  })
  // The fuel door, on the right.
  const [fx, fy] = s.fuel
  add(rounded(0.17, 0.125, 0.012, 0.03), m.gap, fx, fy, W / 2)
  add(rounded(0.155, 0.11, 0.014, 0.026), s.paint, fx, fy, W / 2 + 0.002)

  // The number plates. The plate picture is not flipped (glTF style), so the plane's v runs the other way.
  const plate = (x: number, y: number, turn: number) => {
    const g = new THREE.PlaneGeometry(0.52, 0.115)
    const uv = g.attributes.uv as THREE.BufferAttribute
    for (let i = 0; i < uv.count; i++) uv.setY(i, 1 - uv.getY(i))
    add(g.rotateY(turn), m.plate, x, y, 0)
    // A dark frame around the plate.
    add(rounded(0.012, 0.135, 0.54, 0.006), m.gap, x - Math.sin(turn) * 0.008, y, 0)
  }
  plate(s.plates.front[0], s.plates.front[1], Math.PI / 2)
  plate(s.plates.rear[0], s.plates.rear[1], -Math.PI / 2)
  s.extras(add, m, { top, roof, lean, half: glassW / 2 })
  mergeByMaterial(car)

  const wz = W / 2 - s.tireW / 2 - 0.025
  car.add(wheel('WheelFrontL', s.front, -wz, s, m))
  car.add(wheel('WheelFrontR', s.front, wz, s, m))
  car.add(wheel('WheelRearL', s.rear, -wz, s, m))
  car.add(wheel('WheelRearR', s.rear, wz, s, m))
  return model
}

/** An old family sedan of the 80s: square lights, chrome bumpers, a flat bonnet and boot, faded paint, hubcaps. */
function oldSedan(m: Mats): Spec {
  const L = 4.16
  const W = 1.64
  return {
    length: L,
    width: W,
    wheelR: 0.29,
    tireW: 0.165,
    rim: 0.62,
    rear: 0.8,
    front: 3.22,
    bottom: 0.21,
    round: [0.035, 0.075],
    tumble: 0.075,
    lean: 0.16,
    body: [
      [4.1, 0.24],
      [4.16, 0.3, 4.16, 0.26],
      [4.16, 0.7],
      [4.12, 0.76, 4.16, 0.75],
      [3.3, 0.8],
      [2.86, 0.86],
      [1.0, 0.9],
      [0.1, 0.88],
      [0.02, 0.84, 0.03, 0.88],
      [0.0, 0.34],
      [0.05, 0.24, 0.0, 0.26],
    ],
    glass: [
      [2.9, 0.84],
      [2.4, 1.32],
      [1.3, 1.33],
      [0.98, 0.9],
      [0.98, 0.84],
    ],
    roof: [
      [2.42, 1.3],
      [2.37, 1.37],
      [1.34, 1.37],
      [1.27, 1.3],
    ],
    pillar: [
      [1.0, 0.89],
      [1.28, 1.32],
      [1.5, 1.32],
      [1.38, 0.89],
    ],
    bPillar: [1.98, 0.88, 1.32],
    doors: [2.8, 2.0, 1.32],
    handles: [
      [2.12, 0.79],
      [1.45, 0.8],
    ],
    mirror: [2.7, 0.93],
    fuel: [1.06, 0.79],
    seats: [1.84, 1.38],
    mirrorMat: m.black,
    plates: { front: [L + 0.108, 0.38], rear: [-0.004, 0.545] },
    paint: new THREE.MeshStandardMaterial({ name: 'Paint', color: '#c8b48c', roughness: 0.45, metalness: 0.15 }),
    seat: new THREE.MeshStandardMaterial({ name: 'Seat', color: '#8a6f55', roughness: 0.95 }),
    belt: m.chrome,
    arch: [m.chrome, 0.01],
    wheelFace: (wheel, rim, face, mm) => {
      // A full wheel cover with a ring and slots (so the turning shows), and a chrome cap.
      const out = Math.sign(face)
      const cover = new THREE.MeshStandardMaterial({ name: 'Rim', color: '#b8bdc3', metalness: 0.75, roughness: 0.3 })
      wheel.add(new THREE.Mesh(disc(rim * 0.98, 0.03, 32, rim).translate(0, 0, face), cover))
      wheel.add(new THREE.Mesh(new THREE.TorusGeometry(rim * 0.86, 0.012, 6, 40).translate(0, 0, face + out * 0.015), cover))
      wheel.add(new THREE.Mesh(new THREE.TorusGeometry(rim * 0.5, 0.01, 6, 32).translate(0, 0, face + out * 0.015), cover))
      for (let k = 0; k < 10; k++) {
        const g = rounded(0.028, 0.075, 0.012, 0.01).translate(0, rim * 0.68, 0).rotateZ((k / 10) * Math.PI * 2).translate(0, 0, face + out * 0.016)
        wheel.add(new THREE.Mesh(g, mm.gap))
      }
      wheel.add(new THREE.Mesh(disc(rim * 0.3, 0.045, 24, rim * 0.34).translate(0, 0, face + out * 0.022), mm.chrome))
    },
    extras: (add, mm) => {
      // Chrome bumpers with a rubber strip, and their corners.
      for (const [x, y, face] of [[L + 0.03, 0.38, 1], [-0.03, 0.4, -1]] as const) {
        add(rounded(0.14, 0.15, W + 0.04, 0.05), mm.chrome, x, y, 0)
        add(rounded(0.02, 0.04, W - 0.1, 0.01), mm.black, x + face * 0.07, y, 0)
      }
      // The grille: a chrome frame, black inside, chrome bars.
      add(rounded(0.03, 0.19, W * 0.46 + 0.04, 0.015), mm.chrome, L + 0.002, 0.615, 0)
      add(new THREE.BoxGeometry(0.03, 0.15, W * 0.46), mm.black, L + 0.008, 0.615, 0)
      for (const y of [0.57, 0.6, 0.63, 0.66]) add(new THREE.BoxGeometry(0.014, 0.012, W * 0.46), mm.chrome, L + 0.022, y, 0)
      add(new THREE.BoxGeometry(0.014, 0.15, 0.014), mm.chrome, L + 0.022, 0.615, 0)
      for (const side of [1, -1]) {
        // Square headlights in chrome rings, and amber lights round the corners.
        add(rounded(0.026, 0.17, 0.33, 0.012), mm.chrome, L + 0.004, 0.62, side * (W / 2 - 0.27))
        add(rounded(0.02, 0.14, 0.3, 0.01), mm.bowl, L + 0.01, 0.62, side * (W / 2 - 0.27))
        add(rounded(0.012, 0.12, 0.28, 0.008), mm.head, L + 0.02, 0.62, side * (W / 2 - 0.27))
        add(rounded(0.1, 0.13, 0.08, 0.025), mm.signal, L - 0.025, 0.62, side * (W / 2 - 0.035))
        // Rear lights: red, then amber, and a white reverse light toward the middle, in a chrome frame.
        add(rounded(0.024, 0.2, 0.5, 0.012), mm.chrome, -0.004, 0.7, side * (W / 2 - 0.3))
        add(rounded(0.02, 0.17, 0.27, 0.01), mm.brake, -0.012, 0.7, side * (W / 2 - 0.35))
        add(rounded(0.02, 0.17, 0.1, 0.01), mm.signal, -0.012, 0.7, side * (W / 2 - 0.14))
        add(rounded(0.02, 0.17, 0.08, 0.01), mm.lens, -0.012, 0.7, side * (W / 2 - 0.52))
        // A black rubber strip along the side.
        add(rounded(L - 0.5, 0.035, 0.02, 0.008), mm.black, L / 2, 0.7, side * (W / 2 + 0.004))
      }
      // The boot lid's line on the back.
      add(new THREE.BoxGeometry(0.01, 0.01, W - 0.2), mm.gap, -0.001, 0.81, 0)
      add(new THREE.CylinderGeometry(0.03, 0.03, 0.2, 12).rotateZ(Math.PI / 2), mm.chrome, 0.04, 0.25, 0.45)
      // A long radio aerial on the front wing.
      add(new THREE.CylinderGeometry(0.003, 0.006, 0.75, 6).rotateZ(0.12), mm.black, 3.0, 0.8 + 0.37, W / 2 - 0.1)
    },
  }
}

/** A hatchback of the 2000s: a short nose, a high roof, a sloped tailgate, alloy wheels, roof rails. */
function hatchback(m: Mats): Spec {
  const L = 3.96
  const W = 1.7
  return {
    length: L,
    width: W,
    wheelR: 0.31,
    tireW: 0.19,
    rim: 0.66,
    rear: 0.66,
    front: 3.14,
    bottom: 0.19,
    round: [0.06, 0.12],
    tumble: 0.09,
    lean: 0.2,
    body: [
      [3.9, 0.23],
      [3.96, 0.36, 3.97, 0.27],
      [3.95, 0.58],
      [3.8, 0.72, 3.94, 0.68],
      [2.7, 0.9, 3.3, 0.84],
      [0.7, 1.0],
      [0.06, 0.99],
      [0.0, 0.9, 0.0, 0.97],
      [0.0, 0.36],
      [0.05, 0.23, 0.0, 0.26],
    ],
    glass: [
      [2.74, 0.86],
      [2.02, 1.42],
      [0.58, 1.44],
      [0.14, 1.0],
      [0.14, 0.9],
    ],
    roof: [
      [2.04, 1.4],
      [1.98, 1.47],
      [0.62, 1.49],
      [0.48, 1.48],
      [0.5, 1.41],
    ],
    pillar: [
      [0.14, 0.99],
      [0.54, 1.43],
      [0.84, 1.43],
      [0.7, 0.99],
    ],
    bPillar: [1.62, 0.92, 1.42],
    doors: [2.7, 1.64, 0.92],
    handles: [
      [1.78, 0.86],
      [1.06, 0.88],
    ],
    mirror: [2.56, 0.97],
    fuel: [0.86, 0.84],
    seats: [1.5, 0.9],
    handleMat: m.black,
    plates: { front: [L + 0.004, 0.44], rear: [-0.004, 0.56] },
    paint: new THREE.MeshPhysicalMaterial({ name: 'Paint', color: '#2a62a8', metalness: 0.55, roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.06 }),
    seat: new THREE.MeshStandardMaterial({ name: 'Seat', color: '#3c3f44', roughness: 0.95 }),
    belt: m.black,
    arch: [m.black, 0.03],
    skirt: m.black,
    wheelFace: (wheel, rim, face, mm) => {
      spokes(wheel, rim, face, 5, 0.075, new THREE.MeshStandardMaterial({ name: 'Rim', color: '#c9cdd2', metalness: 0.9, roughness: 0.22 }), mm)
    },
    extras: (add, mm, at) => {
      // The front: a black intake low down, a slim grille with a chrome strip, fog lights.
      add(rounded(0.05, 0.13, W * 0.56, 0.03), mm.black, L - 0.02, 0.33, 0)
      add(rounded(0.04, 0.08, W * 0.38, 0.025), mm.black, L - 0.03, 0.6, 0)
      add(new THREE.BoxGeometry(0.012, 0.012, W * 0.38), mm.chrome, L - 0.005, 0.6, 0)
      for (const side of [1, -1]) {
        // Headlights swept back over the nose.
        add(rounded(0.32, 0.14, 0.33, 0.05), mm.black, 3.79, 0.665, side * (W / 2 - 0.29))
        add(rounded(0.3, 0.12, 0.3, 0.045), mm.bowl, 3.805, 0.68, side * (W / 2 - 0.29))
        add(rounded(0.24, 0.07, 0.14, 0.03), mm.head, 3.84, 0.71, side * (W / 2 - 0.24))
        // Fog lights low in the front, and the side repeaters on the wings.
        add(disc(0.04, 0.03, 16).rotateY(Math.PI / 2), mm.lens, L - 0.01, 0.34, side * (W / 2 - 0.2))
        add(rounded(0.07, 0.025, 0.012, 0.01), mm.signal, 3.4, 0.7, side * (W / 2 + 0.003))
        // Tall rear lights round the corners: red, with a white reverse light low down.
        add(rounded(0.14, 0.26, 0.2, 0.035), mm.black, 0.06, 0.86, side * (W / 2 + 0.003 - 0.1))
        add(rounded(0.12, 0.19, 0.17, 0.03), mm.brake, 0.045, 0.885, side * (W / 2 + 0.007 - 0.085))
        add(rounded(0.1, 0.05, 0.15, 0.015), mm.lens, 0.038, 0.76, side * (W / 2 + 0.007 - 0.09))
        // Roof rails, on feet.
        const rz = side * (at.half - 0.12) * at.lean(1.5)
        add(rounded(1.2, 0.03, 0.035, 0.014), mm.black, 1.28, 1.535, rz)
        for (const x of [0.72, 1.84]) add(rounded(0.08, 0.05, 0.04, 0.015), mm.black, x, 1.505, rz)
      }
      // The rear: a black strip low down, a spoiler over the tailgate with the third brake light, a wiper, the exhaust.
      add(rounded(0.06, 0.11, W * 0.9, 0.03), mm.black, 0.01, 0.3, 0)
      add(rounded(0.24, 0.045, 2 * at.half * at.lean(1.48) - 0.02, 0.02), mm.black, 0.52, 1.48, 0)
      add(rounded(0.03, 0.022, 0.3, 0.008), mm.brake, 0.41, 1.455, 0)
      // The rear wiper, lying on the sloped rear window.
      const normal = new THREE.Vector3(-1, 1, 0).normalize()
      const wiper = new THREE.BoxGeometry(0.34, 0.014, 0.02).rotateZ(Math.PI / 4).applyMatrix4(new THREE.Matrix4().makeRotationAxis(normal, 1.25))
      add(wiper, mm.black, 0.35 + normal.x * 0.012, 1.2 + normal.y * 0.012, 0.08)
      add(new THREE.CylinderGeometry(0.03, 0.03, 0.14, 12).rotateZ(Math.PI / 2), mm.chrome, 0.02, 0.22, 0.48)
    },
  }
}

/** A new sedan: a long bonnet, a sloped roof in gloss black, slim lights and a light bar at the back, big dark wheels. */
function newSedan(m: Mats): Spec {
  const L = 4.72
  const W = 1.84
  return {
    length: L,
    width: W,
    wheelR: 0.345,
    tireW: 0.225,
    rim: 0.72,
    rear: 0.98,
    front: 3.8,
    bottom: 0.17,
    round: [0.07, 0.13],
    tumble: 0.11,
    lean: 0.22,
    body: [
      [4.64, 0.21],
      [4.72, 0.36, 4.73, 0.25],
      [4.71, 0.52],
      [4.58, 0.66, 4.7, 0.63],
      [3.05, 0.86, 3.75, 0.8],
      [1.0, 0.98],
      [0.22, 1.0],
      [0.06, 1.02],
      [0.0, 0.92, 0.01, 0.99],
      [0.0, 0.42],
      [0.08, 0.21, 0.0, 0.26],
    ],
    glass: [
      [3.1, 0.84],
      [2.18, 1.4],
      [1.3, 1.42, 1.74, 1.46],
      [0.42, 0.99, 0.8, 1.25],
      [0.42, 0.88],
    ],
    roof: [
      [2.22, 1.38],
      [2.12, 1.45],
      [1.74, 1.475],
      [1.3, 1.45],
      [1.2, 1.38],
    ],
    pillar: [
      [0.44, 0.98],
      [1.22, 1.4],
      [1.4, 1.41],
      [0.92, 0.98],
    ],
    bPillar: [2.0, 0.92, 1.42],
    doors: [3.04, 2.02, 1.12],
    handles: [
      [2.16, 0.84],
      [1.27, 0.86],
    ],
    mirror: [2.96, 0.95],
    fuel: [1.22, 0.82],
    seats: [1.86, 1.2],
    plates: { front: [L + 0.014, 0.44], rear: [-0.004, 0.6] },
    paint: new THREE.MeshPhysicalMaterial({ name: 'Paint', color: '#eceef0', metalness: 0.25, roughness: 0.26, clearcoat: 1, clearcoatRoughness: 0.04 }),
    seat: new THREE.MeshStandardMaterial({ name: 'Seat', color: '#1e1f22', roughness: 0.6 }),
    belt: m.chrome,
    arch: [m.gloss, 0.018],
    skirt: m.gloss,
    roofMat: m.gloss,
    mirrorMat: m.gloss,
    wheelFace: (wheel, rim, face, mm) => {
      spokes(wheel, rim, face, 10, 0.045, new THREE.MeshStandardMaterial({ name: 'Rim', color: '#4a4e55', metalness: 0.85, roughness: 0.28 }), mm)
    },
    extras: (add, mm, at) => {
      // The grille: gloss black in a chrome frame, with a chrome bar across, and the lower intakes.
      add(rounded(0.05, 0.27, 0.82, 0.04), mm.chrome, L - 0.04, 0.44, 0)
      add(rounded(0.06, 0.24, 0.78, 0.03), mm.gloss, L - 0.03, 0.44, 0)
      for (const y of [0.37, 0.44, 0.51]) add(new THREE.BoxGeometry(0.012, 0.01, 0.74), mm.black, L + 0.0, y, 0)
      add(rounded(0.05, 0.12, W * 0.8, 0.03), mm.gloss, 0.01, 0.3, 0)
      // The light bar across the back, between the rear lights.
      add(rounded(0.03, 0.03, W - 0.5, 0.01), mm.brake, -0.006, 0.9, 0)
      for (const side of [1, -1]) {
        // Slim headlights in a black housing, with a light strip under them.
        add(rounded(0.24, 0.1, 0.42, 0.035), mm.gloss, 4.59, 0.625, side * (W / 2 - 0.31))
        add(rounded(0.2, 0.075, 0.36, 0.03), mm.bowl, 4.62, 0.64, side * (W / 2 - 0.31))
        add(rounded(0.14, 0.045, 0.14, 0.02), mm.head, 4.66, 0.64, side * (W / 2 - 0.25))
        add(rounded(0.14, 0.045, 0.12, 0.02), mm.head, 4.66, 0.64, side * (W / 2 - 0.42))
        add(rounded(0.2, 0.016, 0.38, 0.007), mm.head, 4.615, 0.58, side * (W / 2 - 0.31))
        add(rounded(0.08, 0.022, 0.012, 0.009), mm.signal, 4.0, 0.72, side * (W / 2 + 0.003))
        add(rounded(0.05, 0.1, 0.22, 0.03), mm.gloss, L - 0.01, 0.3, side * (W / 2 - 0.25))
        // Rear lights that turn round the corners.
        add(rounded(0.18, 0.12, 0.36, 0.035), mm.gloss, 0.08, 0.89, side * (W / 2 + 0.004 - 0.18))
        add(rounded(0.16, 0.08, 0.32, 0.03), mm.brake, 0.065, 0.895, side * (W / 2 + 0.008 - 0.17))
        add(rounded(0.03, 0.06, 0.12, 0.012), mm.chrome, -0.005, 0.3, side * 0.55)
      }
      // A shark-fin aerial at the back of the roof.
      const fin = new THREE.Shape()
      fin.moveTo(0, 0)
      fin.lineTo(0.2, 0)
      fin.quadraticCurveTo(0.06, 0.02, 0.02, 0.065)
      fin.quadraticCurveTo(0, 0.05, 0, 0)
      add(slab(fin, 0.05, 0.008, 0.015), mm.gloss, 1.3, at.roof(1.4) + 0.02, 0)
    },
  }
}

const SPECS = [oldSedan, hatchback, newSedan]

/** The player's car for a tier below the concept car. Returns the model and a function that frees it. */
export function makeCar(tier: number): { model: THREE.Group; dispose: () => void } {
  const m = materials()
  const spec = SPECS[Math.max(0, Math.min(SPECS.length - 1, tier))]!(m)
  const model = assemble(spec, m)
  // Materials that no part uses (each car uses some of the shared ones) are freed now.
  const used = new Set<THREE.Material>()
  model.traverse((o) => {
    const mesh = o as THREE.Mesh
    if (mesh.isMesh) used.add(mesh.material as THREE.Material)
  })
  for (const material of Object.values(m)) if (!used.has(material)) material.dispose()
  return {
    model,
    dispose: () => {
      const done = new Set<object>()
      model.traverse((o) => {
        const mesh = o as THREE.Mesh
        if (!mesh.isMesh) return
        for (const part of [mesh.geometry, ...([] as THREE.Material[]).concat(mesh.material)]) {
          if (done.has(part)) continue
          done.add(part)
          part.dispose()
        }
      })
    },
  }
}
