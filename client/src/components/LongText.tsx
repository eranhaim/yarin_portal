import { useCallback, useEffect, useLayoutEffect, useRef, useState, type Ref } from 'react'
import { Icon } from './Icon'
import { Modal } from './Modal'
import './LongText.css'

// A text box for long answers (Yarin, item 1): it grows with the text, and one click opens it in a large window
// for comfortable writing. Both edit the same value, so autosave goes on as usual.

type Props = {
  value: string
  onChange: (value: string) => void
  /** The question: the window's title and the box's name for screen readers. */
  label: string
  /** The height when empty, in lines. */
  rows?: number
  maxLength?: number
  placeholder?: string
  disabled?: boolean
  className?: string
  id?: string
  ref?: Ref<HTMLTextAreaElement>
}

/** The box grows up to this part of the screen; longer text scrolls (or opens in the large window). */
const MAX_SHARE = 0.6

function fit(node: HTMLTextAreaElement | null) {
  if (!node) return
  const border = node.offsetHeight - node.clientHeight
  node.style.height = 'auto'
  const max = Math.round(window.innerHeight * MAX_SHARE)
  const want = node.scrollHeight + border
  node.style.height = `${Math.min(want, max)}px`
  node.style.overflowY = want > max ? 'auto' : 'hidden'
}

export function LongText({ value, onChange, label, rows = 3, maxLength, placeholder, disabled, className, id, ref }: Props) {
  const box = useRef<HTMLTextAreaElement | null>(null)
  const big = useRef<HTMLTextAreaElement>(null)
  const [open, setOpen] = useState(false)

  // The dialog puts the focus on its close button; the writer wants the cursor at the end of the text.
  // (This effect runs after the Modal's own effect opens the dialog.)
  useEffect(() => {
    const node = big.current
    if (!open || !node) return
    node.focus()
    node.setSelectionRange(node.value.length, node.value.length)
  }, [open])

  const setRefs = useCallback(
    (node: HTMLTextAreaElement | null) => {
      box.current = node
      if (typeof ref === 'function') ref(node)
      else if (ref) ref.current = node
    },
    [ref],
  )

  // Grow with the text, and again when the box gets narrower or wider (a table column, a turned phone).
  useLayoutEffect(() => fit(box.current), [value])
  useLayoutEffect(() => {
    const node = box.current
    if (!node) return
    let width = node.clientWidth
    const watch = new ResizeObserver(() => {
      if (node.clientWidth === width) return
      width = node.clientWidth
      fit(node)
    })
    watch.observe(node)
    return () => watch.disconnect()
  }, [])

  return (
    <div className={`longtext${className ? ` ${className}` : ''}`}>
      <textarea
        ref={setRefs}
        id={id}
        className="textarea longtext__input"
        dir="auto"
        rows={rows}
        value={value}
        maxLength={maxLength}
        placeholder={placeholder}
        disabled={disabled}
        aria-label={label}
        onChange={(e) => onChange(e.target.value)}
      />
      {!disabled && (
        <button type="button" className="longtext__expand" onClick={() => setOpen(true)} aria-label={`פתיחה בחלון גדול: ${label}`} title="פתיחה בחלון גדול">
          <Icon name="fullscreen" size={15} />
        </button>
      )}
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={label}
        size="xl"
        footer={
          <>
            {maxLength !== undefined && (
              <span className="longtext__count">
                {value.length.toLocaleString('he-IL')}/{maxLength.toLocaleString('he-IL')}
              </span>
            )}
            <button type="button" className="btn btn--primary" onClick={() => setOpen(false)}>
              <Icon name="check" size={16} /> סיום
            </button>
          </>
        }
      >
        <textarea
          ref={big}
          className="textarea longtext__big"
          dir="auto"
          value={value}
          maxLength={maxLength}
          placeholder={placeholder}
          aria-label={label}
          onChange={(e) => onChange(e.target.value)}
        />
        <p className="longtext__note">הכתיבה כאן נשמרת באותו המקום, כמו בשדה הקטן.</p>
      </Modal>
    </div>
  )
}
