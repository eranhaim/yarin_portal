import { kindOf } from '../ai/files.ts'

// Which handed-in files make up the version that the examiner checks.
// A customer who fixes the work uploads a new file, and the old one usually stays in the list. The examiner must
// check the new file, and must not mix it up with the version it already checked (Daniel, 2026-12-03).

type Upload = { fileName: string; contentType: string; createdAt: Date }

/** A video or a recording (anything else is a document: Word, PDF, a picture of a page ...). */
export const isMediaFile = (file: Pick<Upload, 'fileName' | 'contentType'>) => kindOf({ name: file.fileName, contentType: file.contentType }) === 'media'

const partOf = (file: Upload) => (isMediaFile(file) ? 'video' : 'document')

export type WorkSplit<T> = {
  /** Handed in since the version before this one. */
  fresh: T[]
  /** Handed in earlier and not replaced: the newest earlier files of a part (worksheet or video) that came only then. */
  kept: T[]
  /** Older files that newer files of the same part replace. The examiner does not get them. */
  replaced: T[]
}

/**
 * Splits the files of a task by version. "before" are the times the earlier versions were made, oldest first
 * (for the first version: none, and every file is new).
 */
export function splitWork<T extends Upload>(files: T[], before: Date[]): WorkSplit<T> {
  const versionOfFile = (file: T) => {
    const index = before.findIndex((at) => file.createdAt.getTime() <= at.getTime())
    return index === -1 ? before.length : index
  }
  const now = before.length
  const fresh = files.filter((f) => versionOfFile(f) === now)
  const freshParts = new Set(fresh.map(partOf))
  const kept: T[] = []
  for (const part of ['document', 'video'] as const) {
    if (freshParts.has(part)) continue
    const older = files.filter((f) => partOf(f) === part && versionOfFile(f) < now)
    if (older.length === 0) continue
    const latest = Math.max(...older.map(versionOfFile))
    kept.push(...older.filter((f) => versionOfFile(f) === latest))
  }
  const replaced = files.filter((f) => !fresh.includes(f) && !kept.includes(f))
  return { fresh, kept, replaced }
}
