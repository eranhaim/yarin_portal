import { createHash } from 'node:crypto'
import { Router } from 'express'
import { Types } from 'mongoose'
import { z } from 'zod'
import { adminOf } from '../../auth/admin.ts'
import { parseBody } from '../../http.ts'
import { AdiMessage } from '../../models/Adi.ts'
import { Admin } from '../../models/Admin.ts'
import { AdminAlert, type AdminAlertDoc, type AlertOwner } from '../../models/AdminAlert.ts'
import { Customer } from '../../models/Customer.ts'
import { ServiceState } from '../../models/Service.ts'
import { TeamTask } from '../../models/TeamTask.ts'
import { alertTeamMember, setTeamAlertMode, teamAlertMode, TEAM_ALERT_MODES } from '../../teamAlerts.ts'
import { israelTime } from '../../whatsapp/notify.ts'
import { customerStatus, type CustomerStatus, type TeamOwner, type Tone } from './customerStatus.ts'

// The control center (PDF tasks 34 and 36): the first admin screen of the day. It shows only the customers and the
// actions that need Yarin or Oran now: a high drop-out risk, work that waits for a check, follow-up tasks that wait for
// approval, Adi's tickets, the team's own tasks that are due, the meetings of today and tomorrow, and overdue tasks. Every alert says why it is there,
// what to do, who owns it and by when, and can be handled, moved to Oran, returned to Adi, snoozed or closed.
// The rules are the ones of the customer status card (customerStatus.ts), so the two screens never disagree.

export const controlRouter = Router()

export type ControlSection = 'risk' | 'tickets' | 'team' | 'checks' | 'handins' | 'meetings' | 'overdue'

export type ControlRow = {
  /** Stable for the same thing: the handling and the read marks of each admin are kept by this key. */
  key: string
  section: ControlSection
  kind: string
  customer: { id: string; name: string; phone: string }
  /** The reason in one line, for example "אין פעילות במערכת 3 שבועות." */
  title: string
  why: string
  tone: Tone
  /** The short label of the mockup: "סיכון עזיבה", "ממתין למענה", "ממתין לאישור", ... */
  tag: string
  /** The recommended action. */
  advice: string
  /** Who handles it by default. */
  owner: TeamOwner
  /** By when (null = no date). */
  dueAt: Date | null
  /** The record behind the row (a work, a follow-up task, a ticket), for the one-click actions. */
  id: string | null
  /** The main link of the row ("טיפול"). */
  link: string
  at: Date | null
}

const TONE_ORDER: Record<Tone, number> = { danger: 0, warn: 1, info: 2, ok: 3 }
const SECTION_ORDER: Record<ControlSection, number> = { risk: 0, tickets: 1, team: 2, checks: 3, handins: 4, meetings: 5, overdue: 6 }
const daysText = (days: number) => (days === 1 ? 'יום' : days === 2 ? 'יומיים' : `${days} ימים`)
const DAY = 86_400_000
const SNAPSHOT_TTL = 60_000

const TICKET_ADVICE: Record<string, string> = {
  help: 'לחזור אל {first} ולעזור במה שביקש/ה.',
  question: 'לענות על השאלה. אפשר לכתוב את התשובה לעדי והיא תעביר.',
  negative: 'להתקשר אישית, להקשיב ולסגור את מה שהפריע.',
  urgent: 'לטפל עכשיו: עדי סימנה את זה כדחוף.',
  win: 'לפרגן ל{first} על ההצלחה.',
  leave: 'להתקשר עוד היום ולהבין מה קרה, לפני שמחליטים משהו.',
  technical: 'לבדוק את התקלה ולעדכן את {first} כשזה מסודר.',
  payment: 'לבדוק את נושא התשלום ולחזור אל {first}.',
}

type Snapshot = {
  builtAt: number
  rows: ControlRow[]
  customers: number
  /** Customers on track that need nothing from the team (the mockup's "פעילות שאינה דורשת התערבות שלכם"). */
  calm: { id: string; name: string }[]
  /** Adi's work in the last 7 days. */
  adi: { sent: number; people: number }
}
let cached: Snapshot | null = null
let building: Promise<Snapshot> | null = null

/** All the rows, at most a minute old (the bell asks every minute; many customers make each build cost). */
export async function controlSnapshot(fresh = false): Promise<Snapshot> {
  if (!fresh && cached && Date.now() - cached.builtAt < SNAPSHOT_TTL) return cached
  building ??= buildSnapshot().finally(() => {
    building = null
  })
  cached = await building
  return cached
}

