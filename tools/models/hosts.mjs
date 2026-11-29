// Yarin and Oren as 3D people: two Rocketbox people (avatar-studio) changed to look like them. The face texture gets
// their beard, eyebrows, skin tone and hair color; the hair cards are recolored; the face shape is adjusted a little;
// Oren's suit gets a light-blue shirt without a tie; Yarin gets earrings and a neck tattoo. Then the usual slimming.
//
// Usage: node hosts.mjs <folder with avatar-studio models/*.glb> <output folder> [yarin|oren ...] [--debug <folder>]
import { mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import sharp from 'sharp'
import { io, slim } from './optimize.mjs'
import { earPoints, remapFaces, hairlineY, inflate, jewelry, raiseHair, recolorSuit, soften, SWALLOW_SVG, tattoo } from './extras.mjs'
import { apply, blur, clamp01, hairs, lerp, luminance, mainIsland, noise, readTexture, skinness, smoothstep, surfaceField, table, writeTexture } from './paint.mjs'

const args = process.argv.slice(2)
const debugAt = args.indexOf('--debug')
const DEBUG = debugAt >= 0 ? args.splice(debugAt, 2)[1] : null
const [SOURCE, OUTPUT, ...only] = args

// ---------- The face: landmarks from the ARKit face shapes ----------

function faceFrame(prim, names) {
  const pos = prim.getAttribute('POSITION').getArray()
  const n = pos.length / 3
  const disp = (name) => {
    const d = prim.listTargets()[names.indexOf(name)].getAttribute('POSITION').getArray()
    const out = new Float32Array(n)
    for (let i = 0; i < n; i++) out[i] = Math.hypot(d[i * 3], d[i * 3 + 1], d[i * 3 + 2])
    return out
  }
  const maxOf = (w) => w.reduce((a, b) => Math.max(a, b), 0)
  const norm = (w) => {
    const m = maxOf(w)
    return w.map((v) => v / m)
  }
  const mean = (w, frac) => {
    const m = maxOf(w)
    const s = [0, 0, 0]
    let k = 0
    for (let i = 0; i < n; i++) {
      if (w[i] < frac * m) continue
      for (let j = 0; j < 3; j++) s[j] += pos[i * 3 + j]
      k++
    }
    return s.map((v) => v / k)
  }
  const eyeL = mean(disp('eyeBlinkLeft'), 0.6)
  const eyeR = mean(disp('eyeBlinkRight'), 0.6)
  const mouthL = mean(disp('mouthSmileLeft'), 0.6)
  const mouthR = mean(disp('mouthSmileRight'), 0.6)
  const E = eyeL.map((v, i) => (v + eyeR[i]) / 2)
  const M = mouthL.map((v, i) => (v + mouthR[i]) / 2)
  const s = Math.hypot(eyeL[0] - eyeR[0], eyeL[1] - eyeR[1], eyeL[2] - eyeR[2])
  let zmin = Infinity
  let zmax = -Infinity
  for (let i = 0; i < n; i++) {
    if (Math.abs(pos[i * 3 + 1] - E[1]) > 0.015) continue
    zmin = Math.min(zmin, pos[i * 3 + 2])
    zmax = Math.max(zmax, pos[i * 3 + 2])
  }
  const zc = (zmin + zmax) / 2
  const jaw = norm(disp('jawOpen'))
  let chinY = Infinity
  for (let i = 0; i < n; i++) if (jaw[i] > 0.4 && Math.abs(pos[i * 3]) < 0.015 && pos[i * 3 + 2] > M[2] - 0.04) chinY = Math.min(chinY, pos[i * 3 + 1])
  // The eyeballs turn with the eye-look shapes; the lips roll.
  const look = ['eyeLookUpLeft', 'eyeLookUpRight', 'eyeLookDownLeft', 'eyeLookDownRight', 'eyeLookInLeft', 'eyeLookInRight'].map(disp)
  const eye = norm(Float32Array.from({ length: n }, (_, i) => Math.max(...look.map((w) => w[i])))).map((v) => smoothstep(0.15, 0.4, v))
  const roll = [disp('mouthRollUpper'), disp('mouthRollLower')]
  const lip = norm(Float32Array.from({ length: n }, (_, i) => Math.max(roll[0][i], roll[1][i]))).map((v) => smoothstep(0.25, 0.55, v))
  return { E, M, s, zc, chinY, eyeL, eyeR, eye, lip, jaw, main: mainIsland(prim) }
}

/** Per texture pixel: the angle around the head (degrees, 0 = front, + = the person's left), height in eye spacings above the mouth. */
function faceCoords(field, face) {
  const n = field.w * field.h
  const th = new Float32Array(n)
  const hh = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    th[i] = (Math.atan2(field.P[i * 3], field.P[i * 3 + 2] - face.zc) * 180) / Math.PI
    hh[i] = (field.P[i * 3 + 1] - face.M[1]) / face.s
  }
  return { th, hh }
}

