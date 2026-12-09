import { useEffect, useRef } from 'react'
import { useLocation } from 'react-router'
import { openWrites } from './api'

// After a deploy, a tab that stays open keeps running the old code (9 Dec: a worksheet table still showed the old,
// narrow columns after the fix was live). Now and then, and when the tab comes back to the front, the portal asks the
// server which build is live. If it is a newer one, the portal loads it at the next change of screen, when a reload
// loses nothing: the old screen is gone, and the reload waits for the saves that are still on the way.

const CHECK_MS = 5 * 60_000
const MIN_GAP_MS = 60_000
/** The main file of a build. Vite gives it a new name each time the code changes. */
const ENTRY = /\/assets\/index-[\w-]+\.js/

export function runningEntry(): string | null {
  for (const script of document.querySelectorAll<HTMLScriptElement>('script[type="module"][src]')) {
    const found = ENTRY.exec(new URL(script.src, location.href).pathname)
    if (found) return found[0]
  }
  return null
}

function reloadWhenSaved(waited = 0) {
  if (openWrites() > 0 && waited < 8000) {
    window.setTimeout(() => reloadWhenSaved(waited + 250), 250)
    return
  }
  window.location.reload()
}

export function useFreshBuild(): void {
  const { pathname } = useLocation()
  const stale = useRef(false)
  const shown = useRef(pathname)

  useEffect(() => {
    const mine = runningEntry()
    if (!mine) return // The dev server has no built files.
    let last = 0
    const check = async () => {
      if (stale.current || Date.now() - last < MIN_GAP_MS) return
      last = Date.now()
      try {
        const res = await fetch('/', { cache: 'no-store', credentials: 'omit' })
        if (!res.ok) return
        const live = ENTRY.exec(await res.text())?.[0]
        if (live && live !== mine) stale.current = true
      } catch {
        // Offline: the next check tries again.
      }
    }
    const onShow = () => {
      if (document.visibilityState === 'visible') void check()
    }
    const timer = window.setInterval(() => void check(), CHECK_MS)
    document.addEventListener('visibilitychange', onShow)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', onShow)
    }
  }, [])

  useEffect(() => {
    if (shown.current === pathname) return
    shown.current = pathname
    if (stale.current) reloadWhenSaved()
  }, [pathname])
}