/**
 * For the bell, which every open admin tab asks every two minutes: the last list at once, and a new one is built in
 * the background when it is older than a minute (so the bell never waits for a full build).
 */
async function bellSnapshot(): Promise<Snapshot> {
  if (!cached) return controlSnapshot()
  if (Date.now() - cached.builtAt >= SNAPSHOT_TTL) void controlSnapshot().catch(() => undefined)
  return cached
}

/** After an action (a ticket handled, a task approved), the next look builds the list again. */
export function invalidateControl(): void {
  cached = null
}

const endOfToday = (now: number) => {
  const { minutes } = israelTime(new Date(now))
  return new Date(now + (24 * 60 - minutes - 1) * 60_000)
}

async function buildSnapshot(): Promise<Snapshot> {
  const now = Date.now()
  const customers = await Customer.find({ active: true })
  const statuses: { c: (typeof customers)[number]; s: CustomerStatus }[] = []
  // A few customers at a time: each status reads the plan and the customer's records.
  for (let i = 0; i < customers.length; i += 6) {
    const batch = customers.slice(i, i + 6)
    const done = await Promise.all(batch.map(async (c) => ({ c, s: await customerStatus(c, now).catch(() => null) })))
    for (const d of done) if (d.s) statuses.push({ c: d.c, s: d.s })
  }

  const today = israelTime(new Date(now)).date
  const tomorrow = israelTime(new Date(now + DAY)).date
  const rows: ControlRow[] = []
  const calm: Snapshot['calm'] = []

  // The team's own tasks (task 36) that are due today or late, by customer.
  const teamTasks = await TeamTask.find({ status: { $ne: 'done' }, dueAt: { $ne: null, $lte: endOfToday(now) } }).sort({ dueAt: 1 })
  const teamByCustomer = new Map<string, typeof teamTasks>()
  for (const t of teamTasks) teamByCustomer.set(String(t.customerId), [...(teamByCustomer.get(String(t.customerId)) ?? []), t])

  for (const { c, s } of statuses) {
    const id = c.id as string
    const customer = { id, name: c.name, phone: c.phone ?? '' }
    const first = c.name.trim().split(/\s+/)[0] ?? c.name
    const page = `/admin/customers/${id}`
    const before = rows.length
    const row = (r: Omit<ControlRow, 'customer'>) => rows.push({ ...r, customer })

    if (s.level === 'high') {
      // The worst reason is the title; the other warning signs and what Adi already tried explain it.
      const [worst, ...more] = s.reasons.filter((r) => r.tone === 'danger' || r.tone === 'warn')
      const tried = s.adiTried.paused
        ? 'עדי מושהית אצל הלקוח הזה.'
        : s.adiTried.sent14
          ? `עדי שלחה ${s.adiTried.sent14 === 1 ? 'הודעה אחת' : `${s.adiTried.sent14} הודעות`} בשבועיים האחרונים${s.adiTried.unanswered ? `, ${s.adiTried.unanswered} בלי מענה` : ''}.`
          : ''
      const neverIn = !s.activity.lastLoginAt
      row({
        key: `risk:${id}`,
        section: 'risk',
        kind: 'risk',
        title: worst?.text ?? 'בסיכון נשירה',
        why: [...more.slice(0, 2).map((r) => r.text), tried].filter(Boolean).join(' '),
        tone: 'danger',
        tag: 'סיכון עזיבה',
        advice: neverIn
          ? `להתקשר אל ${first} ולוודא שהכניסה לאפליקציה עובדת. אפשר לעשות את הצעד הראשון יחד בשיחה.`
          : `להרים טלפון אל ${first} עוד היום, להבין מה עוצר ולסכם צעד קטן אחד לשבוע הזה.${s.nextMeeting ? '' : ' אין פגישה קבועה: כדאי לקבוע.'}`,
        owner: 'both',
        dueAt: endOfToday(now),
        id: null,
        link: page,
        at: s.activity.lastActivityAt ?? null,
      })
    }

    for (const t of s.teamTodo) {
      if (t.kind === 'check') {
        row({
          key: `check:${t.id}`,
          section: 'checks',
          kind: 'check',
          title: t.title,
          why: t.detail,
          tone: t.tone,
          tag: 'ממתין לבדיקה',
          advice: 'לפתוח את העבודה, לבדוק ולכתוב פידבק.',
          owner: 'both',
          dueAt: t.at ? new Date(t.at.getTime() + 2 * DAY) : null,
          id: t.id ?? null,
          link: t.link ?? page,
          at: t.at ?? null,
        })
      } else if (t.kind === 'files') {
        row({
          key: `files:${id}`,
          section: 'checks',
          kind: 'files',
          title: t.title,
          why: 'קבצים שהלקוח הגיש במשימות המסלול.',
          tone: t.tone,
          tag: 'קבצים חדשים',
          advice: 'לפתוח את הקבצים ברשימת המשימות של הלקוח.',
          owner: 'both',
          dueAt: null,
          id: null,
          link: `${page}#tasks`,
          at: null,
        })
      } else if (t.kind === 'handin') {
        row({
          key: `handin:${t.id}`,
          section: 'handins',
          kind: 'handin',
          title: t.title,
          why: t.detail,
          tone: t.tone,
          tag: 'ממתין לאישור',
          advice: 'לאשר, או להחזיר עם הערה קצרה מה לתקן.',
          owner: t.owner ?? 'both',
          dueAt: t.at ? new Date(t.at.getTime() + 2 * DAY) : null,
          id: t.id ?? null,
          link: `/admin/follow?task=${t.id}`,
          at: t.at ?? null,
        })
      } else if (t.kind === 'ticket') {
        row({
          key: `ticket:${t.id}`,
          section: 'tickets',
          kind: 'ticket',
          title: t.title,
          why: t.detail,
          tone: t.tone,
          tag: t.tone === 'danger' ? 'דורש התערבות' : 'ממתין למענה',
          advice: (TICKET_ADVICE[t.sub ?? ''] ?? 'לענות ל{first}.').replaceAll('{first}', first),
          owner: t.owner ?? 'both',
          dueAt: t.at ? new Date(t.at.getTime() + DAY) : null,
          id: t.id ?? null,
          link: `${page}#adi`,
          at: t.at ?? null,
        })
      }
    }

    for (const t of teamByCustomer.get(id) ?? []) {
      const due = t.dueAt!
      const late = israelTime(due).date < today
      const days = Math.max(1, Math.round((new Date(today).getTime() - new Date(israelTime(due).date).getTime()) / DAY))
      const note = t.note && (/[.!?:]$/.test(t.note) ? t.note : `${t.note}.`)
      row({
        // The key holds the due date: a new date is a new alert, even after the last one was closed.
        key: `team:${t.id as string}:${due.toISOString()}`,
        section: 'team',
        kind: 'team',
        title: t.title,
        why: [late ? `משימת צוות באיחור של ${daysText(days)}.` : 'משימת צוות להיום.', note, t.status === 'doing' ? 'סומנה „בטיפול”.' : '', t.createdBy && `נפתחה על ידי ${t.createdBy}.`]
          .filter(Boolean)
          .join(' '),
        tone: !late ? 'info' : days >= 3 ? 'danger' : 'warn',
        tag: late ? 'משימת צוות באיחור' : 'משימת צוות',
        advice: 'לבצע ולסמן „בוצעה”, או לקבוע לה תאריך חדש בכרטיס הלקוח.',
        owner: t.owner as TeamOwner,
        dueAt: due,
        id: t.id as string,
        link: `${page}#team`,
        at: due,
      })
    }

    if (s.nextMeeting) {
      const day = israelTime(s.nextMeeting.at).date
      if (day === today || day === tomorrow) {
        const { minutes } = israelTime(s.nextMeeting.at)
        const clock = `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`
        row({
          key: `meeting:${id}:${s.nextMeeting.at.toISOString()}`,
          section: 'meetings',
          kind: 'meeting',
          title: `פגישה עם ${s.nextMeeting.with} ${day === today ? 'היום' : 'מחר'} בשעה ${clock}`,
          why: s.where ? `${s.where.done} מתוך ${s.where.total} משימות במסלול.` : '',
          tone: day === today ? 'warn' : 'info',
          tag: day === today ? 'פגישה היום' : 'פגישה מחר',
          advice: 'לפתוח את ההכנה לפגישה: מה סוכם, מה בוצע, המספרים של המחזור והחלטות לקבל.',
          owner: s.nextMeeting.owner,
          dueAt: s.nextMeeting.at,
          id: null,
          link: `${page}/prep`,
          at: s.nextMeeting.at,
        })
      }
    }

    // One overdue alert per customer (the oldest task leads; the others are counted), so a customer who is late on
    // five tasks is one line. The key holds the set of late tasks: a new late task makes a new alert, even after
    // the last one was closed.
    if (s.overdue.length) {
      const late = [...s.overdue].sort((a, b) => a.dueAt.getTime() - b.dueAt.getTime())
      const o = late[0]!
      const days = Math.max(1, Math.floor((now - o.dueAt.getTime()) / DAY))
      const where = o.kind === 'follow' ? 'משימת המשך' : o.kind === 'meeting' ? 'משימה מסיכום פגישה' : 'משימה במסלול'
      const set = late.map((x) => `${x.kind}:${x.id ?? ''}:${x.title.slice(0, 40)}`).join('|')
      const more = late.length - 1
      row({
        key: `overdue:${id}:${createHash('sha1').update(set).digest('hex').slice(0, 12)}`,
        section: 'overdue',
        kind: `overdue-${o.kind}`,
        title: more ? `${late.length} משימות באיחור, הוותיקה: „${o.title}”` : `${where}: „${o.title}”`,
        why: more
          ? `${where} באיחור של ${daysText(days)}. ${more === 1 ? 'עוד משימה אחת' : `עוד ${more} משימות`} באיחור: ${late
              .slice(1, 4)
              .map((x) => `„${x.title}”`)
              .join(', ')}${more > 3 ? ' ועוד' : ''}.`
          : `באיחור של ${daysText(days)}.`,
        tone: days >= 7 ? 'danger' : 'warn',
        tag: 'באיחור',
        advice: more ? `לבדוק עם ${first} מה עוצר, ולקבוע יחד תאריך חדש למשימה אחת קודם.` : `לבדוק עם ${first} מה עוצר, או לקבוע תאריך חדש.`,
        owner: 'both',
        dueAt: o.dueAt,
        id: o.id,
        link: o.kind === 'follow' ? `${page}#follow` : o.kind === 'meeting' ? `${page}#adi` : `${page}#tasks`,
        at: o.dueAt,
      })
    }

    if (rows.length === before && s.level === 'ok') calm.push({ id, name: c.name })
  }

  // The service centre (Yarin, 15 Dec): alarm words at once, and cases that Adi did not solve in 3 working days. A
  // customer who already has a drop-out risk row gets no second row for the same days.
  const serviceCases = await ServiceState.find({ customerId: { $in: statuses.map((x) => x.c._id) }, caseAt: { $ne: null }, $or: [{ urgent: true }, { step: { $gte: 3 } }] })
  for (const sc of serviceCases) {
    const x = statuses.find((y) => String(y.c._id) === String(sc.customerId))
    if (!x) continue
    const id = x.c.id as string
    if (!sc.urgent && rows.some((r) => r.key === `risk:${id}`)) continue
    const first = x.c.name.trim().split(/\s+/)[0] ?? x.c.name
    rows.push({
      key: `service:${sc.urgent ? 'urgent' : 'case'}:${id}:${sc.caseAt!.getTime()}`,
      section: 'risk',
      kind: 'service',
      customer: { id, name: x.c.name, phone: x.c.phone ?? '' },
      title: sc.reason || 'לא מבצע',
      why: sc.urgent ? 'מרכז השירות זיהה את זה בהודעה של הלקוח.' : 'עדי לא פתרה את זה תוך 3 ימי עבודה.',
      tone: sc.urgent || sc.step >= 7 ? 'danger' : 'warn',
      tag: sc.urgent ? 'תסכול / תלונה' : sc.step >= 7 ? 'בדיקת נשירה' : 'לא מבצע',
      advice: sc.urgent ? `לדבר עם ${first} עוד היום, להקשיב ולסכם צעד אחד.` : sc.step >= 7 ? `בדיקת נשירה אישית: שיחת טלפון אל ${first}.` : `לברר עם ${first} מה עוצר ולבנות יחד תוכנית ביצוע.`,
      owner: 'both',
      dueAt: endOfToday(now),
      id: null,
      link: '/admin/service',
      at: sc.caseAt ?? null,
    })
    const i = calm.findIndex((y) => y.id === id)
    if (i >= 0) calm.splice(i, 1)
  }

  // The worst first (a drop-out risk before a late task), then the oldest (it waits the longest). Meetings go by the hour.
  rows.sort((a, b) => {
    if (a.section === 'meetings' && b.section === 'meetings') return (a.at?.getTime() ?? 0) - (b.at?.getTime() ?? 0)
    return TONE_ORDER[a.tone] - TONE_ORDER[b.tone] || SECTION_ORDER[a.section] - SECTION_ORDER[b.section] || (a.at?.getTime() ?? now) - (b.at?.getTime() ?? now)
  })

  const since = new Date(now - 7 * DAY)
  const [sent, people] = await Promise.all([
    AdiMessage.countDocuments({ role: 'adi', at: { $gt: since } }),
    AdiMessage.distinct('customerId', { role: 'adi', at: { $gt: since } }).then((ids) => ids.length),
  ])
  return { builtAt: now, rows, customers: statuses.length, calm, adi: { sent, people } }
}

