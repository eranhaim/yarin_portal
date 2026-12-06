import { randomUUID } from 'node:crypto'
import type { Response, Router } from 'express'
import { rateLimit } from 'express-rate-limit'
import { isValidObjectId, Types } from 'mongoose'
import { z } from 'zod'
import { parseBody } from '../http.ts'
import {
  ChatMessage,
  ChatRead,
  ChatRoom,
  deleteMessages,
  ensureGeneralRoom,
  toMessageViews,
  toRoomView,
  type ChatMessageDoc,
  type ChatRoomDoc,
} from '../models/Chat.ts'
import { deleteObject, headObject, signedUploadUrl, storageEnabled } from '../storage.ts'
import { safeFileName } from '../uploads.ts'
import { publish } from './hub.ts'

// The routes of one room, the same for customers ("/api/me/chat/...") and admins ("/api/admin/chat/...").
// Only the access differs: a customer reaches the rooms of their own plan, an admin reaches every room.

export type Actor = { kind: 'customer' | 'admin'; id: string; name: string }

export type ChatAccess = {
  actor: (res: Response) => Actor
  /** The room when this actor may use it. Otherwise it sends 404 and returns null. */
  room: (res: Response, roomId: string) => Promise<ChatRoomDoc | null>
  /** Customers delete their own messages; admins delete any message. */
  mayDelete: (actor: Actor, message: ChatMessageDoc) => boolean
}

/** A chat file can be a long video, but not a whole course. */
export const MAX_CHAT_FILE_BYTES = 500 * 1024 ** 2
export const MAX_CHAT_FILES = 6

const readerOf = (a: Actor) => `${a.kind === 'admin' ? 'a' : 'c'}:${a.id}`
const folderOf = (a: Actor) => `${a.kind === 'admin' ? 'a' : 'c'}-${a.id}`
const notMine = (a: Actor) => ({ $nor: [{ authorKind: a.kind, authorId: a.id }] })

/** The rooms of a plan, the general room first, with what this reader did not see yet (up to 100). */
export async function roomsOf(planId: Types.ObjectId, actor: Actor) {
  await ensureGeneralRoom(planId)
  const rooms = await ChatRoom.find({ planId }).sort({ isDefault: -1, createdAt: 1 })
  const reads = await ChatRead.find({ roomId: { $in: rooms.map((r) => r._id) }, reader: readerOf(actor) })
  const lastRead = new Map(reads.map((r) => [r.roomId.toString(), r.lastReadId]))
  return Promise.all(
    rooms.map(async (room) => {
      const after = lastRead.get(room.id as string)
      const unread = room.lastMessageAt
        ? await ChatMessage.countDocuments({ roomId: room._id, ...(after ? { _id: { $gt: after } } : {}), ...notMine(actor) }, { limit: 100 })
        : 0
      return toRoomView(room, unread)
    }),
  )
}

const objectId = z.string().refine((v) => isValidObjectId(v), 'מזהה לא תקין')

const pageQuery = z.object({
  before: objectId.optional(),
  after: objectId.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(40),
})

const uploadSchema = z.object({
  fileName: z.string().trim().min(1).max(255),
  contentType: z.string().trim().max(200).default('application/octet-stream'),
  size: z.number().int().positive().max(MAX_CHAT_FILE_BYTES, 'גודל קובץ מקסימלי בצ׳אט: 500MB'),
})

const dimension = z.number().int().positive().max(20_000).nullable().default(null)

const messageSchema = z
  .object({
    text: z.string().trim().max(4000, 'ההודעה ארוכה מדי (עד 4,000 תווים)').default(''),
    files: z
      .array(z.object({ key: z.string().min(1).max(500), fileName: z.string().trim().min(1).max(255), width: dimension, height: dimension }))
      .max(MAX_CHAT_FILES, `עד ${MAX_CHAT_FILES} קבצים בהודעה`)
      .default([]),
  })
  .refine((m) => m.text.length > 0 || m.files.length > 0, { message: 'כתבו הודעה או צרפו קובץ', path: ['text'] })

