import { useEffect, useMemo } from 'react'
import * as THREE from 'three'
import { seeded, type CityLayout } from './layout'
import { wind } from './materials'

// Sea gulls over the avenue: small flocks that circle high above the street, flap and glide. All the birds are one
// instanced mesh (one draw call); the flight is computed in the vertex shader from the wind clock, so the CPU does
// nothing per frame. With reduced motion there are no birds.

/** One gull, flat, 1.45 m from wing tip to wing tip, the head toward -Z. */
function gullGeometry() {
  const WHITE = [0.95, 0.95, 0.93]
  const GREY = [0.68, 0.71, 0.74]
  const TIP = [0.12, 0.12, 0.13]
  const positions: number[] = []
  const colors: number[] = []
  const tri = (...points: [number, number, number, number[]][]) => {
    for (const [x, y, z, c] of points) {
      positions.push(x, y, z)
      colors.push(...c)
    }
  }
  // The body: a thin diamond, with a short tail.
  tri([0, 0, -0.34, WHITE], [-0.07, 0, 0, WHITE], [0.07, 0, 0, WHITE])
  tri([-0.07, 0, 0, WHITE], [0, 0, 0.3, WHITE], [0.07, 0, 0, WHITE])
  tri([-0.06, 0, 0.22, WHITE], [0, 0, 0.42, WHITE], [0.06, 0, 0.22, WHITE])
  // The wings, swept back a little; dark tips.
  for (const s of [-1, 1]) {
    const a: [number, number, number, number[]] = [0.05 * s, 0, -0.1, WHITE]
    const b: [number, number, number, number[]] = [0.05 * s, 0, 0.12, WHITE]
    const c: [number, number, number, number[]] = [0.38 * s, 0, -0.06, GREY]
    const d: [number, number, number, number[]] = [0.38 * s, 0, 0.1, GREY]
    const e: [number, number, number, number[]] = [0.72 * s, 0, 0.16, TIP]
    tri(a, c, b)
    tri(b, c, d)
    tri(c, e, d)
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))
  g.setAttribute('normal', new THREE.Float32BufferAttribute(positions.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3))
  return g
}

/** The flight: around the flock's middle (the instance position), at its own radius, speed and phase. */
const FLIGHT = /* glsl */ `
  float t = windTime * flight.y + flight.z;
  float side = abs(position.x);
  // Wings held a little up; long glides between short runs of flapping.
  float glide = 0.12 + 0.88 * smoothstep(0.1, 0.7, sin(windTime * 0.55 + flight.z * 3.0));
  float beat = sin(windTime * 7.5 + flight.z * 5.0) * glide;
  transformed.y += side * 0.14 + beat * smoothstep(0.04, 0.72, side) * side * 0.55;
  // Bank into the turn: the wing toward the middle of the circle goes down.
  float dir = sign(flight.y);
  float roll = -0.32 * dir;
  transformed.xy = vec2(transformed.x * cos(roll) - transformed.y * sin(roll), transformed.x * sin(roll) + transformed.y * cos(roll));
  // Face along the circle, then move out onto it.
  float heading = 1.5707963 * (1.0 + dir) - t;
  transformed.xz = vec2(transformed.x * cos(heading) + transformed.z * sin(heading), -transformed.x * sin(heading) + transformed.z * cos(heading));
  transformed += vec3(cos(t) * flight.x, sin(windTime * 0.4 + flight.z) * flight.w, sin(t) * flight.x);
`

function gullMaterial() {
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, side: THREE.DoubleSide })
  material.onBeforeCompile = (shader) => {
    shader.uniforms.windTime = wind
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float windTime;\nattribute vec4 flight;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${FLIGHT}`)
  }
  material.customProgramCacheKey = () => 'gull-flight'
  return material
}

export function Birds({ layout }: { layout: CityLayout }) {
  const mesh = useMemo(() => {
    const random = seeded(77)
    const middles: THREE.Vector3[] = []
    const flights: number[] = []
    // A flock a little past every mission, so the car always waits with some gulls in the sky ahead.
    for (const at of [...layout.missionAt, layout.finishAt]) {
      const middle = layout.point(at + 22 + random() * 22, -9 + random() * 16, 13 + random() * 7)
      const count = 2 + Math.floor(random() * 2)
      for (let i = 0; i < count; i++) {
        const radius = 6 + random() * 9
        // About 7 m/s along the circle, in either direction.
        const speed = (6 + random() * 2.5) / radius
        middles.push(middle)
        flights.push(radius, random() < 0.3 ? -speed : speed, random() * Math.PI * 2, 0.8 + random() * 1.6)
      }
    }
    const geometry = gullGeometry()
    geometry.setAttribute('flight', new THREE.InstancedBufferAttribute(new Float32Array(flights), 4))
    const birds = new THREE.InstancedMesh(geometry, gullMaterial(), middles.length)
    const m = new THREE.Matrix4()
    // A little larger than life (1.4 m), so they read as gulls and not as specks.
    middles.forEach((p, i) => birds.setMatrixAt(i, m.makeScale(1.5, 1.5, 1.5).setPosition(p)))
    // The shader moves the birds away from their instance positions, so the box of the mesh is not to be trusted.
    birds.frustumCulled = false
    return birds
  }, [layout])

  useEffect(
    () => () => {
      mesh.geometry.dispose()
      ;(mesh.material as THREE.Material).dispose()
    },
    [mesh],
  )

  return <primitive object={mesh} />
}
