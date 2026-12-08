import { Router } from 'express'
import { isValidObjectId } from 'mongoose'
import { z } from 'zod'
import { ActionLog, ACTION_RESULTS, type ActionLogDoc } from '../../models/ActionLog.ts'
import { Customer } from '../../models/Customer.ts'
import { WhatsAppMessage, type WhatsAppMessageDoc } from '../../models/WhatsApp.ts'

// The log of automatic actions (PDF task 68: "תיעוד מה עדי עשתה, מה נשלח, למי, מתי והאם הצליח"). One list, newest
// first, from three records: the WhatsApp queue (every message to a participant or to the team, with its result),
// the action log (team alerts, rehearsals, "view as the customer", messages that Adi held back), and Adi's kind of
// message from the queue key. Phone numbers and chat ids never leave the server.
export const actionLogRouter = Router()

export const LOG_GROUPS = ['customers', 'adi', 'team', 'access'] as const
type Group = (typeof LOG_GROUPS)[number]
type Filter = Record<string, unknown>
type Result = (typeof ACTION_RESULTS)[number]

const query = z.object({
  group: z.enum(LOG_GROUPS).optional(),
  result: z.enum(ACTION_RESULTS).optional(),
  customer: z.string().refine((id) => isValidObjectId(id)).optional(),
  before: z.iso.datetime().optional(),
  limit: z.coerce.number().int().min(10).max(100).default(50),
})

const TO_CUSTOMER = ['welcome', 'decision', 'reminder', 'monthly', 'adi'] as const
const TO_TEAM = ['adminRequest', 'adminLead', 'adminDigest', 'adminAi', 'adminAdi'] as const
const STATUS_RESULT: Record<string, Result> = { sent: 'done', queued: 'queued', failed: 'failed' }

/** Adi's kind of message, from the queue key ("adi:weekStart:<customer>:<day>", "adi:prep:<time>:<customer>", ...). */
function adiKind(key: string): string {
  const kind = /^adi:([a-zA-Z]+):/.exec(key)?.[1] ?? ''
  return kind ? `adi.${kind}` : 'adi'
}

/** A rehearsal goes to the team as "adi-rehearsal:<event>:<customer>:<chat>": the customer is the part before the chat. */
const rehearsalCustomer = (key: string) => /:([0-9a-f]{24}):[^:]+$/.exec(key)?.[1] ?? null

type Row = {
  id: string
  at: Date
  group: Group
  kind: string
  to: string
  customerId: string | null
  actor: string
  text: string
  result: Result
  detail: string
  /** A queued message that waits for the morning (quiet hours, Shabbat) or for a retry. */
  due: Date | null
}

function whatsappRow(m: WhatsAppMessageDoc & { redact?: string }): Row {
  const rehearsal = m.kind === 'adminAdi' && m.key.startsWith('adi-rehearsal:')
  const text = m.redact ? m.text.split(m.redact).join('••••••••') : m.text
  return {
    id: `wa:${m.id as string}`,
    at: m.createdAt,
    group: m.kind === 'adi' || rehearsal ? 'adi' : (TO_TEAM as readonly string[]).includes(m.kind) ? 'team' : 'customers',
    kind: m.kind === 'adi' ? adiKind(m.key) : rehearsal ? 'adi.rehearsal' : `wa.${m.kind}`,
    to: m.toName,
    customerId: m.customerId?.toString() ?? (rehearsal ? rehearsalCustomer(m.key) : null),
    actor: 'המערכת',
    text: text.slice(0, 2000),
    // A rehearsal reached the team, so for the participant it is a rehearsal and not a message.
    result: rehearsal && m.status === 'sent' ? 'rehearsal' : (STATUS_RESULT[m.status] ?? 'queued'),
    detail: m.status === 'failed' ? m.error : '',
    due: m.status === 'queued' && m.sendAfter > new Date() ? m.sendAfter : null,
  }
}

function actionRow(a: ActionLogDoc): Row {
  return {
    id: `log:${a.id as string}`,
    at: a.at,
    group: a.kind === 'viewAsCustomer' || a.kind === 'calendarFeed' ? 'access' : a.kind === 'adiHeld' || a.kind === 'autoDraft' || a.kind === 'broadcast' ? 'adi' : 'team',
    kind: `log.${a.kind}`,
    to: a.to,
    customerId: a.customerId?.toString() ?? null,
    actor: a.actor,
    text: a.text,
    result: a.result,
    detail: a.detail,
    due: null,
  }
}

