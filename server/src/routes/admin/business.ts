import { Router } from 'express'
import { isValidObjectId, Types } from 'mongoose'
import { currentMonth } from '../../game/business.ts'
import { israelDay } from '../../game/crm.ts'
import { monthsFrom, sheetOf, sheetTotals } from '../../game/finance.ts'
import { CRM_STATUSES, CrmLead } from '../../models/Business.ts'
import { Customer } from '../../models/Customer.ts'

// The admins see the customer's business tools, read-only: the finance table and a summary of the CRM.
// The summary has counts and money only: the names and phone numbers of the customer's leads stay theirs.
export const adminBusinessRouter = Router()

adminBusinessRouter.get('/customers/:id/business-tools', async (req, res) => {
  const customer = isValidObjectId(req.params.id) ? await Customer.findById(req.params.id, { _id: 1 }) : null
  if (!customer) {
    res.status(404).json({ error: 'הלקוח לא נמצא' })
    return
  }
  const customerId = customer._id as Types.ObjectId
  const today = israelDay()
  const month = currentMonth()
  const [sheet, byStatus, won, followUpsDue, last] = await Promise.all([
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
  ])

  const counts = Object.fromEntries(CRM_STATUSES.map((s) => [s, byStatus.find((b) => b._id === s)?.n ?? 0]))
  const open = byStatus.filter((b) => ['new', 'talking', 'meeting'].includes(b._id))
  const totals = sheetTotals(sheet.lines)
  res.json({
    finance: {
      saved: sheet.saved,
      months: monthsFrom(sheet.from),
      current: month,
      lines: sheet.saved ? sheet.lines : [],
      totals: Object.fromEntries(totals),
    },
    crm: {
      total: byStatus.reduce((sum, b) => sum + b.n, 0),
      byStatus: counts,
      openCount: open.reduce((sum, b) => sum + b.n, 0),
      openValue: open.reduce((sum, b) => sum + b.value, 0),
      wonThisMonth: { count: won[0]?.n ?? 0, value: won[0]?.value ?? 0 },
      followUpsDue,
      lastActivityAt: last?.updatedAt ?? null,
    },
  })
})
