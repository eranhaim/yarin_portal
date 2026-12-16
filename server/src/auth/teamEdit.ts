import { AsyncLocalStorage } from 'node:async_hooks'
import type { Types } from 'mongoose'
import { TeamEdit } from '../models/TeamEdit.ts'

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
            update: { $set: { adminId: editor.adminId, by: editor.adminName, at } },
            upsert: true,
          },
        })),
      )
    } else {
      await TeamEdit.deleteMany({ customerId, key: { $in: keys } })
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

/** The customer's marks, for the screens: key → who and when. */
export async function editsOf(customerId: Types.ObjectId | string): Promise<Record<string, { by: string; at: Date }>> {
  const marks = await TeamEdit.find({ customerId }).select('key by at').lean()
  return Object.fromEntries(marks.map((m) => [m.key, { by: m.by ?? '', at: m.at ?? new Date() }]))
}
