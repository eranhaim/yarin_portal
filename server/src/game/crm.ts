import type { Types } from 'mongoose'
import { CrmLead, type CrmStatus } from '../models/Business.ts'

/** The day now, in Israel time (YYYY-MM-DD). */
export const israelDay = (now = new Date()) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now)

type Steps = { status: CrmStatus; receivedOn: string; meetingOn: string | null; wonOn: string | null; lostOn: string | null }

/**
 * The days of the funnel steps after a status change. They decide in which month a lead counts as a meeting
 * and as a closed deal. A step that was already reached keeps its first day.
 * `day` is the day of the change; a new lead with a later status uses the day it came in.
 */
export function stepDays(lead: Steps, status: CrmStatus, day: string): Omit<Steps, 'status' | 'receivedOn'> {
  const meetingOn = lead.meetingOn ?? null
  switch (status) {
    case 'new':
    case 'talking':
      return { meetingOn: null, wonOn: null, lostOn: null }
    case 'meeting':
      return { meetingOn: meetingOn ?? day, wonOn: null, lostOn: null }
    case 'won':
      return { meetingOn: meetingOn ?? day, wonOn: lead.wonOn ?? day, lostOn: null }
    case 'lost':
      return { meetingOn, wonOn: null, lostOn: lead.lostOn ?? day }
  }
}

export type CrmMonth = { leads: number; calls: number; deals: number; value: number }

/**
 * The CRM's numbers per month: new leads (by the day they came in), meetings and offers (by the day of the
 * meeting step) and closed deals with their value (by the day they closed).
 */
export async function crmMonths(customerId: Types.ObjectId): Promise<Map<string, CrmMonth>> {
  const rows = await CrmLead.aggregate<{ _id: { kind: 'leads' | 'calls' | 'deals'; month: string }; n: number; value: number }>([
    { $match: { customerId } },
    {
      $facet: {
        leads: [{ $group: { _id: { kind: 'leads', month: { $substrCP: ['$receivedOn', 0, 7] } }, n: { $sum: 1 }, value: { $sum: 0 } } }],
        calls: [{ $match: { meetingOn: { $type: 'string' } } }, { $group: { _id: { kind: 'calls', month: { $substrCP: ['$meetingOn', 0, 7] } }, n: { $sum: 1 }, value: { $sum: 0 } } }],
        deals: [
          { $match: { status: 'won', wonOn: { $type: 'string' } } },
          { $group: { _id: { kind: 'deals', month: { $substrCP: ['$wonOn', 0, 7] } }, n: { $sum: 1 }, value: { $sum: { $ifNull: ['$value', 0] } } } },
        ],
      },
    },
    { $project: { all: { $concatArrays: ['$leads', '$calls', '$deals'] } } },
    { $unwind: '$all' },
    { $replaceRoot: { newRoot: '$all' } },
  ])
  const months = new Map<string, CrmMonth>()
  for (const row of rows) {
    const m = months.get(row._id.month) ?? { leads: 0, calls: 0, deals: 0, value: 0 }
    m[row._id.kind] += row.n
    if (row._id.kind === 'deals') m.value += row.value
    months.set(row._id.month, m)
  }
  return months
}
