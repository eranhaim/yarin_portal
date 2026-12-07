import type { Request, Response } from 'express'
import { jwtVerify, SignJWT } from 'jose'
import { env, isProduction } from '../env.ts'

// Sessions are signed JWTs in httpOnly cookies. JavaScript in the page cannot read them.
// A session can carry a fingerprint (for example, of a password hash); the caller checks it,
// so a password change ends the old sessions. Admin checks live in auth/admin.ts.

type Role = 'customer' | 'admin'

const SESSION = {
  customer: { cookie: 'yp_session', path: '/api', maxAgeSeconds: 60 * 60 * 24 * 14, sameSite: 'lax' },
  admin: { cookie: 'yp_admin', path: '/api/admin', maxAgeSeconds: 60 * 60 * 8, sameSite: 'strict' },
} as const

const key = new TextEncoder().encode(env.SESSION_SECRET)

function cookieOptions(role: Role) {
  const { path, sameSite } = SESSION[role]
  return { httpOnly: true, secure: isProduction, sameSite, path } as const
}

export async function startSession(res: Response, role: Role, subject: string, fingerprint?: string): Promise<void> {
  const { cookie, maxAgeSeconds } = SESSION[role]
  const token = await new SignJWT(fingerprint ? { role, fp: fingerprint } : { role })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(subject)
    .setIssuedAt()
    .setExpirationTime(`${maxAgeSeconds}s`)
    .sign(key)
  res.cookie(cookie, token, { ...cookieOptions(role), maxAge: maxAgeSeconds * 1000 })
}

export function endSession(res: Response, role: Role): void {
  res.clearCookie(SESSION[role].cookie, cookieOptions(role))
}

/** The session's subject and fingerprint, or null when there is no valid session for this role. */
export async function readSessionToken(req: Request, role: Role): Promise<{ subject: string; fingerprint: string | null } | null> {
  const token: unknown = req.cookies?.[SESSION[role].cookie]
  if (typeof token !== 'string') return null
  try {
    const { payload } = await jwtVerify(token, key, { algorithms: ['HS256'] })
    if (payload.role !== role || !payload.sub) return null
    return { subject: payload.sub, fingerprint: typeof payload.fp === 'string' ? payload.fp : null }
  } catch {
    return null
  }
}

/** Returns the session subject (for a customer: the customer id), or null. */
export async function readSession(req: Request, role: Role): Promise<string | null> {
  return (await readSessionToken(req, role))?.subject ?? null
}

// ---------- "View as the customer" (PDF task 31) ----------
// An admin looks at one customer's portal, read-only. The session has its own short-lived cookie, so it never
// replaces a real customer session in the same browser. It keeps the admin's session fingerprint: when the admin
// signs out by a password change (or the account is deleted), the view ends too.

const VIEW = { cookie: 'yp_view', path: '/api', maxAgeSeconds: 30 * 60 } as const
const viewCookieOptions = { httpOnly: true, secure: isProduction, sameSite: 'strict', path: VIEW.path } as const

export type ViewSession = { customerId: string; adminId: string; adminName: string; adminFingerprint: string; until: Date }

export async function startViewSession(res: Response, view: Omit<ViewSession, 'until'>): Promise<Date> {
  const until = new Date(Date.now() + VIEW.maxAgeSeconds * 1000)
  const token = await new SignJWT({ role: 'view', adm: view.adminId, an: view.adminName, afp: view.adminFingerprint })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(view.customerId)
    .setIssuedAt()
    .setExpirationTime(Math.floor(until.getTime() / 1000))
    .sign(key)
  res.cookie(VIEW.cookie, token, { ...viewCookieOptions, maxAge: VIEW.maxAgeSeconds * 1000 })
  return until
}

export function endViewSession(res: Response): void {
  res.clearCookie(VIEW.cookie, viewCookieOptions)
}

/** The view session of this request, or null (no cookie, a bad signature or past its time). */
export async function readViewSession(req: Request): Promise<ViewSession | null> {
  const token: unknown = req.cookies?.[VIEW.cookie]
  if (typeof token !== 'string') return null
  try {
    const { payload } = await jwtVerify(token, key, { algorithms: ['HS256'] })
    const { sub, adm, an, afp, exp } = payload
    if (payload.role !== 'view' || !sub || typeof adm !== 'string' || typeof afp !== 'string' || !exp) return null
    return { customerId: sub, adminId: adm, adminName: typeof an === 'string' ? an : '', adminFingerprint: afp, until: new Date(exp * 1000) }
  } catch {
    return null
  }
}
