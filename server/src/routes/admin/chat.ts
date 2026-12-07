import { Router, type Response } from 'express'
import { isValidObjectId, Types } from 'mongoose'
import { z } from 'zod'
import { aiEnabled, sendAiError } from '../../ai/claude.ts'
import { communityIdea, planPicture } from '../../ai/communityIdea.ts'
import { adminOf } from '../../auth/admin.ts'
import { openStream, publish } from '../../chat/hub.ts'
import { addRoomRoutes, publishUpdate, roomsOf, successesOf, type Actor } from '../../chat/routes.ts'
import { parseBody } from '../../http.ts'
import { ChatMessage, ChatRead, ChatRoom, deleteRooms, toMessageViews } from '../../models/Chat.ts'
import { Plan } from '../../models/Plan.ts'

// The communities of all plans for the admins ("/api/admin/chat/..."): they open, rename and delete rooms,
// write in every room and delete any message.

export const adminChatRouter = Router()

const actorOf = (res: Response): Actor => {
  const admin = adminOf(res)
  return { kind: 'admin', id: admin.id, name: admin.name }
}

async function findPlan(planId: string, res: Response) {
  const plan = isValidObjectId(planId) ? await Plan.findById(planId).select('_id') : null
  if (!plan) res.status(404).json({ error: 'התוכנית לא נמצאה' })
  return plan
}

