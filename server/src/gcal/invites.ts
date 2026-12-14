import { getSetting, putSetting } from '../models/Game.ts'

// "Send the customer a calendar invitation for each meeting" (Yarin's 12/10 list, item 16). It is a new automatic
// message to customers (Google sends the email), so it is OFF until the team turns it on in the admin calendar page.
//
// One admin's Google calendar is the sender: the customer gets one invitation per meeting, also when several admins
// have linked their calendars.

const KEY = 'calendar-invites'

export type InviteSetting = {
  on: boolean
  /** The admin whose linked Google calendar sends the invitations ('' = nobody). */
  adminId: string
  /** Who turned it on or off last, and when. */
  by: string
  at: string | null
}

const OFF: InviteSetting = { on: false, adminId: '', by: '', at: null }

export async function inviteSetting(): Promise<InviteSetting> {
  const saved = await getSetting<Partial<InviteSetting> | null>(KEY, null)
  if (!saved || saved.on !== true || typeof saved.adminId !== 'string' || !saved.adminId) return { ...OFF, by: typeof saved?.by === 'string' ? saved.by : '', at: typeof saved?.at === 'string' ? saved.at : null }
  return { on: true, adminId: saved.adminId, by: typeof saved.by === 'string' ? saved.by : '', at: typeof saved.at === 'string' ? saved.at : null }
}

export async function saveInviteSetting(on: boolean, adminId: string, by: string): Promise<InviteSetting> {
  const next: InviteSetting = { on, adminId: on ? adminId : '', by, at: new Date().toISOString() }
  await putSetting(KEY, next)
  return next
}

/** The admin calendar that sends the invitations now, or '' when they are off. */
export const inviteSender = async (): Promise<string> => {
  const setting = await inviteSetting()
  return setting.on ? setting.adminId : ''
}