/** Moves the face vertices (and the shape keys stay relative). fn(x, y, z, i) returns the new position. */
function reshape(prim, fn) {
  const attr = prim.getAttribute('POSITION')
  const pos = attr.getArray().slice()
  for (let i = 0; i < pos.length / 3; i++) {
    const [x, y, z] = fn(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2], i)
    pos[i * 3] = x
    pos[i * 3 + 1] = y
    pos[i * 3 + 2] = z
  }
  attr.setArray(pos)
}

// ---------- Beards ----------

/** Beard density: 1 well below the cheek line `top` (by angle around the head), fading over `fade`; above a neckline. */
function beardArea(field, coords, face, o, grain) {
  const n = field.w * field.h
  const out = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    if (!field.cover[i] || field.V.main[i] < 0.5) continue
    const a = Math.abs(coords.th[i])
    if (a > o.sideMax + 8 || field.P[i * 3 + 2] - face.zc < -0.045) continue
    const y = field.P[i * 3 + 1]
    const jitter = (grain[i] - 0.5) * o.jitter
    const inside = table(o.top, a) + jitter - coords.hh[i]
    const up = smoothstep(-o.edge, o.fade, inside)
    const yb = lerp(face.chinY - o.neckDrop, face.M[1] - o.jawDrop, smoothstep(35, o.sideMax, a)) + jitter * face.s * 0.25
    const down = smoothstep(yb - o.neckFeather, yb + o.neckFeather, y)
    const side = 1 - smoothstep(o.sideMax - 4, o.sideMax + 4, a)
    out[i] = up * down * side
  }
  return out
}

function lipMask(img, field, coords) {
  // The lips: the roll shapes, plus their red color near the mouth.
  const n = img.w * img.h
  const out = new Float32Array(n)
  const d = img.data
  for (let i = 0; i < n; i++) {
    const a = Math.abs(coords.th[i])
    if (a > 30 || coords.hh[i] < -0.45 || coords.hh[i] > 0.3) continue
    const ratio = d[i * 4] / Math.max(1, d[i * 4 + 1])
    const red = smoothstep(1.42, 1.62, ratio)
    out[i] = Math.max(field.V.lip[i] * red, smoothstep(1.55, 1.75, ratio))
  }
  return blur(out, img.w, img.h, 2, 1)
}

/** Growth direction of facial hair in the texture: down the face; on the upper lip down and outward. */
const growth = (img, coords) => (x, y) => {
  const i = (y | 0) * img.w + (x | 0)
  const th = coords.th[i]
  const hh = coords.hh[i]
  const lip = hh > -0.05 && hh < 0.42 && Math.abs(th) < 26
  // In the texture the person's left is on the right (u grows with +x).
  return Math.PI / 2 - Math.sign(th) * (lip ? 0.6 : 0.12)
}

/** A beard: the shadow of dense hair over the skin, then short dark strands with a few lighter ones. */
function paintBeard(img, density, coords, o) {
  const [cr, cg, cb] = o.color
  apply(img, density, (r, g, b) => [lerp(r, cr, o.cover), lerp(g, cg, o.cover), lerp(b, cb, o.cover)])
  const angle = growth(img, coords)
  hairs(img, density, { count: o.strands, length: o.length, width: 0.85, color: o.color.map((c) => c * 0.7), spread: 0.4, alpha: 0.9, angle, seed: 11, vary: 0.2 })
  hairs(img, density, { count: Math.round(o.strands * 0.25), length: o.length * 0.8, width: 0.6, color: o.color.map((c) => c * 1.7 + 8), spread: 0.45, alpha: 0.35, angle, seed: 12 })
}

