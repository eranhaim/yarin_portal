// The guide video of the content card: a YouTube or Vimeo link plays in a frame, a file from our storage in a <video>.
// The server accepts only these kinds (content/cardGuide.ts); anything else shows nothing.

export type GuideVideo = { kind: 'frame'; src: string } | { kind: 'file'; src: string }

export function guideVideo(url: string): GuideVideo | null {
  let u: URL
  try {
    u = new URL(url.trim())
  } catch {
    return null
  }
  if (u.protocol !== 'https:') return null
  const host = u.hostname.replace(/^(www|m)\./, '')
  const id = /^[\w-]{6,20}$/
  if (host === 'youtube.com') {
    const v = u.searchParams.get('v') ?? u.pathname.match(/^\/(shorts|embed|live)\/([\w-]+)/)?.[2] ?? ''
    return id.test(v) ? { kind: 'frame', src: `https://www.youtube-nocookie.com/embed/${v}?rel=0` } : null
  }
  if (host === 'youtu.be') {
    const v = u.pathname.slice(1)
    return id.test(v) ? { kind: 'frame', src: `https://www.youtube-nocookie.com/embed/${v}?rel=0` } : null
  }
  if (host === 'vimeo.com' || host === 'player.vimeo.com') {
    const v = u.pathname.match(/(\d{5,12})/)?.[1]
    return v ? { kind: 'frame', src: `https://player.vimeo.com/video/${v}` } : null
  }
  if (host.endsWith('.vultrobjects.com') && /\.(mp4|webm|m4v|mov)$/i.test(u.pathname)) return { kind: 'file', src: u.toString() }
  return null
}
