import { aiWorks, useAiQuota } from '../../ai/claude.ts'
import { helpRoutes } from '../../help/routes.ts'
import { customerOf } from './shared.ts'

// The help assistant for customers ("/api/me/help/..."): the customer part of the manual only.
// A question counts toward the daily AI cap, like a message to a coach.
export const helpRouter = helpRoutes('customer', {
  asker: (res) => ({ customerId: customerOf(res)._id, adminName: '' }),
  beforeAsk: async (res) => {
    if (aiWorks()) await useAiQuota(customerOf(res)._id)
  },
})
