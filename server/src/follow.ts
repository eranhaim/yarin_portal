import { randomUUID } from 'node:crypto'
import type { Response } from 'express'
import { z } from 'zod'
import { dropStaleUploads, followKey, MAX_FOLLOW_FILES, toFollowTaskView, type FollowTaskDoc } from './models/FollowTask.ts'
import { deleteObject, deleteObjects, headObject, signedUploadUrl, storageEnabled } from './storage.ts'
import { MAX_UPLOAD_BYTES, safeFileName } from './uploads.ts'

// File uploads of follow-up tasks, the same for both sides:
//   1. POST …/files                  -> a "pending" file on the task and a signed upload URL
//   2. The browser PUTs the file straight to the bucket (with progress).
//   3. POST …/files/:fileId/complete -> checks the object exists and marks the file "ready"
// Yarin's files go to task.files; the customer's files go to task.draft until they hand them in.

export const uploadBody = z.object({
  fileName: z.string().trim().min(1).max(255),
  contentType: z.string().trim().max(200).default('application/octet-stream'),
  size: z.number().int().positive().max(MAX_UPLOAD_BYTES, 'גודל קובץ מקסימלי: 5GB'),
})

type List = 'files' | 'draft'

export async function startUpload(task: FollowTaskDoc, list: List, body: z.infer<typeof uploadBody>, res: Response): Promise<void> {
  if (!storageEnabled) {
    res.status(503).json({ error: 'אחסון הקבצים לא מוגדר' })
    return
  }
  const stale = dropStaleUploads(task)
  if (stale.length) await deleteObjects(stale).catch((err) => console.warn('Could not delete stale uploads', err))
  if (task[list].length >= MAX_FOLLOW_FILES) {
    if (stale.length) await task.save()
    res.status(409).json({ error: `אפשר לצרף עד ${MAX_FOLLOW_FILES} קבצים. מחקו קובץ ונסו שוב.` })
    return
  }
  const key = followKey(task.customerId, task._id, safeFileName(body.fileName), randomUUID())
  task[list].push({ key, fileName: body.fileName, contentType: body.contentType, size: body.size, status: 'pending', at: new Date() })
  await task.save()
  const file = task[list][task[list].length - 1]!
  res.status(201).json({
    file: { id: file._id.toString(), fileName: file.fileName },
    upload: { url: await signedUploadUrl(key, body.contentType), method: 'PUT', headers: { 'Content-Type': body.contentType } },
  })
}

/** Marks an upload as finished. Returns false (and answers) when the file is not in the bucket. */
export async function completeUpload(task: FollowTaskDoc, list: List, fileId: string, res: Response): Promise<boolean> {
  const file = task[list].id(fileId)
  if (!file) {
    res.status(404).json({ error: 'הקובץ לא נמצא' })
    return false
  }
  if (file.status !== 'ready') {
    const head = await headObject(file.key)
    if (!head) {
      res.status(409).json({ error: 'ההעלאה לא הגיעה לאחסון. נסו שוב.' })
      return false
    }
    file.size = head.size
    file.status = 'ready'
    await task.save()
  }
  return true
}

export async function removeFile(task: FollowTaskDoc, list: List, fileId: string, res: Response): Promise<boolean> {
  const file = task[list].id(fileId)
  if (!file) {
    res.status(404).json({ error: 'הקובץ לא נמצא' })
    return false
  }
  const key = file.key
  task[list].pull(file._id)
  await task.save()
  await deleteObject(key).catch((err) => console.warn('Could not delete a follow-up task file', err))
  return true
}

export const sendTask = async (res: Response, task: FollowTaskDoc, status = 200) => {
  res.status(status).json({ task: await toFollowTaskView(task) })
}
