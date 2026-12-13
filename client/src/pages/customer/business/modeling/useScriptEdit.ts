import { useCallback, useEffect, useRef, useState } from 'react'
import type { Modeling, ModelingMode } from '../../../../lib/modeling'

// The customer's own script, as they edit it. It saves by itself a moment after the last key, and the text on the
// screen is never replaced by an answer from the server: only the customer's own actions change it.

export type ScriptFields = { title: string; hook: string; body: string; cta: string; points: string; mode: ModelingMode }
export type SaveState = 'idle' | 'dirty' | 'saving' | 'saved' | 'error'
export type ScriptEdit = ReturnType<typeof useScriptEdit>

const fieldsOf = (m: Modeling): ScriptFields => ({
  title: m.script?.title ?? '',
  hook: m.script?.hook ?? '',
  body: m.script?.body ?? '',
  cta: m.script?.cta ?? '',
  points: m.script?.points ?? '',
  mode: m.script?.mode ?? 'verbatim',
})

export function useScriptEdit(m: Modeling, patch: (body: Record<string, unknown>) => Promise<Modeling>) {
  const [edit, setEdit] = useState<ScriptFields>(() => fieldsOf(m))
  const [state, setState] = useState<SaveState>('idle')
  const pending = useRef<Partial<ScriptFields>>({})
  const timer = useRef(0)
  const save = useRef(patch)
  useEffect(() => {
    save.current = patch
  }, [patch])

  /** Saves what is waiting, now. Resolves to false when the save failed (the text stays on the screen). */
  const flush = useCallback(async (): Promise<boolean> => {
    window.clearTimeout(timer.current)
    const body = pending.current
    if (Object.keys(body).length === 0) return true
    pending.current = {}
    setState('saving')
    try {
      await save.current(body)
      setState(Object.keys(pending.current).length > 0 ? 'dirty' : 'saved')
      return true
    } catch {
      // What failed waits for the next save (newer keys win).
      pending.current = { ...body, ...pending.current }
      setState('error')
      return false
    }
  }, [])

  const change = useCallback(
    <K extends keyof ScriptFields>(field: K, value: ScriptFields[K]) => {
      setEdit((old) => ({ ...old, [field]: value }))
      pending.current = { ...pending.current, [field]: value }
      setState('dirty')
      window.clearTimeout(timer.current)
      timer.current = window.setTimeout(() => void flush(), 900)
    },
    [flush],
  )

  /** Several fields at once, saved now (an alternative that the customer approved). */
  const apply = useCallback(
    (fields: Partial<ScriptFields>) => {
      setEdit((old) => ({ ...old, ...fields }))
      pending.current = { ...pending.current, ...fields }
      return flush()
    },
    [flush],
  )

  // Leaving the page saves what is still waiting.
  useEffect(() => () => void flush(), [flush])

  return { edit, state, change, apply, flush }
}
