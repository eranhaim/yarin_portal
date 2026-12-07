import type { ChatMessageKind } from '../../lib/types'
import type { IconName } from '../Icon'

// PDF tasks 23, 24 and 64: the kinds of posts in the community, as the screens show them.

export const KIND_META: Record<Exclude<ChatMessageKind, 'message'>, { label: string; icon: IconName }> = {
  announcement: { label: 'הודעה מהצוות', icon: 'megaphone' },
  success: { label: 'הצלחה', icon: 'trophy' },
  event: { label: 'אירוע', icon: 'calendar' },
  challenge: { label: 'אתגר', icon: 'flag' },
}

/** The same key the server keeps in `cheers` and `joined`. */
export const readerKey = (me: { kind: 'customer' | 'admin'; id: string }) => `${me.kind === 'admin' ? 'a' : 'c'}:${me.id}`

export const REPORT_REASONS = ['פרסום או ספאם', 'פוגע או לא מכבד', 'פרטים אישיים', 'אחר'] as const

/** The first line of a post, short enough for a strip or a list. */
export function firstLine(text: string, max = 90): string {
  const line = text.split('\n').find((l) => l.trim()) ?? ''
  return line.length > max ? `${line.slice(0, max - 1)}…` : line
}
