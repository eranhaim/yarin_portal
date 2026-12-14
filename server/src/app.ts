import cookieParser from 'cookie-parser'
import express, { type NextFunction, type Request, type Response } from 'express'
import helmet from 'helmet'
import { ViewOnlyError } from './auth/viewOnly.ts'
import { isProduction } from './env.ts'
import { adminRouter } from './routes/admin/index.ts'
import { authRouter } from './routes/auth.ts'
import { googleCallbackRouter } from './routes/admin/googleCalendar.ts'
import { calendarFeedRouter } from './routes/calendarFeed.ts'
import { agentComplaintsRouter } from './routes/complaints.ts'
import { healthRouter } from './routes/health.ts'
import { meRouter } from './routes/me/index.ts'
import { publicRouter } from './routes/public.ts'

export const app = express()

// In production, two proxies sit in front of the API (the host's Caddy and the web container),
// both on private addresses. Trusting private addresses makes req.ip the real visitor IP,
// which the login rate limit needs.
app.set('trust proxy', isProduction ? 'loopback, linklocal, uniquelocal' : false)

app.use(helmet())
// Admins send lesson transcripts and slides; everyone else sends short forms.
app.use('/api/admin', express.json({ limit: '2mb' }))
app.use(express.json({ limit: '300kb' }))
app.use(cookieParser())

// The API's answers are personal. A browser may keep one only to ask "did it change?" (the ETag; an unchanged answer
// then costs no download), and nothing between the browser and the server may keep it. A route with other needs
// (a sound file, a calendar feed) sets its own header.
app.use('/api', (_req, res, next) => {
  res.set('Cache-Control', 'private, no-cache')
  next()
})

app.use('/api/health', healthRouter)
app.use('/api/auth', authRouter)
app.use('/api/admin', adminRouter)
app.use('/api/me', meRouter)
app.use('/api/public', publicRouter)
// The daily cloud agent that fixes reported problems (token only).
app.use('/api/agent', agentComplaintsRouter)
// Calendar links: Google, Apple and Outlook read them without a login (PDF task 49).
app.use('/api/calendar', calendarFeedRouter)
// Google's answer after an admin links Google Calendar (no admin cookie: it is a visit from Google's page).
app.use('/api/google-calendar', googleCallbackRouter)

app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'לא נמצא' })
})

// Express 5 sends errors from async handlers here.
app.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
  const e = err as { code?: number; status?: number; type?: string; message?: string }

  // A write in a "view as the customer" session was stopped (nothing changed).
  if (err instanceof ViewOnlyError) {
    console.warn(`View as the customer: a write was stopped in ${req.method} ${req.originalUrl}`)
    res.status(403).json({ error: err.message, code: 'viewOnly' })
    return
  }

  if (e.code === 11000) {
    res.status(409).json({ error: 'כבר קיים לקוח עם האימייל הזה', fields: { email: 'האימייל כבר בשימוש' } })
    return
  }
  // Errors from the body parsers (bad JSON, body too large, and so on).
  if (e.status && e.status >= 400 && e.status < 500) {
    const message = e.type === 'entity.too.large' ? 'הקובץ גדול מדי' : 'בקשה לא תקינה'
    res.status(e.status).json({ error: message })
    return
  }

  console.error(err)
  res.status(500).json({ error: 'משהו השתבש. נסו שוב.' })
})
