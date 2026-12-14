import { useFrame, useLoader } from '@react-three/fiber'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import * as THREE from 'three'
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { ROAD, seeded, type CityLayout } from './layout'
import { cityMaterials, wind } from './materials'
import { TRAFFIC_CAR_URLS } from './assets'
import { withMeshopt } from './PlayerCar'
import { CROSS_HALF, parkingBays } from './Street'
import { STOP_LINE, type Signals } from './Signals'

// Life on the street: palms, trees, lamps, benches, cafe tables, parked cars and traffic. All instanced.

type Placement = { position: THREE.Vector3; rotation: number; scale: number }

/** One geometry at many places. */
function Instances({ geometry, material, places, castShadow = true, receiveShadow = false }: { geometry: THREE.BufferGeometry; material: THREE.Material; places: Placement[]; castShadow?: boolean; receiveShadow?: boolean }) {
  const ref = useRef<THREE.InstancedMesh>(null)
  useEffect(() => {
    const mesh = ref.current
    if (!mesh) return
    const dummy = new THREE.Object3D()
    places.forEach((p, i) => {
      dummy.position.copy(p.position)
      dummy.rotation.set(0, p.rotation, 0)
      dummy.scale.setScalar(p.scale)
      dummy.updateMatrix()
      mesh.setMatrixAt(i, dummy.matrix)
    })
    mesh.instanceMatrix.needsUpdate = true
    mesh.computeBoundingSphere()
  }, [places])
  return <instancedMesh ref={ref} args={[geometry, material, Math.max(1, places.length)]} castShadow={castShadow} receiveShadow={receiveShadow} frustumCulled={false} />
}

const strip = (g: THREE.BufferGeometry) => {
  const c = g.index ? g.toNonIndexed() : g
  for (const name of Object.keys(c.attributes)) if (!['position', 'normal', 'uv'].includes(name)) c.deleteAttribute(name)
  return c
}

function palmParts() {
  const random = seeded(404)
  const HEIGHT = 8.4
  // A slightly leaning trunk, thicker at the foot.
  const path = new THREE.CatmullRomCurve3([new THREE.Vector3(0, 0, 0), new THREE.Vector3(0.12, HEIGHT * 0.4, 0.05), new THREE.Vector3(0.36, HEIGHT * 0.78, 0.1), new THREE.Vector3(0.5, HEIGHT, 0.12)])
  const trunk = new THREE.TubeGeometry(path, 14, 0.15, 9)
  const pos = trunk.attributes.position as THREE.BufferAttribute
  for (let i = 0; i < pos.count; i++) {
    const t = pos.getY(i) / HEIGHT
    const c = path.getPointAt(Math.min(1, Math.max(0, t)))
    const k = 1.35 - t * 0.5 + (Math.sin(t * 90) > 0 ? 0.05 : 0) + (t > 0.93 ? 0.35 : 0)
    pos.setX(i, c.x + (pos.getX(i) - c.x) * k)
    pos.setZ(i, c.z + (pos.getZ(i) - c.z) * k)
  }
  trunk.computeVertexNormals()
  // Fronds: long bent cards in three rings.
  const fronds: THREE.BufferGeometry[] = []
  const COUNT = 26
  for (let i = 0; i < COUNT; i++) {
    const ringIndex = i % 3
    const length = 3.3 + random() * 0.7
    const g = new THREE.PlaneGeometry(length, 1.15, 7, 1)
    g.translate(length / 2, 0, 0)
    g.rotateX(-Math.PI / 2 + (random() - 0.5) * 0.5)
    const p = g.attributes.position as THREE.BufferAttribute
    const lift = [0.95, 0.42, -0.1][ringIndex]! + (random() - 0.5) * 0.25
    const droop = [0.17, 0.2, 0.24][ringIndex]!
    for (let k = 0; k < p.count; k++) {
      const x = p.getX(k)
      p.setY(k, p.getY(k) + x * lift - x * x * droop)
      p.setX(k, x * (0.9 - Math.abs(lift) * 0.12))
      // A fold along the spine gives each leaf two sides of light.
      p.setY(k, p.getY(k) - Math.abs(p.getZ(k)) * 0.35)
    }
    g.computeVertexNormals()
    g.rotateY((i / COUNT) * Math.PI * 2 * 2.618)
    g.translate(0.5, HEIGHT, 0.12)
    fronds.push(g)
  }
  return { trunk: strip(trunk), crown: mergeGeometries(fronds.map(strip))! }
}

