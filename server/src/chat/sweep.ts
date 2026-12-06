import { ChatMessage } from '../models/Chat.ts'
import { deleteObjects, listObjects, storageEnabled } from '../storage.ts'

// A file goes up to the bucket as soon as it is attached, before the message goes out.
// A closed tab or a lost connection leaves it there with no message. Once it is a day old, it goes.

const MAX_AGE_MS = 24 * 60 * 60 * 1000
const EVERY_MS = 6 * 60 * 60 * 1000
const BATCH = 25

/** Deletes chat files that are older than a day and that no message uses. Returns how many went. */
export async function sweepChatUploads(now = Date.now()): Promise<number> {
  let removed = 0
  for await (const page of listObjects('chat/')) {
    const old = page.filter((o) => now - o.lastModified.getTime() > MAX_AGE_MS).map((o) => o.key)
    if (old.length === 0) continue
    const used = await ChatMessage.find({ 'files.key': { $in: old } }).select('files.key').lean<{ files: { key: string }[] }[]>()
    const kept = new Set(used.flatMap((m) => m.files.map((f) => f.key)))
    const orphans = old.filter((key) => !kept.has(key))
    for (let i = 0; i < orphans.length; i += BATCH) await deleteObjects(orphans.slice(i, i + BATCH))
    removed += orphans.length
  }
  return removed
}

/** Production only: a developer's computer uses the same bucket with other data, and would delete live files. */
export function startChatSweep(): void {
  if (!storageEnabled) return
  const run = () =>
    sweepChatUploads()
      .then((n) => {
        if (n) console.log(`Chat: deleted ${n} uploaded files that no message uses`)
      })
      .catch((err: unknown) => console.error('The chat file sweep failed', err))
  setTimeout(run, 10 * 60_000).unref()
  setInterval(run, EVERY_MS).unref()
}
