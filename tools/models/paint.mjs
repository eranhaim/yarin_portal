// Painting on the textures of a model: read and write a texture, find where each texture pixel sits on the 3D
// surface, soft masks, color changes, and short hair strokes (beards, eyebrows).
import sharp from 'sharp'

export async function readTexture(texture) {
  const { data, info } = await sharp(Buffer.from(texture.getImage())).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  return { w: info.width, h: info.height, data: new Float32Array(data) }
}

export async function writeTexture(texture, img) {
  const bytes = new Uint8ClampedArray(img.data)
  const png = await sharp(Buffer.from(bytes.buffer), { raw: { width: img.w, height: img.h, channels: 4 } })
    .png()
    .toBuffer()
  texture.setImage(new Uint8Array(png)).setMimeType('image/png')
}

export const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x)
export const smoothstep = (a, b, x) => {
  const t = clamp01((x - a) / (b - a))
  return t * t * (3 - 2 * t)
}
export const lerp = (a, b, t) => a + (b - a) * t

/** Piecewise-linear lookup in a table of [x, y] pairs (sorted by x). */
export function table(points, x) {
  if (x <= points[0][0]) return points[0][1]
  for (let i = 1; i < points.length; i++) {
    const [x1, y1] = points[i]
    if (x <= x1) {
      const [x0, y0] = points[i - 1]
      return lerp(y0, y1, (x - x0) / (x1 - x0))
    }
  }
  return points[points.length - 1][1]
}

/** A small seeded random generator, so every build gives the same picture. */
export function random(seed = 1) {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = s
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/**
 * For each texture pixel: where it is on the surface (bind pose) and which way the surface faces, plus any
 * per-vertex values (interpolated). Pixels outside the UV islands copy their nearest neighbour, so painting has no seams.
 */
export function surfaceField(prim, w, h, perVertex = {}) {
  const pos = prim.getAttribute('POSITION').getArray()
  const nrm = prim.getAttribute('NORMAL').getArray()
  const uv = prim.getAttribute('TEXCOORD_0').getArray()
  const idx = prim.getIndices().getArray()
  const n = w * h
  const P = new Float32Array(n * 3)
  const N = new Float32Array(n * 3)
  const cover = new Uint8Array(n)
  const keys = Object.keys(perVertex)
  const V = Object.fromEntries(keys.map((k) => [k, new Float32Array(n)]))
  for (let t = 0; t < idx.length; t += 3) {
    const a = idx[t]
    const b = idx[t + 1]
    const c = idx[t + 2]
    const ax = uv[a * 2] * w, ay = uv[a * 2 + 1] * h
    const bx = uv[b * 2] * w, by = uv[b * 2 + 1] * h
    const cx = uv[c * 2] * w, cy = uv[c * 2 + 1] * h
    const den = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy)
    if (Math.abs(den) < 1e-9) continue
    const x0 = Math.max(0, Math.floor(Math.min(ax, bx, cx)))
    const x1 = Math.min(w - 1, Math.ceil(Math.max(ax, bx, cx)))
    const y0 = Math.max(0, Math.floor(Math.min(ay, by, cy)))
    const y1 = Math.min(h - 1, Math.ceil(Math.max(ay, by, cy)))
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const px = x + 0.5
        const py = y + 0.5
        const l1 = ((by - cy) * (px - cx) + (cx - bx) * (py - cy)) / den
        const l2 = ((cy - ay) * (px - cx) + (ax - cx) * (py - cy)) / den
        const l3 = 1 - l1 - l2
        if (l1 < -0.02 || l2 < -0.02 || l3 < -0.02) continue
        const i = y * w + x
        cover[i] = 1
        for (let k = 0; k < 3; k++) {
          P[i * 3 + k] = pos[a * 3 + k] * l1 + pos[b * 3 + k] * l2 + pos[c * 3 + k] * l3
          N[i * 3 + k] = nrm[a * 3 + k] * l1 + nrm[b * 3 + k] * l2 + nrm[c * 3 + k] * l3
        }
        for (const key of keys) V[key][i] = perVertex[key][a] * l1 + perVertex[key][b] * l2 + perVertex[key][c] * l3
      }
    }
  }
  // Grow the islands by a few pixels ("inside" keeps the pixels that really are on the surface).
  const inside = cover.slice()
  for (let pass = 0; pass < 6; pass++) {
    const grown = cover.slice()
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x
        if (cover[i]) continue
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const xx = x + dx
          const yy = y + dy
          if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue
          const j = yy * w + xx
          if (!cover[j]) continue
          for (let k = 0; k < 3; k++) {
            P[i * 3 + k] = P[j * 3 + k]
            N[i * 3 + k] = N[j * 3 + k]
          }
          for (const key of keys) V[key][i] = V[key][j]
          grown[i] = 1
          break
        }
      }
    }
    cover.set(grown)
  }
  return { w, h, P, N, cover, inside, V }
}

/** Per vertex: 1 on the largest connected piece of the mesh (the face and neck), 0 on the rest (teeth, tongue, eyes). */
export function mainIsland(prim) {
  const n = prim.getAttribute('POSITION').getCount()
  const idx = prim.getIndices().getArray()
  const parent = Int32Array.from({ length: n }, (_, i) => i)
  const find = (i) => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]]
    return i
  }
  for (let t = 0; t < idx.length; t += 3) {
    const a = find(idx[t])
    parent[find(idx[t + 1])] = a
    parent[find(idx[t + 2])] = a
  }
  const size = new Map()
  for (let t = 0; t < idx.length; t += 3) size.set(find(idx[t]), (size.get(find(idx[t])) ?? 0) + 1)
  const biggest = [...size.entries()].sort((a, b) => b[1] - a[1])[0][0]
  return Float32Array.from({ length: n }, (_, i) => (find(i) === biggest ? 1 : 0))
}