function treeParts() {
  const random = seeded(808)
  const trunk = new THREE.CylinderGeometry(0.13, 0.22, 2.6, 8).translate(0, 1.3, 0)
  const cards: THREE.BufferGeometry[] = []
  for (let i = 0; i < 26; i++) {
    const size = 1.7 + random() * 1.1
    const a = random() * Math.PI * 2
    const r = Math.sqrt(random()) * 1.55
    const g = new THREE.PlaneGeometry(size, size)
    g.rotateY(random() * Math.PI)
    g.rotateX((random() - 0.5) * 1.5)
    g.translate(Math.cos(a) * r, 3.4 + (random() - 0.35) * 1.8, Math.sin(a) * r)
    // Normals from the middle of the crown, so it is lit like a round mass.
    const p = g.attributes.position as THREE.BufferAttribute
    const n = g.attributes.normal as THREE.BufferAttribute
    for (let k = 0; k < p.count; k++) {
      const v = new THREE.Vector3(p.getX(k), p.getY(k) - 3.2, p.getZ(k)).normalize()
      n.setXYZ(k, v.x, v.y, v.z)
    }
    cards.push(g)
  }
  return { trunk: strip(trunk), crown: mergeGeometries(cards.map(strip))! }
}

function lampParts() {
  const pole = new THREE.CylinderGeometry(0.06, 0.1, 7.6, 8).translate(0, 3.8, 0)
  const arm = new THREE.CylinderGeometry(0.045, 0.045, 2.2, 6).rotateZ(Math.PI / 2 - 0.12).translate(-1.05, 7.62, 0)
  const base = new THREE.CylinderGeometry(0.17, 0.2, 0.5, 8).translate(0, 0.25, 0)
  return {
    metal: mergeGeometries([pole, arm, base].map(strip))!,
    light: strip(new THREE.BoxGeometry(0.85, 0.07, 0.28).translate(-1.95, 7.68, 0)),
  }
}

function benchParts() {
  return mergeGeometries(
    [
      new THREE.BoxGeometry(0.5, 0.07, 1.9).translate(0, 0.46, 0),
      new THREE.BoxGeometry(0.07, 0.42, 1.9).translate(0.24, 0.72, 0),
      new THREE.BoxGeometry(0.4, 0.44, 0.08).translate(0, 0.22, 0.75),
      new THREE.BoxGeometry(0.4, 0.44, 0.08).translate(0, 0.22, -0.75),
    ].map(strip),
  )!
}

/** A cafe table on the sidewalk: a round top, two chairs and a parasol (the canopy is a separate, colored mesh). */
function cafeParts() {
  const chair = (z: number, turn: number) =>
    [
      new THREE.BoxGeometry(0.42, 0.04, 0.42).translate(0, 0.46, 0),
      new THREE.BoxGeometry(0.42, 0.42, 0.035).translate(0, 0.7, 0.2),
      ...[-1, 1].flatMap((x) => [-1, 1].map((y) => new THREE.CylinderGeometry(0.016, 0.016, 0.46, 5).translate(x * 0.18, 0.23, y * 0.18))),
    ].map((g) => g.rotateY(turn).translate(0, 0, z))
  const frame = [
    new THREE.CylinderGeometry(0.36, 0.36, 0.035, 18).translate(0, 0.74, 0),
    new THREE.CylinderGeometry(0.035, 0.05, 0.72, 6).translate(0, 0.36, 0),
    new THREE.CylinderGeometry(0.2, 0.22, 0.03, 10).translate(0, 0.015, 0),
    new THREE.CylinderGeometry(0.022, 0.022, 2.3, 5).translate(0, 1.15, 0),
    ...chair(0.72, 0),
    ...chair(-0.72, Math.PI),
  ]
  // A parasol of eight panels, a little dished, with a short skirt.
  const canopy = new THREE.ConeGeometry(1.3, 0.42, 8, 1, true).translate(0, 2.42, 0)
  const skirt = new THREE.CylinderGeometry(1.3, 1.3, 0.16, 8, 1, true).translate(0, 2.13, 0)
  return { frame: mergeGeometries(frame.map(strip))!, canopy: mergeGeometries([canopy, skirt].map(strip))! }
}

