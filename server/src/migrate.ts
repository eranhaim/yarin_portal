import { Asset } from './models/Asset.ts'
import { Customer } from './models/Customer.ts'
import { getSetting, putSetting, WorksheetResponse, XpEvent } from './models/Game.ts'
import { Plan } from './models/Plan.ts'
import { Submission } from './models/Submission.ts'
import { isMediaFile } from './game/work.ts'
import { isWordFile } from './routes/me/shared.ts'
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
  // The in-portal document became the default way (2026-12-07, PDF tasks 29 and 37). Customers who already
  // handed in a filled Word file keep working in the file, once. Nothing is sent.
  if (!(await getSetting('migration:work-way', false))) {
    const words = await Asset.find({ kind: 'file', status: 'ready', taskId: { $ne: null } }).select('taskId fileName')
    const wordTasks = [...new Set(words.filter((a) => isWordFile(a.fileName)).map((a) => a.taskId!.toString()))]
    const uploads = wordTasks.length ? await Submission.find({ status: 'ready', taskId: { $in: wordTasks } }).select('customerId planId taskId fileName contentType') : []
    const done = new Set<string>()
    let kept = 0
    for (const upload of uploads.filter((u) => !isMediaFile(u))) {
      const key = `${upload.customerId.toString()}:${upload.taskId.toString()}`
      if (done.has(key)) continue
      done.add(key)
      const response = await WorksheetResponse.findOne({ customerId: upload.customerId, taskId: upload.taskId }).select('way')
      if (response) {
        if (response.way) continue
        response.way = 'file'
        await response.save({ timestamps: false })
      } else {
        await WorksheetResponse.create({ customerId: upload.customerId, planId: upload.planId, taskId: upload.taskId, answers: {}, way: 'file' })
      }
      kept++
    }
    await putSetting('migration:work-way', true)
    if (kept) console.log(`Kept ${kept} tasks on the Word file`)
  }
}
