import type { Types } from 'mongoose'

// The moment the avatar of a customer is approved (Yarin's list of 12/10, item 9: "once the avatar is done and
// approved, make the first bank of ideas"). Other parts of the server listen here; this file knows nothing about them.
//
// It fires when Yarin or Oran approve the work of a lesson whose document slot is "avatar" (by: 'team'), and when
// the AI examiner passes it (by: 'examiner'). A lesson can be approved more than once (a new version, or the team
// after the examiner), so a listener that must run once keeps its own mark.

export type AvatarApproved = { customerId: Types.ObjectId; planId: Types.ObjectId; taskId: string; by: 'team' | 'examiner' }
type Listener = (event: AvatarApproved) => void | Promise<void>

const listeners = new Set<Listener>()

/** Registers a listener (at start-up). Returns a function that removes it. */
export function onAvatarApproved(listener: Listener): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** Tells the listeners. A listener that fails never breaks the approval itself. */
export function avatarApproved(event: AvatarApproved): void {
  for (const listener of listeners) {
    void Promise.resolve()
      .then(() => listener(event))
      .catch((err: unknown) => console.warn('An avatar-approved listener failed:', err))
  }
}
