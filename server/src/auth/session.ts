import { randomBytes } from 'node:crypto'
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

// The portal keeps copies of a customer's own data in the browser, so a screen shows at once and is then refreshed
// (client/src/lib/saved.ts). The copies are tied to the session by this second cookie, which the page can read: a
// random label, not the session and not the customer's id. It starts and ends with the session, so when the session
// is over (or another customer signs in), the page finds no label, or another one, and the old copies are not read.
const CACHE_LABEL = { cookie: 'yp_cache', path: '/' } as const
const cacheLabelOptions = { httpOnly: false, secure: isProduction, sameSite: 'lax', path: CACHE_LABEL.path } as const
const LABEL = /^[a-f0-9]{32}$/

function startCacheLabel(res: Response, maxAgeSeconds: number): void {
  res.cookie(CACHE_LABEL.cookie, randomBytes(16).toString('hex'), { ...cacheLabelOptions, maxAge: maxAgeSeconds * 1000 })
}

/** A session from before the label existed (or whose label was removed) gets one, for the time the session has left. */
export function keepCacheLabel(req: Request, res: Response, expires: Date | null): void {
  const label: unknown = req.cookies?.[CACHE_LABEL.cookie]
  if (typeof label === 'string' && LABEL.test(label)) return
  const left = expires ? Math.floor((expires.getTime() - Date.now()) / 1000) : 0
  if (left > 60) startCacheLabel(res, left)
}

export async function startSession(res: Response, role: Role, subject: string, fingerprint?: string): Promise<void> {
  const { cookie, maxAgeSeconds } = SESSION[role]
  if (role === 'customer') startCacheLabel(res, maxAgeSeconds)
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
  if (role === 'customer') res.clearCookie(CACHE_LABEL.cookie, cacheLabelOptions)
}

/** The session's subject and fingerprint, or null when there is no valid session for this role. */
export async function readSessionToken(req: Request, role: Role): Promise<{ subject: string; fingerprint: string | null; expires: Date | null } | null> {
  const token: unknown = req.cookies?.[SESSION[role].cookie]
  if (typeof token !== 'string') return null
  try {
    const { payload } = await jwtVerify(token, key, { algorithms: ['HS256'] })
    if (payload.role !== role || !payload.sub) return null
    return { subject: payload.sub, fingerprint: typeof payload.fp === 'string' ? payload.fp : null, expires: payload.exp ? new Date(payload.exp * 1000) : null }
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

// One mode, "enter as the customer" (Yarin, 16 Dec): the admin sees and edits the customer's screens. The admin's own
// session is checked on every request (viewOf), so the view lasts as long as that session can, and ends with it.
const VIEW = { cookie: 'yp_view', path: '/api', maxAgeSeconds: SESSION.admin.maxAgeSeconds } as const
const viewCookieOptions = { httpOnly: true, secure: isProduction, sameSite: 'strict', path: VIEW.path } as const
// A mark that the page can read: while an admin views as a customer, the page keeps no copies of data and reads none
// (the browser may also hold a real customer's session, with copies of that customer's data).
const VIEW_MARK = { cookie: 'yp_viewing', options: { httpOnly: false, secure: isProduction, sameSite: 'strict', path: '/' } } as const

/** edit: "edit as the customer" (Yarin, 16 Dec): the admin may change the customer's fields, and every change is marked. */
export type ViewSession = { customerId: string; adminId: string; adminName: string; adminFingerprint: string; edit: boolean; until: Date }

export async function startViewSession(res: Response, view: Omit<ViewSession, 'until'>): Promise<Date> {
  const seconds = VIEW.maxAgeSeconds
  const until = new Date(Date.now() + seconds * 1000)
  const token = await new SignJWT({ role: 'view', adm: view.adminId, an: view.adminName, afp: view.adminFingerprint, ed: view.edit })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(view.customerId)
    .setIssuedAt()
    .setExpirationTime(Math.floor(until.getTime() / 1000))
    .sign(key)
  res.cookie(VIEW.cookie, token, { ...viewCookieOptions, maxAge: seconds * 1000 })
  res.cookie(VIEW_MARK.cookie, '1', { ...VIEW_MARK.options, maxAge: seconds * 1000 })
  return until
}

export function endViewSession(res: Response): void {
  res.clearCookie(VIEW.cookie, viewCookieOptions)
  res.clearCookie(VIEW_MARK.cookie, VIEW_MARK.options)
}

/** The view session of this request, or null (no cookie, a bad signature or past its time). */
export async function readViewSession(req: Request): Promise<ViewSession | null> {
  const token: unknown = req.cookies?.[VIEW.cookie]
  if (typeof token !== 'string') return null
  try {
    const { payload } = await jwtVerify(token, key, { algorithms: ['HS256'] })
    const { sub, adm, an, afp, ed, exp } = payload
    if (payload.role !== 'view' || !sub || typeof adm !== 'string' || typeof afp !== 'string' || !exp) return null
    return { customerId: sub, adminId: adm, adminName: typeof an === 'string' ? an : '', adminFingerprint: afp, edit: ed === true, until: new Date(exp * 1000) }
  } catch {
    return null
  }
}