/** Short stubble: a gray-blue shadow and fine dots. */
function paintStubble(img, mask, coords, color, strength) {
  apply(img, mask, (r, g, b) => [lerp(r, color[0], 0.35 * strength), lerp(g, color[1], 0.35 * strength), lerp(b, color[2], 0.35 * strength)])
  let area = 0
  for (const m of mask) area += m
  hairs(img, mask, { count: Math.round(area * 0.18 * strength), length: 2.2, width: 0.55, color, spread: 0.6, alpha: 0.7 * strength, angle: growth(img, coords), seed: 21 })
}

// ---------- Hair, brows, skin and eyes ----------

/** Recolors hair pixels: their average brightness becomes `color`, and the strands keep their light and dark. */
function recolorHair(img, mask, color, contrast = 1) {
  const d = img.data
  let sum = 0
  let weight = 0
  for (let i = 0, n = img.w * img.h; i < n; i++) {
    const m = (mask ? mask[i] : 1) * (d[i * 4 + 3] / 255)
    sum += luminance(d[i * 4], d[i * 4 + 1], d[i * 4 + 2]) * m
    weight += m
  }
  const mean = Math.max(1, sum / Math.max(1e-6, weight))
  apply(img, mask, (r, g, b) => {
    const k = Math.pow(luminance(r, g, b) / mean, contrast)
    return color.map((c) => Math.min(255, c * k))
  })
}

function scalpMask(img, field, coords, face) {
  // Hair painted on the scalp: where hair grows (above the forehead line, above the ears, above the nape), and darker
  // than the skin of the forehead.
  const n = img.w * img.h
  const d = img.data
  const lum = (i) => luminance(d[i * 4], d[i * 4 + 1], d[i * 4 + 2])
  const forehead = []
  for (let i = 0; i < n; i++) if (field.inside[i] && Math.abs(coords.th[i]) < 15 && coords.hh[i] > 1.45 && coords.hh[i] < 1.75) forehead.push(lum(i))
  forehead.sort((a, b) => a - b)
  const skinLum = forehead[Math.floor(forehead.length / 2)] ?? 150
  const out = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    if (!field.cover[i] || field.V.main[i] < 0.5) continue
    const a = Math.abs(coords.th[i])
    const y = field.P[i * 3 + 1]
    // Above the ears at the sides, above the nape at the back; the face is excluded by the forehead line.
    const sideLine = lerp(face.E[1] + 0.02, face.M[1] - 0.005, smoothstep(105, 125, a))
    const region = a < 70 ? smoothstep(1.55, 1.75, coords.hh[i]) : smoothstep(sideLine - 0.006, sideLine + 0.006, y) * (a < 80 ? smoothstep(1.2, 1.5, coords.hh[i]) : 1)
    if (region <= 0) continue
    const dark = smoothstep(0.97, 0.8, lum(i) / skinLum)
    out[i] = region * Math.max(dark, 1 - skinness(d[i * 4], d[i * 4 + 1], d[i * 4 + 2]))
  }
  return blur(out, img.w, img.h, 1, 1)
}

function browMask(img, coords) {
  const { w, h, data } = img
  const n = w * h
  const lum = new Float32Array(n)
  for (let i = 0; i < n; i++) lum[i] = luminance(data[i * 4], data[i * 4 + 1], data[i * 4 + 2])
  const local = blur(lum, w, h, 18, 2)
  const out = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    const a = Math.abs(coords.th[i])
    const hh = coords.hh[i]
    if (a < 3 || a > 50 || hh < 1.02 || hh > 1.42) continue
    const dark = (local[i] - lum[i]) / Math.max(1, local[i])
    out[i] = smoothstep(0.04, 0.16, dark)
  }
  return out
}

/** Moves skin pixels toward a skin tone: per-channel gains, then less or more saturation. Clothes and hair stay. */
function tintSkin(img, { gains, saturation = 1 }, mask) {
  apply(img, null, (r, g, b, i) => {
    const k = skinness(r, g, b) * (mask ? mask[i] : 1)
    if (k <= 0) return [r, g, b]
    let [R, G, B] = [r * gains[0], g * gains[1], b * gains[2]]
    const l = luminance(R, G, B)
    R = l + (R - l) * saturation
    G = l + (G - l) * saturation
    B = l + (B - l) * saturation
    return [lerp(r, R, k), lerp(g, G, k), lerp(b, B, k)]
  })
}

