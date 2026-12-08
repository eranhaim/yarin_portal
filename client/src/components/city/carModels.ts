import * as THREE from 'three'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'
import { toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js'

// The player's cars before the concept car, built here from simple shapes (no model files, nothing to download): an
// old family sedan of the 80s (an old Toyota, with no logo), a hatchback, and a new sedan (see cars.ts for when each
// comes). Each car is drawn in its own side view: x runs from the rear bumper (0) to the front, y up from the road,
// z across (+z = the right side). The parts carry the names that PlayerCar looks for: the wheels WheelFrontL/R and
// WheelRearL/R, and the materials Paint, Headlight, Brakelight and License.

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
  /** How much narrower the windows are than the body, on each side. */
  tumble: number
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
  plates: { front: [number, number]; rear: [number, number] }
  paint: THREE.Material
  roofMat?: THREE.Material
  handleMat?: THREE.Material
  mirrorMat?: THREE.Material
  wheelFace: (wheel: THREE.Group, rim: number, face: number, m: Mats) => void
  extras: (add: Adder, m: Mats) => void
}

type Adder = (geometry: THREE.BufferGeometry, material: THREE.Material, x: number, y: number, z: number) => THREE.Mesh

function materials() {
  return {
    glass: new THREE.MeshStandardMaterial({ name: 'Glass', color: '#0f171c', roughness: 0.05, metalness: 0.4, envMapIntensity: 1.6 }),
    black: new THREE.MeshStandardMaterial({ name: 'Trim', color: '#17181b', roughness: 0.5 }),
    gloss: new THREE.MeshPhysicalMaterial({ name: 'Trim', color: '#0c0d0f', roughness: 0.18, clearcoat: 1, clearcoatRoughness: 0.05 }),
    gap: new THREE.MeshStandardMaterial({ name: 'Hardware', color: '#0a0a0b', roughness: 0.8 }),
    chrome: new THREE.MeshStandardMaterial({ name: 'Chrome', color: '#e2e6ea', metalness: 1, roughness: 0.15 }),
    tire: new THREE.MeshStandardMaterial({ name: 'Tire', color: '#1c1c1e', roughness: 0.92, side: THREE.DoubleSide }),
    rimBack: new THREE.MeshStandardMaterial({ name: 'Rim2', color: '#1a1b1d', roughness: 0.7 }),
    disc: new THREE.MeshStandardMaterial({ name: 'Disc', color: '#6d7074', metalness: 0.8, roughness: 0.45 }),
    head: new THREE.MeshStandardMaterial({ name: 'Headlight', color: '#f4f6f8', roughness: 0.08, metalness: 0.2 }),
    brake: new THREE.MeshStandardMaterial({ name: 'Brakelight', color: '#a3150f', roughness: 0.2 }),
    signal: new THREE.MeshStandardMaterial({ name: 'Signallight', color: '#e8922a', roughness: 0.25 }),
    plate: new THREE.MeshStandardMaterial({ name: 'License', roughness: 0.5 }),
    well: new THREE.MeshStandardMaterial({ name: 'Interior', color: '#09090a', roughness: 1 }),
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

/** A side view made solid across the car (centred on z = 0), with rounded edges that stay inside the side view (so the
 * lamps on the ends show). Smooth along the curves, sharp at the corners. */
function slab(shape: THREE.Shape, width: number, bevel: number) {
  const depth = Math.max(0.001, width - 2 * bevel)
  const g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel, bevelOffset: -bevel, bevelSegments: 2, curveSegments: 18 })
  g.translate(0, 0, -depth / 2)
  return toCreasedNormals(g, 0.6)
}

const rounded = (x: number, y: number, z: number, r: number) => new RoundedBoxGeometry(x, y, z, 2, r)

