import type { Request, Response } from 'express'
import type { MessageView } from '../models/Chat.ts'

// Live updates for the community: every open screen of a plan's community keeps one event stream (SSE).
// The stream is only a doorbell with the new message; the messages themselves always come from the REST routes,
// so a screen that missed events (a lost connection, a new deploy) loads what it missed when the stream opens again.
// One API process, so the listeners live in memory.

export type ChatEvent =
  | { type: 'message'; roomId: string; message: MessageView }
  | { type: 'delete'; roomId: string; id: string }
  // A message changed: a cheer, a join, a pin.
  | { type: 'update'; roomId: string; message: MessageView }
  // A room was added, renamed or deleted: load the list of rooms again.
  | { type: 'rooms' }

type Listener = (event: ChatEvent) => void

const listeners = new Map<string, Set<Listener>>()

export function publish(planId: string, event: ChatEvent): void {
  for (const listener of listeners.get(planId) ?? []) listener(event)
}

/** Proxies close quiet connections, so a comment line goes out now and then. */
const HEARTBEAT_MS = 25_000

/** Holds the response open as an event stream of one plan's community. */
export function openStream(req: Request, res: Response, planId: string): void {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    // no-transform: the web container's Caddy does not compress (and so hold back) the stream.
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  })
  // After a lost connection the browser tries again in 3 seconds.
  res.write('retry: 3000\n\n')

  const listener: Listener = (event) => res.write(`data: ${JSON.stringify(event)}\n\n`)
  let set = listeners.get(planId)
  if (!set) listeners.set(planId, (set = new Set()))
  set.add(listener)
  const heartbeat = setInterval(() => res.write(': ping\n\n'), HEARTBEAT_MS)

  req.on('close', () => {
    clearInterval(heartbeat)
    set.delete(listener)
    if (set.size === 0 && listeners.get(planId) === set) listeners.delete(planId)
  })
}
