import { AsyncLocalStorage } from 'node:async_hooks'
import { isValidObjectId, type Types } from 'mongoose'
import { Admin } from '../models/Admin.ts'
import { Customer } from '../models/Customer.ts'
import { TeamEdit } from '../models/TeamEdit.ts'
import { signedUrl } from '../storage.ts'

// "Edit as the customer" (Yarin, 16 Dec): an admin works in the customer's own screens and may change everything.
// The requests of such a session run in this context. The routes that save a customer's fields call `markEdits`
// with the keys of the fields that really changed: in a team session the keys get a mark (the badge "נערך ע״י ...");
// in the customer's own session the marks of those keys go away, because the text is the customer's again.

export type TeamEditor = { adminId: string; adminName: string; customerId: string }

const context = new AsyncLocalStorage<TeamEditor>()

/** The admin who edits as the customer in this request, or null (the customer's own request). */
export const teamEditor = (): TeamEditor | null => context.getStore() ?? null

export function runTeamEdit<T>(editor: TeamEditor, fn: () => T): T {
  return context.run(editor, fn)
}

/** An empty value: nothing written, so "" and [] and a missing key are the same. */
function isEmpty(value: unknown): boolean {
  if (value === undefined || value === null) return true
  if (typeof value === 'string') return value.trim() === ''
  if (Array.isArray(value)) return value.every(isEmpty)
  return false
}

const same = (a: unknown, b: unknown): boolean => (isEmpty(a) && isEmpty(b)) || JSON.stringify(a) === JSON.stringify(b)

/** The keys of `after` whose value is not the one in `before` (only the keys `after` holds: a partial save). */
export function changedKeys(before: Record<string, unknown> | null | undefined, after: Record<string, unknown>): string[] {
  const old = before ?? {}
  return Object.keys(after).filter((key) => !same(old[key], after[key]))
}

/**
 * The fields with these keys changed. In a team session: mark them with the admin's name. In the customer's own
 * session: their marks go away. Never fails the save that called it.
 */
export async function markEdits(customerId: Types.ObjectId | string, keys: string[]): Promise<void> {
  if (keys.length === 0) return
  const editor = teamEditor()
  try {
    if (editor) {
      const at = new Date()
      await TeamEdit.bulkWrite(
        keys.map((key) => ({
          updateOne: {
            filter: { customerId, key },
            update: { $set: { adminId: editor.adminId, by: editor.adminName, at, edited: true } },
            upsert: true,
          },
        })),
      )
    } else {
      // The field is the customer's again; a note on it stays (only the team removes a note).
      await TeamEdit.deleteMany({ customerId, key: { $in: keys }, $or: [{ note: '' }, { note: null }, { note: { $exists: false } }] })
      await TeamEdit.updateMany({ customerId, key: { $in: keys } }, { $set: { edited: false } })
    }
  } catch (err) {
    console.error('team edit marks:', err instanceof Error ? err.message : err)
  }
}

/** Marks with a key prefix (a whole item): when the item is deleted, its marks go too. */
export async function dropEdits(customerId: Types.ObjectId | string, prefix: string): Promise<void> {
  const escaped = prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  await TeamEdit.deleteMany({ customerId, key: { $regex: `^${escaped}` } }).catch(() => undefined)
}

/** A key of one field: ws:<taskId>:<fieldId>, diag:<field>, content:<id>:<field>, crm:<id>:<field>. */
export const NOTE_KEY = /^(ws|diag|content|crm):[\w.:-]{1,190}$/

/** The team's note on one field (Yarin, 16 Dec). An empty text removes the note. */
export async function setNote(customerId: Types.ObjectId | string, key: string, text: string, editor: TeamEditor): Promise<void> {
  const note = text.trim()
  if (note) {
    await TeamEdit.updateOne(
      { customerId, key },
      {
        $set: { note, noteAdminId: editor.adminId, noteBy: editor.adminName, noteAt: new Date() },
        $setOnInsert: { edited: false, adminId: editor.adminId, by: editor.adminName, at: new Date() },
      },
      { upsert: true },
    )
    return
  }
  await TeamEdit.updateOne({ customerId, key }, { $set: { note: '', noteBy: '', noteAt: null, noteAdminId: null } })
  await TeamEdit.deleteOne({ customerId, key, edited: false })
}

export type TeamMark = {
  by: string
  at: Date
  /** The team changed the field ("נערך ע״י"). false: there is only a note. */
  edited: boolean
  note: { text: string; by: string; at: Date | null; avatarUrl: string | null } | null
}

/** The customer's marks, for the screens: key → who changed it and when, and the team's note with the writer's photo. */
export async function editsOf(customerId: Types.ObjectId | string): Promise<Record<string, TeamMark>> {
  const marks = await TeamEdit.find({ customerId }).lean()
  const writers = [...new Set(marks.filter((m) => m.note && isValidObjectId(m.noteAdminId)).map((m) => m.noteAdminId as string))]
  const photos = new Map<string, string | null>()
  if (writers.length > 0) {
    // Admins have no photo of their own: the profile picture of the customer account with the same email is theirs.
    const admins = await Admin.find({ _id: { $in: writers } }).select('email').lean()
    const people = await Customer.find({ email: { $in: admins.map((a) => a.email) }, avatarKey: { $ne: null } }).select('email avatarKey').lean()
    for (const admin of admins) {
      const key = people.find((c) => c.email === admin.email)?.avatarKey
      photos.set(String(admin._id), key ? await signedUrl(key).catch(() => null) : null)
    }
  }
  return Object.fromEntries(
    marks.map((m) => [
      m.key,
      {
        by: m.by ?? '',
        at: m.at ?? new Date(),
        edited: m.edited !== false,
        note: m.note ? { text: m.note, by: m.noteBy ?? '', at: m.noteAt ?? null, avatarUrl: photos.get(m.noteAdminId ?? '') ?? null } : null,
      },
    ]),
  )
}
