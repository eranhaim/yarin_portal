import { useSyncExternalStore } from 'react'
import { api, onWrite } from './api'

/**
 * The customer's fields that a team member (Yarin, Oran) changed in "enter as the customer" mode, and the team's
 * notes on fields. A change shows a badge "נערך ע״י …" until the customer changes the field; a note shows in a bubble
 * with the writer's photo until the team removes it. Keys: ws:<taskId>:<fieldId>, diag:<field>,
 * content:<id>:<field>, crm:<id>:<field>.
 */
export type TeamNote = { text: string; by: string; at: string | null; avatarUrl: string | null }
export type TeamEdit = { by: string; at: string; edited: boolean; note: TeamNote | null }

let edits: Record<string, TeamEdit> = {}
let loaded = false
let timer: ReturnType<typeof setTimeout> | null = null
// A team member who entered as the customer: the badges also let them write notes.
let teamMode = false
const listeners = new Set<() => void>()
const tell = () => {
  for (const listener of listeners) listener()
}

async function load(): Promise<void> {
  try {
    const res = await api<{ edits: Record<string, TeamEdit> }>('/me/team-edits')
    edits = res.edits ?? {}
    tell()
  } catch {
    // No badges is better than an error on the screen.
  }
}

// A change is sent and then answered: read the marks again a moment after the answer.
onWrite((path) => {
  if (!loaded || !path.startsWith('/me/') || path === '/me/team-notes') return
  if (timer) clearTimeout(timer)
  timer = setTimeout(() => void load(), 700)
})

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  if (!loaded) {
    loaded = true
    void load()
  }
  return () => listeners.delete(listener)
}

const snapshot = () => edits
const modeSnapshot = () => teamMode

/** The layout says whether a team member entered as the customer. */
export function setTeamMode(on: boolean): void {
  if (teamMode === on) return
  teamMode = on
  tell()
}

export function useTeamMode(): boolean {
  return useSyncExternalStore(subscribe, modeSnapshot)
}

/** Writes (or, with an empty text, removes) the team's note on one field. */
export async function saveTeamNote(key: string, note: string): Promise<void> {
  const res = await api<{ edits: Record<string, TeamEdit> }>('/me/team-notes', { method: 'PUT', body: { key, note } })
  edits = res.edits ?? {}
  tell()
}

/** The team's mark on this field, or null. */
export function useTeamEdit(key: string): TeamEdit | null {
  return useSyncExternalStore(subscribe, snapshot)[key] ?? null
}

/** The marks whose keys start with this prefix (a whole card: content:<id>:). */
export function useTeamEdits(prefix: string): TeamEdit[] {
  const all = useSyncExternalStore(subscribe, snapshot)
  return Object.entries(all)
    .filter(([key]) => key.startsWith(prefix))
    .map(([, edit]) => edit)
}
