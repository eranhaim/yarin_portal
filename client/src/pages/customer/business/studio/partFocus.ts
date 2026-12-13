import { useSyncExternalStore } from 'react'

// Which question of the writing template the customer works on now, and the kinds of material that the team mapped
// to it (stage 1, item 1). The sources panel marks those kinds. One listener on the document: a question counts as
// focused while the focus is in its answer or in its help row; a click in the sources panel keeps it.

export type PartFocus = { index: number; title: string; keys: string[] }

const known = new Map<number, Omit<PartFocus, 'index'>>()
const subs = new Set<() => void>()
let current: PartFocus | null = null
let listening = false

function emit(next: PartFocus | null) {
  if (current === next) return
  current = next
  subs.forEach((fn) => fn())
}

function onFocusIn(e: FocusEvent) {
  const el = e.target instanceof Element ? e.target : null
  if (!el) return
  const own = /^stu-part-(\d+)$/.exec(el.id)?.[1] ?? el.closest('[data-part-help]')?.getAttribute('data-part-help')
  if (own != null) {
    const index = Number(own)
    const info = known.get(index)
    emit(info ? { index, ...info } : null)
  } else if (!el.closest('.stu-src')) emit(null)
}

/** A help row tells what its question is (title and mapping); undefined = the row goes. */
export function registerPart(index: number, info: Omit<PartFocus, 'index'> | undefined) {
  if (info) known.set(index, info)
  else known.delete(index)
  if (current?.index === index) emit(info ? { index, ...info } : null)
  if (!listening && typeof document !== 'undefined') {
    document.addEventListener('focusin', onFocusIn)
    listening = true
  }
}

function subscribe(fn: () => void) {
  subs.add(fn)
  return () => {
    subs.delete(fn)
  }
}

export const usePartFocus = () => useSyncExternalStore(subscribe, () => current)
