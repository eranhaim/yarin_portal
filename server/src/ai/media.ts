import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { listen, MAX_RECORDING_SECONDS, plainText, withTimes, type Heard, type Segment } from './speech.ts'

// Reads pictures, videos and recordings for the AI: ffmpeg makes small images and contact sheets, and speech.ts
// writes down what is said. Both are optional: without them the examiner says openly which files it could not open.

const run = promisify(execFile)

let ffmpegState: Promise<boolean> | null = null
/** Whether ffmpeg is installed (checked once). */
export function ffmpegAvailable(): Promise<boolean> {
  ffmpegState ??= run('ffmpeg', ['-version'])
    .then(() => true)
    .catch(() => false)
  return ffmpegState
}

async function withTemp<T>(work: (dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), 'yp-media-'))
  try {
    return await work(dir)
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined)
  }
}

// Customers choose these files, so ffmpeg may open only the signed https address: a "video" that is really a
// playlist cannot make it read local files or call services inside the server.
const SAFE_INPUT = ['-protocol_whitelist', 'https,tls,tcp,crypto']
const FFMPEG = ['-v', 'error', '-nostdin', '-y', ...SAFE_INPUT]
// … and only real audio and video containers: no playlists, no lists of files.
const FORMATS = ['-format_whitelist', 'matroska,webm,mov,mp4,m4a,3gp,3g2,mj2,ogg,wav,mp3,aac,flac,amr,aiff,caf,asf,avi,mpegts,mpeg,flv']
const MEDIA = [...FFMPEG, ...FORMATS]
const LIMIT = { timeout: 180_000, maxBuffer: 4 * 1024 * 1024 }

/** A JPEG of at most 1568 px on the long side (what the model reads best). */
export async function smallImage(url: string): Promise<Buffer> {
  return withTemp(async (dir) => {
    const out = join(dir, 'image.jpg')
    const scale = "scale='if(gt(iw,ih),min(1568,iw),-2)':'if(gt(iw,ih),-2,min(1568,ih))'"
    await run('ffmpeg', [...FFMPEG, '-i', url, '-vf', scale, '-frames:v', '1', '-q:v', '4', out], LIMIT)
    return readFile(out)
  })
}

/**
 * A recording as a WhatsApp voice message: Ogg with the Opus codec, mono (browsers record WebM or MP4, which
 * WhatsApp shows as a file). At most 15 minutes.
 */
export async function toVoiceNote(url: string): Promise<Buffer> {
  return withTemp(async (dir) => {
    const out = join(dir, 'voice.ogg')
    await run('ffmpeg', [...MEDIA, '-i', url, '-t', '900', '-vn', '-map_metadata', '-1', '-ac', '1', '-ar', '48000', '-c:a', 'libopus', '-b:a', '32k', '-application', 'voip', out], LIMIT)
    return readFile(out)
  })
}

/** Homework videos: the examiner judges the first five minutes. */
const MAX_SECONDS = 300

export type MediaReading = {
  seconds: number
  /** JPEG contact sheets: frames in order, left to right and top to bottom, each with what it shows. */
  sheets: { caption: string; image: Buffer }[]
  /** What is said. null when speech recognition is off; an empty string when nobody speaks. */
  transcript: string | null
  /** How it is said, as measured (pace, silences, loudness). Empty when nothing was measured. */
  delivery: string
  /** The recording was longer than what was read. */
  cut: boolean
  /** What is said, piece by piece with its times (empty when nobody speaks or speech recognition is off). */
  segments: Segment[]
}

export async function probe(url: string): Promise<{ seconds: number; video: boolean; audio: boolean }> {
  const { stdout } = await run('ffprobe', ['-v', 'error', ...SAFE_INPUT, ...FORMATS, '-show_entries', 'format=duration:stream=codec_type', '-of', 'json', url], LIMIT)
  const data = JSON.parse(stdout) as { format?: { duration?: string }; streams?: { codec_type?: string }[] }
  return {
    seconds: Number(data.format?.duration ?? 0) || 0,
    video: Boolean(data.streams?.some((s) => s.codec_type === 'video')),
    audio: Boolean(data.streams?.some((s) => s.codec_type === 'audio')),
  }
}