/** The square of soil and grate around a tree on the sidewalk. */
const pitGeometry = () => strip(new THREE.BoxGeometry(1.5, 0.03, 1.5).translate(0, 0.015, 0))

const WOOD = new THREE.MeshStandardMaterial({ color: '#8a6a48', roughness: 0.8 })
const BISTRO = new THREE.MeshStandardMaterial({ color: '#3b3a36', roughness: 0.5, metalness: 0.55 })
const CANVAS = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.9, side: THREE.DoubleSide })
const SOIL = new THREE.MeshStandardMaterial({ color: '#6e5d4b', roughness: 1 })
/** Parasol colors: the colors of the awnings, softer. */
const PARASOLS = ['#f1ebdf', '#c4553f', '#2f7470', '#e0b04e', '#f1ebdf', '#3d5f82']

/** Like Instances, with a color for each place. */
function ColoredInstances({ geometry, material, places, colors }: { geometry: THREE.BufferGeometry; material: THREE.Material; places: Placement[]; colors: string[] }) {
  const ref = useRef<THREE.InstancedMesh>(null)
  useEffect(() => {
    const mesh = ref.current
    if (!mesh) return
    const dummy = new THREE.Object3D()
    const c = new THREE.Color()
    places.forEach((p, i) => {
      dummy.position.copy(p.position)
      dummy.rotation.set(0, p.rotation, 0)
      dummy.scale.setScalar(p.scale)
      dummy.updateMatrix()
      mesh.setMatrixAt(i, dummy.matrix)
      mesh.setColorAt(i, c.set(colors[i % colors.length]!))
    })
    mesh.instanceMatrix.needsUpdate = true
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
    mesh.computeBoundingSphere()
  }, [places, colors])
  return <instancedMesh ref={ref} args={[geometry, material, Math.max(1, places.length)]} castShadow frustumCulled={false} />
}

/** Places along a part of the avenue. The avenue runs to -Z, so Z is a good measure of the way along it. */
const inRange = ([from, to]: [number, number]) => (p: Placement) => -p.position.z > from && -p.position.z < to

