import { isViewOnly, onWrite } from './api'
import { runningEntry } from './freshBuild'

// Copies of the customer's own data in this browser. A screen starts from the copy of the last visit (no wait), the
// portal reads the data again as always, and the screen changes only if the data did.
//
// The rules that keep it safe:
// - Whose copy: each copy belongs to one sign-in. The server gives the browser a random label when a customer signs
//   in (the `yp_cache` cookie, see server/src/auth/session.ts) and takes it away when they sign out; it ends with
//   the session. A copy is read only under the label it was saved with, so another customer in the same browser
//   (or the same customer after the session ended) never gets it. Copies of other labels are deleted.
// - "View as the customer" (an admin): nothing is read and nothing is saved, and the admin screens never use this.
// - A change (any request that is not a read) deletes the copies, when it is sent and again when it is answered. The
//   screen saves the new data after it, so a reload never shows the data from before the change.
// - A copy is from one build of the portal (a deploy can change the shape of the data), lives at most a week, and has
//   a size limit. A browser that blocks storage or has no room: no copies, and no error.
// - Only the short list of reads below, all of them data that the customer's own screens already hold.

/** The reads that are kept. */
export type SavedPath = '/auth/me' | '/me/plan' | '/me/profile' | '/me/game' | '/public/hosts'
const PATHS: SavedPath[] = ['/auth/me', '/me/plan', '/me/profile', '/me/game', '/public/hosts']

const PREFIX = 'yp:saved:'
const LABEL_COOKIE = 'yp_cache'
const VIEW_COOKIE = 'yp_viewing'
const LABEL = /^[a-f0-9]{32}$/
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000
/** Characters of one copy (a plan with its lessons is about 100,000). */
const MAX_SIZE = 600_000

type Entry = { build: string; at: number; data: unknown }

function cookie(name: string): string | null {
  try {
    for (const part of document.cookie.split('; ')) {
      if (part.startsWith(`${name}=`)) return part.slice(name.length + 1)
    }
  } catch {
    // Cookies can be blocked.
  }
  return null
}

let build: string | null | undefined
/** The build these copies are from. The dev server has none, and keeps no copies (the data's shape changes there). */
function buildId(): string | null {
  if (build === undefined) build = runningEntry()
  return build
}

/** The label of the sign-in that the copies belong to; null: read nothing and save nothing. */
function owner(): string | null {
  if (isViewOnly() || cookie(VIEW_COOKIE)) return null
  if (!buildId()) return null
  const label = cookie(LABEL_COOKIE)
  return label && LABEL.test(label) ? label : null
}

/** Every key of ours in the storage. */
function keys(): string[] {
  const found: string[] = []
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i)
      if (key?.startsWith(PREFIX)) found.push(key)
    }
  } catch {
    // Storage can be blocked.
  }
  return found
}

function remove(key: string) {
  try {
    localStorage.removeItem(key)
  } catch {
    // Storage can be blocked.
  }
}

/** The copy of a read from the last visit of this sign-in, or null. */
export function readSaved<T>(path: SavedPath): T | null {
  const label = owner()
  if (!label) return null
  const key = `${PREFIX}${label}:${path}`
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return null
    const entry = JSON.parse(raw) as Partial<Entry>
    const age = Date.now() - (typeof entry.at === 'number' ? entry.at : 0)
    if (entry.build !== buildId() || age < 0 || age > MAX_AGE_MS || entry.data === undefined) {
      remove(key)
      return null
    }
    return entry.data as T
  } catch {
    remove(key)
    return null
  }
}

/** Keeps the answer of a read for the next visit. */
export function writeSaved(path: SavedPath, data: unknown): void {
  const label = owner()
  const from = buildId()
  if (!label || !from || !PATHS.includes(path)) return
  const key = `${PREFIX}${label}:${path}`
  let text: string
  try {
    text = JSON.stringify({ build: from, at: Date.now(), data } satisfies Entry)
  } catch {
    return
  }
  if (text.length > MAX_SIZE) {
    remove(key)
    return
  }
  try {
    localStorage.setItem(key, text)
  } catch {
    // No room (or storage is blocked): an old copy must not stay in place of the new data.
    remove(key)
  }
}

/** Deletes the copies of the customer's data (the hosts are the same for everyone, and stay). */
export function dropSaved(): void {
  for (const key of keys()) {
    if (!key.endsWith(':/public/hosts')) remove(key)
  }
}

/** Deletes every copy: on sign-out, and when the data on the screen is not this sign-in's. */
export function clearSaved(): void {
  for (const key of keys()) remove(key)
}

/** At the start of the app: deletes what cannot be read any more (another sign-in, an ended session, an old build,
 * an old copy), so data does not stay in the browser after its session. */
export function sweepSaved(): void {
  // In an admin's view as the customer the copies of the browser's own customer are not touched, not even read.
  if (cookie(VIEW_COOKIE)) return
  const label = cookie(LABEL_COOKIE)
  const from = buildId()
  for (const key of keys()) {
    const mine = label !== null && LABEL.test(label) && key.startsWith(`${PREFIX}${label}:`)
    let fresh = false
    if (mine && from) {
      try {
        const entry = JSON.parse(localStorage.getItem(key) ?? '{}') as Partial<Entry>
        const age = Date.now() - (typeof entry.at === 'number' ? entry.at : 0)
        fresh = entry.build === from && age >= 0 && age <= MAX_AGE_MS
      } catch {
        fresh = false
      }
    }
    if (!fresh) remove(key)
  }
}

// A change the customer makes: the copies are from before it. (Admin requests change nothing of this sign-in from
// this tab's point of view; the next read brings what an admin changed.)
onWrite((path) => {
  // An admin (also one who leaves a view as the customer) touches nothing here.
  if (path.startsWith('/admin/') || path === '/auth/view/exit') return
  // Sign-in, sign-out, a new password: nothing of before stays.
  if (path.startsWith('/auth/')) clearSaved()
  else dropSaved()
})