/** One video or recording: frames and speech. A whole call is read with "long" (its transcript carries times). */
export async function readMedia(
  url: string,
  options: { long?: boolean; camera?: boolean; speakers?: boolean; anyLanguage?: boolean; onProgress?: (share: number) => void } = {},
): Promise<MediaReading> {
  const info = await probe(url)
  const limit = options.long ? MAX_RECORDING_SECONDS : MAX_SECONDS
  const seconds = Math.min(info.seconds || limit, limit)
  return withTemp(async (dir) => {
    const sheets: MediaReading['sheets'] = []
    if (info.video) {
      const every = (frames: number) => (frames / Math.max(seconds, 2)).toFixed(5)
      const wanted = [
        // The opening seconds decide if people keep watching, so they get their own sheet.
        { file: 'opening.jpg', caption: 'The first 4 seconds, two frames per second:', input: ['-t', '4'], filter: 'fps=2,scale=-2:420,tile=8x1' },
        { file: 'whole.jpg', caption: 'Frames across the whole video, in order:', input: ['-t', String(seconds)], filter: `fps=${every(16)},scale=-2:360,tile=8x2` },
        // Speaking to the camera is judged on the face: fewer frames, larger.
        ...(options.camera
          ? [{ file: 'close.jpg', caption: 'Six larger frames across the video, in order (to see the face, the eyes, the light and the frame):', input: ['-t', String(seconds)], filter: `fps=${every(6)},scale=-2:540,tile=3x2` }]
          : []),
      ]
      for (const sheet of wanted) {
        const out = join(dir, sheet.file)
        await run('ffmpeg', [...MEDIA, ...sheet.input, '-i', url, '-vf', sheet.filter, '-frames:v', '1', '-q:v', '4', out], LIMIT).catch(() => undefined)
        if (existsSync(out)) sheets.push({ caption: sheet.caption, image: await readFile(out) })
      }
    }
    let transcript: string | null = null
    let delivery = ''
    let segments: Segment[] = []
    if (info.audio) {
      const heard = await listen(url, { dir, seconds, safe: [...SAFE_INPUT, ...FORMATS], speakers: options.speakers ?? options.long, anyLanguage: options.anyLanguage, onProgress: options.onProgress })
      transcript = heard && (options.long ? withTimes(heard) : plainText(heard))
      segments = heard?.segments ?? []
      // Calls are judged on what is said; videos also on how it is said.
      if (heard && !options.long) {
        const raw = join(dir, 'speech.raw')
        delivery = deliveryOf(heard, Math.min(info.seconds || seconds, seconds), existsSync(raw) ? await readFile(raw) : null)
      }
    } else transcript = ''
    return { seconds: info.seconds, sheets, transcript, delivery, cut: info.seconds > seconds + 1, segments }
  })
}

/** Only what is said in a long recording (a meeting): no frames, the voices told apart, with times. */
export async function readSpeech(url: string, onProgress?: (share: number) => void): Promise<{ seconds: number; transcript: string | null; cut: boolean }> {
  const info = await probe(url)
  if (!info.audio) return { seconds: info.seconds, transcript: '', cut: false }
  const seconds = Math.min(info.seconds || MAX_RECORDING_SECONDS, MAX_RECORDING_SECONDS)
  return withTemp(async (dir) => {
    const heard = await listen(url, { dir, seconds, safe: [...SAFE_INPUT, ...FORMATS], speakers: true, onProgress })
    return { seconds: info.seconds, transcript: heard && withTimes(heard), cut: info.seconds > seconds + 1 }
  })
}

// ---------- How it is said ----------

