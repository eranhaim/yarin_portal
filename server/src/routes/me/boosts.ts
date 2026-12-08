import { Router } from 'express'
import { Types } from 'mongoose'
import { z } from 'zod'
import { israelDay } from '../../game/crm.ts'
import { parseBody } from '../../http.ts'
import {
  Boost,
  BOOST_KINDS,
  BOOST_STATUSES,
  boostLimits,
  BoostReview,
  boostSummary,
  MAX_BOOST_FOLLOWERS,
  MAX_BOOST_REVIEWS,
  MAX_BOOST_SPEND,
  MAX_BOOSTS,
  nextReviewOn,
  toBoostReviewView,
  toBoostView,
} from '../../models/Boost.ts'
import { customerOf } from './shared.ts'

// The customer's boost analysis (Yarin, 7 Dec): the table of paid boosts, the summary, and the check every two weeks.
// Nothing here raises a budget or stops an ad: the status is only the customer's mark.
export const boostsRouter = Router()

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/
const DAY = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/
const BAD_DAY = 'תאריך לא תקין'

const fields = {
  name: z.string().trim().min(1, 'כתבו את שם התוכן').max(120, 'עד 120 תווים'),
  link: z
    .string()
    .trim()
    .max(500, 'הקישור ארוך מדי')
    .refine((v) => v === '' || /^https?:\/\/\S+$/i.test(v), 'קישור מתחיל ב־https://'),
  month: z.string().regex(MONTH, 'חודש לא תקין'),
  kind: z.enum(BOOST_KINDS),
  startOn: z.string().regex(DAY, BAD_DAY).nullable(),
  endOn: z.string().regex(DAY, BAD_DAY).nullable(),
  spend: z.number().min(0, 'הסכום לא יכול להיות שלילי').max(MAX_BOOST_SPEND, 'יותר ממיליון ₪? בדקו שאין אפס מיותר').nullable(),
  followers: z.number().int('מספר שלם של עוקבים').min(0, 'לא פחות מאפס').max(MAX_BOOST_FOLLOWERS, 'מספר גדול מדי').nullable(),
  status: z.enum(BOOST_STATUSES),
  updatedOn: z.string().regex(DAY, BAD_DAY).nullable(),
  note: z.string().trim().max(300, 'עד 300 תווים'),
}

const createSchema = z.object({
  ...fields,
  link: fields.link.default(''),
  kind: fields.kind.default('reel'),
  startOn: fields.startOn.default(null),
  endOn: fields.endOn.default(null),
  spend: fields.spend.default(null),
  followers: fields.followers.default(null),
  status: fields.status.default('active'),
  updatedOn: fields.updatedOn.optional(),
  note: fields.note.default(''),
})
const updateSchema = z.object(fields).partial()

const reviewSchema = z
  .object({
    on: z.string().regex(DAY, BAD_DAY),
    change: z.string().trim().max(600, 'עד 600 תווים').default(''),
    next: z.string().trim().max(600, 'עד 600 תווים').default(''),
  })
  .refine((r) => r.change || r.next, { message: 'כתבו מה משנים או מה בודקים בהמשך', path: ['change'] })

/** The checks the page shows: the newest ones. */
const SHOWN_REVIEWS = 30

/** Wrong order of days, or a day in the future, as an error for the form; null when the days are fine. */
function daysError(b: { startOn?: string | null; endOn?: string | null; updatedOn?: string | null }, today: string): Record<string, string> | null {
  if (b.startOn && b.endOn && b.endOn < b.startOn) return { endOn: 'הסיום לפני ההתחלה' }
  if (b.updatedOn && b.updatedOn > today) return { updatedOn: 'תאריך עדכון לא יכול להיות בעתיד' }
  return null
}

async function view(customerId: Types.ObjectId) {
  const [boosts, reviews, limits] = await Promise.all([
    Boost.find({ customerId }).sort({ month: -1, startOn: -1, createdAt: -1 }).limit(MAX_BOOSTS),
    BoostReview.find({ customerId }).sort({ on: -1, createdAt: -1 }).limit(SHOWN_REVIEWS),
    boostLimits(),
  ])
  const today = israelDay()
  const running = boosts.some((b) => b.status === 'active' || b.status === 'test')
  return {
    boosts: boosts.map((b) => toBoostView(b, limits)),
    reviews: reviews.map(toBoostReviewView),
    limits,
    summary: boostSummary(boosts),
    today,
    nextReviewOn: nextReviewOn(reviews[0]?.on ?? null, today, running),
    max: MAX_BOOSTS,
  }
}

