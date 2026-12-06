import { model, Schema, type HydratedDocument, type InferSchemaType, type Types } from 'mongoose'
import { deleteObjects, signedUrl } from '../storage.ts'
import { Customer } from './Customer.ts'

// The course community: chat rooms per plan. Every plan has a "general" room (made when somebody first opens the
// community); the admins open more rooms. Customers of the plan and the admins write in them, with files.
// The files are in the storage bucket under chat/<roomId>/<author>/.

const roomSchema = new Schema(
  {
    planId: { type: Schema.Types.ObjectId, ref: 'Plan', required: true, index: true },
    name: { type: String, required: true, trim: true, maxlength: 40 },
    description: { type: String, trim: true, default: '', maxlength: 200 },
    // The general room of the plan: one per plan, and it cannot be deleted.
    isDefault: { type: Boolean, default: false },
    createdBy: { type: String, default: '', maxlength: 120 },
    lastMessageAt: { type: Date, default: null },
  },
  { timestamps: true },
)
roomSchema.index({ planId: 1 }, { unique: true, partialFilterExpression: { isDefault: true }, name: 'one_general_room' })

const fileSchema = new Schema(
  {
    key: { type: String, required: true },
    fileName: { type: String, required: true, maxlength: 255 },
    contentType: { type: String, required: true, maxlength: 200 },
    size: { type: Number, required: true },
    // Pictures and videos: the size on screen is known before they load, so the conversation does not jump.
    width: { type: Number, default: null },
    height: { type: Number, default: null },
  },
  { _id: false },
)

const messageSchema = new Schema(
  {
    roomId: { type: Schema.Types.ObjectId, ref: 'ChatRoom', required: true },
    planId: { type: Schema.Types.ObjectId, ref: 'Plan', required: true },
    authorKind: { type: String, enum: ['customer', 'admin'], required: true },
    authorId: { type: String, required: true },
    // The name when the message was written (a deleted admin still has a name).
    authorName: { type: String, required: true, maxlength: 120 },
    text: { type: String, default: '', maxlength: 4000 },
    files: { type: [fileSchema], default: [] },
  },
  { timestamps: true },
)
messageSchema.index({ roomId: 1, _id: -1 })
messageSchema.index({ authorKind: 1, authorId: 1 })
messageSchema.index({ 'files.key': 1 }, { sparse: true })

// The last message each reader saw in a room ("c:<customerId>" or "a:<adminId>").
const readSchema = new Schema({
  roomId: { type: Schema.Types.ObjectId, required: true },
  reader: { type: String, required: true },
  lastReadId: { type: Schema.Types.ObjectId, required: true },
})
readSchema.index({ roomId: 1, reader: 1 }, { unique: true })

export type ChatRoomDoc = HydratedDocument<InferSchemaType<typeof roomSchema>>
export type ChatMessageDoc = HydratedDocument<InferSchemaType<typeof messageSchema>>

export const ChatRoom = model('ChatRoom', roomSchema)
export const ChatMessage = model('ChatMessage', messageSchema)
export const ChatRead = model('ChatRead', readSchema)

export const GENERAL_ROOM = { name: 'כללי', description: 'המקום של כל מי שבתוכנית: שאלות, רעיונות, הצלחות ומה שעל הלב.' }

/** Makes the general room of a plan if it is not there yet (safe when two requests come at the same time). */
export async function ensureGeneralRoom(planId: Types.ObjectId): Promise<void> {
  if (await ChatRoom.exists({ planId, isDefault: true })) return
  try {
    await ChatRoom.updateOne({ planId, isDefault: true }, { $setOnInsert: { ...GENERAL_ROOM, createdBy: '' } }, { upsert: true })
  } catch (err) {
    if ((err as { code?: number }).code !== 11000) throw err
  }
}

export function toRoomView(room: ChatRoomDoc, unread: number) {
  return {
    id: room.id as string,
    name: room.name,
    description: room.description,
    isDefault: room.isDefault,
    lastMessageAt: room.lastMessageAt,
    unread,
  }
}

export type RoomView = ReturnType<typeof toRoomView>

/**
 * Messages as everybody sees them (the same view goes to every open screen, so it has nothing about the viewer).
 * Customers show their current name and picture; admins show the name they wrote under.
 */
export async function toMessageViews(messages: ChatMessageDoc[]) {
  const customerIds = [...new Set(messages.filter((m) => m.authorKind === 'customer').map((m) => m.authorId))]
  const customers = customerIds.length ? await Customer.find({ _id: { $in: customerIds } }).select('name avatarKey') : []
  const people = new Map(
    await Promise.all(
      customers.map(async (c) => [c.id as string, { name: c.name, avatarUrl: c.avatarKey ? await signedUrl(c.avatarKey).catch(() => null) : null }] as const),
    ),
  )
  return Promise.all(
    messages.map(async (m) => {
      const person = m.authorKind === 'customer' ? people.get(m.authorId) : undefined
      return {
        id: m.id as string,
        roomId: m.roomId.toString(),
        author: { kind: m.authorKind, id: m.authorId, name: person?.name ?? m.authorName, avatarUrl: person?.avatarUrl ?? null },
        text: m.text,
        files: await Promise.all(
          m.files.map(async (f) => ({
            fileName: f.fileName,
            contentType: f.contentType,
            size: f.size,
            width: f.width ?? null,
            height: f.height ?? null,
            url: await signedUrl(f.key).catch(() => null),
            downloadUrl: await signedUrl(f.key, { downloadName: f.fileName }).catch(() => null),
          })),
        ),
        createdAt: m.createdAt,
      }
    }),
  )
}

export type MessageView = Awaited<ReturnType<typeof toMessageViews>>[number]

/** Deletes messages and their files. */
export async function deleteMessages(messages: ChatMessageDoc[]): Promise<void> {
  if (messages.length === 0) return
  const keys = messages.flatMap((m) => m.files.map((f) => f.key))
  if (keys.length) await deleteObjects(keys)
  await ChatMessage.deleteMany({ _id: { $in: messages.map((m) => m._id) } })
}

/** A room goes with its messages, files and read marks. */
export async function deleteRooms(rooms: ChatRoomDoc[]): Promise<void> {
  const ids = rooms.map((r) => r._id)
  if (ids.length === 0) return
  await deleteMessages(await ChatMessage.find({ roomId: { $in: ids } }))
  await ChatRead.deleteMany({ roomId: { $in: ids } })
  await ChatRoom.deleteMany({ _id: { $in: ids } })
}

/** A deleted customer's messages and read marks go with them. */
export async function deleteChatOfCustomer(customerId: string): Promise<void> {
  await deleteMessages(await ChatMessage.find({ authorKind: 'customer', authorId: customerId }))
  await ChatRead.deleteMany({ reader: `c:${customerId}` })
}
