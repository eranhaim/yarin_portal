import { adiSettings } from './adi/settings.ts'
import { env } from './env.ts'
import { prepFacts, ruleGaps, type PrepFacts } from './meetingPrep.ts'
import { logAction } from './models/ActionLog.ts'
import { AdiThread, type AdiThreadDoc } from './models/Adi.ts'
import { Admin } from './models/Admin.ts'
import { Customer, type CustomerDoc } from './models/Customer.ts'
import { MeetingBrief } from './models/MeetingBrief.ts'
import { MeetingPrep, type MeetingPrepDoc } from './models/MeetingPrep.ts'
import { whatsappConfigured } from './whatsapp/greenApi.ts'
import { enqueue, israelTime, notifyAdmins, whatsappSettings } from './whatsapp/notify.ts'

// Adi's brief before a customer meeting (Yarin, 7 Dec: "an easier time preparing for personal meetings"). A set time
// before each meeting (30 minutes by default, Adi's settings), Adi sends the team member of the meeting a short
// WhatsApp: what the customer struggles with, the gaps in the business, what was agreed last time and what came of
// it, the decisions to make and the questions to ask, with a link to the full preparation. It goes only to the team,
// never to the customer. Each meeting gets one brief (MeetingBrief keeps it).

const MINUTE = 60_000
/** A brief that would come less than this before the meeting is not worth sending any more. */
const TOO_LATE_MS = 5 * MINUTE
const WEEKDAY = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת']
const WITH_HE: Record<string, string> = { yarin: 'ירין', oren: 'אורן', both: 'ירין ואורן' }
const BLOCK_HE: Record<string, string> = {
  understanding: 'לא ברור מה או איך',
  time: 'אין זמן',
  ability: 'הביצוע קשה',
  motivation: 'חסרה מוטיבציה',
  other: 'סיבה אחרת',
}

