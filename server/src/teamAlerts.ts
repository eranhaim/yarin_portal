import { env } from './env.ts'
import { logAction } from './models/ActionLog.ts'
import { Admin } from './models/Admin.ts'
import { getSetting, putSetting } from './models/Game.ts'
import { whatsappConfigured } from './whatsapp/greenApi.ts'
import { enqueue } from './whatsapp/notify.ts'

// Team alerts (PDF task 34, "העברה לאורן"): when Yarin moves an alert to Oran (or back), the admin account of that
// team member gets a WhatsApp message, if it has a number. These are new automatic messages, so they start in
// rehearsal (Yarin, 2026-12-06): the message is only written to the automation log until an admin turns it live.

export const TEAM_ALERT_MODES = ['rehearsal', 'live'] as const
export type TeamAlertMode = (typeof TEAM_ALERT_MODES)[number]
const SETTING = 'teamAlerts'
const NAME = { yarin: 'ירין', oren: 'אורן' } as const

export async function teamAlertMode(): Promise<TeamAlertMode> {
  const value = await getSetting<{ mode?: string }>(SETTING, {})
  return value.mode === 'live' ? 'live' : 'rehearsal'
}

export async function setTeamAlertMode(mode: TeamAlertMode): Promise<void> {
  await putSetting(SETTING, { mode })
}

const site = () => env.APP_URL?.replace(/\/+$/, '') ?? ''

/** Tells a team member that an alert is theirs now. Never throws; every try is in the automation log. */
export async function alertTeamMember(
  who: 'yarin' | 'oren',
  alert: { key: string; customerId: string; customerName: string; title: string; why: string },
  by: { id: string; name: string },
): Promise<void> {
  const text = [
    `🔔 ${by.name} העביר/ה אליך: ${alert.customerName}`,
    alert.title,
    alert.why,
    site() && `${site()}/admin/customers/${alert.customerId}`,
  ]
    .filter(Boolean)
    .join('\n')
  const base = { kind: 'teamAlert' as const, actor: by.name, actorId: by.id, customerId: alert.customerId, to: NAME[who], text }
  try {
    const admins = (await Admin.find({ team: who })).filter((a) => a.phone)
    if (admins.length === 0) {
      await logAction({ ...base, result: 'skipped', detail: `לחשבון המנהל של ${NAME[who]} אין מספר וואטסאפ (מסך מנהלים).` })
      return
    }
    const mode = await teamAlertMode()
    for (const admin of admins) {
      const to = `${NAME[who]} (${admin.name})`
      if (mode !== 'live') {
        await logAction({ ...base, to, result: 'rehearsal', detail: 'מצב חזרה: ההודעה נרשמה ביומן ולא נשלחה.' })
        continue
      }
      if (!whatsappConfigured) {
        await logAction({ ...base, to, result: 'skipped', detail: 'הוואטסאפ לא מחובר בשרת הזה.' })
        continue
      }
      const queued = await enqueue({ key: `team:${alert.key}:${admin.id as string}:${Date.now()}`, kind: 'adminRequest', phone: admin.phone, toName: admin.name, text })
      await logAction({ ...base, to, result: queued ? 'queued' : 'skipped', detail: queued ? 'נכנסה לתור השליחה.' : 'ההודעות למנהלים כבויות בהגדרות הוואטסאפ.' })
    }
  } catch (err) {
    await logAction({ ...base, result: 'failed', detail: err instanceof Error ? err.message : 'שגיאה' })
  }
}
