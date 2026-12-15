import { deliverService } from '../adi/engine.ts'
import { env } from '../env.ts'
import { logAction } from '../models/ActionLog.ts'
import { Admin } from '../models/Admin.ts'
import { AdiMessage } from '../models/Adi.ts'
import { ServiceState, type ServiceStateDoc } from '../models/Service.ts'
import { whatsappConfigured } from '../whatsapp/greenApi.ts'
import { enqueue, israelTime, notifyAdmins } from '../whatsapp/notify.ts'
import { allServices, invalidateService, serviceAlertMode, type CustomerService } from './facts.ts'
import { ALARM_LABEL, isWorkingDay, SERVICE_LABEL } from './rules.ts'

// The service centre at work (Yarin, 15 Dec, answer 5). Every 15 minutes in production:
//   1 working day with no execution  → Adi reminds (message kind serviceRemind; OFF until Yarin turns it on)
//   2 working days                   → Adi looks for the block (serviceAdapt; OFF until Yarin turns it on)
//   3 working days and still nothing → the responsible coach hears (once per case)
//   7 working days, no word either   → a personal dropout check (once per case)
//   frustration, a wish to stop or a complaint → the team hears at once (once per message)
// A case that ends without the team goes to "what the system and Adi solved alone".

const MAX_WHATSAPP_PER_RUN = 5
const site = () => env.APP_URL?.replace(/\/+$/, '') ?? ''

type Step = { step: number; action: string; result: string; text: string }

function caseSteps(state: ServiceStateDoc) {
  const since = state.caseAt?.getTime() ?? Infinity
  return state.steps.filter((s) => s.at.getTime() >= since)
}

/** Tells the responsible coach (or all the admins). The bell of the control centre shows the case in any event. */
async function alertCoach(x: CustomerService, key: string, title: string, why: string, budget: { left: number }): Promise<string> {
  const text = [`🧭 מרכז השירות | ${x.c.name}`, title, why, site() && `${site()}/admin/customers/${x.c.id as string}`].filter(Boolean).join('\n')
  const base = { kind: 'serviceAlert' as const, actor: 'מרכז השירות', customerId: x.c._id, text }
  try {
    const coach = x.coachId ? await Admin.findById(x.coachId).catch(() => null) : null
    const to = coach ? coach.name : 'כל המנהלים'
    const mode = await serviceAlertMode()
    if (mode !== 'live') {
      await logAction({ ...base, to, result: 'rehearsal', detail: 'מצב חזרה: ההתראה בפעמון ובמרכז השירות, בלי וואטסאפ.' })
      return 'rehearsal'
    }
    if (!whatsappConfigured) {
      await logAction({ ...base, to, result: 'skipped', detail: 'הוואטסאפ לא מחובר בשרת הזה.' })
      return 'skipped'
    }
    if (budget.left <= 0) {
      await logAction({ ...base, to, result: 'skipped', detail: 'יותר מדי התראות בבת אחת: זו נשארה בפעמון.' })
      return 'skipped'
    }
    budget.left--
    if (coach?.phone) {
      const queued = await enqueue({ key: `service:${key}:${coach.id as string}`, kind: 'adminRequest', phone: coach.phone, toName: coach.name, text })
      await logAction({ ...base, to, result: queued ? 'queued' : 'skipped', detail: queued ? 'נכנסה לתור השליחה.' : 'ההודעות למנהלים כבויות בהגדרות הוואטסאפ.' })
      return queued ? 'queued' : 'skipped'
    }
    await notifyAdmins('adminRequest', `service:${key}`, text)
    await logAction({ ...base, to, result: 'queued', detail: 'נשלחה לכל המנהלים (אין מלווה אחראי עם מספר).' })
    return 'queued'
  } catch (err) {
    await logAction({ ...base, result: 'failed', detail: err instanceof Error ? err.message : 'שגיאה' })
    return 'failed'
  }
}

const ADI_RESULT: Record<string, string> = { off: 'כבויה', held: 'לא נשלחה (עדי לא מדברת עם הלקוח כרגע)', team: 'חזרה: נשלחה רק לצוות', live: 'נשלחה ללקוח' }

/**
 * One run over all the active customers. `act` false only classifies and stores (a run outside the working hours).
 * Returns what was done, for the manual run on the screen.
 */
