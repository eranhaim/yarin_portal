// Google Docs links: Yarin's source documents (the customer opens a personal copy) and work handed in as a link.
// A document opens to the server only when it is shared as "anyone with the link can view".

const DOC_ID = /docs\.google\.com\/document\/(?:u\/\d+\/)?d\/([a-zA-Z0-9_-]{20,})/

/** The document id in a Google Docs link, or null when the text is not such a link. */
export function googleDocId(url: string): string | null {
  return DOC_ID.exec(url.trim())?.[1] ?? null
}

/** The link that makes a personal copy of the document in the customer's own Google Drive. */
export const googleDocCopyUrl = (id: string) => `https://docs.google.com/document/d/${id}/copy`

const MAX_DOC_BYTES = 30 * 1024 * 1024
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'

/** kind "private": the document is not shared as "anyone with the link can view". */
export class GoogleDocError extends Error {
  readonly kind: 'private' | 'other'
  constructor(message: string, kind: 'private' | 'other' = 'other') {
    super(message)
    this.kind = kind
  }
}

/** The document as a Word file. Throws GoogleDocError with a message for the customer. */
export async function fetchGoogleDocx(id: string): Promise<{ bytes: Buffer; title: string; contentType: string }> {
  let res: globalThis.Response
  try {
    res = await fetch(`https://docs.google.com/document/d/${id}/export?format=docx`, { redirect: 'follow', signal: AbortSignal.timeout(30_000) })
  } catch {
    throw new GoogleDocError('לא הצלחנו להגיע למסמך. נסו שוב בעוד רגע.')
  }
  const type = res.headers.get('content-type') ?? ''
  // A private document answers with the Google sign-in page (HTML), not with a file.
  if (!res.ok || type.includes('text/html')) {
    throw new GoogleDocError('המסמך לא פתוח לצפייה. ב-Google Docs לוחצים "שיתוף", בוחרים "כל מי שיש לו את הקישור" ומדביקים את הקישור שוב.', 'private')
  }
  const bytes = Buffer.from(await res.arrayBuffer())
  if (bytes.length === 0) throw new GoogleDocError('המסמך ריק.')
  if (bytes.length > MAX_DOC_BYTES) throw new GoogleDocError('המסמך גדול מדי. הורידו אותו כ-PDF והעלו את הקובץ.')
  const disposition = res.headers.get('content-disposition') ?? ''
  const named = /filename\*=UTF-8''([^;]+)/i.exec(disposition)?.[1] ?? /filename="([^"]+)"/i.exec(disposition)?.[1] ?? ''
  let title = ''
  try {
    title = decodeURIComponent(named).replace(/\.docx$/i, '').trim()
  } catch {
    title = ''
  }
  return { bytes, title, contentType: DOCX }
}
