import { useFrame } from '@react-three/fiber'
import { useLayoutEffect, useMemo, useRef } from 'react'
import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { ROAD, type CityLayout } from './layout'
import { cityMaterials } from './materials'
import { CROSS_HALF } from './Street'

// The traffic lights of the crossings: one clock for the lights and for the cars that stop at them.

export type Light = 'green' | 'yellow' | 'red'

/** The stop line of the avenue is this far before the middle of a crossing (see Street.tsx). */
export const STOP_LINE = CROSS_HALF + 5

// One cycle: the avenue goes, then the people cross it.
const GREEN = 16
const YELLOW = 3
const CLEAR = 1.5
const WALK = 9
const CYCLE = GREEN + YELLOW + CLEAR + WALK + CLEAR

export type Signals = {
  /** The crossings, along the avenue. */
  crossings: number[]
  /** The light of the avenue at each crossing. */
  light: Light[]
  /** People may cross the avenue at each crossing. */
  walk: boolean[]
  /** Crossings on the customer's drive: always green, so the car never waits or drives through a red light. */
  held: boolean[]
  time: number
}

export function createSignals(layout: CityLayout, drive: [number, number]): Signals {
  const crossings = [...layout.crossings].sort((a, b) => a - b)
  // The drive, and the short move into the mission marker after it.
  const held = crossings.map((c) => c > drive[0] - STOP_LINE - 3 && c < drive[1] + 17 + STOP_LINE)
  const signals: Signals = { crossings, light: crossings.map(() => 'green'), walk: crossings.map(() => false), held, time: 0 }
  stepSignals(signals, 0)
  return signals
}

export function stepSignals(s: Signals, delta: number) {
  s.time += delta
  s.crossings.forEach((_, i) => {
    if (s.held[i]) {
      s.light[i] = 'green'
      s.walk[i] = false
      return
    }
    // Every crossing has its own moment in the cycle.
    const t = (s.time + i * 9.7) % CYCLE
    s.light[i] = t < GREEN ? 'green' : t < GREEN + YELLOW ? 'yellow' : 'red'
    s.walk[i] = t >= GREEN + YELLOW + CLEAR && t < CYCLE - CLEAR
  })
}

// ---------- The poles ----------

const LAMP_STEP = 0.32
/** The two heads of a pole: one over the road, one on the pole at the height of the eyes. */
const HEADS = [new THREE.Vector3(-4.1, 5.1, 0), new THREE.Vector3(0, 3.4, 0)]

function poleParts() {
  const metal: THREE.BufferGeometry[] = [
    new THREE.CylinderGeometry(0.07, 0.09, 5.6, 8).translate(0, 2.8, 0),
    new THREE.CylinderGeometry(0.06, 0.06, 4.6, 6).rotateZ(Math.PI / 2).translate(-2.3, 5.5, 0),
  ]
  for (const h of HEADS) {
    metal.push(new THREE.BoxGeometry(0.34, 1.05, 0.3).translate(h.x, h.y, h.z))
    // A dark board behind the head over the road, and a small hood over every lamp.
    if (h.x !== 0) metal.push(new THREE.BoxGeometry(0.62, 1.32, 0.03).translate(h.x, h.y, h.z - 0.17))
    for (let k = -1; k <= 1; k++) metal.push(new THREE.BoxGeometry(0.28, 0.025, 0.16).translate(h.x, h.y + k * LAMP_STEP + 0.13, h.z + 0.23))
  }
  // The lamp at the top (red); the other two are the same lamp, moved down.
  const lamp = HEADS.map((h) => new THREE.CylinderGeometry(0.11, 0.11, 0.05, 14).rotateX(Math.PI / 2).translate(h.x, h.y + LAMP_STEP, h.z + 0.16))
  const plain = (g: THREE.BufferGeometry) => {
    const c = g.index ? g.toNonIndexed() : g
    c.deleteAttribute('uv')
    return c
  }
  return { metal: mergeGeometries(metal.map(plain))!, lamp: mergeGeometries(lamp.map(plain))! }
}

