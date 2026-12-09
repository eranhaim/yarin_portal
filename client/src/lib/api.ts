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

// Changes (not reads) that were sent and have no answer yet. A reload for a new version waits for them (freshBuild.ts).
let writesOpen = 0
export const openWrites = (): number => writesOpen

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

  let res: Response
  const write = method !== 'GET'
  if (write) writesOpen++
  try {
    res = await fetch(`/api${path}`, {
      method,
      headers,
      body,
      credentials: 'same-origin',
      signal: options.signal,
      keepalive: options.keepalive,
    })
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw err
    throw new ApiError(0, 'אין חיבור לשרת. בדקו את החיבור לאינטרנט.')
  } finally {
    if (write) writesOpen--
  }

  const data = (await res.json().catch(() => ({}))) as { error?: string; fields?: Record<string, string>; duplicateId?: string }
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