/** Hebrew filler words that the transcript keeps (the model often drops a plain "אממ", so this is a minimum). */
const FILLERS = /(?:^|\s)(אמ+|אה+|כאילו|כזה|בעצם|יעני)(?=$|[\s,.?!])/g
const clock = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`
const decibels = (level: number) => Math.round(20 * Math.log10(Math.max(level, 1e-6)))

/** Loudness of 100 ms pieces of 16 kHz mono PCM (0..1), and the share of clipped samples. */
function loudness(raw: Buffer): { levels: number[]; clipped: number } {
  const samples = new Int16Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + (raw.length - (raw.length % 2))))
  const size = 1600
  const levels: number[] = []
  let clipped = 0
  for (let i = 0; i + size <= samples.length; i += size) {
    let sum = 0
    for (let j = i; j < i + size; j++) {
      const v = samples[j]!
      sum += v * v
      if (v >= 32_000 || v <= -32_000) clipped++
    }
    levels.push(Math.sqrt(sum / size) / 32_768)
  }
  return { levels, clipped: samples.length ? clipped / samples.length : 0 }
}

/**
 * What can be measured about the delivery: when the speech starts, the pace, the silences, filler words, the
 * loudness of the voice and the background noise. The examiner cannot hear the video, so these numbers stand in
 * for the ear; the voice's tone and energy stay unknown.
 */
export function deliveryOf(heard: Heard, seconds: number, raw: Buffer | null): string {
  const said = heard.segments.filter((s) => s.text.trim())
  if (said.length === 0) return ''
  const first = said[0]!
  const last = said[said.length - 1]!
  const words = said.reduce((n, s) => n + s.text.split(/\s+/).filter(Boolean).length, 0)
  const span = Math.max(1, last.end - first.start)
  const lines = [
    `- The first word comes ${first.start.toFixed(1)} seconds after the start.`,
    `- About ${words} words, about ${Math.round(words / (span / 60))} words per minute (from the first word to the last).`,
  ]
  const silences = said.slice(1).map((s, i) => ({ at: said[i]!.end, gap: s.start - said[i]!.end })).filter((p) => p.gap >= 1.5)
  lines.push(
    silences.length
      ? `- Silences of 1.5 seconds or more in the middle of the speech: ${silences.length} (${silences.slice(0, 5).map((p) => `${p.gap.toFixed(1)} s at ${clock(p.at)}`).join(', ')}).`
      : '- No silence of 1.5 seconds or more in the middle of the speech.',
  )
  const fillers = new Map<string, number>()
  for (const s of said) for (const m of s.text.matchAll(FILLERS)) fillers.set(m[1]!, (fillers.get(m[1]!) ?? 0) + 1)
  if (fillers.size) lines.push(`- Filler words in the transcript: ${[...fillers].map(([w, n]) => `"${w}" ×${n}`).join(', ')}.`)
  if (seconds - last.end > 3) lines.push(`- The speech ends at ${clock(last.end)}, and the video goes on for about ${Math.round(seconds - last.end)} more seconds.`)
  if (raw) {
    const { levels, clipped } = loudness(raw)
    const at = (i: number) => i / 10
    const speaking = (t: number) => said.some((s) => t >= s.start - 0.2 && t <= s.end + 0.2)
    const voice = levels.filter((_, i) => speaking(at(i))).sort((a, b) => a - b)
    const quiet = levels.filter((_, i) => !speaking(at(i))).sort((a, b) => a - b)
    if (voice.length >= 10) {
      const level = decibels(voice[Math.floor(voice.length / 2)]!)
      lines.push(`- Loudness of the voice: about ${level} dBFS (clear phone speech is usually between -30 and -12; under -35 is hard to hear).`)
      if (quiet.length >= 10) {
        const gap = level - decibels(quiet[Math.floor(quiet.length / 2)]!)
        lines.push(`- Background sound when nobody speaks: about ${gap} dB under the voice (25 or more is clean; under 15 is noisy).`)
      }
    }
    if (clipped > 0.001) lines.push(`- ${(clipped * 100).toFixed(1)}% of the sound is clipped (recorded too loud, distorted).`)
  }
  return lines.join('\n')
}

/** A short voice message as text (up to five minutes). null when it could not be understood. */
export async function voiceText(data: Buffer): Promise<string | null> {
  return withTemp(async (dir) => {
    const file = join(dir, 'voice')
    await writeFile(file, data)
    // The bytes come from a browser: ffmpeg may open this one file and nothing else.
    const safe = ['-protocol_whitelist', 'file', ...FORMATS]
    const { stdout } = await run('ffmpeg', ['-hide_banner', '-nostdin', ...safe, '-i', file, '-vn', '-t', '300', '-f', 'null', '-progress', 'pipe:1', '-nostats', '-v', 'error', '-'], LIMIT)
    const seconds = Math.ceil(Number([...stdout.matchAll(/out_time_us=(\d+)/g)].at(-1)?.[1] ?? 0) / 1_000_000)
    if (seconds < 1) return ''
    const heard = await listen(file, { dir, seconds: Math.min(300, seconds), safe })
    return heard && plainText(heard)
  })
}