const roomInput = z.object({
  // "#sales" and "sales" are the same room name: the "#" is only how a room is shown.
  name: z
    .string()
    .trim()
    .transform((v) => v.replace(/^#+\s*/, '').trim())
    .pipe(z.string().min(1, 'תנו לחדר שם').max(40, 'שם החדר ארוך מדי (עד 40 תווים)')),
  description: z.string().trim().max(200, 'התיאור ארוך מדי (עד 200 תווים)').default(''),
  // Not sent: the room keeps what it had (a new room is open to all).
  adminOnly: z.boolean().optional(),
})

/** The rooms of PDF task 64: one click opens the ones a plan does not have yet. */
export const SUGGESTED_ROOMS = [
  { name: 'עדכונים מירין ואורן', description: 'הודעות, אירועים ואתגרים מהצוות. כאן רק ירין ואורן כותבים.', adminOnly: true },
  { name: 'הצלחות עסקיות', description: 'עסקה ראשונה, לקוח חדש, יעד שהושג: משתפים ומפרגנים.', adminOnly: false },
  { name: 'שאלות על מכירות', description: 'שיחות מכירה, התנגדויות, מחירים וסגירות.', adminOnly: false },
  { name: 'שיווק ויצירת תוכן', description: 'רעיונות לתוכן, סרטונים, פוסטים ומה עבד לכם.', adminOnly: false },
  { name: 'שיתופי פעולה', description: 'מחפשים שותף, ספק או המלצה? כאן מכירים.', adminOnly: false },
  { name: 'אתגרים שבועיים', description: 'האתגר של השבוע: עושים, מדווחים ומפרגנים.', adminOnly: false },
] as const

/** Room names are unique in a plan (without regard to case). */
async function nameTaken(planId: Types.ObjectId, name: string, exceptId?: Types.ObjectId): Promise<boolean> {
  const rooms = await ChatRoom.find({ planId, ...(exceptId ? { _id: { $ne: exceptId } } : {}) }).select('name')
  return rooms.some((r) => r.name.toLocaleLowerCase() === name.toLocaleLowerCase())
}

const NAME_TAKEN = { error: 'כבר יש חדר בשם הזה בתוכנית', fields: { name: 'כבר יש חדר בשם הזה בתוכנית' } }

/** What this admin did not see yet, per plan (for the list of plans). */
adminChatRouter.get('/chat/unread', async (_req, res) => {
  const reader = `a:${adminOf(res).id}`
  const rooms = await ChatRoom.find({ lastMessageAt: { $ne: null } }).select('_id planId')
  const reads = new Map((await ChatRead.find({ reader, roomId: { $in: rooms.map((r) => r._id) } })).map((r) => [r.roomId.toString(), r.lastReadId]))
  const plans: Record<string, number> = {}
  await Promise.all(
    rooms.map(async (room) => {
      const after = reads.get(room.id as string)
      const unread = await ChatMessage.countDocuments(
        { roomId: room._id, ...(after ? { _id: { $gt: after } } : {}), $nor: [{ authorKind: 'admin', authorId: adminOf(res).id }] },
        { limit: 100 },
      )
      if (unread) plans[room.planId.toString()] = (plans[room.planId.toString()] ?? 0) + unread
    }),
  )
  res.json({ plans })
})

adminChatRouter.get('/chat/plans/:planId/rooms', async (req, res) => {
  const plan = await findPlan(req.params.planId, res)
  if (!plan) return
  res.json({ rooms: await roomsOf(plan._id, actorOf(res)) })
})

adminChatRouter.post('/chat/plans/:planId/rooms', async (req, res) => {
  const body = parseBody(roomInput, req, res)
  if (!body) return
  const plan = await findPlan(req.params.planId, res)
  if (!plan) return
  if (await nameTaken(plan._id, body.name)) {
    res.status(409).json(NAME_TAKEN)
    return
  }
  const room = await ChatRoom.create({ planId: plan._id, name: body.name, description: body.description, adminOnly: body.adminOnly ?? false, createdBy: adminOf(res).name })
  publish(plan.id as string, { type: 'rooms' })
  res.status(201).json({ room: { id: room.id as string } })
})

adminChatRouter.get('/chat/suggested-rooms', (_req, res) => {
  res.json({ rooms: SUGGESTED_ROOMS })
})

/** Opens the suggested rooms that the plan does not have yet (by name). */
adminChatRouter.post('/chat/plans/:planId/rooms/suggested', async (req, res) => {
  const plan = await findPlan(req.params.planId, res)
  if (!plan) return
  const added: string[] = []
  for (const room of SUGGESTED_ROOMS) {
    if (await nameTaken(plan._id, room.name)) continue
    await ChatRoom.create({ planId: plan._id, ...room, createdBy: adminOf(res).name })
    added.push(room.name)
  }
  if (added.length) publish(plan.id as string, { type: 'rooms' })
  res.json({ added })
})

adminChatRouter.get('/chat/plans/:planId/successes', async (req, res) => {
  const plan = await findPlan(req.params.planId, res)
  if (!plan) return
  res.json(await successesOf(plan._id, typeof req.query.before === 'string' ? req.query.before : undefined))
})

/** The reports queue: messages that customers reported, newest report first. */
adminChatRouter.get('/chat/plans/:planId/reports', async (req, res) => {
  const plan = await findPlan(req.params.planId, res)
  if (!plan) return
  const messages = await ChatMessage.find({ planId: plan._id, 'reports.0': { $exists: true } }).sort({ 'reports.at': -1 }).limit(100)
  const rooms = new Map((await ChatRoom.find({ _id: { $in: messages.map((m) => m.roomId) } }).select('name')).map((r) => [r.id as string, r.name]))
  const views = await toMessageViews(messages)
  res.json({
    items: views.map((view, i) => ({
      message: view,
      roomName: rooms.get(view.roomId) ?? '',
      reports: messages[i]!.reports.map((r) => ({ name: r.name, reason: r.reason, at: r.at })),
    })),
  })
})

/** The team read the reports and keeps the message. */
adminChatRouter.post('/chat/messages/:id/reports/dismiss', async (req, res) => {
  const done = isValidObjectId(req.params.id) ? await ChatMessage.updateOne({ _id: req.params.id }, { $set: { reports: [] } }) : null
  if (!done?.matchedCount) {
    res.status(404).json({ error: 'ההודעה לא נמצאה' })
    return
  }
  res.json({ ok: true })
})

/** A post at the top of its room, or back in its place. */
adminChatRouter.post('/chat/messages/:id/pin', async (req, res) => {
  const body = parseBody(z.object({ on: z.boolean() }), req, res)
  if (!body) return
  const message = isValidObjectId(req.params.id) ? await ChatMessage.findByIdAndUpdate(req.params.id, { $set: { pinnedAt: body.on ? new Date() : null } }, { new: true }) : null
  const room = message ? await ChatRoom.findById(message.roomId) : null
  if (!message || !room) {
    res.status(404).json({ error: 'ההודעה לא נמצאה' })
    return
  }
  res.json({ message: await publishUpdate(room, message) })
})

/** What the plan's participants have in common, without names: the base of the AI idea. */
adminChatRouter.get('/chat/plans/:planId/picture', async (req, res) => {
  const plan = await findPlan(req.params.planId, res)
  if (!plan) return
  res.json({ picture: await planPicture(plan._id), ai: aiEnabled })
})

/** PDF task 64: the AI suggests a weekly discussion or challenge for the plan's main bottleneck. The team edits it. */
adminChatRouter.post('/chat/plans/:planId/idea', async (req, res) => {
  const body = parseBody(z.object({ kind: z.enum(['discussion', 'challenge']).default('discussion'), hint: z.string().trim().max(500).default('') }), req, res)
  if (!body) return
  const plan = await findPlan(req.params.planId, res)
  if (!plan) return
  if (!aiEnabled) {
    res.status(503).json({ error: 'הבינה המלאכותית לא מחוברת. אפשר לכתוב את הפוסט בעצמכם.' })
    return
  }
  try {
    res.json({ idea: await communityIdea(body.kind, await planPicture(plan._id), body.hint) })
  } catch (err) {
    if (!sendAiError(err, res)) throw err
  }
})

adminChatRouter.get('/chat/plans/:planId/stream', async (req, res) => {
  const plan = await findPlan(req.params.planId, res)
  if (!plan) return
  openStream(req, res, plan.id as string)
})

async function findRoom(roomId: string, res: Response) {
  const room = isValidObjectId(roomId) ? await ChatRoom.findById(roomId) : null
  if (!room) res.status(404).json({ error: 'החדר לא נמצא' })
  return room
}

adminChatRouter.patch('/chat/rooms/:roomId', async (req, res) => {
  const body = parseBody(roomInput, req, res)
  if (!body) return
  const room = await findRoom(req.params.roomId, res)
  if (!room) return
  if (await nameTaken(room.planId, body.name, room._id)) {
    res.status(409).json(NAME_TAKEN)
    return
  }
  room.set({ name: body.name, description: body.description, ...(body.adminOnly === undefined ? {} : { adminOnly: body.adminOnly }) })
  await room.save()
  publish(room.planId.toString(), { type: 'rooms' })
  res.json({ ok: true })
})

/** A room goes with all its messages and files. The general room stays. */
adminChatRouter.delete('/chat/rooms/:roomId', async (req, res) => {
  const room = await findRoom(req.params.roomId, res)
  if (!room) return
  if (room.isDefault) {
    res.status(409).json({ error: 'את החדר הכללי אי אפשר למחוק' })
    return
  }
  await deleteRooms([room])
  publish(room.planId.toString(), { type: 'rooms' })
  res.json({ ok: true })
})

addRoomRoutes(adminChatRouter, {
  actor: actorOf,
  room: (res, roomId) => findRoom(roomId, res),
  mayDelete: () => true,
})