export function StreetLife({ layout, range, reducedMotion = false }: { layout: CityLayout; range: [number, number]; reducedMotion?: boolean }) {
  const m = cityMaterials()
  // The wind clock of the leaves. It stays still with reduced motion.
  useFrame(({ clock }) => {
    if (!reducedMotion) wind.value = clock.elapsedTime
  })
  const parts = useMemo(() => ({ palm: palmParts(), tree: treeParts(), lamp: lampParts(), bench: benchParts(), cafe: cafeParts(), pit: pitGeometry() }), [])
  const places = useMemo(() => {
    const random = seeded(515)
    const free = (d: number, margin: number) => !layout.crossings.some((c) => Math.abs(c - d) < CROSS_HALF + margin)
    const at = (d: number, offset: number, scale = 1, rotation = random() * Math.PI * 2, y = 0.16): Placement => ({ position: layout.point(d, offset, y), rotation, scale })
    const from = -60
    const to = layout.length + 120
    const palms: Placement[] = []
    const trees: Placement[] = []
    const lamps: Placement[] = []
    const benches: Placement[] = []
    const pits: Placement[] = []
    const cafes: Placement[] = []
    // The gate of a closed district stands on the median; palms keep away from it.
    const gates = layout.spans.map((s) => s.from + 4)
    for (let d = from; d < to; d += 15) if (free(d, 7) && !gates.some((g) => d > g - 46 && d < g + 3)) palms.push(at(d, 0, 0.92 + random() * 0.32))
    for (const side of [-1, 1]) {
      for (let d = from + (side > 0 ? 5 : 12); d < to; d += 17) {
        if (!free(d, 4)) continue
        // Keep the view to the mission signs open.
        if (side > 0 && layout.missionAt.some((a) => d > a - 26 && d < a + 5)) continue
        const palm = Math.round(d / 17) % 2 === 0
        const offset = side * (ROAD.half + (palm ? 1.5 : 1.7))
        if (palm) palms.push(at(d, offset, 0.78 + random() * 0.28))
        else trees.push(at(d, offset, 0.9 + random() * 0.35))
        pits.push({ position: layout.point(d, offset, 0.16), rotation: layout.frame(d).angle, scale: 1 })
      }
      // Cafe tables in front of the shops, in pairs, here and there.
      for (let d = from + (side > 0 ? 20 : 7); d < to; d += 26) {
        if (!free(d, 6) || random() > 0.6) continue
        if (side > 0 && layout.missionAt.some((a) => d > a - 30 && d < a + 8)) continue
        const f = layout.frame(d)
        for (const k of [0, 3.1]) cafes.push({ position: layout.point(d + k, side * (ROAD.half + 4.3), 0.16), rotation: f.angle + (random() - 0.5) * 0.5, scale: 1 })
      }
      for (let d = from + 9; d < to; d += 34) {
        if (!free(d, 3)) continue
        const f = layout.frame(d)
        lamps.push({ position: layout.point(d, side * (ROAD.half + 0.7), 0.16), rotation: f.angle + (side > 0 ? 0 : Math.PI), scale: 1 })
        benches.push({ position: layout.point(d + 8, side * (ROAD.half + 3.4), 0.16), rotation: f.angle + (side > 0 ? 0 : Math.PI), scale: 1 })
      }
    }
    const near = inRange(range)
    return { palms: palms.filter(near), trees: trees.filter(near), lamps: lamps.filter(near), benches: benches.filter(near), pits: pits.filter(near), cafes: cafes.filter(near) }
  }, [layout, range])
  return (
    <>
      <Instances geometry={parts.palm.trunk} material={m.trunk} places={places.palms} />
      <Instances geometry={parts.palm.crown} material={m.palm} places={places.palms} />
      <Instances geometry={parts.tree.trunk} material={m.bark} places={places.trees} />
      <Instances geometry={parts.tree.crown} material={m.leaves} places={places.trees} />
      <Instances geometry={parts.lamp.metal} material={m.metal} places={places.lamps} />
      <Instances geometry={parts.lamp.light} material={m.lamp} places={places.lamps} castShadow={false} />
      <Instances geometry={parts.bench} material={WOOD} places={places.benches} />
      <Instances geometry={parts.pit} material={SOIL} places={places.pits} castShadow={false} receiveShadow />
      <Instances geometry={parts.cafe.frame} material={BISTRO} places={places.cafes} />
      <ColoredInstances geometry={parts.cafe.canopy} material={CANVAS} places={places.cafes} colors={PARASOLS} />
    </>
  )
}

// ---------- Other cars ----------

const PAINTS = ['#d8dadd', '#2b2f35', '#8c9298', '#7b2028', '#24405e', '#e9e6df', '#3d4a3f', '#b08a4a'].map((c) => new THREE.Color(c))
// The lights of the cars are brighter than white when they are on, so they glow.
const TAIL = { off: new THREE.Color(0.22, 0.02, 0.02), on: new THREE.Color(1.5, 0.07, 0.04), brake: new THREE.Color(6, 0.35, 0.2) }
const HEAD = { off: new THREE.Color(0.5, 0.52, 0.56), on: new THREE.Color(1.8, 1.8, 1.9) }

// The traffic and the parked cars use one light car model, in many places at once.
const CAR_LAYERS = ['paint', 'glass', 'dark', 'tail', 'head'] as const
type CarLayers = Record<(typeof CAR_LAYERS)[number], THREE.BufferGeometry>
const trafficCache = new WeakMap<GLTF, CarLayers>()

/**
 * A light copy of a car (public/car/<name>-lod.glb, made by tools/cars), as five plain geometries in car space:
 * driving toward -Z, wheels on y = 0, centered.
 */
