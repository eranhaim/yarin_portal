import { randomUUID } from 'node:crypto'
import type { Worksheet } from './game/content.ts'
import { DOCX_TYPE, worksheetDocx } from './game/worksheetDocx.ts'
import { Asset } from './models/Asset.ts'
import { Customer } from './models/Customer.ts'
import { getSetting, putSetting, XpEvent } from './models/Game.ts'
import { Plan } from './models/Plan.ts'
import { HOST_DEFAULTS } from './routes/public.ts'
import { putObject, storageEnabled } from './storage.ts'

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
  await worksheetFiles().catch((err) => console.error('Could not make the worksheet files', err))
}

/**
 * Work is handed in as a filled Word file (since 2026-12-01). A task with a worksheet but without a Word file
 * (the AI-written personal-route tasks) gets one, made from its worksheet. Yarin can replace it in the plan editor.
 */
async function worksheetFiles(): Promise<void> {
  if (!storageEnabled) return
  for (const plan of await Plan.find()) {
    for (const chapter of plan.chapters) {
      for (const task of chapter.tasks) {
        if (!task.worksheet || task.practice === 'diagnosis') continue
        const files = await Asset.find({ taskId: task._id, kind: 'file' }).select('fileName order')
        if (files.some((f) => /\.docx?$/i.test(f.fileName))) continue
        const bytes = Buffer.from(worksheetDocx(task.title, task.worksheet as Worksheet))
        const name = `דף עבודה - ${task.title.replace(/[\\/:*?"<>|·]+/g, ' ').replace(/\s+/g, ' ').trim()}.docx`
        const key = `plans/${plan.id}/tasks/${task._id.toString()}/files/${randomUUID()}-worksheet.docx`
        await putObject(key, bytes, DOCX_TYPE)
        await Asset.create({
          planId: plan._id,
          taskId: task._id,
          kind: 'file',
          title: 'דף העבודה של המשימה',
          fileName: name,
          contentType: DOCX_TYPE,
          size: bytes.length,
          key,
          order: Math.max(-1, ...files.map((f) => f.order ?? 0)) + 1,
          status: 'ready',
        })
        console.log(`Made a worksheet file for "${task.title}"`)
      }
    }
  }
}
