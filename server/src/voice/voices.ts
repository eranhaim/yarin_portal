import { createHash } from 'node:crypto'
import type { Request, Response } from 'express'
import { env } from '../env.ts'
import { getSetting, putSetting, Setting, type CoachPersona } from '../models/Game.ts'
import { speechStream, VoiceError, voicesConfigured, type VoiceModel } from './elevenlabs.ts'

// Who speaks for each coach (Yarin's or Oren's cloned voice, or the device's own Hebrew voice), a monthly cap on
// characters (the ElevenLabs plan is shared with other projects), and the speech itself: streamed while it is made,
// and kept in memory, so the same sentence never costs twice.

export const HOSTS = ['yarin', 'oren'] as const
export type HostKey = (typeof HOSTS)[number]
export const HOST_NAMES: Record<HostKey, { he: string; en: string }> = { yarin: { he: 'ירין', en: 'Yarin' }, oren: { he: 'אורן', en: 'Oren' } }

/** own = the clone was made on the admin page, so replacing it also deletes it from ElevenLabs. */
export type HostVoice = { id: string; name: string; at: string | null; own: boolean }
/** Yarin's or Oren's explicit permission to speak in their voice (PDF task 22). at = null: the voice was made from
 * recordings they gave before the portal recorded permissions. */
export type VoiceConsent = { by: string; at: string | null }
export type CoachSpeaker = HostKey | 'device'

export type VoiceSettings = {
  voices: Record<HostKey, HostVoice | null>
  /** Without permission the voice stays saved, but the coaches speak with the device's voice. */
  consent: Record<HostKey, VoiceConsent | null>
  coaches: Record<CoachPersona, CoachSpeaker>
  model: VoiceModel
  /** The most characters a month that the portal reads aloud. */
  monthlyLimit: number
}

const fromEnv = (id: string | undefined, host: HostKey): HostVoice | null => (id ? { id, name: `${HOST_NAMES[host].en} (Skill Organic portal)`, at: null, own: false } : null)

const DEFAULTS: VoiceSettings = {
  voices: { yarin: fromEnv(env.ELEVENLABS_VOICE_YARIN, 'yarin'), oren: fromEnv(env.ELEVENLABS_VOICE_OREN, 'oren') },
  consent: { yarin: null, oren: null },
  // Oren is the sales expert; Yarin leads the marketing and the mental coaching.
  coaches: { sales: 'oren', scripts: 'yarin', mental: 'yarin' },
  model: 'eleven_v4',
  monthlyLimit: 100_000,
}

let current: VoiceSettings = DEFAULTS

/** Reads the saved choices (once at start, and after each save). */
export async function loadVoiceSettings(): Promise<VoiceSettings> {
  const saved = await getSetting<Partial<VoiceSettings>>('voices', {})
  const voices = { ...DEFAULTS.voices, ...saved.voices }
  // Settings saved before permissions were recorded: the voices were made from recordings that Yarin and Oren gave.
  const given = (host: HostKey): VoiceConsent | null => (voices[host] ? { by: '', at: null } : null)
  const consent = saved.consent ?? { yarin: given('yarin'), oren: given('oren') }
  current = { ...DEFAULTS, ...saved, voices, consent: { ...DEFAULTS.consent, ...consent }, coaches: { ...DEFAULTS.coaches, ...saved.coaches } }
  return current
}

export const voiceSettings = () => current

export async function saveVoiceSettings(next: VoiceSettings): Promise<VoiceSettings> {
  await putSetting('voices', next)
  return loadVoiceSettings()
}

/** Whose cloned voice reads this coach's answers; null = the device's voice. */
export function speakerOf(persona: CoachPersona): HostKey | null {
  if (!voicesConfigured) return null
  const who = current.coaches[persona]
  return who !== 'device' && current.voices[who] && current.consent[who] ? who : null
}

// ---------- The monthly cap ----------

const usageKey = () => `voice-usage:${new Date().toISOString().slice(0, 7)}`

export const usedThisMonth = (): Promise<number> => getSetting<number>(usageKey(), 0)

async function addUsage(chars: number): Promise<void> {
  await Setting.updateOne({ key: usageKey() }, { $inc: { value: chars } }, { upsert: true })
}

// ---------- The text ----------

const MAX_CHARS = 2500

