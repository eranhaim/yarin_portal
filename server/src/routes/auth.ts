import { Router } from 'express'
import { z } from 'zod'
import { DUMMY_HASH, hashPassword, verifyPassword } from '../auth/password.ts'
import { endSession, endViewSession, keepCacheLabel, readSession, readSessionToken, startSession } from '../auth/session.ts'
import { VIEW_ONLY_MESSAGE } from '../auth/viewOnly.ts'
import { loginRateLimit, parseBody } from '../http.ts'
import { Customer, toCustomerView } from '../models/Customer.ts'
import { viewOf } from './me/shared.ts'

// Customer login, logout and "who am I".
export const authRouter = Router()

const loginSchema = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email('הזינו כתובת אימייל תקינה')),
  password: z.string().min(1, 'הזינו סיסמה').max(200),
})

authRouter.post('/login', loginRateLimit(), async (req, res) => {
  const body = parseBody(loginSchema, req, res)
  if (!body) return

  const customer = await Customer.findOne({ email: body.email }).select('+passwordHash')
  const passwordOk = await verifyPassword(body.password, customer?.passwordHash ?? DUMMY_HASH)

  if (!customer || !passwordOk) {
    res.status(401).json({ error: 'האימייל או הסיסמה שגויים' })
    return
  }
  if (!customer.active) {
    res.status(403).json({ error: 'החשבון לא פעיל. פנו לירין.' })
    return
  }

  customer.lastLoginAt = new Date()
  await customer.save()
  // A customer who signs in ends an admin's view of another customer in the same browser.
  endViewSession(res)
  await startSession(res, 'customer', customer.id)
  res.json({ customer: await toCustomerView(customer) })
})

authRouter.post('/logout', (req, res) => {
  // In an admin's view as the customer, "sign out" ends the view (a real session in the browser stays).
  if (req.cookies?.yp_view) endViewSession(res)
  else endSession(res, 'customer')
  res.json({ ok: true })
})

/** The admin leaves the "view as the customer" screens (PDF task 31). */
authRouter.post('/view/exit', (_req, res) => {
  endViewSession(res)
  res.json({ ok: true })
})

authRouter.get('/me', async (req, res) => {
  // An admin's view as the customer: the customer's screens as they are after the first login, and who is looking.
  const viewing = req.cookies?.yp_view ? await viewOf(req, res) : null
  if (viewing) {
    const { view, customer } = viewing
    res.json({
      customer: { ...(await toCustomerView(customer)), mustChangePassword: false },
      view: { admin: view.adminName, until: view.until.toISOString(), edit: view.edit },
    })
    return
  }
  const session = await readSessionToken(req, 'customer')
  const customer = session ? await Customer.findById(session.subject) : null
  if (!session || !customer || !customer.active) {
    endSession(res, 'customer')
    res.status(401).json({ error: 'לא מחוברים' })
    return
  }
  keepCacheLabel(req, res, session.expires)
  res.json({ customer: await toCustomerView(customer) })
})

/**
 * The customer chooses a new password. After a temporary password (the first login) the current one is not asked
 * again: they typed it a moment ago. Otherwise the current password is needed.
 */
authRouter.post('/password', loginRateLimit(), async (req, res) => {
  const body = parseBody(
    z.object({
      current: z.string().max(200).default(''),
      password: z.string().min(8, 'הסיסמה צריכה לכלול לפחות 8 תווים').max(200),
    }),
    req,
    res,
  )
  if (!body) return
  if (req.cookies?.yp_view) {
    res.status(403).json({ error: VIEW_ONLY_MESSAGE, code: 'viewOnly' })
    return
  }
  const id = await readSession(req, 'customer')
  const customer = id ? await Customer.findById(id).select('+passwordHash') : null
  if (!customer || !customer.active) {
    res.status(401).json({ error: 'לא מחוברים' })
    return
  }
  if (!customer.mustChangePassword && !(await verifyPassword(body.current, customer.passwordHash))) {
    res.status(400).json({ error: 'הסיסמה הנוכחית שגויה', fields: { current: 'הסיסמה הנוכחית שגויה' } })
    return
  }
  if (await verifyPassword(body.password, customer.passwordHash)) {
    res.status(400).json({ error: 'בחרו סיסמה חדשה, שונה מהסיסמה הזמנית', fields: { password: 'בחרו סיסמה שונה מהסיסמה הזמנית' } })
    return
  }
  customer.passwordHash = await hashPassword(body.password)
  customer.mustChangePassword = false
  await customer.save()
  res.json({ customer: await toCustomerView(customer) })
})
