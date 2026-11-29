import { env } from '../env.ts'

// A small client for ElevenLabs (elevenlabs.io): Yarin's and Oren's instant voice clones, and speech in them.
// The key goes in the "xi-api-key" header and is never logged.

const BASE = 'https://api.elevenlabs.io/v1'

export const voicesConfigured = Boolean(env.ELEVENLABS_API_KEY)

/** The models that speak Hebrew. "eleven_v4" sounds most like the real person; the turbo model starts faster. */
export const VOICE_MODELS = ['eleven_v4', 'eleven_v4_turbo'] as const
export type VoiceModel = (typeof VOICE_MODELS)[number]

export class VoiceError extends Error {
  /** quota = no characters left in the ElevenLabs plan; auth = a bad key; other. */
  readonly kind: 'quota' | 'auth' | 'other'
  readonly status: number
  constructor(kind: VoiceError['kind'], status: number, message: string) {
    super(message)
    this.kind = kind
    this.status = status
  }
}

async function call(path: string, init: RequestInit = {}, timeout = 30_000): Promise<Response> {
  if (!voicesConfigured) throw new VoiceError('auth', 503, 'ElevenLabs is not configured')
  let res: Response
  try {
    res = await fetch(`${BASE}${path}`, {
      ...init,
      headers: { 'xi-api-key': env.ELEVENLABS_API_KEY!, ...init.headers },
      signal: AbortSignal.timeout(timeout),
    })
  } catch (err) {
    throw new VoiceError('other', 502, `ElevenLabs ${path.split('?')[0]}: ${err instanceof Error ? err.name : 'network error'}`)
  }
  if (res.ok) return res
  const text = (await res.text().catch(() => '')).slice(0, 300)
  if (res.status === 401 || res.status === 403) throw new VoiceError('auth', res.status, `ElevenLabs: the key was refused (${res.status}) ${text}`)
  if (/quota_exceeded|insufficient|credits/i.test(text)) throw new VoiceError('quota', res.status, `ElevenLabs: no characters left (${res.status})`)
  throw new VoiceError('other', res.status, `ElevenLabs ${path.split('?')[0]}: HTTP ${res.status} ${text}`)
}

export type VoiceAccount = { tier: string; used: number; limit: number; resetAt: string | null }

/** The ElevenLabs plan: characters used and allowed this month. */
export async function voiceAccount(): Promise<VoiceAccount> {
  const d = (await (await call('/user/subscription')).json()) as {
    tier?: string
    character_count?: number
    character_limit?: number
    next_character_count_reset_unix?: number
  }
  return {
    tier: d.tier ?? '',
    used: d.character_count ?? 0,
    limit: d.character_limit ?? 0,
    resetAt: d.next_character_count_reset_unix ? new Date(d.next_character_count_reset_unix * 1000).toISOString() : null,
  }
}

export type AccountVoice = { id: string; name: string; category: string }

/** The account's own voices (clones and designed voices), for picking one by hand. */
export async function accountVoices(): Promise<AccountVoice[]> {
  const d = (await (await call('/voices')).json()) as { voices?: { voice_id: string; name: string; category: string }[] }
  return (d.voices ?? [])
    .filter((v) => v.category !== 'premade')
    .map((v) => ({ id: v.voice_id, name: v.name.trim(), category: v.category }))
    .sort((a, b) => a.name.localeCompare(b.name))
}

export type Sample = { data: Buffer; type: string; name: string }

/** Makes an instant clone from clean recordings of one speaker; returns its voice id. */
export async function cloneVoice(name: string, description: string, samples: Sample[]): Promise<string> {
  const form = new FormData()
  form.append('name', name)
  form.append('description', description)
  form.append('labels', JSON.stringify({ language: 'he', accent: 'israeli' }))
  form.append('remove_background_noise', 'false')
  for (const s of samples) form.append('files', new Blob([new Uint8Array(s.data)], { type: s.type }), s.name)
  const d = (await (await call('/voices/add', { method: 'POST', body: form }, 120_000)).json()) as { voice_id?: string }
  if (!d.voice_id) throw new VoiceError('other', 502, 'ElevenLabs did not return a voice id')
  return d.voice_id
}

export async function deleteVoice(id: string): Promise<void> {
  await call(`/voices/${encodeURIComponent(id)}`, { method: 'DELETE' })
}

/** Hebrew speech in a voice, as an MP3 stream. */
export async function speechStream(voiceId: string, text: string, model: VoiceModel): Promise<ReadableStream<Uint8Array>> {
  const res = await call(
    `/text-to-speech/${encodeURIComponent(voiceId)}/stream?output_format=mp3_44100_128`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, model_id: model, language_code: 'he' }),
    },
    90_000,
  )
  if (!res.body) throw new VoiceError('other', 502, 'ElevenLabs sent no audio')
  return res.body
}
