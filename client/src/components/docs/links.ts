import type { DocFollowItem, DocLessonItem } from '../../lib/types'

// Where the source of a document opens: the lesson or the task for the customer, the check of the work for the team
// ("#follow" scrolls to the follow-up tasks on the admin customer page).

export const customerDocLink = (item: DocLessonItem | DocFollowItem) => (item.kind === 'lesson' ? `/level/${item.chapterId}/task/${item.id}` : `/focus/${item.id}`)

export const adminDocLink = (item: DocLessonItem | DocFollowItem) =>
  item.kind === 'lesson' ? (item.workId ? `/admin/works?work=${item.workId}` : '#tasks') : '#follow'
