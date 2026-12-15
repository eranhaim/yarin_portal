import { useCallback, useEffect, useState } from 'react'
import { api, errorMessage } from '../../lib/api'
import type { Today } from '../../lib/tasks'

/** Loads today's plan, and again when the customer comes back to the tab after doing a task. */
export function useToday() {
  const [data, setData] = useState<Today | null>(null)
  const [error, setError] = useState('')
  const load = useCallback(
    (more = false) =>
      api<Today>(more ? '/me/today/more' : '/me/today', more ? { method: 'POST' } : {})
        .then((res) => {
          setData(res)
          setError('')
        })
        .catch((err) => setError(errorMessage(err))),
    [],
  )
  useEffect(() => {
    void load()
    const onShow = () => document.visibilityState === 'visible' && void load()
    document.addEventListener('visibilitychange', onShow)
    return () => document.removeEventListener('visibilitychange', onShow)
  }, [load])
  return { data, error, more: () => load(true) }
}
