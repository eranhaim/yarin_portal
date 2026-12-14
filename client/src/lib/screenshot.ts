// A picture of the screen for a feedback report: one click takes it from the page itself (no browser permission),
// or the person attaches an image. The server takes JPEG, PNG and WebP up to 4 MB, so large images are made smaller here.

export const SHOT_MAX_BYTES = 4 * 1024 * 1024
const MAX_SIDE = 1800
const CAPTURE_TIMEOUT = 15_000
// The whole capture. A long page on a slow phone needs more than one resource does.
const CAPTURE_LIMIT = 30_000

const toBlob = (canvas: HTMLCanvasElement, quality: number) => new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality))

/** Draws an image at most MAX_SIDE wide or tall and returns it as a JPEG under the size limit, or null. */
async function asJpeg(source: CanvasImageSource, width: number, height: number): Promise<Blob | null> {
  const ratio = Math.min(1, MAX_SIDE / Math.max(width, height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(width * ratio))
  canvas.height = Math.max(1, Math.round(height * ratio))
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height)
  for (const quality of [0.85, 0.7, 0.5]) {
    const blob = await toBlob(canvas, quality)
    if (blob && blob.size <= SHOT_MAX_BYTES) return blob
  }
  return null
}

/** An image that the person chose, ready to send: as it is when it is small and of a known type, else a smaller JPEG. */
export async function prepareImage(file: File): Promise<Blob | null> {
  if (!file.type.startsWith('image/')) return null
  if (['image/jpeg', 'image/png', 'image/webp'].includes(file.type) && file.size <= 1.5 * 1024 * 1024) return file
  try {
    const bitmap = await createImageBitmap(file)
    const blob = await asJpeg(bitmap, bitmap.width, bitmap.height)
    bitmap.close()
    return blob
  } catch {
    return null
  }
}

const PIN = 'data-shot-shift'

/**
 * The copy of the page is drawn from the top of the document and then moved by the scroll. A bar that is fixed to the
 * window, or stuck to its top, would land in the wrong place, so each one is marked with the shift that puts it back
 * where the person sees it. Returns the cleanup.
 */
function markPinned(): () => void {
  const marked: Element[] = []
  for (const el of document.body.querySelectorAll<HTMLElement>('*')) {
    const position = getComputedStyle(el).position
    if (position === 'fixed') {
      el.setAttribute(PIN, `fixed,${window.scrollX},${window.scrollY}`)
      marked.push(el)
    } else if (position === 'sticky') {
      // Where it is now against where it would be without sticking (read in one step, so nothing is painted).
      const now = el.getBoundingClientRect()
      const before = el.style.position
      el.style.position = 'static'
      const plain = el.getBoundingClientRect()
      el.style.position = before
      const dx = Math.round(now.left - plain.left)
      const dy = Math.round(now.top - plain.top)
      if (dx || dy) {
        el.setAttribute(PIN, `sticky,${dx},${dy}`)
        marked.push(el)
      }
    }
  }
  return () => marked.forEach((el) => el.removeAttribute(PIN))
}

/**
 * A picture of what the window shows now, without the feedback and help drawers. Returns null when the browser
 * cannot draw the page (the person can still attach an image).
 */
export async function captureScreen(): Promise<Blob | null> {
  let unmark = () => {}
  try {
    const { domToCanvas } = await import('modern-screenshot')
    const width = window.innerWidth
    const height = window.innerHeight
    const scale = Math.min(1.5, Math.max(1, MAX_SIDE / Math.max(width, height)))
    const background = getComputedStyle(document.body).backgroundColor
    unmark = markPinned()
    const work = domToCanvas(document.documentElement, {
      width,
      height,
      scale: Math.min(scale, window.devicePixelRatio || 1),
      backgroundColor: background && background !== 'rgba(0, 0, 0, 0)' ? background : '#ffffff',
      // The part of the page that the window shows.
      style: { transform: `translate(${-window.scrollX}px, ${-window.scrollY}px)`, transformOrigin: 'top left' },
      filter: (node) => !(node instanceof Element && node.matches('.help-panel, .help-scrim, .report-tab, .help-tab')),
      onCloneEachNode: (cloned) => {
        if (!(cloned instanceof HTMLElement)) return
        const shift = cloned.getAttribute(PIN)
        if (!shift) return
        const [kind, dx, dy] = shift.split(',')
        if (kind === 'fixed') cloned.style.setProperty('translate', `${dx}px ${dy}px`)
        else {
          // Not a transform: a moved bar must not become the frame of the fixed parts inside it (the phone's menu).
          cloned.style.position = 'relative'
          cloned.style.inset = 'auto'
          cloned.style.top = `${dy}px`
          cloned.style.left = `${dx}px`
        }
      },
      timeout: CAPTURE_TIMEOUT,
    })
    const canvas = await Promise.race([work, new Promise<null>((resolve) => window.setTimeout(() => resolve(null), CAPTURE_LIMIT))])
    if (!canvas || canvas.width === 0 || canvas.height === 0) return null
    return await asJpeg(canvas, canvas.width, canvas.height)
  } catch (err) {
    console.warn('The screen could not be captured', err)
    return null
  } finally {
    unmark()
  }
}
