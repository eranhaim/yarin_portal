import * as THREE from 'three'

// The shaders that three.js makes only when it draws the first picture: the picture effects (ambient shadows, bloom,
// anti-aliasing: about 14 programs) and the shadow pass (about 7). `compileAsync(scene)` does not know them, so the
// first picture made them one after the other and the page stood still meanwhile (1 to 3 seconds on a laptop:
// measured 13 Dec, `getProgramInfoLog` was most of the first frame). Here they are made before the first picture,
// side by side with the street's own shaders, while the page stays free.
//
// Nothing here changes what is drawn. A program is found again by its key (the shader's text and settings), so a
// stand-in with the same key gives the real material its program ready-made. A stand-in that does not match costs
// one unused program and nothing else.

type Job = { root: THREE.Object3D; toScreen: boolean }

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null
const isShader = (v: unknown): v is THREE.ShaderMaterial => isObject(v) && v.isShaderMaterial === true

/** Things of three.js that hold no passes: not worth a look inside (and some are big). */
function isLeaf(v: Record<string, unknown>): boolean {
  return Boolean(
    v.isTexture || v.isWebGLRenderTarget || v.isRenderTarget || v.isObject3D || v.isMaterial || v.isBufferGeometry || v.isWebGLRenderer || v.isColor || v.isVector2 || v.isVector3 || v.isVector4 || v.isMatrix4 || v.isMatrix3 || v.isUniform || ArrayBuffer.isView(v) || v instanceof Map || v instanceof Set || (typeof Element !== 'undefined' && v instanceof Element),
  )
}

/** Every shader of the picture effects: the passes of the composer, the passes inside the effects, and their quads. */
function effectShaders(composer: unknown): { material: THREE.ShaderMaterial; toScreen: boolean }[] {
  const found = new Map<THREE.ShaderMaterial, boolean>()
  const seen = new Set<object>()
  const visit = (node: unknown, depth: number) => {
    if (!isObject(node) || seen.has(node) || depth > 5) return
    seen.add(node)
    if (Array.isArray(node)) {
      for (const item of node) visit(item, depth + 1)
      return
    }
    if (isLeaf(node)) return
    // A part that is switched off (the other kind of blur in the bloom) makes no picture.
    if (node.enabled === false) return
    // A pass of the "postprocessing" library: its material is on a screen-size triangle.
    const screen = isObject(node.screen) ? node.screen.material : null
    if (isShader(screen)) found.set(screen, node.renderToScreen === true)
    for (const key of Object.keys(node)) {
      const value = node[key]
      if (isShader(value)) {
        if (!found.has(value)) found.set(value, false)
      } else if (isObject(value) && isObject(value._mesh) && isShader(value._mesh.material)) {
        // A quad of the ambient shadows pass (n8ao).
        if (!found.has(value._mesh.material)) found.set(value._mesh.material, false)
      } else visit(value, depth + 1)
    }
  }
  visit(composer, 0)
  return [...found].map(([material, toScreen]) => ({ material, toScreen }))
}

const SHADOW_SIDE: Record<number, THREE.Side> = { [THREE.FrontSide]: THREE.BackSide, [THREE.BackSide]: THREE.FrontSide, [THREE.DoubleSide]: THREE.DoubleSide }

type Lit = THREE.Material & { map?: THREE.Texture | null; alphaMap?: THREE.Texture | null; wireframe?: boolean; displacementMap?: THREE.Texture | null }

/** One stand-in for every kind of thing that throws a shadow: the shadow pass draws it with a depth material whose
 * program depends on the kind of mesh (plain, many copies, with bones) and on a few settings of its material. */