/** Box blur of a mask (a few passes look like a gaussian). */
export function blur(mask, w, h, radius, passes = 2) {
  let src = mask
  for (let p = 0; p < passes; p++) {
    const tmp = new Float32Array(w * h)
    const out = new Float32Array(w * h)
    for (let y = 0; y < h; y++) {
      let acc = 0
      const row = y * w
      for (let x = -radius; x <= radius; x++) acc += src[row + Math.min(w - 1, Math.max(0, x))]
      for (let x = 0; x < w; x++) {
        tmp[row + x] = acc / (2 * radius + 1)
        acc += src[row + Math.min(w - 1, x + radius + 1)] - src[row + Math.max(0, x - radius)]
      }
    }
    for (let x = 0; x < w; x++) {
      let acc = 0
      for (let y = -radius; y <= radius; y++) acc += tmp[Math.min(h - 1, Math.max(0, y)) * w + x]
      for (let y = 0; y < h; y++) {
        out[y * w + x] = acc / (2 * radius + 1)
        acc += tmp[Math.min(h - 1, y + radius + 1) * w + x] - tmp[Math.max(0, y - radius) * w + x]
      }
    }
    src = out
  }
  return src
}

export const luminance = (r, g, b) => 0.2126 * r + 0.7152 * g + 0.0722 * b

/** Mixes a color into the image where the mask is set: out = lerp(pixel, f(pixel), mask). */
export function apply(img, mask, f) {
  const d = img.data
  for (let i = 0, n = img.w * img.h; i < n; i++) {
    const m = mask ? mask[i] : 1
    if (m <= 0) continue
    const [r, g, b] = f(d[i * 4], d[i * 4 + 1], d[i * 4 + 2], i)
    d[i * 4] = lerp(d[i * 4], r, m)
    d[i * 4 + 1] = lerp(d[i * 4 + 1], g, m)
    d[i * 4 + 2] = lerp(d[i * 4 + 2], b, m)
  }
}

/** How much a color looks like skin (warm, medium saturation). */
export function skinness(r, g, b) {
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  if (max < 40 || r < g || g < b * 0.85) return 0
  const sat = (max - min) / max
  return smoothstep(0.1, 0.22, sat) * (1 - smoothstep(0.62, 0.8, sat)) * smoothstep(40, 90, max)
}

/**
 * Short hairs: each one a soft line drawn where the density mask allows. angle(x, y) gives the growth direction in
 * radians (0 = right, PI/2 = down the texture).
 */
export function hairs(img, density, { count, length, width = 1, color, spread = 0.35, alpha = 0.8, angle, seed = 7, vary = 0.25 }) {
  const { w, h, data } = img
  const rnd = random(seed)
  let drawn = 0
  for (let tries = 0; drawn < count && tries < count * 40; tries++) {
    const x = rnd() * w
    const y = rnd() * h
    const m = density[(y | 0) * w + (x | 0)]
    if (rnd() > m) continue
    drawn++
    const a = angle(x, y) + (rnd() - 0.5) * 2 * spread
    const len = length * (0.6 + rnd() * 0.8)
    const shade = 1 + (rnd() - 0.5) * 2 * vary
    const col = color.map((c) => c * shade)
    const steps = Math.max(2, Math.ceil(len * 2))
    const curve = (rnd() - 0.5) * 0.6
    for (let s = 0; s <= steps; s++) {
      const t = s / steps
      const aa = a + curve * t
      const px = x + Math.cos(aa) * len * t
      const py = y + Math.sin(aa) * len * t
      // Thinner and lighter toward the tip.
      const op = alpha * m * (1 - 0.6 * t)
      const r = width * (1 - 0.4 * t)
      const xi0 = Math.floor(px - r)
      const yi0 = Math.floor(py - r)
      for (let yy = yi0; yy <= Math.ceil(py + r); yy++) {
        for (let xx = xi0; xx <= Math.ceil(px + r); xx++) {
          if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue
          const dd = Math.hypot(xx + 0.5 - px, yy + 0.5 - py)
          const cov = clamp01(r + 0.5 - dd) * op * 0.5
          if (cov <= 0) continue
          const i = (yy * w + xx) * 4
          data[i] = lerp(data[i], col[0], cov)
          data[i + 1] = lerp(data[i + 1], col[1], cov)
          data[i + 2] = lerp(data[i + 2], col[2], cov)
        }
      }
    }
  }
  return drawn
}

/** Fine value noise (0-1), for patchy stubble. */
export function noise(w, h, cell, seed = 3) {
  const rnd = random(seed)
  const gw = Math.ceil(w / cell) + 2
  const gh = Math.ceil(h / cell) + 2
  const grid = new Float32Array(gw * gh).map(() => rnd())
  const out = new Float32Array(w * h)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const gx = x / cell
      const gy = y / cell
      const x0 = Math.floor(gx)
      const y0 = Math.floor(gy)
      const tx = gx - x0
      const ty = gy - y0
      const sx = tx * tx * (3 - 2 * tx)
      const sy = ty * ty * (3 - 2 * ty)
      const v00 = grid[y0 * gw + x0]
      const v10 = grid[y0 * gw + x0 + 1]
      const v01 = grid[(y0 + 1) * gw + x0]
      const v11 = grid[(y0 + 1) * gw + x0 + 1]
      out[y * w + x] = lerp(lerp(v00, v10, sx), lerp(v01, v11, sx), sy)
    }
  }
  return out
}