function trafficCar(gltf: GLTF): CarLayers {
  const cached = trafficCache.get(gltf)
  if (cached) return cached
  gltf.scene.updateMatrixWorld(true)
  const plain = {} as CarLayers
  for (const name of CAR_LAYERS) {
    const mesh = gltf.scene.getObjectByName(name) as THREE.Mesh | undefined
    const g = new THREE.BufferGeometry()
    if (mesh) {
      // The file stores small integers (quantized); here they become plain meters.
      for (const attribute of ['position', 'normal'] as const) {
        const a = mesh.geometry.getAttribute(attribute)
        const values = new Float32Array(a.count * 3)
        for (let i = 0; i < a.count; i++) values.set([a.getX(i), a.getY(i), a.getZ(i)], i * 3)
        g.setAttribute(attribute, new THREE.BufferAttribute(values, 3))
      }
      g.setIndex(mesh.geometry.getIndex())
      g.applyMatrix4(mesh.matrixWorld)
      g.normalizeNormals()
    }
    plain[name] = g
  }
  // Which way it faces: the headlights are at the front.
  const center = (g: THREE.BufferGeometry) => {
    g.computeBoundingBox()
    return g.boundingBox!.getCenter(new THREE.Vector3())
  }
  const forward = center(plain.head).sub(center(plain.tail)).setY(0).normalize()
  const all = new THREE.Box3()
  const turn = new THREE.Matrix4().makeRotationY(Math.atan2(forward.x, forward.z) + Math.PI)
  for (const g of Object.values(plain)) {
    g.applyMatrix4(turn)
    g.computeBoundingBox()
    all.union(g.boundingBox!)
  }
  const middle = all.getCenter(new THREE.Vector3())
  for (const g of Object.values(plain)) g.translate(-middle.x, -all.min.y, -middle.z)
  trafficCache.set(gltf, plain)
  return plain
}

// How the cars drive: each keeps a safe gap behind the car or the red light ahead of it, and speeds up or brakes
// smoothly (the "intelligent driver model" of traffic research). So no car drives into another, and none waits for ever.
const CAR = 4.5
/** The gap to the car ahead when standing, and the time behind it when moving. */
const STILL_GAP = 2.2
const HEADWAY = 1.3
const ACCEL = 1.5
const BRAKE = 2.8

type Car = { d: number; v: number; v0: number; paint: number; model: number; out: boolean; through: number; braking: boolean }
type Lane = { offset: number; dir: 1 | -1; cars: Car[] }

/** The inner lane of the customer's side, and both lanes of the other side. The customer's own lane stays free. */
const LANES: { offset: number; dir: 1 | -1 }[] = [
  { offset: ROAD.innerLane, dir: 1 },
  { offset: -ROAD.innerLane, dir: -1 },
  { offset: -ROAD.lane + 0.6, dir: -1 },
]

function acceleration(v: number, v0: number, gap: number, closing: number) {
  const wanted = STILL_GAP + Math.max(0, v * HEADWAY + (v * closing) / (2 * Math.sqrt(ACCEL * BRAKE)))
  return Math.max(-9, ACCEL * (1 - (v / v0) ** 4 - (wanted / Math.max(gap, 0.05)) ** 2))
}

/** Meters from the front of a car to the stop line where it must stand, or Infinity if it may go on. */
function stopAhead(car: Car, dir: 1 | -1, s: Signals) {
  const front = car.d * dir + CAR / 2
  const n = s.crossings.length
  for (let j = 0; j < n; j++) {
    const i = dir > 0 ? j : n - 1 - j
    const gap = s.crossings[i]! * dir - STOP_LINE - front
    if (gap < -0.6) continue
    const light = s.light[i]
    if (light === 'green' || car.through === i) return Infinity
    // On yellow a car that is too close to stop goes on.
    if (light === 'yellow' && gap < (car.v * car.v) / (2 * BRAKE) + 1) {
      car.through = i
      return Infinity
    }
    return gap
  }
  return Infinity
}

/** Within this distance of the camera and in its view, a car never appears or disappears. */
const SEEN = 230