/** Iris color: a disc around the pupil (the darkest spot on the eyeball) turns brown, keeping its light. */
function recolorEyes(img, field, color) {
  const { w, h, data } = img
  let sx = 0
  let sy = 0
  let k = 0
  for (let i = 0; i < w * h; i++) {
    // Only pixels really on the eyeball (the background outside the islands is black too).
    if (!field.inside[i] || field.V.eye[i] < 0.5 || luminance(data[i * 4], data[i * 4 + 1], data[i * 4 + 2]) > 22) continue
    sx += i % w
    sy += Math.floor(i / w)
    k++
  }
  if (!k) return
  const cx = sx / k
  const cy = sy / k
  const radius = Math.sqrt(k / Math.PI) * 2.7
  // The iris's average light becomes the brown's light.
  let sum = 0
  let cnt = 0
  for (let i = 0; i < w * h; i++) {
    if (Math.hypot((i % w) - cx, Math.floor(i / w) - cy) > radius) continue
    sum += luminance(data[i * 4], data[i * 4 + 1], data[i * 4 + 2])
    cnt++
  }
  const target = Math.max(1, sum / cnt)
  apply(img, null, (r, g, b, i) => {
    const d = Math.hypot((i % w) - cx, Math.floor(i / w) - cy)
    const m = 1 - smoothstep(radius * 0.92, radius * 1.08, d)
    if (m <= 0) return [r, g, b]
    const l = luminance(r, g, b) / target
    return [lerp(r, color[0] * l, m), lerp(g, color[1] * l, m), lerp(b, color[2] * l, m)]
  })
}

async function saveDebug(img, name) {
  if (!DEBUG) return
  mkdirSync(DEBUG, { recursive: true })
  await sharp(Buffer.from(new Uint8ClampedArray(img.data).buffer), { raw: { width: img.w, height: img.h, channels: 4 } })
    .resize(1024, 1024)
    .jpeg({ quality: 88 })
    .toFile(join(DEBUG, `${name}.jpg`))
}

// ---------- The people ----------

const YARIN_TOP = [[0, 0.33], [13, 0.33], [20, 0.25], [28, 0.28], [42, 0.4], [56, 0.53], [68, 0.7], [80, 0.92]]

const RECIPES = {
  yarin: {
    base: 'leo',
    skin: { gains: [0.97, 0.955, 0.94], saturation: 0.86 },
    hair: [18, 15, 14],
    // A longer, stronger chin (meters, along the jaw shape).
    chin: 0.006,
    beard: {
      area: {
        top: YARIN_TOP,
        edge: 0.03,
        fade: 0.13,
        jitter: 0.1,
        sideMax: 80,
        neckDrop: 0.014,
        jawDrop: 0.032,
        neckFeather: 0.007,
      },
      color: [24, 20, 18],
      cover: 0.86,
      strands: 70000,
      length: 6,
    },
    stubble: { strength: 0.5, color: [40, 36, 36] },
    brows: { darken: 0.55, grow: 3 },
    // Slicked-back wet look.
    glossyHair: true,
    // A fitness coach: fuller shoulders, arms and chest (meters, by bone).
    muscle: {
      'mixamorig:LeftArm': 0.009,
      'mixamorig:RightArm': 0.009,
      'mixamorig:LeftForeArm': 0.005,
      'mixamorig:RightForeArm': 0.005,
      'mixamorig:LeftShoulder': 0.007,
      'mixamorig:RightShoulder': 0.007,
      'mixamorig:Spine2': 0.009,
      'mixamorig:Spine1': 0.004,
    },
    earrings: true,
    neckTattoo: { angle: 82, drop: 0.058, width: 0.05, tilt: -0.35 },
  },
  oren: {
    base: 'arjun',
    skin: { gains: [1.0, 0.985, 0.965], saturation: 0.96 },
    hair: [34, 24, 18],
    // A slimmer lower face (share of the width taken off at the jaw).
    slim: 0.06,
    // A textured quiff: the front and top of the hair stand higher (meters).
    quiff: 0.009,
    // He is in his early twenties: softer lines.
    soften: 0.65,
    suit: { fabric: [18, 25, 46], shirt: [176, 202, 232] },
    beard: {
      area: {
        // A thin moustache, a soul patch and chin, and a short strap along the jaw up to the sideburns.
        top: [[0, 0.3], [11, 0.29], [16, 0.06], [21, -0.32], [40, -0.38], [55, -0.3], [68, -0.05], [80, 0.45]],
        edge: 0.03,
        fade: 0.12,
        jitter: 0.12,
        sideMax: 80,
        neckDrop: 0.008,
        jawDrop: 0.03,
        neckFeather: 0.006,
      },
      color: [24, 18, 15],
      cover: 0.4,
      strands: 30000,
      length: 3.6,
    },
    stubbleTop: 0.75,
    stubble: { strength: 0.3, color: [60, 50, 46] },
    brows: { darken: 0.62, grow: 3 },
  },
}