// ---------- The handling of each alert ----------

export type RowState = {
  owner: '' | AlertOwner
  state: 'open' | 'snoozed' | 'closed'
  until: Date | null
  dueAt: Date | null
  by: string
  at: Date
  seen: boolean
}

/** Is the alert off the list now (snoozed, with Adi or closed, and its time did not come yet)? */
export const isParked = (s: Pick<RowState, 'state' | 'until'> | null, now = Date.now()) =>
  Boolean(s && s.state !== 'open' && (!s.until || s.until.getTime() > now))

/** The rows with their handling (and whether this admin already saw each one). */
export async function rowsWithState(rows: ControlRow[], adminId: string) {
  const docs = rows.length ? await AdminAlert.find({ key: { $in: rows.map((r) => r.key) } }) : []
  const byKey = new Map(docs.map((d) => [d.key, d]))
  return rows.map((r) => {
    const d = byKey.get(r.key)
    const state: RowState | null = d
      ? {
          owner: (d.owner ?? '') as RowState['owner'],
          state: d.state as RowState['state'],
          until: d.until ?? null,
          dueAt: d.dueAt ?? null,
          by: d.by ?? '',
          at: d.updatedAt,
          seen: d.seen.some((s) => s.admin === adminId),
        }
      : null
    return { ...r, state }
  })
}

