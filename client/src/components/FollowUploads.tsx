import { useState } from 'react'
import { errorMessage } from '../lib/api'
import type { FollowTask } from '../lib/types'
import { uploadFollowFile } from '../lib/upload'
import { Icon } from './Icon'

// Uploads to a follow-up task (Yarin's files on the admin side, the customer's draft on the customer side):
// one file at a time, with a progress row for each.

type Upload = { key: string; name: string; progress: number; error?: string }

export function useFollowUploads(base: string, onTask: (task: FollowTask) => void) {
  const [uploads, setUploads] = useState<Upload[]>([])
  const busy = uploads.some((u) => !u.error)

  const patch = (key: string, value: Partial<Upload>) => setUploads((list) => list.map((u) => (u.key === key ? { ...u, ...value } : u)))

  const start = async (files: File[]) => {
    if (files.length === 0 || busy) return
    const queue = files.map((file) => ({ key: crypto.randomUUID(), file }))
    setUploads((list) => [...list.filter((u) => !u.error), ...queue.map(({ key, file }) => ({ key, name: file.name, progress: 0 }))])
    // One at a time, so big files do not compete for bandwidth.
    for (const { key, file } of queue) {
      try {
        onTask(await uploadFollowFile({ base, file, onProgress: (p) => patch(key, { progress: p }) }))
        setUploads((list) => list.filter((u) => u.key !== key))
      } catch (err) {
        patch(key, { error: errorMessage(err) })
      }
    }
  }

  const dismiss = (key: string) => setUploads((list) => list.filter((u) => u.key !== key))

  return { uploads, busy, start, dismiss }
}

export function UploadRows({ uploads, onDismiss }: { uploads: Upload[]; onDismiss: (key: string) => void }) {
  if (uploads.length === 0) return null
  return (
    <ul className="media__uploads">
      {uploads.map((u) => (
        <li key={u.key} className={u.error ? 'is-error' : ''}>
          <div className="media__upload-row">
            <span className="media__upload-name">
              <bdi>{u.name}</bdi>
            </span>
            <span className="ltr">{u.error ? 'נכשל' : `${Math.round(u.progress * 100)}%`}</span>
            {u.error && (
              <button type="button" className="icon-btn" onClick={() => onDismiss(u.key)} aria-label="סגירה">
                <Icon name="x" size={14} />
              </button>
            )}
          </div>
          {u.error ? (
            <span className="field__error">{u.error}</span>
          ) : (
            <div className="progress">
              <div className="progress__bar" style={{ width: `${u.progress * 100}%` }} />
            </div>
          )}
        </li>
      ))}
    </ul>
  )
}
