import { Router } from 'express'
import { isValidObjectId } from 'mongoose'
import { openStream } from '../../chat/hub.ts'
import { addRoomRoutes, roomsOf, successesOf, type Actor } from '../../chat/routes.ts'
import { ChatRoom } from '../../models/Chat.ts'
import { customerOf } from './shared.ts'

// The community of the customer's plan ("/api/me/chat/..."): the rooms, the messages and a live event stream.

export const chatRouter = Router()

const actorOf = (res: Parameters<typeof customerOf>[0]): Actor => {
  const customer = customerOf(res)
  return { kind: 'customer', id: customer.id as string, name: customer.name }
}

const NO_PLAN = { error: 'הקהילה נפתחת כשמשויכים לתוכנית', code: 'no-plan' }

chatRouter.get('/chat/rooms', async (_req, res) => {
  const customer = customerOf(res)
  if (!customer.planId) {
    res.status(409).json(NO_PLAN)
    return
  }
  res.json({ rooms: await roomsOf(customer.planId, actorOf(res)) })
})

/** For the badge in the menu: messages in all rooms that the customer did not see yet. */
chatRouter.get('/chat/unread', async (_req, res) => {
  const customer = customerOf(res)
  if (!customer.planId) {
    res.json({ unread: 0 })
    return
  }
  const rooms = await roomsOf(customer.planId, actorOf(res))
  res.json({ unread: rooms.reduce((sum, r) => sum + r.unread, 0) })
})

/** The success wall of the plan (PDF task 24). */
chatRouter.get('/chat/successes', async (req, res) => {
  const customer = customerOf(res)
  if (!customer.planId) {
    res.status(409).json(NO_PLAN)
    return
  }
  res.json(await successesOf(customer.planId, typeof req.query.before === 'string' ? req.query.before : undefined))
})

chatRouter.get('/chat/stream', (req, res) => {
  const customer = customerOf(res)
  if (!customer.planId) {
    res.status(409).json(NO_PLAN)
    return
  }
  openStream(req, res, customer.planId.toString())
})

addRoomRoutes(chatRouter, {
  actor: actorOf,
  async room(res, roomId) {
    const planId = customerOf(res).planId
    const room = planId && isValidObjectId(roomId) ? await ChatRoom.findOne({ _id: roomId, planId }) : null
    if (!room) res.status(404).json({ error: 'החדר לא נמצא' })
    return room
  },
  mayDelete: (actor, message) => message.authorKind === 'customer' && message.authorId === actor.id,
})
