import { Canvas, useLoader, useThree } from '@react-three/fiber'
import { Suspense, useEffect, useMemo } from 'react'
import * as THREE from 'three'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { withMeshopt } from '../../../components/city/PlayerCar'

// One car model on a turntable, for the admin's car gallery. Loaded lazily (three.js is big), see CarsPage.tsx.

function Studio() {
  const { gl, scene } = useThree()
  useEffect(() => {
    const pmrem = new THREE.PMREMGenerator(gl)
    const room = new RoomEnvironment()
    const env = pmrem.fromScene(room, 0.04).texture
    scene.environment = env
    scene.environmentIntensity = 0.45
    pmrem.dispose()
    room.dispose()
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
