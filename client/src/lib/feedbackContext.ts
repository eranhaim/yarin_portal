// What the feedback tab sends with a report, without asking the person: the heading of the screen, the open tab, and
// the question or field they touched last. It reads the page as it is, so no screen has to register anything.

let last: { path: string; label: string } | null = null

const clean = (text: string | null | undefined, max: number) => (text ?? '').replace(/\s+/g, ' ').trim().slice(0, max)

/** The feedback drawer and the help drawer are not part of the screen that the report is about. */
const inDrawer = (el: Element) => Boolean(el.closest('.help-panel, .report-tab, .help-scrim'))

/** The words that name a field: its label, or the question above it. */
function labelOf(el: Element): string {
  const field = el as HTMLInputElement
  const own = clean(field.labels?.[0]?.textContent, 200)
  if (own) return own
  const named = el.getAttribute('aria-labelledby')
  const byId = named
    ? clean(
        named
          .split(/\s+/)
          .map((id) => document.getElementById(id)?.textContent ?? '')
          .join(' '),
        200,
      )
    : ''
  if (byId) return byId
  const aria = clean(el.getAttribute('aria-label'), 200)
  if (aria) return aria
  const box = el.closest('.field, fieldset, [role="group"], [data-question]')
  const title = clean(box?.querySelector('.field__label, legend, label, h3, h4')?.textContent, 200)
  return title || clean(el.getAttribute('placeholder'), 200)
}

/** Starts to remember the last field that the person touched. Call once, while a feedback tab is on the screen. */
export function watchFields(): () => void {
  const onFocus = (e: FocusEvent) => {
    const el = e.target
    if (!(el instanceof Element) || inDrawer(el)) return
    if (!el.matches('input:not([type="hidden"]), textarea, select, [contenteditable="true"]')) return
    const label = labelOf(el)
    if (label) last = { path: window.location.pathname, label }
  }
  document.addEventListener('focusin', onFocus)
  return () => document.removeEventListener('focusin', onFocus)
}

export type ScreenContext = { pageTitle: string; section: string; field: string }

/** The screen as the person sees it now. */
export function screenContext(): ScreenContext {
  const outside = <T extends Element>(list: NodeListOf<T>) => [...list].find((el) => !inDrawer(el) && (el as unknown as HTMLElement).offsetParent !== null)
  const heading = outside(document.querySelectorAll('main h1, h1')) ?? outside(document.querySelectorAll('main h2'))
  const tab = outside(document.querySelectorAll('main [role="tab"][aria-selected="true"], [role="tab"][aria-selected="true"]'))
  return {
    pageTitle: clean(heading?.textContent, 160),
    section: clean(tab?.textContent, 80),
    field: last && last.path === window.location.pathname ? last.label : '',
  }
}
