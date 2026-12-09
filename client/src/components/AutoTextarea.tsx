import { useCallback, useRef, type ComponentProps, type Ref } from 'react'
import { submitOnModEnter, textDir, useAutoGrow } from '../lib/fields'

// A plain text box that grows with its text (no "large window" button: for that, see LongText).
// A drop-in for <textarea>: every native prop works. Ctrl/Cmd+Enter sends the form it is in.

type Props = Omit<ComponentProps<'textarea'>, 'ref'> & {
  ref?: Ref<HTMLTextAreaElement>
  /** The most it grows, as a part of the screen height (then it scrolls). */
  maxShare?: number
}

export function AutoTextarea({ ref, className = 'textarea', rows = 2, maxShare, dir, value, onKeyDown, style, ...rest }: Props) {
  const box = useRef<HTMLTextAreaElement | null>(null)
  const text = value === undefined || value === null ? '' : String(value)
  useAutoGrow(box, text, rows, maxShare)

  const setRefs = useCallback(
    (node: HTMLTextAreaElement | null) => {
      box.current = node
      if (typeof ref === 'function') ref(node)
      else if (ref) ref.current = node
    },
    [ref],
  )

  return (
    <textarea
      {...rest}
      ref={setRefs}
      className={className ? `${className} autotext` : 'autotext'}
      // No resize handle: the next letter would undo the drag. (Inline, so no stylesheet order brings it back.)
      style={{ resize: 'none', ...style }}
      rows={rows}
      dir={dir ?? (value === undefined ? 'auto' : textDir(text))}
      value={value}
      onKeyDown={(e) => {
        onKeyDown?.(e)
        submitOnModEnter(e)
      }}
    />
  )
}
