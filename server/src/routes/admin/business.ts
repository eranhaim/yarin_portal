import { Router } from 'express'
import { isValidObjectId, Types } from 'mongoose'
import { currentMonth, monthBefore } from '../../game/business.ts'
import { crmMonths, israelDay } from '../../game/crm.ts'
import { goalFor, monthsFrom, sheetOf, sheetTotals } from '../../game/finance.ts'
import { CRM_LOST_REASONS, CRM_STATUSES, CrmLead } from '../../models/Business.ts'
import { Customer } from '../../models/Customer.ts'

// The admins see the customer's business tools, read-only: the finance table and a summary of the CRM.
// The summary has counts and money only: the names and phone numbers of the customer's leads stay theirs.
export const adminBusinessRouter = Router()

/** How many months of CRM numbers the admins see. */
const CRM_MONTHS = 6

// The same rule as the customer's CRM page: a lead counts as "talked" when it moved past "new" (and did not
// close as lost without any contact), reached a meeting or an offer, or has a call or a meeting in its log.
const talked = {
  $cond: [
    {
      $or: [
        { $in: ['$status', ['talking', 'meeting', 'won']] },
        { $eq: [{ $type: '$meetingOn' }, 'string'] },
        { $gt: [{ $size: { $filter: { input: { $ifNull: ['$log', []] }, cond: { $in: ['$$this.kind', ['call', 'meeting']] } } } }, 0] },
      ],
    },
    1,
    0,
  ],
}

adminBusinessRouter.get('/customers/:id/business-tools', async (req, res) => {
  const customer = isValidObjectId(req.params.id) ? await Customer.findById(req.params.id, { _id: 1 }) : null
  if (!customer) {
    res.status(404).json({ error: 'הלקוח לא נמצא' })
    return
  }
  const customerId = customer._id as Types.ObjectId
  const today = israelDay()
  const month = currentMonth()
  const [sheet, byStatus, won, followUpsDue, last, funnel, lost, months] = await Promise.all([
    sheetOf(customerId),
    CrmLead.aggregate<{ _id: string; n: number; value: number }>([
      { $match: { customerId } },
      { $group: { _id: '$status', n: { $sum: 1 }, value: { $sum: { $ifNull: ['$value', 0] } } } },
    ]),
    CrmLead.aggregate<{ n: number; value: number }>([
      { $match: { customerId, status: 'won', wonOn: { $regex: `^${month}` } } },
      { $group: { _id: null, n: { $sum: 1 }, value: { $sum: { $ifNull: ['$value', 0] } } } },
    ]),
    // The same rule as the customer's "to call today" list: every lead with a follow-up day that has come.
    CrmLead.countDocuments({ customerId, followUpOn: { $ne: null, $lte: today } }),
    CrmLead.findOne({ customerId }, { updatedAt: 1 }).sort({ updatedAt: -1 }),
    CrmLead.aggregate<{ leads: number; talked: number; meeting: number; won: number; collected: number }>([
      { $match: { customerId } },
      {
        $group: {
          _id: null,
          leads: { $sum: 1 },
          talked: { $sum: talked },
          meeting: { $sum: { $cond: [{ $eq: [{ $type: '$meetingOn' }, 'string'] }, 1, 0] } },
          won: { $sum: { $cond: [{ $eq: ['$status', 'won'] }, 1, 0] } },
          collected: { $sum: { $sum: { $ifNull: ['$payments.amount', []] } } },
        },
      },
    ]),
    CrmLead.aggregate<{ _id: string; n: number }>([{ $match: { customerId, status: 'lost', lostReason: { $type: 'string' } } }, { $group: { _id: '$lostReason', n: { $sum: 1 } } }]),
    crmMonths(customerId),
  ])

  const counts = Object.fromEntries(CRM_STATUSES.map((s) => [s, byStatus.find((b) => b._id === s)?.n ?? 0]))
  const open = byStatus.filter((b) => ['new', 'talking', 'meeting'].includes(b._id))
  const totals = sheetTotals(sheet.lines)
  const shown: string[] = []
  for (let m = month; shown.length < CRM_MONTHS; m = monthBefore(m)) shown.unshift(m)
  const f = funnel[0]
  res.json({
    finance: {
      saved: sheet.saved,
      months: monthsFrom(sheet.from),
      current: month,
      lines: sheet.saved ? sheet.lines : [],
      totals: Object.fromEntries(totals),
      goal: goalFor(sheet.goals, month),
      debts: sheet.debts,
      sheetUrl: sheet.sheetUrl,
    },
    crm: {
      total: byStatus.reduce((sum, b) => sum + b.n, 0),
      byStatus: counts,
      openCount: open.reduce((sum, b) => sum + b.n, 0),
      openValue: open.reduce((sum, b) => sum + b.value, 0),
      wonThisMonth: { count: won[0]?.n ?? 0, value: won[0]?.value ?? 0 },
      followUpsDue,
      lastActivityAt: last?.updatedAt ?? null,
      collected: f?.collected ?? 0,
      funnel: { leads: f?.leads ?? 0, talked: f?.talked ?? 0, meeting: f?.meeting ?? 0, won: f?.won ?? 0 },
      lostReasons: Object.fromEntries(CRM_LOST_REASONS.flatMap((r) => (lost.find((l) => l._id === r) ? [[r, lost.find((l) => l._id === r)!.n]] : []))),
      months: shown.map((m) => ({ month: m, ...(months.get(m) ?? { leads: 0, calls: 0, deals: 0, value: 0, collected: 0 }) })),
    },
  })
})
