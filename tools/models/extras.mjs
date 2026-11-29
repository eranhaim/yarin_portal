// Changes beyond the face texture: fuller arms and chest, a higher quiff, softer age lines, a suit recolored without its
// tie, earrings fixed to the head bone, and a tattoo stamped on the skin.
import sharp from 'sharp'
import { apply, blur, clamp01, lerp, luminance, skinness, smoothstep } from './paint.mjs'

// ---------- Body shape ----------

/** Pushes the vertices of skinned meshes out along their normals, by how much each bone moves them. */
export function inflate(node, amounts, forwardOnly = []) {
  const joints = node.getSkin().listJoints().map((j) => j.getName())
  for (const prim of node.getMesh().listPrimitives()) {
    const pos = prim.getAttribute('POSITION')
    const nrm = prim.getAttribute('NORMAL').getArray()
    const J = prim.getAttribute('JOINTS_0').getArray()
    const W = prim.getAttribute('WEIGHTS_0').getArray()
    const p = pos.getArray().slice()
    for (let i = 0; i < p.length / 3; i++) {
      let d = 0
      for (let k = 0; k < 4; k++) {
        const name = joints[J[i * 4 + k]]
        let amount = amounts[name] ?? 0
        if (forwardOnly.includes(name)) amount *= smoothstep(-0.15, 0.6, nrm[i * 3 + 2])
        d += W[i * 4 + k] * amount
      }
      for (let j = 0; j < 3; j++) p[i * 3 + j] += nrm[i * 3 + j] * d
    }
    pos.setArray(p)
  }
}

/** Where the scalp hair starts above the forehead (from the texture color at the vertices in the middle of the face). */
export function hairlineY(prim, img, face) {
  const pos = prim.getAttribute('POSITION').getArray()
  const uv = prim.getAttribute('TEXCOORD_0').getArray()
  const front = []
  for (let i = 0; i < pos.length / 3; i++) {
    if (Math.abs(pos[i * 3]) > 0.012 || pos[i * 3 + 2] < face.zc || pos[i * 3 + 1] < face.E[1] + 0.03) continue
    const px = Math.min(img.w - 1, Math.floor(uv[i * 2] * img.w))
    const py = Math.min(img.h - 1, Math.floor(uv[i * 2 + 1] * img.h))
    const j = py * img.w + px
    front.push([pos[i * 3 + 1], luminance(img.data[j * 4], img.data[j * 4 + 1], img.data[j * 4 + 2])])
  }
  front.sort((a, b) => a[0] - b[0])
  const skin = front.filter(([y]) => y < face.E[1] + 0.055).map(([, l]) => l)
  const ref = skin.sort((a, b) => a - b)[Math.floor(skin.length / 2)] ?? 150
  return front.find(([y, l]) => y > face.E[1] + 0.05 && l < ref * 0.7)?.[0] ?? face.E[1] + 0.09
}

/** More volume at the front and top of the hair (for hair painted on the scalp). */
export function raiseHair(prim, face, hairY, amount) {
  const attr = prim.getAttribute('POSITION')
  const nrm = prim.getAttribute('NORMAL').getArray()
  const p = attr.getArray().slice()
  for (let i = 0; i < p.length / 3; i++) {
    const [x, y, z] = [p[i * 3], p[i * 3 + 1], p[i * 3 + 2]]
    const a = Math.abs((Math.atan2(x, z - face.zc) * 180) / Math.PI)
    const w = smoothstep(hairY - 0.002, hairY + 0.028, y) * (1 - smoothstep(35, 82, a)) * smoothstep(face.zc - 0.075, face.zc + 0.01, z) * face.main[i]
    const d = amount * w
    p[i * 3] += nrm[i * 3] * d
    p[i * 3 + 1] += nrm[i * 3 + 1] * d + d * 0.35
    p[i * 3 + 2] += nrm[i * 3 + 2] * d + d * 0.15
  }
  attr.setArray(p)
}

// ---------- Skin details ----------

