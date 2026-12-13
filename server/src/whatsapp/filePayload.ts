// A WhatsApp message with a file (a video, a voice recording, a picture or a PDF), as Green API calls.
// No imports on purpose: scripts/broadcast-payload-test.ts checks these rules without a database or a network.
//
// Green API (docs: /docs/api/sending/SendFileByUrl/):
//   - sendFileByUrl { chatId, urlFile, fileName, caption? }; one file per message, at most 100 MB.
//   - The file's type (video, audio, image, document) comes from the extension in fileName, so it must be right.
//   - caption: at most 1024 characters; WhatsApp shows it under pictures, videos and documents, not under audio.

/** Green API's limit for one outgoing file. */
export const FILE_MAX_BYTES = 100 * 1000 * 1000
/** Green API's limit for the text under a file. */
export const CAPTION_MAX = 1024

export const FILE_KINDS = ['video', 'audio', 'image', 'file'] as const
export type FileKind = (typeof FILE_KINDS)[number]

/** What the admins may attach: video/*, audio/*, image/* and PDF. null = not allowed. */
export function fileKindOf(contentType: string): FileKind | null {
  const type = contentType.split(';')[0]!.trim().toLowerCase()
  if (type === 'application/pdf') return 'file'
  const [top, sub] = type.split('/')
  if (!sub) return null
  return top === 'video' || top === 'audio' || top === 'image' ? top : null
}

const EXTENSIONS: Record<string, string> = {
  'video/mp4': 'mp4',
  'video/quicktime': 'mov',
  'video/webm': 'webm',
  'video/3gpp': '3gp',
  'video/x-matroska': 'mkv',
  'audio/ogg': 'ogg',
  'audio/opus': 'ogg',
  'audio/mpeg': 'mp3',
  'audio/mp3': 'mp3',
  'audio/mp4': 'm4a',
  'audio/x-m4a': 'm4a',
  'audio/aac': 'aac',
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
  'audio/webm': 'webm',
  'audio/amr': 'amr',
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/heic': 'heic',
  'application/pdf': 'pdf',
}

/** The file's own extension when it fits its type, else the type's usual one. */
export function extensionFor(name: string, contentType: string): string {
  const type = contentType.split(';')[0]!.trim().toLowerCase()
  const own = /\.([A-Za-z0-9]{1,5})$/.exec(name)?.[1]?.toLowerCase()
  const usual = EXTENSIONS[type]
  if (own && (!usual || own === usual || (type === 'image/jpeg' && own === 'jpeg'))) return own
  return usual ?? own ?? 'bin'
}

/** The name the participant sees: the admin's name for the file (Hebrew is fine), with the right extension. */
export function fileNameFor(name: string, contentType: string): string {
  const ext = extensionFor(name, contentType)
  const base = name
    .replace(/\.[A-Za-z0-9]{1,5}$/, '')
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80)
  return `${base || 'file'}.${ext}`
}

export type OutgoingFile = { url: string; name: string; type: string; kind: FileKind }

export type GreenCall =
  | { method: 'sendMessage'; body: { chatId: string; message: string; linkPreview: false } }
  | { method: 'sendFileByUrl'; body: { chatId: string; urlFile: string; fileName: string; caption?: string } }

/**
 * The calls for one message, in order. The text goes under the file when WhatsApp shows it there and it fits;
 * otherwise the file goes first and the text right after it (audio never has a caption).
 */
export function deliveryCalls(chatId: string, text: string, file: OutgoingFile | null): GreenCall[] {
  const message = text.trim()
  const textCall: GreenCall = { method: 'sendMessage', body: { chatId, message, linkPreview: false } }
  if (!file) return message ? [textCall] : []
  const fileName = fileNameFor(file.name, file.type)
  const withCaption = Boolean(message) && file.kind !== 'audio' && message.length <= CAPTION_MAX
  const fileCall: GreenCall = {
    method: 'sendFileByUrl',
    body: { chatId, urlFile: file.url, fileName, ...(withCaption ? { caption: message } : {}) },
  }
  return withCaption || !message ? [fileCall] : [fileCall, textCall]
}
