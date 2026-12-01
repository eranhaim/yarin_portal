import { Customer } from './models/Customer.ts'
import { getSetting, putSetting, XpEvent } from './models/Game.ts'
import { HOST_DEFAULTS } from './routes/public.ts'

// Small, repeatable data fixes that run at startup.
export async function migrate(): Promise<void> {
  // A missing referral code must be absent: null values collide in the unique index.
  await Customer.updateMany({ referralCode: null }, { $unset: { referralCode: 1 } })
  // Business results and referrals stopped paying learning points: the two metrics are separate now.
  await XpEvent.deleteMany({ refKey: { $regex: /^(revenue|referral):/ } })
  // Yarin and Oren got their own models (2026-11-29): looks saved before that move to them, once.
  if (!(await getSetting('migration:host-models', false))) {
    const saved = await getSetting<Record<string, unknown> | null>('hosts', null)
    if (saved) await putSetting('hosts', { yarin: HOST_DEFAULTS.yarin.look, oren: HOST_DEFAULTS.oren.look })
    await putSetting('migration:host-models', true)
  }
}