/** Softer lines (around the nose and mouth, under the eyes, the forehead) in a color or normal texture. */
export function soften(img, coords, field, amount, flat = null) {
  const { w, h, data } = img
  const regions = [
    [12, 38, -0.12, 0.6],
    [8, 46, 0.72, 0.96],
    [38, 64, 0.82, 1.18],
    [0, 46, 1.45, 1.95],
  ]
  const mask = new Float32Array(w * h)
  for (let i = 0; i < w * h; i++) {
    if (!field.inside[i] || field.V.main[i] < 0.5) continue
    const a = Math.abs(coords.th[i])
    const hh = coords.hh[i]
    for (const [a0, a1, h0, h1] of regions) {
      const m = smoothstep(a0 - 4, a0, a) * (1 - smoothstep(a1, a1 + 4, a)) * smoothstep(h0 - 0.06, h0, hh) * (1 - smoothstep(h1, h1 + 0.06, hh))
      mask[i] = Math.max(mask[i], m)
    }
  }
  const channels = [0, 1, 2].map((c) => blur(Float32Array.from({ length: w * h }, (_, i) => data[i * 4 + c]), w, h, 7, 2))
  apply(img, mask.map((m) => m * amount), (r, g, b, i) => (flat ? flat.map((f, c) => lerp(channels[c][i], f, 0.5)) : [channels[0][i], channels[1][i], channels[2][i]]))
}

/** Stamps an image (an SVG with black shapes) on the skin as ink, centered at a 3D point, `width` meters wide. */
export async function tattoo(img, field, svg, { at, width, tilt = 0, ink = [34, 38, 48], strength = 0.8 }) {
  const { w, h, data } = img
  // The texture pixel nearest to the point.
  let best = -1
  let bestD = Infinity
  for (let i = 0; i < w * h; i++) {
    if (!field.inside[i] || field.V.main[i] < 0.5) continue
    const d = Math.hypot(field.P[i * 3] - at[0], field.P[i * 3 + 1] - at[1], field.P[i * 3 + 2] - at[2])
    if (d < bestD) {
      bestD = d
      best = i
    }
  }
  const cx = best % w
  const cy = Math.floor(best / w)
  // Pixels per meter around it.
  const step = (dx, dy) => {
    const j = (cy + dy) * w + cx + dx
    return Math.hypot(field.P[j * 3] - field.P[best * 3], field.P[j * 3 + 1] - field.P[best * 3 + 1], field.P[j * 3 + 2] - field.P[best * 3 + 2]) / Math.hypot(dx, dy)
  }
  const pxU = 1 / Math.max(1e-6, step(4, 0))
  const pxV = 1 / Math.max(1e-6, step(0, 4))
  const size = 512
  const { data: stamp, info } = await sharp(Buffer.from(svg)).resize(size).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  const sw = info.width
  const sh = info.height
  const halfU = (width * pxU) / 2
  const halfV = ((width * sh) / sw) * pxV / 2
  const cos = Math.cos(tilt)
  const sin = Math.sin(tilt)
  const reach = Math.ceil(Math.max(halfU, halfV) * 1.5)
  for (let y = cy - reach; y <= cy + reach; y++) {
    for (let x = cx - reach; x <= cx + reach; x++) {
      if (x < 0 || y < 0 || x >= w || y >= h) continue
      const dx = x - cx
      const dy = y - cy
      const u = (cos * dx + sin * dy) / halfU
      const v = (-sin * dx + cos * dy) / halfV
      if (Math.abs(u) > 1 || Math.abs(v) > 1) continue
      const sx = Math.min(sw - 1, Math.floor(((u + 1) / 2) * sw))
      const sy = Math.min(sh - 1, Math.floor(((v + 1) / 2) * sh))
      const a = (stamp[(sy * sw + sx) * 4 + 3] / 255) * strength
      if (a <= 0) continue
      const i = (y * w + x) * 4
      for (let c = 0; c < 3; c++) data[i + c] = data[i + c] * lerp(1, ink[c] / 255, a)
    }
  }
}

// ---------- Clothes ----------

