import { Canvas, useFrame, useLoader, useThree } from '@react-three/fiber'
import { Bloom, BrightnessContrast, EffectComposer, HueSaturation, N8AO, SMAA, ToneMapping, Vignette } from '@react-three/postprocessing'
import { ToneMappingMode } from 'postprocessing'
import { Suspense, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react'
import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js'
import type { Host, Look } from '../../lib/types'

import { Person } from '../person/Person'
import { CAR_URL, SKY_URL, streetPeople, TRAFFIC_CAR_URL } from './assets'
import { compileHidden } from './precompile'
import { layoutCity, parkingFor, ROAD, type CityLayout } from './layout'
import { Missions } from './Missions'
import { carTier, DREAM_CAR } from './cars'
import { PlayerCar, withMeshopt, type CarState } from './PlayerCar'
import { Birds } from './Birds'
import { StreetLife, Traffic } from './Props'
import { createSignals, TrafficLights } from './Signals'
import { Buildings, Street } from './Street'
import type { CityDistrict, CityMission, Quality } from './types'

// The street view: a sunny coastal city with real light. The camera follows the player's car, which waits in front
// of the current mission. Dragging looks around the car; the wheel moves a little closer or farther. The camera
// always stays in the street, behind or beside the car: there is no view from above.
// Only the part of the city around the drive is built (RANGE); the fog hides where it ends.

export type CitySceneProps = {
  districts: CityDistrict[]
  missions: CityMission[]
  playerLook: Look
  /** Index of the player's mission; missions.length = finished. */
  playerAt: number
  /** Where the player starts driving from (the last position they saw). */
  driveFrom: number
  hosts: Host[]
  reducedMotion: boolean
  quality: Quality
  onQuality: (quality: Quality) => void
  /** The customer pressed the main button: drive up to the mission, then call onLeft. */
  leaving: boolean
  onLeft: () => void
  onArrive: () => void
  onSelectMission: (mission: CityMission) => void
  onReady: () => void
  /** Part of the width and height that the cards in front cover, so the car stays in the free area. */
  shift: { x: number; y: number }
  /** The full map covers the street: draw nothing until it closes. */
  paused?: boolean
}

// A late afternoon sun from the sea, over the left shoulder: warm light on the street ahead, long shadows that fall
// forward, and the sea side of the street in shade.
const SUN = new THREE.Vector3(-0.5, 0.52, 0.7).normalize()
/** The air far away: the fog and the bottom of the sky have this color, so the city melts into the horizon. */
const HAZE = '#d9d6cf'

/** Turns the sky photo (by whole columns) so that its own sun stands where the light comes from. */
function alignSky(hdr: THREE.DataTexture) {
  const image = hdr.image as { data: Uint16Array | Float32Array; width: number; height: number }
  if (hdr.userData.aligned) return
  hdr.userData.aligned = true
  const { data, width, height } = image
  let best = -1
  let column = 0
  for (let i = 0; i < width * height; i++) {
    // Half floats grow with their bits, so the raw numbers compare well enough to find the sun.
    const v = data[i * 4]! + data[i * 4 + 1]! + data[i * 4 + 2]!
    if (v > best) {
      best = v
      column = i % width
    }
  }
  const wanted = (Math.atan2(SUN.z, SUN.x) / (Math.PI * 2) + 0.5) * width
  const shift = (((Math.round(wanted - column) % width) + width) % width) * 4
  const row = width * 4
  for (let y = 0; y < height; y++) {
    const line = data.slice(y * row, (y + 1) * row)
    data.set(line.subarray(row - shift), y * row)
    data.set(line.subarray(0, row - shift), y * row + shift)
  }
  hdr.needsUpdate = true
}

/** The brightest the sky may be in the light it gives. The photo's sun is 60000 and carries half of its light: that
 * light has no shadows, so it washed them out. The sun's light comes from the Sun below, with shadows. */
const SKY_LIGHT_CAP = 6

/** A copy of the sky photo without its sun, for the light of the sky. Kept for the next visit to the street. */
const skyLight = new WeakMap<THREE.DataTexture, THREE.DataTexture>()

function skyWithoutSun(hdr: THREE.DataTexture) {
  const known = skyLight.get(hdr)
  if (known) return known
  const { data, width, height } = hdr.image as { data: Uint16Array | Float32Array; width: number; height: number }
  const copy = data.slice()
  const half = copy instanceof Uint16Array
  const read = (v: number) => (half ? THREE.DataUtils.fromHalfFloat(v) : v)
  const write = (v: number) => (half ? THREE.DataUtils.toHalfFloat(v) : v)
  // Half floats grow with their bits: a fast test skips the (many) dim pixels.
  const dim = half ? THREE.DataUtils.toHalfFloat(SKY_LIGHT_CAP / 2) : SKY_LIGHT_CAP / 2
  for (let i = 0; i < copy.length; i += 4) {
    if (copy[i]! < dim && copy[i + 1]! < dim && copy[i + 2]! < dim) continue
    const r = read(copy[i]!)
    const g = read(copy[i + 1]!)
    const b = read(copy[i + 2]!)
    const y = 0.2126 * r + 0.7152 * g + 0.0722 * b
    if (y <= SKY_LIGHT_CAP) continue
    const k = SKY_LIGHT_CAP / y
    copy[i] = write(r * k)
    copy[i + 1] = write(g * k)
    copy[i + 2] = write(b * k)
  }
  const texture = new THREE.DataTexture(copy, width, height, THREE.RGBAFormat, hdr.type)
  texture.mapping = THREE.EquirectangularReflectionMapping
  texture.colorSpace = hdr.colorSpace
  texture.minFilter = THREE.LinearFilter
  texture.magFilter = THREE.LinearFilter
  texture.generateMipmaps = false
  texture.needsUpdate = true
  skyLight.set(hdr, texture)
  return texture
}

function Sky() {
  const hdr = useLoader(HDRLoader, SKY_URL)
  const { gl, scene } = useThree()
  const env = useMemo(() => {
    alignSky(hdr)
    const source = skyWithoutSun(hdr)
    const pmrem = new THREE.PMREMGenerator(gl)
    const target = pmrem.fromEquirectangular(source)
    pmrem.dispose()
    // Frees only the copy on the graphics card; the pixels stay for the next visit.
    source.dispose()
    return target.texture
  }, [gl, hdr])
  hdr.mapping = THREE.EquirectangularReflectionMapping
  return (
    <>
      <primitive object={hdr} attach="background" />
      <primitive object={env} attach="environment" />
      <SkyLevels scene={scene} />
    </>
  )
}

/** A thin warm haze over the bottom of the sky, the color of the fog, and a soft glow around the sun. It lies behind
 * everything (only the sky shows it) and moves with the camera. */
function Haze() {
  const mesh = useRef<THREE.Mesh>(null)
  const material = useMemo(
    () =>
      new THREE.ShaderMaterial({
        uniforms: { haze: { value: new THREE.Color(HAZE) }, glow: { value: new THREE.Color('#ffd9a8') }, sun: { value: SUN.clone() } },
        vertexShader: /* glsl */ `
          varying vec3 vDir;
          void main() {
            vDir = normalize(position);
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }`,
        fragmentShader: /* glsl */ `
          uniform vec3 haze;
          uniform vec3 glow;
          uniform vec3 sun;
          varying vec3 vDir;
          void main() {
            vec3 d = normalize(vDir);
            float band = 1.0 - smoothstep(-0.02, 0.16, d.y);
            float halo = pow(max(dot(d, sun), 0.0), 6.0);
            float a = clamp(band * 0.85 + halo * 0.3, 0.0, 1.0);
            gl_FragColor = vec4(mix(haze, glow * 1.4, halo * 0.6), a);
            #include <tonemapping_fragment>
            #include <colorspace_fragment>
          }`,
        transparent: true,
        depthWrite: false,
        side: THREE.BackSide,
        fog: false,
      }),
    [],
  )
  useEffect(() => () => material.dispose(), [material])
  useFrame(({ camera }) => mesh.current?.position.copy(camera.position))
  return (
    <mesh ref={mesh} material={material} scale={820} renderOrder={-1} frustumCulled={false}>
      <sphereGeometry args={[1, 32, 16]} />
    </mesh>
  )
}

function SkyLevels({ scene }: { scene: THREE.Scene }) {
  useEffect(() => {
    scene.environmentIntensity = 1.5
    scene.backgroundIntensity = 1.4
  }, [scene])
  return null
}

/** Half the side of the shadow box, and how far ahead of the car its middle is. */
const SHADE = 80
const SHADE_AHEAD = 34

/** Sunlight whose shadow area follows the car. */
function Sun({ car, state, quality }: { car: RefObject<THREE.Group | null>; state: RefObject<CarState>; quality: Quality }) {
  const gl = useThree((s) => s.gl)
  const frame = useRef(0)
  const light = useRef<THREE.DirectionalLight>(null)
  const target = useMemo(() => new THREE.Object3D(), [])
  const size = quality === 'high' ? 2048 : 1024
  useFrame(() => {
    const l = light.current
    const c = car.current
    if (!l || !c) return
    // The shadows are drawn again on every frame only while the car drives; a parked street hardly changes.
    const n = frame.current++
    const moving = Math.abs(state.current.speed) > 0.2
    const every = quality === 'high' ? (moving ? 1 : 3) : quality === 'medium' ? (moving ? 1 : 4) : moving ? 2 : 24
    gl.shadowMap.autoUpdate = false
    if (n < 30 || n % every === 0) gl.shadowMap.needsUpdate = true
    // Steps of a few meters keep the shadow edges from swimming.
    const x = Math.round((c.position.x + Math.sin(-c.rotation.y) * SHADE_AHEAD) / 4) * 4
    const z = Math.round((c.position.z - Math.cos(c.rotation.y) * SHADE_AHEAD) / 4) * 4
    target.position.set(x, 0, z)
    l.position.set(x + SUN.x * 160, SUN.y * 160, z + SUN.z * 160)
    target.updateMatrixWorld()
  })
  return (
    <>
      <directionalLight
        ref={light}
        target={target}
        color="#ffdcb0"
        intensity={4.8}
        castShadow
        shadow-mapSize={[size, size]}
        shadow-camera-left={-SHADE}
        shadow-camera-right={SHADE}
        shadow-camera-top={SHADE}
        shadow-camera-bottom={-SHADE}
        shadow-camera-near={20}
        shadow-camera-far={340}
        shadow-bias={-0.0004}
        shadow-normalBias={0.05}
      />
      <primitive object={target} />
    </>
  )
}

// ---------- The drive ----------

/** How much of the avenue is built: meters behind the drive's start, and ahead of where the car parks. Cars are only
 * placed in the nearer part (they are the heaviest props). */
const RANGE = { behind: 110, ahead: 320, props: 260, cars: 250 }

/** Starts and stops softly, without a jolt in the middle. */
const ease = (t: number) => t * t * (3 - 2 * t)

type DriveProps = {
  layout: CityLayout
  from: number
  to: number
  leaving: boolean
  reducedMotion: boolean
  car: RefObject<THREE.Group | null>
  state: RefObject<CarState>
  onArrive: () => void
  onLeft: () => void
  onPark: (parked: boolean) => void
}

/** Moves the car: first from the last mission to the current one, and then into the marker when the customer goes. */
function Drive({ layout, from, to, leaving, reducedMotion, car, state, onArrive, onLeft, onPark }: DriveProps) {
  // Its own time, not the scene clock: the clock starts again from 0 after a pause.
  const clock = useRef({ time: 0, start: -1, left: -1, arrived: false, done: false, frames: 0 })
  const distance = Math.abs(to - from)
  const seconds = reducedMotion || distance < 1 ? 0 : Math.min(10, 2.6 + distance / 30)

  useFrame((_, delta) => {
    const s = state.current
    const k = clock.current
    // The first frames compile the shaders behind the curtain and can take seconds: the drive starts when the
    // curtain opens (frame 3), and one slow frame moves the car at most a tenth of a second.
    k.frames += 1
    k.time += k.frames <= 3 ? 0 : Math.min(delta, 0.1)
    const t = k.time
    if (k.start < 0) k.start = t
    const before = s.distance
    if (leaving && k.arrived) {
      if (k.left < 0) {
        k.left = t
        onPark(false)
      }
      const p = Math.min(1, (t - k.left) / (reducedMotion ? 0.05 : 1.5))
      s.distance = to + p * p * 17
      s.braking = p > 0.82
      if (p >= 1 && !k.done) {
        k.done = true
        onLeft()
      }
    } else {
      const p = seconds === 0 ? 1 : Math.min(1, (t - k.start - 0.8) / seconds)
      s.distance = from + (to - from) * ease(Math.max(0, p))
      s.braking = p > 0.72 && p < 1
      if (p >= 1 && !k.arrived) {
        k.arrived = true
        s.braking = false
        onPark(true)
        onArrive()
      }
    }
    s.speed = delta > 0 ? (s.distance - before) / delta : 0
    const here = layout.frame(s.distance)
    const ahead = layout.frame(s.distance + 6)
    let turn = ahead.angle - here.angle
    if (turn > Math.PI) turn -= Math.PI * 2
    if (turn < -Math.PI) turn += Math.PI * 2
    s.steer += (THREE.MathUtils.clamp(turn * 5, -1, 1) - s.steer) * Math.min(1, delta * 5)
    const g = car.current
    if (g) {
      g.position.copy(here.position).addScaledVector(here.right, s.offset)
      g.rotation.y = here.angle
    }
  })
  return null
}

// ---------- The camera ----------

function ChaseCamera({ car, state, shift, leaving, reducedMotion }: { car: RefObject<THREE.Group | null>; state: RefObject<CarState>; shift: { x: number; y: number }; leaving: boolean; reducedMotion: boolean }) {
  const { camera, gl, size } = useThree()
  const look = useRef({ yaw: 0, pitch: 0, zoom: 1, yawTo: 0, pitchTo: 0, zoomTo: 1, first: true, time: 0, heading: 0, fov: 0 })
  const focus = useMemo(() => new THREE.Vector3(), [])
  const place = useMemo(() => new THREE.Vector3(), [])

  useEffect(() => {
    const cam = camera as THREE.PerspectiveCamera
    // The cards cover a part of the screen; the picture moves so that the car stands in the free part.
    cam.setViewOffset(size.width, size.height, size.width * shift.x, size.height * shift.y, size.width, size.height)
    return () => cam.clearViewOffset()
  }, [camera, size, shift.x, shift.y])

  // The drive to the mission is seen from behind the car.
  useEffect(() => {
    if (leaving) Object.assign(look.current, { yawTo: 0, pitchTo: 0, zoomTo: 1 })
  }, [leaving])

  useEffect(() => {
    const el = gl.domElement
    let drag: { id: number; x: number; y: number } | null = null
    const down = (e: PointerEvent) => {
      drag = { id: e.pointerId, x: e.clientX, y: e.clientY }
    }
    const move = (e: PointerEvent) => {
      if (!drag || drag.id !== e.pointerId) return
      const l = look.current
      l.yawTo = THREE.MathUtils.clamp(l.yawTo - (e.clientX - drag.x) * 0.0052, -1.9, 1.9)
      // Only a little up or down: the camera never rises to a view from above.
      l.pitchTo = THREE.MathUtils.clamp(l.pitchTo + (e.clientY - drag.y) * 0.0035, -0.06, 0.16)
      drag = { id: e.pointerId, x: e.clientX, y: e.clientY }
    }
    const up = () => {
      drag = null
    }
    const wheel = (e: WheelEvent) => {
      e.preventDefault()
      look.current.zoomTo = THREE.MathUtils.clamp(look.current.zoomTo * Math.exp(e.deltaY * 0.0011), 0.78, 1.25)
    }
    const reset = () => Object.assign(look.current, { yawTo: 0, pitchTo: 0, zoomTo: 1 })
    el.addEventListener('pointerdown', down)
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', up)
    el.addEventListener('wheel', wheel, { passive: false })
    el.addEventListener('dblclick', reset)
    return () => {
      el.removeEventListener('pointerdown', down)
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', up)
      el.removeEventListener('wheel', wheel)
      el.removeEventListener('dblclick', reset)
    }
  }, [gl])

  useFrame((_, delta) => {
    const g = car.current
    if (!g) return
    const l = look.current
    l.time += delta
    // Smoothing that is the same at any frame rate.
    const soft = (rate: number) => (l.first ? 1 : 1 - Math.exp(-delta * rate))
    const k = soft(6)
    l.yaw += (l.yawTo - l.yaw) * k
    l.pitch += (l.pitchTo - l.pitch) * k
    l.zoom += (l.zoomTo - l.zoom) * k
    const speed = Math.max(0, state.current.speed)
    // A hint of life while the car waits.
    const sway = reducedMotion ? 0 : Math.sin(l.time * 0.35) * 0.02
    const far = (9.3 + Math.min(2.4, speed * 0.08)) * l.zoom
    const pitch = l.pitch
    const high = 2.3 + l.zoom * 0.4 + Math.sin(pitch) * far
    const flat = far * Math.cos(pitch)
    // Below the roofs the camera stays in the street, between the walls.
    const side = Math.sin(l.yaw + sway) * flat
    const free = ROAD.half + 4 + Math.max(0, high - 34) * 2.5
    const squeezed = THREE.MathUtils.clamp(side, -free - state.current.offset, free - state.current.offset)
    const back = Math.cos(l.yaw + sway) * flat
    // In a bend the camera follows the car's turn a moment later, as a camera on a crane does.
    let bend = g.rotation.y - l.heading
    bend -= Math.round(bend / (Math.PI * 2)) * Math.PI * 2
    l.heading += bend * soft(3.5)
    const turn = l.heading
    place.set(g.position.x + Math.sin(turn) * back + Math.cos(turn) * squeezed, high, g.position.z + Math.cos(turn) * back - Math.sin(turn) * squeezed)
    const ahead = 9 * Math.max(0, Math.cos(l.yaw))
    focus.set(g.position.x - Math.sin(g.rotation.y) * ahead, 1.7, g.position.z - Math.cos(g.rotation.y) * ahead)
    camera.position.lerp(place, soft(7))
    camera.lookAt(focus)
    // A little wider when the car is fast, so the speed is felt.
    const cam = camera as THREE.PerspectiveCamera
    if (!l.fov) l.fov = cam.fov
    const fov = l.fov + (reducedMotion ? 0 : Math.min(4, speed * 0.22))
    if (Math.abs(fov - cam.fov) > 0.01) {
      cam.fov += (fov - cam.fov) * soft(2.5)
      cam.updateProjectionMatrix()
    }
    l.first = false
  })
  return null
}

/** Lowers the quality when the pictures come too slowly. */
function Governor({ quality, onQuality }: { quality: Quality; onQuality: (q: Quality) => void }) {
  const frames = useRef<number[]>([])
  useFrame((_, delta) => {
    const list = frames.current
    list.push(delta)
    if (list.length < 90) return
    const slow = list.sort((a, b) => a - b)[Math.floor(list.length * 0.6)]!
    frames.current = []
    // Background tabs report long frames; those say nothing about the device.
    if (document.hidden || slow > 0.4) return
    // Smooth movement comes first: below about 40 pictures a second the ambient shadows (the heaviest effect) go.
    if (slow > 1 / 40 && quality === 'high') onQuality('medium')
    else if (slow > 1 / 30 && quality === 'medium') onQuality('low')
  })
  return null
}

/** Marks for the browser's performance tools (and for our loading measurements): how long each part of the street's
 * start takes. `performance.getEntriesByName('street:files')` and so on; they cost nothing. */
function streetMark(name: string) {
  try {
    performance.mark(`street:${name}`)
  } catch {
    // Not important.
  }
}

function Ready({ onReady }: { onReady: () => void }) {
  const count = useRef(0)
  useFrame(() => {
    count.current += 1
    if (count.current === 1) streetMark('picture')
    if (count.current === 3) onReady()
  })
  return null
}

/** Makes the shaders of the whole street (hidden things too, like the player who steps out when the car parks)
 * before the first picture; nothing is drawn meanwhile. The browser makes them side by side where it can
 * (KHR_parallel_shader_compile), and the page stays free; making them one by one on the first picture took seconds.
 * A new quality needs new shaders: the last picture stays until they are ready. */
function Prepare({ quality, composer, onDone }: { quality: Quality; composer: object | null; onDone: (quality: Quality) => void }) {
  const { gl, scene, camera } = useThree()
  // The picture effects build their passes a moment after the street (not in 'low', which has none). If they never
  // come, the street does not wait for them.
  const [waited, setWaited] = useState(false)
  useEffect(() => {
    const late = window.setTimeout(() => setWaited(true), 1500)
    return () => window.clearTimeout(late)
  }, [])
  const effects = quality === 'low' ? null : composer
  const wait = quality !== 'low' && !composer && !waited
  useEffect(() => {
    if (wait) return
    let live = true
    // In the built app three.js does not ask the graphics card for the error log of every shader program. Each such
    // question waits for the card, and they made the first picture about half a second longer (measured 13 Dec).
    // The dev server keeps the checks, so a broken shader still shows its error there.
    if (!import.meta.env.DEV) gl.debug.checkShaderErrors = false
    // With effects, the street is first drawn into a picture of its own, in linear colors: its shaders differ.
    const target = quality === 'low' ? null : new THREE.WebGLRenderTarget(1, 1)
    gl.setRenderTarget(target)
    const done = gl.compileAsync(scene, camera)
    gl.setRenderTarget(null)
    target?.dispose()
    // The shaders that only the first picture would make (the effects, the shadow pass): see precompile.ts.
    const hidden = compileHidden(gl, scene, camera, effects)
    streetMark('built')
    const finish = (name: string) => {
      if (live) {
        streetMark(name)
        onDone(quality)
      }
      live = false
    }
    // If the browser never says the shaders are ready (a lost graphics context), the street still shows after a
    // while; the first pictures then make what is missing.
    const late = window.setTimeout(() => finish('shaders-late'), 12000)
    void Promise.all([done.catch(() => undefined), hidden.ready]).then(() => finish('shaders'))
    return () => {
      live = false
      window.clearTimeout(late)
      hidden.dispose()
    }
  }, [gl, scene, camera, quality, effects, wait, onDone])
  return null
}

/** Waits for all the files of the street at once. Nothing below is built before they are all here: a part that
 * waits for its file makes React build the parts before it again, and the files came one after the other. */
function Assets({ people, dream, children }: { people: [string, string]; dream: boolean; children: ReactNode }) {
  // The concept car is a file only for the last part of the plan; the cars before it are built in code.
  const models = dream ? [CAR_URL, TRAFFIC_CAR_URL, ...people] : [TRAFFIC_CAR_URL, ...people]
  useLoader.preload(HDRLoader, SKY_URL)
  for (const url of models) useLoader.preload(GLTFLoader, url, withMeshopt)
  useLoader(HDRLoader, SKY_URL)
  useLoader(GLTFLoader, models, withMeshopt)
  return children
}

function Effects({ quality, onComposer }: { quality: Quality; onComposer: (composer: object | null) => void }) {
  if (quality === 'low') return null
  return quality === 'high' ? (
    <EffectComposer multisampling={0} ref={onComposer}>
      <N8AO halfRes aoRadius={2} intensity={1.7} distanceFalloff={1} quality="performance" />
      <Bloom luminanceThreshold={2.2} luminanceSmoothing={0.4} intensity={0.22} mipmapBlur />
      <ToneMapping mode={ToneMappingMode.NEUTRAL} />
      <HueSaturation saturation={0.05} />
      <BrightnessContrast contrast={0.04} />
      <Vignette offset={0.3} darkness={0.35} />
      <SMAA />
    </EffectComposer>
  ) : (
    <EffectComposer multisampling={0} ref={onComposer}>
      <Bloom luminanceThreshold={2.2} luminanceSmoothing={0.4} intensity={0.2} mipmapBlur />
      <ToneMapping mode={ToneMappingMode.NEUTRAL} />
      <HueSaturation saturation={0.05} />
      <BrightnessContrast contrast={0.04} />
      <SMAA />
    </EffectComposer>
  )
}

const DPR: Record<Quality, [number, number]> = { high: [1, 1.5], medium: [1, 1.15], low: [0.75, 1] }

function World(props: CitySceneProps & { onPrepared: (quality: Quality) => void }) {
  const { districts, missions, playerAt, driveFrom, playerLook, hosts, reducedMotion, quality } = props
  const layout = useMemo(() => {
    streetMark('files')
    return layoutCity(districts, missions)
  }, [districts, missions])
  const tier = carTier(missions.filter((m) => m.state === 'done').length, missions.length)
  const car = useRef<THREE.Group>(null)
  const parkedAt = parkingFor(layout, playerAt)
  const from = Math.min(parkedAt, parkingFor(layout, driveFrom))
  const state = useRef<CarState>({ distance: from, offset: ROAD.lane, speed: 0, steer: 0, braking: false })
  const [parked, setParked] = useState(false)
  const [composer, setComposer] = useState<object | null>(null)
  const target = layout.missionAt[playerAt] ?? layout.finishAt
  // The city behind the drive and far ahead is never seen, so it is not built.
  const range = useMemo<[number, number]>(() => [from - RANGE.behind, parkedAt + RANGE.ahead], [from, parkedAt])
  const propRange = useMemo<[number, number]>(() => [from - 60, parkedAt + RANGE.props], [from, parkedAt])
  const carRange = useMemo<[number, number]>(() => [from - 60, parkedAt + RANGE.cars], [from, parkedAt])
  const signals = useMemo(() => createSignals(layout, [from, parkedAt]), [layout, from, parkedAt])
  const host = hosts[playerAt % Math.max(1, hosts.length)]
  const here = layout.frame(target)
  const beside = layout.frame(parkedAt)

  return (
    <>
      <Sky />
      <Haze />
      {/* Aerial depth: little haze near the car, then more and more; the end of the built city is under it. */}
      <fogExp2 attach="fog" args={[HAZE, 0.0052]} />
      {/* Cool light from the sky in the shade, warm light bounced from the street. */}
      <hemisphereLight args={['#d6e2f8', '#dcb98f', 1.25]} />
      <Sun car={car} state={state} quality={quality} />
      <Street layout={layout} range={range} />
      <Buildings layout={layout} range={range} />
      <StreetLife layout={layout} range={propRange} reducedMotion={reducedMotion} />
      {!reducedMotion && <Birds layout={layout} />}
      {/* The lights first: the cars read them in the same picture. */}
      <TrafficLights layout={layout} range={propRange} signals={signals} />
      <Traffic layout={layout} range={carRange} signals={signals} density={quality === 'high' ? 1 : quality === 'medium' ? 0.8 : 0.55} />
      <Missions layout={layout} districts={districts} missions={missions} playerAt={playerAt} parkedAt={parkedAt} range={range} onSelect={props.onSelectMission} reducedMotion={reducedMotion} />
      <PlayerCar state={state} root={car} tier={tier} />
      <>
        {/* One of the hosts waits at the mission; the player stands by the car until they drive. Real sizes. Both
            load before the street opens: a model that loads later would hide the whole city meanwhile. */}
        {host && (
          <group position={layout.point(target + 2.6, ROAD.half + 0.9, 0.16)} rotation={[0, here.angle + 0.35, 0]}>
            <Person look={host.look} pose="wave" reducedMotion={reducedMotion} rate={30} />
          </group>
        )}
        <group visible={parked} position={layout.point(parkedAt + 1.4, ROAD.half + 1.0, 0.16)} rotation={[0, beside.angle + 0.5, 0]}>
          <Person look={playerLook} pose="idle" reducedMotion={reducedMotion} rate={30} />
        </group>
      </>
      <Drive layout={layout} from={from} to={parkedAt} leaving={props.leaving} reducedMotion={reducedMotion} car={car} state={state} onArrive={props.onArrive} onLeft={props.onLeft} onPark={setParked} />
      <ChaseCamera car={car} state={state} shift={props.shift} leaving={props.leaving} reducedMotion={reducedMotion} />
      <Governor key={quality} quality={quality} onQuality={props.onQuality} />
      <Ready onReady={props.onReady} />
      <Effects quality={quality} onComposer={setComposer} />
      {/* Last: its effect runs when everything above is in the scene. */}
      <Prepare quality={quality} composer={composer} onDone={props.onPrepared} />
    </>
  )
}

streetMark('code')

export default function CityScene(props: CitySceneProps) {
  const low = props.quality === 'low'
  const [prepared, setPrepared] = useState<Quality | null>(null)
  const people = streetPeople(props.playerLook, props.hosts, props.playerAt)
  const dreamCar = carTier(props.missions.filter((m) => m.state === 'done').length, props.missions.length) >= DREAM_CAR
  return (
    <Canvas
      frameloop={props.paused || prepared !== props.quality ? 'never' : 'always'}
      dpr={DPR[props.quality]}
      // 'percentage' (PCF), not 'soft': three replaces the soft type with PCF at the first shadow, and the shader
      // programs that Prepare builds before the first picture would then not match.
      shadows={low ? 'basic' : 'percentage'}
      camera={{ fov: 46, near: 0.3, far: 900, position: [0, 6, 20] }}
      gl={{ antialias: low, powerPreference: 'high-performance', toneMapping: low ? THREE.NeutralToneMapping : THREE.NoToneMapping, toneMappingExposure: 1 }}
    >
      <Suspense fallback={null}>
        <Assets people={people} dream={dreamCar}>
          <World {...props} onPrepared={setPrepared} />
        </Assets>
      </Suspense>
    </Canvas>
  )
}