controlRouter.get('/control', async (req, res) => {
  const snap = await controlSnapshot(req.query.fresh === '1')
  const rows = await rowsWithState(snap.rows, adminOf(res).id)
  const now = Date.now()
  // A closed alert leaves the screen; a snoozed one (or one returned to Adi) waits in its own list.
  const live = rows.filter((r) => !(r.state?.state === 'closed' && isParked(r.state, now)))
  res.json({
    builtAt: new Date(snap.builtAt),
    customers: snap.customers,
    calm: snap.calm,
    adi: snap.adi,
    rows: live.map((r) => ({ ...r, parked: isParked(r.state, now) })),
    closed: rows.length - live.length,
  })
})

const ACTIONS = ['oren', 'yarin', 'adi', 'snooze', 'close', 'reopen'] as const
const OWNER_HE = { yarin: 'ירין', oren: 'אורן' } as const

/**
 * One action on an alert: move it to Oran (or Yarin), return it to Adi (off the list for 3 days), snooze it, close it,
 * or bring it back. "טיפול" itself is a link to the thing (the work, the task, the customer).
 */
controlRouter.post('/control/action', async (req, res) => {
  const body = parseBody(z.object({ key: z.string().min(1).max(300), action: z.enum(ACTIONS), days: z.number().int().min(1).max(30).optional() }), req, res)
  if (!body) return
  const snap = await controlSnapshot()
  const row = snap.rows.find((r) => r.key === body.key)
  if (!row) {
    res.status(404).json({ error: 'ההתראה כבר לא פעילה. רעננו את המסך.' })
    return
  }
  const admin = adminOf(res)
  const now = Date.now()
  const doc: AdminAlertDoc = (await AdminAlert.findOne({ key: row.key })) ?? new AdminAlert({ key: row.key, customerId: row.customer.id })
  switch (body.action) {
    case 'oren':
    case 'yarin':
      doc.owner = body.action
      doc.state = 'open'
      doc.until = null
      // Moved on: the new owner has a day for it (unless the alert has its own, later date).
      doc.dueAt = new Date(Math.max(now + DAY, row.dueAt?.getTime() ?? 0))
      break
    case 'adi':
      doc.owner = 'adi'
      doc.state = 'snoozed'
      doc.until = new Date(now + 3 * DAY)
      break
    case 'snooze':
      doc.state = 'snoozed'
      doc.until = new Date(now + (body.days ?? 1) * DAY)
      break
    case 'close':
      doc.state = 'closed'
      // A risk that stays high comes back after a week; anything else is closed for good (or until it changes).
      doc.until = row.kind === 'risk' ? new Date(now + 7 * DAY) : null
      break
    case 'reopen':
      doc.owner = ''
      doc.state = 'open'
      doc.until = null
      doc.dueAt = null
      break
  }
  doc.by = admin.name
  // Moved to someone: it is new again in the bell of everyone but the admin who moved it.
  if (body.action === 'oren' || body.action === 'yarin') doc.seen.splice(0, doc.seen.length, ...doc.seen.filter((s) => s.admin === admin.id))
  doc.log.push({ at: new Date(now), by: admin.name, action: body.action })
  if (doc.log.length > 20) doc.log.splice(0, doc.log.length - 20)
  await doc.save()

  // A team task (task 36) moves with its alert, so the customer card shows the new owner too.
  if ((body.action === 'oren' || body.action === 'yarin') && row.kind === 'team' && row.id) {
    await TeamTask.updateOne({ _id: row.id }, { $set: { owner: body.action } })
  }
  if (body.action === 'oren' || body.action === 'yarin') {
    void alertTeamMember(body.action, { key: row.key, customerId: row.customer.id, customerName: row.customer.name, title: row.title, why: row.advice }, admin)
  }
  const [withState] = await rowsWithState([row], admin.id)
  res.json({ row: { ...withState, parked: isParked(withState!.state) }, who: body.action === 'oren' || body.action === 'yarin' ? OWNER_HE[body.action] : null })
})