async function build(id) {
  const recipe = RECIPES[id]
  const file = readdirSync(SOURCE).find((f) => f.startsWith(`${recipe.base}_`) && f.endsWith('.glb'))
  const doc = await io.read(join(SOURCE, file))
  const root = doc.getRoot()
  const nodeOf = (name) => root.listNodes().find((n) => n.getName() === name)
  const body = nodeOf('Body')
  const prim = body.getMesh().listPrimitives()[0]
  const names = body.getMesh().getExtras().targetNames
  let face = faceFrame(prim, names)
  const headTex = prim.getMaterial().getBaseColorTexture()
  const img = await readTexture(headTex)

  // The face shape.
  if (recipe.chin) {
    // Only below the lower lip, so the mouth stays closed.
    const { jaw, main, M } = face
    reshape(prim, (x, y, z, i) => {
      const k = recipe.chin * smoothstep(0.2, 0.8, jaw[i]) * main[i] * (1 - smoothstep(M[1] - 0.032, M[1] - 0.012, y))
      return [x, y - k, z + k * 0.3]
    })
    face = faceFrame(prim, names)
  }

  if (recipe.slim) {
    // Narrower cheeks and jaw: nothing changes at the eyes, the ears or the neck.
    const { E, M, chinY, zc } = face
    reshape(prim, (x, y, z) => {
      const a = Math.abs((Math.atan2(x, z - zc) * 180) / Math.PI)
      const t = 1 - smoothstep(M[1] - 0.005, E[1] - 0.012, y) // 0 at the eyes, 1 at the mouth and below
      const neck = smoothstep(chinY - 0.02, chinY + 0.004, y) // 0 on the neck
      // The jaw angle under the ear narrows too, but not the ear itself.
      const ear = 1 - smoothstep(66, 80, a) * smoothstep(E[1] - 0.06, E[1] - 0.045, y)
      const side = 1 - smoothstep(92, 104, a)
      return [x * (1 - recipe.slim * t * neck * ear * side), y, z]
    })
    face = faceFrame(prim, names)
  }

  if (recipe.quiff) raiseHair(prim, face, hairlineY(prim, img, face), recipe.quiff)

  // The face texture.
  const field = surfaceField(prim, img.w, img.h, { eye: face.eye, lip: face.lip, main: face.main })
  const coords = faceCoords(field, face)
  await saveDebug(img, `${id}-0-before`)

  if (recipe.eyes) recolorEyes(img, field, recipe.eyes)
  const scalp = scalpMask(img, field, coords, face)
  recolorHair(img, scalp, recipe.hair)
  const skinArea = Float32Array.from(scalp, (v, i) => (1 - v) * field.V.main[i])
  tintSkin(img, recipe.skin, skinArea)

  const brows = blur(browMask(img, coords), img.w, img.h, recipe.brows.grow, 2).map((v) => clamp01(v * 1.6))
  const k = recipe.brows.darken
  apply(img, brows, (r, g, b) => [r * (1 - k) + recipe.hair[0] * k, g * (1 - k) + recipe.hair[1] * k, b * (1 - k) + recipe.hair[2] * k])

  if (recipe.beard) {
    const lips = lipMask(img, field, coords)
    const grain = noise(img.w, img.h, 14, 5)
    const fine = noise(img.w, img.h, 4, 9)
    const area = beardArea(field, coords, face, recipe.beard.area, grain)
    if (recipe.stubble) {
      // Stubble a little above the beard line, on the cheeks.
      const wideTop = recipe.stubbleTop ? YARIN_TOP.map(([a, t]) => [a, Math.max(t, 0) * recipe.stubbleTop + 0.05]) : recipe.beard.area.top.map(([a, t]) => [a, t + 0.22])
      const wide = beardArea(field, coords, face, { ...recipe.beard.area, top: wideTop, fade: 0.2 }, grain)
      const stubble = wide.map((v, i) => clamp01(v - area[i]) * (1 - lips[i]) * (0.6 + 0.4 * fine[i]))
      paintStubble(img, stubble, coords, recipe.stubble.color, recipe.stubble.strength)
    }
    const density = area.map((v, i) => Math.pow(v, 0.8) * (1 - lips[i]) * (0.8 + 0.2 * fine[i]))
    paintBeard(img, density, coords, recipe.beard)
  }
  if (recipe.soften) {
    soften(img, coords, field, recipe.soften)
    const normalTex = prim.getMaterial().getNormalTexture()
    if (normalTex) {
      const nimg = await readTexture(normalTex)
      if (nimg.w === img.w) {
        soften(nimg, coords, field, recipe.soften, [128, 128, 255])
        await writeTexture(normalTex, nimg)
      }
    }
  }
  if (recipe.neckTattoo) {
    const t = recipe.neckTattoo
    const a = (t.angle * Math.PI) / 180
    const at = [0.055 * Math.sin(a), face.M[1] - t.drop, face.zc - 0.005 + 0.055 * Math.cos(a)]
    await tattoo(img, field, SWALLOW_SVG, { at, width: t.width, tilt: t.tilt })
  }
  await saveDebug(img, `${id}-1-after`)
  await writeTexture(headTex, img)

  if (recipe.earrings) {
    const ear = earPoints(prim, face)
    jewelry(doc, body, 'mixamorig:Head', [
      { name: 'X_earring', shape: 'stud', at: [ear.lobe[0] + 0.0022, ear.lobe[1] + 0.001, ear.lobe[2] + 0.002] },
      { name: 'X_ear_ring', shape: 'ring', at: [ear.top[0] + 0.0008, ear.top[1], ear.top[2]] },
    ])
  }

  if (recipe.muscle) {
    for (const name of ['Outfit_formal', 'Skin_formal', 'Outfit_original', 'Skin_original', 'Top_shirt', 'Skin_shirt', 'Top_tee', 'Skin_tee']) {
      const node = nodeOf(name)
      if (node?.getSkin()) inflate(node, recipe.muscle, ['mixamorig:Spine2', 'mixamorig:Spine1'])
    }
  }

  if (recipe.suit) {
    const suit = nodeOf('Outfit_formal')
    const sprim = suit.getMesh().listPrimitives()[0]
    const stex = sprim.getMaterial().getBaseColorTexture()
    const simg = await readTexture(stex)
    // No tie: its triangles (they use the texture between the shoes and hang in front of the chest) take the middle
    // of the shirt front instead, so the tie reads as the shirt's button strip.
    const dropped = remapFaces(
      sprim,
      (u, v, c) => v > 0.84 && u > 0.355 && u < 0.635 && Math.abs(c[0]) < 0.07 && c[1] > 1.1,
      ([x, y]) => [Math.min(0.53, Math.max(0.47, 0.5 + x * 0.9)), Math.min(0.56, Math.max(0.47, 0.47 + (1.46 - y) * 0.42))],
      // The back of the tie hangs below the collar, in the middle.
      (c) => Math.abs(c[0]) < 0.035 && c[1] > 1.24 && c[1] < 1.455,
    )
    recolorSuit(simg, recipe.suit)
    await writeTexture(stex, simg)
    console.log(id, 'tie triangles turned into shirt:', dropped)
  }

  // The hair cards.
  const hairNode = nodeOf('Hair')
  if (hairNode) {
    const tex = hairNode.getMesh().listPrimitives()[0].getMaterial().getBaseColorTexture()
    const himg = await readTexture(tex)
    recolorHair(himg, null, recipe.hair)
    await writeTexture(tex, himg)
    if (recipe.glossyHair) {
      const material = hairNode.getMesh().listPrimitives()[0].getMaterial()
      material.setRoughnessFactor(0.32).setExtras({ ...material.getExtras(), gloss: true })
    }
  }

  await slim(doc)
  const out = join(OUTPUT, `${id}.glb`)
  await io.write(out, doc)
  console.log(id, 'from', recipe.base, '->', (statSync(out).size / 1e6).toFixed(2), 'MB')
  if (DEBUG) writeFileSync(join(DEBUG, `${id}-face.json`), JSON.stringify({ E: face.E, M: face.M, s: face.s, zc: face.zc, chinY: face.chinY }, null, 1))
}

mkdirSync(OUTPUT, { recursive: true })
for (const id of only.length ? only : Object.keys(RECIPES)) await build(id)
