// Who a task waits for (Yarin, 15 Dec): the customer's own tasks apart from the tasks that wait for us (Yarin, Oran
// or the examiner). A task waits for us when it was handed in and nobody checked it yet.
//
// Local helper: the review work of wave 2 (game/verdict.ts) is to add a `waitingOnTeam` of its own for the points of a
// checked work. Until it is merged, the lesson's flow decides here: a work that waits for Yarin and Oran's check, or a
// new version that the examiner did not read yet.

export type WaitingOn = 'customer' | 'team'

/** A lesson's work waits for us: Yarin and Oran check it, or a new version waits for the examiner. */
export function lessonWaitsOnTeam(flow: { check: string; fresh?: boolean }): boolean {
  return flow.check === 'waiting' || (Boolean(flow.fresh) && flow.check === 'none')
}

/** A personal task waits for us: it was handed in, and the hand-in waits for an approval. */
export function followWaitsOnTeam(task: { status: string }): boolean {
  return task.status === 'submitted'
}

export const waitingOf = (state: string): WaitingOn => (state === 'waiting' ? 'team' : 'customer')
