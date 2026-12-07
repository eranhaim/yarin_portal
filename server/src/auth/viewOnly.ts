import { AsyncLocalStorage } from 'node:async_hooks'
import mongoose from 'mongoose'

// "View as the customer" (PDF task 31) must not change anything. The requests of a view session run in this
// context, and in it every database write fails, also a write that a read route makes on the side (points for
// a visit, a referral code). The routes skip those writes on purpose; this is the safety net under them.

const context = new AsyncLocalStorage<true>()

export const isViewOnly = (): boolean => context.getStore() === true

export function runViewOnly<T>(fn: () => T): T {
  return context.run(true, fn)
}

export const VIEW_ONLY_MESSAGE = 'זו תצוגה כלקוח: אפשר רק לצפות, ושום שינוי לא נשמר.'

export class ViewOnlyError extends Error {
  constructor() {
    super(VIEW_ONLY_MESSAGE)
    this.name = 'ViewOnlyError'
  }
}

// Every write of the MongoDB driver that Mongoose uses (save, create, update, delete, bulk writes and indexes).
const WRITES = [
  'insertOne',
  'insertMany',
  'updateOne',
  'updateMany',
  'replaceOne',
  'deleteOne',
  'deleteMany',
  'findOneAndUpdate',
  'findOneAndReplace',
  'findOneAndDelete',
  'bulkWrite',
  'drop',
  'rename',
  'createIndex',
  'createIndexes',
  'dropIndex',
  'dropIndexes',
] as const

type Method = (this: unknown, ...args: unknown[]) => unknown
const proto = mongoose.mongo.Collection.prototype as unknown as Record<string, Method | undefined>
for (const name of WRITES) {
  const original = proto[name]
  if (typeof original !== 'function') continue
  proto[name] = function (this: unknown, ...args: unknown[]) {
    if (isViewOnly()) return Promise.reject(new ViewOnlyError())
    return original.apply(this, args)
  }
}