/** The suit cloth and the shirt get new colors (folds and shading stay); hands in the same texture are left alone. */
export function recolorSuit(img, { fabric, shirt }) {
  const { w, h, data } = img
  const kind = new Uint8Array(w * h)
  const sums = { 1: [0, 0], 2: [0, 0] }
  for (let i = 0; i < w * h; i++) {
    const r = data[i * 4], g = data[i * 4 + 1], b = data[i * 4 + 2]
    const max = Math.max(r, g, b)
    const sat = max ? (max - Math.min(r, g, b)) / max : 0
    const l = luminance(r, g, b)
    if (skinness(r, g, b) > 0.3) continue
    if (l < 75 && (sat < 0.45 || max < 12)) kind[i] = 1
    else if (l > 95 && sat < 0.16) kind[i] = 2
    else continue
    sums[kind[i]][0] += l
    sums[kind[i]][1]++
  }
  const mean = { 1: sums[1][0] / Math.max(1, sums[1][1]), 2: sums[2][0] / Math.max(1, sums[2][1]) }
  apply(img, null, (r, g, b, i) => {
    if (!kind[i]) return [r, g, b]
    const target = kind[i] === 1 ? fabric : shirt
    // Softer contrast for the cloth, so folds do not turn into bright patches.
    const k = kind[i] === 1 ? Math.max(0.3, Math.pow(luminance(r, g, b) / mean[1], 0.55)) : Math.pow(luminance(r, g, b) / mean[2], 0.9)
    return target.map((c) => Math.min(255, c * k))
  })
}

/**
 * Gives the triangles that pass test(u, v, center) new texture places: uvAt(position) for each of their vertices. Also
 * the triangles lying on them (the back of a double-sided part). Used to turn the tie into shirt.
 */
export function remapFaces(prim, test, uvAt, nearOk = () => true) {
  const pos = prim.getAttribute('POSITION').getArray()
  const uvAttr = prim.getAttribute('TEXCOORD_0')
  const uv = uvAttr.getArray().slice()
  const idx = prim.getIndices().getArray()
  const centerOf = (t) => [0, 1, 2].map((k) => (pos[idx[t] * 3 + k] + pos[idx[t + 1] * 3 + k] + pos[idx[t + 2] * 3 + k]) / 3)
  const uvCenter = (t, k) => (uv[idx[t] * 2 + k] + uv[idx[t + 1] * 2 + k] + uv[idx[t + 2] * 2 + k]) / 3
  const picked = new Set()
  const centers = []
  for (let t = 0; t < idx.length; t += 3) {
    const c = centerOf(t)
    if (!test(uvCenter(t, 0), uvCenter(t, 1), c)) continue
    picked.add(t)
    centers.push(c)
  }
  for (let t = 0; t < idx.length; t += 3) {
    if (picked.has(t)) continue
    const c = centerOf(t)
    if (!nearOk(c)) continue
    if (centers.some((g) => Math.hypot(g[0] - c[0], g[1] - c[1], g[2] - c[2]) < 0.006)) picked.add(t)
  }
  const verts = new Set()
  for (const t of picked) for (let k = 0; k < 3; k++) verts.add(idx[t + k])
  for (const v of verts) {
    const [u, w] = uvAt([pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]])
    uv[v * 2] = u
    uv[v * 2 + 1] = w
  }
  uvAttr.setArray(uv)
  return picked.size
}

// ---------- Jewelry ----------

function sphere(r, seg = 10) {
  const pos = []
  const nrm = []
  const idx = []
  for (let i = 0; i <= seg; i++) {
    const th = (i / seg) * Math.PI
    for (let j = 0; j <= seg; j++) {
      const ph = (j / seg) * Math.PI * 2
      const n = [Math.sin(th) * Math.cos(ph), Math.cos(th), Math.sin(th) * Math.sin(ph)]
      nrm.push(...n)
      pos.push(...n.map((v) => v * r))
    }
  }
  for (let i = 0; i < seg; i++) for (let j = 0; j < seg; j++) {
    const a = i * (seg + 1) + j
    const b = a + seg + 1
    idx.push(a, b, a + 1, b, b + 1, a + 1)
  }
  return { pos, nrm, idx }
}

/** A ring around the x axis (its hole looks sideways, out of the head). */
function ring(R, r, seg = 18, side = 6) {
  const pos = []
  const nrm = []
  const idx = []
  for (let i = 0; i <= seg; i++) {
    const a = (i / seg) * Math.PI * 2
    for (let j = 0; j <= side; j++) {
      const b = (j / side) * Math.PI * 2
      const n = [Math.sin(b), Math.cos(a) * Math.cos(b), Math.sin(a) * Math.cos(b)]
      nrm.push(...n)
      pos.push(Math.sin(b) * r, Math.cos(a) * (R + Math.cos(b) * r), Math.sin(a) * (R + Math.cos(b) * r))
    }
  }
  for (let i = 0; i < seg; i++) for (let j = 0; j < side; j++) {
    const a = i * (side + 1) + j
    const b = a + side + 1
    idx.push(a, b, a + 1, b, b + 1, a + 1)
  }
  return { pos, nrm, idx }
}

