import { useSyncExternalStore } from 'react'
import { api, onWrite } from './api'

/**
 * The customer's fields that a team member (Yarin, Oran) changed in "edit as the customer" mode. Each one shows a
 * badge "נערך ע״י …" until the customer changes it. Keys: ws:<taskId>:<fieldId>, diag:<field>,
 * content:<id>:<field>, crm:<id>:<field>.
 */
export type TeamEdit = { by: string; at: string }

let edits: Record<string, TeamEdit> = {}
let loaded = false
let timer: ReturnType<typeof setTimeout> | null = null
const listeners = new Set<() => void>()

async function load(): Promise<void> {
  try {
    const res = await api<{ edits: Record<string, TeamEdit> }>('/me/team-edits')
    edits = res.edits ?? {}
    for (const listener of listeners) listener()
  } catch {
    // No badges is better than an error on the screen.
  }
}

// A change is sent and then answered: read the marks again a moment after the answer.
onWrite((path) => {
  if (!loaded || !path.startsWith('/me/')) return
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
