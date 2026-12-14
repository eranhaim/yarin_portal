export class ApiError extends Error {
  status: number
  fields: Record<string, string>
  /** The id of the record that already has this value (a 409 for a duplicate, e.g. a lead with the same phone). */
  duplicateId: string | null

  constructor(status: number, message: string, fields: Record<string, string> = {}, duplicateId: string | null = null) {
    super(message)
    this.status = status
    this.fields = fields
    this.duplicateId = duplicateId
  }
}

type Options = {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
  /** Sent as JSON. */
  body?: unknown
  /** Sent as raw bytes (for image uploads). */
  raw?: Blob
  signal?: AbortSignal
  /** The request goes on after the page closes (a last save). Small bodies only (64 KB). */
  keepalive?: boolean
}

/** Fired when an admin request gets 401, so the admin app can show the login screen. */
export const ADMIN_UNAUTHORIZED = 'yp:admin-unauthorized'

// "View as the customer" (PDF task 31): an admin looks at a customer's screens, read-only. The server refuses every
// change; in this tab a change stops here already, with a clear message, before it is sent.
export const VIEW_ONLY_MESSAGE = 'זו תצוגה כלקוח: אפשר רק לצפות, ושום שינוי לא נשמר.'
let viewOnly = false
const VIEW_EXITS = new Set(['/auth/view/exit', '/auth/logout'])

export function setViewOnly(on: boolean): void {
  viewOnly = on
}
export const isViewOnly = (): boolean => viewOnly

// Changes (not reads) that were sent and have no answer yet. A reload for a new version waits for them (freshBuild.ts).
let writesOpen = 0
export const openWrites = (): number => writesOpen

// Each change counts twice: when it is sent and when it is answered. A read that started before the number moved
// can hold data from before the change, so its answer must not replace newer data (see CustomerLayout).
let writeMoments = 0
export const writesSeen = (): number => writeMoments
const writeListeners: ((path: string) => void)[] = []
/** Calls the listener when a change is sent, and again when it is answered (lib/saved.ts deletes its copies). */
export function onWrite(listener: (path: string) => void): void {
  writeListeners.push(listener)
}
function writeMoment(path: string) {
  writeMoments++
  // Reads that are on the way were sent before this moment: a new caller gets a new read.
  reads.clear()
  for (const listener of writeListeners) {
    try {
      listener(path)
    } catch {
      // A listener must never break a request.
    }
  }
}

type Answer = { status: number; ok: boolean; text: string }
// The same read asked twice at the same moment (two parts of one screen) goes to the server once.
const reads = new Map<string, Promise<Answer>>()

async function send(path: string, init: RequestInit): Promise<Answer> {
  const res = await fetch(`/api${path}`, init)
  return { status: res.status, ok: res.ok, text: await res.text() }
}

export async function api<T = unknown>(path: string, options: Options = {}): Promise<T> {
  const method = options.method ?? (options.raw || options.body !== undefined ? 'POST' : 'GET')
  if (viewOnly && method !== 'GET' && !path.startsWith('/admin/') && !VIEW_EXITS.has(path)) {
    throw new ApiError(403, VIEW_ONLY_MESSAGE)
  }

  const headers: Record<string, string> = {}
  let body: BodyInit | undefined
  if (options.raw) {
    body = options.raw
    headers['Content-Type'] = options.raw.type || 'application/octet-stream'
  } else if (options.body !== undefined) {
    body = JSON.stringify(options.body)
    headers['Content-Type'] = 'application/json'
  }

  let res: Answer
  const write = method !== 'GET'
  if (write) {
    writesOpen++
    writeMoment(path)
  }
  try {
    const init: RequestInit = { method, headers, body, credentials: 'same-origin', signal: options.signal, keepalive: options.keepalive }
    if (write || options.signal || options.keepalive) res = await send(path, init)
    else {
      let shared = reads.get(path)
      if (!shared) {
        const mine = send(path, init)
        shared = mine
        reads.set(path, mine)
        const done = () => {
          if (reads.get(path) === mine) reads.delete(path)
        }
        mine.then(done, done)
      }
      res = await shared
    }
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw err
    throw new ApiError(0, 'אין חיבור לשרת. בדקו את החיבור לאינטרנט.')
  } finally {
    if (write) {
      writesOpen--
      writeMoment(path)
    }
  }

  // Each caller gets its own copy of the data (also of a shared read).
  let data: { error?: string; fields?: Record<string, string>; duplicateId?: string }
  try {
    data = JSON.parse(res.text) as typeof data
  } catch {
    data = {}
  }
  if (!res.ok) {
    if (res.status === 401 && path.startsWith('/admin/') && !['/admin/login', '/admin/me'].includes(path)) {
      window.dispatchEvent(new Event(ADMIN_UNAUTHORIZED))
    }
    throw new ApiError(res.status, data.error ?? `הבקשה נכשלה (${res.status})`, data.fields ?? {}, data.duplicateId ?? null)
  }
  return data as T
}

export function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message
  return 'משהו השתבש'
}
