import { useEffect, useRef } from 'react'
import { api } from './api'
import { contentTypeOf, putFile } from './upload'
import type { ChatEvent } from './types'

// The community: helpers shared by the customer page and the admin page.
// base is "/me/chat" for a customer and "/admin/chat" for an admin.

export const MAX_CHAT_FILES = 6
export const MAX_CHAT_FILE_BYTES = 500 * 1024 ** 2

/** A file that went up to the bucket and waits for its message. */
export type ChatUpload = { key: string; fileName: string; width: number | null; height: number | null }

const MAX_IMAGE_SIDE = 1920
const RECODE_ABOVE_BYTES = 1.2 * 1024 ** 2

function canvasToBlob(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, type, quality))
}

const withExtension = (name: string, ext: string) => `${name.replace(/\.[^.]+$/, '') || 'image'}.${ext}`

/**
 * Photos go out smaller (the longest side up to 1920) and without their metadata, such as the GPS location of the camera.
 * GIF (animation) and SVG go out as they are. When the browser cannot read the image, the original goes out.
 */
async function prepareImage(file: File): Promise<{ file: File; width: number | null; height: number | null }> {
  if (/^image\/(gif|svg)/.test(file.type)) return { file, width: null, height: null }
  let bitmap: ImageBitmap
  try {
    bitmap = await createImageBitmap(file)
  } catch {
    return { file, width: null, height: null }
  }
  const { width, height } = bitmap
  const photo = /^image\/(jpeg|webp|heic|heif)$/.test(file.type)
  if (!photo && file.size <= RECODE_ABOVE_BYTES && Math.max(width, height) <= MAX_IMAGE_SIDE) {
    bitmap.close()
    return { file, width, height }
  }
  const scale = Math.min(1, MAX_IMAGE_SIDE / Math.max(width, height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(width * scale)
  canvas.height = Math.round(height * scale)
  const ctx = canvas.getContext('2d')
  if (!ctx) {
    bitmap.close()
    return { file, width, height }
  }
  // A transparent PNG becomes a JPEG on white, not on black.
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  bitmap.close()
  const blob = await canvasToBlob(canvas, 'image/jpeg', 0.86)
  if (!blob) return { file, width, height }
  return { file: new File([blob], withExtension(file.name, 'jpg'), { type: 'image/jpeg' }), width: canvas.width, height: canvas.height }
}

/** The size of a video picture, so the conversation keeps its place while the video loads. */
function videoSize(file: File): Promise<{ width: number | null; height: number | null }> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file)
    const video = document.createElement('video')
    const finish = (width: number | null, height: number | null) => {
      clearTimeout(timer)
      URL.revokeObjectURL(url)
      video.removeAttribute('src')
      video.load()
      resolve({ width, height })
    }
    const timer = setTimeout(() => finish(null, null), 8000)
    video.preload = 'metadata'
    video.muted = true
    video.onloadedmetadata = () => finish(video.videoWidth || null, video.videoHeight || null)
    video.onerror = () => finish(null, null)
    video.src = url
  })
}

export async function prepareChatFile(file: File): Promise<{ file: File; width: number | null; height: number | null }> {
  if (file.type.startsWith('image/')) return prepareImage(file)
  if (file.type.startsWith('video/')) return { file, ...(await videoSize(file)) }
  return { file, width: null, height: null }
}

/** Sends a file straight to the bucket. The message that carries it goes out later. */
export async function uploadChatFile(
  base: string,
  roomId: string,
  source: File,
  onProgress: (fraction: number) => void,
  signal: AbortSignal,
): Promise<ChatUpload> {
  const { file, width, height } = await prepareChatFile(source)
  if (file.size > MAX_CHAT_FILE_BYTES) throw new Error('גודל קובץ מקסימלי בצ׳אט: 500MB')
  const contentType = contentTypeOf(file)
  const { key, upload } = await api<{ key: string; upload: { url: string; headers: Record<string, string> } }>(`${base}/rooms/${roomId}/uploads`, {
    body: { fileName: file.name, contentType, size: file.size },
    signal,
  })
  try {
    await putFile(upload.url, file, upload.headers, onProgress, signal)
  } catch (err) {
    discardChatUpload(base, key)
    throw err
  }
  return { key, fileName: file.name, width, height }
}

/** A file that was removed from the message before it went out. */
export function discardChatUpload(base: string, key: string): void {
  void api(`${base}/uploads/discard`, { body: { key } }).catch(() => undefined)
}

/**
 * The live events of one plan's community (an EventSource).
 * The browser reconnects by itself after a lost connection; when the server refuses (a closed stream),
 * it tries again in 10 seconds. onOpen runs on every (re)connection: then the screen loads what it missed.
 */
export function useChatStream(url: string | null, onEvent: (event: ChatEvent) => void, onOpen: () => void): void {
  const handlers = useRef({ onEvent, onOpen })
  useEffect(() => {
    handlers.current = { onEvent, onOpen }
  })
  useEffect(() => {
    if (!url) return
    let source: EventSource | null = null
    let retry: ReturnType<typeof setTimeout> | undefined
    const connect = () => {
      source = new EventSource(url)
      source.onopen = () => handlers.current.onOpen()
      source.onmessage = (e: MessageEvent<string>) => {
        try {
          handlers.current.onEvent(JSON.parse(e.data) as ChatEvent)
        } catch {
          // A broken event is skipped; the next catch-up loads the messages.
        }
      }
      source.onerror = () => {
        if (source?.readyState !== EventSource.CLOSED) return
        source.close()
        retry = setTimeout(connect, 10_000)
      }
    }
    connect()
    return () => {
      clearTimeout(retry)
      source?.close()
    }
  }, [url])
}

// ---------- Text ----------

const LINK = /(https?:\/\/|www\.)[^\s<>"']+/gi
const TRAILING = /[.,;:!?'")\]}״׳]+$/

/** The text, with the web addresses in it as links. */
export function linkParts(text: string): (string | { href: string; label: string })[] {
  const parts: (string | { href: string; label: string })[] = []
  let last = 0
  for (const match of text.matchAll(LINK)) {
    let label = match[0]
    const tail = TRAILING.exec(label)?.[0] ?? ''
    label = label.slice(0, label.length - tail.length)
    const start = match.index
    if (start > last) parts.push(text.slice(last, start))
    parts.push({ href: label.startsWith('www.') ? `https://${label}` : label, label })
    last = start + label.length
  }
  if (last < text.length) parts.push(text.slice(last))
  return parts
}

// ---------- Times ----------

const time = new Intl.DateTimeFormat('he-IL', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Jerusalem' })
const day = new Intl.DateTimeFormat('he-IL', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Asia/Jerusalem' })
const dayKeyFormat = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem' })

export const timeLabel = (iso: string) => time.format(new Date(iso))
export const dayKey = (iso: string) => dayKeyFormat.format(new Date(iso))

/** "יום שלישי, 9 בדצמבר, 19:00": the time of an event or the end of a challenge. */
export const dateTimeLabel = (iso: string) => `${day.format(new Date(iso))}, ${time.format(new Date(iso))}`

export function dayLabel(iso: string): string {
  const key = dayKey(iso)
  if (key === dayKey(new Date().toISOString())) return 'היום'
  if (key === dayKey(new Date(Date.now() - 86_400_000).toISOString())) return 'אתמול'
  return day.format(new Date(iso))
}