function wheel(name: string, x: number, z: number, s: Spec, m: Mats) {
  const group = new THREE.Group()
  group.name = name
  group.position.set(x, s.wheelR, z)
  const r = s.wheelR
  const w = s.tireW
  const rim = r * s.rim
  const tire: P[] = [
    [rim, -w / 2],
    [r - 0.04, -w / 2],
    [r - 0.01, -w / 2 + 0.02],
    [r, -w / 2 + 0.05],
    [r, w / 2 - 0.05],
    [r - 0.01, w / 2 - 0.02],
    [r - 0.04, w / 2],
    [rim, w / 2],
  ]
  group.add(new THREE.Mesh(new THREE.LatheGeometry(tire.map(([a, b]) => new THREE.Vector2(a, b)), 36).rotateX(Math.PI / 2), m.tire))
  // The inside of the rim is dark, so the face of the wheel stands out.
  group.add(new THREE.Mesh(new THREE.CylinderGeometry(rim, rim, w * 0.8, 28).rotateX(Math.PI / 2), m.rimBack))
  s.wheelFace(group, rim, Math.sign(z) * w * 0.36, m)
  return group
}

/** Spokes from the hub to the rim, on the outer face of the wheel. */
function spokes(wheel: THREE.Group, rim: number, face: number, count: number, width: number, metal: THREE.Material, m: Mats) {
  const out = Math.sign(face)
  wheel.add(new THREE.Mesh(new THREE.CylinderGeometry(rim * 0.62, rim * 0.62, 0.025, 24).rotateX(Math.PI / 2).translate(0, 0, face - out * 0.05), m.disc))
  for (let k = 0; k < count; k++) {
    const g = new THREE.BoxGeometry(width, rim * 0.86, 0.035).translate(0, rim * 0.5, 0).rotateZ((k / count) * Math.PI * 2).translate(0, 0, face)
    wheel.add(new THREE.Mesh(g, metal))
  }
  wheel.add(new THREE.Mesh(new THREE.TorusGeometry(rim - 0.012, 0.014, 6, 36).translate(0, 0, face), metal))
  wheel.add(new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.05, 0.05, 16).rotateX(Math.PI / 2).translate(0, 0, face + out * 0.01), metal))
}

