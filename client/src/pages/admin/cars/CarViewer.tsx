import { Canvas, useLoader, useThree } from '@react-three/fiber'
import { Suspense, useEffect, useMemo } from 'react'
import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { withMeshopt } from '../../../components/city/PlayerCar'

// One car model on a turntable, for the admin's car gallery. Loaded lazily (three.js is big), see CarsPage.tsx.

/** A dark car studio with a few bright soft boxes and strips. Car paint looks deep only when it reflects contrast:
 *  a bright, even room (RoomEnvironment) lays a milky film over every color. */
function studioRoom() {
  const room = new THREE.Scene()
  const things: { dispose: () => void }[] = []
  const box = new THREE.BoxGeometry(24, 12, 24)
  const walls = new THREE.MeshBasicMaterial({ color: '#202329', side: THREE.BackSide })
  const shell = new THREE.Mesh(box, walls)
  shell.position.y = 5
  room.add(shell)
  const floorGeo = new THREE.PlaneGeometry(24, 24)
  const floorMat = new THREE.MeshBasicMaterial({ color: '#0b0c0e' })
  const floor = new THREE.Mesh(floorGeo, floorMat)
  floor.rotation.x = -Math.PI / 2
  floor.position.y = -0.98
  room.add(floor)
  things.push(box, walls, floorGeo, floorMat)
  const plane = new THREE.PlaneGeometry(1, 1)
  things.push(plane)
  const light = (w: number, h: number, pos: [number, number, number], look: [number, number, number], strength: number) => {
    const mat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1, 1, 1).multiplyScalar(strength), side: THREE.DoubleSide })
    const mesh = new THREE.Mesh(plane, mat)
    mesh.scale.set(w, h, 1)
    mesh.position.set(...pos)
    mesh.lookAt(...look)
    room.add(mesh)
    things.push(mat)
  }
  light(14, 7, [0, 10.8, 0], [0, 0, 0], 4) // the big soft box above: the light line on the roof and the hood
  light(18, 1.4, [0, 3.5, 11.8], [0, 3.5, 0], 6) // long strips on both sides: the line along the doors
  light(18, 1.4, [0, 3.5, -11.8], [0, 3.5, 0], 6)
  light(1.4, 7, [11.8, 3, 3], [0, 3, 3], 5) // tall strips in front and behind
  light(1.4, 7, [-11.8, 3, -3], [0, 3, -3], 5)
  light(6, 3, [8, 6, 8], [0, 0, 0], 3) // a key soft box from the camera's side
  // A soft bright band all around at the horizon: the upper body reflects it, the lower body the dark floor.
  for (const [pos, look, w] of [
    [[0, 0.4, 11.9], [0, 0.4, 0], 24],
    [[0, 0.4, -11.9], [0, 0.4, 0], 24],
    [[11.9, 0.4, 0], [0, 0.4, 0], 24],
    [[-11.9, 0.4, 0], [0, 0.4, 0], 24],
  ] as [[number, number, number], [number, number, number], number][])
    light(w, 1.6, pos, look, 1.3)
  return { room, dispose: () => things.forEach((t) => t.dispose()) }
}

function Studio() {
  const { gl, scene } = useThree()
  useEffect(() => {
    const pmrem = new THREE.PMREMGenerator(gl)
    const { room, dispose } = studioRoom()
    const env = pmrem.fromScene(room, 0.02).texture
    scene.environment = env
    scene.environmentIntensity = 1
    pmrem.dispose()
    dispose()
    return () => {
      scene.environment = null
      env.dispose()
    }
  }, [gl, scene])
  return null
}

/** The model, scaled to about 4 meters long, centered, with its wheels on the floor. */
function Model({ url, onReady }: { url: string; onReady: () => void }) {
  const gltf = useLoader(GLTFLoader, url, withMeshopt)
  const model = useMemo(() => {
    const copy = gltf.scene.clone(true)
    const box = new THREE.Box3().setFromObject(copy)
    const size = box.getSize(new THREE.Vector3())
    const scale = 4 / Math.max(size.x, size.z, 0.001)
    copy.scale.setScalar(scale)
    const center = box.getCenter(new THREE.Vector3())
    copy.position.set(-center.x * scale, -box.min.y * scale, -center.z * scale)
    copy.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) o.castShadow = true
    })
    return copy
  }, [gltf])
  useEffect(() => onReady(), [model, onReady])
  return <primitive object={model} />
}

/** Drag to turn the car; it turns slowly by itself until the admin touches it. */
function Controls() {
  const { camera, gl, size } = useThree()
  useEffect(() => {
    // Far enough that the whole car fits, also in a narrow canvas.
    const cam = camera as THREE.PerspectiveCamera
    const half = Math.tan(THREE.MathUtils.degToRad(cam.fov / 2))
    const aspect = size.width / Math.max(1, size.height)
    const distance = Math.max(2.9 / (half * aspect), 1.6 / half)
    cam.position.copy(new THREE.Vector3(1, 0.42, 1).normalize().multiplyScalar(distance))
    const controls = new OrbitControls(camera, gl.domElement)
    controls.target.set(0, 0.7, 0)
    controls.enablePan = false
    controls.enableDamping = true
    controls.minDistance = distance * 0.5
    controls.maxDistance = distance * 1.6
    controls.maxPolarAngle = Math.PI / 2 - 0.05
    controls.autoRotate = !window.matchMedia('(prefers-reduced-motion: reduce)').matches
    controls.autoRotateSpeed = 1.6
    const stop = () => (controls.autoRotate = false)
    controls.addEventListener('start', stop)
    let frame = 0
    const tick = () => {
      controls.update()
      frame = requestAnimationFrame(tick)
    }
    tick()
    return () => {
      cancelAnimationFrame(frame)
      controls.removeEventListener('start', stop)
      controls.dispose()
    }
  }, [camera, gl, size])
  return null
}

export default function CarViewer({ url, onReady }: { url: string; onReady: () => void }) {
  return (
    <Canvas
      dpr={[1, 2]}
      frameloop="always"
      shadows
      camera={{ position: [5.2, 2.4, 5.2], fov: 32 }}
      gl={{ antialias: true, alpha: true, powerPreference: 'low-power' }}
      onCreated={({ gl }) => {
        gl.toneMapping = THREE.NeutralToneMapping
        gl.toneMappingExposure = 1.05
      }}
    >
      <Studio />
      <hemisphereLight args={['#ffffff', '#2a2e36', 0.35]} />
      <directionalLight position={[4, 8, 3]} intensity={2.4} castShadow shadow-mapSize={[1024, 1024]} />
      <mesh rotation-x={-Math.PI / 2} receiveShadow>
        <circleGeometry args={[4.2, 64]} />
        <shadowMaterial opacity={0.28} />
      </mesh>
      <Suspense fallback={null}>
        <Model key={url} url={url} onReady={onReady} />
      </Suspense>
      <Controls />
    </Canvas>
  )
}