/** What a person would say: no formatting marks, links or emoji, and not longer than a few minutes. */
export function forSpeech(text: string): string {
  let out = text
    .replace(/https?:\/\/\S+/g, '')
    .replace(/\*\*|[#`„”"]/g, '')
    .replace(/\p{Extended_Pictographic}️?/gu, '')
    .replace(/₪/g, ' שקלים ')
    .replace(/[–—]/g, ', ')
    .replace(/^\s*[-•]\s*/gm, '')
    .replace(/[ \t]+/g, ' ')
    .trim()
  if (out.length > MAX_CHARS) {
    const cut = out.slice(0, MAX_CHARS)
    const end = Math.max(cut.lastIndexOf('.'), cut.lastIndexOf('?'), cut.lastIndexOf('!'), cut.lastIndexOf('\n'))
    out = end > MAX_CHARS / 2 ? cut.slice(0, end + 1) : cut
  }
  return out
}

// ---------- Making speech, and keeping it ----------

/** One clip being made: the audio so far, for each request that plays it while it arrives. */
class Making {
  readonly chunks: Buffer[] = []
  done = false
  failed = false
  readonly whole: Promise<Buffer>
  private wake = new Set<() => void>()

  constructor(stream: ReadableStream<Uint8Array>) {
    this.whole = (async () => {
      const reader = stream.getReader()
      try {
        for (;;) {
          const { done, value } = await reader.read()
          if (done) break
          this.chunks.push(Buffer.from(value))
          this.notify()
        }
        return Buffer.concat(this.chunks)
      } catch (err) {
        this.failed = true
        throw err
      } finally {
        this.done = true
        this.notify()
      }
    })()
    this.whole.catch(() => undefined)
  }

  private notify() {
    for (const wake of this.wake) wake()
    this.wake.clear()
  }

  /** Waits until more audio arrives or the clip ends. */
  more(): Promise<void> {
    return new Promise((resolve) => (this.done ? resolve() : this.wake.add(resolve)))
  }
}

const MAX_KEPT_BYTES = 48 * 1024 * 1024
const kept = new Map<string, Buffer>()
const making = new Map<string, Making>()

function keep(key: string, data: Buffer) {
  kept.delete(key)
  kept.set(key, data)
  let total = 0
  for (const d of kept.values()) total += d.length
  for (const [k, d] of kept) {
    if (total <= MAX_KEPT_BYTES) break
    kept.delete(k)
    total -= d.length
  }
}

export class VoiceLimitError extends Error {}

/** Starts making a clip, or joins the one that is being made. Kept clips come back as a Buffer. */
async function clipFor(voiceId: string, text: string): Promise<Buffer | Making> {
  const model = current.model
  const key = createHash('sha256').update(`${voiceId}\n${model}\n${text}`).digest('base64url')
  const ready = kept.get(key)
  if (ready) {
    keep(key, ready)
    return ready
  }
  const running = making.get(key)
  if (running) return running
  if ((await usedThisMonth()) + text.length > current.monthlyLimit) throw new VoiceLimitError('the monthly voice limit was reached')
  const stream = await speechStream(voiceId, text, model)
  void addUsage(text.length).catch(() => undefined)
  const job = new Making(stream)
  making.set(key, job)
  job.whole
    .then((data) => keep(key, data))
    .catch((err: unknown) => console.warn('Speech stopped in the middle:', err instanceof Error ? err.message : err))
    .finally(() => making.delete(key))
  return job
}

const AUDIO_HEADERS = { 'Content-Type': 'audio/mpeg', 'Cache-Control': 'private, max-age=3600', 'Accept-Ranges': 'bytes' }

/** A whole clip, with byte ranges (Safari asks for the first bytes before it plays). */
function sendWhole(req: Request, res: Response, data: Buffer) {
  const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '')
  if (!range || (!range[1] && !range[2])) {
    res.set({ ...AUDIO_HEADERS, 'Content-Length': String(data.length) }).end(data)
    return
  }
  let start = range[1] ? Number(range[1]) : Math.max(0, data.length - Number(range[2]))
  let end = range[1] && range[2] ? Math.min(Number(range[2]), data.length - 1) : data.length - 1
  if (start >= data.length || start > end) {
    res.status(416).set({ 'Content-Range': `bytes */${data.length}` }).end()
    return
  }
  start = Math.max(0, start)
  end = Math.max(start, end)
  res
    .status(206)
    .set({ ...AUDIO_HEADERS, 'Content-Range': `bytes ${start}-${end}/${data.length}`, 'Content-Length': String(end - start + 1) })
    .end(data.subarray(start, end + 1))
}

/**
 * Answers an audio request with speech of the text in this voice. The first request plays while the clip is made;
 * a request for a byte range waits for the whole clip. When the voice cannot speak, the answer is JSON with an
 * error status, and the page reads with the device's voice instead.
 */
export async function sendSpeech(req: Request, res: Response, voiceId: string, raw: string): Promise<void> {
  const text = forSpeech(raw)
  if (!text) {
    res.status(404).json({ error: 'אין כאן מה להשמיע' })
    return
  }
  let clip: Buffer | Making
  try {
    clip = await clipFor(voiceId, text)
  } catch (err) {
    if (err instanceof VoiceLimitError) {
      res.status(429).json({ error: 'נגמרה מכסת ההשמעה של החודש' })
      return
    }
    if (err instanceof VoiceError) {
      console.warn('Speech failed:', err.message)
      res.status(503).json({ error: 'הקול לא זמין כרגע' })
      return
    }
    throw err
  }
  if (Buffer.isBuffer(clip)) {
    sendWhole(req, res, clip)
    return
  }
  const range = req.headers.range
  if (range && range !== 'bytes=0-') {
    try {
      sendWhole(req, res, await clip.whole)
    } catch {
      if (!res.headersSent) res.status(503).json({ error: 'הקול לא זמין כרגע' })
    }
    return
  }
  // Play while it is made.
  let sent = 0
  let closed = false
  res.on('close', () => (closed = true))
  for (;;) {
    while (sent < clip.chunks.length && !closed) {
      if (sent === 0) res.status(200).set(AUDIO_HEADERS)
      res.write(clip.chunks[sent++])
    }
    if (clip.done || closed) break
    await clip.more()
  }
  if (sent === 0 && clip.failed && !res.headersSent) {
    res.status(503).json({ error: 'הקול לא זמין כרגע' })
    return
  }
  res.end()
}
