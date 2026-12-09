import { useLayoutEffect, type KeyboardEvent, type RefObject } from 'react'

// Shared behavior of the text fields (Yarin, item 1: "the customer cannot see what they write"):
// boxes that grow with the text, the direction of mixed Hebrew/English text, and the keys that send.

/** By default a box grows up to this part of the screen height; longer text scrolls inside it. */
export const GROW_MAX_SHARE = 0.6

/**
 * Fit a textarea's height to its text: at least its `rows`, at most `maxShare` of the screen (then it scrolls).
 * The scroll positions around it stay where they were, so the page does not jump while the user types.
 */
export function fitTextarea(node: HTMLTextAreaElement, maxShare = GROW_MAX_SHARE) {
  // A hidden box (a closed tab, display: none) has no size: the ResizeObserver fits it when it shows.
  if (!node.isConnected || node.getClientRects().length === 0) return
  const kept: [Element, number][] = []
  for (let el = node.parentElement; el; el = el.parentElement) if (el.scrollTop > 0) kept.push([el, el.scrollTop])
  const border = node.offsetHeight - node.clientHeight
  node.style.height = 'auto'
  // A max-height from the CSS (a chat box) wins: past it the text scrolls, and is never cut off.
  const cssMax = parseFloat(getComputedStyle(node).maxHeight)
  const max = Math.min(Math.round(window.innerHeight * maxShare), Number.isFinite(cssMax) ? cssMax : Infinity)
  const want = node.scrollHeight + border
  node.style.height = `${Math.min(want, max)}px`
  node.style.overflowY = want > max ? 'auto' : 'hidden'
  for (const [el, top] of kept) if (el.scrollTop !== top) el.scrollTop = top
}

/**
 * Make a textarea grow with its text. It fits again when the value or the rows change, when its width changes
 * (a table column, a turned phone, a dialog that opens), after the web font loads, and on typing in a box
 * that React does not control.
 */
export function useAutoGrow(ref: RefObject<HTMLTextAreaElement | null>, value: string, rows = 0, maxShare = GROW_MAX_SHARE) {
  useLayoutEffect(() => {
    if (ref.current) fitTextarea(ref.current, maxShare)
  }, [ref, value, rows, maxShare])

  useLayoutEffect(() => {
    const node = ref.current
    if (!node) return
    let width = node.clientWidth
    const watch = new ResizeObserver(() => {
      if (node.clientWidth === width) return
      width = node.clientWidth
      fitTextarea(node, maxShare)
    })
    watch.observe(node)
    const typed = () => fitTextarea(node, maxShare)
    node.addEventListener('input', typed)
    let live = true
    void document.fonts?.ready.then(() => live && fitTextarea(node, maxShare))
    return () => {
      live = false
      watch.disconnect()
      node.removeEventListener('input', typed)
    }
  }, [ref, maxShare])
}

const HEBREW = /[\u0590-\u05FF\uFB1D-\uFB4F]/
const LATIN = /[A-Za-z]/

/**
 * The direction of free text on a Hebrew site. Any Hebrew letter makes it right-to-left, so a Hebrew answer that
 * starts with an English word ("Instagram זה הערוץ שלי") does not flip; only text with English and no Hebrew reads
 * left to right. (The browser's dir="auto" looks only at the first letter, and flips such answers.)
 */
export function textDir(text: string | undefined | null): 'rtl' | 'ltr' {
  if (!text || HEBREW.test(text)) return 'rtl'
  return LATIN.test(text) ? 'ltr' : 'rtl'
}

/** Whether the device has a real keyboard (a mouse or a trackpad): on a touch screen Enter adds a line. */
export function hasKeyboard(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(hover: hover) and (pointer: fine)').matches
}

const isModEnter = (e: KeyboardEvent) => e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.nativeEvent.isComposing

/**
 * Ctrl+Enter (Cmd+Enter on a Mac) in a box inside a form sends the form, as if its send button was clicked.
 * Nothing happens when that button is disabled (busy, or nothing to send yet). Returns true when it sent.
 */
export function submitOnModEnter(e: KeyboardEvent<HTMLTextAreaElement | HTMLInputElement>): boolean {
  if (e.defaultPrevented || !isModEnter(e)) return false
  const form = e.currentTarget.form
  if (!form) return false
  e.preventDefault()
  const button = form.querySelector<HTMLButtonElement | HTMLInputElement>('button[type="submit"], button:not([type]), input[type="submit"]')
  if (button?.disabled) return true
  form.requestSubmit(button ?? undefined)
  return true
}

/** Ctrl/Cmd+Enter runs `run` (a box with no form around it, e.g. in a dialog with its send button in the footer). */
export function onModEnter(e: KeyboardEvent<HTMLTextAreaElement | HTMLInputElement>, run: () => void) {
  if (e.defaultPrevented || !isModEnter(e)) return
  e.preventDefault()
  run()
}

/**
 * The keys of a chat box: on a computer Enter sends and Shift+Enter adds a line; on a phone Enter adds a line
 * (the send button is next to the box). Ctrl/Cmd+Enter sends everywhere.
 */
export function sendOnEnter(e: KeyboardEvent<HTMLTextAreaElement>, send: () => void) {
  if (e.defaultPrevented || e.key !== 'Enter' || e.nativeEvent.isComposing) return
  if (isModEnter(e) || (!e.shiftKey && !e.altKey && hasKeyboard())) {
    e.preventDefault()
    send()
  }
}

/**
 * Enter in a one-line answer that wraps (a short AutoTextarea): no new line, the cursor moves to the next field
 * of the same form (`scope`), like the "next" key of a phone keyboard. Shift+Enter still adds a line.
 */
export function enterToNext(e: KeyboardEvent<HTMLTextAreaElement | HTMLInputElement>, scope = 'form, [data-fields]') {
  if (e.defaultPrevented || e.key !== 'Enter' || e.shiftKey || e.ctrlKey || e.metaKey || e.altKey || e.nativeEvent.isComposing) return
  e.preventDefault()
  const here = e.currentTarget
  const root = here.closest(scope) ?? document.body
  const fields = Array.from(
    root.querySelectorAll<HTMLElement>('input:not([type="hidden"]):not([disabled]):not([readonly]), textarea:not([disabled]):not([readonly]), select:not([disabled])'),
  ).filter((el) => el.getClientRects().length > 0)
  fields[fields.indexOf(here) + 1]?.focus()
}