/** Adds small metal pieces to a bone; each piece is placed by its center in model space (bind pose). */
export function jewelry(doc, body, boneName, pieces) {
  const skin = body.getSkin()
  const joints = skin.listJoints()
  const j = joints.findIndex((n) => n.getName() === boneName)
  const ibm = skin.getInverseBindMatrices().getElement(j, [])
  const toBone = (v, w) => [0, 1, 2].map((r) => ibm[r] * v[0] + ibm[4 + r] * v[1] + ibm[8 + r] * v[2] + (w ? ibm[12 + r] : 0))
  const metal = doc.createMaterial('Jewelry').setBaseColorFactor([0.93, 0.93, 0.95, 1]).setMetallicFactor(1).setRoughnessFactor(0.16)
  const buffer = doc.getRoot().listBuffers()[0]
  for (const { name, shape, at } of pieces) {
    const g = shape === 'stud' ? sphere(0.0024) : ring(0.0034, 0.0007)
    const pos = []
    const nrm = []
    for (let i = 0; i < g.pos.length / 3; i++) {
      pos.push(...toBone([g.pos[i * 3] + at[0], g.pos[i * 3 + 1] + at[1], g.pos[i * 3 + 2] + at[2]], true))
      const n = toBone([g.nrm[i * 3], g.nrm[i * 3 + 1], g.nrm[i * 3 + 2]], false)
      const l = Math.hypot(...n) || 1
      nrm.push(...n.map((v) => v / l))
    }
    const prim = doc
      .createPrimitive()
      .setAttribute('POSITION', doc.createAccessor().setType('VEC3').setArray(new Float32Array(pos)).setBuffer(buffer))
      .setAttribute('NORMAL', doc.createAccessor().setType('VEC3').setArray(new Float32Array(nrm)).setBuffer(buffer))
      .setIndices(doc.createAccessor().setType('SCALAR').setArray(new Uint16Array(g.idx)).setBuffer(buffer))
      .setMaterial(metal)
    const node = doc.createNode(name).setMesh(doc.createMesh(name).addPrimitive(prim))
    joints[j].addChild(node)
  }
}

/** The left ear: its lobe and a point on the upper rim (model space, bind pose). */
export function earPoints(prim, face) {
  const pos = prim.getAttribute('POSITION').getArray()
  const at = (i) => [pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]]
  let lobe = null
  for (let i = 0; i < pos.length / 3; i++) {
    const [x, y, z] = at(i)
    if (face.main[i] < 0.5 || x < 0.062 || y < face.E[1] - 0.065 || y > face.E[1] + 0.04 || z < face.zc - 0.05 || z > face.zc + 0.03) continue
    if (!lobe || y < lobe[1]) lobe = [x, y, z]
  }
  // The upper rim sits about 5 cm above the lobe and a little back: the outermost vertex near there.
  const near = [lobe[0], lobe[1] + 0.05, lobe[2] - 0.01]
  let top = null
  for (let i = 0; i < pos.length / 3; i++) {
    const p = at(i)
    if (face.main[i] < 0.5 || Math.hypot(p[1] - near[1], p[2] - near[2]) > 0.012) continue
    if (!top || p[0] > top[0]) top = p
  }
  return { lobe, top }
}

export const SWALLOW_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 170">
<g fill="#000">
<path d="M100 78 C 84 50, 52 26, 6 22 C 34 34, 58 52, 74 80 C 82 90, 92 94, 100 94 Z"/>
<path d="M100 78 C 116 50, 148 26, 194 22 C 166 34, 142 52, 126 80 C 118 90, 108 94, 100 94 Z"/>
<path d="M30 30 C 44 40, 60 54, 70 70" stroke="#000" stroke-width="3" fill="none"/>
<path d="M170 30 C 156 40, 140 54, 130 70" stroke="#000" stroke-width="3" fill="none"/>
<ellipse cx="100" cy="86" rx="11" ry="24"/>
<circle cx="100" cy="60" r="9"/>
<path d="M90 104 L 76 160 L 100 124 L 124 160 L 110 104 Z"/>
</g>
</svg>`
