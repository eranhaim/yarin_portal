import { useEffect, useSyncExternalStore } from 'react'
import { api, errorMessage } from './api'
import { ideaKey } from './studio'
import type { FitKey } from './types'

// The ideas that the system prepared from the customer's own material (Yarin, item 7). One shared store for the
// content page, the new card and "אין לי רעיון": the first one that shows asks the server (which starts a run when
// one is due), and while a run is on, the store asks again every few seconds.

export type SuggestionKind = 'avatar' | 'me' | 'offer'
export type Suggestion = { key: string; title: string; why: string; fit: Record<FitKey, string>; source: { kind: SuggestionKind; label: string; text: string } }
export type Suggestions = {
  ideas: Suggestion[]
  working: boolean
  error: string
  can: 'yes' | 'off' | 'private' | 'empty'
  lesson: { taskId: string; chapterId: string; title: string } | null
  at: string | null
}
type State = { data: Suggestions | null; error: string; asking: boolean }

const POLL = 5000
/** A run takes about half a minute; after this the store stops asking. */
const POLL_FOR = 3 * 60_000

let state: State = { data: null, error: '', asking: false }
/** When the store last asked with `auto` (a new visit to the page asks again, so new material brings new ideas). */
let askedAt = 0
const ASK_AGAIN = 60_000
let pollTimer: number | null = null
let pollUntil = 0
const listeners = new Set<() => void>()

function put(next: Partial<State>) {
  state = { ...state, ...next }
  listeners.forEach((l) => l())
}

function poll() {
  if (pollTimer !== null || !state.data?.working) return
  pollTimer = window.setTimeout(() => {
    pollTimer = null
    if (Date.now() > pollUntil) return
    void fetchSuggestions(false)
  }, POLL)
}

async function fetchSuggestions(auto: boolean) {
  try {
    const data = await api<Suggestions>(`/me/content/suggestions${auto ? '?auto=1' : ''}`)
    put({ data, error: '' })
    poll()
  } catch (err) {
    put({ error: errorMessage(err) })
  }
}

/** The ready ideas: the first use loads them (and lets the server start a run when one is due). */
export function useSuggestions(): State {
  const snap = useSyncExternalStore(
    (cb) => {
      listeners.add(cb)
      return () => listeners.delete(cb)
    },
    () => state,
  )
  useEffect(() => {
    if (Date.now() - askedAt < ASK_AGAIN) return
    askedAt = Date.now()
    pollUntil = Date.now() + POLL_FOR
    void fetchSuggestions(true)
  }, [])
  return snap
}

/** "עוד רעיונות": a new run now. */
export async function moreSuggestions(): Promise<void> {
  put({ asking: true, error: '' })
  try {
    const data = await api<Suggestions>('/me/content/suggestions/more', { method: 'POST' })
    pollUntil = Date.now() + POLL_FOR
    put({ data })
    poll()
  } catch (err) {
    put({ error: errorMessage(err) })
  } finally {
    put({ asking: false })
  }
}

/** The ideas leave the list at once (they went into the bank, or the customer said "not for me"). */
export function dropSuggestions(keys: string[]) {
  if (!state.data) return
  const gone = new Set(keys)
  put({ data: { ...state.data, ideas: state.data.ideas.filter((i) => !gone.has(i.key)) } })
}

/** "לא מתאים": the idea goes away and does not come back. */
export async function dismissSuggestion(idea: Suggestion): Promise<void> {
  dropSuggestions([idea.key])
  await api('/me/content/suggestions/dismiss', { method: 'POST', body: { key: idea.key } }).catch(() => {})
}

/** A ready idea went into the bank as `title`. Written differently, the server would offer it again: it is dismissed. */
export function usedSuggestion(idea: Suggestion, title: string) {
  if (ideaKey(title) === idea.key) dropSuggestions([idea.key])
  else void dismissSuggestion(idea)
}

/** What a ready idea brings to the card or the bank: its source, and the AI's answers to the three questions. */
export const suggestionFields = (idea: Suggestion) => ({
  title: idea.title,
  source: { kind: 'ai' as const, label: `${idea.source.label}: ${idea.source.text}`.slice(0, 200) },
  fit: { trust: Boolean(idea.fit.trust), connect: Boolean(idea.fit.connect), share: Boolean(idea.fit.share) },
  notes: idea.why ? `למה זה יכול לעבוד: ${idea.why}`.slice(0, 2000) : '',
})