// ---------- The bell (PDF task 61): one list of alerts in the header, read or unread per admin ----------

const BELL_MAX = 40

/** The team member behind an admin account ('' = the main login or an account that is not Yarin or Oran). */
export async function teamOf(adminId: string): Promise<'' | 'yarin' | 'oren'> {
  if (!Types.ObjectId.isValid(adminId)) return ''
  const account = await Admin.findById(adminId, { team: 1 }).lean()
  return account?.team === 'yarin' || account?.team === 'oren' ? account.team : ''
}

/** The live alerts of this admin: Yarin's account sees his and the shared ones, Oran's the same; others see all. */
async function bellRows(adminId: string) {
  const [snap, team] = await Promise.all([bellSnapshot(), teamOf(adminId)])
  const now = Date.now()
  const rows = (await rowsWithState(snap.rows, adminId)).filter((r) => !isParked(r.state, now))
  return team ? rows.filter((r) => [team, 'both'].includes(r.state?.owner || r.owner)) : rows
}

controlRouter.get('/alerts', async (_req, res) => {
  const rows = await bellRows(adminOf(res).id)
  res.json({
    unread: rows.filter((r) => !r.state?.seen).length,
    total: rows.length,
    items: rows.slice(0, BELL_MAX).map((r) => ({
      key: r.key,
      section: r.section,
      kind: r.kind,
      customer: { id: r.customer.id, name: r.customer.name },
      title: r.title,
      tag: r.tag,
      tone: r.tone,
      owner: r.state?.owner || r.owner,
      at: r.at,
      seen: Boolean(r.state?.seen),
    })),
  })
})

