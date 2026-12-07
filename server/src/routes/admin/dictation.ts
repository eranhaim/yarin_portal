import express, { Router } from 'express'
import { AiError, sendAiError } from '../../ai/claude.ts'
import { voiceText } from '../../ai/media.ts'
import { speechMode } from '../../ai/speech.ts'

// Spoken feedback for the team (PDF task 44: "פידבק באמצעות הקלטה קולית"): Yarin or Oran talk instead of typing,
// for example the points of a work check. The server writes the words down with its Hebrew model and keeps nothing:
// the recording is read in a temporary folder and only the text goes back.
export const dictationRouter = Router()

/** About five minutes of browser audio, with room to spare. */
const MAX_VOICE = 12 * 1024 * 1024

dictationRouter.get('/voice/status', (_req, res) => {
  res.json({ speech: speechMode() !== 'off' })
})

dictationRouter.post('/voice', express.raw({ type: () => true, limit: MAX_VOICE }), async (req, res) => {
  const data: unknown = req.body
  if (!Buffer.isBuffer(data) || data.length < 500) {
    res.status(400).json({ error: 'ההקלטה ריקה. נסו שוב.' })
    return
  }
  if (speechMode() === 'off') {
    res.status(503).json({ error: 'זיהוי הדיבור לא פעיל בשרת הזה. אפשר להקליד.' })
    return
  }
  try {
    const text = await voiceText(data)
    if (text === null) throw new AiError(502, 'לא הצלחנו לפענח את ההקלטה. נסו שוב או הקלידו.')
    res.json({ text })
  } catch (err) {
    if (!sendAiError(err, res)) throw err
  }
})