const site = () => env.APP_URL?.replace(/\/+$/, '') ?? ''
const hhmm = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`
const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s)
const dot = (items: string[]) => items.map((s) => `• ${s}`)
const unique = (items: string[]) => [...new Set(items.map((s) => s.trim()).filter(Boolean))]

/** The latest AI preparation that belongs to this meeting (or was written in the last three days). */
async function prepOf(customerId: CustomerDoc['_id'], meetingAt: Date | null, now: number): Promise<MeetingPrepDoc | null> {
  const last = await MeetingPrep.findOne({ customerId }).sort({ createdAt: -1 })
  if (!last) return null
  const forThis = meetingAt && last.meetingAt && last.meetingAt.getTime() === meetingAt.getTime()
  return forThis || now - last.createdAt.getTime() < 3 * 86_400_000 ? last : null
}

export type Brief = { text: string; at: Date | null; with: string; prep: boolean }

/** The brief's text for the customer's next meeting. Rules on the data, and the AI preparation when there is one. */
export async function briefFor(c: CustomerDoc, thread: Pick<AdiThreadDoc, 'nextMeetingAt' | 'nextMeetingWith' | 'blocks'> | null, now = Date.now()): Promise<Brief> {
  const at = thread?.nextMeetingAt && thread.nextMeetingAt.getTime() > now - 2 * 3_600_000 ? thread.nextMeetingAt : null
  const withKey = thread?.nextMeetingWith || 'both'
  const [facts, prep] = await Promise.all([prepFacts(c, now), prepOf(c._id, at, now)])
  return { text: briefText(c, facts, prep, thread?.blocks ?? [], at, withKey, now), at, with: withKey, prep: Boolean(prep) }
}

function briefText(
  c: CustomerDoc,
  f: PrepFacts,
  prep: MeetingPrepDoc | null,
  blocks: { task?: string | null; reason?: string | null; detail?: string | null; resolvedAt?: Date | null }[],
  at: Date | null,
  withKey: string,
  now: number,
): string {
  const first = c.name.trim().split(/\s+/)[0] || c.name
  const stuck = c.gender === 'female' ? 'נתקעת' : c.gender === 'male' ? 'נתקע' : 'נתקע/ת'
  const lines: string[] = []

  if (at) {
    const t = israelTime(at)
    const left = Math.max(0, Math.round((at.getTime() - now) / MINUTE))
    lines.push(left <= 120 ? `⏰ *עדי | בעוד ${left} דקות: פגישה עם ${c.name}*` : `🗓️ *עדי | הפגישה הבאה עם ${c.name}*`)
    lines.push(`יום ${WEEKDAY[t.weekday]} ${hhmm(t.minutes)} · עם ${WITH_HE[withKey] ?? 'ירין ואורן'}`)
  } else {
    lines.push(`🗓️ *עדי | תמונת מצב: ${c.name}*`, 'לא נקבעה פגישה.')
  }
  if (prep?.headline) lines.push('', `📌 ${prep.headline}`)

  // What the customer struggles with: the AI's reading, else the rules; and what Adi heard in the conversation.
  const open = blocks.filter((b) => !b.resolvedAt && b.task).slice(-3)
  const struggles = unique([
    ...(prep?.blocking.length ? prep.blocking : f.blocking.map((l) => l.text)).slice(0, 3),
    ...open.map((b) => `„${cut(b.task ?? '', 60)}”: ${BLOCK_HE[b.reason ?? 'other'] ?? BLOCK_HE.other}${b.detail ? ` (${cut(b.detail, 90)})` : ''}`),
  ]).slice(0, 5)
  lines.push('', `*במה ${first} ${stuck}:*`, ...(struggles.length ? dot(struggles) : ['• לא נמצאו סימני עיכוב בנתונים.']))

  const gaps = unique(prep?.gaps?.length ? prep.gaps : ruleGaps(f)).slice(0, 4)
  if (gaps.length) lines.push('', '*פערים בעסק:*', ...dot(gaps))

  const m = f.lastMeeting
  if (m?.tasks.length) {
    const done = m.tasks.filter((t) => t.state === 'done').length
    const notDone = m.tasks.filter((t) => t.state !== 'done').map((t) => `„${cut(t.text, 50)}” (${t.label})`)
    const d = israelTime(m.at)
    lines.push('', `*מהפגישה הקודמת (${d.day}/${Number(d.month.slice(5))}):* בוצעו ${done} מתוך ${m.tasks.length} משימות.`)
    if (notDone.length) lines.push(`עוד לא: ${notDone.slice(0, 3).join(', ')}${notDone.length > 3 ? ' ועוד' : ''}.`)
  } else if (m?.problem) {
    lines.push('', `*מהפגישה הקודמת:* ${cut(m.problem, 200)}`)
  }

  const numbers = f.tiles.filter((t) => t.key !== 'meeting').map((t) => `${t.label} ${t.value}`)
  if (numbers.length) lines.push('', `*המספרים מאז (${f.period.days} ימים):* ${numbers.join(' · ')}`)

  if (prep?.decisions.length) lines.push('', '*החלטות לקבל:*', ...dot(prep.decisions.slice(0, 3)))
  if (prep?.ask.length) lines.push('', `*לשאול את ${first}:*`, ...dot(prep.ask.slice(0, 3)))
  if (prep?.focus) lines.push('', `*מיקוד מוצע:* ${prep.focus}`)

  if (site()) lines.push('', `ההכנה המלאה: ${site()}/admin/customers/${c.id as string}/prep`)
  return lines.join('\n').slice(0, 3900)
}

/** Who gets the brief: the team member of the meeting (both for a meeting with both). Names and phones. */
async function recipientsOf(withKey: string): Promise<{ id: string; name: string; phone: string }[]> {
  const team: ('yarin' | 'oren')[] = withKey === 'yarin' || withKey === 'oren' ? [withKey] : ['yarin', 'oren']
  const admins = await Admin.find({ team: { $in: team } })
  return admins.filter((a) => a.phone).map((a) => ({ id: a.id as string, name: a.name, phone: a.phone }))
}

/** Sends the brief of every meeting that starts within the set time. Never throws. */
export async function sendBriefs(now = Date.now()): Promise<void> {
  const settings = await adiSettings()
  if (!settings.brief.on) return
  const threads = await AdiThread.find(
    { nextMeetingAt: { $gt: new Date(now + TOO_LATE_MS), $lte: new Date(now + settings.brief.minutes * MINUTE) } },
    { customerId: 1, nextMeetingAt: 1, nextMeetingWith: 1, blocks: 1 },
  ).limit(30)
  for (const thread of threads) {
    const at = thread.nextMeetingAt!
    const c = await Customer.findById(thread.customerId)
    if (!c?.active) continue
    // One brief per meeting: the unique index stops a second one (another tick, a restart).
    const row = await MeetingBrief.create({ customerId: c._id, meetingAt: at, with: thread.nextMeetingWith || 'both' }).catch(() => null)
    if (!row) continue
    const base = { kind: 'meetingBrief' as const, actor: 'עדי', customerId: c._id }
    try {
      const brief = await briefFor(c, thread, now)
      const people = await recipientsOf(brief.with)
      row.text = brief.text
      let result: 'queued' | 'skipped' = 'skipped'
      let detail = ''
      const s = whatsappConfigured ? await whatsappSettings() : null
      if (!s) {
        detail = 'הוואטסאפ לא מחובר בשרת הזה.'
      } else if (!s.enabled || !s.kinds.adminAdi) {
        detail = 'ההודעות של עדי לצוות כבויות בהגדרות הוואטסאפ.'
      } else if (people.length) {
        let queued = 0
        for (const p of people) {
          // Urgent: a meeting at 8:00 still gets its brief at 7:30, in the quiet hours.
          const ok = await enqueue({ key: `brief:${c.id as string}:${at.toISOString()}:${p.id}`, kind: 'adminAdi', phone: p.phone, toName: p.name, text: brief.text, urgent: true }, s)
          if (ok) queued++
        }
        result = queued ? 'queued' : 'skipped'
        detail = queued ? '' : 'ההודעות של עדי לצוות כבויות בהגדרות הוואטסאפ.'
        row.to = people.map((p) => p.name)
      } else {
        // No team member of the meeting has a number on the admins page: the admin numbers of the WhatsApp settings.
        await notifyAdmins('adminAdi', `brief:${c.id as string}:${at.toISOString()}`, brief.text, true)
        result = 'queued'
        detail = 'לחשבון המנהל של איש הצוות אין מספר: נשלח למספרי המנהלים בהגדרות הוואטסאפ.'
        row.to = ['מספרי המנהלים']
      }
      row.result = result
      row.detail = detail
      await row.save()
      await logAction({ ...base, to: row.to.join(', ') || (WITH_HE[brief.with] ?? ''), text: brief.text, result, detail })
    } catch (err) {
      row.result = 'failed'
      row.detail = err instanceof Error ? err.message.slice(0, 300) : 'שגיאה'
      await row.save().catch(() => undefined)
      await logAction({ ...base, result: 'failed', detail: row.detail })
      console.error('Meeting brief failed', c.id, err)
    }
  }
}

/** Checks every minute (production only: a developer's computer sends nothing). */
export function startMeetingBriefs(): void {
  const tick = () => void sendBriefs().catch((err) => console.error('The meeting brief loop stopped early', err))
  setTimeout(tick, 30_000).unref()
  setInterval(tick, 60_000).unref()
}
