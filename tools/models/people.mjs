// Makes the Rocketbox people (as converted by avatar-studio) small enough for phones:
// keeps 6 moves and 4 face shapes, 1024 px textures, meshopt compression.
import { mkdirSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { io, slim } from './optimize.mjs'

// Usage: node people.mjs <folder with avatar-studio models/*.glb> <output folder> [ids...]
const [SOURCE, OUTPUT, ...only] = process.argv.slice(2)

mkdirSync(OUTPUT, { recursive: true })
for (const f of readdirSync(SOURCE).filter((f) => f.endsWith('.glb'))) {
  const id = f.split('_')[0]
  if (only.length && !only.includes(id)) continue
  const out = join(OUTPUT, `${id}.glb`)
  const doc = await io.read(join(SOURCE, f))
  await slim(doc)
  await io.write(out, doc)
  console.log(id, (statSync(join(SOURCE, f)).size / 1e6).toFixed(1), '->', (statSync(out).size / 1e6).toFixed(2), 'MB')
}