/** density: the part of the cars that drive (lower on slow devices). A change takes effect as cars leave and come. */
export function Traffic({ layout, range, signals, density = 1 }: { layout: CityLayout; range: [number, number]; signals: Signals; density?: number }) {
  const gltfs = useLoader(GLTFLoader, TRAFFIC_CAR_URLS, withMeshopt)
  // One set of five layers for each kind of car.
  const kinds = useMemo(() => gltfs.map(trafficCar), [gltfs])
  const materials = useMemo(
    () => ({
      // Plain metallic paint: the far cars do not need the clear coat of the player's car.
      paint: new THREE.MeshStandardMaterial({ roughness: 0.3, metalness: 0.45, envMapIntensity: 1.2 }),
      glass: new THREE.MeshStandardMaterial({ color: '#0b0f14', roughness: 0.06, metalness: 0.5, envMapIntensity: 1.6 }),
      dark: new THREE.MeshStandardMaterial({ color: '#0e1013', roughness: 0.8 }),
      // The lights take their color from each car: on, off or braking.
      tail: new THREE.MeshBasicMaterial(),
      head: new THREE.MeshBasicMaterial(),
    }),
    [],
  )
  // The first share places the cars; later shares only change how many come back.
  const [first] = useState(density)
  const share = useRef(density)
  useEffect(() => {
    share.current = density
  }, [density])
  const { parked, lanes } = useMemo(() => {
    const random = seeded(99)
    // Parked cars in about two of three bays, each a little differently.
    const parked: { matrix: THREE.Matrix4; at: THREE.Vector3; paint: number; model: number }[] = []
    const q = new THREE.Quaternion()
    const up = new THREE.Vector3(0, 1, 0)
    for (const d of parkingBays(layout, range[0], range[1])) {
      if (random() > 0.64) continue
      const at = d + (random() - 0.5) * 0.9
      const position = layout.point(at, -ROAD.half + 1.1 + (random() - 0.5) * 0.16, 0)
      const angle = layout.frame(at).angle + Math.PI + (random() - 0.5) * 0.05
      const scale = 0.98 + random() * 0.05
      parked.push({ matrix: new THREE.Matrix4().compose(position, q.setFromAxisAngle(up, angle), new THREE.Vector3(scale, scale, scale)), at: position, paint: Math.floor(random() * PAINTS.length), model: Math.floor(random() * kinds.length) })
    }
    // Moving cars spread along the part of the avenue that is built.
    const length = range[1] - range[0]
    const lanes: Lane[] = LANES.map((lane) => {
      const count = Math.max(2, Math.round(length / 46))
      // The driving cars are spread evenly between the others.
      const driving = Math.max(1, Math.round(count * first))
      const cars = Array.from({ length: count }, (_, k): Car => {
        const v0 = 10 + random() * 3.5
        const d = range[0] + ((k + 0.5 + (random() - 0.5) * 0.5) / count) * length
        return { d, v: v0, v0, paint: Math.floor(random() * PAINTS.length), model: Math.floor(random() * kinds.length), out: Math.floor(((k + 1) * driving) / count) === Math.floor((k * driving) / count), through: -1, braking: false }
      })
      return { ...lane, cars }
    })
    return { parked, lanes }
  }, [layout, range, first, kinds.length])

  // How many cars of each kind there are: a kind's meshes hold that many.
  const capacity = useMemo(() => {
    const counts = kinds.map(() => 0)
    for (const p of parked) counts[p.model]!++
    for (const lane of lanes) for (const car of lane.cars) counts[car.model]!++
    return counts
  }, [kinds, parked, lanes])
  const refs = useRef<(THREE.InstancedMesh | null)[][]>([])
  const tools = useMemo(() => ({ frustum: new THREE.Frustum(), view: new THREE.Matrix4(), sphere: new THREE.Sphere(new THREE.Vector3(), 5), matrix: new THREE.Matrix4(), q: new THREE.Quaternion(), up: new THREE.Vector3(0, 1, 0), one: new THREE.Vector3(1, 1, 1), at: new THREE.Vector3() }), [])

  // The colors exist from the start, so the shaders that Prepare makes are the ones that draw them.
  useLayoutEffect(() => {
    capacity.forEach((count, kind) => {
      for (const i of [0, 3, 4]) {
        const mesh = refs.current[kind]?.[i]
        if (mesh) mesh.instanceColor ??= new THREE.InstancedBufferAttribute(new Float32Array(Math.max(1, count) * 3), 3)
      }
    })
  }, [capacity])

  useFrame(({ camera }, delta) => {
    const { frustum, view, sphere, matrix, q, up, one, at } = tools
    view.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
    frustum.setFromProjectionMatrix(view)
    const inView = (p: THREE.Vector3) => {
      sphere.center.copy(p)
      return frustum.intersectsSphere(sphere)
    }
    const seen = (d: number, offset: number) => {
      const p = layout.point(d, offset, 1)
      return inView(p) && p.distanceTo(camera.position) < SEEN
    }

    // Drive, in small steps: one long frame must not throw a car into the one ahead.
    const time = Math.min(delta, 0.25)
    const steps = Math.ceil(time / (1 / 30))
    for (const lane of lanes) {
      const { dir, cars } = lane
      for (let k = 0; k < steps; k++) {
        const h = time / steps
        cars.sort((a, b) => (b.d - a.d) * dir)
        let lead: Car | undefined
        for (const car of cars) {
          if (car.out) continue
          let gap = Infinity
          let closing = 0
          if (lead) {
            gap = (lead.d - car.d) * dir - CAR
            closing = car.v - lead.v
          }
          // A red light is a car that stands a little before the line.
          const line = stopAhead(car, dir, signals)
          if (line + STILL_GAP - 0.8 < gap) {
            gap = Math.max(0.05, line + STILL_GAP - 0.8)
            closing = car.v
          }
          const a = acceleration(car.v, car.v0, gap, closing)
          car.v = Math.max(0, car.v + a * h)
          // And for sure: never into the car ahead, never over the line at red.
          let move = car.v * h
          if (lead) move = Math.min(move, Math.max(0, (lead.d - car.d) * dir - CAR - 0.5))
          move = Math.min(move, Math.max(0, line + 0.3))
          if (move < car.v * h - 0.01) car.v = move / h
          car.d += dir * move
          car.braking = a < -0.8 || car.v < 0.5
          lead = car
        }
      }
      // At the end of the built street a car leaves, and comes back at its start, where nobody sees it.
      const exit = dir > 0 ? range[1] : range[0]
      const entry = dir > 0 ? range[0] : range[1]
      let last: Car | undefined
      for (const car of cars) {
        if (car.out) continue
        const past = (car.d - exit) * dir
        if ((past > 0 && (past > 40 || !seen(car.d, lane.offset))) || (car.d - entry) * dir < -80) car.out = true
        else if (!last || car.d * dir < last.d * dir) last = car
      }
      const driving = cars.reduce((n, c) => n + (c.out ? 0 : 1), 0)
      const waiting = driving < Math.round(cars.length * share.current) ? cars.find((c) => c.out) : undefined
      const room = last ? (last.d - entry) * dir - CAR : Infinity
      if (waiting && room > STILL_GAP + (last?.v ?? 0) * HEADWAY + 8 && !seen(entry, lane.offset)) {
        Object.assign(waiting, { out: false, d: entry, v: last ? Math.min(waiting.v0, last.v + 1) : waiting.v0, through: -1 })
      }
    }

    // Only the cars in view are drawn (and cast shadows): the meshes hold them in their first places.
    const drawn = capacity.map(() => 0)
    const put = (kind: number, m: THREE.Matrix4, color: THREE.Color, back: THREE.Color, front: THREE.Color) => {
      const meshes = refs.current[kind]
      const [paint, , , tail, head] = meshes ?? []
      if (!meshes || !paint || !tail || !head) return
      const n = drawn[kind]!
      for (const mesh of meshes) mesh?.setMatrixAt(n, m)
      paint.setColorAt(n, color)
      tail.setColorAt(n, back)
      head.setColorAt(n, front)
      drawn[kind] = n + 1
    }
    for (const p of parked) if (inView(p.at)) put(p.model, p.matrix, PAINTS[p.paint]!, TAIL.off, HEAD.off)
    for (const lane of lanes) {
      for (const car of lane.cars) {
        if (car.out) continue
        const f = layout.frame(car.d)
        at.copy(f.position).addScaledVector(f.right, lane.offset).setY(0)
        if (!inView(at)) continue
        matrix.compose(at, q.setFromAxisAngle(up, f.angle + (lane.dir > 0 ? 0 : Math.PI)), one)
        put(car.model, matrix, PAINTS[car.paint]!, car.braking ? TAIL.brake : TAIL.on, HEAD.on)
      }
    }
    refs.current.forEach((meshes, kind) => {
      for (const mesh of meshes ?? []) {
        if (!mesh) continue
        mesh.count = drawn[kind] ?? 0
        mesh.instanceMatrix.needsUpdate = true
        if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
      }
    })
  })

  return (
    <>
      {kinds.flatMap((geometry, kind) =>
        CAR_LAYERS.map((layer, i) => (
          <instancedMesh
            key={`${kind}-${i}-${capacity[kind]}`}
            ref={(mesh) => {
              ;(refs.current[kind] ??= [])[i] = mesh
            }}
            args={[geometry[layer], materials[layer], Math.max(1, capacity[kind] ?? 0)]}
            castShadow={i === 0}
            frustumCulled={false}
          />
        )),
      )}
    </>
  )
}