/** Mark alerts as read for this admin: the given keys, or all of the live list. */
controlRouter.post('/alerts/read', async (req, res) => {
  const body = parseBody(z.object({ keys: z.array(z.string().min(1).max(300)).max(200).optional() }), req, res)
  if (!body) return
  const admin = adminOf(res)
  const rows = await bellRows(admin.id)
  const wanted = body.keys ? new Set(body.keys) : null
  const unseen = rows.filter((r) => !r.state?.seen && (!wanted || wanted.has(r.key)))
  const at = new Date()
  if (unseen.length) {
    // The filter skips an alert that this admin already saw; a missing record is made (its key is unique, so a
    // parallel request only fails on the duplicate, which is fine).
    await AdminAlert.bulkWrite(
      unseen.map((r) => ({
        updateOne: {
          filter: { key: r.key, 'seen.admin': { $ne: admin.id } },
          update: { $push: { seen: { admin: admin.id, at } }, $setOnInsert: { customerId: new Types.ObjectId(r.customer.id) } },
          upsert: true,
        },
      })),
      { ordered: false },
    ).catch(() => undefined)
  }
  res.json({ read: unseen.length })
})

/** The switch of the team alerts: rehearsal (written to the automation log only) or live (sent on WhatsApp). */
controlRouter.get('/control/team-alerts', async (_req, res) => {
  res.json({ mode: await teamAlertMode() })
})

controlRouter.put('/control/team-alerts', async (req, res) => {
  const body = parseBody(z.object({ mode: z.enum(TEAM_ALERT_MODES) }), req, res)
  if (!body) return
  await setTeamAlertMode(body.mode)
  res.json({ mode: body.mode })
})
