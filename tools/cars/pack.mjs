// Makes a built car (build.py) light enough for phones: joins the parts of one material, welds, trims the triangles a
// little, and compresses (meshopt). The wheels keep their own nodes (the app turns them).
//
//   node pack.mjs <in.glb> <out.glb> [--ratio 0.6]
//   node pack.mjs <in-lod.glb> <out-lod.glb> --layers     (the traffic copy of lod.py: its five meshes keep their names)
//
// Run `npm install` in ../models first (this script uses its packages).
import { createRequire } from 'node:module'
import { statSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const require = createRequire(new URL('../models/package.json', import.meta.url))
const load = (name) => import(pathToFileURL(require.resolve(name)).href)
const { NodeIO } = await load('@gltf-transform/core')
const { ALL_EXTENSIONS } = await load('@gltf-transform/extensions')
const { dedup, join, meshopt, prune, simplify, weld, flatten } = await load('@gltf-transform/functions')
const { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } = await load('meshoptimizer')

const args = process.argv.slice(2)
const flag = (name, fallback) => (args.includes(name) ? args.splice(args.indexOf(name), 2)[1] : fallback)
const ratio = Number(flag('--ratio', '0.7'))
const layers = args.includes('--layers') && args.splice(args.indexOf('--layers'), 1).length > 0
const [input, output] = args
await Promise.all([MeshoptDecoder.ready, MeshoptEncoder.ready, MeshoptSimplifier.ready])
const io = () => new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder })

async function pack(out, keep, error) {
  const doc = await io().read(input)
  await doc.transform(dedup(), flatten(), join({ keepNamed: true }), weld(), simplify({ simplifier: MeshoptSimplifier, ratio: keep, error }), prune({ keepAttributes: true }), meshopt({ encoder: MeshoptEncoder, level: 'medium' }))
  await io().write(out, doc)
  let tris = 0
  for (const mesh of doc.getRoot().listMeshes()) for (const p of mesh.listPrimitives()) tris += (p.getIndices()?.getCount() ?? 0) / 3
  console.log(`${out}: ${Math.round(tris)} triangles, ${Math.round(statSync(out).size / 1024)} KB`)
}

async function packLayers(out) {
  const doc = await io().read(input)
  await doc.transform(dedup(), weld(), prune({ keepAttributes: false }), meshopt({ encoder: MeshoptEncoder, level: 'medium' }))
  await io().write(out, doc)
  let tris = 0
  for (const mesh of doc.getRoot().listMeshes()) for (const p of mesh.listPrimitives()) tris += (p.getIndices()?.getCount() ?? 0) / 3
  console.log(`${out}: ${Math.round(tris)} triangles in ${doc.getRoot().listNodes().map((n) => n.getName()).join(', ')}, ${Math.round(statSync(out).size / 1024)} KB`)
}

if (layers) await packLayers(output)
else await pack(output, ratio, 0.0008)
