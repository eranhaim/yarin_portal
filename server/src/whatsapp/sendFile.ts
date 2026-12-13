import { signedUrl } from '../storage.ts'
import { deliveryCalls, FILE_KINDS, type FileKind } from './filePayload.ts'
import { deliver, sendText } from './greenApi.ts'

/** A file in the bucket that goes with a message (Broadcast.attachment, WhatsAppMessage.file). */
export type StoredFile = { key: string; name: string; type: string; size: number; kind: FileKind }

/** The file of a saved record, or null (an old record, or a kind that is not known). */
export function storedFileOf(f: { key?: string | null; name?: string | null; type?: string | null; size?: number | null; kind?: string | null } | null | undefined): StoredFile | null {
  if (!f?.key || !FILE_KINDS.includes(f.kind as FileKind)) return null
  return { key: f.key, name: f.name ?? '', type: f.type ?? '', size: f.size ?? 0, kind: f.kind as FileKind }
}

/**
 * Sends a text, or a file with its text (one or two WhatsApp messages, see deliveryCalls). Green API downloads the
 * file from a signed address made now, valid for at least an hour, so a long or paused run never sends an old one.
 * Returns the first message id; a PartialDelivery means the file arrived and the text did not.
 */
export async function sendWithFile(chatId: string, text: string, file: StoredFile | null): Promise<string> {
  if (!file) return sendText(chatId, text)
  const url = await signedUrl(file.key)
  return deliver(deliveryCalls(chatId, text, { url, name: file.name, type: file.type, kind: file.kind }))
}