function assemble(s: Spec, m: Mats) {
  const model = new THREE.Group()
  const car = new THREE.Group()
  // The side view's front (+x) turns to -z, where PlayerCar expects a car to look.
  car.rotation.y = Math.PI / 2
  model.add(car)
  const add: Adder = (geometry, material, x, y, z) => {
    const mesh = new THREE.Mesh(geometry, material)
    mesh.position.set(x, y, z)
    car.add(mesh)
    return mesh
  }
  const both = (fn: (side: 1 | -1) => void) => [1, -1].forEach((side) => fn(side as 1 | -1))
  const W = s.width
    const bevel = 0.04
  const archR = s.wheelR + 0.075
  const arches = [s.rear, s.front].map((x) => ({ x, cy: s.wheelR, r: archR }))
  add(slab(bodyShape(s.body, s.bottom, arches), W, bevel), s.paint, 0, 0, 0)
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
    add(new THREE.ExtrudeGeometry(well, { depth, bevelEnabled: false, curveSegments: 18 }).translate(0, 0, -depth / 2), m.well, 0, 0, 0)
  }

  const glassW = W - 2 * s.tumble
  add(slab(outline(s.glass), glassW, 0.03), m.glass, 0, 0, 0)
  add(slab(outline(s.roof), glassW + 0.03, 0.035), s.roofMat ?? s.paint, 0, 0, 0)
  const [bx, by0, by1] = s.bPillar
  both((side) => {
    add(slab(outline(s.pillar), 0.03, 0), s.roofMat ?? s.paint, 0, 0, side * (glassW / 2 + 0.005))
    add(new THREE.BoxGeometry(0.09, by1 - by0, 0.03), m.black, bx, (by0 + by1) / 2, side * (glassW / 2 + 0.005))
    add(rounded(0.12, 0.09, 0.16, 0.03), s.mirrorMat ?? s.paint, s.mirror[0], s.mirror[1], side * (W / 2 + 0.07))
    // Door lines, from above the wheel arch (where the door goes around it) up to the windows.
    for (const x of s.doors) {
      let low = s.bottom + 0.1
      for (const a of arches) {
        const dx = Math.abs(x - a.x)
        if (dx < archR) low = Math.max(low, a.cy + Math.sqrt(archR * archR - dx * dx) + 0.03)
      }
      const high = s.glass[0]![1] + 0.04
      if (high > low) add(new THREE.BoxGeometry(0.012, high - low, 0.012), m.gap, x, (low + high) / 2, side * W / 2)
    }
    for (const [x, y] of s.handles) add(rounded(0.15, 0.035, 0.03, 0.012), s.handleMat ?? m.chrome, x, y, side * (W / 2 + 0.008))
  })

  // The number plates. The plate picture is not flipped (glTF style), so the plane's v runs the other way.
  const plate = (x: number, y: number, turn: number) => {
    const g = new THREE.PlaneGeometry(0.52, 0.115)
    const uv = g.attributes.uv as THREE.BufferAttribute
    for (let i = 0; i < uv.count; i++) uv.setY(i, 1 - uv.getY(i))
    add(g.rotateY(turn), m.plate, x, y, 0)
  }
  plate(s.plates.front[0], s.plates.front[1], Math.PI / 2)
  plate(s.plates.rear[0], s.plates.rear[1], -Math.PI / 2)
  s.extras(add, m)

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
    tumble: 0.075,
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
      [2.12, 0.78],
      [1.45, 0.78],
    ],
    mirror: [2.72, 0.915],
    mirrorMat: m.black,
    plates: { front: [L + 0.102, 0.38], rear: [-0.004, 0.545] },
    paint: new THREE.MeshStandardMaterial({ name: 'Paint', color: '#c8b48c', roughness: 0.5, metalness: 0.15 }),
    wheelFace: (wheel, rim, face, mm) => {
      // A full wheel cover with slots (so the turning shows), and a chrome cap.
      const out = Math.sign(face)
      const cover = new THREE.MeshStandardMaterial({ name: 'Rim', color: '#b8bdc3', metalness: 0.7, roughness: 0.35 })
      wheel.add(new THREE.Mesh(new THREE.CylinderGeometry(rim * 0.98, rim, 0.03, 28).rotateX(Math.PI / 2).translate(0, 0, face), cover))
      for (let k = 0; k < 8; k++) {
        const g = new THREE.BoxGeometry(0.03, 0.06, 0.012).translate(0, rim * 0.68, 0).rotateZ((k / 8) * Math.PI * 2).translate(0, 0, face + out * 0.016)
        wheel.add(new THREE.Mesh(g, mm.gap))
      }
      wheel.add(new THREE.Mesh(new THREE.CylinderGeometry(rim * 0.3, rim * 0.34, 0.04, 20).rotateX(Math.PI / 2).translate(0, 0, face + out * 0.02), mm.chrome))
    },
    extras: (add, mm) => {
      // Chrome bumpers, a grille with chrome bars, square lights.
      add(rounded(0.14, 0.15, W + 0.04, 0.04), mm.chrome, L + 0.03, 0.38, 0)
      add(rounded(0.14, 0.15, W + 0.04, 0.04), mm.chrome, -0.03, 0.4, 0)
      add(new THREE.BoxGeometry(0.03, 0.15, W * 0.46), mm.black, L + 0.004, 0.62, 0)
      for (const y of [0.58, 0.62, 0.66]) add(new THREE.BoxGeometry(0.012, 0.012, W * 0.46), mm.chrome, L + 0.02, y, 0)
      for (const side of [1, -1]) {
        add(new THREE.BoxGeometry(0.03, 0.14, 0.3), mm.head, L + 0.006, 0.62, side * (W / 2 - 0.27))
        add(new THREE.BoxGeometry(0.03, 0.12, 0.09), mm.signal, L + 0.006, 0.62, side * (W / 2 - 0.06))
        add(new THREE.BoxGeometry(0.03, 0.17, 0.42), mm.brake, -0.006, 0.7, side * (W / 2 - 0.27))
        // A black rubber strip along the side.
        add(new THREE.BoxGeometry(L - 0.3, 0.035, 0.02), mm.black, L / 2, 0.7, side * (W / 2 + 0.005))
      }
      add(new THREE.CylinderGeometry(0.03, 0.03, 0.2, 12).rotateZ(Math.PI / 2), mm.gap, 0.04, 0.25, 0.45)
      // A long radio aerial on the front wing.
      add(new THREE.CylinderGeometry(0.003, 0.006, 0.75, 6).rotateZ(0.12), mm.black, 3.0, 0.8 + 0.37, W / 2 - 0.1)
    },
  }
}

