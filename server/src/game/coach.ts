import type { Types } from 'mongoose'
import { Admin, type AdminDoc } from '../models/Admin.ts'

// The responsible coach of a customer (Yarin's answer of 15 Dec): the admin who gets this customer's hand-overs.
// No coach set: every admin gets them (the fallback), and the customer sees "המלווה שלכם".

type WithCoach = { coachId?: Types.ObjectId | null }

/** The words the customer sees when no coach is set. */
export const NO_COACH_LABEL = 'המלווה שלכם'

/** The coach's account, or null when none is set (or the account was deleted). */
export async function coachOf(customer: WithCoach | null | undefined): Promise<AdminDoc | null> {
  if (!customer?.coachId) return null
  return Admin.findById(customer.coachId)
}

/** Who gets a hand-over: the coach, or every admin when no coach is set. */
export async function coachRecipients(customer: WithCoach | null | undefined): Promise<AdminDoc[]> {
  const coach = await coachOf(customer)
  return coach ? [coach] : Admin.find().sort({ createdAt: 1 })
}

/** The first name of the coach for the customer's screen, or "המלווה שלכם". */
export async function coachLabel(customer: WithCoach | null | undefined): Promise<string> {
  const coach = await coachOf(customer)
  const first = coach?.name?.trim().split(/\s+/)[0]
  return first || NO_COACH_LABEL
}