export function addRoomRoutes(router: Router, access: ChatAccess): void {
  // Enough for a real conversation, not for a flood.
  const limiter = rateLimit({
    windowMs: 60_000,
    limit: 40,
    keyGenerator: (_req, res) => readerOf(access.actor(res)),
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { error: 'יותר מדי הודעות בדקה. חכו רגע ונסו שוב.' },
  })

  /** The newest messages, or older ones (before), or the ones a screen missed (after). */
  router.get('/chat/rooms/:roomId/messages', async (req, res) => {
    const room = await access.room(res, req.params.roomId)
    if (!room) return
    const query = pageQuery.safeParse(req.query)
    if (!query.success) {
      res.status(400).json({ error: 'בקשה לא תקינה' })
      return
    }
    const { before, after, limit } = query.data
    let messages: ChatMessageDoc[]
    let hasMore = false
    if (after) {
      messages = await ChatMessage.find({ roomId: room._id, _id: { $gt: new Types.ObjectId(after) } }).sort({ _id: 1 }).limit(200)
    } else {
      const page = await ChatMessage.find({ roomId: room._id, ...(before ? { _id: { $lt: new Types.ObjectId(before) } } : {}) })
        .sort({ _id: -1 })
        .limit(limit + 1)
      hasMore = page.length > limit
      messages = page.slice(0, limit).reverse()
    }
    res.json({ messages: await toMessageViews(messages), hasMore })
  })

  /** The reader saw the room up to this message. */
  router.post('/chat/rooms/:roomId/read', async (req, res) => {
    const room = await access.room(res, req.params.roomId)
    if (!room) return
    const body = parseBody(z.object({ lastId: objectId }), req, res)
    if (!body) return
    await ChatRead.updateOne({ roomId: room._id, reader: readerOf(access.actor(res)) }, { $max: { lastReadId: new Types.ObjectId(body.lastId) } }, { upsert: true })
    res.json({ ok: true })
  })

  /** A file for the next message: the browser sends it straight to the bucket, then sends the message. */
  router.post('/chat/rooms/:roomId/uploads', limiter, async (req, res) => {
    if (!storageEnabled) {
      res.status(503).json({ error: 'אחסון הקבצים לא מוגדר' })
      return
    }
    const room = await access.room(res, String(req.params.roomId))
    if (!room) return
    const body = parseBody(uploadSchema, req, res)
    if (!body) return
    const key = `chat/${room.id}/${folderOf(access.actor(res))}/${randomUUID()}-${safeFileName(body.fileName)}`
    res.status(201).json({ key, upload: { url: await signedUploadUrl(key, body.contentType), method: 'PUT', headers: { 'Content-Type': body.contentType } } })
  })

  /** A file that was removed before the message went out. */
  router.post('/chat/uploads/discard', async (req, res) => {
    const body = parseBody(z.object({ key: z.string().min(1).max(500) }), req, res)
    if (!body) return
    const own = new RegExp(`^chat/[a-f0-9]{24}/${folderOf(access.actor(res))}/`).test(body.key)
    if (own && storageEnabled && !(await ChatMessage.exists({ 'files.key': body.key }))) {
      await deleteObject(body.key).catch((err) => console.warn('Could not delete a chat upload', err))
    }
    res.json({ ok: true })
  })

  router.post('/chat/rooms/:roomId/messages', limiter, async (req, res) => {
    const room = await access.room(res, String(req.params.roomId))
    if (!room) return
    const body = parseBody(messageSchema, req, res)
    if (!body) return
    const actor = access.actor(res)

    const prefix = `chat/${room.id}/${folderOf(actor)}/`
    const files = []
    for (const f of body.files) {
      // Only files this author uploaded to this room, and each file in one message only.
      const head = f.key.startsWith(prefix) ? await headObject(f.key) : null
      if (!head || (await ChatMessage.exists({ 'files.key': f.key }))) {
        res.status(409).json({ error: `הקובץ "${f.fileName}" לא הגיע לאחסון. צרפו אותו שוב.` })
        return
      }
      files.push({ key: f.key, fileName: f.fileName, contentType: head.contentType ?? 'application/octet-stream', size: head.size, width: f.width, height: f.height })
    }

    const message = await ChatMessage.create({
      roomId: room._id,
      planId: room.planId,
      authorKind: actor.kind,
      authorId: actor.id,
      authorName: actor.name,
      text: body.text,
      files,
    })
    room.lastMessageAt = message.createdAt
    await room.save()
    // The author saw their own message.
    await ChatRead.updateOne({ roomId: room._id, reader: readerOf(actor) }, { $max: { lastReadId: message._id } }, { upsert: true })

    const [view] = await toMessageViews([message])
    publish(room.planId.toString(), { type: 'message', roomId: room.id as string, message: view! })
    res.status(201).json({ message: view })
  })

  router.delete('/chat/messages/:id', async (req, res) => {
    const message = isValidObjectId(req.params.id) ? await ChatMessage.findById(req.params.id) : null
    const room = message ? await access.room(res, message.roomId.toString()) : null
    if (!message || !room) {
      if (!res.headersSent) res.status(404).json({ error: 'ההודעה לא נמצאה' })
      return
    }
    if (!access.mayDelete(access.actor(res), message)) {
      res.status(403).json({ error: 'אפשר למחוק רק הודעות שלכם' })
      return
    }
    await deleteMessages([message])
    publish(room.planId.toString(), { type: 'delete', roomId: room.id as string, id: message.id as string })
    res.json({ ok: true })
  })
}
