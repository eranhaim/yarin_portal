import type { NotebookSource } from '../../lib/types'

/** Where a notebook entry links to: the lesson, the follow-up task or the practice session. */
export const customerNotebookLink = (source: NotebookSource): string | null =>
  source.kind === 'lesson' ? `/level/${source.chapterId}/task/${source.id}` : source.kind === 'follow' ? `/focus/${source.id}` : `/coach/${source.id}`

/** The same, on the admin customer page (the coach sessions have no admin page). */
export const adminNotebookLink = (source: NotebookSource): string | null =>
  source.kind === 'lesson' ? (source.workId ? `/admin/works?work=${source.workId}` : '#tasks') : source.kind === 'follow' ? '#follow' : null
