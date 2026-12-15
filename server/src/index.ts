import { env, isProduction } from './env.ts'
import { app } from './app.ts'
import { resumeBroadcasts } from './broadcast.ts'
import { startCaretaker } from './ai/caretaker.ts'
import { startChatSweep } from './chat/sweep.ts'
import { closeStaleRuns } from './ai/lab/run.ts'
import { warmUpSpeech } from './ai/speech.ts'
import { connectDb, disconnectDb } from './db.ts'
import { startGoogleSync } from './googleCalendar.ts'
import { startCustomerCalendarSync } from './gcal/customerSync.ts'
import { startMeetingBriefs } from './meetingBrief.ts'
import { startServiceWatch } from './service/tick.ts'
import { migrate } from './migrate.ts'
import { storageEnabled } from './storage.ts'
import { loadVoiceSettings } from './voice/voices.ts'
import { startWhatsApp } from './whatsapp/notify.ts'

await connectDb()
await migrate()
await closeStaleRuns()
await loadVoiceSettings()
warmUpSpeech()
// On a developer's computer the tests run only by hand: every run costs money.
if (isProduction) startCaretaker()
// WhatsApp messages go out only from the server (a developer's computer with test data sends nothing).
if (isProduction) startWhatsApp()
// A message to all the participants that was being sent when the server stopped goes on (never twice to anyone).
if (isProduction) await resumeBroadcasts().catch((err) => console.error('Broadcasts not resumed', err instanceof Error ? err.message : err))
// Chat files that went up for a message that never went out. The bucket is shared with developers' computers.
if (isProduction) startChatSweep()
// Adi's brief to the team before each customer meeting, and the meetings in the admins' Google calendars.
if (isProduction) startMeetingBriefs()
if (isProduction) startGoogleSync()
if (isProduction) startServiceWatch()
if (isProduction) startCustomerCalendarSync()

const server = app.listen(env.PORT, () => {
  console.log(`API listening on port ${env.PORT} (${env.NODE_ENV})`)
  if (!storageEnabled) console.warn('File storage is not configured. Avatar uploads are off.')
})

// Docker sends SIGTERM on "docker compose down" or a redeploy. Finish open requests, then exit.
let shuttingDown = false
async function shutdown(signal: string) {
  if (shuttingDown) return
  shuttingDown = true
  console.log(`${signal} received, shutting down`)
  const forceExit = setTimeout(() => process.exit(1), 10_000)
  forceExit.unref()
  server.close()
  await disconnectDb()
  process.exit(0)
}

process.on('SIGTERM', () => void shutdown('SIGTERM'))
process.on('SIGINT', () => void shutdown('SIGINT'))
