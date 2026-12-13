import { api } from '../../lib/api'
import type { BroadcastAttachment, BroadcastFileKind } from '../../lib/types'
import type { IconName } from '../../components/Icon'

// Shared by the broadcast dialog and its attach bar (kept apart so that fast refresh works on both).

/** The file in the draft, and a local copy for the preview (this browser can always play its own file). */
export type Draft = { file: BroadcastAttachment; local: string | null }

export const KIND_ICON: Record<BroadcastFileKind, IconName> = { video: 'video', audio: 'mic', image: 'image', file: 'file' }
export const KIND_LABEL: Record<BroadcastFileKind, string> = { video: 'סרטון', audio: 'הקלטה', image: 'תמונה', file: 'קובץ PDF' }

export function kindOf(type: string): BroadcastFileKind | null {
  if (type === 'application/pdf') return 'file'
  const top = type.split('/')[0]
  return top === 'video' || top === 'audio' || top === 'image' ? top : null
}

/** Removes an uploaded file that will not go out (removed or replaced). The server keeps files of sent messages. */
export function discardFile(draft: Draft | null): void {
  if (!draft) return
  if (draft.local) URL.revokeObjectURL(draft.local)
  void api('/admin/broadcasts/uploads/discard', { body: { key: draft.file.key } }).catch(() => undefined)
}