// Lit lamps are brighter than white, so they glow; dark lamps keep a little of their color.
const LIT: Record<Light, THREE.Color> = { red: new THREE.Color(5, 0.32, 0.18), yellow: new THREE.Color(4.4, 2.3, 0.2), green: new THREE.Color(0.2, 3.8, 1.5) }
const DARK: Record<Light, THREE.Color> = { red: new THREE.Color(0.14, 0.02, 0.02), yellow: new THREE.Color(0.14, 0.1, 0.02), green: new THREE.Color(0.02, 0.1, 0.06) }
const ORDER: Light[] = ['red', 'yellow', 'green']
const LAMP = new THREE.MeshBasicMaterial({ color: '#ffffff' })

/** A pole on the right of each direction, before the crossing. */
export function TrafficLights({ layout, range, signals }: { layout: CityLayout; range: [number, number]; signals: Signals }) {
  const m = cityMaterials()
  const parts = useMemo(() => poleParts(), [])
  const poles = useMemo(() => {
    const list: { matrix: THREE.Matrix4; crossing: number }[] = []
    const q = new THREE.Quaternion()
    const up = new THREE.Vector3(0, 1, 0)
    signals.crossings.forEach((c, crossing) => {
      for (const dir of [1, -1]) {
        const d = c - dir * (CROSS_HALF + 1)
        if (d < range[0] || d > range[1]) continue
        const angle = layout.frame(d).angle + (dir > 0 ? 0 : Math.PI)
        const matrix = new THREE.Matrix4().compose(layout.point(d, dir * (ROAD.half + 0.6), 0.16), q.setFromAxisAngle(up, angle), new THREE.Vector3(1, 1, 1))
        list.push({ matrix, crossing })
      }
    })
    return list
  }, [layout, range, signals])

  const metal = useRef<THREE.InstancedMesh>(null)
  const lamps = useRef<THREE.InstancedMesh>(null)
  const shown = useRef<Light[]>([])

  useLayoutEffect(() => {
    const step = new THREE.Matrix4()
    const matrix = new THREE.Matrix4()
    poles.forEach((p, i) => {
      metal.current?.setMatrixAt(i, p.matrix)
      ORDER.forEach((_, k) => lamps.current?.setMatrixAt(i * 3 + k, matrix.multiplyMatrices(p.matrix, step.makeTranslation(0, -k * LAMP_STEP, 0))))
    })
    for (const mesh of [metal.current, lamps.current]) {
      if (!mesh) continue
      // Only real poles are drawn (with none in the range, the one spare place would stand at the origin).
      mesh.count = mesh === metal.current ? poles.length : poles.length * 3
      mesh.instanceMatrix.needsUpdate = true
      // The colors exist from the start, so the shader that Prepare makes is the one that draws them.
      mesh.instanceColor ??= new THREE.InstancedBufferAttribute(new Float32Array(mesh.instanceMatrix.count * 3), 3)
      mesh.instanceColor.needsUpdate = true
    }
    shown.current = []
  }, [poles])

  useFrame((_, delta) => {
    stepSignals(signals, Math.min(delta, 0.25))
    const mesh = lamps.current
    if (!mesh) return
    let changed = false
    poles.forEach((p, i) => {
      const light = signals.light[p.crossing]!
      if (shown.current[i] === light) return
      shown.current[i] = light
      ORDER.forEach((l, k) => mesh.setColorAt(i * 3 + k, l === light ? LIT[l] : DARK[l]))
      changed = true
    })
    if (changed && mesh.instanceColor) mesh.instanceColor.needsUpdate = true
  })

  const count = Math.max(1, poles.length)
  return (
    <>
      <instancedMesh key={`m${count}`} ref={metal} args={[parts.metal, m.metal, count]} castShadow frustumCulled={false} />
      <instancedMesh key={`l${count}`} ref={lamps} args={[parts.lamp, LAMP, count * 3]} frustumCulled={false} />
    </>
  )
}