export async function serviceTick(options: { act?: boolean; now?: Date } = {}): Promise<{ customers: number; steps: number; solved: number }> {
  const now = options.now ?? new Date()
  const t = israelTime(now)
  const act = options.act ?? (isWorkingDay(t.date) && t.minutes >= 9 * 60 && t.minutes <= 19 * 60)
  // Alarm words do not wait for a working day: any day from 08:00 to 21:00.
  const actUrgent = options.act ?? (t.minutes >= 8 * 60 && t.minutes <= 21 * 60)
  const budget = { left: MAX_WHATSAPP_PER_RUN }
  const all = await allServices(now)
  let stepsDone = 0
  let solvedNow = 0

  for (const x of all) {
    const r = x.result
    const state = x.state ?? new ServiceState({ customerId: x.c._id })
    const done: Step[] = []
    const open = r.step >= 1 || r.urgent

    if (!open && state.caseAt) {
      // The case ended. Who solved it: the team (an alert went out), Adi (she wrote to them since), or the customer alone.
      const steps = caseSteps(state)
      const team = steps.some((s) => ['coachAlert', 'dropoutCheck', 'urgentAlert'].includes(s.action))
      const adi = !team && (await AdiMessage.exists({ customerId: x.c._id, role: 'adi', at: { $gte: state.caseAt } }))
      const by = team ? 'team' : adi ? 'adi' : r.kind === 'waitingTeam' ? 'system' : 'self'
      state.solved.push({ at: now, what: `${state.reason || SERVICE_LABEL[state.kind as keyof typeof SERVICE_LABEL] || 'עיכוב'} → חזר/ה לבצע`, by })
      if (state.solved.length > 30) state.solved.splice(0, state.solved.length - 30)
      state.caseAt = null
      solvedNow++
    }
    if (open && !state.caseAt) state.caseAt = now
    const steps = state.caseAt ? caseSteps(state) : []
    const has = (action: string) => steps.some((s) => s.action === action)

    if (actUrgent && r.urgent) {
      // 1. Alarm words: at once, once per message. Adi's own alarm tickets already reached the team.
      for (const sig of x.facts.signals) {
        if (state.seen.includes(sig.key)) continue
        state.seen.push(sig.key)
        if (sig.source === 'ticket') continue
        const where = sig.source === 'adi' ? 'בשיחה עם עדי' : sig.source === 'chat' ? 'בצ׳אט הקהילה' : 'בדיווח באפליקציה'
        const result = await alertCoach(x, `urgent:${sig.key}`, `⚠️ ${ALARM_LABEL[sig.alarm]} ${where}`, `„${sig.text.slice(0, 200)}”`, budget)
        done.push({ step: r.step, action: 'urgentAlert', result, text: `${ALARM_LABEL[sig.alarm]} ${where}: הצוות קיבל התראה` })
      }
      if (state.seen.length > 200) state.seen.splice(0, state.seen.length - 200)
    }

    if (act && open) {
      // 2. The day rules (not for work that only waits for us, and not for a technical problem: that is ours).
      const caseKey = `${x.c.id as string}:${state.caseAt!.getTime()}`
      const task = x.facts.nextTask ?? 'המשימה הבאה'
      if (r.step >= 1 && r.kind !== 'stuckTech' && !has('adiRemind')) {
        const res = await deliverService(x.c, 'serviceRemind', `${caseKey}:remind`, { משימה: task })
        done.push({ step: 1, action: 'adiRemind', result: res, text: `תזכורת מעדי: ${ADI_RESULT[res]}` })
      }
      if (r.step >= 2 && r.kind !== 'stuckTech' && !has('adiAdapt')) {
        const stuck = x.facts.stuckPicks[0]?.title ?? task
        const res = await deliverService(x.c, 'serviceAdapt', `${caseKey}:adapt`, { משימה: stuck })
        done.push({ step: 2, action: 'adiAdapt', result: res, text: `בירור חסם מעדי: ${ADI_RESULT[res]}` })
      }
      if (r.step >= 3 && !has('coachAlert')) {
        const result = await alertCoach(x, `coach:${caseKey}`, `${SERVICE_LABEL[r.kind]}: ${r.reason}`, `פעולה מומלצת: ${r.advice}`, budget)
        done.push({ step: 3, action: 'coachAlert', result, text: 'עדי לא פתרה תוך 3 ימי עבודה: המלווה קיבל התראה' })
      }
      if (r.step >= 7 && !has('dropoutCheck')) {
        const result = await alertCoach(x, `dropout:${caseKey}`, `סיכון נשירה: ${r.reason}`, 'פעולה מומלצת: בדיקת נשירה אישית, שיחת טלפון', budget)
        done.push({ step: 7, action: 'dropoutCheck', result, text: 'שבוע בלי מענה ובלי פעילות: בדיקת נשירה אישית' })
      }
    }

    for (const d of done) state.steps.push({ at: now, ...d })
    if (state.steps.length > 30) state.steps.splice(0, state.steps.length - 30)
    stepsDone += done.length
    state.kind = r.kind
    state.step = r.step
    state.reason = r.reason.slice(0, 300)
    state.urgent = r.urgent
    state.checkedAt = now
    await state.save()
  }
  invalidateService()
  return { customers: all.length, steps: stepsDone, solved: solvedNow }
}

let timer: NodeJS.Timeout | null = null
let running = false

/** Production only (server/src/index.ts). */
export function startServiceWatch(): void {
  if (timer) return
  const run = async () => {
    if (running) return
    running = true
    try {
      await serviceTick()
    } catch (err) {
      console.error('service tick', err)
    } finally {
      running = false
    }
  }
  setTimeout(run, 90_000)
  timer = setInterval(run, 15 * 60_000)
}
