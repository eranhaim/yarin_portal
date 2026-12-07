import { Customer } from './models/Customer.ts'
import { getSetting, putSetting, XpEvent } from './models/Game.ts'
import { Plan } from './models/Plan.ts'
import { guessDocSlot } from './docs/slots.ts'
import { linkRecentMeetings } from './meetingTasks.ts'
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
  // Meeting tasks became follow-up tasks (2026-12-07): the meetings of the last 30 days, once. Nothing is sent.
  if (!(await getSetting('migration:meeting-follow-tasks', false))) {
    const created = await linkRecentMeetings()
    await putSetting('migration:meeting-follow-tasks', true)
    if (created) console.log(`Linked ${created} meeting tasks to follow-up tasks`)
  }
  // "מסמכי העסק" (2026-12-07): every lesson gets its slot, guessed from its title, once. Yarin changes it in the
  // plan editor. Only tasks without a slot change.
  if (!(await getSetting('migration:doc-slots', false))) {
    let set = 0
    for (const plan of await Plan.find()) {
      for (const task of plan.chapters.flatMap((c) => c.tasks)) {
        if (task.docSlot) continue
        task.docSlot = guessDocSlot(task.title)
        set++
      }
      if (plan.isModified()) await plan.save({ timestamps: false })
    }
    await putSetting('migration:doc-slots', true)
    if (set) console.log(`Set the document slot of ${set} lessons`)
  }
}
