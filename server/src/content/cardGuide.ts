import { getSetting, putSetting } from '../models/Game.ts'

// The help of the content card: the team's guide video (Yarin), shown in the card's help panel. One optional link.

export const GUIDE_VIDEO_MAX = 500
const KEY = 'content-card-guide'

export type CardGuide = { video: string }

/** A video the card can show: YouTube, Vimeo, or a video file in our own storage bucket. Https only. */
const VIDEO_LINKS = [
  /^https:\/\/(www\.|m\.)?youtube\.com\/(watch\?(\S*&)?v=|shorts\/|embed\/|live\/)[\w-]{6,20}(\S*)?$/i,
  /^https:\/\/youtu\.be\/[\w-]{6,20}(\S*)?$/i,
  /^https:\/\/(www\.|player\.)?vimeo\.com\/(video\/)?\d{5,12}(\S*)?$/i,
  /^https:\/\/[\w.-]+\.vultrobjects\.com\/\S+\.(mp4|webm|m4v|mov)(\?\S*)?$/i,
]

export const isGuideVideo = (url: string): boolean => VIDEO_LINKS.some((re) => re.test(url))

let cache: { at: number; value: CardGuide } | null = null

export async function cardGuide(): Promise<CardGuide> {
  if (cache && Date.now() - cache.at < 30_000) return cache.value
  const saved = await getSetting<Partial<CardGuide>>(KEY, {})
  const video = typeof saved.video === 'string' && isGuideVideo(saved.video) ? saved.video : ''
  cache = { at: Date.now(), value: { video } }
  return cache.value
}

export async function saveCardGuide(value: CardGuide): Promise<void> {
  await putSetting(KEY, value)
  cache = null
}