/** A hatchback of the 2000s: a short nose, a high roof, a sloped tailgate, alloy wheels. */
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
    tumble: 0.09,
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
    mirror: [2.58, 0.95],
    handleMat: m.black,
    plates: { front: [L + 0.004, 0.44], rear: [-0.004, 0.56] },
    paint: new THREE.MeshPhysicalMaterial({ name: 'Paint', color: '#2a62a8', metalness: 0.55, roughness: 0.32, clearcoat: 1, clearcoatRoughness: 0.06 }),
    wheelFace: (wheel, rim, face, mm) => {
      spokes(wheel, rim, face, 5, 0.06, new THREE.MeshStandardMaterial({ name: 'Rim', color: '#c9cdd2', metalness: 0.9, roughness: 0.25 }), mm)
    },
    extras: (add, mm) => {
      add(new THREE.BoxGeometry(0.04, 0.12, W * 0.56), mm.black, L - 0.025, 0.33, 0)
      add(new THREE.BoxGeometry(0.04, 0.07, W * 0.36), mm.black, L - 0.035, 0.6, 0)
      add(new THREE.BoxGeometry(0.05, 0.1, W * 0.9), mm.black, 0.005, 0.3, 0)
      // The third brake light under the spoiler.
      add(new THREE.BoxGeometry(0.03, 0.025, 0.3), mm.brake, 0.5, 1.47, 0)
      for (const side of [1, -1]) {
        add(rounded(0.3, 0.12, 0.34, 0.04), mm.head, 3.8, 0.66, side * (W / 2 - 0.24))
        add(rounded(0.08, 0.28, 0.2, 0.03), mm.brake, 0.01, 0.84, side * (W / 2 - 0.12))
      }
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
    rim: 0.7,
    rear: 0.98,
    front: 3.8,
    bottom: 0.17,
    tumble: 0.11,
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
    mirror: [3.0, 0.91],
    paint: new THREE.MeshPhysicalMaterial({ name: 'Paint', color: '#eceef0', metalness: 0.25, roughness: 0.28, clearcoat: 1, clearcoatRoughness: 0.04 }),
    roofMat: m.gloss,
    mirrorMat: m.gloss,
    plates: { front: [L + 0.004, 0.44], rear: [-0.004, 0.6] },
    wheelFace: (wheel, rim, face, mm) => {
      spokes(wheel, rim, face, 10, 0.035, new THREE.MeshStandardMaterial({ name: 'Rim', color: '#4a4e55', metalness: 0.8, roughness: 0.3 }), mm)
    },
    extras: (add, mm) => {
      add(rounded(0.06, 0.24, 0.78, 0.03), mm.gloss, L - 0.03, 0.44, 0)
      add(new THREE.BoxGeometry(0.012, 0.012, 0.8), mm.chrome, L, 0.565, 0)
      add(new THREE.BoxGeometry(0.05, 0.12, W * 0.8), mm.gloss, 0.01, 0.3, 0)
      // The light bar across the back.
      add(new THREE.BoxGeometry(0.03, 0.035, W - 0.3), mm.brake, -0.004, 0.9, 0)
      for (const side of [1, -1]) {
        add(rounded(0.24, 0.09, 0.42, 0.03), mm.head, 4.6, 0.63, side * (W / 2 - 0.3))
        add(rounded(0.26, 0.06, 0.47, 0.025), mm.gloss, 4.59, 0.585, side * (W / 2 - 0.3))
        add(new THREE.BoxGeometry(0.04, 0.1, 0.22), mm.gloss, L - 0.01, 0.3, side * (W / 2 - 0.25))
        add(rounded(0.06, 0.11, 0.36, 0.02), mm.brake, 0.01, 0.88, side * (W / 2 - 0.2))
        add(new THREE.BoxGeometry(0.03, 0.06, 0.16), mm.chrome, -0.005, 0.3, side * 0.55)
      }
    },
  }
}

const SPECS = [oldSedan, hatchback, newSedan]

/** The player's car for a tier below the concept car. Returns the model and a function that frees it. */
export function makeCar(tier: number): { model: THREE.Group; dispose: () => void } {
  const m = materials()
  const spec = SPECS[Math.max(0, Math.min(SPECS.length - 1, tier))]!(m)
  const model = assemble(spec, m)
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