function shadowStandIns(scene: THREE.Scene): THREE.Group {
  const group = new THREE.Group()
  const seen = new Set<string>()
  scene.traverse((object) => {
    const mesh = object as THREE.Mesh
    if (!mesh.isMesh || !mesh.castShadow || mesh.customDepthMaterial || (mesh as { isBatchedMesh?: boolean }).isBatchedMesh) return
    const copies = mesh as unknown as THREE.InstancedMesh
    const bones = mesh as unknown as THREE.SkinnedMesh
    for (const material of (Array.isArray(mesh.material) ? mesh.material : [mesh.material]) as Lit[]) {
      // A material that needs a depth material of its own (cut-out leaves): three.js copies it; so does this.
      if (!material || material.displacementMap) continue
      const side = material.shadowSide ?? SHADOW_SIDE[material.side] ?? THREE.FrontSide
      const alphaTest = material.alphaToCoverage ? 0.5 : material.alphaTest
      const morphs = mesh.geometry.morphAttributes.position ? mesh.geometry.uuid : ''
      const kind = bones.isSkinnedMesh ? 'bones' : copies.isInstancedMesh ? (copies.instanceColor ? 'copies+color' : 'copies') : 'plain'
      const key = [kind, morphs, material.map ? `map${material.map.channel}` : '', material.alphaMap ? `alpha${material.alphaMap.channel}` : '', alphaTest > 0, side, Boolean(material.wireframe)].join('|')
      if (seen.has(key)) continue
      seen.add(key)
      const depth = new THREE.MeshDepthMaterial()
      depth.side = side
      depth.map = material.map ?? null
      depth.alphaMap = material.alphaMap ?? null
      depth.alphaTest = alphaTest
      depth.wireframe = Boolean(material.wireframe)
      let standIn: THREE.Mesh
      if (bones.isSkinnedMesh) standIn = new THREE.SkinnedMesh(mesh.geometry, depth)
      else if (copies.isInstancedMesh) {
        const many = new THREE.InstancedMesh(mesh.geometry, depth, 1)
        if (copies.instanceColor) many.setColorAt(0, new THREE.Color())
        standIn = many
      } else standIn = new THREE.Mesh(mesh.geometry, depth)
      group.add(standIn)
    }
  })
  return group
}

/**
 * Starts to make the hidden shaders. `ready` ends when they are all made (or cannot be: then the first picture makes
 * them, as before). Call `dispose` when the street closes.
 */
export function compileHidden(gl: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera, composer: unknown): { ready: Promise<unknown>; dispose: () => void } {
  const waits: Promise<unknown>[] = []
  const made: THREE.Material[] = []
  // Programs for a picture in memory (linear colors) differ from programs for the screen.
  const target = new THREE.WebGLRenderTarget(1, 1)
  const before = gl.getRenderTarget()
  const compile = (job: Job, targetScene?: THREE.Scene) => {
    gl.setRenderTarget(job.toScreen ? null : target)
    waits.push(gl.compileAsync(job.root, camera, targetScene).catch(() => undefined))
  }
  try {
    // The picture effects: the real materials, each on a triangle of its own.
    const triangle = new THREE.BufferGeometry()
    triangle.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3))
    triangle.setAttribute('uv', new THREE.BufferAttribute(new Float32Array([0, 0, 2, 0, 0, 2]), 2))
    for (const { material, toScreen } of composer ? effectShaders(composer) : []) {
      const stage = new THREE.Scene()
      stage.add(new THREE.Mesh(triangle, material))
      compile({ root: stage, toScreen })
    }
    // The shadow pass. It draws without fog (the street has fog), with the street's lights.
    if (gl.shadowMap.enabled) {
      const standIns = shadowStandIns(scene)
      standIns.traverse((o) => {
        const m = (o as THREE.Mesh).material as THREE.Material | undefined
        if (m) made.push(m)
      })
      if (standIns.children.length) {
        const fog = scene.fog
        scene.fog = null
        try {
          compile({ root: standIns, toScreen: false }, scene)
        } finally {
          scene.fog = fog
        }
      }
    }
  } catch {
    // The first picture makes what is missing.
  } finally {
    gl.setRenderTarget(before)
    target.dispose()
  }
  return {
    ready: Promise.all(waits),
    dispose: () => {
      for (const material of made) material.dispose()
    },
  }
}