/** The queue filter for a group, a result and a participant (null: the queue has nothing of this kind). */
function whatsappFilter(group: Group | undefined, result: Result | undefined, customer: string | undefined): Filter | null {
  const and: Filter[] = []
  if (group === 'access') return null
  if (group === 'customers') and.push({ kind: { $in: TO_CUSTOMER.filter((k) => k !== 'adi') } })
  if (group === 'team') and.push({ kind: { $in: TO_TEAM }, key: { $not: /^adi-rehearsal:/ } })
  if (group === 'adi') and.push({ $or: [{ kind: 'adi' }, { kind: 'adminAdi', key: /^adi-rehearsal:/ }] })
  if (result === 'skipped') return null
  if (result === 'rehearsal') and.push({ kind: 'adminAdi', key: /^adi-rehearsal:/, status: 'sent' })
  else if (result) {
    const status = Object.entries(STATUS_RESULT).find(([, r]) => r === result)?.[0]
    and.push({ status })
    if (result === 'done') and.push({ key: { $not: /^adi-rehearsal:/ } })
  }
  // The id was checked: 24 hex characters, safe inside the pattern.
  if (customer) and.push({ $or: [{ customerId: customer }, { key: new RegExp(`^adi-rehearsal:.*:${customer}:[^:]+$`) }] })
  return and.length ? { $and: and } : {}
}

function actionFilter(group: Group | undefined, result: Result | undefined, customer: string | undefined): Filter | null {
  const filter: Filter = {}
  if (group === 'customers') return null
  if (group === 'access') filter.kind = { $in: ['viewAsCustomer', 'calendarFeed'] }
  if (group === 'adi') filter.kind = { $in: ['adiHeld', 'autoDraft', 'broadcast'] }
  if (group === 'team') filter.kind = { $in: ['teamAlert', 'rewardDecision', 'historyImport', 'privacy', 'knowledge'] }
  if (result) filter.result = result
  if (customer) filter.customerId = customer
  return filter
}

actionLogRouter.get('/action-log', async (req, res) => {
  const parsed = query.safeParse(req.query)
  if (!parsed.success) {
    res.status(400).json({ error: 'סינון לא תקין' })
    return
  }
  const { group, result, customer, before, limit } = parsed.data
  const until = before ? new Date(before) : null
  const wa = whatsappFilter(group, result, customer)
  const log = actionFilter(group, result, customer)
  const [messages, actions] = await Promise.all([
    wa
      ? WhatsAppMessage.find({ ...wa, ...(until ? { createdAt: { $lt: until } } : {}) })
          .select('+redact')
          .sort({ createdAt: -1 })
          .limit(limit)
      : [],
    log ? ActionLog.find({ ...log, ...(until ? { at: { $lt: until } } : {}) }).sort({ at: -1 }).limit(limit) : [],
  ])
  const rows = [...messages.map(whatsappRow), ...actions.map(actionRow)].sort((a, b) => b.at.getTime() - a.at.getTime()).slice(0, limit)
  const more = messages.length === limit || actions.length === limit
  const ids = [...new Set(rows.flatMap((r) => (r.customerId ? [r.customerId] : [])))]
  const names = new Map((await Customer.find({ _id: { $in: ids } }).select('name')).map((c) => [c.id as string, c.name]))
  res.json({
    rows: rows.map((r) => ({ ...r, customerName: r.customerId ? (names.get(r.customerId) ?? '') : '' })),
    next: more && rows.length ? rows[rows.length - 1]!.at.toISOString() : null,
  })
})

/** The numbers of the last seven days, and the participants for the filter. */
actionLogRouter.get('/action-log/summary', async (_req, res) => {
  const since = new Date(Date.now() - 7 * 86_400_000)
  const [statuses, rehearsals, actions, customers] = await Promise.all([
    WhatsAppMessage.aggregate<{ _id: string; n: number }>([
      { $match: { createdAt: { $gte: since }, key: { $not: /^adi-rehearsal:/ } } },
      { $group: { _id: '$status', n: { $sum: 1 } } },
    ]),
    WhatsAppMessage.countDocuments({ createdAt: { $gte: since }, key: /^adi-rehearsal:/ }),
    ActionLog.aggregate<{ _id: { kind: string; result: string }; n: number }>([
      { $match: { at: { $gte: since } } },
      { $group: { _id: { kind: '$kind', result: '$result' }, n: { $sum: 1 } } },
    ]),
    Customer.find().select('name active').sort({ name: 1 }).limit(2000),
  ])
  const status = Object.fromEntries(statuses.map((s) => [s._id, s.n])) as Record<string, number>
  const count = (pick: (k: { kind: string; result: string }) => boolean) => actions.filter((a) => pick(a._id)).reduce((n, a) => n + a.n, 0)
  res.json({
    week: {
      sent: status.sent ?? 0,
      queued: status.queued ?? 0,
      failed: (status.failed ?? 0) + count((k) => k.result === 'failed'),
      rehearsal: rehearsals + count((k) => k.result === 'rehearsal'),
      held: count((k) => k.kind === 'adiHeld'),
    },
    customers: customers.map((c) => ({ id: c.id as string, name: c.name, active: c.active })),
  })
})
