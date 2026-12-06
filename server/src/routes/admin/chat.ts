import { Router, type Response } from 'express'
import { isValidObjectId, Types } from 'mongoose'
import { z } from 'zod'
import { adminOf } from '../../auth/admin.ts'
import { openStream, publish } from '../../chat/hub.ts'
import { addRoomRoutes, roomsOf, type Actor } from '../../chat/routes.ts'
import { parseBody } from '../../http.ts'
import { ChatMessage, ChatRead, ChatRoom, deleteRooms } from '../../models/Chat.ts'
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
})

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
  const room = await ChatRoom.create({ planId: plan._id, ...body, createdBy: adminOf(res).name })
  publish(plan.id as string, { type: 'rooms' })
  res.status(201).json({ room: { id: room.id as string } })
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
  room.set(body)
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
