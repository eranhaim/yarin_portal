import express, { Router } from 'express'
import { z } from 'zod'
import { adminOf } from '../../auth/admin.ts'
import { parseBody } from '../../http.ts'
import { logAction } from '../../models/ActionLog.ts'
import { accountVoices, cloneVoice, deleteVoice, voiceAccount, VoiceError, VOICE_MODELS, voicesConfigured } from '../../voice/elevenlabs.ts'
import { HOST_NAMES, HOSTS, saveVoiceSettings, sendSpeech, usedThisMonth, voiceSettings, type HostKey, type HostVoice } from '../../voice/voices.ts'

// Yarin's and Oren's voices (ElevenLabs): who speaks for each coach, a new clone from a recording, a voice that is
// already in the ElevenLabs account, a preview, and the characters used this month. A host's voice is used only with
// their recorded permission (PDF task 22).
export const voicesRouter = Router()

/** The site's proxy takes up to 10 MB: about ten minutes of MP3, OGG or M4A. */
const MAX_SAMPLE = 10 * 1024 * 1024
const SAMPLE_TEXT = 'היי, כאן מדבר הקול שלי בפורטל. ככה המאמן יענה ללקוחות: בצורה ברורה, חמה וקצרה.'

const hostParam = z.enum(HOSTS)

voicesRouter.get('/voices', async (_req, res) => {
  const [used, account, available] = await Promise.all([
    usedThisMonth(),
    voicesConfigured ? voiceAccount().catch(() => null) : null,
    voicesConfigured ? accountVoices().catch(() => []) : [],
  ])
  res.json({ configured: voicesConfigured, settings: voiceSettings(), used, account, available })
})

const speaker = z.enum(['yarin', 'oren', 'device'])
const settingsBody = z.object({
  coaches: z.object({ sales: speaker, scripts: speaker, mental: speaker }),
  model: z.enum(VOICE_MODELS),
  monthlyLimit: z.number().int().min(0).max(5_000_000),
})

voicesRouter.put('/voices/settings', async (req, res) => {
  const body = parseBody(settingsBody, req, res)
  if (!body) return
  res.json({ settings: await saveVoiceSettings({ ...voiceSettings(), ...body }) })
})

const NO_CONSENT = 'קודם מסמנים שיש אישור מפורש להשתמש בקול הזה.'

/** Records or takes back Yarin's or Oren's permission to use their voice. Without it the coaches use the device's voice. */
voicesRouter.put('/voices/:host/consent', async (req, res) => {
  const host = hostParam.safeParse(req.params.host)
  const body = parseBody(z.object({ given: z.boolean() }), req, res)
  if (!body) return
  if (!host.success) {
    res.status(404).json({ error: 'לא נמצא' })
    return
  }
  const admin = adminOf(res)
  const settings = voiceSettings()
  const consent = body.given ? { by: admin.name, at: new Date().toISOString() } : null
  const saved = await saveVoiceSettings({ ...settings, consent: { ...settings.consent, [host.data]: consent } })
  const name = HOST_NAMES[host.data].he
  await logAction({ kind: 'privacy', actor: admin.name, actorId: admin.id, to: name, text: body.given ? `נרשם אישור להשתמש בקול של ${name}` : `האישור להשתמש בקול של ${name} בוטל`, result: 'done' })
  res.json({ settings: saved })
})

/** Puts a new voice in place of the host's voice. A clone that was made here is then deleted from ElevenLabs. */
async function replaceVoice(host: HostKey, next: HostVoice | null) {
  const settings = voiceSettings()
  const old = settings.voices[host]
  const saved = await saveVoiceSettings({ ...settings, voices: { ...settings.voices, [host]: next } })
  if (old?.own && old.id !== next?.id) await deleteVoice(old.id).catch((err: unknown) => console.warn('The old voice was not deleted:', err instanceof Error ? err.message : err))
  return saved
}

voicesRouter.put('/voices/:host', async (req, res) => {
  const host = hostParam.safeParse(req.params.host)
  const body = parseBody(z.object({ voiceId: z.string().max(64).nullable() }), req, res)
  if (!body) return
  if (!host.success) {
    res.status(404).json({ error: 'לא נמצא' })
    return
  }
  if (body.voiceId === null) {
    res.json({ settings: await replaceVoice(host.data, null) })
    return
  }
  if (!voiceSettings().consent[host.data]) {
    res.status(400).json({ error: NO_CONSENT })
    return
  }
  const voice = (await accountVoices().catch(() => [])).find((v) => v.id === body.voiceId)
  if (!voice) {
    res.status(404).json({ error: 'הקול לא נמצא בחשבון ElevenLabs' })
    return
  }
  res.json({ settings: await replaceVoice(host.data, { id: voice.id, name: voice.name, at: new Date().toISOString(), own: false }) })
})

/** A new instant clone from one clean recording (one to three minutes of natural speech is best). */
voicesRouter.post('/voices/:host/clone', express.raw({ type: () => true, limit: MAX_SAMPLE }), async (req, res) => {
  const host = hostParam.safeParse(req.params.host)
  if (!host.success) {
    res.status(404).json({ error: 'לא נמצא' })
    return
  }
  if (!voiceSettings().consent[host.data]) {
    res.status(400).json({ error: NO_CONSENT })
    return
  }
  const data: unknown = req.body
  if (!Buffer.isBuffer(data) || data.length < 20_000) {
    res.status(400).json({ error: 'ההקלטה קצרה מדי. צריך לפחות דקה של דיבור.' })
    return
  }
  const type = String(req.headers['content-type'] ?? '')
  if (!/^(audio|video)\//.test(type)) {
    res.status(400).json({ error: 'צריך קובץ שמע (MP3, M4A, OGG, WAV או WEBM).' })
    return
  }
  if (!voicesConfigured) {
    res.status(503).json({ error: 'ElevenLabs לא מוגדר בשרת (ELEVENLABS_API_KEY).' })
    return
  }
  const names = HOST_NAMES[host.data]
  const ext = type.split('/')[1]?.split(';')[0]?.replace(/[^a-z0-9]/gi, '') || 'audio'
  try {
    const id = await cloneVoice(`${names.en} (Skill Organic portal)`, `${names.en}'s own voice for the coaches of the Skill Organic portal (instant clone)`, [
      { data, type: type.split(';')[0]!, name: `${host.data}-sample.${ext}` },
    ])
    res.json({ settings: await replaceVoice(host.data, { id, name: `${names.en} (Skill Organic portal)`, at: new Date().toISOString(), own: true }) })
  } catch (err) {
    if (!(err instanceof VoiceError)) throw err
    console.warn('Voice clone failed:', err.message)
    res.status(502).json({ error: err.kind === 'auth' ? 'ElevenLabs דחה את המפתח.' : 'ElevenLabs לא הצליח ליצור את הקול מההקלטה. נסו קובץ אחר.' })
  }
})

/** Hear the host's voice say a short text. */
voicesRouter.get('/voices/:host/preview', async (req, res) => {
  const host = hostParam.safeParse(req.params.host)
  const voice = host.success ? voiceSettings().voices[host.data] : null
  if (!voice || !voicesConfigured) {
    res.status(404).json({ error: 'אין קול להשמיע' })
    return
  }
  const text = typeof req.query.text === 'string' && req.query.text.trim() ? req.query.text.trim().slice(0, 400) : SAMPLE_TEXT
  await sendSpeech(req, res, voice.id, text)
})
