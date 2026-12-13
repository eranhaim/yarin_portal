import { env } from '../env.ts'
import type { GreenCall } from './filePayload.ts'

// A small client for Green API (green-api.com), which sends WhatsApp messages from a linked WhatsApp account.
// Every request is {host}/waInstance{idInstance}/{method}/{apiTokenInstance}. The token is part of the address,
// so addresses are never logged.

export const whatsappConfigured = Boolean(env.GREEN_API_ID && env.GREEN_API_TOKEN)

const host = () => (env.GREEN_API_URL ?? `https://${env.GREEN_API_ID!.slice(0, 4)}.api.greenapi.com`).replace(/\/+$/, '')
const address = (method: string) => `${host()}/waInstance${env.GREEN_API_ID}/${method}/${env.GREEN_API_TOKEN}`

export class WhatsAppError extends Error {
  /** quota = the plan's limit (HTTP 466); auth = bad id or token; offline = the phone is not linked; other. */
  readonly kind: 'quota' | 'auth' | 'offline' | 'other'
  constructor(kind: WhatsAppError['kind'], message: string) {
    super(message)
    this.kind = kind
  }
}

async function call<T>(method: string, body?: unknown, timeoutMs = 20_000): Promise<T> {
  if (!whatsappConfigured) throw new WhatsAppError('auth', 'WhatsApp is not configured')
  let res: Response
  try {
    res = await fetch(address(method), {
      method: body === undefined ? 'GET' : 'POST',
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    })
  } catch (err) {
    throw new WhatsAppError('other', `Green API ${method}: ${err instanceof Error ? err.name : 'network error'}`)
  }
  if (res.status === 466) throw new WhatsAppError('quota', 'Green API: the plan limit was reached (466)')
  if (res.status === 401 || res.status === 403) throw new WhatsAppError('auth', `Green API: the id or the token is wrong (${res.status})`)
  if (!res.ok) throw new WhatsAppError('other', `Green API ${method}: HTTP ${res.status} ${(await res.text().catch(() => '')).slice(0, 200)}`)
  return (await res.json()) as T
}

export type InstanceState = 'authorized' | 'notAuthorized' | 'blocked' | 'sleepMode' | 'starting' | 'yellowCard' | string

/** Whether the WhatsApp account is linked and ready. */
export async function instanceState(): Promise<InstanceState> {
  const out = await call<{ stateInstance: InstanceState }>('getStateInstance')
  return out.stateInstance
}

/** The linked account's own chat ("972501234567@c.us"). */
export async function ownChat(): Promise<string | null> {
  const out = await call<{ wid?: string }>('getSettings')
  return out.wid || null
}

/** Sends a text; returns Green API's message id. */
export async function sendText(chatId: string, message: string): Promise<string> {
  const out = await call<{ idMessage?: string }>('sendMessage', { chatId, message, linkPreview: false })
  return out.idMessage ?? ''
}

/** Sends a file that Green API downloads from `urlFile` (see filePayload.ts for the rules); returns the message id. */
export async function sendFileByUrl(body: { chatId: string; urlFile: string; fileName: string; caption?: string }): Promise<string> {
  // Green API downloads the file during the call: a large video needs more than a text's 20 seconds.
  const out = await call<{ idMessage?: string }>('sendFileByUrl', body, 120_000)
  return out.idMessage ?? ''
}

/** A message in two parts (a file, then its text) where the first part went out and a later one did not. */
export class PartialDelivery extends Error {
  readonly providerId: string
  constructor(providerId: string, cause: unknown) {
    super(`Only part of the message was sent: ${cause instanceof Error ? cause.message : String(cause)}`, { cause })
    this.providerId = providerId
  }
}

/**
 * Makes the calls of one message in order (deliveryCalls). Returns the first message id. An error in the first
 * call is thrown as it is (nothing arrived); an error after it is a PartialDelivery (the file arrived, so the
 * message must never be sent again).
 */
export async function deliver(calls: GreenCall[]): Promise<string> {
  let first = ''
  for (const [i, c] of calls.entries()) {
    try {
      const id = c.method === 'sendFileByUrl' ? await sendFileByUrl(c.body) : await sendText(c.body.chatId, c.body.message)
      if (i === 0) first = id
    } catch (err) {
      if (i === 0) throw err
      throw new PartialDelivery(first, err)
    }
  }
  return first
}

// ---------- Incoming messages (HTTP API polling: the instance has no webhook address) ----------

export type GreenNotification = {
  typeWebhook: string
  idMessage?: string
  timestamp?: number
  senderData?: { chatId?: string; sender?: string; senderName?: string; chatName?: string }
  messageData?: {
    typeMessage?: string
    textMessageData?: { textMessage?: string }
    extendedTextMessageData?: { text?: string }
    fileMessageData?: { downloadUrl?: string; caption?: string; mimeType?: string; fileName?: string }
    quotedMessage?: unknown
  }
}

/** Waits up to `seconds` (5-60) for the next notification. null = nothing came. */
export async function receiveNotification(seconds = 20): Promise<{ receiptId: number; body: GreenNotification } | null> {
  if (!whatsappConfigured) return null
  let res: Response
  try {
    res = await fetch(`${address('receiveNotification')}?receiveTimeout=${seconds}`, { signal: AbortSignal.timeout((seconds + 15) * 1000) })
  } catch (err) {
    throw new WhatsAppError('other', `Green API receiveNotification: ${err instanceof Error ? err.name : 'network error'}`)
  }
  if (res.status === 401 || res.status === 403) throw new WhatsAppError('auth', `Green API: the id or the token is wrong (${res.status})`)
  if (!res.ok) throw new WhatsAppError('other', `Green API receiveNotification: HTTP ${res.status}`)
  const text = await res.text()
  if (!text.trim() || text.trim() === 'null') return null
  const out = JSON.parse(text) as { receiptId?: number; body?: GreenNotification } | null
  return out?.receiptId !== undefined && out.body ? { receiptId: out.receiptId, body: out.body } : null
}

export async function deleteNotification(receiptId: number): Promise<void> {
  const res = await fetch(`${address('deleteNotification')}/${receiptId}`, { method: 'DELETE', signal: AbortSignal.timeout(20_000) })
  if (!res.ok) throw new WhatsAppError('other', `Green API deleteNotification: HTTP ${res.status}`)
}

/** A file that came in a message (a voice message, a picture), up to `max` bytes. */
export async function downloadFile(url: string, max: number): Promise<Buffer | null> {
  if (!/^https:\/\//.test(url)) return null
  const res = await fetch(url, { signal: AbortSignal.timeout(60_000) })
  if (!res.ok) return null
  const size = Number(res.headers.get('content-length') ?? 0)
  if (size > max) return null
  const data = Buffer.from(await res.arrayBuffer())
  return data.length > max ? null : data
}

/**
 * A phone number as a WhatsApp chat id. Israeli numbers may be local (050-1234567) or international
 * (+972 50 123 4567); numbers of other countries need their country code. null = not a usable number.
 */
export function chatIdOf(phone: string | null | undefined): string | null {
  if (!phone) return null
  if (/@c\.us$/.test(phone)) return phone
  let digits = phone.replace(/\D/g, '')
  if (digits.startsWith('00')) digits = digits.slice(2)
  if (digits.startsWith('0')) digits = `972${digits.slice(1)}`
  if (digits.length < 10 || digits.length > 15) return null
  // An Israeli mobile number has 9 digits after 972, starting with 5.
  if (digits.startsWith('972') && !/^9725\d{8}$/.test(digits)) return null
  return `${digits}@c.us`
}