boostsRouter.get('/boosts', async (_req, res) => {
  res.json(await view(customerOf(res)._id))
})

boostsRouter.post('/boosts', async (req, res) => {
  const body = parseBody(createSchema, req, res)
  if (!body) return
  const customer = customerOf(res)
  const today = israelDay()
  const wrong = daysError(body, today)
  if (wrong) {
    res.status(400).json({ error: Object.values(wrong)[0], fields: wrong })
    return
  }
  if ((await Boost.countDocuments({ customerId: customer._id })) >= MAX_BOOSTS) {
    res.status(400).json({ error: `אפשר לשמור עד ${MAX_BOOSTS} בוסטים` })
    return
  }
  const hasNumbers = body.spend !== null || body.followers !== null
  await Boost.create({ ...body, customerId: customer._id, updatedOn: body.updatedOn ?? (hasNumbers ? today : null) })
  res.status(201).json(await view(customer._id))
})

boostsRouter.patch('/boosts/:id', async (req, res) => {
  const body = parseBody(updateSchema, req, res)
  if (!body) return
  const id = String(req.params.id)
  const customer = customerOf(res)
  const boost = Types.ObjectId.isValid(id) ? await Boost.findOne({ _id: id, customerId: customer._id }) : null
  if (!boost) {
    res.status(404).json({ error: 'הבוסט לא נמצא' })
    return
  }
  const today = israelDay()
  const next = { startOn: boost.startOn, endOn: boost.endOn, updatedOn: boost.updatedOn, ...body }
  const wrong = daysError(next, today)
  if (wrong) {
    res.status(400).json({ error: Object.values(wrong)[0], fields: wrong })
    return
  }
  // New numbers without a day: they were read today.
  const numbersChanged = (body.spend !== undefined && body.spend !== boost.spend) || (body.followers !== undefined && body.followers !== boost.followers)
  boost.set({ ...body, ...(numbersChanged && body.updatedOn === undefined ? { updatedOn: today } : {}) })
  await boost.save()
  res.json(await view(customer._id))
})

boostsRouter.delete('/boosts/:id', async (req, res) => {
  const id = String(req.params.id)
  const customer = customerOf(res)
  const gone = Types.ObjectId.isValid(id) ? await Boost.findOneAndDelete({ _id: id, customerId: customer._id }) : null
  if (!gone) {
    res.status(404).json({ error: 'הבוסט לא נמצא' })
    return
  }
  res.json(await view(customer._id))
})

boostsRouter.post('/boosts/reviews', async (req, res) => {
  const body = parseBody(reviewSchema, req, res)
  if (!body) return
  const customer = customerOf(res)
  if (body.on > israelDay()) {
    res.status(400).json({ error: 'בקרה נרשמת ביום שעשו אותה, לא בעתיד', fields: { on: 'לא בעתיד' } })
    return
  }
  if ((await BoostReview.countDocuments({ customerId: customer._id })) >= MAX_BOOST_REVIEWS) {
    // The oldest check makes room: the list is a diary, not an archive.
    const oldest = await BoostReview.findOne({ customerId: customer._id }).sort({ on: 1, createdAt: 1 })
    if (oldest) await oldest.deleteOne()
  }
  await BoostReview.create({ ...body, customerId: customer._id })
  res.status(201).json(await view(customer._id))
})

boostsRouter.delete('/boosts/reviews/:id', async (req, res) => {
  const id = String(req.params.id)
  const customer = customerOf(res)
  const gone = Types.ObjectId.isValid(id) ? await BoostReview.findOneAndDelete({ _id: id, customerId: customer._id }) : null
  if (!gone) {
    res.status(404).json({ error: 'הבקרה לא נמצאה' })
    return
  }
  res.json(await view(customer._id))
})
